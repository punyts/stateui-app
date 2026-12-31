import { isReported, report } from '@punyts/core';
import { REPORT, elapsed, reportClock } from '../report.js';
import { cloneJson, isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { pathSteps } from '@punyts/state';
import { covers } from './working.js';
import { EdgeFailure, edgeCall } from '../route/edge.js';
import { CallRefused } from '../hardip/http/types.js';
import { edgeAnswer } from './request.js';
import { MAX_EFFECT_CACHE, MAX_HISTORY_STEPS, MAX_STREAM_EVENTS } from './types.js';
import type { LogicChange, LogicEdgeCall, LogicEffect, LogicEffectAnswer, LogicEffectError, LogicEffectInfo, LogicEffectStatus, LogicFailure, LogicHost, LogicWrite } from './types.js';

/** The value as JSON with the keys of every object sorted, so equal values give equal text */
export function canonicalJson(value: JsonValue): string {
    if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
    if (isObject(value)) {
        const keys = Object.keys(value).sort();
        return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

/** The token of a request: a 53-bit hash of its canonical JSON, in base 36 */
export function requestToken(request: JsonValue): string {
    const text = canonicalJson(request);
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        h1 = Math.imul(h1 ^ code, 2654435761);
        h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** What the effect runner needs from the engine */
export interface EffectDeps {
    host: LogicHost;
    /** Commits the writes of one effect and looks them up as a chain of their own; returns why the commit failed, if it did */
    apply(name: string, writes: LogicWrite[], label: string): string | undefined;
    failed(failure: LogicFailure): void;
    stopped(): boolean;
    /** ISO time for `status.at` */
    now(): string;
}

/** The effects of a document as the engine runs them */
export interface EffectRunner {
    /** Starts, cancels or answers from the cache the effects whose request changed, and updates window rows of changed records */
    settle(touched: readonly LogicChange[]): void;
    info(): LogicEffectInfo[];
    /** Aborts the running calls; answers that arrive later are dropped */
    stop(): void;
}

interface Cached {
    first: number;
    keys: string[];
    total?: number;
}

interface EffectState {
    name: string;
    effect: LogicEffect;
    /** The token of the request it last acted on */
    token?: string;
    /** False until its first settle, which keeps an answer already in state */
    seen: boolean;
    running?: { token: string; controller: AbortController };
    cache: Map<string, Cached>;
    /** A streaming read's events heard, the last `MAX_STREAM_EVENTS`, and how many it has heard in all */
    events?: JsonValue[];
    heard?: number;
}

/** A document write waiting its turn: a request of the effect's own, with the step it carries, or a write of Undo or Redo (`done`) */
interface WriteItem {
    state: EffectState;
    token: string;
    request: JsonValue;
    step?: JsonValue;
    /** Told whether a write of Undo or Redo was made */
    done?: (ok: boolean) => void;
}

interface WriteQueue {
    busy: boolean;
    items: WriteItem[];
    running?: AbortController;
}

/** The effects that name one revision path: where their history is, the revision they know, and whether one replays */
interface WriteGroup {
    at: string;
    history?: string;
    /** The revision the group's writes left or last saw at `at` while none was out */
    known?: number;
    replaying: boolean;
}

const PRIMARY_KEY = (value: JsonValue | undefined): string | undefined =>
    typeof value === 'string' && value !== '' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;

/** What an effect runs, for the reports: its function path, or the method and route of a request effect */
function runOf(effect: LogicEffect): string {
    if (effect.browser !== undefined) return `browser ${effect.browser}`;
    return effect.route === undefined ? (effect.run ?? '') : `${effect.method ?? 'GET'} ${effect.route}`;
}

/**
 * Runs the effects of a document. Each settle reads every effect's request: a new token aborts the running call and
 * either refills the window from the cache or writes `loading` and calls the function (`host.functions.effects`, else
 * `host.effect`), or for a request effect the browser edge route through `host.request`. An answer whose token is no
 * longer the effect's is dropped; a current one commits the records merged by key, the window rows in the answer's
 * order with `total`, the value and `status` together, and removes the `error`. A failure writes `status` `error` with
 * the reason, and the `error` (`LogicEffectError`; a refused call's value is its code, message and the API's status). A change to a record of `records.into` rewrites the window rows that
 * hold its key
 */
export function createEffectRunner(effects: Readonly<Record<string, LogicEffect>>, deps: EffectDeps): EffectRunner {
    const { host } = deps;
    const states: EffectState[] = Object.entries(effects).map(([name, effect]) => ({ name, effect, seen: false, cache: new Map() }));
    const at = (path: string): string => (path.startsWith('#') ? (host.resolve?.(path) ?? path) : path);
    const status = (state: EffectState, value: Omit<LogicEffectStatus, 'at'>): LogicWrite => ({ path: at(state.effect.status), value: { ...value, at: deps.now() } as unknown as JsonValue });
    /** The write of the effect's `error`: the failure, or its removal when there is one to remove; none without `error` */
    const errorWrites = (state: EffectState, failure?: LogicEffectError): LogicWrite[] => {
        if (state.effect.error === undefined) return [];
        const path = at(state.effect.error);
        if (failure !== undefined) return [{ path, value: failure as unknown as JsonValue }];
        return host.get(path) === undefined ? [] : [{ path }];
    };
    /** The writes of a failed call: `status` `error` with the reason, and the `error` */
    const failedWrites = (state: EffectState, token: string, error: unknown): LogicWrite[] => {
        const reason = error instanceof Error ? error.message : String(error);
        const code = error instanceof EdgeFailure ? error.status : undefined;
        // A refused call keeps its catalog code and the API's status beside the reason, for the app to show
        const value = error instanceof EdgeFailure ? error.value : error instanceof CallRefused ? (error.shown() as unknown as JsonValue) : undefined;
        // The error before the status, as an answer's value comes before its ready: who waits on the status finds it
        return [...errorWrites(state, { reason, ...(code === undefined ? {} : { status: code }), ...(value === undefined ? {} : { value }) }), status(state, { token, state: 'error', reason })];
    };

    /** The record view's records property and key field */
    const view = (state: EffectState): { records: string; keyField: string; path: string } | undefined => {
        if (state.effect.window === undefined) return undefined;
        const path = at(state.effect.window);
        const field = host.get(`${path}.key`);
        return { path, records: `${path}.${host.records?.(path) ?? 'records'}`, keyField: typeof field === 'string' ? field : (state.effect.records?.key ?? 'id') };
    };

    /** The window writes for records in order from `first` */
    const windowWrites = (state: EffectState, first: number, records: readonly JsonValue[], keys: readonly (string | undefined)[], total: number | undefined): LogicWrite[] => {
        const target = view(state);
        if (!target) return [];
        const rows: JsonObject = {};
        records.forEach((record, index) => {
            const key = keys[index];
            rows[String(first + index)] = isObject(record) && key !== undefined ? { ...record, [target.keyField]: key } : record;
        });
        return [{ path: target.records, value: rows }, ...(total === undefined ? [] : [{ path: `${target.path}.total`, value: total }])];
    };

    const remember = (state: EffectState, token: string, entry: Cached): void => {
        const size = Math.min(state.effect.cache ?? 0, MAX_EFFECT_CACHE);
        if (size <= 0) return;
        state.cache.delete(token);
        state.cache.set(token, entry);
        while (state.cache.size > size) state.cache.delete(state.cache.keys().next().value as string);
    };

    /** Refills the window from the records map for a cached token; false when a record it needs is gone */
    const fromCache = (state: EffectState, token: string): boolean => {
        const entry = state.cache.get(token);
        const into = state.effect.records?.into;
        if (!entry || into === undefined) return false;
        const map = host.get(at(into));
        if (!isObject(map) || entry.keys.some((key) => !Object.hasOwn(map, key))) return false;
        remember(state, token, entry);
        if (isReported(REPORT.effect)) report(REPORT.effect, 'Effect answered from its cache', { effect: state.name, records: entry.keys.length });
        const records = entry.keys.map((key) => map[key] as JsonValue);
        deps.apply(
            state.name,
            [...windowWrites(state, entry.first, records, entry.keys, entry.total), status(state, { token, state: 'ready', ...(entry.total === undefined ? {} : { total: entry.total }) }), ...errorWrites(state)],
            `${state.name} cached`
        );
        return true;
    };

    const answered = (state: EffectState, token: string, answer: LogicEffectAnswer): void => {
        if (!isObject(answer as unknown as JsonValue)) throw new Error(`effect "${state.effect.run}" answered ${answer === null ? 'null' : typeof answer}, not an object`);
        if (answer.records !== undefined && !Array.isArray(answer.records)) throw new Error(`effect "${state.effect.run}" answered records that are not a list`);
        const first = typeof answer.first === 'number' && answer.first >= 0 ? Math.floor(answer.first) : 0;
        const total = typeof answer.total === 'number' ? answer.total : undefined;
        const records = answer.records ?? [];
        const keyName = state.effect.records?.key;
        const keys = records.map((record) => (keyName !== undefined && isObject(record) ? PRIMARY_KEY(record[keyName]) : undefined));
        const writes: LogicWrite[] = [];
        if (state.effect.records && records.length > 0) {
            const into = at(state.effect.records.into);
            if (!isObject(host.get(into))) writes.push({ path: into, value: {} });
            records.forEach((record, index) => {
                const key = keys[index];
                if (key !== undefined) writes.push({ path: `${into}.${key}`, value: record });
            });
        }
        if (answer.records !== undefined) writes.push(...windowWrites(state, first, records, keys, total));
        if (state.effect.value !== undefined && answer.value !== undefined) writes.push({ path: at(state.effect.value), value: answer.value });
        writes.push(status(state, { token, state: 'ready', ...(total === undefined ? {} : { total }) }), ...errorWrites(state));
        if (keys.every((key) => key !== undefined)) remember(state, token, { first, keys: keys as string[], ...(total === undefined ? {} : { total }) });
        const refused = deps.apply(state.name, writes, `${state.name} answered`);
        if (refused !== undefined) throw new Error(`the answer could not be written: ${refused}`);
    };

    /** An event a streaming read heard, while its call is current: numbered and timed, it joins the list at `value` */
    const hear = (state: EffectState, event: JsonValue, current: () => boolean): void => {
        if (!current() || !isObject(event) || state.effect.value === undefined) return;
        state.heard = (state.heard ?? 0) + 1;
        state.events = [...(state.events ?? []), { ...cloneJson(event), seq: state.heard, at: deps.now() }].slice(-MAX_STREAM_EVENTS);
        deps.apply(state.name, [{ path: at(state.effect.value), value: state.events }], `${state.name} heard`);
    };

    const call = (state: EffectState, token: string, request: JsonValue): void => {
        const edge = state.effect.route !== undefined;
        const browser = state.effect.browser;
        const name = runOf(state.effect);
        const run = edge || browser !== undefined || state.effect.run === undefined ? undefined : host.functions?.effect(state.effect.run);
        const missing =
            browser !== undefined
                ? host.browser === undefined
                    ? 'no browser adapter is given, so nothing can be asked of the window'
                    : undefined
                : edge
                  ? host.request === undefined
                      ? 'no request adapter is given, so no route can be called'
                      : undefined
                  : !run && !host.effect
                    ? `no effect function is loaded at ${name}`
                    : undefined;
        if (missing !== undefined) {
            const reason = missing;
            if (isReported(REPORT.effect)) report(REPORT.effect, 'Effect failed', { effect: state.name, run: name, reason });
            deps.failed({ kind: 'effect', name: state.name, reason });
            deps.apply(state.name, failedWrites(state, token, new Error(reason)), `${state.name} failed`);
            return;
        }
        const controller = new AbortController();
        state.running = { token, controller };
        deps.apply(state.name, [status(state, { token, state: 'loading' })], `${state.name} loading`);
        const started = reportClock();
        if (isReported(REPORT.effect)) report(REPORT.effect, 'Effect started', { effect: state.name, run: name });
        /** Reports how the call ended, with its duration and the count of records it answered; never the answer or the error */
        const ended = (outcome: 'finished' | 'failed', records?: number): void => {
            if (!isReported(REPORT.effect)) return;
            const details = { effect: state.name, run: name, ...(records === undefined ? {} : { records }), ms: elapsed(started) };
            report(REPORT.effect, outcome === 'finished' ? 'Effect finished' : 'Effect failed', details);
        };
        const current = (): boolean => !deps.stopped() && !controller.signal.aborted && state.token === token;
        Promise.resolve()
            .then(() => {
                if (browser !== undefined) return (host.browser as NonNullable<LogicHost['browser']>)(browser, cloneJson(request), controller.signal);
                if (edge) {
                    const adapter = host.request as NonNullable<LogicHost['request']>;
                    const made = edgeCall(state.effect, cloneJson(request));
                    if (state.effect.stream !== true) return adapter(made, controller.signal).then((answer) => edgeAnswer(state.effect, answer));
                    // A streaming read: each event heard joins the list at `value`; its end writes no value over them
                    return adapter({ ...made, stream: true }, controller.signal, (event) => hear(state, event, current)).then((answer) => {
                        edgeAnswer(state.effect, answer);
                        return {} as LogicEffectAnswer;
                    });
                }
                return run
                    ? run(cloneJson(request), { signal: controller.signal })
                    : (host.effect as NonNullable<LogicHost['effect']>)({ name: state.name, run: name, token, request: cloneJson(request) }, controller.signal);
            })
            .then(
                (answer) => {
                    if (!current()) return;
                    state.running = undefined;
                    try {
                        answered(state, token, answer);
                        ended('finished', Array.isArray(answer.records) ? answer.records.length : undefined);
                    } catch (error) {
                        ended('failed');
                        deps.apply(state.name, failedWrites(state, token, error), `${state.name} failed`);
                    }
                },
                (error: unknown) => {
                    if (!current()) return;
                    state.running = undefined;
                    ended('failed');
                    deps.apply(state.name, failedWrites(state, token, error), `${state.name} failed`);
                }
            );
    };

    /** The document writes waiting to be sent, by the revision path they share, and whether one of them is out */
    const writeQueues = new Map<string, WriteQueue>();
    /** The document write groups, by the revision path their effects name as written: where each keeps its history */
    const groups = new Map<string, WriteGroup>();
    for (const state of states) {
        const revision = state.effect.revision;
        if (revision === undefined) continue;
        const group = groups.get(revision.at) ?? { at: revision.at, replaying: false };
        if (revision.history !== undefined && group.history === undefined) group.history = revision.history;
        groups.set(revision.at, group);
    }
    const groupOf = (state: EffectState): WriteGroup | undefined => (state.effect.revision === undefined ? undefined : groups.get(state.effect.revision.at));
    const queueOf = (path: string): WriteQueue => {
        const queue = writeQueues.get(path) ?? { busy: false, items: [] };
        writeQueues.set(path, queue);
        return queue;
    };

    /** A group's history as state holds it; empty stacks when there is none */
    const historyOf = (group: WriteGroup): { undo: JsonValue[]; redo: JsonValue[]; replayed: number } => {
        const held = group.history === undefined ? undefined : host.get(at(group.history));
        const list = (value: JsonValue | undefined): JsonValue[] => (Array.isArray(value) ? value : []);
        if (!isObject(held)) return { undo: [], redo: [], replayed: 0 };
        return { undo: list(held['undo']), redo: list(held['redo']), replayed: typeof held['replayed'] === 'number' ? held['replayed'] : 0 };
    };
    const writeHistory = (group: WriteGroup, name: string, next: { undo: JsonValue[]; redo: JsonValue[]; replayed: number }): void => {
        if (group.history === undefined) return;
        deps.apply(name, [{ path: at(group.history), value: next as unknown as JsonValue }], `${name} history`);
    };
    /** Empties both stacks of a group's history, when there is anything in them */
    const forget = (group: WriteGroup, name: string): void => {
        const held = historyOf(group);
        if (held.undo.length === 0 && held.redo.length === 0) return;
        writeHistory(group, name, { undo: [], redo: [], replayed: held.replayed });
    };
    /** A write answered: a step is the next Undo with nothing left to redo, and any other write empties the history */
    const keepStep = (state: EffectState, item: WriteItem): void => {
        const group = groupOf(state);
        if (group === undefined || group.history === undefined) return;
        const step = item.step;
        if (!isObject(step) || !Array.isArray(step['back'])) {
            forget(group, state.name);
            return;
        }
        const held = historyOf(group);
        const kept = { what: step['what'] ?? null, forward: [{ effect: state.name, request: item.request }], back: step['back'] };
        writeHistory(group, state.name, { undo: [...held.undo, kept].slice(-MAX_HISTORY_STEPS), redo: [], replayed: held.replayed });
    };

    /**
     * The revision an answer of a document write left, when it moves the held one on. The group knows it as one of its
     * own, so the revision at `at` that it leaves (or that comes before the answer, over a sync) is not another's
     */
    const revisionWrites = (state: EffectState, answer: LogicEffectAnswer): LogicWrite[] => {
        const revision = state.effect.revision;
        const value = answer.value;
        if (revision === undefined || !isObject(value)) return [];
        const next = value[revision.from];
        const path = at(revision.at);
        const held = host.get(path);
        if (typeof next !== 'number' || !Number.isFinite(next)) return [];
        const group = groupOf(state);
        if (group !== undefined) group.known = Math.max(next, typeof held === 'number' ? held : next);
        if (typeof held === 'number' && next <= held) return [];
        return [{ path, value: next }];
    };

    /**
     * Sends a step's writes of Undo (`undo`, its way back) or Redo (`redo`, its way forward), one after another in the
     * group's queue. Done, the step moves to the other stack, unless another write emptied the history meanwhile; a
     * write refused empties it. Either way `replayed` counts up, so a page reads what changed
     */
    const replay = (group: WriteGroup, direction: 'undo' | 'redo', name: string): void => {
        if (group.replaying) return;
        const held = historyOf(group);
        const list = direction === 'undo' ? held.undo : held.redo;
        const step = list[list.length - 1];
        if (!isObject(step)) return;
        const writes = step[direction === 'undo' ? 'back' : 'forward'];
        if (!Array.isArray(writes)) return;
        const path = at(group.at);
        group.replaying = true;
        const finish = (ok: boolean): void => {
            group.replaying = false;
            const now = historyOf(group);
            const top = direction === 'undo' ? now.undo[now.undo.length - 1] : now.redo[now.redo.length - 1];
            const same = top !== undefined && canonicalJson(top) === canonicalJson(step);
            const replayed = now.replayed + 1;
            if (!ok) writeHistory(group, name, { undo: [], redo: [], replayed });
            else if (!same) writeHistory(group, name, { ...now, replayed });
            else if (direction === 'undo') writeHistory(group, name, { undo: now.undo.slice(0, -1), redo: [...now.redo, step], replayed });
            else writeHistory(group, name, { undo: [...now.undo, step], redo: now.redo.slice(0, -1), replayed });
        };
        const send = (index: number): void => {
            if (index === writes.length) {
                finish(true);
                return;
            }
            const write = writes[index];
            const target = isObject(write) && typeof write['effect'] === 'string' ? states.find((each) => each.name === write['effect']) : undefined;
            const request = isObject(write) ? write['request'] : undefined;
            if (target === undefined || target.effect.revision === undefined || at(target.effect.revision.at) !== path || !isObject(request)) {
                finish(false);
                return;
            }
            queueOf(path).items.push({ state: target, token: requestToken(request), request, done: (ok) => (ok ? send(index + 1) : finish(false)) });
            drain(path);
        };
        send(0);
    };

    /** Sends a write of Undo or Redo: the revision moves on with its answer, and nothing of the effect's own is written */
    const sendReplay = (path: string, item: WriteItem, request: JsonValue, next: () => void): void => {
        const { state } = item;
        const done = item.done as (ok: boolean) => void;
        if (host.request === undefined) {
            next();
            done(false);
            return;
        }
        const controller = new AbortController();
        const queue = queueOf(path);
        queue.running = controller;
        let ok = false;
        host.request(edgeCall(state.effect, cloneJson(request)), controller.signal)
            .then((answer) => edgeAnswer(state.effect, answer))
            .then(
                (answer) => {
                    if (deps.stopped()) return;
                    const moved = revisionWrites(state, answer);
                    if (moved.length > 0) deps.apply(state.name, moved, `${state.name} revision`);
                    ok = true;
                },
                () => undefined
            )
            .finally(() => {
                next();
                if (!deps.stopped()) done(ok);
            });
    };

    /**
     * Watches a group's revision and history: a revision at `at` that no write of the group left, while none is out,
     * empties the history; `undo` or `redo` written at `<history>.run` is taken (removed) and replayed
     */
    const watch = (group: WriteGroup, touched: readonly LogicChange[]): void => {
        const name = states.find((state) => groupOf(state) === group)?.name ?? group.at;
        const path = at(group.at);
        if (touched.some((change) => covers(change.path, path) || covers(path, change.path))) {
            const value = host.get(path);
            const queue = writeQueues.get(path);
            const idle = queue === undefined || (!queue.busy && queue.items.length === 0);
            if (typeof value === 'number' && idle && !group.replaying) {
                if (group.known !== undefined && value !== group.known) forget(group, name);
                group.known = value;
            }
        }
        if (group.history === undefined) return;
        const run = `${at(group.history)}.run`;
        if (!touched.some((change) => covers(change.path, run) || covers(run, change.path))) return;
        const asked = host.get(run);
        if (asked !== 'undo' && asked !== 'redo') return;
        deps.apply(name, [{ path: run }], `${name} ${asked}`);
        replay(group, asked, name);
    };

    /** Sends the next document write of a revision path once the one before it answered */
    const drain = (path: string): void => {
        const queue = writeQueues.get(path);
        if (!queue || queue.busy || deps.stopped()) return;
        const item = queue.items.shift();
        if (!item) return;
        queue.busy = true;
        const { state, token } = item;
        const held = host.get(path);
        const request = isObject(item.request) ? { ...item.request, ...(typeof held === 'number' ? { revision: held } : {}) } : item.request;
        const next = (): void => {
            queue.busy = false;
            queue.running = undefined;
            drain(path);
        };
        if (item.done !== undefined) {
            sendReplay(path, item, request, next);
            return;
        }
        const controller = new AbortController();
        queue.running = controller;
        deps.apply(state.name, [status(state, { token, state: 'loading' })], `${state.name} loading`);
        if (isReported(REPORT.effect)) report(REPORT.effect, 'Effect started', { effect: state.name, run: runOf(state.effect) });
        if (host.request === undefined) {
            deps.failed({ kind: 'effect', name: state.name, reason: 'no request adapter is given, so no route can be called' });
            deps.apply(state.name, failedWrites(state, token, new Error('no request adapter is given, so no route can be called')), `${state.name} failed`);
            next();
            return;
        }
        let edge: LogicEdgeCall;
        try {
            edge = edgeCall(state.effect, cloneJson(request));
        } catch (error) {
            // A request the route cannot take fails its effect; the queue goes on
            deps.apply(state.name, failedWrites(state, token, error), `${state.name} failed`);
            next();
            return;
        }
        host.request(edge, controller.signal)
            .then((answer) => edgeAnswer(state.effect, answer))
            .then(
                (answer) => {
                    if (deps.stopped()) return;
                    try {
                        answered(state, token, answer);
                        const moved = revisionWrites(state, answer);
                        if (moved.length > 0) deps.apply(state.name, moved, `${state.name} revision`);
                        keepStep(state, item);
                        if (isReported(REPORT.effect)) report(REPORT.effect, 'Effect finished', { effect: state.name, run: runOf(state.effect) });
                    } catch (error) {
                        deps.apply(state.name, failedWrites(state, token, error), `${state.name} failed`);
                    }
                },
                (error: unknown) => {
                    if (deps.stopped()) return;
                    if (isReported(REPORT.effect)) report(REPORT.effect, 'Effect failed', { effect: state.name, run: runOf(state.effect) });
                    deps.apply(state.name, failedWrites(state, token, error), `${state.name} failed`);
                    // A conflict: the app changed elsewhere, so no step back fits it any more
                    const group = groupOf(state);
                    if (error instanceof EdgeFailure && error.status === 409 && group !== undefined) forget(group, state.name);
                }
            )
            .finally(next);
    };

    /** Acts on a new request: cancels the running call, then answers from the cache or calls; a document write waits its turn */
    const request = (state: EffectState): void => {
        const value = host.get(at(state.effect.request));
        // A null request is none, as an absent one is: a page clears a request by writing null
        const token = value === undefined || value === null ? undefined : requestToken(value);
        if (!state.seen) {
            state.seen = true;
            // an answer already in state (a reload, another window) is kept
            const held = host.get(at(state.effect.status));
            if (token !== undefined && isObject(held) && held['token'] === token && (held['state'] === 'ready' || held['state'] === 'error')) {
                state.token = token;
                return;
            }
        }
        if (token === state.token) return;
        const revision = state.effect.revision;
        if (revision !== undefined) {
            // A document write is never cancelled: one cut off may still have been made
            state.token = token;
            if (token === undefined) return;
            const path = at(revision.at);
            // A step rides in its own field, which is not sent
            const field = revision.step;
            const carries = field !== undefined && isObject(value) && Object.hasOwn(value, field);
            const sent = carries ? Object.fromEntries(Object.entries(value as JsonObject).filter(([key]) => key !== field)) : (value as JsonValue);
            queueOf(path).items.push({ state, token, request: sent as JsonValue, ...(carries ? { step: (value as JsonObject)[field as string] as JsonValue } : {}) });
            drain(path);
            return;
        }
        if (state.running !== undefined && isReported(REPORT.effect)) report(REPORT.effect, 'Effect cancelled', { effect: state.name, run: runOf(state.effect) });
        state.running?.controller.abort();
        state.running = undefined;
        state.token = token;
        if (token === undefined) {
            const held = host.get(at(state.effect.status));
            if (isObject(held) && held['state'] !== 'idle') deps.apply(state.name, [status(state, { state: 'idle' }), ...errorWrites(state)], `${state.name} idle`);
            return;
        }
        if (fromCache(state, token)) return;
        call(state, token, value as JsonValue);
    };

    /** Rewrites the window rows that hold a record a change touched */
    const follow = (state: EffectState, touched: readonly LogicChange[]): void => {
        const into = state.effect.records?.into;
        const target = view(state);
        if (into === undefined || !target || touched.length === 0) return;
        const map = at(into);
        let all = false;
        const keys = new Set<string>();
        const depth = pathSteps(map).length;
        for (const change of touched) {
            if (covers(change.path, map)) all = true;
            else if (covers(map, change.path)) keys.add(pathSteps(change.path)[depth] as string);
        }
        if (!all && keys.size === 0) return;
        const rows = host.get(target.records);
        const records = host.get(map);
        if (!isObject(rows) || !isObject(records)) return;
        const writes: LogicWrite[] = [];
        for (const [index, row] of Object.entries(rows)) {
            const key = isObject(row) ? PRIMARY_KEY(row[target.keyField]) : undefined;
            if (key === undefined || (!all && !keys.has(key))) continue;
            const record = records[key];
            if (!isObject(record)) continue;
            const next = { ...record, [target.keyField]: key };
            if (canonicalJson(next) !== canonicalJson(row)) writes.push({ path: `${target.records}.${index}`, value: next });
        }
        if (writes.length > 0) deps.apply(state.name, writes, `${state.name} rows`);
    };

    return {
        settle(touched) {
            if (deps.stopped()) return;
            for (const state of states) {
                follow(state, touched);
                request(state);
            }
            for (const group of groups.values()) watch(group, touched);
        },
        info: () => states.map((state) => ({ name: state.name, ...(state.token === undefined ? {} : { token: state.token }), running: state.running !== undefined, cached: state.cache.size })),
        stop() {
            for (const state of states) state.running?.controller.abort();
            for (const queue of writeQueues.values()) queue.running?.abort();
        }
    };
}

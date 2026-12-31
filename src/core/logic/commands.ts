import { isObject } from '../resolve/merge.js';
import { ROUTE_PATH, isPageTarget, isRouteRefusal, pageHref, pagePathProblem, routeTo } from '../route/index.js';
import type { RouteState } from '../route/index.js';
import type { JsonObject, JsonValue } from '../types.js';
import { readBadge, readNotice } from './notice.js';
import { queryRecords } from './query.js';
import { LogicError, resolvePath, resolveValue } from './values.js';
import type { Scope } from './values.js';
import { covers } from './working.js';
import type { WorkingCopy } from './working.js';
import type { LogicCommand, LogicHost, LogicResult, LogicWrite } from './types.js';

const INTEGER_KEY = /^(0|[1-9][0-9]*)$/;
const KEY = /^[^.\s]+$/;

/** What a command works on while its transition runs */
export interface CommandContext {
    copy: WorkingCopy;
    scope: Scope;
    host: LogicHost;
    /** The reason a guard refuses a write, or undefined */
    guard(write: LogicWrite): string | undefined;
    /** Named results, given after the transition commits to its machine, or to the rules and tables that wait for them */
    results: { name: string; result: LogicResult }[];
    /** Events to raise after the transition commits */
    after: (() => void)[];
    /** Server procedures to call after the transition commits, each answered as the named result `as` */
    calls: { name: string; payload: JsonValue; as: string }[];
    /** Accepted results of `await: 'durable'` commands, given once the transition's writes are durable */
    durable: { name: string; result: LogicResult }[];
}

function required(command: LogicCommand, key: 'target' | 'from' | 'into'): string {
    const value = command[key];
    if (typeof value !== 'string' || value === '') throw new LogicError(`"${command.command}" needs "${key}"`);
    return value;
}

function value(command: LogicCommand, context: CommandContext): JsonValue {
    return command.value === undefined ? null : resolveValue(command.value, context.scope, context.host);
}

function path(command: LogicCommand, key: 'target' | 'from' | 'into', context: CommandContext): string {
    return resolvePath(required(command, key), context.scope, context.host);
}

/**
 * A write target below `$.data.<root>` needs its parent: a set through a missing parent would make a stub record (for
 * example below a record another command just removed). `merge` and `save-data` create what is missing
 */
function writable(target: string, context: CommandContext): string {
    if (!target.startsWith('$.data.')) return target;
    const steps = target.slice(2).split('.');
    if (steps.length <= 2) return target;
    const parent = `$.${steps.slice(0, -1).join('.')}`;
    if (context.copy.get(parent) === undefined) {
        throw new LogicError(`${parent} does not exist, so ${target} cannot be written; write the parent first, or use merge or save-data, which create it`);
    }
    return target;
}

function deepEqual(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

function defaultKey(): string {
    const random = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 10);
    return `r${Date.now().toString(36)}${random ?? Math.random().toString(36).slice(2, 12)}`;
}

function checkKey(key: string): string {
    if (!KEY.test(key) || INTEGER_KEY.test(key)) throw new LogicError(`"${key}" is not a record key; keys must not be integer-like or contain dots`);
    return key;
}

/** Writes the document's values over what changed below `at`; never deletes, so a node keeps its place */
function resetWrites(at: string, current: JsonValue | undefined, initial: JsonValue | undefined, writes: LogicWrite[]): void {
    if (initial === undefined || deepEqual(current, initial)) return;
    if (isObject(current) && isObject(initial)) {
        for (const [key, item] of Object.entries(initial)) resetWrites(`${at}.${key}`, current[key], item, writes);
        return;
    }
    writes.push({ path: at, value: initial });
}

function outcome(context: CommandContext, command: LogicCommand, result: LogicResult): void {
    if (command.as !== undefined) {
        (command.await !== 'applied' && result.status === 'accepted' ? context.durable : context.results).push({ name: command.as, result });
        return;
    }
    if (result.status === 'rejected') throw new LogicError(result.reason ?? `"${command.command}" was rejected`);
}

/**
 * `delete-data` with `filter`: deletes every record of the data map at `target` the filter holds for, or none when a
 * guard refuses any of them
 */
function deleteWhere(command: LogicCommand, filter: string, context: CommandContext): void {
    const target = path(command, 'target', context);
    const map = context.copy.get(target) ?? {};
    if (!isObject(map)) throw new LogicError(`${target} is not a data map`);
    const keys = queryRecords(map, { filter }, context.scope).rows.map(([key]) => key);
    for (const key of keys) {
        const reason = context.guard({ path: `${target}.${key}` });
        if (reason !== undefined) {
            outcome(context, command, { status: 'rejected', reason, key, count: 0 });
            return;
        }
    }
    for (const key of keys) context.copy.delete(`${target}.${key}`);
    outcome(context, command, { status: 'accepted', count: keys.length });
}

/**
 * `save-data` with `filter`: merges the fields of its value into every record of the data map at `into` the filter
 * holds for, or into none when a guard refuses any of them
 */
function saveWhere(command: LogicCommand, filter: string, context: CommandContext): void {
    const into = path(command, 'into', context);
    const map = context.copy.get(into) ?? {};
    if (!isObject(map)) throw new LogicError(`${into} is not a data map`);
    const patch = value(command, context);
    if (!isObject(patch)) throw new LogicError('"save-data" with "filter" needs an object value: the fields to merge');
    const writes: LogicWrite[] = [];
    for (const [key, record] of queryRecords(map, { filter }, context.scope).rows) {
        if (!isObject(record)) continue;
        writes.push({ path: `${into}.${key}`, value: { ...record, ...patch } });
    }
    for (const write of writes) {
        const reason = context.guard(write);
        if (reason !== undefined) {
            outcome(context, command, { status: 'rejected', reason, key: write.path.slice(into.length + 1), count: 0 });
            return;
        }
    }
    for (const write of writes) context.copy.set(write.path, write.value as JsonValue);
    outcome(context, command, { status: 'accepted', count: writes.length });
}

/** `sort`: a field name (`name`, `-name` for descending), or `{ by, direction }` */
type Runner = (command: LogicCommand, context: CommandContext) => void;

const RUNNERS: Record<LogicCommand['command'], Runner> = {
    set: (command, context) => {
        context.copy.set(writable(path(command, 'target', context), context), value(command, context));
    },
    merge: (command, context) => {
        const target = path(command, 'target', context);
        const patch = value(command, context);
        if (!isObject(patch)) throw new LogicError('"merge" needs an object value');
        if (!isObject(context.copy.get(target) ?? {})) throw new LogicError(`${target} is not an object`);
        for (const [key, item] of Object.entries(patch)) context.copy.set(`${target}.${checkKey(key)}`, item);
    },
    copy: (command, context) => {
        const source = context.copy.get(path(command, 'from', context));
        if (source === undefined) throw new LogicError(`${command.from} has no value`);
        context.copy.set(writable(path(command, 'target', context), context), source);
    },
    toggle: (command, context) => {
        const target = writable(path(command, 'target', context), context);
        context.copy.set(target, context.copy.get(target) !== true);
    },
    increment: (command, context) => {
        const target = writable(path(command, 'target', context), context);
        const step = command.value === undefined ? 1 : value(command, context);
        const current = context.copy.get(target) ?? 0;
        if (typeof step !== 'number' || typeof current !== 'number') throw new LogicError('"increment" needs numbers');
        context.copy.set(target, current + step);
    },
    reset: (command, context) => {
        const target = path(command, 'target', context);
        const initial = context.host.initial?.(target);
        if (initial === undefined) throw new LogicError(`${target} has no document value to reset to`);
        const writes: LogicWrite[] = [];
        resetWrites(target, context.copy.get(target), initial, writes);
        for (const write of writes) context.copy.set(write.path, write.value as JsonValue);
    },
    'save-data': (command, context) => {
        if (command.filter !== undefined) {
            saveWhere(command, command.filter, context);
            return;
        }
        const into = path(command, 'into', context);
        const map = context.copy.get(into);
        if (map !== undefined && !isObject(map)) throw new LogicError(`${into} is not a data map`);
        const record = value(command, context);
        const key = checkKey(
            command.key === undefined
                ? (context.host.newKey?.() ?? defaultKey())
                : String(resolveValue(command.key, context.scope, context.host))
        );
        const write = { path: `${into}.${key}`, value: record };
        const reason = context.guard(write);
        context.scope.key = key;
        if (reason !== undefined) {
            outcome(context, command, { status: 'rejected', reason, key });
            return;
        }
        context.copy.set(write.path, record);
        outcome(context, command, { status: 'accepted', key });
    },
    'delete-data': (command, context) => {
        if (command.filter !== undefined) {
            deleteWhere(command, command.filter, context);
            return;
        }
        const target = path(command, 'target', context);
        const key = target.slice(target.lastIndexOf('.') + 1);
        if (context.copy.get(target) === undefined) {
            outcome(context, command, { status: 'rejected', reason: `${target} does not exist`, key });
            return;
        }
        const reason = context.guard({ path: target });
        if (reason !== undefined) {
            outcome(context, command, { status: 'rejected', reason, key });
            return;
        }
        context.copy.delete(target);
        outcome(context, command, { status: 'accepted', key });
    },
    'pull-data': (command, context) => {
        const source = context.copy.get(path(command, 'from', context));
        if (source === undefined) throw new LogicError(`${command.from} has no value`);
        const target = path(command, 'target', context);
        const fields = context.host.fields?.(target);
        if (fields === undefined) {
            context.copy.set(target, source);
            return;
        }
        if (!isObject(source)) throw new LogicError(`${command.from} is not a record`);
        for (const [key, valuePath] of Object.entries(fields)) {
            if (Object.hasOwn(source, key)) context.copy.set(valuePath, source[key] as JsonValue);
        }
    },
    query: (command, context) => {
        const from = path(command, 'from', context);
        const into = path(command, 'into', context);
        const map = context.copy.get(from) ?? {};
        if (!isObject(map)) throw new LogicError(`${from} is not a data map`);
        const found = queryRecords(
            map,
            {
                ...(command.filter !== undefined && { filter: command.filter }),
                ...(command.group !== undefined && { group: command.group }),
                ...(command.aggregate !== undefined && { aggregate: command.aggregate }),
                ...(command.sort !== undefined && { sort: resolveValue(command.sort, context.scope, context.host) }),
                ...(command.window !== undefined && { window: resolveValue(command.window, context.scope, context.host) })
            },
            context.scope
        );
        const field = context.copy.get(`${into}.key`);
        const keyField = typeof field === 'string' ? field : 'id';
        const rows = found.rows.map(([key, record]) => (isObject(record) ? { ...record, [keyField]: key } : record));
        // A record view takes the rows by their position in the whole result; data keeps no integer-like keys, so a
        // query into $.data writes them as a list in result order
        const records: JsonValue = covers('$.data', into) ? rows : Object.fromEntries(rows.map((row, index) => [String(found.first + index), row]));
        context.copy.set(`${into}.${context.host.records?.(into) ?? 'records'}`, records);
        context.copy.set(`${into}.total`, found.total);
    },
    notify: (command, context) => {
        const name = required(command, 'target');
        const payload = value(command, context);
        context.after.push(() => context.host.notify?.(name, payload));
    },
    call: (command, context) => {
        if (command.as === undefined) throw new LogicError('"call" needs "as"');
        context.calls.push({ name: required(command, 'target'), payload: value(command, context), as: command.as });
    },
    notice: (command, context) => {
        const send = context.host.notice;
        if (send === undefined) throw new LogicError('a notice is stored by the server, so its unit runs on the server');
        const notice = readNotice(value(command, context));
        if (typeof notice === 'string') throw new LogicError(notice);
        context.after.push(() => send(notice));
    },
    badge: (command, context) => {
        const set = context.host.badge;
        if (set === undefined) throw new LogicError('a badge is kept by the server, so its unit runs on the server');
        const badge = readBadge(value(command, context));
        if (typeof badge === 'string') throw new LogicError(badge);
        context.after.push(() => set(badge));
    },
    reject: () => {
        throw new LogicError('"reject" runs only in a guard rule');
    },
    navigate: (command, context) => {
        const target = required(command, 'target');
        const params = command.value === undefined ? undefined : value(command, context);
        // A page of the origin: the app is left for it once the transition committed
        const tab = command.tab;
        if (tab !== undefined && typeof tab !== 'boolean') throw new LogicError('"tab" must be true or false');
        if (isPageTarget(target)) {
            const href = pageHref(target, params);
            if (typeof href !== 'string') throw new LogicError(href.reason);
            leaveFor(href, context, tab === true);
            return;
        }
        const screen = resolveValue(target, context.scope, context.host);
        if (typeof screen !== 'string') throw new LogicError('"navigate" needs a screen name as its target');
        if (isPageTarget(screen)) {
            const problem = pagePathProblem(screen);
            if (problem !== undefined) throw new LogicError(problem);
            leaveFor(screen, context, tab === true);
            return;
        }
        if (tab === true) throw new LogicError('"tab" opens a page of the origin ("/…"), not a screen');
        const current = context.copy.get(ROUTE_PATH);
        const route = routeTo(context.host.screens?.(), screen, params, isObject(current) ? (current as unknown as RouteState) : undefined);
        if (isRouteRefusal(route)) throw new LogicError(route.reason);
        context.copy.set(ROUTE_PATH, route as unknown as JsonValue);
    },
    'node-command': (command, context) => {
        const target = path(command, 'target', context);
        const name = command.name;
        if (typeof name !== 'string' || name === '') throw new LogicError('"node-command" needs "name"');
        const argument = command.value === undefined ? undefined : value(command, context);
        const run = context.host.command;
        // A node command acts on what a browser shows; a host without nodes has nothing to act on
        if (run !== undefined) context.after.push(() => run(target, name, argument));
    }
};

/**
 * Leaves the app for a page of its origin after the transition commits, or with `tab` opens it in a new tab; throws
 * when the host cannot
 */
function leaveFor(href: string, context: CommandContext, tab: boolean): void {
    const go = tab ? context.host.open : context.host.leave;
    if (go === undefined) throw new LogicError(`the app cannot ${tab ? 'open' : 'leave its page for'} ${href}: its host gives no way to`);
    context.after.push(() => go(href));
}

/** Runs one command against the working copy; throws `LogicError` when it fails */
export function runCommand(command: LogicCommand, context: CommandContext): void {
    RUNNERS[command.command](command, context);
}

import { report } from '@punyts/core';
import type { Store } from '@punyts/state';
import { LOGIC_FAILED_EVENT, LOGIC_ORIGIN, NOTIFY_PREFIX, createLogicEngine, createLogicIndex, logicFor, readLogic } from '../../core/logic/index.js';
import type { FunctionLookup, LogicBrowserAdapter, LogicChange, LogicHost, LogicRequestAdapter, LogicSide, LogicWrite } from '../../core/logic/index.js';
import type { ResolvedTree } from '../../core/on/index.js';
import { cloneJson, resolveNode } from '../../core/resolve/index.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import { ROUTE_PATH } from '../../core/route/index.js';
import type { LeaveAdapter } from '../../core/route/index.js';
import { metadataPaths } from '../../core/meta/metadataPaths.js';
import { LOCALE_ORIGIN } from '../locale/origin.js';
import { installBrowserLogic } from './browserLogic.js';
import { browserClock } from '../hardip/timer/browserClock.js';
import { browserHostFunctions, withBrowserHostFunctions } from '../hardip/hostFunctions.js';
import type { BrowserHardIp } from '../hardip/hostFunctions.js';
import { isRoutePath, writeRoute } from './screens.js';
import type { AppDocument, JsonValue, Node } from '../../core/types.js';

/**
 * The logic's working values (`$.work`), the events nodes raise (`$.raised`, dom/on/raised.ts) and the app's look and
 * language (`$.theme.active`, `$.locale`) are watched too, so a rule, machine or compute triggers on one
 */
const WATCHED = ['$.app.$all', '$.data.$all', '$.work.$all', '$.raised.$all', '$.theme.active.$all', '$.locale', '$.runtime.view.$all'];
/** Also watched in an app with screens */
const SCREEN_WATCHED = ['$.screens.$all', '$.route.$all'];
const WRITE = { origin: LOGIC_ORIGIN };
/**
 * state-sync's `SYNC_ORIGIN`, the origin of a write the sync makes (`logic.test.ts` keeps them equal). It is copied, not
 * imported: importing state-sync here puts its whole client in the runtime bundle's `core` script, about 46 KB
 */
export const SYNC_ORIGIN = 'sync';
/** A whole top-level branch, which a sync write sets only when it loads the state */
const BRANCH = /^\$\.[^.]+$/;

export interface BrowserLogicOptions {
    store: Store<unknown>;
    document: AppDocument;
    library: ComponentLibrary;
    /** The resolved `app` tree, for node references, form fields and `reset` */
    tree: ResolvedTree;
    /** Raises an app event on the root node (`logic.failed`, `notify.<name>`) */
    raise(name: string, payload: JsonValue): void;
    /** The functions the browser runs, their code loaded for those the document names */
    functions?: FunctionLookup;
    /** Runs only the units of this side (`logicFor`): `browser` in a Full-mode app. Absent runs every unit, `runs` ignored */
    side?: LogicSide;
    /** Makes the calls of request effects; without it each fails */
    request?: LogicRequestAdapter;
    /** The app the browser's hard IP primitives run for, and its direct connections; without it `http` is not on this side */
    hardIp?: BrowserHardIp;
    /** Loads another page of the app's origin (`navigate` with a `/…` target); without it such a `navigate` fails */
    leave?: LeaveAdapter;
    /** Opens a page of the app's origin in a new tab (`navigate` with `tab: true`); without it such a `navigate` fails */
    open?: LeaveAdapter;
    /** Does what browser effects ask of the window; without it each fails */
    browser?: LogicBrowserAdapter;
    /** Runs a component command of the node at a state path (`node-command`), as the dispatcher runs an `on` entry's */
    command?(path: string, name: string, value: JsonValue | undefined): void;
}

/** A plain copy of what the store holds, which may be a proxy */
function plain(value: unknown): JsonValue | undefined {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== 'object') return value as JsonValue;
    return JSON.parse(JSON.stringify(value)) as JsonValue;
}

/**
 * Runs the document's logic in the browser: every unit for Standalone and Persisted apps, the browser units for Full
 * ones. The store's own writes (untagged: the user, components and `on` commands) are looked up. Sync writes (origin
 * `sync`: a change the authority accepted, a builder's write) are looked up only with a `side`: the browser units of a
 * Full-mode app (which has no guards) react to what the server's units did, in every open window. Without a side they
 * are skipped, so several open windows of one app run each transition once. A sync write of a whole branch (`$.data`
 * at connect) is a load, not a change, and is skipped, and so is a sync write at a path the nodes mark `@transient`
 * (a button's `pressed`): another window's press, or the one the authority holds at connect. A language switched (origin `locale`) is looked up, so what reads a
 * text follows the language. Other origins are skipped. The logic's writes carry the origin
 * `logic`, which the runtime's sync capture sends and this capture skips, since the engine runs chains itself.
 *
 * A guard that refuses a change undoes it (the value before the turn is written back) and raises `logic.failed`.
 * Writes are batched to a microtask like the sync capture. Timers (`after`, `debounce`) use `setTimeout` and live as
 * long as the mount; `call` is never answered in the browser. With `side` it runs only that side's units (a Full-mode
 * app's browser units). Returns the function that stops it and its timers; undefined when the document has no logic,
 * or no unit of the side
 */
export function startBrowserLogic(options: BrowserLogicOptions): (() => void) | undefined {
    const { store, document } = options;
    if (document.logic === undefined) return undefined;
    /**
     * A plain copy of what the store holds at a path, read as the store holds it where no alias lies at or below it:
     * copying a large value (a node, a part read) through the store's proxies costs a proxy per object; a path with an
     * alias below it is read through them, so the copy shows what each alias reaches
     */
    const held = (path: string): JsonValue | undefined => {
        const target = store.resolve(path);
        const aliased = store.aliases(path).length > 0 || (target !== path && store.aliases(target).length > 0);
        return plain(aliased ? store.get(path) : store.peek(path));
    };
    /**
     * The logic's reads, copied once and shared until the logic writes, a change reaches it, or the turn ends: the engine
     * reads a changed value once for every unit and match, and only reads what it gets
     */
    const reads = new Map<string, JsonValue | undefined>();
    const forget = (): void => reads.clear();
    const read = (path: string): JsonValue | undefined => {
        if (reads.has(path)) return reads.get(path);
        if (reads.size === 0) queueMicrotask(forget);
        const value = held(path);
        reads.set(path, value);
        return value;
    };
    const trees: Record<string, ResolvedTree> = {};
    for (const [name, screen] of Object.entries(document.screens ?? {})) {
        const result = resolveNode(cloneJson(screen.root as unknown as JsonValue) as unknown as Node, options.library, document.composed, { path: `$.screens.${name}` });
        trees[name] = { node: result.node, instances: result.instances };
    }
    const index = createLogicIndex(options.tree, options.library, document.data, {
        trees,
        current: () => {
            const screen = store.get(`${ROUTE_PATH}.screen`);
            return typeof screen === 'string' ? screen : undefined;
        }
    });
    // The browser's own host functions (crypto, and http for an app the page names) before the page's
    const functions = withBrowserHostFunctions(browserHostFunctions({ ...(options.request ? { request: options.request } : {}), ...(options.hardIp ? { hardIp: options.hardIp } : {}) }), options.functions);
    const { logic: valid } = readLogic(document.logic, { resolve: index.resolve, functions });
    const logic = options.side === undefined ? valid : logicFor(valid, options.side);
    if (Object.keys(logic).length === 0 && options.side !== undefined) return undefined;

    /**
     * While a guard looks at a change the store already holds, the value the change replaced: a guard judges what
     * would change, and with the new value read as current every change would look like none
     */
    let beforeChange: Map<string, JsonValue | undefined> | undefined;

    const watched = document.screens === undefined ? WATCHED : [...WATCHED, ...SCREEN_WATCHED];
    /** Writes or deletes `path` with the logic's origin; `$.route` is protected, and `navigate` is the logic's way to write it */
    const write = (path: string, value: JsonValue | undefined): void => {
        if (isRoutePath(path)) writeRoute(store as never, path, value, WRITE);
        else if (value === undefined) store.delete(path, WRITE);
        else store.set(path, value as never, WRITE);
    };

    const host: LogicHost = {
        functions,
        ...(options.request ? { request: options.request } : {}),
        ...(options.leave ? { leave: options.leave } : {}),
        ...(options.open ? { open: options.open } : {}),
        ...(options.browser ? { browser: options.browser } : {}),
        ...(options.command ? { command: options.command } : {}),
        get: (path) => (beforeChange?.has(path) ? beforeChange.get(path) : read(path)),
        commit(writes: readonly LogicWrite[]) {
            const before = writes.map((write) => read(write.path));
            const done: number[] = [];
            try {
                writes.forEach((one, position) => {
                    write(one.path, one.value);
                    done.push(position);
                });
            } catch (error) {
                for (const position of done.reverse()) write((writes[position] as LogicWrite).path, before[position]);
                throw error;
            } finally {
                forget();
            }
        },
        resolve: index.resolve,
        screens: () => document.screens,
        fields: index.fields,
        initial: index.initial,
        records: index.records,
        notify: (name, payload) => options.raise(`${NOTIFY_PREFIX}${name}`, payload),
        clock: browserClock(),
        failed(failure) {
            report.error('Logic failed', { kind: failure.kind, name: failure.name, from: failure.from, command: failure.command, reason: failure.reason });
            options.raise(LOGIC_FAILED_EVENT, { ...failure } as unknown as JsonValue);
        }
    };
    const engine = createLogicEngine(logic, host);

    let pending: { change: LogicChange; old: JsonValue | undefined }[] = [];
    let scheduled = false;
    let stopped = false;
    const flush = (): void => {
        scheduled = false;
        if (stopped || pending.length === 0) return;
        const batch = pending;
        pending = [];
        const kept: LogicChange[] = [];
        const undone = new Set<string>();
        for (const { change, old } of batch) {
            beforeChange = new Map([[change.path, old]]);
            let refused: { name: string; reason: string } | undefined;
            try {
                refused = engine.refusal(change);
            } finally {
                beforeChange = undefined;
            }
            if (refused === undefined) {
                kept.push(change);
                continue;
            }
            if (undone.has(change.path)) continue;
            undone.add(change.path);
            if (old === undefined) store.delete(change.path, WRITE);
            else store.set(change.path, old as never, WRITE);
            host.failed?.({ kind: 'guard', name: refused.name, reason: refused.reason });
        }
        if (kept.length > 0) engine.changes(kept);
    };
    // What the nodes mark @transient (a button's `pressed`), heard from sync, is another window's press or the one the
    // authority still holds when this window connects: never this window's to run again
    const transient = metadataPaths(options.document, options.library).transient;
    const listener = (path: string, value: unknown, oldValue: unknown, action: string, origin?: string): void => {
        forget();
        const synced = origin === SYNC_ORIGIN && options.side !== undefined;
        // A language switched writes the texts of that language: what reads a text (a compute of words) follows it. Only
        // its texts (a content key, `_`): any other path it reports is no change of the app's
        const translated = origin === LOCALE_ORIGIN;
        if (translated && !/\._[^.]*$/.test(path)) return;
        if ((origin !== undefined && !synced && !translated) || action.endsWith('-child') || action === 'relink') return;
        if (synced && BRANCH.test(path)) return;
        if (synced && transient.some((marked) => path === marked || path.startsWith(`${marked}.`))) return;
        if (store.resolve(path) !== path) return;
        const old = plain(oldValue);
        const change: LogicChange = action === 'delete' || value === undefined ? { path } : { path, value: held(path) as JsonValue };
        if (old !== undefined) change.previous = old;
        // The app's own writes (a press, a field) are explicit; a synced change is the result of other logic, as the logic's own
        // are, and a translated one is the language's
        if (!synced && !translated) change.explicit = true;
        pending.push({ change, old });
        if (!scheduled) {
            scheduled = true;
            queueMicrotask(flush);
        }
    };

    engine.start();
    store.on(watched, listener);
    return () => {
        stopped = true;
        engine.stop();
        store.off(watched, listener);
        reads.clear();
    };
}

installBrowserLogic(startBrowserLogic);

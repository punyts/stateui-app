import { isReported, report } from '@punyts/core';
import { REPORT } from '../../core/report.js';
import type { Store } from '@punyts/state';
import { buildError } from '../../core/errors/index.js';
import type { BuildError } from '../../core/errors/index.js';
import { isSystemCommand, readEntry, recordKeys } from '../../core/on/index.js';
import type { Frame, OnCommand, TreeNode } from '../../core/on/index.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import { isNodeValue } from '../../core/resolve/merge.js';
import { runtimePath } from '../../core/links/index.js';
import { META_KEYS, RESERVED_KEYS, SYNC_NOTICES } from '../../core/types.js';
import type { JsonValue } from '../../core/types.js';
import { CommandFailure, runCommand } from './commands.js';
import { isTyping, listenForKeys } from './keys.js';
import { chordOfEvent } from '../../core/keys/index.js';
import { ROUTE_PATH, screenPath } from '../../core/route/index.js';
import { createRaisedRecorder } from './raised.js';
import type { CommandContext } from './commands.js';
import { FILE_EXPORT_EVENT, LOAD_3D_EVENT, MEDIA_UPLOAD_EVENT, MEDIA_URL_EVENT, MEDIA_WINDOW_EVENT } from './types.js';
import type { Dispatcher, DispatcherOptions, FileExportRequest, Load3dRequest, MediaUploadRequest, MediaUrlRequest, MediaWindowRequest } from './types.js';

const DEFAULT_ROOT = '$.app';
const RUNTIME_NODES = '$.runtime.nodes.';
/** The app event of a change the server refused */
const SYNC_REJECTED = 'sync.rejected';
const SYNC_REQUESTED = 'sync.requested';


/**
 * The names of the events every root component and every shape component of the library declares. A shape has no
 * element: its drawing raises the event with `detail.shape` naming it
 */
function eventNames(library: ComponentLibrary): Set<string> {
    const names = new Set<string>();
    for (const entry of Object.values(library)) {
        if (entry.tier === 'root' || entry.tier === 'shape') for (const event of entry.shape.events) names.add(event);
    }
    return names;
}

/** The shape a drawing names in an event's `detail` (`{ shape, key, x, y }`); undefined when there is none */
function shapeOf(detail: unknown): string | undefined {
    if (typeof detail !== 'object' || detail === null) return undefined;
    const shape = (detail as { shape?: unknown }).shape;
    return typeof shape === 'string' ? shape : undefined;
}

/**
 * The tags of the library's root components: the elements the dispatcher hears events from. A composed component has
 * no element of its own and a shape component is drawn, never mounted, so neither has a tag
 */
export function componentTags(library: ComponentLibrary): Set<string> {
    const result = new Set<string>();
    for (const entry of Object.values(library)) if (entry.tier === 'root') result.add(entry.tag);
    return result;
}

function hasPath(value: unknown): value is { path: string; respond: unknown } {
    if (typeof value !== 'object' || value === null) return false;
    const request = value as { path?: unknown; respond?: unknown };
    return typeof request.path === 'string' && request.path.length > 0 && typeof request.respond === 'function';
}

function isMediaUpload(value: unknown): value is MediaUploadRequest {
    return hasPath(value) && (value as Partial<MediaUploadRequest>).file instanceof File;
}

function isMediaWindow(value: unknown): value is MediaWindowRequest {
    if (!hasPath(value)) return false;
    const request = value as Partial<MediaWindowRequest>;
    return typeof request.from === 'string' && typeof request.count === 'number';
}

function isMediaUrl(value: unknown): value is MediaUrlRequest {
    return hasPath(value);
}

function isFileExport(value: unknown): value is FileExportRequest {
    if (typeof value !== 'object' || value === null) return false;
    const request = value as Partial<FileExportRequest>;
    return typeof request.source === 'string' && typeof request.name === 'string' && typeof request.request === 'object' && request.request !== null && typeof request.respond === 'function';
}

function isLoad3d(value: unknown): value is Load3dRequest {
    return typeof value === 'object' && value !== null && typeof (value as Partial<Load3dRequest>).respond === 'function';
}

/**
 * Whether the first library component with a scope on the event's path is scoped from another store: the event was
 * raised in an app mounted inside one of this app's components, which answers it or lets it go on
 */
function raisedElsewhere(event: Event, componentTags: ReadonlySet<string>, store: Store<unknown>): boolean {
    for (const target of event.composedPath()) {
        if (!(target instanceof Element) || !componentTags.has(target.localName)) continue;
        const scope = (target as { scope?: { store?: unknown } }).scope;
        if (scope !== undefined) return scope.store !== store;
    }
    return false;
}

/**
 * The element that raised the event: the first one on its path that is a library component with a scope. Undefined when
 * that element is scoped from another store: it belongs to an app mounted inside one of this app's components, whose own
 * dispatcher runs it
 */
function raisedBy(event: Event, componentTags: ReadonlySet<string>, store: Store<unknown>): { path: string } | undefined {
    for (const target of event.composedPath()) {
        if (!(target instanceof Element) || !componentTags.has(target.localName)) continue;
        const scope = (target as { scope?: { basePath?: unknown; store?: unknown } }).scope;
        if (scope?.store !== store) return undefined;
        const path = scope.basePath;
        return typeof path === 'string' ? { path } : undefined;
    }
    return undefined;
}

/**
 * Listens on `host` for the events root components raise and runs the `on` entry of the node that raised them.
 *
 * A component raises an event on its own element with `bubbles` and `composed` set, and its `detail` is the payload:
 * `element.dispatchEvent(new CustomEvent('press', { detail, bubbles: true, composed: true }))`. The node is the one
 * at the element's state path. An event the node's `on` does not mention does nothing.
 *
 * The entry runs in order. A command that fails (an unresolved target, a write the store refuses, `toggle` on a value
 * that is not a boolean, a component command nothing handles, a handler or hook that throws) is reported as `SUI-RUN`
 * with the node's state path, and the commands after it do not run
 */
export function createDispatcher(options: DispatcherOptions): Dispatcher {
    const { host, store, library, hooks } = options;
    const rootPath = options.rootPath ?? DEFAULT_ROOT;
    const roots = [rootPath, ...(options.roots ?? [])];
    const instances = options.instances ?? {};
    const tags = componentTags(library);
    const names = eventNames(library);
    // Every event is also written into its node's state (`raised.ts`), so logic that sees only state hears it
    const recorder = createRaisedRecorder(store as never, { hover: options.recordHover === true });
    const keyEvents = new Set(options.keyEvents ?? []);

    /** The root (`rootPath` or one of `roots`) that `path` is at or below */
    function rootOf(path: string): string | undefined {
        return roots.find((root) => path === root || path.startsWith(`${root}.`));
    }

    /** Frames from the root that holds `path` down to it; undefined when `path` is not a node below a root */
    function chainTo(path: string): Frame[] | undefined {
        const base = rootOf(path);
        if (base === undefined) return undefined;
        const steps = path === base ? [] : path.slice(base.length + 1).split('.');
        const chain: Frame[] = [];
        let current = base;
        for (let index = -1; index < steps.length; index += 1) {
            if (index >= 0) current = `${current}.${steps[index] as string}`;
            const value: unknown = store.get(current);
            if (!isNodeValue(value)) continue;
            chain.push({
                path: current,
                key: current.slice(current.lastIndexOf('.') + 1),
                node: value as TreeNode,
                instances: Object.hasOwn(instances, current) ? (instances[current] as string[]) : []
            });
        }
        const last = chain[chain.length - 1];
        return last?.path === path ? chain : undefined;
    }

    /**
     * The frames of a node in the runtime branch (a record-view slot or a table cell): the node that owns it, found
     * as the longest proper prefix of its app path that is a node of `$.app`, and then the runtime nodes below it.
     * A prefix that is a node only through a runtime alias (`$.app.list.slots.3`, whose runtime path holds the same
     * node) is a slot, not the owner. `owner` is the owner's chain; `rowPath` is the `row` alias of the nearest slot at
     * or above the node
     */
    function runtimeChain(path: string): { chain: Frame[]; owner: Frame[]; rowPath?: string } | undefined {
        let candidate = `$.${path.slice(RUNTIME_NODES.length)}`;
        let owner: Frame[] | undefined;
        while (owner === undefined && candidate.includes('.')) {
            candidate = candidate.slice(0, candidate.lastIndexOf('.'));
            if (isNodeValue(store.get(runtimePath(candidate)))) continue;
            owner = chainTo(candidate);
        }
        const last = owner?.[owner.length - 1];
        if (!owner || !last) return undefined;

        const base = runtimePath(last.path);
        const steps = path.slice(base.length + 1).split('.');
        const below: Frame[] = [];
        let current = base;
        for (const step of steps) {
            current = `${current}.${step}`;
            const value: unknown = store.get(current);
            if (!isNodeValue(value)) continue;
            below.push({ path: current, key: step, node: value as TreeNode, instances: [] });
        }
        if (below[below.length - 1]?.path !== path) return undefined;

        const slot = [...below].reverse().find((frame) => store.get(`${frame.path}.row`) !== undefined);
        return { chain: [...owner, ...below], owner, ...(slot ? { rowPath: `${slot.path}.row` } : {}) };
    }

    function fail(statePath: string, error: BuildError, reason: string): void {
        report.error(error.message, { code: error.code, state: statePath, reason });
        try {
            hooks?.onError?.(error);
        } catch (hookError) {
            report.error('onError hook failed', { code: error.code, state: statePath, reason: String(hookError) });
        }
    }

    /**
     * A component rendered through an alias in `$.app` (`$.app.list.slots.3`, which a record view links to
     * `runtimePath('$.app.list').slots.3`) reports its alias path. Runtime aliases always mirror the owner's runtime
     * path, so the runtime node is the first owner on the chain whose runtime path plus the rest of the path is a node
     */
    function runtimeTwin(path: string): string | undefined {
        const chain = chainTo(path);
        if (!chain) return undefined;
        for (const frame of chain.slice(0, -1).reverse()) {
            const candidate = `${runtimePath(frame.path)}${path.slice(frame.path.length)}`;
            if (isNodeValue(store.get(candidate))) return candidate;
        }
        return undefined;
    }

/** The frames of a node by its path: in `$.app` (or another root), or in the runtime branch with its owner and row */
    function locate(path: string): { chain: Frame[]; owner?: Frame[]; rowPath?: string } | undefined {
        if (path.startsWith(RUNTIME_NODES)) return runtimeChain(path);
        const chain = chainTo(path);
        return chain ? { chain } : undefined;
    }

    /**
     * The repeat a shape path is a copy in (`<repeat>.rows.<key>`, or a shape inside one): the node at `<repeat>` is a
     * shape component with a row template property (`row: true`, `drawRepeat`'s `row`). Gives the path of the matching
     * template node, the repeat's path and the store path of the record (`<repeat>.records`, resolved, then the record's
     * key in the set as `recordKeys` finds it, which is how the component library names the copies). `null` for a copy
     * whose record is not there; undefined when the path is not in a copy
     */
    function repeatCopy(shape: string, base: string): { template: string; repeat: string; rowPath: string } | null | undefined {
        const steps = shape.slice(base.length + 1).split('.');
        for (let index = 1; index < steps.length - 1; index += 1) {
            if (steps[index] !== 'rows') continue;
            const repeat = `${base}.${steps.slice(0, index).join('.')}`;
            const node: unknown = store.get(repeat);
            if (!isNodeValue(node)) continue;
            const entry = Object.hasOwn(library, node.component) ? library[node.component] : undefined;
            if (entry?.tier !== 'shape') continue;
            const slot = Object.entries(entry.shape.properties).find(([, property]) => property.type === 'node' && property.row === true)?.[0];
            if (slot === undefined) continue;
            const key = steps[index + 1] as string;
            const found = recordKeys(store.get(`${repeat}.records`) as JsonValue | undefined).find((record) => record.key === key);
            if (found === undefined) return null;
            const rest = steps.slice(index + 2);
            return {
                template: [`${repeat}.${slot}`, ...rest].join('.'),
                repeat,
                rowPath: `${store.resolve(`${repeat}.records`)}.${found.recordKey}`
            };
        }
        return undefined;
    }

    /**
     * Runs the `on` entry of the shape a drawing names in `detail.shape`. The shape must be below the component that
     * raised the event (`raisedPath`; `path` is the same node as the dispatcher reads it, its runtime twin for one shown
     * through an alias); one outside it is refused and reported as `SUI-RUN-DRAW`. A shape node runs with the frames
     * down to it. A copy of a repeat (`<repeat>.rows.<key>`) is not a node: the entry of the repeat's row template runs,
     * with `$row` pointing at the copy's record and `#name` and `.path` resolving against the frames down to the repeat,
     * as the document check reads a row template
     */
    function runShape(type: string, payload: unknown, raisedPath: string, path: string, shape: string): void {
        if (!shape.startsWith(`${raisedPath}.`)) {
            const reason = `a "${type}" event names a shape that is not below this component, so no on entry runs`;
            fail(raisedPath, buildError('SUI-RUN-DRAW', { path: raisedPath, reason, statePath: raisedPath }), reason);
            return;
        }
        const target = `${path}${shape.slice(raisedPath.length)}`;
        const copy = repeatCopy(target, path);
        if (copy === null) return;
        if (copy === undefined) {
            const found = locate(target);
            if (!found) return;
            recorder.record(type, payload, target);
            tell(type, payload, found.chain, found.rowPath);
            run(type, payload, found.chain, found);
            return;
        }
        const found = locate(copy.template);
        if (!found) return;
        // A copy is not a node: the repeat holds the event, whose payload names the copy's record (`key`)
        recorder.record(type, payload, copy.repeat);
        tell(type, payload, found.chain, copy.rowPath);
        const at = found.chain.findIndex((frame) => frame.path === copy.repeat);
        const owner = at < 0 ? (found.owner ?? found.chain) : found.chain.slice(0, at + 1);
        run(type, payload, found.chain, { owner, rowPath: copy.rowPath });
    }

    /**
     * The node a raised path is: its own path in the runtime branch, its runtime twin, or the runtime node an alias
     * names (a repeat's `slots.<key>`, which aliases its row nodes), so a row's node runs with its row
     */
    function nodePathOf(path: string): string {
        if (path.startsWith(RUNTIME_NODES)) return path;
        const twin = runtimeTwin(path);
        if (twin !== undefined) return twin;
        const resolved = store.resolve(path);
        return resolved.startsWith(RUNTIME_NODES) ? resolved : path;
    }

    function handle(event: Event): void {
        const raised = raisedBy(event, tags, store);
        if (!raised) return;
        const payload: unknown = event instanceof CustomEvent ? event.detail : undefined;
        const path = nodePathOf(raised.path);
        const shape = shapeOf(payload);
        if (shape !== undefined) {
            runShape(event.type, payload, raised.path, path, shape);
            return;
        }
        const found = locate(path);
        if (!found) return;
        recorder.record(event.type, payload, path);
        tell(event.type, payload, found.chain, found.rowPath);
        run(event.type, payload, found.chain, found);
    }

    /**
     * Tells the host about an event of a node that carries an `@id`: the host reads the app by ids
     * (docs/design/state-definitions-and-instances.md), so the id, the event, its payload and, in a row template, the
     * row's record are what it gets. Nodes without an id are never reported
     */
    function tell(type: string, payload: unknown, chain: readonly Frame[], rowPath: string | undefined): void {
        if (hooks?.onRaised === undefined) return;
        const id: unknown = chain[chain.length - 1]?.node[META_KEYS.id];
        if (typeof id !== 'string') return;
        const value = jsonOf(payload);
        const row = rowPath === undefined ? undefined : jsonOf(store.get(rowPath));
        hooks.onRaised({ id, event: type, ...(value === undefined ? {} : { value }), ...(row === undefined ? {} : { row }) });
    }

    /** A JSON copy of a value, undefined when it has none or is not JSON */
function jsonOf(value: unknown): JsonValue | undefined {
    if (value === undefined) return undefined;
    try {
        const text = JSON.stringify(value);
        return text === undefined ? undefined : (JSON.parse(text) as JsonValue);
    } catch {
        return undefined;
    }
}

/** Runs the `on` entry for `type` of the last node of `chain`, if it has one */
    function run(type: string, payload: unknown, chain: Frame[], found?: { owner?: Frame[]; rowPath?: string }): void {
        const self = chain[chain.length - 1];
        if (!self) return;
        const on: unknown = self.node[RESERVED_KEYS.on];
        if (on === null || typeof on !== 'object' || Array.isArray(on) || !Object.hasOwn(on, type)) return;
        const commands = readEntry((on as Record<string, unknown>)[type]);
        if (!commands) {
            fail(
                self.path,
                buildError('SUI-RUN-ON-SHAPE', { event: type, path: self.path, statePath: self.path }),
                'the on entry is not a command or a list of commands'
            );
            return;
        }
        runCommands(type, payload, chain, commands, found);
    }

    /**
     * The notice of a sync event in an app whose root has no entry for it: the app's toasts show the built-in message
     * (`SYNC_NOTICES`), for a refused change by the rejection's code, and for a change kept as a request `requested`.
     * A root that is not an `app` node with toasts shows nothing
     */
    function notice(name: string, payload: unknown, chain: Frame[]): void {
        const self = chain[chain.length - 1];
        if (!self || self.node.component !== 'app' || !isNodeValue(store.get(`${self.path}.toasts`))) return;
        const code = payload !== null && typeof payload === 'object' ? (payload as { code?: unknown }).code : undefined;
        const value = name === SYNC_REQUESTED ? SYNC_NOTICES.requested : code === 'unsaved' ? SYNC_NOTICES.unsaved : SYNC_NOTICES.rejected;
        runCommands(name, payload, chain, [{ command: 'show', target: `${self.path}.toasts`, value }]);
    }

    /** Runs the commands of an `on` entry of the last node of `chain`, stopping at the first that fails, whose reason it returns */
    function runCommands(type: string, payload: unknown, chain: Frame[], commands: readonly OnCommand[], found?: { owner?: Frame[]; rowPath?: string }): string | undefined {
        const self = chain[chain.length - 1] as Frame;
        const context: CommandContext = {
            chain,
            relative: found?.owner ?? chain,
            ...(found?.rowPath === undefined ? {} : { rowPath: found.rowPath }),
            rootPath: rootOf(chain[0]?.path ?? rootPath) ?? rootPath,
            library,
            host,
            store,
            payload,
            ...(options.navigate === undefined ? {} : { navigate: options.navigate }),
            ...(hooks?.decide === undefined ? {} : { decide: hooks.decide }),
            ...(hooks?.travel === undefined ? {} : { travel: hooks.travel })
        };
        for (const command of commands) {
            try {
                runCommand(command, context);
            } catch (error) {
                const failure = error instanceof CommandFailure ? error : undefined;
                const details = { event: type, path: self.path, statePath: self.path };
                const built =
                    failure?.target !== undefined
                        ? buildError('SUI-RUN-ON-TARGET', { ...details, target: failure.target })
                        : buildError('SUI-RUN-ON-COMMAND', { ...details, command: command.command, reason: failure ? failure.message : String(error) });
                const reason = failure ? failure.message : String(error);
                fail(self.path, built, reason);
                return reason;
            }
        }
        if (isReported(REPORT.command)) report(REPORT.command, 'Commands ran', { event: type, path: self.path, commands: commands.map((command) => command.command) });
        return undefined;
    }

    /** The `on` entry of a frame's node for the first of `events` it has */
    function keyEntry(frame: Frame, events: readonly string[]): string | undefined {
        const on: unknown = frame.node[RESERVED_KEYS.on];
        if (on === null || typeof on !== 'object' || Array.isArray(on)) return undefined;
        return events.find((event) => Object.hasOwn(on, event));
    }

    /**
     * Runs the binding of a key press or release (`events` are `key.<chord>` or `keyup.<chord>`): from the node the press
     * was made in up through its root, then the app node; with nothing of the app focused, the current screen's root,
     * then the app node. A press or release no entry takes and that logic listens for is written at the app node's raised
     * path. True when either happened
     */
    function runKey(events: readonly string[], event: KeyboardEvent): boolean {
        const raised = raisedBy(event, tags, store);
        const start = raised === undefined ? undefined : nodePathOf(raised.path);
        const found = start === undefined ? undefined : locate(start);
        const tries: { chain: Frame[]; found?: { owner?: Frame[]; rowPath?: string } }[] = [];
        if (found) {
            const ownerLength = found.owner?.length ?? found.chain.length;
            for (let index = found.chain.length; index > 0; index -= 1) {
                tries.push({ chain: found.chain.slice(0, index), ...(index > ownerLength ? { found } : {}) });
            }
        } else {
            const screen: unknown = store.get(`${ROUTE_PATH}.screen`);
            const screenChain = typeof screen === 'string' ? chainTo(screenPath(screen)) : undefined;
            if (screenChain) tries.push({ chain: screenChain });
        }
        if (tries[tries.length - 1]?.chain[0]?.path !== rootPath) {
            const appChain = chainTo(rootPath);
            if (appChain) tries.push({ chain: appChain });
        }
        for (const one of tries) {
            const self = one.chain[one.chain.length - 1] as Frame;
            const type = keyEntry(self, events);
            if (type === undefined) continue;
            const payload = { key: chordOfEvent(type) as string, typing: isTyping(event) };
            recorder.record(type, payload, self.path);
            tell(type, payload, one.chain, one.found?.rowPath);
            run(type, payload, one.chain, one.found);
            return true;
        }
        const heard = events.find((type) => keyEvents.has(type));
        if (heard === undefined) return false;
        recorder.record(heard, { key: chordOfEvent(heard) as string, typing: isTyping(event) }, rootPath);
        return true;
    }

    /** Answers `ui-media-upload` with the host's `upload` hook; without one the event goes on. Only a request raised in this app is answered: an app inside a component never gets the hooks of the app around it */
    function upload(event: Event): void {
        const request: unknown = event instanceof CustomEvent ? event.detail : undefined;
        if (!isMediaUpload(request) || !hooks?.upload || raisedElsewhere(event, tags, store)) return;
        event.stopPropagation();
        const { path, file, onProgress, signal } = request;
        request.respond(
            hooks.upload(path, file, {
                ...(onProgress === undefined ? {} : { onProgress }),
                ...(signal === undefined ? {} : { signal })
            })
        );
    }

    /** Answers `ui-media-window` with the host's `openMediaWindow` hook; without one the event goes on. Only a request raised in this app is answered: an app inside a component never gets the hooks of the app around it */
    function mediaWindow(event: Event): void {
        const request: unknown = event instanceof CustomEvent ? event.detail : undefined;
        if (!isMediaWindow(request) || !hooks?.openMediaWindow || raisedElsewhere(event, tags, store)) return;
        event.stopPropagation();
        request.respond(hooks.openMediaWindow(request.path, request.from, request.count));
    }

    /** Answers `ui-media-url` with the host's `mediaUrl` hook; without one the event goes on. Only a request raised in this app is answered: an app inside a component never gets the hooks of the app around it */
    function mediaUrl(event: Event): void {
        const request: unknown = event instanceof CustomEvent ? event.detail : undefined;
        if (!isMediaUrl(request) || !hooks?.mediaUrl || raisedElsewhere(event, tags, store)) return;
        event.stopPropagation();
        request.respond(hooks.mediaUrl(request.path));
    }

    /** Answers `ui-file-export` with the host's `exportFile` hook; without one the event goes on. Only a request raised in this app is answered: an app inside a component never gets the hooks of the app around it */
    function exportFile(event: Event): void {
        const request: unknown = event instanceof CustomEvent ? event.detail : undefined;
        if (!isFileExport(request) || !hooks?.exportFile || raisedElsewhere(event, tags, store)) return;
        event.stopPropagation();
        request.respond(hooks.exportFile({ source: request.source, name: request.name, request: request.request }));
    }

    /** Answers `ui-load-3d` with the host's `load3d` hook; without one the event goes on. Only a request raised in this app is answered: an app inside a component never gets the hooks of the app around it */
    function load3d(event: Event): void {
        const request: unknown = event instanceof CustomEvent ? event.detail : undefined;
        if (!isLoad3d(request) || !hooks?.load3d || raisedElsewhere(event, tags, store)) return;
        event.stopPropagation();
        request.respond(hooks.load3d());
    }

    for (const name of names) host.addEventListener(name, handle, true);
    host.addEventListener(MEDIA_UPLOAD_EVENT, upload);
    host.addEventListener(MEDIA_WINDOW_EVENT, mediaWindow);
    host.addEventListener(MEDIA_URL_EVENT, mediaUrl);
    host.addEventListener(FILE_EXPORT_EVENT, exportFile);
    host.addEventListener(LOAD_3D_EVENT, load3d);
    const stopKeys = listenForKeys(host, { run: runKey }, options.pageKeys === true);

    return {
        raise(name, payload): void {
            const chain = chainTo(rootPath);
            if (!chain) return;
            const on: unknown = chain[chain.length - 1]?.node[RESERVED_KEYS.on];
            const handled = on !== null && typeof on === 'object' && !Array.isArray(on) && Object.hasOwn(on, name);
            if ((name === SYNC_REJECTED || name === SYNC_REQUESTED) && !handled) notice(name, payload, chain);
            else run(name, payload, chain);
        },
        command(target, name, value): string | undefined {
            // A screen's node is found from that screen's root, as an entry of the screen would name it
            const screen = /^\$\.screens\.([^.]+)/.exec(target)?.[1];
            const chain = chainTo(screen === undefined ? rootPath : screenPath(screen));
            if (!chain) return `${target} is not in a root of the app`;
            if (isSystemCommand(name)) return `${name} is a command of the runtime, not of a component; logic has its own`;
            return runCommands('logic', undefined, chain, [{ command: name, target, ...(value === undefined ? {} : { value }) }]);
        },
        dispose(): void {
            stopKeys();
            recorder.dispose();
            for (const name of names) host.removeEventListener(name, handle, true);
            host.removeEventListener(MEDIA_UPLOAD_EVENT, upload);
            host.removeEventListener(MEDIA_WINDOW_EVENT, mediaWindow);
            host.removeEventListener(MEDIA_URL_EVENT, mediaUrl);
            host.removeEventListener(FILE_EXPORT_EVENT, exportFile);
            host.removeEventListener(LOAD_3D_EVENT, load3d);
        }
    };
}

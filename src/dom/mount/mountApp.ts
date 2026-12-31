import { isReported, report } from '@punyts/core';
import { createStore } from '@punyts/state';
import type { Store } from '@punyts/state';
import { mount, unmount } from '@punyts/stateui';
import type { NodeOptions, StateUIElement } from '@punyts/stateui';
import { buildError, isValid } from '../../core/errors/index.js';
import { FunctionTable, functionPaths } from '../../core/functions/index.js';
import type { BuildError } from '../../core/errors/index.js';
import type { Link } from '../../core/links/index.js';
import { DEFAULT_LOCALE, extractBaseOverlay } from '../../core/locale/index.js';
import { RUNTIME_PATHS, applyLinks, disposeLinks, extractLinks, isLinkApplied, setStoreLibrary } from '../../core/links/index.js';
import { cloneJson, entryShape, resolveNode } from '../../core/resolve/index.js';
import { APP_COMPONENT, ROUTE_PATH, initialRoute, isPageTarget, isRouteRefusal, pageHref, routeTo, screenPath } from '../../core/route/index.js';
import type { RouteState } from '../../core/route/index.js';
import { isNodeValue } from '../../core/resolve/merge.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import { collectComponentTokens, nodeChildren, reflectedProperties } from '../../core/shape/index.js';
import { layInstances } from '../../core/snapshot/index.js';
import { PREFIXES } from '../../core/types.js';
import { REPORT, elapsed, reportClock } from '../../core/report.js';
import type { AppDocument, AppEventName, JsonObject, JsonValue, Node } from '../../core/types.js';
import { refusedChildren, validateDocument } from '../../core/validate/index.js';
import type { AppMode } from '../../core/validate/index.js';
import { applePlatform, createDispatcher, markKeyShortcuts, raisedKeyEvents, usesRaisedHover } from '../on/index.js';
import { ariaShortcut, chordLabel, keyBindings } from '../../core/keys/index.js';
import type { DispatchHooks } from '../on/index.js';
import type { SystemHooks } from '../theme/system.js';
import { followView, viewBelow } from '../theme/system.js';
import { ensureAppRoot } from '../app/index.js';
import { nodeThemeMapper } from '../theme/index.js';
import type { ComponentToken } from '../../core/theme/index.js';
import { browserLogic } from './browserLogic.js';
import { EMBEDDED_REQUESTS, pageAddress, pageBrowser, pageRequests } from './requests.js';
import { startScreens, writeRoute } from './screens.js';
import type { ScreenView } from './screens.js';
import { answerAppRequests } from '../embed/answer.js';
import { mountSteps } from './steps.js';
import { startBrowserReporting } from './reporting.js';
import { fillPage } from './pageFill.js';
import '../route/index.js';
import type { AppState, MountContext, MountedApp, MountOptions, StartedContext } from './types.js';

const APP_PATH = '$.app';

/**
 * The document's assets by dotted name as a nested map: `universal.texture.oak` at `universal` → `texture` → `oak`. A name
 * that is a prefix of another keeps both: the longer one's step sits beside the shorter one's `model` and `records`
 */
function nestedAssets(assets: AppDocument['assets']): JsonObject {
    const out: JsonObject = {};
    for (const [name, asset] of Object.entries(assets ?? {})) {
        const steps = name.split('.');
        let at = out;
        for (const step of steps.slice(0, -1)) {
            const next = at[step];
            at = (typeof next === 'object' && next !== null && !Array.isArray(next) ? next : (at[step] = {})) as JsonObject;
        }
        // a name that is a prefix of another (`a.b`, `a.b.c`) shares its object with the longer one's step
        const last = steps[steps.length - 1] as string;
        const held = at[last];
        at[last] = { ...(typeof held === 'object' && held !== null && !Array.isArray(held) ? held : {}), ...(cloneJson(asset as unknown as JsonObject) as JsonObject) };
    }
    return out;
}

/** The request adapter of the page that holds `host`: its own origin, or none for a document outside a window */
function rootEntry(library: ComponentLibrary, name: string): { tag: string; shape: Parameters<typeof reflectedProperties>[0] } | undefined {
    const entry = Object.hasOwn(library, name) ? library[name] : undefined;
    return entry?.tier === 'root' ? entry : undefined;
}

const CUSTOM_TAG = /<([a-z][a-z0-9._]*-[a-z0-9._-]*)[\s/>]/g;

/**
 * The templates of the components the trees place, and of the components those templates place in turn: what the
 * document does not hold but a view's expressions may call functions from. A component not defined yet has none
 */
function placedTemplates(library: ComponentLibrary, trees: readonly unknown[]): string[] {
    const tags = new Set<string>();
    const visit = (value: unknown): void => {
        if (Array.isArray(value)) {
            for (const item of value) visit(item);
        } else if (value !== null && typeof value === 'object') {
            const component = (value as Record<string, unknown>)['component'];
            const tag = typeof component === 'string' ? rootEntry(library, component)?.tag : undefined;
            if (tag !== undefined) tags.add(tag);
            for (const item of Object.values(value)) visit(item);
        }
    };
    for (const tree of trees) visit(tree);
    const templates: string[] = [];
    // A tag a template places joins the set while it is walked, so its template is read too
    for (const tag of tags) {
        const template = (customElements.get(tag) as typeof StateUIElement | undefined)?.template;
        if (template === undefined) continue;
        templates.push(template);
        for (const match of template.matchAll(CUSTOM_TAG)) tags.add(match[1] as string);
    }
    return templates;
}

function baseOptions(library: ComponentLibrary, componentTokens: readonly ComponentToken[]): NodeOptions {
    return {
        theme: nodeThemeMapper(componentTokens),
        reflect: (name) => (rootEntry(library, name) ? reflectedProperties(rootEntry(library, name)!.shape) : [])
    };
}

/** A random id for a mount whose host names no device: 16 hex digits */
function randomDevice(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function initialState(document: AppDocument, app: Node, mode: AppMode, screens: Record<string, Node> | undefined, embedded: boolean, device: string, apple: boolean, view: AppState['runtime']['view']): AppState {
    const route = initialRoute(document);
    return {
        ...(screens === undefined ? {} : { screens }),
        ...(route === undefined ? {} : { route }),
        theme: { tokens: {}, active: {} },
        data: cloneJson((document.data ?? {}) as JsonObject) as JsonObject,
        locale: typeof document.locale === 'string' ? document.locale : DEFAULT_LOCALE,
        app,
        raised: {},
        work: {},
        runtime: {
            nodes: {},
            // The document's own icons; the runtime adds the icon set's that the host sends
            icons: cloneJson((document.icons ?? {}) as unknown as JsonObject) as JsonObject,
            // The image and clip assets the app reads, each at its dotted name (docs/design/assets.md)
            assets: nestedAssets(document.assets),
            empty: {},
            device,
            sync: { mode, status: mode === 'standalone' ? 'standalone' : 'connecting', waiting: 0 },
            requests: {},
            keys: keyList(app, screens, apple),
            view,
            ...(embedded ? { embedded: true } : {})
        }
    };
}

/** The key bindings of the app node and the screens, as `$.runtime.keys` lists them; a `keyup.` binding has `release: true` */
function keyList(app: Node, screens: Record<string, Node> | undefined, apple: boolean): JsonValue[] {
    const bindings = [keyBindings(app, APP_PATH), ...Object.entries(screens ?? {}).map(([name, root]) => keyBindings(root, screenPath(name)))].flat();
    return bindings.map(({ path, key, release }) => ({ key, label: chordLabel(key, apple), aria: ariaShortcut(key, apple), path, ...(release ? { release } : {}) }));
}

/**
 * The resolved tree still holds the default of a linked property, and the store refuses to alias a path that holds
 * data, so each linked property is removed from the tree before the store is built
 */
function removeLinked(tree: Node, links: readonly Link[], treePath = APP_PATH): void {
    for (const link of links) {
        let holder: unknown = tree;
        for (const segment of below(link.statePath, treePath)) {
            holder = typeof holder === 'object' && holder !== null ? (holder as Record<string, unknown>)[segment] : undefined;
        }
        if (typeof holder === 'object' && holder !== null) delete (holder as Record<string, unknown>)[link.key];
    }
}

const ROW_LINK_TARGET = /^\$row(\.|$)/;

/** A link a slot makes: to `$row`, or a reference to a node of the row itself */
const isRowLink = (link: Link): boolean => link.row === true || ROW_LINK_TARGET.test(link.target);

/** The `childComponents` of the slot of `parent` that holds the node at `path`; undefined when the slot lists none */
function slotAccepts(library: ComponentLibrary, parent: { node: Node; path: string } | undefined, path: string): readonly string[] | undefined {
    if (parent === undefined) return undefined;
    const shape = Object.hasOwn(library, parent.node.component) ? entryShape(library[parent.node.component]) : undefined;
    return nodeChildren(parent.node, parent.path, shape).find((child) => child.path === path)?.accepts;
}

/** True when `path` is `base` or below it */
function atOrBelow(path: string, base: string): boolean {
    return path === base || path.startsWith(`${base}.`);
}

/** The path and each path above it but `$`: `$.data.a.b` is `$.data.a.b`, `$.data.a` and `$.data` */
function pathAndParents(path: string): string[] {
    const segments = path.split('.');
    const paths: string[] = [];
    for (let length = segments.length; length > 1; length -= 1) paths.push(segments.slice(0, length).join('.'));
    return paths;
}

/** The segments of `path` after `base` (`path` is `base` or below it) */
function below(path: string, base: string): string[] {
    return path === base ? [] : path.slice(base.length + 1).split('.');
}

/**
 * The nodes from the root at `base` (`$.app` or a screen) down to the nearest node above `path`, in a copy of the
 * store's tree that holds `node` at `path`, so the node references of a node written after mount resolve as they
 * would in the whole tree. Empty when the parent of `path` does not exist
 */
function ancestorsOf(tree: JsonObject, path: string, node: Node, base: string): { node: Node; path: string }[] {
    const root = cloneJson(tree);
    const segments = below(path, base);
    const ancestors: { node: Node; path: string }[] = [{ node: root as unknown as Node, path: base }];
    let holder: JsonObject = root;
    let holderPath = base;
    for (const segment of segments.slice(0, -1)) {
        const next = holder[segment];
        if (typeof next !== 'object' || next === null || Array.isArray(next)) return [];
        holder = next;
        holderPath = `${holderPath}.${segment}`;
        if (isNodeValue(holder)) ancestors.push({ node: holder as unknown as Node, path: holderPath });
    }
    holder[segments[segments.length - 1] as string] = node as unknown as JsonObject;
    return ancestors;
}

/**
 * A `$row` link in a row template has no target until a record view makes a runtime copy of the template, so it is not
 * applied at start: it goes back into the tree as written (`<-key`), where the component finds it and passes the
 * template to `resolveRowLinks`
 */
function restoreRowLinks(tree: Node, rowLinks: readonly Link[], treePath = APP_PATH): void {
    for (const link of rowLinks) {
        let holder: unknown = tree;
        for (const segment of below(link.statePath, treePath)) {
            holder = typeof holder === 'object' && holder !== null ? (holder as Record<string, unknown>)[segment] : undefined;
        }
        if (typeof holder === 'object' && holder !== null) (holder as Record<string, unknown>)[`${PREFIXES.link}${link.key}`] = link.target;
    }
}

function failed(errors: BuildError[]): MountedApp {
    if (isReported(REPORT.mount)) {
        const codes: Record<string, number> = {};
        for (const error of errors) if (error.severity !== 'warning') codes[error.code] = (codes[error.code] ?? 0) + 1;
        report(REPORT.mount, 'App not mounted', { codes });
    }
    return {
        store: undefined,
        baseOverlay: undefined,
        screenBaseOverlays: undefined,
        baseLocale: undefined,
        errors,
        raise: () => undefined,
        visibleScreen: () => undefined,
        navigate: (screen) => `the app did not mount, so it cannot navigate to "${screen}"`,
        writeNode: (path) => [buildError('SUI-RUN-WRITE', { path, statePath: path })],
        removeNode: () => false,
        dispose: () => undefined
    };
}

function stepError(name: string): BuildError {
    return buildError('SUI-RUN-BINDING', { component: name, path: '$', statePath: '$' });
}

/** The properties each component of the library declares, as `layInstances` asks for them */
function declaredProperties(library: ComponentLibrary): (component: string) => ReadonlySet<string> | undefined {
    const known = new Map<string, ReadonlySet<string> | undefined>();
    return (component) => {
        if (!known.has(component)) {
            const shape = Object.hasOwn(library, component) ? entryShape(library[component]) : undefined;
            known.set(component, shape === undefined ? undefined : new Set(Object.keys(shape.properties)));
        }
        return known.get(component);
    };
}

/**
 * The single way to start an application. It validates the document against the library (a `ComponentLibrary`; the
 * component modules must be registered already, for example with the build's `registerAll`), resolves `composed`,
 * keeps the base-language content overlay (`baseOverlay`, for `switchLocale`), builds the store (`theme`: the document's tokens over the default tree and the active names, `data`, `locale`, `app` and the `runtime` branch), applies the `<-` links, gives
 * `<sui-node>` its resolver and options, mounts the store on `host` and renders `<ui-app-root>`, which holds
 * `<sui-node state="$.app">`.
 *
 * A validation error (a warning does not count), a link that cannot be applied or a step that throws stops the run
 * before anything renders: `store` is undefined and `errors` says why. It does not throw for a bad document.
 * `options.mode` (`standalone` when absent) is how the app keeps its state: the document is validated for it (no
 * `$.server` in Standalone or Persisted) and `$.runtime.sync` starts as `{ mode, status, waiting: 0 }`, with the status
 * `standalone` or `connecting`; the host writes later statuses. `$.runtime.requests` starts empty; the host writes the
 * requests its sync client knows (docs/design/statenet-requests.md). `raise` runs the root node's `on` entry for an app
 * event (`sync.rejected`, `sync.requested`).
 *
 * Outside Full mode the document's `logic` runs in the browser (`startBrowserLogic`), every unit whatever its `runs`:
 * machines and rules look up the store's own writes, and their failures and `notify` events reach the root node's `on`
 * as `logic.failed` and `notify.<name>`. In Full mode the app server runs the server units and the browser runs only
 * the units with `runs: "client"` (`logicFor`), none when there are none.
 *
 * The first mount on a page turns on the report categories `localStorage['punyts.report']` lists and logs them to the
 * console (`startBrowserReporting`).
 *
 * The host is marked `sui-app`, and a page sheet makes an app on the body, or on an element right below it, fill the
 * viewport, with two or more apps there side by side in equal columns (`fillPage`).
 *
 * `dispose` removes the root element and the mark, unmounts, unlinks, removes the dispatcher's listeners and the node resolver
 * and options, so a second `mountApp` on a fresh host starts clean
 */
/**
 * A node written again in place keeps what its components hold in their runtime properties (a table's `body`, the
 * record list it draws its rows with): the elements and controllers of a node whose component is unchanged live on and
 * wrote those values once, so the defaults the new node takes would leave them without. Each node at the same path
 * with the same component takes the old values as the store holds them, its links left out (`peek`), except where the
 * new node sets the property itself (an editor writing a field's `error`)
 */
function keepRuntime(store: Store<AppState>, library: ComponentLibrary, tree: JsonObject, path: string, given: Given): void {
    const old = store.peek<unknown>(path);
    if (!isNodeValue(old) || (old as JsonObject)['component'] !== tree['component']) return;
    const shape = entryShape(library[String(tree['component'])]);
    for (const [name, property] of Object.entries(shape?.properties ?? {})) {
        const held = (old as JsonObject)[name];
        if (property.runtime && held !== undefined && given?.[name] === undefined) tree[name] = cloneJson(held);
    }
    for (const child of nodeChildren(tree, path, shape)) {
        if (!child.row) keepRuntime(store, library, child.node as JsonObject, child.path, child.path.slice(path.length + 1).split('.').reduce<Given>((at, key) => at?.[key], given));
    }
}

/** A node as written, walked beside its resolved tree: undefined where it has nothing (a composed component's tree) */
type Given = { readonly [key: string]: Given } | undefined;

export function mountApp(
    host: Element,
    document: AppDocument,
    library: ComponentLibrary,
    hooks: DispatchHooks & SystemHooks = {},
    options: MountOptions = {}
): MountedApp {
    startBrowserReporting();
    const mountStarted = reportClock();
    const mode = options.mode ?? 'standalone';
    const validation = validateDocument(document, library, { mode });
    if (!isValid(validation.errors)) return failed(validation.errors);
    const errors = [...validation.errors];
    const collected = collectComponentTokens(
        Object.entries(library).flatMap(([name, entry]) => (entry.tier === 'root' ? [{ file: name, shape: entry.shape }] : []))
    );
    if (!isValid(collected.errors)) return failed([...errors, ...collected.errors]);

    const resolved = resolveNode(cloneJson(document.app as unknown as JsonObject) as Node, library, document.composed);
    const extracted = extractLinks(resolved.node, { library, instances: resolved.instances });
    if (!isValid(extracted.errors)) return failed([...errors, ...extracted.errors]);
    const rowLinks = extracted.links.filter(isRowLink);
    const appLinks = extracted.links.filter((link) => !isRowLink(link));
    removeLinked(extracted.tree, extracted.links);
    const baseOverlay = extractBaseOverlay(extracted.tree, extracted.linkedPaths);
    restoreRowLinks(extracted.tree, rowLinks);

    // Each screen resolves and links as the app node does, at its own root `$.screens.{name}`; a node reference in a
    // screen resolves within that screen, as the validator checks it
    const screens = document.screens;
    let screenTrees: Record<string, Node> | undefined;
    let screenBaseOverlays: Record<string, JsonObject> | undefined;
    for (const [name, screen] of Object.entries(screens ?? {})) {
        const path = screenPath(name);
        const one = resolveNode(cloneJson(screen.root as unknown as JsonObject) as Node, library, document.composed, { path });
        Object.assign(resolved.instances, one.instances);
        const links = extractLinks(one.node, { library, instances: resolved.instances, path });
        if (!isValid(links.errors)) return failed([...errors, ...links.errors]);
        const rows = links.links.filter(isRowLink);
        appLinks.push(...links.links.filter((link) => !isRowLink(link)));
        removeLinked(links.tree, links.links, path);
        screenBaseOverlays = { ...screenBaseOverlays, [name]: extractBaseOverlay(links.tree, links.linkedPaths, path) };
        restoreRowLinks(links.tree, rows, path);
        screenTrees = { ...screenTrees, [name]: links.tree };
    }
    const apple = applePlatform(host.ownerDocument.defaultView);
    const state = initialState(document, extracted.tree, mode, screenTrees, options.embedded === true, options.device ?? randomDevice(), apple, { below: viewBelow(hooks) });
    let instanceActive: Record<string, string> = {};
    if (options.layers !== undefined && options.layers.length > 0) {
        const laid = layInstances(
            { app: state.app as unknown as JsonObject, ...(screenTrees === undefined ? {} : { screens: screenTrees as unknown as Record<string, JsonObject> }), data: state.data },
            options.layers,
            document,
            declaredProperties(library)
        );
        state.app = laid.app as unknown as Node;
        if (laid.screens !== undefined) state.screens = laid.screens as unknown as Record<string, Node>;
        state.data = laid.data;
        if (laid.route !== undefined) state.route = laid.route;
        instanceActive = laid.active;
        errors.push(...laid.warnings);
    }
    const context: MountContext = {
        host,
        document,
        library,
        componentTokens: collected.tokens,
        instances: resolved.instances,
        state,
        options: baseOptions(library, collected.tokens),
        hooks,
        mountOptions: options,
        instanceActive
    };

    const steps = mountSteps();
    for (const [name, step] of steps) {
        try {
            step.prepare?.(context);
        } catch (error) {
            report.error('mountApp step failed to prepare', { step: name, reason: String(error) });
            return failed([...errors, stepError(name)]);
        }
    }

    const store = createStore<AppState>(context.state);
    setStoreLibrary(store, library);
    store.protect(RUNTIME_PATHS.empty);
    if (context.state.route !== undefined) store.protect(ROUTE_PATH);

    const linkErrors = applyLinks(store, appLinks);
    if (linkErrors.length > 0) {
        disposeLinks(store, appLinks);
        return failed([...errors, ...linkErrors]);
    }

    const disposers: (() => void)[] = [followView(hooks, (name, below) => store.set(`${RUNTIME_PATHS.view}.below.${name}`, below as never))];
    const started: StartedContext = { ...context, store };
    for (const [name, step] of steps) {
        try {
            const dispose = step.start?.(started);
            if (dispose) disposers.push(dispose);
        } catch (error) {
            report.error('mountApp step failed to start', { step: name, reason: String(error) });
            for (const dispose of disposers.reverse()) dispose();
            disposeLinks(store, appLinks);
            return failed([...errors, stepError(name)]);
        }
    }

    // Each app's nodes render with its own library and options, so apps on different libraries share a page
    const resolver = (name: string): string | undefined => rootEntry(library, name)?.tag;
    const rootTag = ensureAppRoot(collected.tokens);
    let functions: FunctionTable | undefined;
    try {
        functions = new FunctionTable(options.functions ?? [], 'client');
    } catch (error) {
        report.error('mountApp could not install the functions', { reason: String(error) });
    }
    /** What a view's expression calls at a function path: the expression function loaded there */
    const callable = (_value: unknown, path: string): ((...args: never[]) => unknown) | undefined => functions?.expression(path);
    // The code of the functions the document and the templates of its components name loads before the app shows and
    // its logic starts: at once when it is here, else when its chunks arrive
    const loading = functions?.prepare(functionPaths([document, ...placedTemplates(library, [state.app, state.screens])]));
    if (loading === undefined) mount(host, store, '$', { callable, resolver, nodeOptions: context.options });
    const navigate =
        screens === undefined && options.leave === undefined
            ? undefined
            : (screen: string, params: JsonValue | undefined): string | undefined => {
                  // A page of the origin: the app is left for it, when its host gives a way to
                  if (isPageTarget(screen)) {
                      const href = pageHref(screen, params);
                      if (typeof href !== 'string') return href.reason;
                      if (options.leave === undefined) return `the app cannot leave its page for ${href}: its host gives no way to`;
                      options.leave(href);
                      return undefined;
                  }
                  if (screens === undefined) return `the app has no screens, so it cannot navigate to "${screen}"`;
                  const current: unknown = store.get(ROUTE_PATH as never);
                  const route = routeTo(screens, screen, params, typeof current === 'object' && current !== null ? (current as RouteState) : undefined);
                  if (isRouteRefusal(route)) return route.reason;
                  return writeRoute(store as never, ROUTE_PATH, route) ? undefined : `the store refused the write to ${ROUTE_PATH}`;
              };
    const screenRoots = Object.keys(screens ?? {}).map(screenPath);
    const dispatcher = createDispatcher({
        host,
        store,
        library,
        instances: resolved.instances,
        rootPath: APP_PATH,
        roots: screenRoots,
        hooks,
        recordHover: usesRaisedHover(document),
        // An app its host lets be the page (`leave`) is the page's own, even when mounted in an element of it
        pageKeys: options.embedded !== true || options.leave !== undefined,
        keyEvents: raisedKeyEvents(document),
        ...(navigate === undefined ? {} : { navigate })
    });
    // The page's own app hears Back and Forward as `address.moved`, with the address they went to
    const view = host.ownerDocument.defaultView;
    const moved = (): void => {
        if (view !== null) dispatcher.raise('address.moved', pageAddress(view));
    };
    if (options.leave !== undefined) view?.addEventListener('popstate', moved);
    // The apps the components below ask for by name are mounted here, each on its own root
    const stopApps = options.apps === undefined ? undefined : answerAppRequests(host, options.apps, mountApp);
    const root = host.appendChild(host.ownerDocument.createElement(rootTag));
    // An app on the body, or right below it, fills the viewport; apps there sit side by side
    const unfill = fillPage(host);
    const appTag = rootEntry(library, APP_COMPONENT)?.tag;
    const screenView: ScreenView | undefined =
        screens === undefined
            ? undefined
            : startScreens({
                  host,
                  store: store as never,
                  screens: Object.keys(screens),
                  ...(appTag === undefined ? {} : { appTag })
              });
    /** The root (`$.app` or a screen's) that a node written at `path` goes below; undefined for any other path */
    const baseOf = (path: string): string | undefined => [APP_PATH, ...screenRoots].find((base) => path.startsWith(`${base}.`));

    let disposed = false;
    const instances = resolved.instances;
    /** Removes the links of the node at `path` and below, before the node is replaced or removed */
    const dropLinks = (path: string): void => {
        const gone = appLinks.filter((link) => atOrBelow(link.statePath, path));
        disposeLinks(store, gone);
        for (const link of gone) {
            appLinks.splice(appLinks.indexOf(link), 1);
            waiting.delete(link);
        }
        watchWaiting();
    };
    /**
     * The links of written nodes that the store refused because their target did not exist yet: a host can write a node
     * before the synced data it links to has arrived. Each stays linked to `$.runtime.empty` and is applied once a write
     * reaches its target or a branch above it (the whole `$.data` a load replaces)
     */
    const waiting = new Set<Link>();
    let watching: string[] = [];
    let retryQueued = false;
    const retryWaiting = (): void => {
        retryQueued = false;
        if (disposed) return;
        const ready = [...waiting].filter((link) => store.get(link.target as never) !== undefined);
        for (const link of ready) waiting.delete(link);
        // A target that exists and is still refused is a loop: reported, not waited for
        for (const error of applyLinks(store, ready)) hooks.onError?.(error);
        watchWaiting();
    };
    const onTargetWrite = (): void => {
        if (retryQueued) return;
        retryQueued = true;
        // After the write that made the target has finished notifying, so the link is not re-pointed inside its events
        queueMicrotask(retryWaiting);
    };
    /** Listens at each waiting target and the branches above it below `$`, and nowhere else */
    const watchWaiting = (): void => {
        const paths = new Set<string>();
        for (const link of waiting) for (const path of pathAndParents(link.target)) paths.add(path);
        const gone = watching.filter((path) => !paths.has(path));
        const added = [...paths].filter((path) => !watching.includes(path));
        if (gone.length > 0) store.off(gone, onTargetWrite);
        if (added.length > 0) store.on(added, onTargetWrite);
        watching = [...paths];
    };
    let stopLogic: (() => void) | undefined;
    const startLogic = (): void => {
        if (disposed || document.logic === undefined) return;
        const startBrowserLogic = browserLogic();
        if (startBrowserLogic === undefined) {
            // The runtime loads the `logic` package before it mounts a document with logic; a host that mounts one
            // without loading it gets the app without its logic
            report.error('mountApp has no logic code loaded: the logic of the document does not run');
            return;
        }
        try {
            // A Full-mode app runs its server units on the authority and its browser units (`runs: "client"`) here
            stopLogic = startBrowserLogic({
                store: store as never,
                document,
                library,
                tree: resolved,
                raise: (name, payload) => {
                    if (!disposed) dispatcher.raise(name as AppEventName, payload);
                },
                ...(functions ? { functions } : {}),
                request: options.request ?? (options.embedded === true ? EMBEDDED_REQUESTS : pageRequests(host)),
                ...(options.hardIp !== undefined && { hardIp: options.hardIp }),
                ...(options.leave !== undefined ? { leave: options.leave } : {}),
                ...(options.open !== undefined ? { open: options.open } : {}),
                ...(options.browser !== undefined ? { browser: options.browser } : options.embedded === true ? {} : { browser: pageBrowser(host) }),
                command: (path, name, value) => {
                    if (!disposed) dispatcher.command(path, name, value);
                },
                ...(mode === 'full' ? { side: 'client' as const } : {})
            });
        } catch (error) {
            report.error('mountApp could not start the logic', { reason: String(error) });
        }
    };
    if (loading === undefined) startLogic();
    else
        void loading.then(() => {
            if (disposed) return;
            mount(host, store, '$', { callable, resolver, nodeOptions: context.options });
            if (isReported(REPORT.mount)) report(REPORT.mount, 'App rendered after its functions loaded', { ms: elapsed(mountStarted) });
            startLogic();
        });
    // Nodes that hold key bindings name them for a screen reader; a screen shown later is marked when the route moves
    const shortcuts = state.runtime.keys as unknown as { path: string; aria: string }[];
    const markKeys = (): void => {
        if (!disposed) markKeyShortcuts(host, shortcuts, [APP_PATH, ...screenRoots]);
    };
    markKeys();
    if (shortcuts.length > 0) {
        store.on([ROUTE_PATH, `${ROUTE_PATH}.$all`], markKeys);
        disposers.push(() => store.off([ROUTE_PATH, `${ROUTE_PATH}.$all`], markKeys));
    }
    if (isReported(REPORT.mount)) {
        report(REPORT.mount, 'App mounted', {
            mode,
            screens: Object.keys(screens ?? {}).length,
            steps: steps.length,
            links: appLinks.length,
            warnings: errors.length,
            functions: loading === undefined ? 'ready' : 'loading',
            ms: elapsed(mountStarted)
        });
    }
    return {
        store,
        baseOverlay,
        screenBaseOverlays,
        baseLocale: context.state.locale,
        errors,
        raise(name, payload): void {
            if (!disposed) dispatcher.raise(name, payload);
        },
        visibleScreen: () => screenView?.visible(),
        navigate(screen, params): string | undefined {
            if (disposed) return `the app is disposed, so it cannot navigate to "${screen}"`;
            return navigate === undefined ? `the app has no screens, so it cannot navigate to "${screen}"` : navigate(screen, params);
        },
        writeNode(path, node, writeOptions): BuildError[] {
            const refused = [buildError('SUI-RUN-WRITE', { path, statePath: path })];
            const base = baseOf(path);
            if (disposed || base === undefined || !isNodeValue(node)) return refused;
            const one = resolveNode(cloneJson(node as unknown as JsonObject) as Node, library, document.composed, { path });
            if (!isValid(one.errors)) return one.errors;
            const ancestors = ancestorsOf(JSON.parse(JSON.stringify(store.get(base))) as JsonObject, path, one.node, base);
            if (ancestors.length === 0) return refused;
            // A shape component renders only in a drawing or a scene: one that `<sui-node>` would render is refused
            const misplaced = refusedChildren(one.node, path, library, slotAccepts(library, ancestors[ancestors.length - 1], path));
            if (misplaced.length > 0) return misplaced;
            for (const key of Object.keys(instances)) if (atOrBelow(key, path)) delete instances[key];
            Object.assign(instances, one.instances);
            const extracted = extractLinks(one.node, { library, instances, path, ancestors });
            if (!isValid(extracted.errors)) return extracted.errors;
            const rows = extracted.links.filter(isRowLink);
            const links = extracted.links.filter((link) => !isRowLink(link));
            removeLinked(extracted.tree, extracted.links, path);
            restoreRowLinks(extracted.tree, rows, path);
            dropLinks(path);
            keepRuntime(store, library, extracted.tree, path, node as unknown as Given);
            if (!store.set(path as never, extracted.tree as never, writeOptions)) return refused;
            appLinks.push(...links);
            // The node is already rendered and a new store link notifies nobody, so each property is first linked to the
            // empty record and then re-pointed at its target: a re-point notifies the listeners the new node registered
            for (const link of links) store.link(`${link.statePath}.${link.key}`, RUNTIME_PATHS.empty);
            const linkErrors = applyLinks(store, links);
            const missing = links.filter((link) => !isLinkApplied(store, link) && store.get(link.target as never) === undefined);
            if (missing.length > 0) {
                for (const link of missing) waiting.add(link);
                watchWaiting();
            }
            return linkErrors;
        },
        removeNode(path, writeOptions): boolean {
            if (disposed || baseOf(path) === undefined) return false;
            dropLinks(path);
            for (const key of Object.keys(instances)) if (atOrBelow(key, path)) delete instances[key];
            return store.delete(path as never, writeOptions);
        },
        dispose(): void {
            if (disposed) return;
            disposed = true;
            stopLogic?.();
            dispatcher.dispose();
            stopApps?.();
            view?.removeEventListener('popstate', moved);
            screenView?.dispose();
            root.remove();
            unfill();
            unmount(host);
            for (const dispose of disposers.reverse()) {
                try {
                    dispose();
                } catch (error) {
                    report.error('mountApp step failed to dispose', { reason: String(error) });
                }
            }
            waiting.clear();
            watchWaiting();
            disposeLinks(store, appLinks);
            if (isReported(REPORT.mount)) report(REPORT.mount, 'App unmounted', { mode });
        }
    };
}

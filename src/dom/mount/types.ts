import type { Store, WriteOptions } from '@punyts/state';
import type { NodeOptions } from '@punyts/stateui';
import type { BuildError } from '../../core/errors/index.js';
import type { ComponentToken } from '../../core/theme/index.js';
import type { Presentation } from '../../core/theme/presentation.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import type { LeaveAdapter, RouteState } from '../../core/route/index.js';
import type { AppInstance } from '../../core/snapshot/index.js';
import type { FunctionCatalog } from '../../core/functions/index.js';
import type { LogicBrowserAdapter, LogicRequestAdapter } from '../../core/logic/index.js';
import type { AppDocument, AppEventName, JsonObject, JsonValue, Node } from '../../core/types.js';
import type { AppMode } from '../../core/validate/index.js';
import type { AppHost } from '../embed/types.js';
import type { BrowserHardIp } from '../hardip/hostFunctions.js';
import type { DispatchHooks } from '../on/index.js';
import type { SystemHooks } from '../theme/system.js';
import type { Breakpoint } from '../../core/layout/breakpoints.js';

/** The shape of the store `mountApp` builds */
export interface AppState {
    /** Every token value (the document's over the default tree) and the active overlay name per kind */
    theme: {
        tokens: JsonObject;
        active: Record<string, string>;
        /** The active theme's presentation: the defaults of the properties it sets (docs/design/theme-presentation.md) */
        presentation?: Presentation;
        /** True while the app is narrower than the `sm` breakpoint, where the presentation's `narrow` defaults apply */
        narrow?: boolean;
    };
    /** A copy of the document's `data` */
    data: JsonObject;
    /** The document's locale; `"en"` when it gives none */
    locale: string;
    /** The resolved `app` tree, without its `<-` links (they are store aliases) */
    app: Node;
    /** The events the nodes raised, by node path (`$.raised.<node path>.<event>`, `dom/on/raised.ts`); empty at start */
    raised: JsonObject;
    /** The logic's working values (`logic.work`), which its engine starts; empty at start */
    work: JsonObject;
    /** Each screen's resolved root by name, without its `<-` links; only for a document with screens */
    screens?: Record<string, Node>;
    /** The visible screen and its params; only for a document with screens. Protected: only `navigate` writes it */
    route?: RouteState;
    /** Never from the document: controller state and shared values */
    runtime: {
        /** The runtime branch of each node (`runtimePath`) */
        nodes: JsonObject;
        /** Icon path data, written by the host's `load` message */
        icons: JsonObject;
        assets: JsonObject;
        /** The shared empty record that record views and `current` point at; protected, so nothing writes into it */
        empty: JsonObject;
        /**
         * Which device the app runs on (`MountOptions.device`): a component that records an act writes it with the time,
         * as a button's `pressed` does, so two devices pressing at once are two changes
         */
        device: string;
        /** The sync status the host writes: the mode, `standalone`, `connecting`, `online` or `offline`, and the changes waiting */
        sync: { mode: AppMode; status: string; waiting: number };
        /** The requests that wait for the owner, as the host's sync client knows them, by id (docs/design/statenet-requests.md) */
        requests: JsonObject;
        /**
         * The window the app is shown in: `below` says for each breakpoint whether the window is narrower than it, on the
         * scale of `hideBelow` and `showBelow`. The mount follows it with media queries; browser logic reads it
         */
        view: { below: Record<Breakpoint, boolean> };
        /** True for an app mounted inside another's component (`MountOptions.embedded`): it leaves the document title alone */
        embedded?: boolean;
        /**
         * The key bindings of the app and its screens, in tree order (`key.<chord>` entries, docs/design/stateui-page-gaps.md):
         * the chord, how a person reads it and how `aria-keyshortcuts` writes it on this platform, and the node's path. A
         * help screen or palette shows them
         */
        keys: JsonValue[];
    };
}

/** What a step sees while it prepares */
export interface MountContext {
    host: Element;
    document: AppDocument;
    library: ComponentLibrary;
    /** The component tokens the library's shapes declare (E3.11), each once, sorted by path */
    componentTokens: readonly ComponentToken[];
    /** The composed names expanded at each state path (`ResolveResult.instances`) */
    instances: Readonly<Record<string, string[]>>;
    /** The initial state before the store is created: `prepare` may replace `theme` and `locale` */
    state: AppState;
    /** The options given to `<sui-node>`; `prepare` may add `theme` and extend `reflect` */
    options: NodeOptions;
    hooks: DispatchHooks & SystemHooks;
    /** The options `mountApp` was called with */
    mountOptions: MountOptions;
    /** The instance's active overlay names that the app still has; the theme step lays them over the document's */
    instanceActive: Readonly<Record<string, string>>;
}

/** What a step sees in `start`: the store is there, links are applied, nothing has rendered yet */
export interface StartedContext extends MountContext {
    store: Store<AppState>;
}

/**
 * A plug-in step of `mountApp`. Epic 3 registers the theme (E3.4) and locale (E3.19) steps instead of
 * `mountApp` knowing them. `prepare` runs before the store exists, `start` after links are applied and before the
 * first render; `start` may return a function that `dispose` calls
 */
export interface MountStep {
    prepare?(context: MountContext): void;
    start?(context: StartedContext): (() => void) | void;
}

/** How `mountApp` mounts an app */
export interface MountOptions {
    /** How the app keeps its state; `standalone` when absent */
    mode?: AppMode;
    /**
     * The device the app runs on, written to `$.runtime.device` (a host with a sync client passes its client id); a
     * random id made for the mount when absent
     */
    device?: string;
    /**
     * Whether an app with screens keeps `$.route` in the URL fragment of its window (`#/product?id=p42`): read on start,
     * pushed on navigation, followed on the back button and a hash change. True when absent; a host that embeds the app
     * in a page whose URL it must not touch (a preview) passes false
     */
    route?: boolean;
    /**
     * The layers laid over the definition's values before the store exists (`layInstances`), lowest first: an org's
     * defaults, then the person's instance (docs/design/instance-layers-and-history.md). Each is the articulation of the
     * app node and the screens, data, the route and the active overlay names. A screen or an overlay name the app no
     * longer has falls back with a `SUI-INSTANCE-STALE` warning in `errors`. The document is never written
     */
    layers?: readonly AppInstance[];
    /**
     * The function catalogs the operator installed (libraries' and the host's). The functions the document names that
     * run in the browser are loaded before the logic starts; without them a unit or call naming a function fails when it
     * runs
     */
    functions?: readonly FunctionCatalog[];
    /**
     * The page's app host: what an `embeddedApp` below asks for an app by name. Without it the component shows its label
     */
    apps?: AppHost;
    /**
     * Makes the calls of the document's request effects (`LogicEffect.route`). Absent: `relayRequests` of the page's own
     * origin, the browser edge that served it; for an `embedded` app none (`EMBEDDED_REQUESTS`), so an app inside another
     * never calls a route with the viewer's cookies unless its host passes an adapter
     */
    request?: LogicRequestAdapter;
    /**
     * The app the browser's hard IP primitives run for and its workspace's direct connections: with it the logic has
     * `$.functions.host.http`, relayed through `request` to the edge or, for a direct endpoint, called with `fetch`
     */
    hardIp?: BrowserHardIp;
    /**
     * Loads another page of the app's origin, for `navigate` with a `/…` target (`pageLeave` loads it in the window).
     * Absent: such a `navigate` fails, so only an app its host lets be the page leaves it
     */
    leave?: LeaveAdapter;
    /**
     * Opens a page of the app's origin in a new tab, for `navigate` with `tab: true` (`pageOpen` opens it from the
     * window). Absent: such a `navigate` fails
     */
    open?: LeaveAdapter;
    /**
     * Does what the document's browser effects ask of the window (`LogicEffect.browser`: the clipboard, values kept in
     * this browser). Absent: `pageBrowser` of the page's window; for an `embedded` app none, so an app inside another
     * neither writes the clipboard nor reads what the page keeps unless its host passes an adapter
     */
    browser?: LogicBrowserAdapter;
    /**
     * True when the app is mounted inside another app's component: `$.runtime.embedded` is set, so the app leaves the
     * document's title alone. The app host's answer sets it, with `route: false`
     */
    embedded?: boolean;
}

/** What `mountApp` returns */
export interface MountedApp {
    /** The store mounted on the host; undefined when `errors` holds an error and nothing was rendered */
    store: Store<AppState> | undefined;
    /** The content of the application as mounted, as an overlay of every unlinked `_` property; undefined with `store` */
    baseOverlay: JsonObject | undefined;
    /**
     * The content of each screen as mounted, by screen name, relative to `$.screens.{name}`: the base-language entries
     * of `switchLocale`'s `screens`. Undefined without screens or without `store`
     */
    screenBaseOverlays: Record<string, JsonObject> | undefined;
    /** The language of `baseOverlay`: the document's `locale`, `"en"` when it gives none; undefined with `store` */
    baseLocale: string | undefined;
    /** Validation warnings, or the errors that stopped the run; empty for a clean document */
    errors: BuildError[];
    /** Runs the root node's `on` entry for an app event with the payload; nothing when the app did not mount */
    raise(name: AppEventName, payload?: unknown): void;
    /** The screen that shows (`$.route.screen` once mounted); undefined for an app without screens */
    visibleScreen(): string | undefined;
    /** Runs `navigate`: moves `$.route` to `screen` with `params`. Returns why it cannot, undefined when it moved */
    navigate(screen: string, params?: JsonValue): string | undefined;
    /**
     * Mounts a node written after start at `path` (below `$.app` or a screen's `$.screens.{name}`), as a load would: component defaults and composed
     * components resolved, its `<-` links applied (node references resolve against the whole app) and the links of the
     * node it replaces removed. A plain store write of a node does none of this. Returns the errors; empty when it mounted.
     * A link whose target does not exist yet is returned as `SUI-LINK-MISSING` and still waits: the property reads
     * `$.runtime.empty` until a write makes the target (or a branch above it, such as the whole `$.data`), and then the
     * link is applied in a microtask, unless the node was replaced or removed first
     */
    writeNode(path: string, node: Node, options?: WriteOptions): BuildError[];
    /** Removes the node at `path` with its links. False when nothing was removed */
    removeNode(path: string, options?: WriteOptions): boolean;
    /** Unmounts, unlinks and removes listeners. Safe to call more than once */
    dispose(): void;
}

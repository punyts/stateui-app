import type { ComponentLibrary } from '../core/resolve/index.js';
import type { FunctionCatalog } from '../core/functions/index.js';
import type { ComponentOverlays } from '../core/locale/index.js';
import type { mountApp } from '../dom/mount/index.js';
import type { RuntimeCore, RuntimeCoreOptions } from './createRuntime.js';

/** The global the page bundle sets: `window.stateuiPage` */
export const PAGE_GLOBAL = 'stateuiPage';

/**
 * What the page bundle (`dist/runtime-bundle/<page>.js`, the `core` runtime package with its loader) gives a page that
 * mounts apps in its own elements: the component library of the packages loaded so far, their function catalogs and
 * locale overlays, the loads of the other packages, `mountApp` with them at hand, and the runtime for an app whose host
 * drives it with messages (a live app synced by its host), mounted `inPage`
 */
export interface StateuiPage {
    /** The library of the packages loaded so far; the same object as packages add to it */
    readonly library: ComponentLibrary;
    /** The function catalogs of the packages loaded so far */
    functions(): readonly FunctionCatalog[];
    readonly componentOverlays: ComponentOverlays;
    /**
     * Loads the runtime packages the components of `document` (an app document, or any value holding nodes) are in,
     * and the `logic` package when it has `logic`, beside the page bundle's script. Call it before `mountApp`, which runs
     * no logic without it; it never rejects, and a package that failed leaves its components out of `library`
     */
    loadPackages(document: unknown): Promise<void>;
    readonly mountApp: typeof mountApp;
    /**
     * `createRuntime` in the page: on `host`, with the library, its functions and overlays, `inPage`, no route, and the
     * packages and the 3D chunk looked for beside the page bundle's script; `apps` is the page's app host for its `embeddedApp` nodes, and `live` answers the `live` browser effect of an app with the window
     */
    createRuntime(options: Pick<RuntimeCoreOptions, 'host' | 'nonce' | 'post' | 'apps' | 'request' | 'window' | 'live'>): RuntimeCore;
}

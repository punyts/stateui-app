import { mountApp } from '@punyts/stateui-app';
import { createPackageSet, createRuntime, PAGE_GLOBAL } from '@punyts/stateui-app/runtime';
import type { StateuiPage } from '@punyts/stateui-app/runtime';
import { core, manifest } from 'virtual:runtime-core';
import { PLACEHOLDER, withPlaceholder } from './placeholder.ts';

/**
 * Entry of the page's `core` runtime package: the script a page loads to mount apps in its own elements rather than in
 * frames. It registers the `core` components, loads the other packages from beside its own script when a document uses
 * their components, and sets `window.stateuiPage` (`StateuiPage`), which a host script (the live view of
 * `@punyts/statenet/stateui`) and the page's own scripts use
 */
/** The folder of this script: the server serves the packages and the 3D chunk beside it */
const script = document.currentScript instanceof HTMLScriptElement ? document.currentScript.src : '';
const chunkBase = script === '' ? './' : new URL('./', script).href;
const packages = createPackageSet(window, { core: withPlaceholder(core), manifest, placeholder: PLACEHOLDER, base: chunkBase });

const page: StateuiPage = {
    library: packages.library,
    functions: () => packages.functions(),
    componentOverlays: packages.componentOverlays,
    loadPackages: (document) => packages.prepare([document]) ?? Promise.resolve(),
    mountApp,
    createRuntime: (options) =>
        createRuntime({ ...options, library: packages.library, componentOverlays: packages.componentOverlays, packages, inPage: true, chunkBase })
};

(window as unknown as Record<string, unknown>)[PAGE_GLOBAL] = page;

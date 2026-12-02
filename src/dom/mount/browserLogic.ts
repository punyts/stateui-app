import type { BrowserLogicOptions } from './logic.js';

/** Starts a document's logic in the browser: `startBrowserLogic` of `./logic.ts` */
export type StartBrowserLogic = (options: BrowserLogicOptions) => (() => void) | undefined;

let installed: StartBrowserLogic | undefined;

/**
 * Makes `mountApp` run documents' logic with `start`. `./logic.ts` installs itself when it loads: the package barrel
 * `@punyts/stateui-app` imports it, and in the browser runtime the `logic` package brings it, so the `core` package
 * mounts apps without the logic code (docs/design/stateui-runtime-packages.md)
 */
export function installBrowserLogic(start: StartBrowserLogic): void {
    installed = start;
}

/** The installed `startBrowserLogic`; undefined until the logic code has loaded */
export function browserLogic(): StartBrowserLogic | undefined {
    return installed;
}

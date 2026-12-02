import { startRuntime, createPackageSet } from '@punyts/stateui-app/runtime';
import { core, manifest } from 'virtual:runtime-core';
import { PLACEHOLDER, withPlaceholder } from './placeholder.ts';

/**
 * Entry of the frame's `core` runtime package: the one script the runtime page loads (E7.2), which loads the other
 * packages beside it (`./<hash>.js`) when a document uses their components.
 *
 * The page is static, so it cannot carry the per-load nonce in its body. The host puts the nonce in the URL
 * fragment (`<runtime path>/<hash>.html#<nonce>`): a fragment is never sent to the server, and the page reads it
 * here. Without a well-formed nonce the runtime does not start, so a page opened by hand does nothing.
 */
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

const nonce = window.location.hash.slice(1);

if (NONCE_PATTERN.test(nonce)) {
    const packages = createPackageSet(window, { core: withPlaceholder(core), manifest, placeholder: PLACEHOLDER });
    startRuntime(window, window.parent, nonce, packages.library, { componentOverlays: packages.componentOverlays, packages });
}

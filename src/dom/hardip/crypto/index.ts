import { createCrypto } from '../../../core/hardip/crypto/crypto.js';
import type { CryptoCore } from '../../../core/hardip/crypto/crypto.js';
import { webCrypto } from './webCrypto.js';

export { webCrypto } from './webCrypto.js';

/** The browser's crypto: WebCrypto on the client side, so every operation with a private or secret key is refused */
export function browserCrypto(source: globalThis.Crypto = globalThis.crypto): CryptoCore {
    return createCrypto(webCrypto(source), 'client');
}

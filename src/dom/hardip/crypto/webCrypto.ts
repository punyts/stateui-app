import type { Crypto, CryptoJwk, CryptoKeyPair, HashAlgorithm, SignAlgorithm } from '../../../core/hardip/crypto/types.js';

/** WebCrypto's name of each hash */
const HASH_NAMES: Readonly<Record<HashAlgorithm, string>> = { sha1: 'SHA-1', sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' };

/** WebCrypto's parameters of each signature algorithm, to import a key and to sign or verify */
const SIGN_PARAMS: Readonly<Record<SignAlgorithm, { key: EcKeyImportParams | RsaHashedImportParams; use: EcdsaParams | AlgorithmIdentifier }>> = {
    ES256: { key: { name: 'ECDSA', namedCurve: 'P-256' }, use: { name: 'ECDSA', hash: 'SHA-256' } },
    RS256: { key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, use: { name: 'RSASSA-PKCS1-v1_5' } }
};

/** The fields of a JWK, without `use`, `key_ops` or `alg`, which WebCrypto would check against the import */
function plainJwk(key: CryptoJwk): JsonWebKey {
    const { kty, crv, x, y, n, e, d, p, q, dp, dq, qi } = key;
    return Object.fromEntries(Object.entries({ kty, crv, x, y, n, e, d, p, q, dp, dq, qi }).filter(([, value]) => value !== undefined)) as JsonWebKey;
}

/**
 * The crypto adapter over WebCrypto (`crypto.subtle` and `crypto.getRandomValues`), which browsers and Node both have:
 * one adapter for the browser and the edge. It holds no policy; `createCrypto` wraps it for a side
 */
export function webCrypto(source: globalThis.Crypto = globalThis.crypto): Crypto {
    const subtle = source.subtle;
    return {
        async digest(algorithm, data) {
            return new Uint8Array(await subtle.digest(HASH_NAMES[algorithm], data as BufferSource));
        },
        async hmac(algorithm, key, data) {
            const imported = await subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: HASH_NAMES[algorithm] }, false, ['sign']);
            return new Uint8Array(await subtle.sign('HMAC', imported, data as BufferSource));
        },
        async sign(algorithm, privateKey, data) {
            const params = SIGN_PARAMS[algorithm];
            const imported = await subtle.importKey('jwk', plainJwk(privateKey), params.key, false, ['sign']);
            return new Uint8Array(await subtle.sign(params.use, imported, data as BufferSource));
        },
        async verify(algorithm, publicKey, data, signature) {
            const params = SIGN_PARAMS[algorithm];
            const imported = await subtle.importKey('jwk', plainJwk(publicKey), params.key, false, ['verify']);
            return subtle.verify(params.use, imported, signature as BufferSource, data as BufferSource);
        },
        async generateKeyPair(): Promise<CryptoKeyPair> {
            const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
            const [publicKey, privateKey] = await Promise.all([subtle.exportKey('jwk', pair.publicKey), subtle.exportKey('jwk', pair.privateKey)]);
            const pick = (key: JsonWebKey): CryptoJwk => ({ kty: 'EC', crv: key.crv, x: key.x, y: key.y, ...(key.d === undefined ? {} : { d: key.d }) });
            return { publicKey: pick(publicKey), privateKey: pick(privateKey) };
        },
        randomBytes(length) {
            return source.getRandomValues(new Uint8Array(length));
        }
    };
}

import type { CryptoCore } from './crypto.js';
import { base64urlOf, concatBytes, decodeBytes, utf8Bytes } from './encoding.js';
import type { CryptoJwk } from './types.js';
import { cryptoFail } from './types.js';

/** The seconds a VAPID JWT is valid: 12 hours */
export const VAPID_LIFETIME = 12 * 3600;

/**
 * A server's VAPID keys (RFC 8292): the public key as browsers take it (the uncompressed P-256 point, base64url), the
 * private scalar (base64url), and the contact the push services may reach (`mailto:` or `https:`)
 */
export interface VapidKeys {
    readonly publicKey: string;
    readonly privateKey: string;
    readonly subject: string;
}

/** The JSON of a JWT part as base64url */
function part(value: object): string {
    return base64urlOf(utf8Bytes(JSON.stringify(value)));
}

/**
 * A JWT signed with ES256 (RFC 7515, 7519): header `{ typ: 'JWT', alg: 'ES256' }`, the claims, and the signature as r
 * and s. Edge only
 */
export async function signJwtEs256(crypto: CryptoCore, claims: Readonly<Record<string, unknown>>, privateKey: CryptoJwk): Promise<string> {
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
    return `${unsigned}.${base64urlOf(await crypto.signBytes('ES256', privateKey, unsigned))}`;
}

/** Why VAPID keys are not a P-256 key pair with a contact; undefined when they are */
export function vapidKeysProblem(keys: VapidKeys): string | undefined {
    const point = decodeBytes(keys.publicKey, 'base64url');
    const scalar = decodeBytes(keys.privateKey, 'base64url');
    if (point === undefined || scalar === undefined || keys.publicKey === '' || keys.privateKey === '') return 'the keys are not base64url';
    if (point.length !== 65 || point[0] !== 4 || scalar.length !== 32) return 'the keys are not a P-256 key pair';
    if (!/^(mailto:|https:)/.test(keys.subject)) return 'the subject is not a mailto: or https: address';
    return undefined;
}

/** The private key of VAPID keys as a JWK; a `SUI-LOGIC-CRYPTO-KEY` failure when they are not a P-256 key pair with a contact */
export function vapidPrivateJwk(keys: VapidKeys): CryptoJwk {
    const problem = vapidKeysProblem(keys);
    if (problem !== undefined) cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: 'VAPID', reason: problem });
    const point = decodeBytes(keys.publicKey, 'base64url') as Uint8Array;
    return { kty: 'EC', crv: 'P-256', x: base64urlOf(point.subarray(1, 33)), y: base64urlOf(point.subarray(33)), d: keys.privateKey };
}

/**
 * The `Authorization` header of a push to `endpoint`: `vapid t=<JWT>, k=<public key>`, the JWT for the endpoint's
 * origin, valid for `VAPID_LIFETIME` seconds from `now` (milliseconds). Edge only
 */
export async function vapidAuthorization(crypto: CryptoCore, endpoint: string, keys: VapidKeys, now: number = Date.now()): Promise<string> {
    const jwt = await signJwtEs256(crypto, { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + VAPID_LIFETIME, sub: keys.subject }, vapidPrivateJwk(keys));
    return `vapid t=${jwt}, k=${keys.publicKey}`;
}

/** A new VAPID key pair: the public point and private scalar, base64url. Edge only */
export async function generateVapidKeys(crypto: CryptoCore): Promise<{ readonly publicKey: string; readonly privateKey: string }> {
    const { privateKey } = await crypto.generateKeyPair('ES256');
    const x = decodeBytes(privateKey.x ?? '', 'base64url');
    const y = decodeBytes(privateKey.y ?? '', 'base64url');
    if (x === undefined || y === undefined || privateKey.d === undefined) return cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: 'VAPID', reason: 'the generated key has no point' });
    return { publicKey: base64urlOf(concatBytes(Uint8Array.of(4), x, y)), privateKey: privateKey.d };
}

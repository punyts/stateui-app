import type { LogicSide } from '../../logic/types.js';
import { bytesOf, encodeBytes, sameBytes, utf8Bytes } from './encoding.js';
import type { ByteEncoding, Crypto, CryptoJwk, CryptoKeyPair, HashAlgorithm, SignAlgorithm } from './types.js';
import { BYTE_ENCODINGS, HASH_ALGORITHMS, SIGN_ALGORITHMS, cryptoFail } from './types.js';

/** The most bytes one crypto call reads */
export const MAX_CRYPTO_BYTES = 16 * 1024 * 1024;

/** The most random bytes one call gives */
export const MAX_RANDOM_BYTES = 1024;

/** Data to hash, MAC or sign: text (as its UTF-8 bytes) or bytes */
export type CryptoData = string | Uint8Array;

/**
 * The crypto primitive of one node: the adapter's operations with the policy around them. Algorithms, encodings and
 * sizes are closed lists and limits. On the browser (`client`) every operation that needs a private or secret key is
 * refused (`SUI-LOGIC-CRYPTO-SECRET`): the browser hashes, verifies with a public key and draws random bytes
 */
export interface CryptoCore {
    readonly side: LogicSide;
    /** The digest of the data, in an encoding (hex when absent) */
    hash(algorithm: HashAlgorithm, data: CryptoData, encoding?: ByteEncoding): Promise<string>;
    /** The HMAC of the data with a secret, in an encoding (hex when absent). Edge only */
    hmac(algorithm: HashAlgorithm, secret: CryptoData, data: CryptoData, encoding?: ByteEncoding): Promise<string>;
    /** Whether a signature is the HMAC of the data, compared in constant time; false for a signature not in the encoding. Edge only */
    hmacVerify(algorithm: HashAlgorithm, secret: CryptoData, data: CryptoData, signature: string, encoding?: ByteEncoding): Promise<boolean>;
    /** The signature of the data with a private key, in an encoding (base64url when absent). Edge only */
    sign(algorithm: SignAlgorithm, privateKey: CryptoJwk, data: CryptoData, encoding?: ByteEncoding): Promise<string>;
    /** Whether a signature of the data is the public key's; false for a signature not in the encoding */
    verify(algorithm: SignAlgorithm, publicKey: CryptoJwk, data: CryptoData, signature: string, encoding?: ByteEncoding): Promise<boolean>;
    /** `length` random bytes, from 1 to `MAX_RANDOM_BYTES`, in an encoding (base64url when absent) */
    random(length: number, encoding?: ByteEncoding): string;
    /** A new key pair. Edge only */
    generateKeyPair(algorithm: 'ES256'): Promise<CryptoKeyPair>;
    /** The raw digest, for formats built on the core */
    digestBytes(algorithm: HashAlgorithm, data: CryptoData): Promise<Uint8Array>;
    /** The raw HMAC, for formats built on the core. Edge only */
    hmacBytes(algorithm: HashAlgorithm, secret: CryptoData, data: CryptoData): Promise<Uint8Array>;
    /** The raw signature, for formats built on the core. Edge only */
    signBytes(algorithm: SignAlgorithm, privateKey: CryptoJwk, data: CryptoData): Promise<Uint8Array>;
}

function bytes(data: CryptoData, name: string): Uint8Array {
    if (typeof data !== 'string' && !(data instanceof Uint8Array)) cryptoFail('SUI-LOGIC-CRYPTO-INPUT', { name, target: 'text or bytes' });
    const value = typeof data === 'string' ? utf8Bytes(data) : data;
    if (value.length > MAX_CRYPTO_BYTES) cryptoFail('SUI-LOGIC-CRYPTO-SIZE', { name, actual: value.length, limit: MAX_CRYPTO_BYTES });
    return value;
}

function hashAlgorithm(algorithm: string): HashAlgorithm {
    return HASH_ALGORITHMS.includes(algorithm as HashAlgorithm) ? (algorithm as HashAlgorithm) : cryptoFail('SUI-LOGIC-CRYPTO-ALGORITHM', { name: String(algorithm), other: HASH_ALGORITHMS.join(', ') });
}

function signAlgorithm(algorithm: string): SignAlgorithm {
    return SIGN_ALGORITHMS.includes(algorithm as SignAlgorithm) ? (algorithm as SignAlgorithm) : cryptoFail('SUI-LOGIC-CRYPTO-ALGORITHM', { name: String(algorithm), other: SIGN_ALGORITHMS.join(', ') });
}

function byteEncoding(encoding: string): ByteEncoding {
    return BYTE_ENCODINGS.includes(encoding as ByteEncoding) ? (encoding as ByteEncoding) : cryptoFail('SUI-LOGIC-CRYPTO-ALGORITHM', { name: String(encoding), other: BYTE_ENCODINGS.join(', ') });
}

/** A JWK of the algorithm's key type: a private key holds `d`, a public key does not */
function jwk(key: CryptoJwk, algorithm: SignAlgorithm, kind: 'public' | 'private'): CryptoJwk {
    if (key === null || typeof key !== 'object') return cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: algorithm, reason: 'it is not a JSON Web Key' });
    const fields = algorithm === 'ES256' ? (['x', 'y'] as const) : (['n', 'e'] as const);
    if (algorithm === 'ES256' && (key.kty !== 'EC' || key.crv !== 'P-256')) cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: algorithm, reason: 'it is not a P-256 key' });
    if (algorithm === 'RS256' && key.kty !== 'RSA') cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: algorithm, reason: 'it is not an RSA key' });
    if (fields.some((field) => typeof key[field] !== 'string')) cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: algorithm, reason: `it lacks ${fields.join(' or ')}` });
    if (kind === 'private' && typeof key.d !== 'string') cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: algorithm, reason: 'it is not a private key' });
    if (kind === 'public' && key.d !== undefined) cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: algorithm, reason: 'it holds a private key where a public key goes' });
    return key;
}

/** The crypto primitive over an adapter, for the side it runs on */
export function createCrypto(adapter: Crypto, side: LogicSide): CryptoCore {
    const edgeOnly = (operation: string): void => {
        if (side === 'client') cryptoFail('SUI-LOGIC-CRYPTO-SECRET', { name: operation });
    };
    const digestBytes = (algorithm: HashAlgorithm, data: CryptoData): Promise<Uint8Array> => adapter.digest(hashAlgorithm(algorithm), bytes(data, 'data'));
    const hmacBytes = (algorithm: HashAlgorithm, secret: CryptoData, data: CryptoData): Promise<Uint8Array> => {
        edgeOnly('hmac');
        const key = bytes(secret, 'secret');
        if (key.length === 0) cryptoFail('SUI-LOGIC-CRYPTO-KEY', { name: 'hmac', reason: 'the secret is empty' });
        return adapter.hmac(hashAlgorithm(algorithm), key, bytes(data, 'data'));
    };
    const signBytes = (algorithm: SignAlgorithm, privateKey: CryptoJwk, data: CryptoData): Promise<Uint8Array> => {
        edgeOnly('sign');
        const chosen = signAlgorithm(algorithm);
        return adapter.sign(chosen, jwk(privateKey, chosen, 'private'), bytes(data, 'data'));
    };
    return {
        side,
        digestBytes,
        hmacBytes,
        signBytes,
        async hash(algorithm, data, encoding = 'hex') {
            const as = byteEncoding(encoding);
            return encodeBytes(await digestBytes(algorithm, data), as);
        },
        async hmac(algorithm, secret, data, encoding = 'hex') {
            const as = byteEncoding(encoding);
            return encodeBytes(await hmacBytes(algorithm, secret, data), as);
        },
        async hmacVerify(algorithm, secret, data, signature, encoding = 'hex') {
            const as = byteEncoding(encoding);
            const expected = await hmacBytes(algorithm, secret, data);
            if (typeof signature !== 'string') return false;
            const given = encoding === 'hex' ? signature.toLowerCase() : signature;
            try {
                return sameBytes(bytesOf(given, as, 'signature'), expected);
            } catch {
                return false;
            }
        },
        async sign(algorithm, privateKey, data, encoding = 'base64url') {
            const as = byteEncoding(encoding);
            return encodeBytes(await signBytes(algorithm, privateKey, data), as);
        },
        async verify(algorithm, publicKey, data, signature, encoding = 'base64url') {
            const chosen = signAlgorithm(algorithm);
            const as = byteEncoding(encoding);
            const key = jwk(publicKey, chosen, 'public');
            const signed = bytes(data, 'data');
            if (typeof signature !== 'string') return false;
            let given: Uint8Array;
            try {
                given = bytesOf(signature, as, 'signature');
            } catch {
                return false;
            }
            try {
                return await adapter.verify(chosen, key, signed, given);
            } catch {
                return false;
            }
        },
        random(length, encoding = 'base64url') {
            const as = byteEncoding(encoding);
            if (!Number.isInteger(length) || length < 1 || length > MAX_RANDOM_BYTES) cryptoFail('SUI-LOGIC-CRYPTO-SIZE', { name: 'random', actual: String(length), limit: MAX_RANDOM_BYTES });
            return encodeBytes(adapter.randomBytes(length), as);
        },
        generateKeyPair(algorithm) {
            edgeOnly('generateKeyPair');
            if (algorithm !== 'ES256') cryptoFail('SUI-LOGIC-CRYPTO-ALGORITHM', { name: String(algorithm), other: 'ES256' });
            return adapter.generateKeyPair(algorithm);
        }
    };
}

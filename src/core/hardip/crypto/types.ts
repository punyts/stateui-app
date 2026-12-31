import { buildError } from '../../errors/buildError.js';
import type { ErrorCode } from '../../errors/catalog.js';
import type { BuildError, ErrorDetails } from '../../errors/types.js';

/** The hash algorithms crypto offers */
export type HashAlgorithm = 'sha1' | 'sha256' | 'sha384' | 'sha512';

export const HASH_ALGORITHMS: readonly HashAlgorithm[] = ['sha1', 'sha256', 'sha384', 'sha512'];

/** The signature algorithms crypto offers: ECDSA over P-256 with SHA-256 (signatures as r and s, 64 bytes), and RSASSA-PKCS1-v1_5 with SHA-256 */
export type SignAlgorithm = 'ES256' | 'RS256';

export const SIGN_ALGORITHMS: readonly SignAlgorithm[] = ['ES256', 'RS256'];

/** The text encodings of bytes crypto writes and reads */
export type ByteEncoding = 'hex' | 'base64' | 'base64url';

export const BYTE_ENCODINGS: readonly ByteEncoding[] = ['hex', 'base64', 'base64url'];

/** A key as a JSON Web Key (RFC 7517): the public fields, and `d` (with RSA's other private fields) for a private key */
export interface CryptoJwk {
    kty: 'EC' | 'RSA';
    crv?: string;
    x?: string;
    y?: string;
    n?: string;
    e?: string;
    d?: string;
    p?: string;
    q?: string;
    dp?: string;
    dq?: string;
    qi?: string;
}

/** A key pair as JSON Web Keys */
export interface CryptoKeyPair {
    publicKey: CryptoJwk;
    privateKey: CryptoJwk;
}

/**
 * The adapter: WebCrypto's operations, bytes in and bytes out. It holds no policy (no side, no limits, no formats); the
 * core (`createCrypto`) does. One WebCrypto adapter serves the browser and the edge
 */
export interface Crypto {
    digest(algorithm: HashAlgorithm, data: Uint8Array): Promise<Uint8Array>;
    hmac(algorithm: HashAlgorithm, key: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
    sign(algorithm: SignAlgorithm, privateKey: CryptoJwk, data: Uint8Array): Promise<Uint8Array>;
    verify(algorithm: SignAlgorithm, publicKey: CryptoJwk, data: Uint8Array, signature: Uint8Array): Promise<boolean>;
    /** A new key pair: P-256 for ES256 */
    generateKeyPair(algorithm: 'ES256'): Promise<CryptoKeyPair>;
    /** `length` bytes from a cryptographically strong source */
    randomBytes(length: number): Uint8Array;
}

/** A failure of a crypto call, carrying the catalog error (names and numbers, never keys, secrets or data) */
export class CryptoError extends Error {
    readonly error: BuildError;

    constructor(error: BuildError) {
        super(error.message);
        this.name = 'CryptoError';
        this.error = error;
    }

    get code(): string {
        return this.error.code;
    }
}

/** Throws a `CryptoError` for the code */
export function cryptoFail(code: ErrorCode, details: ErrorDetails): never {
    throw new CryptoError(buildError(code, details));
}

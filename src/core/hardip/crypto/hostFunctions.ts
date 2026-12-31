import type { JsonSchemaDefinition } from '@punyts/core';
import type { HostFunction } from '../../functions/table.js';
import type { LogicEffectAnswer } from '../../logic/types.js';
import type { JsonValue } from '../../types.js';
import type { CryptoCore } from './crypto.js';
import { MAX_RANDOM_BYTES } from './crypto.js';
import type { ByteEncoding, CryptoJwk, HashAlgorithm, SignAlgorithm } from './types.js';
import { BYTE_ENCODINGS, HASH_ALGORITHMS, SIGN_ALGORITHMS, cryptoFail } from './types.js';

const ENCODING: JsonSchemaDefinition = { type: 'string', enum: [...BYTE_ENCODINGS] };
const HASH: JsonSchemaDefinition = { type: 'string', enum: [...HASH_ALGORITHMS] };
const SIGN: JsonSchemaDefinition = { type: 'string', enum: [...SIGN_ALGORITHMS] };
const DATA: JsonSchemaDefinition = { type: 'string', description: 'The text, as its UTF-8 bytes' };
const JWK: JsonSchemaDefinition = { type: 'object', description: 'A JSON Web Key', properties: { kty: { type: 'string', enum: ['EC', 'RSA'] } }, required: ['kty'] };
const TEXT_ANSWER: JsonSchemaDefinition = { type: 'object', properties: { value: { type: 'string' } } };
const CHECK_ANSWER: JsonSchemaDefinition = { type: 'object', properties: { value: { type: 'boolean' } } };

/** The request of an effect as an object */
function fields(request: JsonValue): Record<string, JsonValue> {
    return request !== null && typeof request === 'object' && !Array.isArray(request) ? request : cryptoFail('SUI-LOGIC-CRYPTO-INPUT', { name: 'request', target: 'an object' });
}

function text(request: Record<string, JsonValue>, name: string): string {
    const value = request[name];
    return typeof value === 'string' ? value : cryptoFail('SUI-LOGIC-CRYPTO-INPUT', { name, target: 'text' });
}

function encoding(request: Record<string, JsonValue>, fallback: ByteEncoding): ByteEncoding {
    const value = request['encoding'];
    return value === undefined || value === null ? fallback : (text(request, 'encoding') as ByteEncoding);
}

function key(request: Record<string, JsonValue>, name: string): CryptoJwk {
    const value = request[name];
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as unknown as CryptoJwk) : cryptoFail('SUI-LOGIC-CRYPTO-INPUT', { name, target: 'a JSON Web Key' });
}

function object(properties: Record<string, JsonSchemaDefinition>, required: string[]): JsonSchemaDefinition {
    return { type: 'object', properties, required };
}

/**
 * The crypto primitive as the host's effects, at `$.functions.host.<name>` (`hostCatalog(cryptoHostFunctions(crypto))`).
 * Each answers `{ value }`. Hash, verify with a public key and random bytes run on both sides; HMAC and signing take a
 * secret or a private key and run on the edge only. Keys and secrets come in the request and are never logged
 */
export function cryptoHostFunctions(crypto: CryptoCore): Readonly<Record<string, HostFunction>> {
    const effect = (run: (request: Record<string, JsonValue>) => Promise<JsonValue> | JsonValue) => async (request: JsonValue): Promise<LogicEffectAnswer> => ({ value: await run(fields(request)) });
    return {
        cryptoHash: {
            id: 'e510cb38-11cd-4fed-be7b-24d89ae75504',
            kind: 'effect',
            summary: 'The digest (sha1, sha256, sha384, sha512) of a text, as hex, base64 or base64url (hex when absent)',
            code: effect((request) => crypto.hash(text(request, 'algorithm') as HashAlgorithm, text(request, 'data'), encoding(request, 'hex'))),
            inputs: object({ algorithm: HASH, data: DATA, encoding: ENCODING }, ['algorithm', 'data']),
            outputs: TEXT_ANSWER
        },
        cryptoRandom: {
            id: 'f29ae60f-2010-471a-b17c-91c089fad0ec',
            kind: 'effect',
            summary: `Random bytes from a strong source, 1 to ${MAX_RANDOM_BYTES}, as hex, base64 or base64url (base64url when absent)`,
            code: effect((request) => crypto.random(request['length'] as number, encoding(request, 'base64url'))),
            inputs: object({ length: { type: 'integer', minimum: 1, maximum: MAX_RANDOM_BYTES }, encoding: ENCODING }, ['length']),
            outputs: TEXT_ANSWER
        },
        cryptoVerify: {
            id: '997b0883-9f64-4163-addd-5dcd89337750',
            kind: 'effect',
            summary: 'Whether a signature (ES256 or RS256, base64url when no encoding) of a text is the public key\'s',
            code: effect((request) => crypto.verify(text(request, 'algorithm') as SignAlgorithm, key(request, 'publicKey'), text(request, 'data'), text(request, 'signature'), encoding(request, 'base64url'))),
            inputs: object({ algorithm: SIGN, publicKey: JWK, data: DATA, signature: { type: 'string' }, encoding: ENCODING }, ['algorithm', 'publicKey', 'data', 'signature']),
            outputs: CHECK_ANSWER
        },
        cryptoHmac: {
            id: '7798f18a-825d-4055-922b-67209a782ee0',
            kind: 'effect',
            runs: ['server'],
            summary: 'The HMAC of a text with a secret, as hex, base64 or base64url (hex when absent); on the server only',
            code: effect((request) => crypto.hmac(text(request, 'algorithm') as HashAlgorithm, text(request, 'secret'), text(request, 'data'), encoding(request, 'hex'))),
            inputs: object({ algorithm: HASH, secret: { type: 'string' }, data: DATA, encoding: ENCODING }, ['algorithm', 'secret', 'data']),
            outputs: TEXT_ANSWER
        },
        cryptoHmacVerify: {
            id: '47ba43f2-7c1a-4fbb-9771-ab2a7c286be4',
            kind: 'effect',
            runs: ['server'],
            summary: 'Whether a signature is the HMAC of a text with a secret, compared in constant time; on the server only',
            code: effect((request) => crypto.hmacVerify(text(request, 'algorithm') as HashAlgorithm, text(request, 'secret'), text(request, 'data'), text(request, 'signature'), encoding(request, 'hex'))),
            inputs: object({ algorithm: HASH, secret: { type: 'string' }, data: DATA, signature: { type: 'string' }, encoding: ENCODING }, ['algorithm', 'secret', 'data', 'signature']),
            outputs: CHECK_ANSWER
        },
        cryptoSign: {
            id: 'd7e0cac0-f2b1-4052-8392-f72265eb8b89',
            kind: 'effect',
            runs: ['server'],
            summary: 'The signature (ES256 or RS256) of a text with a private key, base64url when no encoding; on the server only',
            code: effect((request) => crypto.sign(text(request, 'algorithm') as SignAlgorithm, key(request, 'privateKey'), text(request, 'data'), encoding(request, 'base64url'))),
            inputs: object({ algorithm: SIGN, privateKey: JWK, data: DATA, encoding: ENCODING }, ['algorithm', 'privateKey', 'data']),
            outputs: TEXT_ANSWER
        }
    };
}

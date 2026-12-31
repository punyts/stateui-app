import type { ByteEncoding } from './types.js';
import { cryptoFail } from './types.js';

const HEX = /^(?:[0-9a-fA-F]{2})*$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Text as its UTF-8 bytes */
export function utf8Bytes(text: string): Uint8Array {
    return encoder.encode(text);
}

/** UTF-8 bytes as text; undefined when they are not UTF-8 */
export function utf8Text(bytes: Uint8Array): string | undefined {
    try {
        return decoder.decode(bytes);
    } catch {
        return undefined;
    }
}

/** Bytes as lower-case hex */
export function hexOf(bytes: Uint8Array): string {
    let text = '';
    for (const byte of bytes) text += byte.toString(16).padStart(2, '0');
    return text;
}

/** Bytes as base64 with padding */
export function base64Of(bytes: Uint8Array): string {
    let text = '';
    for (let index = 0; index < bytes.length; index += 3) {
        const a = bytes[index] as number;
        const b = bytes[index + 1];
        const c = bytes[index + 2];
        const triple = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
        text += ALPHABET[(triple >> 18) & 63]! + ALPHABET[(triple >> 12) & 63]!;
        text += b === undefined ? '=' : ALPHABET[(triple >> 6) & 63]!;
        text += c === undefined ? '=' : ALPHABET[triple & 63]!;
    }
    return text;
}

/** Bytes as base64url without padding (RFC 4648 §5) */
export function base64urlOf(bytes: Uint8Array): string {
    return base64Of(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Bytes in an encoding */
export function encodeBytes(bytes: Uint8Array, encoding: ByteEncoding): string {
    if (encoding === 'hex') return hexOf(bytes);
    if (encoding === 'base64') return base64Of(bytes);
    return base64urlOf(bytes);
}

function fromBase64(text: string): Uint8Array | undefined {
    const bare = text.replace(/=+$/, '');
    if (bare.length % 4 === 1) return undefined;
    const bytes = new Uint8Array(Math.floor((bare.length * 3) / 4));
    let bits = 0;
    let value = 0;
    let at = 0;
    for (const char of bare) {
        value = (value << 6) | ALPHABET.indexOf(char);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes[at] = (value >> bits) & 255;
            at += 1;
        }
    }
    return bytes;
}

/** The bytes of hex, base64 or base64url text; undefined when the text is not in that encoding */
export function decodeBytes(text: string, encoding: ByteEncoding): Uint8Array | undefined {
    if (encoding === 'hex') {
        if (!HEX.test(text)) return undefined;
        const bytes = new Uint8Array(text.length / 2);
        for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(text.slice(index * 2, index * 2 + 2), 16);
        return bytes;
    }
    if (encoding === 'base64') return BASE64.test(text) && text.length % 4 === 0 ? fromBase64(text) : undefined;
    return BASE64URL.test(text) ? fromBase64(text.replace(/-/g, '+').replace(/_/g, '/')) : undefined;
}

/** The bytes of encoded text, or a `SUI-LOGIC-CRYPTO-INPUT` failure naming the value */
export function bytesOf(text: string, encoding: ByteEncoding, name: string): Uint8Array {
    const bytes = decodeBytes(text, encoding);
    return bytes ?? cryptoFail('SUI-LOGIC-CRYPTO-INPUT', { name, target: encoding });
}

/** Two byte strings compared in constant time for their length: equal length and equal bytes */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    let difference = 0;
    for (let index = 0; index < a.length; index += 1) difference |= (a[index] as number) ^ (b[index] as number);
    return difference === 0;
}

/** Two texts compared in constant time for their length, by their UTF-8 bytes */
export function sameText(a: string, b: string): boolean {
    return sameBytes(utf8Bytes(a), utf8Bytes(b));
}

/** Byte strings joined */
export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
    const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let at = 0;
    for (const part of parts) {
        joined.set(part, at);
        at += part.length;
    }
    return joined;
}

import type { CryptoCore } from './crypto.js';
import { concatBytes, decodeBytes, encodeBytes, sameBytes, sameText, utf8Bytes, utf8Text } from './encoding.js';

/** What a signature scheme signs: the raw body; the URL followed by the form's params sorted by name, each name then value; or a timestamp joined to the body */
export const SIGNED_PARTS = ['body', 'url-form', 'timestamp-body'] as const;
export type SignedPart = (typeof SIGNED_PARTS)[number];

/** The seconds a timestamped signature may be from now, either way, when its scheme names none */
export const DEFAULT_SIGNATURE_WINDOW = 300;

/**
 * A provider's HMAC signature scheme as data: the header the signature is in, the hash and encoding, what it signs,
 * a prefix before each signature (`sha256=`), `name=value` pairs that carry a timestamp and signatures (Stripe's
 * `t=…,v1=…`), or a header of its own for the timestamp, the base text of a timestamped scheme (`{timestamp}.{body}`
 * when absent) and the window in seconds a timestamp may be from now
 */
export interface SignatureScheme {
    readonly kind: 'hmac';
    readonly header: string;
    readonly algorithm: 'sha1' | 'sha256' | 'sha512';
    readonly encoding: 'hex' | 'base64';
    readonly signs?: SignedPart;
    readonly prefix?: string;
    readonly pairs?: { readonly timestamp: string; readonly signature: string };
    readonly timestampHeader?: string;
    readonly base?: string;
    readonly window?: number;
}

/** A shared token compared in constant time with the one in a header */
export interface TokenScheme {
    readonly kind: 'token';
    readonly header: string;
}

/** How a request shows it is from its sender: an HMAC signature scheme or a shared token */
export type RequestCheck = SignatureScheme | TokenScheme;

/** A request as a check sees it: the raw body, as the sender signed it */
export interface SignedRequest {
    readonly method: string;
    /** The full URL it was posted to, as the sender knows it (the public origin and the path, with its query) */
    readonly url: string;
    /** Header names lower-cased */
    readonly headers: Readonly<Record<string, string>>;
    readonly body: Uint8Array;
}

/** A header's `name=value` pairs, in order (a name may come more than once) */
export function headerPairs(header: string): Array<readonly [string, string]> {
    return header
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.includes('='))
        .map((part) => {
            const at = part.indexOf('=');
            return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
        });
}

/** The URL followed by the form's params sorted by name, each name then its value: what a URL-and-form signature signs */
export function urlFormText(url: string, body: Uint8Array): string {
    const params = [...new URLSearchParams(utf8Text(body) ?? '')].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return url + params.map(([name, value]) => name + value).join('');
}

/** The bytes a timestamped scheme signs: the base text with `{timestamp}` filled and the body at `{body}` */
export function timestampedBase(base: string | undefined, timestamp: string, body: Uint8Array): Uint8Array {
    const [before, after] = (base ?? '{timestamp}.{body}').split('{body}') as [string, string | undefined];
    return concatBytes(utf8Bytes(before.replaceAll('{timestamp}', timestamp)), body, utf8Bytes((after ?? '').replaceAll('{timestamp}', timestamp)));
}

/** The bytes a scheme signs */
export function signedBytes(scheme: SignatureScheme, request: SignedRequest, timestamp: string | undefined): Uint8Array {
    const signs = scheme.signs ?? 'body';
    if (signs === 'url-form') return utf8Bytes(urlFormText(request.url, request.body));
    if (signs === 'body') return request.body;
    return timestampedBase(scheme.base, timestamp ?? '', request.body);
}

/**
 * Whether a request passes a check: a token compared in constant time, or a signature scheme, the HMAC of what the
 * scheme signs with the secret read from its header (any of several signatures passes, for a rotated secret). A
 * timestamped scheme refuses a timestamp outside its window as a replay. Neither the secret nor the body is ever
 * logged. Edge only: the browser's crypto refuses the secret
 */
export async function requestPasses(crypto: CryptoCore, check: RequestCheck, request: SignedRequest, secret: string | undefined, now: Date = new Date()): Promise<boolean> {
    if (secret === undefined || secret === '') return false;
    const given = request.headers[check.header.toLowerCase()];
    if (given === undefined || given.trim() === '') return false;
    if (check.kind === 'token') return sameText(given.trim(), secret);
    let timestamp: string | undefined;
    let signatures: string[];
    if (check.pairs !== undefined) {
        const pairs = headerPairs(given);
        timestamp = pairs.find(([name]) => name === check.pairs?.timestamp)?.[1];
        signatures = pairs.filter(([name]) => name === check.pairs?.signature).map(([, value]) => value);
    } else {
        signatures = given
            .split(',')
            .map((part) => part.trim())
            .filter((part) => check.prefix === undefined || part.startsWith(check.prefix))
            .map((part) => (check.prefix === undefined ? part : part.slice(check.prefix.length)));
    }
    if (check.timestampHeader !== undefined) timestamp = request.headers[check.timestampHeader.toLowerCase()]?.trim();
    const timed = check.pairs !== undefined || check.timestampHeader !== undefined;
    if (timed) {
        if (timestamp === undefined || !/^\d{1,12}$/.test(timestamp)) return false;
        const window = check.window ?? DEFAULT_SIGNATURE_WINDOW;
        if (Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp)) > window) return false;
    }
    if (signatures.length === 0) return false;
    const digest = await crypto.hmacBytes(check.algorithm, secret, signedBytes(check, request, timestamp));
    return signatures.some((signature) => {
        const bytes = decodeBytes(check.encoding === 'hex' ? signature.toLowerCase() : signature, check.encoding);
        return bytes !== undefined && sameBytes(bytes, digest);
    });
}

/**
 * A timestamped signature header for an outgoing request, as Stripe writes one: `t=<seconds>,v1=<hex HMAC of
 * "<seconds>.<body>">`. Edge only
 */
export async function timestampedSignature(crypto: CryptoCore, secret: string, body: Uint8Array | string, now: Date = new Date(), scheme: { algorithm?: 'sha1' | 'sha256' | 'sha512'; base?: string; timestamp?: string; signature?: string } = {}): Promise<string> {
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const signed = timestampedBase(scheme.base, timestamp, typeof body === 'string' ? utf8Bytes(body) : body);
    const digest = await crypto.hmacBytes(scheme.algorithm ?? 'sha256', secret, signed);
    return `${scheme.timestamp ?? 't'}=${timestamp},${scheme.signature ?? 'v1'}=${encodeBytes(digest, 'hex')}`;
}

import { mapRecord, mapValue, valueAt } from './mapping.js';
import type { Hmac, HookCheck, InboundRequest, Sha256, SignatureCheck } from './types.js';

/** The largest body a hook takes */
export const MAX_HOOK_BYTES = 256 * 1024;
/** How many requests each hook takes a minute: the flood cap */
export const HOOK_EVENTS_PER_MINUTE = 120;
/** How many records one request may deliver */
export const MAX_HOOK_RECORDS = 500;
/** How many times a delivery is tried before it is kept as failed */
export const MAX_DELIVERY_TRIES = 5;
/** The seconds a timestamped signature may be from now, either way, when its scheme names none */
export const DEFAULT_WINDOW_SECONDS = 300;

const encoder = /* @__PURE__ */ new TextEncoder();
const decoder = /* @__PURE__ */ new TextDecoder();

/** Two texts compared in constant time for their length */
function same(a: string, b: string): boolean {
    const left = encoder.encode(a);
    const right = encoder.encode(b);
    if (left.length !== right.length) return false;
    let differ = 0;
    for (let index = 0; index < left.length; index++) differ |= (left[index] as number) ^ (right[index] as number);
    return differ === 0;
}

/** Bytes joined */
function joined(parts: readonly Uint8Array[]): Uint8Array {
    const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let at = 0;
    for (const part of parts) {
        all.set(part, at);
        at += part.length;
    }
    return all;
}

/** A header's `name=value` pairs, in order (a name may come more than once) */
function pairsOf(header: string): Array<readonly [string, string]> {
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
function urlFormText(url: string, body: Uint8Array): string {
    const params = [...new URLSearchParams(decoder.decode(body))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return url + params.map(([name, value]) => name + value).join('');
}

/** The signed bytes of a scheme: the body, the URL and sorted form, or the timestamp joined to the body by `base` */
function signedOf(check: SignatureCheck, request: InboundRequest, timestamp: string | undefined): Uint8Array {
    const signs = check.signs ?? 'body';
    if (signs === 'url-form') return encoder.encode(urlFormText(request.url, request.body));
    if (signs === 'body') return request.body;
    const [before, after] = (check.base ?? '{timestamp}.{body}').split('{body}') as [string, string | undefined];
    return joined([encoder.encode(before.replace('{timestamp}', timestamp ?? '')), request.body, encoder.encode((after ?? '').replace('{timestamp}', timestamp ?? ''))]);
}

/**
 * Whether a request passes a hook's check: a token compared in constant time, or a signature scheme: the HMAC (the
 * node's `hmac`) of what the scheme signs with the hook's secret, read from its header (any of several signatures
 * passes, for a rotated secret). A timestamped scheme refuses a timestamp outside its window as a replay. Neither the
 * secret nor the body is ever logged
 */
export function passes(check: HookCheck, request: InboundRequest, secret: string | undefined, hmac: Hmac, now: Date = new Date()): boolean {
    if (secret === undefined) return false;
    const given = request.headers[check.header.toLowerCase()];
    if (given === undefined || given.trim() === '') return false;
    if (check.kind === 'token') return same(given.trim(), secret);
    let timestamp: string | undefined;
    let signatures: string[];
    if (check.pairs !== undefined) {
        const pairs = pairsOf(given);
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
        const window = check.window ?? DEFAULT_WINDOW_SECONDS;
        if (Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp)) > window) return false;
    }
    if (signatures.length === 0) return false;
    const digest = hmac(check.algorithm, secret, signedOf(check, request, timestamp), check.encoding);
    return signatures.some((signature) => same(signature, digest));
}

/**
 * The headers providers name a delivery by, so a request sent again (a provider's retry, or a replay of a captured
 * one) is kept once; a request without one is named by the hash of its body
 */
const DELIVERY_ID_HEADERS = ['x-github-delivery', 'webhook-id', 'svix-id', 'x-shopify-webhook-id', 'x-delivery-id', 'idempotency-key'] as const;

/** The key a request is kept by within its hook: a provider's delivery id, or the hash (the node's `sha256`) of its body */
export function deliveryKey(headers: Readonly<Record<string, string>>, body: Uint8Array, sha256: Sha256): string {
    for (const name of DELIVERY_ID_HEADERS) {
        const value = headers[name]?.trim();
        if (value !== undefined && value !== '') return `id:${value.slice(0, 200)}`;
    }
    return `sha256:${sha256(body)}`;
}

/** A body as a value: JSON, a form as its fields, or any other text as `{ text }` */
export function bodyValue(contentType: string, body: Uint8Array): unknown {
    const text = decoder.decode(body);
    if (/json/i.test(contentType) || /^\s*[[{]/.test(text)) {
        try {
            return JSON.parse(text) as unknown;
        } catch {
            return { text };
        }
    }
    if (/x-www-form-urlencoded/i.test(contentType)) return Object.fromEntries(new URLSearchParams(text));
    return { text };
}

/** A record key: letters, digits, dashes and underscores, never integer-like; undefined for nothing */
export function recordKeyOf(value: unknown): string | undefined {
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) : '';
    if (text === '') return undefined;
    return /^\d+$/.test(text) ? `k${text}` : text;
}

/** What a hook delivers into a dataset: the items at `records` that `when` is true for, each mapped and keyed */
export interface DatasetDelivery {
    readonly records?: string;
    readonly when?: string;
    readonly map?: Readonly<Record<string, string>>;
    readonly key?: string;
}

/**
 * The records a hook's request delivers into its dataset: the items at the delivery's `records` path (or the body as
 * one item) that its `when` is true for, each mapped by its `map`, keyed by its `key` expression or by the delivery. A
 * record is merged into the one of its key: a field mapped to null is left out, so it keeps what it was
 */
export function deliveredRecords(deliver: DatasetDelivery, deliveryId: string, value: unknown): Record<string, unknown> {
    const at = valueAt(value, deliver.records);
    const all = deliver.records === undefined ? [value] : Array.isArray(at) ? at : [];
    const items = deliver.when === undefined ? all : all.filter((item) => mapValue(deliver.when as string, item) === true);
    if (items.length > MAX_HOOK_RECORDS) throw new Error(`A request delivers at most ${MAX_HOOK_RECORDS} records.`);
    const records: Record<string, unknown> = {};
    items.forEach((item, index) => {
        const fallback = items.length === 1 ? `d${deliveryId}` : `d${deliveryId}-${index}`;
        const record = mapRecord(deliver.map, item);
        records[recordKeyOf(deliver.key === undefined ? undefined : mapValue(deliver.key, item)) ?? fallback] =
            record !== null && typeof record === 'object' && !Array.isArray(record) ? Object.fromEntries(Object.entries(record).filter(([, field]) => field !== null)) : record;
    });
    return records;
}

/** How many calls each app may make a minute, through all its connections */
export const CALLS_PER_MINUTE = 60;

/** Calls (or requests) per key in the last minute: an app's calls out, or a hook's requests in (the flood cap) */
export class CallLimits {
    private readonly calls = new Map<string, number[]>();
    constructor(
        private readonly perMinute = CALLS_PER_MINUTE,
        private readonly now: () => number = () => Date.now()
    ) {}

    /** Counts a call; false when the key has used its calls for this minute */
    take(key: string): boolean {
        const now = this.now();
        const recent = (this.calls.get(key) ?? []).filter((at) => at > now - 60_000);
        if (recent.length >= this.perMinute) {
            this.calls.set(key, recent);
            return false;
        }
        recent.push(now);
        this.calls.set(key, recent);
        return true;
    }
}

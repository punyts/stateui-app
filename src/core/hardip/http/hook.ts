import { mapRecord, mapValue, valueAt } from './mapping.js';
import type { CryptoCore } from '../crypto/crypto.js';

/** The largest body a hook takes */
export const MAX_HOOK_BYTES = 256 * 1024;
/** How many requests each hook takes a minute: the flood cap */
export const HOOK_EVENTS_PER_MINUTE = 120;
/** How many records one request may deliver */
export const MAX_HOOK_RECORDS = 500;
/** How many times a delivery is tried before it is kept as failed */
export const MAX_DELIVERY_TRIES = 5;
const decoder = /* @__PURE__ */ new TextDecoder();

/**
 * The headers providers name a delivery by, so a request sent again (a provider's retry, or a replay of a captured
 * one) is kept once; a request without one is named by the hash of its body
 */
const DELIVERY_ID_HEADERS = ['x-github-delivery', 'webhook-id', 'svix-id', 'x-shopify-webhook-id', 'x-delivery-id', 'idempotency-key'] as const;

/** The key a request is kept by within its hook: a provider's delivery id, or the SHA-256 (the node's crypto) of its body */
export async function deliveryKey(headers: Readonly<Record<string, string>>, body: Uint8Array, crypto: CryptoCore): Promise<string> {
    for (const name of DELIVERY_ID_HEADERS) {
        const value = headers[name]?.trim();
        if (value !== undefined && value !== '') return `id:${value.slice(0, 200)}`;
    }
    return `sha256:${await crypto.hash('sha256', body)}`;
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

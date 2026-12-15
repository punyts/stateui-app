import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';

function entries(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (isObject(value as JsonValue)) return Object.values(value as JsonObject);
    return [];
}

function numbers(value: unknown, field?: unknown): number[] {
    return entries(value)
        .map((item) => (typeof field === 'string' && isObject(item as JsonValue) ? (item as JsonObject)[field] : item))
        .filter((item): item is number => typeof item === 'number' && Number.isFinite(item));
}

/** Each record's field times another of its fields (a line's price times its quantity), for the records that hold numbers in both */
function products(value: unknown, field: unknown, times: string): number[] {
    return entries(value).flatMap((item) => {
        if (typeof field !== 'string' || !isObject(item as JsonValue)) return [];
        const one = (item as JsonObject)[field];
        const other = (item as JsonObject)[times];
        return typeof one === 'number' && typeof other === 'number' && Number.isFinite(one * other) ? [one * other] : [];
    });
}

/** The largest `n` of `random(seed, n)`: the hash gives 32 bits */
const RANDOM_MAX = 2 ** 32;

/**
 * A number in [0, 1) that depends only on `seed` (read as its JSON text), or with `n` a whole number from 0 to n - 1:
 * FNV-1a over the text, mixed by mulberry32's output step. Every replica computes the same value for the same seed.
 * Null for a missing or null seed, a seed that is not JSON, or an `n` that is not a whole number from 1 to 2^32.
 * Not cryptographic
 */
export function seededRandom(seed: unknown, n?: unknown): number | null {
    if (seed === undefined || seed === null) return null;
    if (n !== undefined && n !== null && !(typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= RANDOM_MAX)) return null;
    let text: string | undefined;
    try {
        text = JSON.stringify(seed);
    } catch {
        return null;
    }
    if (text === undefined) return null;
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    let mixed = (hash + 0x6d2b79f5) | 0;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    const unit = ((mixed ^ (mixed >>> 14)) >>> 0) / RANDOM_MAX;
    return n === undefined || n === null ? unit : Math.floor(unit * (n as number));
}

/** Degrees to radians, and back */
const RADIANS = Math.PI / 180;

/** A number a math function returns: a finite one, else null (`sqrt(-1)`, a value that is not a number) */
const finite = (value: number): number | null => (Number.isFinite(value) ? value : null);

/** A number argument of a math function: a finite number, else NaN (null, '' and a text are not 0) */
const num = (value: unknown): number => (typeof value === 'number' ? value : NaN);

/** The clock of `nowMs`: the Performance API, in browsers and Node alike, so the core needs neither's types */
const clock = (globalThis as { performance?: { timeOrigin: number; now(): number } }).performance;

/**
 * The basic functions of expressions, without the host ones. Every function is pure except `now`, `nowMs` and `today`;
 * angles are in degrees, as a node's `rotation` is; a map is read in key order, like an array. `random` is pure too: its
 * value depends only on its seed (`seededRandom`). DOM-free and small, so the runtime core carries it
 */
export const BASIC_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
    size: (value) => (typeof value === 'string' || Array.isArray(value) ? value.length : entries(value).length),
    keys: (value) => (isObject(value as JsonValue) ? Object.keys(value as JsonObject) : Array.isArray(value) ? value.map((_, index) => index) : []),
    values: (value) => entries(value),
    sum: (value, field, times) => (typeof times === 'string' ? products(value, field, times) : numbers(value, field)).reduce((total, item) => total + item, 0),
    min: (value, field) => (numbers(value, field).length === 0 ? null : Math.min(...numbers(value, field))),
    max: (value, field) => (numbers(value, field).length === 0 ? null : Math.max(...numbers(value, field))),
    count: (value, field, expected) =>
        entries(value).filter((item) => isObject(item as JsonValue) && (item as JsonObject)[String(field)] === expected).length,
    includes: (value, item) =>
        typeof value === 'string' ? value.includes(String(item)) : entries(value).some((entry) => entry === item),
    first: (value) => entries(value)[0] ?? null,
    last: (value) => entries(value).at(-1) ?? null,
    empty: (value) =>
        value === undefined || value === null || value === '' || (typeof value === 'object' && entries(value).length === 0),
    coalesce: (...args) => args.find((item) => item !== undefined && item !== null && item !== '') ?? null,
    lower: (value) => String(value ?? '').toLowerCase(),
    upper: (value) => String(value ?? '').toUpperCase(),
    trim: (value) => String(value ?? '').trim(),
    join: (value, separator) => entries(value).map((item) => String(item)).join(typeof separator === 'string' ? separator : ', '),
    round: (value, digits) => {
        const factor = 10 ** (typeof digits === 'number' ? digits : 0);
        return Math.round(Number(value) * factor) / factor;
    },
    floor: (value) => Math.floor(Number(value)),
    ceil: (value) => Math.ceil(Number(value)),
    abs: (value) => Math.abs(Number(value)),
    number: (value) => (Number.isFinite(Number(value)) ? Number(value) : null),
    string: (value) => (value === undefined || value === null ? '' : String(value)),
    slice: (value, start, end) => {
        const from = Number.isFinite(Number(start)) ? Number(start) : 0;
        const to = end === undefined || end === null || !Number.isFinite(Number(end)) ? undefined : Number(end);
        return typeof value === 'string' ? value.slice(from, to) : entries(value).slice(from, to);
    },
    sqrt: (value) => finite(Math.sqrt(num(value))),
    sin: (degrees) => finite(Math.sin(num(degrees) * RADIANS)),
    cos: (degrees) => finite(Math.cos(num(degrees) * RADIANS)),
    atan2: (y, x) => finite(Math.atan2(num(y), num(x)) / RADIANS),
    random: (seed, n) => seededRandom(seed, n),
    now: () => new Date().toISOString(),
    nowMs: () => Math.round(clock === undefined ? Date.now() : clock.timeOrigin + clock.now()),
    today: () => {
        const date = new Date();
        const pad = (number: number): string => String(number).padStart(2, '0');
        return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }
};


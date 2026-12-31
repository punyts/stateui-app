import { MESH_FUNCTIONS } from './meshes.js';
import { MAIL_FUNCTIONS } from '../hardip/mail/message.js';
import { RECURRENCE_FUNCTIONS } from './recurrence.js';
import { isObject } from '../resolve/merge.js';
import { compileSafePattern } from '../shape/safePattern.js';
import { fillText, isPluralForms } from '../text/fill.js';
import type { JsonObject, JsonValue } from '../types.js';

/** The most steps `ancestors` walks up a tree */
export const MAX_ANCESTORS = 1000;

/** Longest text `matches` tests; a longer one does not match */
export const MAX_MATCHES_INPUT = 10000;

/**
 * Longest pattern `matches` takes. Longer than a `pattern` validator's, since a pattern built from data (`\\|(a1|a5|a9)\\|`)
 * grows with it; the safety rules, not the length, keep it from backtracking without end
 */
export const MAX_MATCHES_PATTERN = 4000;

function entries(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (isObject(value as JsonValue)) return Object.values(value as JsonObject);
    return [];
}

/**
 * True when `text` matches the regular expression `pattern` (a string, compiled with the `u` flag). The pattern is
 * held to the same rules as the `pattern` validator (`isSafePattern`): at most `MAX_MATCHES_PATTERN` characters, valid,
 * no repeated group holding alternatives or a quantifier, at most three unbounded quantifiers and none side by side over
 * overlapping characters; otherwise the call fails. A text that is not a string or is over `MAX_MATCHES_INPUT`
 * characters does not match
 */
export function matches(text: unknown, pattern: unknown): boolean {
    if (typeof pattern !== 'string') throw new Error('matches(text, pattern) needs the pattern as a string');
    const expression = compileSafePattern(pattern, MAX_MATCHES_PATTERN);
    if (expression === undefined) {
        throw new Error(`the pattern of matches is over ${MAX_MATCHES_PATTERN} characters, does not compile or can backtrack without end`);
    }
    return typeof text === 'string' && text.length <= MAX_MATCHES_INPUT && expression.test(text);
}

/**
 * True when `text` holds `part`, letter case aside (`contains($record.title, #search.value)`): a search box's filter
 * without a regular expression, so any text the user types is taken as it is. An empty or missing `part` is held by
 * every text; a `text` that is not a string, or a text over `MAX_MATCHES_INPUT` characters, holds nothing else
 */
export function contains(text: unknown, part: unknown): boolean {
    if (part === undefined || part === null || part === '') return true;
    if (typeof text !== 'string' || text.length > MAX_MATCHES_INPUT) return false;
    return text.toLocaleLowerCase().includes(String(part).toLocaleLowerCase());
}

/**
 * How many records of a map or array hold every field of `where` with an equal value (`===`):
 * `countWhere($.data.roles, { player: $trigger.player, role: 'lead', open: true })`
 */
export function countWhere(value: unknown, where: unknown): number {
    return matching(value, where, 'countWhere(map, where)').length;
}

/** The records of a map or array that hold every field of `where` with an equal value; throws when `where` is no object of fields */
function matching(value: unknown, where: unknown, call: string): JsonObject[] {
    if (!isObject(where as JsonValue) || Object.keys(where as JsonObject).length === 0) {
        throw new Error(`${call} needs where as an object of one or more field values`);
    }
    const fields = Object.entries(where as JsonObject);
    return entries(value).filter(
        (item): item is JsonObject => isObject(item as JsonValue) && fields.every(([field, expected]) => Object.hasOwn(item as JsonObject, field) && (item as JsonObject)[field] === expected)
    );
}

/**
 * The sum of the number `field` over the records of a map or array that hold every field of `where` with an equal
 * value (as `countWhere`); values that are not finite numbers count as nothing:
 * `sumWhere($.data.lines, 'amount', { order: $trigger.order })`
 */
export function sumWhere(value: unknown, field: unknown, where: unknown): number {
    if (typeof field !== 'string') throw new Error('sumWhere(map, field, where) needs the field as a string');
    return matching(value, where, 'sumWhere(map, field, where)')
        .map((record) => record[field])
        .filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
        .reduce((total, item) => total + item, 0);
}

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** The calendar date an ISO date or date-time was written on (its own offset kept), as days since 1970-01-01; undefined when it is no ISO date */
function dayNumber(value: unknown): number | undefined {
    if (typeof value !== 'string') return undefined;
    const found = ISO_DATE.exec(value);
    if (!found) return undefined;
    const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
    const time = Date.UTC(year, month - 1, day);
    const back = new Date(time);
    if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return undefined;
    return time / DAY_MS;
}

function dateText(days: number): string {
    return new Date(days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The date (`YYYY-MM-DD`) of an ISO date or date-time, on the calendar it was written in (`2026-12-01T23:30:00-05:00`
 * is `2026-12-01`); null for anything else
 */
export function dateOf(value: unknown): string | null {
    const days = dayNumber(value);
    return days === undefined ? null : dateText(days);
}

/** The date `n` whole days after the date of `value` (before it for a negative `n`), as `YYYY-MM-DD`; null when either is not one */
export function addDays(value: unknown, n: unknown): string | null {
    const days = dayNumber(value);
    if (days === undefined || typeof n !== 'number' || !Number.isInteger(n)) return null;
    return dateText(days + n);
}

/** The whole days from the date of `from` to the date of `to` (negative when `to` is earlier); null when either is no ISO date */
export function daysBetween(from: unknown, to: unknown): number | null {
    const start = dayNumber(from);
    const end = dayNumber(to);
    return start === undefined || end === undefined ? null : end - start;
}

/** The value at `key` of an object (an own key) or at an index of an array; null when there is none */
export function at(value: unknown, key: unknown): unknown {
    if (Array.isArray(value)) return typeof key === 'number' && Number.isInteger(key) ? (value[key] ?? null) : null;
    if (isObject(value as JsonValue) && typeof key === 'string' && Object.hasOwn(value as JsonObject, key)) return (value as JsonObject)[key];
    return null;
}

/**
 * The keys above the record `key` of a tree kept as a map whose records name their parent's key in `parentField`
 * (`parent` by default), nearest first. The walk stops at a record without a parent or one the map does not hold, at a
 * key seen before (a cycle) and after `MAX_ANCESTORS` steps
 */
export function ancestors(map: unknown, key: unknown, parentField: unknown = 'parent'): string[] {
    if (!isObject(map as JsonValue) || typeof key !== 'string') return [];
    const records = map as JsonObject;
    const field = typeof parentField === 'string' ? parentField : 'parent';
    const found: string[] = [];
    const seen = new Set<string>([key]);
    let current = key;
    while (found.length < MAX_ANCESTORS) {
        const record = Object.hasOwn(records, current) ? records[current] : undefined;
        const parent = isObject(record as JsonValue) ? (record as JsonObject)[field] : undefined;
        if (typeof parent !== 'string' || parent === '' || seen.has(parent)) break;
        found.push(parent);
        seen.add(parent);
        if (!Object.hasOwn(records, parent)) break;
        current = parent;
    }
    return found;
}

/** The most tasks `criticalPath` plans; a larger map gives an empty path */
export const MAX_CRITICAL_PATH_TASKS = 1000;

/**
 * The keys of the longest chain of tasks by summed duration, first to last: `criticalPath($.data.tasks, 'duration',
 * $.data.dependencies)`. `tasks` is a map of records with a number at `durationField` (anything else counts as 0);
 * `dependencies` a map of records `{ from, to }` where `from` waits for `to` to finish (a record with a `kind` other than
 * `finishToStart` is left out, as is one naming a key `tasks` lacks). A chain ends at a task nothing waits for; ties go
 * to the task first in key order. A cycle, an argument that is not a map (or a field that is not a string), or more
 * than `MAX_CRITICAL_PATH_TASKS` tasks give an empty list. With `where` only the tasks that hold its fields are planned,
 * as `countWhere` counts them: `criticalPath($.data.work, 'duration', $.data.dependencies, { project: 'web' })`
 */
export function criticalPath(tasks: unknown, durationField: unknown, dependencies: unknown, where?: unknown): string[] {
    if (!isObject(tasks as JsonValue) || !isObject(dependencies as JsonValue) || typeof durationField !== 'string') return [];
    const records = where === undefined ? tasks as JsonObject : Object.fromEntries(Object.entries(tasks as JsonObject)
        .filter(([, record]) => countWhere([record], where) === 1));
    const keys = Object.keys(records);
    if (keys.length > MAX_CRITICAL_PATH_TASKS) return [];
    const order = new Map(keys.map((key, index) => [key, index]));
    const before = new Map<string, Set<string>>(keys.map((key) => [key, new Set()]));
    const after = new Map<string, Set<string>>(keys.map((key) => [key, new Set()]));
    for (const dependency of Object.values(dependencies as JsonObject)) {
        if (!isObject(dependency as JsonValue)) continue;
        const { from, to, kind } = dependency as JsonObject;
        if (kind !== undefined && kind !== 'finishToStart') continue;
        if (typeof from !== 'string' || typeof to !== 'string' || !order.has(from) || !order.has(to)) continue;
        before.get(from)?.add(to);
        after.get(to)?.add(from);
    }
    const duration = (key: string): number => {
        const record = records[key];
        const value = isObject(record as JsonValue) ? (record as JsonObject)[durationField] : undefined;
        return typeof value === 'number' && Number.isFinite(value) ? value : 0;
    };
    // Kahn's order, ready tasks taken in key order; a task left over sits on a cycle
    const waiting = new Map(keys.map((key) => [key, before.get(key)?.size ?? 0]));
    const ready = keys.filter((key) => waiting.get(key) === 0);
    const sorted: string[] = [];
    while (ready.length > 0) {
        const key = ready.shift() as string;
        sorted.push(key);
        const next = [...(after.get(key) ?? [])].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
        for (const follower of next) {
            const left = (waiting.get(follower) ?? 0) - 1;
            waiting.set(follower, left);
            if (left === 0) ready.push(follower);
        }
        ready.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    }
    if (sorted.length !== keys.length) return [];
    const length = new Map<string, number>();
    const previous = new Map<string, string>();
    for (const key of sorted) {
        let best: string | undefined;
        for (const earlier of [...(before.get(key) ?? [])].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))) {
            if (best === undefined || (length.get(earlier) ?? 0) > (length.get(best) ?? 0)) best = earlier;
        }
        length.set(key, duration(key) + (best === undefined ? 0 : (length.get(best) ?? 0)));
        if (best !== undefined) previous.set(key, best);
    }
    // a chain ends at a task nothing waits for, so a last task of no duration stays on it
    let last: string | undefined;
    for (const key of keys) {
        if ((after.get(key)?.size ?? 0) > 0) continue;
        if (last === undefined || (length.get(key) ?? 0) > (length.get(last) ?? 0)) last = key;
    }
    const path: string[] = [];
    for (let key = last; key !== undefined; key = previous.get(key)) path.unshift(key);
    return path;
}

/** The check digit schemes `checkDigits` knows */
export const CHECK_DIGIT_SCHEMES = ['gtin', 'isbn', 'iban', 'luhn'] as const;

/** GS1 mod 10: weights 3 and 1 from the right, the check digit last; GTIN-8, -12, -13 and -14 */
function validGtin(code: string): boolean {
    if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false;
    let sum = 0;
    for (let index = code.length - 2, weight = 3; index >= 0; index -= 1, weight = 4 - weight) sum += Number(code[index]) * weight;
    return (10 - (sum % 10)) % 10 === Number(code.at(-1));
}

/** ISBN-10 (mod 11, a last X is 10) or ISBN-13 (a GTIN-13 starting 978 or 979) */
function validIsbn(code: string): boolean {
    if (code.length === 13) return /^97[89]/.test(code) && validGtin(code);
    if (!/^\d{9}[\dX]$/.test(code)) return false;
    let sum = 0;
    for (let index = 0; index < 10; index += 1) sum += (code[index] === 'X' ? 10 : Number(code[index])) * (10 - index);
    return sum % 11 === 0;
}

/** ISO 13616: two letters, two check digits (02 to 98) and up to 30 letters and digits, mod 97 of the rearranged number is 1 */
function validIban(code: string): boolean {
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(code)) return false;
    const check = Number(code.slice(2, 4));
    if (check < 2 || check > 98) return false;
    let remainder = 0;
    for (const char of code.slice(4) + code.slice(0, 4)) {
        const digits = /\d/.test(char) ? char : String(char.charCodeAt(0) - 55);
        for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
    }
    return remainder === 1;
}

/** Luhn mod 10, as card numbers use: every second digit from the right doubled */
function validLuhn(code: string): boolean {
    if (!/^\d{2,32}$/.test(code)) return false;
    let sum = 0;
    for (let index = code.length - 1, double = false; index >= 0; index -= 1, double = !double) {
        let digit = Number(code[index]);
        if (double) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
        sum += digit;
    }
    return sum % 10 === 0;
}

/**
 * True when the check digits of `code` are right under `scheme`: `gtin` (GTIN-8, -12, -13, -14, EAN and UPC), `isbn`
 * (ISBN-10 or -13), `iban` or `luhn`. Spaces and hyphens are left out first, and letters read upper-case. A code that
 * is not a string or has the wrong form is false; a number counts only when it is a safe non-negative integer (a
 * longer code must be a string, since a number would have lost digits). An unknown scheme fails the call
 */
export function checkDigits(code: unknown, scheme: unknown): boolean {
    if (!(CHECK_DIGIT_SCHEMES as readonly unknown[]).includes(scheme)) throw new Error(`checkDigits(code, scheme) takes the schemes ${CHECK_DIGIT_SCHEMES.join(', ')}`);
    if (typeof code === 'number' && !(Number.isSafeInteger(code) && code >= 0)) return false;
    if (typeof code !== 'string' && typeof code !== 'number') return false;
    const plain = String(code).replace(/[\s-]/g, '').toUpperCase();
    if (scheme === 'gtin') return validGtin(plain);
    if (scheme === 'isbn') return validIsbn(plain);
    if (scheme === 'iban') return validIban(plain);
    return validLuhn(plain);
}

/** The host functions of logic expressions beyond the basic ones of `LOGIC_FUNCTIONS`, all pure */
/**
 * A templated text filled from an object of values in a language (`fillText`): `fill('{used} of {limit:number}', { used: 3, limit: 10 }, $.locale)`.
 * The text may be plural forms (`{ one, other }`), chosen by `values.count`. Anything else gives an empty text
 */
export function fill(text: unknown, values: unknown, locale?: unknown): string {
    return typeof text === 'string' || isPluralForms(text) ? fillText(text, values, typeof locale === 'string' ? locale : undefined) : '';
}

export const HOST_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
    matches,
    contains,
    countWhere,
    sumWhere,
    dateOf,
    addDays,
    daysBetween,
    at,
    ancestors,
    criticalPath,
    checkDigits,
    fill,
    ...MESH_FUNCTIONS,
    ...RECURRENCE_FUNCTIONS,
    ...MAIL_FUNCTIONS
};

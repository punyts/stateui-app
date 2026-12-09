import { isObject, setOwn } from '../resolve/merge.js';
import { LOGIC_FUNCTIONS } from '../logic/values.js';
import type { JsonObject, JsonValue } from '../types.js';

/** Functions of logic expressions a model or lens compute may not call: their value depends on when they run */
const TIMED_FUNCTIONS = new Set(['now', 'nowMs', 'today']);

/**
 * The pure functions of logic expressions (`abs`, `coalesce`, `slice`, `dateOf`, `sumWhere` and the rest, without
 * `now` and `today`), which a lens's and a composed model's computes call by name
 */
export const COMPUTE_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => unknown>> = Object.freeze(
    Object.fromEntries(Object.entries(LOGIC_FUNCTIONS).filter(([name]) => !TIMED_FUNCTIONS.has(name)))
);

/** What a compute expression runs over: the compute functions and a copy of the record's fields (`$.field`); a field hides a function of the same name, so `$.at` reads a field named at */
export function computeScope(record: Readonly<JsonObject>): Record<string, unknown> {
    return { ...COMPUTE_FUNCTIONS, ...structuredClone(record) };
}

/** The significant digits a computed number keeps, so float noise (0.1 + 0.2) does not reach a record */
export const SIGNIFICANT_DIGITS = 15;

/** A number rounded to `SIGNIFICANT_DIGITS` significant digits */
export function roundNumber(value: number): number {
    return Number(value.toPrecision(SIGNIFICANT_DIGITS));
}

/** A computed value as JSON, or why it is not JSON */
export type ComputedJson = { ok: true; value: JsonValue } | { ok: false; reason: string };

/**
 * A computed value (an expression's result, a converted number) as a JSON copy with every number, however deep, rounded
 * to `SIGNIFICANT_DIGITS`. A number that is not finite anywhere in it, or a value JSON has no form for, is a reason
 */
export function computedJson(value: unknown): ComputedJson {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return { ok: true, value };
    if (typeof value === 'number') return Number.isFinite(value) ? { ok: true, value: roundNumber(value) } : { ok: false, reason: 'gave a number that is not finite' };
    if (Array.isArray(value)) {
        const items: JsonValue[] = [];
        for (const item of value) {
            const result = computedJson(item);
            if (!result.ok) return result;
            items.push(result.value);
        }
        return { ok: true, value: items };
    }
    if (isObject(value)) {
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== Object.prototype && prototype !== null) return { ok: false, reason: 'gave no JSON value' };
        const copy = {};
        for (const [key, item] of Object.entries(value)) {
            const result = computedJson(item);
            if (!result.ok) return result;
            setOwn(copy, key, result.value);
        }
        return { ok: true, value: copy };
    }
    return { ok: false, reason: 'gave no JSON value' };
}

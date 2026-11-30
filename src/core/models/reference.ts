import { isKeyName } from '../blueprint/declaration.js';
import type { ReferencePart } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import type { JsonValue } from '../types.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';
import { describedProblems } from './model.js';

const REFERENCE_KEYS = ['summary', 'purposes', 'dimension', 'values', VERSION_KEY];
const VALUE_KEYS = ['label', 'description', 'parent', 'symbol', 'factor', 'offset'];

export interface ReadReferenceResult {
    /** Absent when there are errors */
    reference?: ReferencePart;
    errors: BuildError[];
}

function shapeError(path: string, reason: string): BuildError {
    return buildError('SUI-REFERENCE-SHAPE', { path, reason });
}

/** The problems of one value of a set: its keys, a label, a parent in the set, and a unit's factor and offset */
function valueProblems(code: string, value: JsonValue, codes: ReadonlySet<string>, unitSet: boolean): BuildError[] {
    const at = `$.values.${code}`;
    if (!isObject(value)) return [shapeError(at, 'must be a value { label, description?, parent?, symbol?, factor?, offset? }')];
    const errors: BuildError[] = [];
    for (const key of Object.keys(value)) {
        if (!VALUE_KEYS.includes(key)) errors.push(shapeError(`${at}.${key}`, `unknown key "${key}"`));
    }
    if (typeof value['label'] !== 'string' || value['label'].trim() === '') errors.push(shapeError(`${at}.label`, 'needs a label, a non-empty string'));
    for (const key of ['description', 'symbol'] as const) {
        if (value[key] !== undefined && typeof value[key] !== 'string') errors.push(shapeError(`${at}.${key}`, 'must be a string'));
    }
    const parent = value['parent'];
    if (parent !== undefined && (typeof parent !== 'string' || !codes.has(parent) || parent === code)) errors.push(shapeError(`${at}.parent`, 'must be another code of the set'));
    const factor = value['factor'];
    const offset = value['offset'];
    if (unitSet) {
        if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) errors.push(shapeError(`${at}.factor`, 'a unit needs a factor to the base unit, a positive number'));
        if (offset !== undefined && (typeof offset !== 'number' || !Number.isFinite(offset))) errors.push(shapeError(`${at}.offset`, 'must be a finite number'));
    } else {
        if (factor !== undefined) errors.push(shapeError(`${at}.factor`, 'only a unit set (with a dimension) has factors'));
        if (offset !== undefined) errors.push(shapeError(`${at}.offset`, 'only a unit set (with a dimension) has offsets'));
    }
    return errors;
}

/** The codes whose parents lead back to them */
function cycles(values: Readonly<Record<string, JsonValue>>): string[] {
    const found: string[] = [];
    for (const code of Object.keys(values)) {
        const seen = new Set<string>([code]);
        let at: JsonValue | undefined = values[code];
        while (isObject(at) && typeof at['parent'] === 'string' && Object.hasOwn(values, at['parent'])) {
            const parent: string = at['parent'];
            if (seen.has(parent)) {
                if (parent === code) found.push(code);
                break;
            }
            seen.add(parent);
            at = values[parent];
        }
    }
    return found;
}

/**
 * Reads a reference set: `values` by code (each code a key name, so it reads in expressions, and never integer-like),
 * each with a label; an optional `dimension` (a key name) makes it a unit set, where every value has a positive
 * `factor` to the base unit and an optional `offset`; `parent` builds a hierarchy within the set, without cycles.
 * Each problem is `SUI-REFERENCE-SHAPE` (or `SUI-VERSION-SHAPE`) with its path
 */
export function readReference(json: JsonValue): ReadReferenceResult {
    if (!isObject(json)) return { errors: [shapeError('$', 'a reference set must be an object { "values" }')] };
    const errors: BuildError[] = [];
    for (const key of Object.keys(json)) {
        if (!REFERENCE_KEYS.includes(key)) errors.push(shapeError(`$.${key}`, `unknown key "${key}"`));
    }
    errors.push(...describedProblems(json, shapeError));
    const dimension = json['dimension'];
    if (dimension !== undefined && !isKeyName(dimension)) errors.push(shapeError('$.dimension', 'must be a key name such as length or mass'));
    const values = json['values'];
    if (!isObject(values) || Object.keys(values).length === 0) errors.push(shapeError('$.values', 'needs values, an object of at least one value by code'));
    else {
        const codes = new Set(Object.keys(values));
        for (const [code, value] of Object.entries(values)) {
            if (!isKeyName(code)) errors.push(shapeError(`$.values.${code}`, `code "${code}" must be a key name`));
            errors.push(...valueProblems(code, value, codes, dimension !== undefined));
        }
        for (const code of cycles(values)) errors.push(shapeError(`$.values.${code}.parent`, 'the parents lead back to this value'));
    }
    errors.push(...versionProblems(json, 'references'));
    if (errors.length > 0) return { errors };
    return { reference: json as unknown as ReferencePart, errors: [] };
}

/** A converted amount, or why it could not be */
export type ConvertResult = { readonly ok: true; readonly value: number; readonly uncertainty?: number } | { readonly ok: false; readonly reason: string };

/**
 * An amount in unit `from` as unit `to` of the unit set: to the base unit (`value * factor + offset`) and back. An
 * uncertainty scales by the factors only, since an offset moves the amount, not its spread
 */
export function convertUnit(units: ReferencePart, value: number, from: string, to: string, uncertainty?: number): ConvertResult {
    if (units.dimension === undefined) return { ok: false, reason: 'the reference set is not a unit set' };
    const source = Object.hasOwn(units.values, from) ? units.values[from] : undefined;
    const target = Object.hasOwn(units.values, to) ? units.values[to] : undefined;
    if (source?.factor === undefined) return { ok: false, reason: `the unit set has no unit "${from}"` };
    if (target?.factor === undefined) return { ok: false, reason: `the unit set has no unit "${to}"` };
    const base = value * source.factor + (source.offset ?? 0);
    const converted = (base - (target.offset ?? 0)) / target.factor;
    return { ok: true, value: converted, ...(uncertainty !== undefined && { uncertainty: (uncertainty * source.factor) / target.factor }) };
}

/** The codes of a set from `code` up its parents, `code` first */
export function referenceAncestors(reference: ReferencePart, code: string): string[] {
    const chain: string[] = [];
    let at: string | undefined = code;
    while (at !== undefined && Object.hasOwn(reference.values, at) && !chain.includes(at)) {
        chain.push(at);
        at = reference.values[at]?.parent;
    }
    return chain;
}

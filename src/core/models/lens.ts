import Expression from '@punyts/expression';
import { isKeyName } from '../blueprint/declaration.js';
import { LENS_OPERATIONS } from '../blueprint/types.js';
import type { LensOperation, LensPart, ReferencePart } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject, setOwn } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { localPartName, parsePartReference } from '../versions/address.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';
import { computeScope, computedJson } from './computed.js';
import { describedProblems, isQuantity } from './model.js';
import { convertUnit } from './reference.js';

const LENS_KEYS = ['summary', 'purposes', 'from', 'to', 'operations', VERSION_KEY];

/** The keys each operation has besides `op`, and which of them are required */
const OPERATION_KEYS: Readonly<Record<LensOperation['op'], { readonly required: readonly string[]; readonly optional: readonly string[] }>> = {
    rename: { required: ['field', 'to'], optional: [] },
    move: { required: ['from', 'to'], optional: [] },
    add: { required: ['field', 'default'], optional: [] },
    remove: { required: ['field'], optional: [] },
    wrap: { required: ['fields', 'into'], optional: [] },
    unwrap: { required: ['field'], optional: [] },
    convert: { required: ['field', 'units', 'to'], optional: ['from'] },
    compute: { required: ['field', 'expression'], optional: [] }
};

/** The most operations one lens has */
export const MAX_LENS_OPERATIONS = 200;

export interface ReadLensResult {
    /** Absent when there are errors */
    lens?: LensPart;
    errors: BuildError[];
}

function shapeError(path: string, reason: string): BuildError {
    return buildError('SUI-LENS-SHAPE', { path, reason });
}

/** True for a field path of a lens: key names joined by dots */
export function isFieldPath(value: unknown): value is string {
    return typeof value === 'string' && value.split('.').every((segment) => isKeyName(segment));
}

/** The problems of one operation: a known `op`, exactly its keys, paths and key names where it takes them */
function operationProblems(operation: JsonValue, at: string): BuildError[] {
    if (!isObject(operation)) return [shapeError(at, `must be an operation { op, ... }; op is one of ${LENS_OPERATIONS.join(', ')}`)];
    const op = operation['op'];
    if (typeof op !== 'string' || !(LENS_OPERATIONS as readonly string[]).includes(op)) return [shapeError(`${at}.op`, `must be one of ${LENS_OPERATIONS.join(', ')}`)];
    const keys = OPERATION_KEYS[op as LensOperation['op']];
    const errors: BuildError[] = [];
    for (const key of Object.keys(operation)) {
        if (key !== 'op' && !keys.required.includes(key) && !keys.optional.includes(key)) errors.push(shapeError(`${at}.${key}`, `${op} has no ${key}`));
    }
    for (const key of keys.required) {
        if (operation[key] === undefined) errors.push(shapeError(`${at}.${key}`, `${op} needs ${key}`));
    }
    if (errors.length > 0) return errors;
    const path = (key: string): void => {
        if (!isFieldPath(operation[key])) errors.push(shapeError(`${at}.${key}`, 'must be a field path, key names joined by dots'));
    };
    const name = (key: string): void => {
        if (operation[key] !== undefined && !isKeyName(operation[key])) errors.push(shapeError(`${at}.${key}`, 'must be a key name'));
    };
    switch (op) {
        case 'rename':
            path('field');
            name('to');
            break;
        case 'move':
            path('from');
            path('to');
            break;
        case 'add':
        case 'remove':
        case 'unwrap':
            path('field');
            break;
        case 'wrap': {
            path('into');
            const fields = operation['fields'];
            if (!Array.isArray(fields) || fields.length === 0 || !fields.every((field) => isFieldPath(field))) {
                errors.push(shapeError(`${at}.fields`, 'must be a list of field paths'));
                break;
            }
            const into = operation['into'];
            const lasts = fields.map((field) => (field as string).split('.').at(-1));
            if (new Set(lasts).size !== lasts.length) errors.push(shapeError(`${at}.fields`, 'two fields end in the same key, so one would overwrite the other'));
            if (typeof into === 'string' && fields.some((field) => into.startsWith(`${field as string}.`))) errors.push(shapeError(`${at}.into`, 'is under a wrapped field'));
            break;
        }
        case 'convert':
            path('field');
            name('to');
            name('from');
            if (parsePartReference(operation['units']) === undefined) errors.push(shapeError(`${at}.units`, 'must name a unit set, a part name or an address'));
            break;
        case 'compute': {
            path('field');
            const expression = operation['expression'];
            if (typeof expression !== 'string' || expression.trim() === '') errors.push(shapeError(`${at}.expression`, 'must be an expression'));
            else {
                try {
                    Expression(expression);
                } catch {
                    errors.push(shapeError(`${at}.expression`, 'does not compile'));
                }
            }
            break;
        }
    }
    return errors;
}

/**
 * Reads a lens: `from` and `to` (part references to models), `operations` (steps by step name, a key name, applied in
 * the order written; at most `MAX_LENS_OPERATIONS` from the closed set, each with exactly its keys), optional `summary`
 * and `purposes`, and a well-formed `@version`.
 * A `compute` expression must compile. Each problem is `SUI-LENS-SHAPE` (or `SUI-VERSION-SHAPE`) with its path
 */
export function readLens(json: JsonValue): ReadLensResult {
    if (!isObject(json)) return { errors: [shapeError('$', 'a lens must be an object { "from", "to", "operations" }')] };
    const errors: BuildError[] = [];
    for (const key of Object.keys(json)) {
        if (!LENS_KEYS.includes(key)) errors.push(shapeError(`$.${key}`, `unknown key "${key}"`));
    }
    errors.push(...describedProblems(json, shapeError));
    for (const end of ['from', 'to'] as const) {
        if (parsePartReference(json[end]) === undefined) errors.push(shapeError(`$.${end}`, 'must name a model, a part name or an address with an optional @range'));
    }
    const operations = json['operations'];
    if (!isObject(operations) || Object.keys(operations).length === 0) errors.push(shapeError('$.operations', 'needs operations, an object of at least one step by step name'));
    else if (Object.keys(operations).length > MAX_LENS_OPERATIONS) errors.push(shapeError('$.operations', `has more than ${MAX_LENS_OPERATIONS} operations`));
    else {
        for (const [step, operation] of Object.entries(operations)) {
            if (!isKeyName(step)) errors.push(shapeError(`$.operations.${step}`, `step name "${step}" must be a key name such as renameCity`));
            else errors.push(...operationProblems(operation, `$.operations.${step}`));
        }
    }
    errors.push(...versionProblems(json, 'lenses'));
    if (errors.length > 0) return { errors };
    return { lens: json as unknown as LensPart, errors: [] };
}

/** The unit sets a lens converts with, by part name */
export interface LensContext {
    readonly references?: Readonly<Record<string, ReferencePart>>;
}

/** Why a step failed: the message names the step and the record, never a value */
class StepError extends Error {}

function segments(path: string): string[] {
    return path.split('.');
}

/**
 * The object that holds the last segment of `path`; with `create`, missing objects on the way are made. Only own keys
 * are stepped through, so an inherited name never reaches a prototype
 */
function holder(record: JsonObject, path: string, create: boolean): JsonObject | undefined {
    let at: JsonObject = record;
    const steps = segments(path).slice(0, -1);
    for (const [index, step] of steps.entries()) {
        const next: JsonValue | undefined = Object.hasOwn(at, step) ? at[step] : undefined;
        if (isObject(next)) at = next;
        else if (create && next === undefined) {
            const made: JsonObject = {};
            setOwn(at, step, made);
            at = made;
        } else if (create) throw new StepError(`${steps.slice(0, index + 1).join('.')} is not an object`);
        else return undefined;
    }
    return at;
}

function last(path: string): string {
    return segments(path).at(-1) as string;
}

function read(record: JsonObject, path: string): JsonValue | undefined {
    const parent = holder(record, path, false);
    return parent === undefined || !Object.hasOwn(parent, last(path)) ? undefined : parent[last(path)];
}

function write(record: JsonObject, path: string, value: JsonValue): void {
    setOwn(holder(record, path, true) as JsonObject, last(path), value);
}

function drop(record: JsonObject, path: string): void {
    const parent = holder(record, path, false);
    if (parent !== undefined && Object.hasOwn(parent, last(path))) delete parent[last(path)];
}

/** Replaces the entries of `target` with `entries`, so keys take the order given */
function reorder(target: JsonObject, entries: ReadonlyArray<readonly [string, JsonValue]>): void {
    for (const key of Object.keys(target)) delete target[key];
    for (const [key, value] of entries) setOwn(target, key, value);
}

/** The parent path of a field path, '' for a top-level field */
function parentOf(path: string): string {
    return segments(path).slice(0, -1).join('.');
}

function unitSet(context: LensContext, units: string): ReferencePart {
    const name = localPartName(units);
    const set = name === undefined ? undefined : context.references?.[name];
    if (set === undefined) throw new StepError(`the owner has no unit set ${units}`);
    return set;
}

/** A computed value as rounded JSON; a step error when it is not finite JSON */
function finite(value: unknown): JsonValue {
    const json = computedJson(value);
    if (!json.ok) throw new StepError(`the conversion ${json.reason}`);
    return json.value;
}

function apply(record: JsonObject, operation: LensOperation, context: LensContext): void {
    switch (operation.op) {
        case 'rename': {
            const parent = holder(record, operation.field, false);
            const from = last(operation.field);
            if (parent === undefined || !Object.hasOwn(parent, from)) return;
            if (Object.hasOwn(parent, operation.to) && operation.to !== from) throw new StepError(`${operation.to} is taken`);
            reorder(parent, Object.entries(parent).map(([key, value]) => [key === from ? operation.to : key, value] as const));
            return;
        }
        case 'move': {
            const value = read(record, operation.from);
            if (value === undefined) return;
            if (read(record, operation.to) !== undefined) throw new StepError(`${operation.to} is taken`);
            drop(record, operation.from);
            write(record, operation.to, value);
            return;
        }
        case 'add': {
            const value = read(record, operation.field);
            if (value === undefined || value === null) write(record, operation.field, structuredClone(operation.default));
            return;
        }
        case 'remove':
            drop(record, operation.field);
            return;
        case 'wrap': {
            const intoKey = last(operation.into);
            const wrapped: JsonObject = {};
            for (const field of operation.fields) {
                const value = read(record, field);
                if (value !== undefined) setOwn(wrapped, last(field), value);
            }
            // A record with none of the fields is left as it is
            if (Object.keys(wrapped).length === 0) return;
            const parent = holder(record, operation.into, true) as JsonObject;
            if (Object.hasOwn(parent, intoKey) && !operation.fields.includes(operation.into)) throw new StepError(`${operation.into} is taken`);
            // The wrapped object takes the place of the first wrapped field that sits beside it
            const anchor = operation.fields.find((field) => parentOf(field) === parentOf(operation.into) && Object.hasOwn(parent, last(field)));
            for (const field of operation.fields) {
                if (field !== anchor) drop(record, field);
            }
            if (anchor === undefined) setOwn(parent, intoKey, wrapped);
            else reorder(parent, Object.entries(parent).map(([key, value]) => (key === last(anchor) ? ([intoKey, wrapped] as const) : ([key, value] as const))));
            return;
        }
        case 'unwrap': {
            const parent = holder(record, operation.field, false);
            const key = last(operation.field);
            if (parent === undefined || !Object.hasOwn(parent, key)) return;
            const inner = parent[key];
            if (!isObject(inner)) throw new StepError(`${operation.field} is not an object`);
            const clash = Object.keys(inner).find((name) => name !== key && Object.hasOwn(parent, name));
            if (clash !== undefined) throw new StepError(`${clash} is taken`);
            reorder(parent, Object.entries(parent).flatMap(([name, value]) => (name === key ? Object.entries(inner) : [[name, value] as const])));
            return;
        }
        case 'convert': {
            const value = read(record, operation.field);
            if (value === undefined || value === null) return;
            const units = unitSet(context, operation.units);
            if (isQuantity(value)) {
                if (operation.from !== undefined && operation.from !== value.unit) throw new StepError(`${operation.field} is in another unit than from names`);
                const converted = convertUnit(units, value.value, value.unit, operation.to, value.uncertainty);
                if (!converted.ok) throw new StepError(converted.reason);
                write(record, operation.field, finite({ value: converted.value, unit: operation.to, ...(converted.uncertainty !== undefined && { uncertainty: converted.uncertainty }) }));
                return;
            }
            if (typeof value !== 'number') throw new StepError(`${operation.field} is neither a quantity nor a number`);
            if (operation.from === undefined) throw new StepError(`${operation.field} is a number, so the step needs from, its unit`);
            const converted = convertUnit(units, value, operation.from, operation.to);
            if (!converted.ok) throw new StepError(converted.reason);
            write(record, operation.field, finite(converted.value));
            return;
        }
        case 'compute': {
            let result: unknown;
            try {
                result = Expression(operation.expression).execute(computeScope(record), { quiet: true });
            } catch {
                throw new StepError('the expression failed');
            }
            if (result === undefined) throw new StepError('the expression gave no value');
            const json = computedJson(result);
            if (!json.ok) throw new StepError(`the expression ${json.reason}`);
            write(record, operation.field, json.value);
            return;
        }
    }
}

/** A record through a lens, or the errors that stopped it */
export interface LensResult {
    /** Absent when a step failed */
    record?: JsonObject;
    errors: BuildError[];
}

/**
 * A record of the lens's `from` model as a record of its `to` model: the operations applied in the order written to a copy. A step
 * whose field is absent does nothing (a record may lack an optional field); a step that cannot apply (a taken name, a
 * unit not in the set, an expression that fails) stops the record with `SUI-LENS-APPLY` naming the step and `key`
 */
export function applyLens(lens: LensPart, record: Readonly<JsonObject>, key = '', context: LensContext = {}): LensResult {
    const copy = structuredClone(record) as JsonObject;
    for (const [step, operation] of Object.entries(lens.operations)) {
        try {
            apply(copy, operation, context);
        } catch (error) {
            if (!(error instanceof StepError)) throw error;
            return { errors: [buildError('SUI-LENS-APPLY', { path: `operations.${step} (${operation.op})`, key, reason: error.message })] };
        }
    }
    return { record: copy, errors: [] };
}

/** Every record of a dataset (records by key) through a lens; records that fail are left out and their errors listed */
export function applyLensToRecords(lens: LensPart, records: Readonly<Record<string, JsonObject>>, context: LensContext = {}): { records: Record<string, JsonObject>; errors: BuildError[] } {
    const out: Record<string, JsonObject> = {};
    const errors: BuildError[] = [];
    for (const [key, record] of Object.entries(records)) {
        const result = applyLens(lens, record, key, context);
        if (result.record !== undefined) out[key] = result.record;
        errors.push(...result.errors);
    }
    return { records: out, errors };
}

/** The part names a lens reaches: its two models, and the unit sets it converts with. Addresses are left out */
export function lensTargets(lens: LensPart): { models: string[]; references: string[] } {
    const models = [lens.from, lens.to].map(localPartName).filter((name): name is string => name !== undefined);
    const references = (isObject(lens.operations as unknown as JsonValue) ? Object.values(lens.operations) : [])
        .flatMap((operation) => (isObject(operation as unknown as JsonValue) && operation.op === 'convert' ? [localPartName(operation.units)] : []))
        .filter((name): name is string => name !== undefined);
    return { models: [...new Set(models)], references: [...new Set(references)] };
}

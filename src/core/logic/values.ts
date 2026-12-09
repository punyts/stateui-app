import Expression from '@punyts/expression';
import type { CompiledExpression } from '@punyts/expression';
import { cloneJson, isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { fillCaptures, isStatePath } from '@punyts/state';
import { isFunctionPath } from '../functions/table.js';
import { HOST_FUNCTIONS } from './hostFunctions.js';
import type { LogicHost, LogicResult } from './types.js';

/** A failure while a command runs; the transition commits nothing */
export class LogicError extends Error {}

/** The names an expression or a value reference may use besides captures */
export const SCOPE_NAMES = ['trigger', 'previous', 'result', 'key', 'record'] as const;

/** What expressions and values of one transition read */
export interface Scope {
    read(path: string): JsonValue | undefined;
    /** The value at the trigger's path after the change, or the proposed value for a guard */
    trigger?: JsonValue;
    /** The value at the trigger's path before the change; for a guard, the value the change would replace */
    previous?: JsonValue;
    result?: LogicResult;
    /** The key a `save-data` gave its record, for the commands after it */
    key?: string;
    /** The record a `query` filter looks at; its key is `key` */
    record?: JsonValue;
    captures: Readonly<Record<string, string>>;
    /** The inputs of a lookup table, read when it runs; its output values read them as `$name` */
    inputs?: Readonly<Record<string, JsonValue>>;
    /** Functions the engine adds to the expression library by name (`lookup`) */
    functions?: Readonly<Record<string, (...args: unknown[]) => unknown>>;
    /** The expression function at a function path (`$.functions.<group>.<name>`), when one is loaded */
    call?(path: string): ((...args: unknown[]) => unknown) | undefined;
    /** A node reference in an expression (`#title.value`) as a state path; undefined when it does not resolve */
    resolve?(reference: string): string | undefined;
}

/** A node reference at a place in an expression: `#`, a node id, then steps of names */
const EXPRESSION_REFERENCE = /#[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*/y;

/**
 * The node references of an expression (`#title.value != ''`), each once, in the order they first appear. A `#` inside
 * a string literal (`'#fff'`) is text, never a reference
 */
export function expressionReferences(text: string): string[] {
    return referencesIn(text).references;
}

/**
 * The expression with each node reference replaced by the name `$$node<i>` (`i` its place in `references`), which the
 * expression library reads as a plain name
 */
export function withReferences(text: string): { text: string; references: string[] } {
    return referencesIn(text);
}

function referencesIn(text: string): { text: string; references: string[] } {
    if (!text.includes('#')) return { text, references: [] };
    const references: string[] = [];
    let out = '';
    let quote = '';
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index] as string;
        if (quote !== '') {
            out += char;
            if (char === '\\' && index + 1 < text.length) out += text[(index += 1)] as string;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === "'" || char === '"' || char === '`') {
            quote = char;
            out += char;
            continue;
        }
        if (char === '#') {
            EXPRESSION_REFERENCE.lastIndex = index;
            const found = EXPRESSION_REFERENCE.exec(text);
            if (found) {
                const reference = found[0];
                let at = references.indexOf(reference);
                if (at < 0) at = references.push(reference) - 1;
                out += `$$node${at}`;
                index += reference.length - 1;
                continue;
            }
        }
        out += char;
    }
    return { text: out, references };
}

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
 * The fixed function library of logic expressions. Every function is pure except `now`, `nowMs` and `today`; angles are in
 * degrees, as a node's `rotation` is; a map is read in key order,
 * like an array. `random` is pure too: its value depends only on its seed (`seededRandom`)
 */
export const LOGIC_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
    size: (value) => (typeof value === 'string' || Array.isArray(value) ? value.length : entries(value).length),
    keys: (value) => (isObject(value as JsonValue) ? Object.keys(value as JsonObject) : Array.isArray(value) ? value.map((_, index) => index) : []),
    values: (value) => entries(value),
    sum: (value, field) => numbers(value, field).reduce((total, item) => total + item, 0),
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
    },
    ...HOST_FUNCTIONS
};

/** The names a logic expression may call a function by: the fixed library and the engine's `lookup` */
export const LOGIC_FUNCTION_NAMES: readonly string[] = Object.freeze([...Object.keys(LOGIC_FUNCTIONS), 'lookup']);

/**
 * The names an expression calls as functions (`size(`), each once, outside its quoted texts. A call at a path
 * (`$.functions.text.upper(`) is not one: function paths are checked against the functions loaded
 */
export function calledNames(text: string): string[] {
    const bare = text.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");
    const names: string[] = [];
    for (const found of bare.matchAll(/(?<![\w$.])([A-Za-z_][\w$]*)\s*\(/g)) {
        if (!names.includes(found[1] as string)) names.push(found[1] as string);
    }
    return names;
}

const compiled = new Map<string, CompiledExpression>();
const MAX_CACHED = 512;

/** A screen name with a dash right after `$.screens.`, which the expression grammar would read as a subtraction */
const DASHED_SCREEN = /\$\.screens\.([a-z0-9]+(?:-[a-z0-9]+)+)/g;

/**
 * Writes each dashed screen name of an expression's paths in bracket form, so `$.screens.new-order.total` reads the
 * screen `new-order` (`$.screens['new-order'].total`) rather than subtracting `order.total`. A screen's root is an
 * object, which nothing subtracts from
 */
export function withScreenNames(text: string): string {
    return text.includes('$.screens.') ? text.replace(DASHED_SCREEN, "$.screens['$1']") : text;
}

/** Compiles an expression once, screen names with a dash read whole (`withScreenNames`); throws `LogicError` when it does not compile */
export function compileExpression(text: string): CompiledExpression {
    const cached = compiled.get(text);
    if (cached) return cached;
    let expression: CompiledExpression;
    try {
        expression = Expression(withScreenNames(text));
    } catch (error) {
        throw new LogicError(error instanceof Error ? error.message : String(error));
    }
    if (compiled.size >= MAX_CACHED) compiled.clear();
    compiled.set(text, expression);
    return expression;
}

const PATH_CAPTURE = /(\$\.[^\s'"()\[\],]*?)\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * Fills trigger captures into the state paths of an expression: `$.data.promos.{code}.percent` reads the record of the
 * captured key. Only `{name}` steps of a `$.` path with a capture of that name are filled
 */
export function withCaptures(text: string, captures: Readonly<Record<string, string>>): string {
    if (!text.includes('{') || Object.keys(captures).length === 0) return text;
    let previous: string;
    let current = text;
    do {
        previous = current;
        current = current.replace(PATH_CAPTURE, (whole, head: string, name: string) =>
            Object.hasOwn(captures, name) ? `${head}${captures[name] as string}` : whole
        );
    } while (current !== previous);
    return current;
}

function setIn(target: Record<string, unknown>, steps: readonly string[], value: unknown): void {
    let current = target;
    for (const step of steps.slice(0, -1)) {
        if (!isObject(current[step] as JsonValue)) current[step] = {};
        current = current[step] as Record<string, unknown>;
    }
    current[steps[steps.length - 1] as string] = value;
}

/**
 * Runs an expression. State paths (`$.data.x`) are read from the scope; for a path that does not exist the nearest
 * existing parent is read, so `$.data.items.length` still works. `$trigger`, `$previous`, `$result`, `$key`, the
 * captures and a table's inputs are
 * names; functions come from `LOGIC_FUNCTIONS`. A node reference (`#title.value`) reads the state path the scope
 * resolves it to. Throws `LogicError` on a compile or run error, and when a node reference does not resolve
 */
export function evaluate(text: string, scope: Scope): unknown {
    const named = withReferences(withCaptures(text, scope.captures));
    const expression = compileExpression(named.text);
    const context: Record<string, unknown> = { ...LOGIC_FUNCTIONS, ...scope.functions };
    named.references.forEach((reference, index) => {
        const path = scope.resolve?.(reference);
        if (path === undefined) throw new LogicError(`${reference} does not resolve`);
        context[`$$node${index}`] = scope.read(path);
    });
    for (const [name, key] of Object.entries(scope.captures)) context[`${name}`] = key;
    for (const [name, input] of Object.entries(scope.inputs ?? {})) context[`$${name}`] = input;
    if (scope.trigger !== undefined) context['$trigger'] = scope.trigger;
    if (scope.previous !== undefined) context['$previous'] = scope.previous;
    if (scope.result !== undefined) context['$result'] = scope.result;
    if (scope.key !== undefined) context['$key'] = scope.key;
    if (scope.record !== undefined) context['$record'] = scope.record;

    const read = new Set<string>();
    const paths = expression.variables.filter((name) => name.startsWith('$.') && !isFunctionPath(name)).sort((a, b) => a.length - b.length);
    for (const path of paths) {
        const steps = path.slice(2).split('.');
        let length = steps.length;
        let value: JsonValue | undefined;
        for (; length > 0; length -= 1) {
            const prefix = steps.slice(0, length).join('.');
            if ([...read].some((done) => prefix === done || prefix.startsWith(`${done}.`))) break;
            value = scope.read(`$.${prefix}`);
            if (value !== undefined) {
                setIn(context, steps.slice(0, length), value);
                read.add(prefix);
                break;
            }
        }
    }

    try {
        // A call of a function path runs the expression function loaded there
        return expression.execute(context, { quiet: true, callable: (_value, path) => scope.call?.(path) });
    } catch (error) {
        throw new LogicError(error instanceof Error ? error.message : String(error));
    }
}

const TEMPLATE = /\{\{([\s\S]+?)\}\}/g;
const WHOLE_TEMPLATE = /^\{\{([\s\S]+?)\}\}$/;
/** A hex colour (`#fff`, `#3366ff`, with or without alpha): a literal value, never a node reference */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const NAME_REFERENCE = /^\$([A-Za-z_][A-Za-z0-9_]*)((?:\.[^.\s]+)*)$/;

/** The expressions inside `{{ … }}` of a text */
export function templateExpressions(text: string): string[] {
    return [...text.matchAll(TEMPLATE)].map((match) => (match[1] as string).trim());
}

function toJson(value: unknown): JsonValue {
    if (value === undefined) return null;
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    try {
        return JSON.parse(JSON.stringify(value)) as JsonValue;
    } catch {
        throw new LogicError('an expression gave a value that is not JSON');
    }
}

/** A text with `{{ … }}`: one whole expression gives its value, text around expressions gives a string */
function template(text: string, scope: Scope): JsonValue {
    const whole = WHOLE_TEMPLATE.exec(text);
    if (whole && templateExpressions(text).length === 1) return toJson(evaluate((whole[1] as string).trim(), scope));
    return text.replace(TEMPLATE, (_, body: string) => {
        const value = evaluate(body.trim(), scope);
        return value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    });
}

function pathValue(value: JsonValue | undefined, steps: readonly string[]): JsonValue | undefined {
    let current = value;
    for (const step of steps) {
        if (!isObject(current) && !Array.isArray(current)) return undefined;
        current = (current as Record<string, JsonValue>)[step];
    }
    return current;
}

/** The value of a `$name` reference, or undefined when the name is not in the scope */
function named(name: string, steps: readonly string[], scope: Scope): JsonValue | undefined {
    if (name === 'trigger') return pathValue(scope.trigger, steps);
    if (name === 'previous') return pathValue(scope.previous, steps);
    if (name === 'result') return pathValue(scope.result as JsonValue | undefined, steps);
    if (name === 'key') return scope.key;
    if (name === 'record') return pathValue(scope.record, steps);
    if (Object.hasOwn(scope.captures, name)) return scope.captures[name];
    if (scope.inputs !== undefined && Object.hasOwn(scope.inputs, name)) return pathValue(scope.inputs[name], steps);
    throw new LogicError(`$${name} is not a name of this transition`);
}

/**
 * A target or source path of a command: captures filled in, `{{ … }}` evaluated, then a node reference resolved by
 * the host. Throws `LogicError` when the result is not a state path
 */
export function resolvePath(text: string, scope: Scope, host: LogicHost): string {
    const filled = fillCaptures(text, scope.captures);
    const expanded = filled.includes('{{') ? String(template(filled, scope)) : filled;
    if (expanded.startsWith('#')) {
        const path = host.resolve?.(expanded);
        if (path === undefined) throw new LogicError(`${expanded} does not resolve`);
        return path;
    }
    if (!isStatePath(expanded)) throw new LogicError(`${expanded} is not a state path`);
    return expanded;
}

/** The values of a form's fields keyed by child key, as the form's `submitted` event carries them */
function formValues(reference: string, scope: Scope, host: LogicHost): JsonValue {
    const path = resolvePath(reference, scope, host);
    const fields = host.fields?.(path);
    if (fields === undefined) throw new LogicError(`${reference} is not a form`);
    const values: JsonObject = {};
    for (const [key, valuePath] of Object.entries(fields)) values[key] = cloneJson(scope.read(valuePath) ?? null);
    return values;
}

/**
 * The value of a command:
 * - a string `$.path` or `#node.path` is read when the command runs (a hex colour such as `#3366ff` stays a literal); `$trigger`, `$previous`, `$result`, `$key`,
 *   captures (`$task`) and a table's inputs are names, with steps below them (`$trigger.name`);
 * - a string with `{{ … }}` is evaluated;
 * - `{ "form": ref }`, `{ "record": path }` and `{ "pick": { … } }` are sources;
 * - other arrays and objects are resolved member by member; anything else is a literal
 */
export function resolveValue(value: JsonValue, scope: Scope, host: LogicHost): JsonValue {
    if (typeof value === 'string') {
        if (value.includes('{{')) return template(value, scope);
        if (value.startsWith('$.') || (value.startsWith('#') && !HEX_COLOR.test(value))) return cloneJson(scope.read(resolvePath(value, scope, host)) ?? null);
        const reference = NAME_REFERENCE.exec(value);
        if (reference) {
            const steps = (reference[2] as string) === '' ? [] : (reference[2] as string).slice(1).split('.');
            return cloneJson(named(reference[1] as string, steps, scope) ?? null);
        }
        return value;
    }
    if (Array.isArray(value)) return value.map((item) => resolveValue(item, scope, host));
    if (!isObject(value)) return value;

    const keys = Object.keys(value);
    if (keys.length === 1) {
        const [source] = keys as [string];
        const argument = value[source] as JsonValue;
        if (source === 'form' && typeof argument === 'string') return formValues(argument, scope, host);
        if (source === 'record' && typeof argument === 'string') {
            return cloneJson(scope.read(resolvePath(argument, scope, host)) ?? null);
        }
        if (source === 'pick' && isObject(argument)) return resolveValue(argument, scope, host);
    }
    const result: JsonObject = {};
    for (const [key, item] of Object.entries(value)) result[key] = resolveValue(item, scope, host);
    return result;
}

/** An `if` condition: true when the expression's value is truthy */
export function condition(text: string, scope: Scope): boolean {
    const source = WHOLE_TEMPLATE.exec(text.trim());
    return Boolean(evaluate(source ? (source[1] as string).trim() : text, scope));
}

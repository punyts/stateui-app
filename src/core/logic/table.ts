import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import type { LogicComputeFunction, LogicTable, LogicTableInput, LogicTableRow } from './types.js';
import { LOGIC_FUNCTIONS, calledNames, compileExpression, expressionReferences, resolveValue, templateExpressions } from './values.js';
import type { Scope } from './values.js';

/**
 * The most values a table is built into up front: cells × outputs. Above it the table is lazy: a cell is worked out on
 * first access and kept
 */
export const MAX_TABLE_VALUES = 1_048_576;

/** The most cells a lazy table can address */
export const MAX_LAZY_CELLS = 2 ** 31 - 1;

/** The value of `values` that stands for every value the list does not name */
export const OTHER_VALUE = '*';

/** Functions a value worked out up front cannot call: their value is not fixed by the inputs */
export const IMPURE_FUNCTIONS: readonly string[] = ['now', 'nowMs', 'today', 'lookup'];

/** What the breaks of an input are: numbers, ISO dates (or date-times), or times of day (`09:30`) */
export type BreakKind = 'number' | 'date' | 'time';

/** A key input of a table: its finite values, which make it one dimension of the cells */
export interface TableColumn {
    readonly name: string;
    /** The listed values (without `*`) */
    readonly values?: readonly JsonValue[];
    /** The breaks between buckets as numbers (a date as its instant in ms, a time as minutes), and as written */
    readonly breaks?: readonly number[];
    readonly breakTexts?: readonly (number | string)[];
    readonly breakKind?: BreakKind;
    /** The point each bucket is worked out at, as a number and as the generator reads it */
    readonly points?: readonly number[];
    readonly pointValues?: readonly JsonValue[];
    /** True when number outputs interpolate linearly between the points of this input */
    readonly interpolate: boolean;
    /** True when `*` stands for the values the list does not name; its index is the last */
    readonly other: boolean;
    /** The number of indexes: listed values (+1 with `*`), or breaks + 1 */
    readonly count: number;
    /** The position of each listed value: primitives by value, objects and lists by their JSON */
    readonly positions?: ReadonlyMap<string | number | boolean, number>;
    readonly objectPositions?: ReadonlyMap<string, number>;
}

/** A row read for building: which indexes of each column it matches, and its outputs as written */
export interface CompiledRow {
    readonly matches: readonly (readonly boolean[])[];
    readonly outputs: Readonly<JsonObject>;
}

/** A value of a cell: worked out (`value`), or a template evaluated at lookup because it reads more than the cell fixes */
export type CellEntry = { readonly value: JsonValue } | { readonly template: JsonValue };

/** How a table picks among the rows that match a cell */
export type TableMatch = 'first' | 'unique' | { readonly collect: 'sum' | 'min' | 'max' | 'count' };

/** The values of one output, one per cell: numbers when every cell holds a number, else indexes into the pool (-1: none) */
interface OutputStore {
    readonly numbers?: Float64Array;
    readonly refs?: Int32Array;
}

/** A cell of a lazy table, worked out on first access */
interface LazyCell {
    readonly row: number;
    readonly covered: boolean;
    readonly entries: readonly (CellEntry | undefined)[];
}

/** A table ready to look up: its columns and the values of every cell, built up front or on first access (lazy) */
export interface BuiltTable {
    readonly columns: readonly TableColumn[];
    readonly outputs: readonly string[];
    /** The rows as read; empty for a generated table */
    readonly rows: readonly CompiledRow[];
    readonly match: TableMatch;
    /** The number of cells: the product of the columns' counts */
    readonly size: number;
    /** True for a generated table: every cell is the generator's value, none is a gap */
    readonly generated: boolean;
    /** The values the stores point at */
    readonly pool: readonly CellEntry[];
    /** One store per output; absent for a lazy table */
    readonly stores?: readonly OutputStore[];
    /** The first matching row of each cell, -1 for a gap, -2 for a cell covered without a row; absent for a generated or lazy table */
    readonly winners?: Int32Array;
    /** How a lazy table works a cell out; it keeps the cells it worked out */
    readonly work?: (cell: number) => LazyCell;
    /** Set on a fused table: the key input whose value the inner table gives, and that table */
    readonly fused?: { readonly input: string; readonly table: string };
}

/** A problem of a table, with the path below the table it is at (`rows.2.total`) */
export interface TableProblem {
    readonly at: string;
    readonly code: 'shape' | 'gap' | 'unreachable' | 'size' | 'overlap';
    readonly message: string;
}

/** The index of a value in a column: a number, `missing` for no value (undefined or null), `outside` for a value it does not list */
export type ColumnIndex = number | 'missing' | 'outside';

/** Where input values land: the cell and the index in each column */
export interface TableAddress {
    readonly cell: number;
    readonly indexes: readonly number[];
}

/** What a lookup gives: the address, each output's entry (undefined: the cell gives none), and the winning row (-1: none or generated) */
export interface TableHit {
    readonly address: TableAddress;
    readonly entries: readonly (CellEntry | undefined)[];
    readonly row: number;
    /** False for a gap: no row matches the cell */
    readonly covered: boolean;
}

/** What building reads beyond the definition: `{ keys }` lists, declared data, compute functions */
export interface TableBuildOptions {
    /** The keys of a `{ keys }` input's data map */
    readonly keyValues?: (name: string) => readonly JsonValue[] | undefined;
    /** Reads state for a generated table: only the paths under its `data` are read */
    readonly read?: (path: string) => JsonValue | undefined;
    /** The compute function a generated table's `run` names */
    readonly compute?: (path: string) => LogicComputeFunction | undefined;
    /** The cap on cells × outputs built up front; `MAX_TABLE_VALUES` by default */
    readonly maxValues?: number;
}

const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/;
const COMPARISON = /^(>=|<)\s*(\S+)$/;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const NAME_REFERENCE = /^\$([A-Za-z_][A-Za-z0-9_]*)((?:\.[^.\s]+)*)$/;
const SINGLE_CAPTURE = /(?<!\{)\{[A-Za-z_][A-Za-z0-9_]*\}(?!\})/;
const NO_HOST = { get: (): undefined => undefined, commit: (): void => undefined };

function key(value: JsonValue): string {
    return JSON.stringify(value);
}

/** The input written as a path only (`"$.data.x"`), or the input object */
export function inputObject(input: LogicTableInput | string): LogicTableInput {
    return typeof input === 'string' ? { path: input } : input;
}

/** True when an input is a key input: it gives `values` or `breaks` */
export function isKeyInput(input: LogicTableInput | string): boolean {
    const object = inputObject(input);
    return object.values !== undefined || object.breaks !== undefined;
}

/** The kind of a break as written: a number, a time of day (`09:30`) or an ISO date; undefined for anything else */
export function breakKindOf(value: JsonValue | undefined): BreakKind | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? 'number' : undefined;
    if (typeof value !== 'string') return undefined;
    if (TIME.test(value)) return 'time';
    return /^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(Date.parse(value)) ? 'date' : undefined;
}

/** A value of a breaks column as a number of its kind: a date's instant in ms, a time's minutes; undefined when it is not of the kind */
export function breakNumber(kind: BreakKind, value: JsonValue | undefined): number | undefined {
    if (kind === 'number') return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    if (typeof value !== 'string') return undefined;
    if (kind === 'time') {
        const time = TIME.exec(value);
        return time ? Number(time[1]) * 60 + Number(time[2]) + (time[3] === undefined ? 0 : Number(time[3]) / 60) : undefined;
    }
    return breakKindOf(value) === 'date' ? Date.parse(value) : undefined;
}

/** The columns of a table: its key inputs in input order, with `values` given as a list (rows from data resolve `keys` first) */
export function tableColumns(inputs: Readonly<Record<string, LogicTableInput | string>>, keyValues: (name: string) => readonly JsonValue[] | undefined = () => undefined): TableColumn[] {
    const columns: TableColumn[] = [];
    for (const [name, raw] of Object.entries(inputs)) {
        const input = inputObject(raw);
        if (input.breaks !== undefined) {
            const kind = breakKindOf(input.breaks[0]) ?? 'number';
            const breaks = input.breaks.map((item) => breakNumber(kind, item) ?? Number.NaN);
            const pointValues: JsonValue[] = input.at ?? [input.breaks[0] as JsonValue, ...input.breaks];
            const points = pointValues.map((item) => breakNumber(kind, item) ?? Number.NaN);
            columns.push({ name, breaks, breakTexts: input.breaks, breakKind: kind, points, pointValues, interpolate: input.interpolate === 'linear', other: false, count: breaks.length + 1 });
        } else if (input.values !== undefined) {
            const list = Array.isArray(input.values) ? input.values : (keyValues(name) ?? []);
            const listed = list.filter((value) => value !== OTHER_VALUE);
            const other = list.includes(OTHER_VALUE);
            const positions = new Map<string | number | boolean, number>();
            const objectPositions = new Map<string, number>();
            listed.forEach((value, index) => {
                if (value !== null && typeof value === 'object') objectPositions.set(key(value), index);
                else if (value !== null) positions.set(value, index);
            });
            columns.push({ name, values: listed, other, count: listed.length + (other ? 1 : 0), positions, objectPositions, interpolate: false });
        }
    }
    return columns;
}

/** The index of a value in a column */
export function columnIndex(column: TableColumn, value: JsonValue | undefined): ColumnIndex {
    if (value === undefined || value === null) return 'missing';
    if (column.breaks) {
        const number = breakNumber(column.breakKind ?? 'number', value);
        if (number === undefined) return 'outside';
        const breaks = column.breaks;
        let low = 0;
        let high = breaks.length;
        // the number of breaks at or below the value
        while (low < high) {
            const middle = (low + high) >> 1;
            if ((breaks[middle] as number) <= number) low = middle + 1;
            else high = middle;
        }
        return low;
    }
    const found = typeof value === 'object' ? column.objectPositions?.get(key(value)) : column.positions?.get(value);
    if (found !== undefined) return found;
    return column.other ? column.count - 1 : 'outside';
}

/** How a column index reads in a message: `"BE"`, `any other value`, `below 50`, `50 up to 100`, `100 and above` */
export function describeIndex(column: TableColumn, index: number): string {
    if (column.breaks) {
        const breaks = column.breakTexts ?? column.breaks;
        if (breaks.length === 0) return 'any value';
        if (index === 0) return `below ${String(breaks[0])}`;
        if (index === breaks.length) return `${String(breaks[index - 1])} and above`;
        return `${String(breaks[index - 1])} up to ${String(breaks[index])}`;
    }
    if (column.other && index === column.count - 1) return 'any other value';
    return key(column.values?.[index] as JsonValue);
}

/** The value a cell fixes for a column, or undefined when the cell spans many values (`*`, a bucket of a row table) */
function fixedValue(column: TableColumn, index: number, generated: boolean): JsonValue | undefined {
    if (column.breaks) return generated ? column.pointValues?.[index] : undefined;
    if (column.other && index === column.count - 1) return undefined;
    return column.values?.[index];
}

/**
 * Which indexes of a column a row's condition matches, or a reason it cannot be read. A list column takes one of its
 * values, a list of them (any of) or `*`; a breaks column takes `*` or comparisons with its breaks, `>=50`, `<100`
 * or both (`>=50 <100`), since a bucket lies wholly on one side of each break
 */
function conditionIndexes(column: TableColumn, condition: JsonValue): boolean[] | string {
    const all = (): boolean[] => new Array<boolean>(column.count).fill(true);
    if (condition === OTHER_VALUE) return all();
    if (column.breaks) {
        if (typeof condition !== 'string') return `"${column.name}" takes "*" or comparisons with its breaks, such as ">=50" or ">=50 <100"`;
        const matches = all();
        const texts = (column.breakTexts ?? column.breaks).map((item) => String(item));
        for (const part of condition.trim().split(/\s+/)) {
            const comparison = COMPARISON.exec(part);
            const at = comparison ? texts.indexOf(comparison[2] as string) : -1;
            if (!comparison || at < 0) return `"${part}" is not a comparison with a break of "${column.name}" (${texts.join(', ')}); use ">=" or "<" with one of them`;
            // bucket i covers [breaks[i-1], breaks[i]): ">= breaks[at]" is buckets above `at`, "< breaks[at]" is buckets up to `at`
            for (let index = 0; index < column.count; index += 1) {
                if (comparison[1] === '>=' ? index <= at : index > at) matches[index] = false;
            }
        }
        return matches;
    }
    const wanted = Array.isArray(condition) ? condition : [condition];
    if (wanted.length === 0) return `"${column.name}" needs at least one value`;
    const matches = new Array<boolean>(column.count).fill(false);
    for (const value of wanted) {
        const found = (column.values ?? []).findIndex((item) => key(item) === key(value));
        if (found < 0) return `${key(value)} is not one of the values of "${column.name}"`;
        matches[found] = true;
    }
    return matches;
}

/** The strides of the columns: the cell number is the sum of index × stride, the last column fastest */
function stridesOf(columns: readonly TableColumn[]): number[] {
    const strides = new Array<number>(columns.length);
    let stride = 1;
    for (let at = columns.length - 1; at >= 0; at -= 1) {
        strides[at] = stride;
        stride *= (columns[at] as TableColumn).count;
    }
    return strides;
}

function indexesOf(columns: readonly TableColumn[], cell: number): number[] {
    const indexes = new Array<number>(columns.length);
    for (let at = columns.length - 1; at >= 0; at -= 1) {
        const count = (columns[at] as TableColumn).count;
        indexes[at] = cell % count;
        cell = Math.floor(cell / count);
    }
    return indexes;
}

/** Calls `visit` with every cell whose index in each column is one of `lists[column]` */
function forEachCell(lists: readonly (readonly number[])[], strides: readonly number[], visit: (cell: number) => void): void {
    if (lists.some((list) => list.length === 0)) return;
    const at = new Array<number>(lists.length).fill(0);
    for (;;) {
        let cell = 0;
        for (let column = 0; column < lists.length; column += 1) cell += ((lists[column] as number[])[at[column] as number] as number) * (strides[column] as number);
        visit(cell);
        let column = lists.length - 1;
        while (column >= 0) {
            at[column] = (at[column] as number) + 1;
            if ((at[column] as number) < (lists[column] as number[]).length) break;
            at[column] = 0;
            column -= 1;
        }
        if (column < 0) return;
    }
}

/** How an output value is worked out: as written (`constant`), up front from the key inputs it reads (`fold`), or at lookup (`template`) */
export type ValuePlan = { kind: 'constant' } | { kind: 'fold'; reads: Set<string> } | { kind: 'template'; reason: string };

/**
 * How a value of a row or a generator is worked out. It folds when its templates and `$name` references read only key
 * inputs (`keys`), pure functions and the state paths under `data` (a generator's); anything else is left for lookup,
 * with the reason
 */
export function valuePlan(value: JsonValue, keys: ReadonlySet<string>, data: readonly string[] = []): ValuePlan {
    const reads = new Set<string>();
    let reason: string | undefined;
    let readsData = false;
    const underData = (path: string): boolean => data.some((root) => path === root || path.startsWith(`${root}.`));
    const statePath = (path: string): void => {
        if (path.startsWith('$.functions')) reason = `it calls ${path}`;
        else if (!underData(path)) reason = `it reads ${path}`;
        else readsData = true;
    };
    const visit = (item: JsonValue): void => {
        if (reason !== undefined) return;
        if (typeof item === 'string') {
            if (item.includes('{{')) {
                for (const expression of templateExpressions(item)) {
                    if (SINGLE_CAPTURE.test(expression)) reason = 'it reads a capture';
                    else if (expressionReferences(expression).length > 0) reason = 'it reads a node reference';
                    else {
                        const impure = calledNames(expression).find((name) => IMPURE_FUNCTIONS.includes(name));
                        if (impure !== undefined) reason = `it calls ${impure}`;
                    }
                    if (reason !== undefined) return;
                    let variables: readonly string[];
                    try {
                        variables = compileExpression(expression).variables;
                    } catch {
                        reason = 'it does not compile';
                        return;
                    }
                    for (const variable of variables) {
                        if (variable.startsWith('$.')) statePath(variable);
                        else if (variable.startsWith('$')) {
                            const name = variable.slice(1).split('.')[0] as string;
                            if (keys.has(name)) reads.add(name);
                            else reason = `it reads $${name}`;
                        } else if (!Object.hasOwn(LOGIC_FUNCTIONS, variable)) reason = `it reads ${variable}`;
                        if (reason !== undefined) return;
                    }
                }
                return;
            }
            if (item.startsWith('$.')) {
                statePath(item);
                return;
            }
            if (item.startsWith('#') && !HEX_COLOR.test(item)) {
                reason = 'it reads a node reference';
                return;
            }
            const reference = NAME_REFERENCE.exec(item);
            if (reference) {
                if (keys.has(reference[1] as string)) reads.add(reference[1] as string);
                else reason = `it reads $${reference[1] as string}`;
            }
            return;
        }
        if (Array.isArray(item)) {
            item.forEach(visit);
            return;
        }
        if (!isObject(item)) return;
        const names = Object.keys(item);
        if (names.length === 1 && (names[0] === 'form' || names[0] === 'record')) {
            reason = `it reads a ${names[0]}`;
            return;
        }
        Object.values(item).forEach(visit);
    };
    visit(value);
    if (reason !== undefined) return { kind: 'template', reason };
    return reads.size === 0 && !readsData ? { kind: 'constant' } : { kind: 'fold', reads };
}

/** Evaluates a value once with the inputs a cell fixes; reads only state paths under `data` */
function workOut(value: JsonValue, inputs: Readonly<Record<string, JsonValue>>, read: (path: string) => JsonValue | undefined): JsonValue {
    const scope: Scope = { read, captures: {}, inputs };
    return resolveValue(value, scope, NO_HOST);
}

/** Interns cell entries: numbers, texts and other values once each, templates once per row and output */
class Pool {
    readonly entries: CellEntry[] = [];
    private readonly numbers = new Map<number, number>();
    private readonly texts = new Map<string, number>();
    private readonly others = new Map<string, number>();

    value(value: JsonValue): number {
        if (typeof value === 'number') return this.intern(this.numbers, value, value);
        if (typeof value === 'string') return this.intern(this.texts, value, value);
        return this.intern(this.others, key(value), value);
    }

    template(template: JsonValue): number {
        return this.entries.push({ template }) - 1;
    }

    /** An entry of another pool in this one */
    adopt(entry: CellEntry): number {
        return 'value' in entry ? this.value(entry.value) : this.template(entry.template);
    }

    private intern<K>(map: Map<K, number>, id: K, value: JsonValue): number {
        let at = map.get(id);
        if (at === undefined) {
            at = this.entries.push({ value }) - 1;
            map.set(id, at);
        }
        return at;
    }
}

/** Turns stores of pool indexes into number stores where every cell holds a number */
function finishStores(refs: readonly Int32Array[], pool: readonly CellEntry[]): OutputStore[] {
    return refs.map((store) => {
        const numbers = new Float64Array(store.length);
        for (let cell = 0; cell < store.length; cell += 1) {
            const ref = store[cell] as number;
            const entry = ref < 0 ? undefined : pool[ref];
            if (entry === undefined || !('value' in entry) || typeof entry.value !== 'number') return { refs: store };
            numbers[cell] = entry.value;
        }
        return { numbers };
    });
}

/** The most gaps or overlaps a problem names */
const MAX_NAMED = 3;

function nameCells(columns: readonly TableColumn[], cells: readonly number[], total: number): string {
    const named = [...cells].sort((a, b) => a - b).slice(0, MAX_NAMED).map((cell) => {
        const indexes = indexesOf(columns, cell);
        return columns.map((column, at) => `${column.name} ${describeIndex(column, indexes[at] as number)}`).join(', ');
    });
    const more = total > named.length ? ` (and ${total - named.length} more)` : '';
    return `${named.join('; ')}${more}`;
}

/** Reads the rows: conditions on key inputs, values of outputs; problems for anything else */
function readRows(table: Pick<LogicTable, 'inputs' | 'outputs'>, rows: readonly LogicTableRow[], columns: readonly TableColumn[], problems: TableProblem[]): CompiledRow[] {
    const byName = new Map(columns.map((column) => [column.name, column]));
    const outputs = Object.keys(table.outputs);
    const compiled: CompiledRow[] = [];
    rows.forEach((row, index) => {
        if (!isObject(row as JsonValue)) {
            problems.push({ at: `rows.${index}`, code: 'shape', message: 'a row must be an object of input conditions and output values' });
            return;
        }
        const matches = columns.map((column) => new Array<boolean>(column.count).fill(true));
        const values: JsonObject = {};
        for (const [name, value] of Object.entries(row)) {
            const column = byName.get(name);
            if (column) {
                const read = conditionIndexes(column, value);
                if (typeof read === 'string') problems.push({ at: `rows.${index}.${name}`, code: 'shape', message: read });
                else matches[columns.indexOf(column)] = read;
            } else if (outputs.includes(name)) {
                values[name] = value;
            } else if (Object.hasOwn(table.inputs, name)) {
                problems.push({ at: `rows.${index}.${name}`, code: 'shape', message: `"${name}" has no values or breaks, so a row cannot match on it; it can be read in the outputs as $${name}` });
            } else {
                problems.push({ at: `rows.${index}.${name}`, code: 'shape', message: `"${name}" is neither a key input nor an output of the table` });
            }
        }
        compiled.push({ matches, outputs: values });
    });
    return compiled;
}

/** What a table is built from: its definition without where it runs or its examples */
export type TableDefinition = Pick<LogicTable, 'inputs' | 'outputs' | 'match' | 'generate' | 'data'>;

const shared = new Map<string, { table?: BuiltTable; problems: TableProblem[] }>();
/** The most built tables kept for sharing */
const MAX_SHARED = 64;

/** A 53-bit hash of a text (cyrb53), with its length, as the key of a shared build */
function hashOf(text: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        h1 = Math.imul(h1 ^ code, 2654435761);
        h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}:${text.length}`;
}

/**
 * Builds a table, or gives the build of the same definition, rows and data made before (a process-wide cache keyed by
 * their hash, so every instance of an app version on the server shares one build). A table generated by a compute
 * function is not shared: the function is not part of the key
 */
export function buildTable(table: TableDefinition, rows: readonly LogicTableRow[] | undefined, options: TableBuildOptions = {}): { table?: BuiltTable; problems: TableProblem[] } {
    const columns = tableColumns(table.inputs, options.keyValues);
    if (isObject(table.generate as JsonValue) && typeof (table.generate as { run?: unknown }).run === 'string') return buildFresh(table, rows, columns, options);
    const read = options.read ?? (() => undefined);
    const text = key([table.inputs, table.outputs, table.match ?? null, table.generate ?? null, rows ?? null, columns.map((column) => column.values ?? null), (table.data ?? []).map((path) => read(path) ?? null), options.maxValues ?? null] as JsonValue);
    const id = hashOf(text);
    const found = shared.get(id);
    if (found) {
        shared.delete(id);
        shared.set(id, found);
        return found;
    }
    const result = buildFresh(table, rows, columns, options);
    if (!result.problems.some((problem) => problem.code === 'shape')) {
        if (shared.size >= MAX_SHARED) shared.delete(shared.keys().next().value as string);
        shared.set(id, result);
    }
    return result;
}

/** Forgets the shared builds */
export function clearBuiltTables(): void {
    shared.clear();
}

function buildFresh(table: TableDefinition, rows: readonly LogicTableRow[] | undefined, columns: readonly TableColumn[], options: TableBuildOptions): { table?: BuiltTable; problems: TableProblem[] } {
    const problems: TableProblem[] = [];
    const outputs = Object.keys(table.outputs);
    const match: TableMatch = table.match ?? 'first';
    const generated = table.generate !== undefined;
    const compiledRows = generated ? [] : readRows(table, rows ?? [], columns, problems);
    if (generated) {
        for (const column of columns) {
            if (column.other) problems.push({ at: `inputs.${column.name}.values`, code: 'shape', message: `a generated table works every cell out, so "${column.name}" cannot list "*" (its value would be unknown)` });
        }
    }
    if (problems.length > 0) return { problems };

    const size = columns.reduce((product, column) => product * column.count, 1);
    if (size > MAX_LAZY_CELLS) {
        problems.push({ at: 'inputs', code: 'shape', message: `the key inputs make ${size} cells, more than ${MAX_LAZY_CELLS}` });
        return { problems };
    }
    const keys = new Set(columns.map((column) => column.name));
    const data = table.data ?? [];
    const read = (path: string): JsonValue | undefined => (data.some((root) => path === root || path.startsWith(`${root}.`)) ? options.read?.(path) : undefined);
    const maxValues = options.maxValues ?? MAX_TABLE_VALUES;
    const width = Math.max(outputs.length, 1);
    const lazy = size * width > maxValues;
    const collect = typeof match === 'object' ? match.collect : undefined;

    // how each row output is worked out, and its folded values by the key input values they read
    const plans = compiledRows.map((row) => outputs.map((name) => (Object.hasOwn(row.outputs, name) ? valuePlan(row.outputs[name] as JsonValue, keys) : undefined)));
    const folded = compiledRows.map(() => outputs.map(() => new Map<string, JsonValue>()));
    const templateRefs = compiledRows.map(() => outputs.map((): number | undefined => undefined));
    const columnAt = new Map(columns.map((column, at) => [column.name, at]));
    const pool = new Pool();
    if (collect !== undefined) {
        plans.forEach((plan, index) =>
            plan.forEach((item, output) => {
                if (item?.kind === 'template') problems.push({ at: `rows.${index}.${outputs[output] as string}`, code: 'shape', message: `a collecting table adds its rows up front, so its output values read only key inputs (${item.reason})` });
            })
        );
        if (problems.length > 0) return { problems };
    }

    /** The value of a row's output in a cell: worked out when it folds there, else its template */
    const rowEntry = (row: number, output: number, indexes: readonly number[]): CellEntry | undefined => {
        const plan = (plans[row] as (ValuePlan | undefined)[])[output];
        if (plan === undefined) return undefined;
        const raw = (compiledRows[row] as CompiledRow).outputs[outputs[output] as string] as JsonValue;
        if (plan.kind === 'constant') return { value: raw };
        if (plan.kind === 'fold') {
            const inputs: Record<string, JsonValue> = {};
            let fixed = true;
            for (const name of plan.reads) {
                const at = columnAt.get(name) as number;
                const value = fixedValue(columns[at] as TableColumn, indexes[at] as number, false);
                if (value === undefined) {
                    fixed = false;
                    break;
                }
                inputs[name] = value;
            }
            if (fixed) {
                const cache = (folded[row] as Map<string, JsonValue>[])[output] as Map<string, JsonValue>;
                const id = key(inputs as JsonValue);
                let value = cache.get(id);
                if (value === undefined) {
                    value = workOut(raw, inputs, read);
                    cache.set(id, value);
                }
                return { value };
            }
        }
        return { template: raw };
    };
    const rowRef = (row: number, output: number, indexes: readonly number[]): number => {
        const entry = rowEntry(row, output, indexes);
        if (entry === undefined) return -1;
        if ('value' in entry) return pool.value(entry.value);
        const at = templateRefs[row] as (number | undefined)[];
        at[output] ??= pool.template(entry.template);
        return at[output] as number;
    };

    /** The generator's values at a cell, by output */
    const generator = table.generate;
    const runGenerator = (indexes: readonly number[]): (JsonValue | undefined)[] => {
        const inputs: Record<string, JsonValue> = {};
        columns.forEach((column, at) => {
            inputs[column.name] = fixedValue(column, indexes[at] as number, true) as JsonValue;
        });
        if (isObject(generator as JsonValue) && typeof (generator as { run?: unknown }).run === 'string') {
            const path = (generator as { run: string }).run;
            const run = options.compute?.(path);
            if (!run) throw new Error(`no compute function is loaded at ${path}`);
            const result = run(inputs) as JsonValue;
            if (!isObject(result)) throw new Error(`the compute function at ${path} returned ${result === null ? 'null' : typeof result}, not an object of outputs`);
            return outputs.map((name) => (result as JsonObject)[name]);
        }
        const values = generator as Readonly<Record<string, JsonValue>>;
        return outputs.map((name) => (Object.hasOwn(values, name) ? workOut(values[name] as JsonValue, inputs, read) : undefined));
    };

    // a bitset per column index: which rows match there; the set bits of their AND are the rows matching a cell
    const words = Math.ceil(compiledRows.length / 32);
    const bits = columns.map((column, at) =>
        Array.from({ length: column.count }, (_, index) => {
            const set = new Uint32Array(words);
            compiledRows.forEach((row, number) => {
                if ((row.matches[at] as boolean[])[index]) set[number >>> 5] = (set[number >>> 5] as number) | (1 << (number & 31));
            });
            return set;
        })
    );
    const matchingRows = (indexes: readonly number[], all: boolean): number[] => {
        const found: number[] = [];
        for (let word = 0; word < words; word += 1) {
            let set = 0xffffffff;
            for (let at = 0; at < columns.length && set !== 0; at += 1) set &= ((bits[at] as Uint32Array[])[indexes[at] as number] as Uint32Array)[word] as number;
            while (set !== 0) {
                const row = word * 32 + (31 - Math.clz32(set & -set));
                if (row >= compiledRows.length) break;
                found.push(row);
                if (!all) return found;
                set &= set - 1;
            }
        }
        return found;
    };
    /** A collecting table's value of an output over the rows matching a cell */
    const collected = (rowsHere: readonly number[], output: number, indexes: readonly number[]): CellEntry | undefined => {
        if (collect === 'count') return { value: rowsHere.filter((row) => (plans[row] as (ValuePlan | undefined)[])[output] !== undefined).length };
        let total: number | undefined = collect === 'sum' ? 0 : undefined;
        for (const row of rowsHere) {
            const entry = rowEntry(row, output, indexes);
            if (entry === undefined || !('value' in entry) || typeof entry.value !== 'number') continue;
            if (collect === 'sum') total = (total as number) + entry.value;
            else if (total === undefined || (collect === 'min' ? entry.value < total : entry.value > total)) total = entry.value;
        }
        return total === undefined ? undefined : { value: total };
    };
    const coversEmpty = collect === 'sum' || collect === 'count';

    if (lazy) {
        problems.push({ at: 'inputs', code: 'size', message: String(size * width) });
        const cache = new Map<number, LazyCell>();
        const keep = Math.max(1, Math.floor(maxValues / width));
        const work = (cell: number): LazyCell => {
            const found = cache.get(cell);
            if (found) return found;
            const indexes = indexesOf(columns, cell);
            let made: LazyCell;
            if (generated) {
                made = { row: -1, covered: true, entries: runGenerator(indexes).map((value) => (value === undefined ? undefined : { value })) };
            } else {
                const here = matchingRows(indexes, collect !== undefined);
                const first = here[0] ?? -1;
                const covered = first >= 0 || coversEmpty;
                const entries = outputs.map((_, output) => (!covered ? undefined : collect !== undefined ? collected(here, output, indexes) : rowEntry(first, output, indexes)));
                made = { row: first, covered, entries };
            }
            if (cache.size >= keep) cache.clear();
            cache.set(cell, made);
            return made;
        };
        return { table: { columns, outputs, rows: compiledRows, match, size, generated, pool: [], work }, problems };
    }

    const refs = outputs.map(() => new Int32Array(size).fill(-1));
    let winners: Int32Array | undefined;
    if (generated) {
        try {
            for (let cell = 0; cell < size; cell += 1) {
                runGenerator(indexesOf(columns, cell)).forEach((value, output) => {
                    if (value !== undefined) (refs[output] as Int32Array)[cell] = pool.value(value);
                });
            }
        } catch (error) {
            problems.push({ at: 'generate', code: 'shape', message: (error as Error).message });
            return { problems };
        }
    } else {
        // paint the rows over the cells they cover, last to first, so the first matching row is left in each
        const painted = new Int32Array(size).fill(-1);
        const covers = new Array<boolean>(compiledRows.length).fill(false);
        const strides = stridesOf(columns);
        const overlaps: number[] = [];
        let overlapCount = 0;
        for (let row = compiledRows.length - 1; row >= 0; row -= 1) {
            const lists = (compiledRows[row] as CompiledRow).matches.map((matches) => matches.flatMap((matched, index) => (matched ? [index] : [])));
            forEachCell(lists, strides, (cell) => {
                covers[row] = true;
                if (match === 'unique' && painted[cell] !== -1) {
                    overlapCount += 1;
                    if (overlaps.length < MAX_NAMED) overlaps.push(cell);
                }
                painted[cell] = row;
            });
        }
        winners = painted;
        if (overlapCount > 0) problems.push({ at: 'rows', code: 'overlap', message: nameCells(columns, overlaps, overlapCount) });
        const gaps: number[] = [];
        let gapCount = 0;
        const wins = new Array<boolean>(compiledRows.length).fill(false);
        for (let cell = 0; cell < size; cell += 1) {
            const row = painted[cell] as number;
            if (row < 0) {
                if (coversEmpty) {
                    painted[cell] = -2;
                    outputs.forEach((_, output) => ((refs[output] as Int32Array)[cell] = pool.value(0)));
                } else {
                    gapCount += 1;
                    if (gaps.length < MAX_NAMED) gaps.push(cell);
                }
                continue;
            }
            wins[row] = true;
            const indexes = indexesOf(columns, cell);
            if (collect !== undefined) {
                const here = matchingRows(indexes, true);
                outputs.forEach((_, output) => {
                    const entry = collected(here, output, indexes);
                    (refs[output] as Int32Array)[cell] = entry === undefined ? -1 : pool.value((entry as { value: JsonValue }).value);
                });
            } else {
                outputs.forEach((_, output) => ((refs[output] as Int32Array)[cell] = rowRef(row, output, indexes)));
            }
        }
        if (gapCount > 0) problems.push({ at: 'rows', code: 'gap', message: nameCells(columns, gaps, gapCount) });
        (collect === undefined ? wins : covers).forEach((reached, index) => {
            if (!reached) problems.push({ at: `rows.${index}`, code: 'unreachable', message: '' });
        });
    }
    const stores = finishStores(refs, pool.entries);
    return { table: { columns, outputs, rows: compiledRows, match, size, generated, pool: pool.entries, stores, ...(winners === undefined ? {} : { winners }) }, problems };
}

/** The cell of one index per column */
export function cellOf(columns: readonly TableColumn[], indexes: readonly number[]): number {
    let cell = 0;
    for (let at = 0; at < columns.length; at += 1) cell = cell * (columns[at] as TableColumn).count + (indexes[at] as number);
    return cell;
}

/** Where input values land, or the first key input that has no value (`missing`) or a value it does not list (`outside`) */
export function addressOf(table: BuiltTable, values: Readonly<Record<string, JsonValue | undefined>>): TableAddress | { missing: string } | { outside: string } {
    const indexes: number[] = new Array<number>(table.columns.length);
    let cell = 0;
    for (let at = 0; at < table.columns.length; at += 1) {
        const column = table.columns[at] as TableColumn;
        const index = columnIndex(column, values[column.name]);
        if (index === 'missing') return { missing: column.name };
        if (index === 'outside') return { outside: column.name };
        indexes[at] = index;
        cell = cell * column.count + index;
    }
    return { cell, indexes };
}

/** The entry of an output at a covered cell; undefined when the cell gives it no value */
export function cellEntry(table: BuiltTable, cell: number, output: number): CellEntry | undefined {
    if (table.work) return table.work(cell).entries[output];
    const store = (table.stores as OutputStore[])[output] as OutputStore;
    if (store.numbers) return { value: store.numbers[cell] as number };
    const ref = (store.refs as Int32Array)[cell] as number;
    return ref < 0 ? undefined : table.pool[ref];
}

/** The first matching row of a cell, -1 for a gap, a generated table, or a collecting cell no row matches */
export function cellRow(table: BuiltTable, cell: number): number {
    if (table.work) return table.work(cell).row;
    const row = table.winners ? (table.winners[cell] as number) : -1;
    return row >= 0 ? row : -1;
}

/** False for a gap: no row matches the cell (a collecting sum or count still holds 0 there) */
export function cellCovered(table: BuiltTable, cell: number): boolean {
    if (table.work) return table.work(cell).covered;
    if (table.winners) return table.winners[cell] !== -1;
    return table.generated;
}

/** The address of a lookup by input: `{ "zone": "\"z1\"", "weight": "15 up to 20" }` */
export function describeAddress(table: BuiltTable, indexes: readonly number[]): Record<string, string> {
    return Object.fromEntries(table.columns.map((column, at) => [column.name, describeIndex(column, indexes[at] as number)]));
}

/** Where a value lies between the points of an interpolated column: the lower point's index and the fraction to the next */
function knot(column: TableColumn, value: JsonValue | undefined): { at: number; t: number } | undefined {
    const points = column.points ?? [];
    const number = breakNumber(column.breakKind ?? 'number', value);
    if (number === undefined || points.length === 0) return undefined;
    const last = points.length - 1;
    if (number <= (points[0] as number)) return { at: 0, t: 0 };
    if (number >= (points[last] as number)) return { at: last, t: 0 };
    let low = 0;
    let high = last;
    // the last point at or below the value
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if ((points[middle] as number) <= number) low = middle;
        else high = middle - 1;
    }
    const span = (points[low + 1] as number) - (points[low] as number);
    return { at: low, t: span > 0 ? (number - (points[low] as number)) / span : 0 };
}

/**
 * Looks input values up: their cell's entry per output, interpolated between the points of `interpolate` inputs for
 * number outputs whose every corner cell holds a number. A missing or outside value is returned as such
 */
export function lookupTable(table: BuiltTable, values: Readonly<Record<string, JsonValue | undefined>>): TableHit | { missing: string } | { outside: string } {
    const address = addressOf(table, values);
    if (!('cell' in address)) return address;
    const covered = cellCovered(table, address.cell);
    const entries = new Array<CellEntry | undefined>(table.outputs.length);
    if (covered) {
        for (let output = 0; output < table.outputs.length; output += 1) entries[output] = cellEntry(table, address.cell, output);
        if (table.columns.some((column) => column.interpolate)) interpolate(table, values, entries);
    }
    return { address, entries, row: cellRow(table, address.cell), covered };
}

function interpolate(table: BuiltTable, values: Readonly<Record<string, JsonValue | undefined>>, entries: (CellEntry | undefined)[]): void {
    const base: number[] = [];
    const moving: { at: number; t: number }[] = [];
    for (let at = 0; at < table.columns.length; at += 1) {
        const column = table.columns[at] as TableColumn;
        if (!column.interpolate) {
            base.push(columnIndex(column, values[column.name]) as number);
            continue;
        }
        const found = knot(column, values[column.name]);
        if (found === undefined) return;
        base.push(found.at);
        if (found.t > 0) moving.push({ at, t: found.t });
    }
    for (let output = 0; output < table.outputs.length; output += 1) {
        let sum = 0;
        let numbers = true;
        for (let corner = 0; corner < 1 << moving.length && numbers; corner += 1) {
            const indexes = base.slice();
            let weight = 1;
            moving.forEach(({ at, t }, bit) => {
                if (corner & (1 << bit)) {
                    indexes[at] = (indexes[at] as number) + 1;
                    weight *= t;
                } else weight *= 1 - t;
            });
            const cell = cellOf(table.columns, indexes);
            const entry = cellCovered(table, cell) ? cellEntry(table, cell, output) : undefined;
            if (entry === undefined || !('value' in entry) || typeof entry.value !== 'number') numbers = false;
            else sum += weight * entry.value;
        }
        if (numbers) entries[output] = { value: sum };
    }
}

/**
 * Fuses a table whose key input `input` is `inner`'s output `output` into one table addressed by the inner table's key
 * inputs and the outer table's others, so one lookup gives the outer outputs. A cell where the inner table gives no
 * value the outer one lists is a gap. Undefined when it cannot fuse: a lazy table, an inner output left for lookup,
 * interpolation on either side, a name both tables use, or more values than the cap
 */
export function fuseTables(outer: BuiltTable, input: string, inner: BuiltTable, output: string, innerName: string, maxValues = MAX_TABLE_VALUES): BuiltTable | undefined {
    if (outer.work || inner.work || !outer.stores || !inner.stores) return undefined;
    const fusedAt = outer.columns.findIndex((column) => column.name === input);
    const innerOutput = inner.outputs.indexOf(output);
    if (fusedAt < 0 || innerOutput < 0) return undefined;
    const fusedColumn = outer.columns[fusedAt] as TableColumn;
    if (fusedColumn.interpolate || inner.columns.some((column) => column.interpolate)) return undefined;
    const rest = outer.columns.filter((_, at) => at !== fusedAt);
    if (inner.columns.some((column) => rest.some((other) => other.name === column.name))) return undefined;
    const restSize = outer.size / fusedColumn.count;
    const size = inner.size * restSize;
    if (size * Math.max(outer.outputs.length, 1) > maxValues) return undefined;
    // the outer column index of each inner cell, -1 where the inner cell gives no listed value
    const through = new Int32Array(inner.size);
    for (let cell = 0; cell < inner.size; cell += 1) {
        const entry = cellCovered(inner, cell) ? cellEntry(inner, cell, innerOutput) : undefined;
        if (entry !== undefined && 'template' in entry) return undefined;
        const index = entry === undefined ? 'missing' : columnIndex(fusedColumn, entry.value);
        through[cell] = typeof index === 'number' ? index : -1;
    }
    const pool = new Pool();
    const outerStores = outer.stores;
    const adopted = outerStores.map((store) => (store.refs ? store.refs.map((ref) => (ref < 0 ? -1 : pool.adopt(outer.pool[ref] as CellEntry))) : undefined));
    const refs = outer.outputs.map(() => new Int32Array(size).fill(-1));
    const winners = new Int32Array(size).fill(-1);
    for (let cell = 0; cell < size; cell += 1) {
        const index = through[Math.floor(cell / restSize)] as number;
        if (index < 0) continue;
        const restIndexes = indexesOf(rest, cell % restSize);
        const outerCell = cellOf(outer.columns, [...restIndexes.slice(0, fusedAt), index, ...restIndexes.slice(fusedAt)]);
        if (!cellCovered(outer, outerCell)) continue;
        const row = cellRow(outer, outerCell);
        winners[cell] = row >= 0 ? row : -2;
        outerStores.forEach((store, at) => {
            (refs[at] as Int32Array)[cell] = store.numbers ? pool.value(store.numbers[outerCell] as number) : ((adopted[at] as Int32Array)[outerCell] as number);
        });
    }
    const stores = finishStores(refs, pool.entries);
    return { columns: [...inner.columns, ...rest], outputs: outer.outputs, rows: outer.rows, match: outer.match, size, generated: outer.generated, pool: pool.entries, stores, winners, fused: { input, table: innerName } };
}

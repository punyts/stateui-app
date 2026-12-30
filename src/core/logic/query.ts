import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { condition, evaluate, LogicError } from './values.js';
import type { Scope } from './values.js';

/**
 * A query over a map of records, as the logic `query` command takes it once its values are resolved: `filter` is an
 * expression that sees `$record` and `$key`; `sort` is a field name (`-name` for descending) or `{ by, direction }`;
 * `window` is `{ first, count }`; `group` and `aggregate` turn the filtered records into one row per group (see
 * `groupRecords`), which the sort and the window then take
 */
export interface RecordQuery {
    readonly filter?: string;
    readonly group?: JsonValue;
    readonly aggregate?: JsonValue;
    readonly sort?: JsonValue;
    readonly window?: JsonValue;
}

/** The records of one window, as `[key, record]` in query order, with the index of the first and the count before windowing */
export interface RecordQueryResult {
    readonly rows: readonly (readonly [string, JsonValue])[];
    readonly first: number;
    readonly total: number;
}

const NO_STATE: Scope = { read: () => undefined, captures: {} };

function readSort(sort: JsonValue | undefined): { by: string; descending: boolean } | undefined {
    if (typeof sort === 'string' && sort !== '') {
        return sort.startsWith('-') ? { by: sort.slice(1), descending: true } : { by: sort, descending: false };
    }
    if (isObject(sort) && typeof sort['by'] === 'string' && sort['by'] !== '') {
        return { by: sort['by'], descending: sort['direction'] === 'desc' };
    }
    return undefined;
}

/** Numbers by value, missing and null last, anything else as text with numbers in it compared as numbers */
function compare(a: JsonValue | undefined, b: JsonValue | undefined): number {
    if (a === b) return 0;
    if (a === undefined || a === null) return 1;
    if (b === undefined || b === null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function readWindow(window: JsonValue | undefined, total: number): { first: number; count: number } {
    const first = isObject(window) && typeof window['first'] === 'number' ? Math.max(0, Math.floor(window['first'])) : 0;
    const count = isObject(window) && typeof window['count'] === 'number' ? Math.max(0, Math.floor(window['count'])) : total;
    return { first, count };
}


/** The aggregates `aggregate` may ask for */
export const QUERY_AGGREGATES = ['sum', 'count', 'min', 'max', 'average'] as const;

export type QueryAggregate = (typeof QUERY_AGGREGATES)[number];

const FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TEMPLATE = /^\{\{([\s\S]*)\}\}$/;

/** How a group or an aggregate reads a record: `{ field }` or `{ expression }` (without its braces); undefined when it is neither */
export function queryReader(text: JsonValue | undefined): { field: string } | { expression: string } | undefined {
    if (typeof text !== 'string') return undefined;
    if (FIELD.test(text)) return { field: text };
    const source = TEMPLATE.exec(text.trim());
    return source ? { expression: (source[1] as string).trim() } : undefined;
}

/** What a group or an aggregate reads of a record: a field, or an expression over `$record` and `$key` */
type Reader = (key: string, record: JsonValue) => JsonValue | undefined;

/** A field name, or an expression in `{{ }}`; anything else is not a reader */
function readerOf(text: JsonValue | undefined, scope: Scope, at: string): Reader {
    const reader = queryReader(text);
    if (reader !== undefined && 'field' in reader) {
        const field = reader.field;
        return (_key, record) => (isObject(record) ? record[field] : undefined);
    }
    if (reader !== undefined) return (key, record) => toJson(evaluate(reader.expression, { ...scope, key, record }));
    throw new LogicError(`${at} must be a field name or an expression in {{ }}`);
}

function toJson(value: unknown): JsonValue | undefined {
    if (value === undefined || value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    return JSON.parse(JSON.stringify(value)) as JsonValue;
}

/** `group` as `[name, reader]`: a field name, a list of them, or a map of names to fields or expressions */
function readGroup(group: JsonValue | undefined, scope: Scope): [string, Reader][] {
    if (group === undefined) return [];
    if (typeof group === 'string') return [[group, readerOf(group, scope, 'group')]];
    if (Array.isArray(group)) {
        return group.map((field, index) => {
            if (typeof field !== 'string' || !FIELD.test(field)) throw new LogicError(`group[${index}] must be a field name; name an expression in a map`);
            return [field, readerOf(field, scope, `group[${index}]`)];
        });
    }
    if (isObject(group)) return Object.entries(group).map(([name, text]) => [name, readerOf(text, scope, `group.${name}`)]);
    throw new LogicError('group must be a field name, a list of field names, or a map of names to fields or expressions');
}

interface AggregateSpec {
    readonly name: string;
    readonly kind: QueryAggregate;
    /** Absent for `count: true`, which counts records */
    readonly read?: Reader;
}

/** `aggregate` as specs: a map of names to `{ sum | count | min | max | average: field or expression }`, `count` also `true` */
function readAggregates(aggregate: JsonValue | undefined, scope: Scope): AggregateSpec[] {
    if (aggregate === undefined) return [];
    if (!isObject(aggregate)) throw new LogicError('aggregate must be a map of names to { sum | count | min | max | average }');
    return Object.entries(aggregate).map(([name, spec]) => {
        const keys = isObject(spec) ? Object.keys(spec) : [];
        const kind = keys[0] as QueryAggregate | undefined;
        if (!isObject(spec) || keys.length !== 1 || kind === undefined || !(QUERY_AGGREGATES as readonly string[]).includes(kind)) {
            throw new LogicError(`aggregate.${name} must be one of { ${QUERY_AGGREGATES.join(' | ')}: field or expression }`);
        }
        const of = spec[kind];
        if (kind === 'count' && of === true) return { name, kind };
        return { name, kind, read: readerOf(of, scope, `aggregate.${name}.${kind}`) };
    });
}

function aggregateOf(spec: AggregateSpec, rows: readonly (readonly [string, JsonValue])[]): JsonValue {
    const read = spec.read;
    if (read === undefined) return rows.length;
    const values = rows.map(([key, record]) => read(key, record)).filter((value): value is JsonValue => value !== undefined && value !== null);
    if (spec.kind === 'count') return values.length;
    if (spec.kind === 'min' || spec.kind === 'max') {
        if (values.length === 0) return null;
        return values.reduce((best, value) => (spec.kind === 'min' ? compare(value, best) < 0 : compare(value, best) > 0) ? value : best);
    }
    const numbers = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    const sum = numbers.reduce((total, value) => total + value, 0);
    if (spec.kind === 'sum') return sum;
    return numbers.length === 0 ? null : sum / numbers.length;
}

function keyText(value: JsonValue | undefined): string {
    if (value === undefined || value === null) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/**
 * One row per distinct combination of the group's values, in the order each first appears, holding those values under
 * their names and each aggregate under its name. Groups are told apart by their values exactly (`1` and `"1"`, null and
 * `""` are different groups); the row's key is the values joined by ` · `, with ` (2)`, ` (3)`… added when another
 * group's key reads the same. Without a group
 * every record is one group, keyed `all`, so an aggregate alone gives the totals. Sum and average read numbers only;
 * min and max compare as the sort does; missing and null values are skipped; an average or min of nothing is null
 */
export function groupRecords(
    rows: readonly (readonly [string, JsonValue])[],
    group: JsonValue | undefined,
    aggregate: JsonValue | undefined,
    scope: Scope = NO_STATE
): [string, JsonValue][] {
    const fields = readGroup(group, scope);
    const aggregates = readAggregates(aggregate, scope);
    const groups = new Map<string, { key: string; values: JsonObject; rows: (readonly [string, JsonValue])[] }>();
    const keys = new Set<string>();
    for (const row of rows) {
        const values: JsonObject = {};
        for (const [name, read] of fields) values[name] = read(row[0], row[1]) ?? null;
        const identity = fields.length === 0 ? 'all' : JSON.stringify(values);
        let found = groups.get(identity);
        if (found === undefined) {
            const text = fields.length === 0 ? 'all' : fields.map(([name]) => keyText(values[name])).join(' · ');
            let key = text;
            for (let copy = 2; keys.has(key); copy += 1) key = `${text} (${copy})`;
            keys.add(key);
            found = { key, values, rows: [] };
            groups.set(identity, found);
        }
        found.rows.push(row);
    }
    if (fields.length === 0 && groups.size === 0) groups.set('all', { key: 'all', values: {}, rows: [] });
    return [...groups.values()].map((found) => {
        const key = found.key;
        const record: JsonObject = { ...found.values };
        for (const spec of aggregates) record[spec.name] = aggregateOf(spec, found.rows);
        return [key, record];
    });
}

/**
 * Filters, sorts and windows a map of records: the evaluator of the logic `query` command, for a caller outside the
 * logic engine too (the server's dataset queries). With `group` or `aggregate` the filtered records become their
 * groups' rows before the sort. `scope` is what the filter can read besides `$record` and `$key`;
 * without it the filter sees only those. A filter that does not evaluate throws a `LogicError`. The sort is stable, so
 * records that compare equal keep their map order
 */
export function queryRecords(records: Readonly<JsonObject>, query: RecordQuery, scope: Scope = NO_STATE): RecordQueryResult {
    let rows = Object.entries(records) as [string, JsonValue][];
    const filter = query.filter;
    if (filter !== undefined) rows = rows.filter(([key, record]) => condition(filter, { ...scope, key, record }));
    if (query.group !== undefined || query.aggregate !== undefined) rows = groupRecords(rows, query.group, query.aggregate, scope);
    const sort = readSort(query.sort);
    if (sort) {
        rows.sort(([, a], [, b]) => {
            const order = compare(isObject(a) ? a[sort.by] : undefined, isObject(b) ? b[sort.by] : undefined);
            return sort.descending ? -order : order;
        });
    }
    const window = readWindow(query.window, rows.length);
    return { rows: rows.slice(window.first, window.first + window.count), first: window.first, total: rows.length };
}

import Expression from '@punyts/expression';
import { LOGIC_FUNCTIONS } from '../../logic/values.js';
import { CallRefused } from './types.js';

/** The most fields a map has */
export const MAX_MAP_FIELDS = 60;
/** The longest expression of a map */
const MAX_EXPRESSION = 500;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** A field map's text checked: each field a name, each expression one that parses; the map as kept */
export function checkMap(map: Readonly<Record<string, string>>): Record<string, string> {
    const entries = Object.entries(map).filter(([field]) => field.trim() !== '');
    if (entries.length > MAX_MAP_FIELDS) throw new CallRefused('SUI-HTTP-MAP', { reason: `a map has at most ${MAX_MAP_FIELDS} fields` });
    const checked: Record<string, string> = {};
    for (const [rawField, rawExpression] of entries) {
        const field = rawField.trim();
        const expression = String(rawExpression).trim();
        if (!FIELD.test(field) || /^\d+$/.test(field)) throw new CallRefused('SUI-HTTP-MAP', { reason: 'a field name is a letter or _, then letters, digits and _' });
        if (expression === '' || expression.length > MAX_EXPRESSION) throw new CallRefused('SUI-HTTP-MAP', { reason: `the field ${field} needs an expression of at most ${MAX_EXPRESSION} characters` });
        checkExpression(expression, field);
        checked[field] = expression;
    }
    return checked;
}

/** An expression that parses, or a refusal naming the field it is for */
export function checkExpression(expression: string, field: string): void {
    try {
        Expression(expression);
    } catch {
        throw new CallRefused('SUI-HTTP-MAP', { reason: `the expression of ${field} does not parse` });
    }
}

/** What a map's expressions run over: the logic functions and a copy of the item's fields (`$.name`) */
function scopeOf(item: unknown): Record<string, unknown> {
    const fields = item !== null && typeof item === 'object' && !Array.isArray(item) ? structuredClone(item as Record<string, unknown>) : { value: item };
    return { ...LOGIC_FUNCTIONS, ...fields };
}

/** A JSON value: undefined becomes null, anything that is not JSON is dropped */
function jsonOf(value: unknown): unknown {
    if (value === undefined) return null;
    try {
        return JSON.parse(JSON.stringify(value)) as unknown;
    } catch {
        return null;
    }
}

/** One map expression run over an item; an expression that fails gives null */
export function mapValue(expression: string, item: unknown): unknown {
    try {
        return jsonOf(Expression(expression).execute(scopeOf(item), { quiet: true }));
    } catch {
        return null;
    }
}

/**
 * An item of an answer or a hook's body as a record: each field of the map is its expression run over the item
 * (`$.name`, `coalesce($.email, '')`, `$.amount / 100`); with no map the item is the record. Expressions run through
 * `@punyts/expression`, never eval
 */
export function mapRecord(map: Readonly<Record<string, string>> | undefined, item: unknown): unknown {
    if (map === undefined || Object.keys(map).length === 0) return item;
    return Object.fromEntries(Object.entries(map).map(([field, expression]) => [field, mapValue(expression, item)]));
}

/** The value at a dotted path of a value (`data.items`); the value itself for an empty path */
export function valueAt(value: unknown, path: string | undefined): unknown {
    if (path === undefined || path === '') return value;
    let at: unknown = value;
    for (const step of path.split('.')) at = at !== null && typeof at === 'object' ? (at as Record<string, unknown>)[step] : undefined;
    return at;
}

/** `field = expression` lines (the page's text) as a map; blank lines are skipped */
export function mapFromLines(text: string): Record<string, string> {
    const map: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed === '') continue;
        const at = trimmed.indexOf('=');
        if (at < 0) throw new CallRefused('SUI-HTTP-MAP', { reason: 'each line is field = expression' });
        map[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim();
    }
    return map;
}

/** A map as the page's `field = expression` lines */
export const linesOfMap = (map: Readonly<Record<string, string>> | undefined): string =>
    Object.entries(map ?? {})
        .map(([field, expression]) => `${field} = ${expression}`)
        .join('\n');

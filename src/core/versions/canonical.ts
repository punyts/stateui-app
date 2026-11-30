import type { JsonValue } from '../types.js';

/** A lone surrogate: a high one not followed by a low one, or a low one not after a high one */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function canonicalString(text: string): string {
    if (LONE_SURROGATE.test(text)) throw new TypeError('canonical JSON has no lone surrogates');
    return JSON.stringify(text);
}

/**
 * The canonical JSON text of a value: RFC 8785 (JCS) for numbers, strings and whitespace (no whitespace, numbers as
 * ECMAScript prints them, `-0` as `0`, strings escaped as `JSON.stringify` escapes them), except that object keys keep
 * their order, since StateUI's key order is meaning. Throws a `TypeError` for what JSON cannot hold: a non-finite
 * number, a string or key with a lone surrogate (it has no UTF-8 form, so no hash), `undefined` in an array, a function or a symbol. An object key whose value is `undefined` is left out
 */
export function canonicalJson(value: JsonValue): string {
    if (value === null) return 'null';
    switch (typeof value) {
        case 'boolean':
            return value ? 'true' : 'false';
        case 'number':
            if (!Number.isFinite(value)) throw new TypeError('canonical JSON has no non-finite numbers');
            return Object.is(value, -0) ? '0' : String(value);
        case 'string':
            return canonicalString(value);
        case 'object':
            if (Array.isArray(value)) {
                return `[${value
                    .map((item) => {
                        if (item === undefined) throw new TypeError('canonical JSON has no undefined array items');
                        return canonicalJson(item);
                    })
                    .join(',')}]`;
            }
            return `{${Object.entries(value)
                .filter(([, item]) => item !== undefined)
                .map(([key, item]) => `${canonicalString(key)}:${canonicalJson(item)}`)
                .join(',')}}`;
        default:
            throw new TypeError(`canonical JSON has no ${typeof value}`);
    }
}

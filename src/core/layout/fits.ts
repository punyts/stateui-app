import { validateTokenValue } from '../theme/value.js';
import type { JsonValue } from '../types.js';
import type { FieldSpec } from './types.js';

/** A literal dimension: `validateTokenValue` accepts it and it holds neither `calc()` nor a reference */
function isLiteralDimension(value: JsonValue): boolean {
    if (typeof value !== 'string' || value !== value.trim() || /[{}]|calc\(/i.test(value)) return false;
    return validateTokenValue('dimension', value);
}

/** A size: a dimension or a math function of dimensions (viewport lengths allowed inside it), with no reference */
function isSize(value: JsonValue): boolean {
    return typeof value === 'string' && value === value.trim() && !/[{}]/.test(value) && validateTokenValue('dimension', value);
}

/** True when the value is allowed by the spec */
export function fitsField(spec: FieldSpec, value: JsonValue): boolean {
    switch (spec.type) {
        case 'enum':
            return typeof value === 'string' && spec.values.includes(value);
        case 'boolean':
            return typeof value === 'boolean';
        case 'integer':
            return typeof value === 'number' && Number.isInteger(value) && value >= spec.min && value <= spec.max;
        case 'number':
            return typeof value === 'number' && Number.isFinite(value) && value >= spec.min && value <= spec.max;
        case 'dimension':
            return isLiteralDimension(value);
        case 'size':
            return isSize(value);
    }
}

/** What a field takes, in words, for the message of a value it refuses: the closed list of an enum or the bounds of a number */
export function describeField(spec: FieldSpec): string {
    switch (spec.type) {
        case 'enum':
            return `one of ${spec.values.join(', ')}`;
        case 'boolean':
            return 'true or false';
        case 'integer':
            return `a whole number from ${spec.min} to ${spec.max}`;
        case 'number':
            return `a number from ${spec.min} to ${spec.max}`;
        case 'dimension':
            return 'a dimension such as 240px or 12rem';
        case 'size':
            return 'a size such as 240px, 50% or calc(100vh - 200px)';
    }
}

import { isObject, isPrototypeKey } from '../resolve/merge.js';
import { fitsType } from '../shape/fit.js';
import type { PropertyType, ValidatorOptions } from '../shape/types.js';
import { VALIDATORS, isValidatorName, passesValidators } from '../shape/validators.js';
import type { JsonValue } from '../types.js';
import { FIELD_TYPES } from './types.js';
import type { FieldType } from './types.js';

const DECLARATION_KEYS = ['type', 'default', 'required', 'validators'];

/** A key name: read as `$.data.{name}`, `$params.{name}` or a record field, so a JavaScript identifier without `$` */
const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * True when `value` is a key name: a binding, a param, a model field, a lens path segment or a reference code. The
 * names an object's prototype answers to (`__proto__`, `constructor`, `prototype`) are never key names
 */
export function isKeyName(value: unknown): value is string {
    return typeof value === 'string' && KEY_NAME.test(value) && !isPrototypeKey(value);
}

/** True when `value` is one of `FIELD_TYPES` */
export function isFieldType(value: unknown): value is FieldType {
    return (FIELD_TYPES as readonly unknown[]).includes(value);
}

/** What each validator takes, said in its refusal; a validator not listed takes `true` */
const VALIDATOR_OPTIONS: Readonly<Record<string, string>> = {
    oneOf: 'the list of the allowed values, such as ["open", "closed"]',
    eachOf: 'the list of the values an entry may be, such as ["red", "blue"]',
    pattern: 'a regular expression as one string, such as "^[0-9]{4}-[0-9]{2}$"',
    regex: 'the most characters a pattern in the value may have, a whole number',
    range: '{ min?, max? }, numbers with min no more than max',
    length: '{ min?, max? }, whole numbers of characters or entries',
    vector: '2 or 3, the number of coordinates',
    fields: 'an object of fields by name, each { type, required?, validators? }',
    media: '{ types? }, a list of the media types it accepts, such as ["image/png"]'
};

/** One problem of a declaration: where it is and why */
export interface DeclarationProblem {
    path: string;
    reason: string;
}

/** The problems of the validators of a declaration; none when every validator is known, well formed and fits the type */
function validatorProblems(validators: JsonValue, type: FieldType | undefined, path: string): DeclarationProblem[] {
    if (!isObject(validators)) return [{ path, reason: 'validators must be an object' }];
    const problems: DeclarationProblem[] = [];
    for (const [name, options] of Object.entries(validators)) {
        const at = `${path}.${name}`;
        if (!isValidatorName(name)) {
            problems.push({ path: at, reason: `unknown validator "${name}"` });
            continue;
        }
        const rule = VALIDATORS[name as keyof ValidatorOptions];
        if (rule.parse(options as never) === undefined) problems.push({ path: at, reason: `the options of validator "${name}" are not valid: it takes ${VALIDATOR_OPTIONS[name] ?? 'true'}` });
        else if (type !== undefined && type !== 'any' && !rule.applies(type as PropertyType)) {
            problems.push({ path: at, reason: `validator "${name}" does not apply to type ${type}` });
        }
    }
    return problems;
}

/**
 * The problems of one typed declaration (`{ type, default?, required?, validators? }`), as a model field, a module param
 * and a screen param are declared: an unknown key or type, a `required` that is not a boolean, an unknown or malformed
 * validator, one that does not apply to the type, and a default that does not fit the type or its own validators.
 * With `field`, a model field may also say `embed: true` (a string field only): a server with embeddings makes its
 * records searchable by meaning, and other servers ignore it
 */
export function declarationProblems(value: JsonValue, path: string, options: { readonly field?: boolean } = {}): DeclarationProblem[] {
    if (!isObject(value)) return [{ path, reason: 'must be a typed declaration { "type", "default"?, "required"?, "validators"? }' }];
    const problems: DeclarationProblem[] = [];
    for (const key of Object.keys(value)) {
        if (!DECLARATION_KEYS.includes(key) && !(key === 'embed' && options.field === true)) problems.push({ path: `${path}.${key}`, reason: `unknown key "${key}"` });
    }
    const type = isFieldType(value['type']) ? value['type'] : undefined;
    if (type === undefined) problems.push({ path: `${path}.type`, reason: `type must be one of ${FIELD_TYPES.join(', ')}` });
    if (value['required'] !== undefined && typeof value['required'] !== 'boolean') problems.push({ path: `${path}.required`, reason: 'must be true or false' });
    if (value['embed'] !== undefined && options.field === true) {
        if (typeof value['embed'] !== 'boolean') problems.push({ path: `${path}.embed`, reason: 'must be true or false' });
        else if (value['embed'] && type !== undefined && type !== 'string') problems.push({ path: `${path}.embed`, reason: 'only a string field can be embedded' });
    }
    const validators = value['validators'];
    const before = problems.length;
    if (validators !== undefined) problems.push(...validatorProblems(validators, type, `${path}.validators`));
    const fallback = value['default'];
    if (fallback === undefined || type === undefined || problems.length > before) return problems;
    if (!fitsType(type, fallback)) problems.push({ path: `${path}.default`, reason: `the default is not of type ${type}` });
    else if (validators !== undefined && !passesValidators(fallback, validators as ValidatorOptions)) {
        problems.push({ path: `${path}.default`, reason: 'the default fails its own validators' });
    }
    return problems;
}

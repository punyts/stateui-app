import Expression from '@punyts/expression';
import { declarationProblems, isFieldType, isKeyName } from '../blueprint/declaration.js';
import type { DeclarationProblem } from '../blueprint/declaration.js';
import { FIELD_TYPES, MODEL_FIELD_TYPES } from '../blueprint/types.js';
import { isPartName } from '../blueprint/names.js';
import type { FieldType, ModelField, ModelFieldType, ModelPart, ReferencePart } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject, ownValue, setOwn } from '../resolve/merge.js';
import { fitsType } from '../shape/fit.js';
import { passesValidators } from '../shape/validators.js';
import type { JsonObject, JsonValue } from '../types.js';
import { localPartName, parsePartReference } from '../versions/address.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';

/** The key of a model's fields that stay on the device: a list of field names (docs/design/person-settings.md) */
export const MODEL_LOCAL_KEY = '@local';
const MODEL_KEYS = ['summary', 'purposes', 'fits', 'roleOf', 'relates', 'classifies', 'extends', 'composes', 'fields', 'subtypes', MODEL_LOCAL_KEY, VERSION_KEY];
/** The keys a model field may have beyond the typed declaration's */
const MODEL_FIELD_KEYS = ['label', 'description', 'model', 'reference', 'units', 'sensitive', 'stamp', 'from', 'expression'];

/** What the authority stamps into a field when a record is added: the party of the person who adds it, or the time */
export const FIELD_STAMPS = ['actor', 'now'] as const;

/** The field types each stamp fits: a party is a reference or its id as a string, a time a dateTime or its text */
const STAMP_TYPES: Readonly<Record<(typeof FIELD_STAMPS)[number], readonly ModelFieldType[]>> = { actor: ['reference', 'string'], now: ['dateTime', 'string'] };
/** Which of the extra keys each model type needs: the one it must have */
const TARGET_KEY: Partial<Record<ModelFieldType, 'model' | 'reference' | 'units'>> = { reference: 'model', code: 'reference', quantity: 'units' };

/** A template target: `{name}` in place of a model or a reference set, filled when the model is taken */
const TEMPLATE_TARGET = /^{([A-Za-z_][A-Za-z0-9_]*)}$/;

/** True for a template target such as `{player}` */
export function isTemplateTarget(value: unknown): value is string {
    return typeof value === 'string' && TEMPLATE_TARGET.test(value);
}

/** True for what a model may name another part by: a part reference or a template target */
export function isModelTarget(value: unknown): value is string {
    return isTemplateTarget(value) || parsePartReference(value) !== undefined;
}

/** The key a record of a model with subtypes names its subtype in */
export const SUBTYPE_KEY = 'subtype';

export interface ReadModelResult {
    /** Absent when there are errors */
    model?: ModelPart;
    errors: BuildError[];
}

function shapeError(path: string, name: string): BuildError {
    return buildError('SUI-MODEL-SHAPE', { path, name });
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** True for a calendar date `YYYY-MM-DD` that exists */
export function isDate(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const found = DATE.exec(value);
    if (found === null) return false;
    const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** True for an ISO 8601 date and time with a time zone (`2026-11-29T10:00:00Z`) */
export function isDateTime(value: unknown): value is string {
    return typeof value === 'string' && DATE_TIME.test(value) && isDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
}

/** True for a quantity value `{ value, unit, uncertainty? }`: a finite value, a unit code and a non-negative uncertainty */
export function isQuantity(value: unknown): value is { value: number; unit: string; uncertainty?: number } {
    if (!isObject(value as JsonValue)) return false;
    const record = value as JsonObject;
    if (Object.keys(record).some((key) => key !== 'value' && key !== 'unit' && key !== 'uncertainty')) return false;
    const uncertainty = record['uncertainty'];
    return (
        typeof record['value'] === 'number' &&
        Number.isFinite(record['value']) &&
        isKeyName(record['unit']) &&
        (uncertainty === undefined || (typeof uncertainty === 'number' && Number.isFinite(uncertainty) && uncertainty >= 0))
    );
}

/** True when the value fits a model field type, before validators and reference sets are looked at */
export function fitsModelType(type: ModelFieldType, value: JsonValue): boolean {
    switch (type) {
        case 'date':
            return isDate(value);
        case 'dateTime':
            return isDateTime(value);
        case 'reference':
            return typeof value === 'string' && value !== '';
        case 'code':
            return isKeyName(value);
        case 'quantity':
            return isQuantity(value);
        default:
            return fitsType(type, value);
    }
}

/** The problems of one model field: the typed declaration, the model's own types and the keys each needs */
function fieldProblems(value: JsonValue, path: string): DeclarationProblem[] {
    if (!isObject(value)) return [{ path, reason: 'must be a field { "type", ... }' }];
    const type = value['type'];
    if (!(MODEL_FIELD_TYPES as readonly unknown[]).includes(type)) return [{ path: `${path}.type`, reason: `type must be one of ${MODEL_FIELD_TYPES.join(', ')}` }];
    const problems: DeclarationProblem[] = [];
    for (const key of ['label', 'description'] as const) {
        if (value[key] !== undefined && (typeof value[key] !== 'string' || value[key] === '')) problems.push({ path: `${path}.${key}`, reason: 'must be a non-empty string' });
    }
    const needs = TARGET_KEY[type as ModelFieldType];
    for (const key of ['model', 'reference', 'units'] as const) {
        if (key === needs) {
            if (!isModelTarget(value[key])) problems.push({ path: `${path}.${key}`, reason: `a ${String(type)} field needs ${key}, a part name, an address with an optional @range or a {param}` });
        } else if (value[key] !== undefined) problems.push({ path: `${path}.${key}`, reason: `only a ${Object.entries(TARGET_KEY).find(([, k]) => k === key)?.[0] ?? ''} field has ${key}` });
    }
    if (value['sensitive'] !== undefined && typeof value['sensitive'] !== 'boolean') problems.push({ path: `${path}.sensitive`, reason: 'must be true or false' });
    if (value['sensitive'] === true && value['embed'] === true) problems.push({ path: `${path}.embed`, reason: 'a sensitive field is never embedded' });
    const stamp = value['stamp'];
    if (stamp !== undefined) {
        if (stamp !== 'actor' && stamp !== 'now') problems.push({ path: `${path}.stamp`, reason: `must be one of ${FIELD_STAMPS.join(', ')}` });
        else if (!STAMP_TYPES[stamp].includes(type as ModelFieldType)) problems.push({ path: `${path}.stamp`, reason: `a ${stamp} stamp needs a ${STAMP_TYPES[stamp].join(' or ')} field` });
        if (value['sensitive'] === true) problems.push({ path: `${path}.stamp`, reason: 'a stamped field is never sensitive' });
        if (value['default'] !== undefined) problems.push({ path: `${path}.default`, reason: 'a stamped field takes its value from the authority, not a default' });
    }
    const declaration: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
        if (!MODEL_FIELD_KEYS.includes(key)) declaration[key] = item;
    }
    if (isFieldType(type)) return [...problems, ...declarationProblems(declaration, path, { field: true })];
    // date, dateTime, reference, code and quantity: no validators and no embedding; a default fits the type
    for (const key of Object.keys(declaration)) {
        if (!['type', 'default', 'required'].includes(key)) problems.push({ path: `${path}.${key}`, reason: `a ${String(type)} field has no ${key}` });
    }
    if (declaration['required'] !== undefined && typeof declaration['required'] !== 'boolean') problems.push({ path: `${path}.required`, reason: 'must be true or false' });
    if (declaration['default'] !== undefined && !fitsModelType(type as ModelFieldType, declaration['default'])) {
        problems.push({ path: `${path}.default`, reason: `the default is not of type ${String(type)}` });
    }
    return problems;
}

/** The fields a model's form implies, before its own: a role, a relationship or a dated classification */
function formFields(model: Pick<ModelPart, 'roleOf' | 'relates' | 'classifies'>): Record<string, ModelField> {
    const dates: Record<string, ModelField> = { fromDate: { type: 'date', required: true }, thruDate: { type: 'date' } };
    if (model.roleOf !== undefined) return { player: { type: 'reference', model: model.roleOf, required: true }, ...dates };
    if (model.relates !== undefined) {
        return { from: { type: 'reference', model: model.relates.from, required: true }, to: { type: 'reference', model: model.relates.to, required: true }, ...dates };
    }
    if (model.classifies !== undefined) {
        return { subject: { type: 'reference', model: model.classifies.of, required: true }, code: { type: 'code', reference: model.classifies.by, required: true }, ...dates };
    }
    return {};
}

/**
 * Every field a record of the model has, in order: the fields its form implies (`player`, `from`, `to`, `subject`,
 * `code`, `fromDate`, `thruDate`), `subtype` when the model has subtypes, the model's own fields, then the fields of the
 * record's subtype when one is named
 */
export function modelFields(model: ModelPart, subtype?: string): Record<string, ModelField> {
    const subtypes = model.subtypes ?? {};
    const names = Object.keys(subtypes);
    const own = subtype !== undefined && Object.hasOwn(subtypes, subtype) ? (subtypes[subtype]?.fields ?? {}) : {};
    return {
        ...formFields(model),
        ...(names.length > 0 && { [SUBTYPE_KEY]: { type: 'string', validators: { oneOf: names } } as ModelField }),
        ...model.fields,
        ...own
    };
}

/** The problems of a reference to another part (`roleOf`, `relates.from`): a part name or an address, with an optional range */
function referenceProblem(value: JsonValue | undefined, path: string, what: string): BuildError | undefined {
    return isModelTarget(value) ? undefined : shapeError(path, `${what} must be a part name, an address with an optional @range or a {param}`);
}

function readFields(fields: JsonValue | undefined, at: string, reserved: ReadonlySet<string>, errors: BuildError[]): void {
    if (!isObject(fields)) {
        errors.push(shapeError(at, `a ${at === '$.fields' ? 'model' : 'subtype'} needs fields, an object of typed declarations by field name`));
        return;
    }
    for (const [name, declaration] of Object.entries(fields)) {
        const path = `${at}.${name}`;
        if (!isKeyName(name)) errors.push(shapeError(path, `field name "${name}" must be a key name`));
        else if (reserved.has(name)) errors.push(shapeError(path, `"${name}" is a field the model already has`));
        for (const problem of fieldProblems(declaration, path)) errors.push(shapeError(problem.path, problem.reason));
    }
}

/** The form keys of a model: what makes a record of its own about other records */
function readForm(json: JsonObject, errors: BuildError[]): void {
    const forms = (['roleOf', 'relates', 'classifies'] as const).filter((key) => json[key] !== undefined);
    if (forms.length > 1) errors.push(shapeError('$', `a model is at most one of roleOf, relates and classifies; it has ${forms.join(', ')}`));
    if (json['roleOf'] !== undefined) {
        const problem = referenceProblem(json['roleOf'], '$.roleOf', 'roleOf');
        if (problem !== undefined) errors.push(problem);
    }
    for (const [key, ends] of [
        ['relates', ['from', 'to']],
        ['classifies', ['of', 'by']]
    ] as const) {
        const value = json[key];
        if (value === undefined) continue;
        if (!isObject(value)) {
            errors.push(shapeError(`$.${key}`, `must be an object { ${ends.join(', ')} }`));
            continue;
        }
        for (const other of Object.keys(value)) {
            if (!(ends as readonly string[]).includes(other)) errors.push(shapeError(`$.${key}.${other}`, `unknown key "${other}"`));
        }
        for (const end of ends) {
            const problem = referenceProblem(value[end], `$.${key}.${end}`, `${key}.${end}`);
            if (problem !== undefined) errors.push(problem);
        }
    }
}

/** The problems of a part's `summary` and `purposes`, shared by models, reference sets and lenses */
export function describedProblems(json: JsonObject, shape: (path: string, reason: string) => BuildError): BuildError[] {
    const errors: BuildError[] = [];
    if (json['summary'] !== undefined && (typeof json['summary'] !== 'string' || json['summary'].trim() === '')) errors.push(shape('$.summary', 'must be a non-empty string'));
    const purposes = json['purposes'];
    if (purposes !== undefined && (!Array.isArray(purposes) || !purposes.every((purpose) => typeof purpose === 'string' && purpose.trim() !== ''))) {
        errors.push(shape('$.purposes', 'must be a list of non-empty strings'));
    }
    return errors;
}

/** `@local`: a non-empty list of distinct fields of the model, which stay on the device and never reach a server */
function readLocal(json: JsonObject, errors: BuildError[]): void {
    const local = json[MODEL_LOCAL_KEY];
    if (local === undefined) return;
    const fields = isObject(json['fields']) ? json['fields'] : {};
    if (!Array.isArray(local) || local.length === 0 || new Set(local).size !== local.length || !local.every((name) => typeof name === 'string' && Object.hasOwn(fields, name))) {
        errors.push(shapeError(`$.${MODEL_LOCAL_KEY}`, 'must be a non-empty list of distinct fields of the model'));
    }
}

/** The fields of a model that stay on the device (`@local`); empty when it marks none */
export function localFields(model: ModelPart): string[] {
    return [...(model[MODEL_LOCAL_KEY] ?? [])];
}

/** The dimensions of a model's `fits`, each a list of codes */
export const FIT_DIMENSIONS = ['form', 'field', 'jurisdiction'] as const;

/**
 * `fits`: where a part is meant to be used, as codes per dimension (`{ form: ['enterprise'], jurisdiction: ['any'] }`):
 * an object with at least one of `form`, `field` and `jurisdiction`, each a non-empty list of distinct key names. Shared
 * by models and bundles
 */
export function fitsProblems(json: JsonObject, shape: (path: string, reason: string) => BuildError): BuildError[] {
    const fits = json['fits'];
    if (fits === undefined) return [];
    if (!isObject(fits) || Object.keys(fits).length === 0) return [shape('$.fits', 'must be an object of form, field and jurisdiction codes')];
    const errors: BuildError[] = [];
    for (const [key, codes] of Object.entries(fits)) {
        if (!(FIT_DIMENSIONS as readonly string[]).includes(key)) errors.push(shape(`$.fits.${key}`, `unknown key "${key}" (the keys are ${FIT_DIMENSIONS.join(', ')})`));
        else if (!Array.isArray(codes) || codes.length === 0 || !codes.every((code) => isKeyName(code)) || new Set(codes).size !== codes.length) {
            errors.push(shape(`$.fits.${key}`, 'must be a non-empty list of distinct codes (key names)'));
        }
    }
    return errors;
}

/** `extends`: a part reference to the base; an extension takes its base's form */
function readExtends(json: JsonObject, errors: BuildError[]): void {
    if (json['extends'] === undefined) return;
    const problem = referenceProblem(json['extends'], '$.extends', 'extends');
    if (problem !== undefined) errors.push(problem);
    const forms = (['roleOf', 'relates', 'classifies'] as const).filter((key) => json[key] !== undefined);
    if (forms.length > 0) errors.push(shapeError('$.extends', `an extension takes its base's form; it may not have ${forms.join(', ')}`));
}

/** True for a source path `<source>.<key name>(.<key name>)*` whose source is one of `sources` */
function isSourcePath(value: unknown, sources: readonly string[]): value is string {
    if (typeof value !== 'string') return false;
    const [source, ...path] = value.split('.');
    return source !== undefined && sources.includes(source) && path.length > 0 && path.every((segment) => isKeyName(segment));
}

/** Refuses `from` and `expression` on the fields of a model that composes nothing */
function plainFieldProblems(json: JsonObject, errors: BuildError[]): void {
    const lists: [string, JsonValue | undefined][] = [['$.fields', json['fields']]];
    for (const [name, subtype] of Object.entries(isObject(json['subtypes']) ? json['subtypes'] : {})) {
        lists.push([`$.subtypes.${name}.fields`, isObject(subtype) ? subtype['fields'] : undefined]);
    }
    for (const [at, fields] of lists) {
        for (const [name, field] of Object.entries(isObject(fields) ? fields : {})) {
            if (!isObject(field)) continue;
            for (const key of ['from', 'expression']) {
                if (field[key] !== undefined) errors.push(shapeError(`${at}.${name}.${key}`, `only a composed model's field has ${key}`));
            }
        }
    }
}

/**
 * `composes`: sources by name, in order, each `{ model, dataset, join? }`; the first is the root and has no join, each
 * other joins an earlier source along a field (`order.customer`). Every field of a composed model has `from` (a source
 * path) or `expression` (it compiles), and no other model has either. A composed model has no form, extension or subtypes
 */
function readComposes(json: JsonObject, errors: BuildError[]): void {
    const composes = json['composes'];
    if (composes === undefined) {
        plainFieldProblems(json, errors);
        return;
    }
    const others = (['roleOf', 'relates', 'classifies', 'extends', 'subtypes'] as const).filter((key) => json[key] !== undefined);
    if (others.length > 0) errors.push(shapeError('$.composes', `a composed model has no ${others.join(', ')}`));
    if (!isObject(composes) || Object.keys(composes).length === 0) {
        errors.push(shapeError('$.composes', 'must be an object of at least one source by name'));
        return;
    }
    const seen: string[] = [];
    for (const [name, source] of Object.entries(composes)) {
        const at = `$.composes.${name}`;
        if (!isKeyName(name)) errors.push(shapeError(at, `source name "${name}" must be a key name`));
        if (!isObject(source)) {
            errors.push(shapeError(at, 'must be a source { model, dataset, join? }'));
            seen.push(name);
            continue;
        }
        for (const key of Object.keys(source)) if (!['model', 'dataset', 'join'].includes(key)) errors.push(shapeError(`${at}.${key}`, `unknown key "${key}"`));
        const problem = referenceProblem(source['model'], `${at}.model`, 'model');
        if (problem !== undefined) errors.push(problem);
        if (!isPartName(source['dataset'])) errors.push(shapeError(`${at}.dataset`, 'must be the name of a dataset'));
        if (seen.length === 0) {
            if (source['join'] !== undefined) errors.push(shapeError(`${at}.join`, 'the first source is the root and joins nothing'));
        } else if (!isSourcePath(source['join'], seen) || String(source['join']).split('.').length !== 2) {
            errors.push(shapeError(`${at}.join`, `must be <source>.<field> of an earlier source (${seen.join(', ')})`));
        }
        seen.push(name);
    }
    for (const [name, field] of Object.entries(isObject(json['fields']) ? json['fields'] : {})) {
        if (!isObject(field)) continue;
        const at = `$.fields.${name}`;
        if ((field['from'] === undefined) === (field['expression'] === undefined)) {
            errors.push(shapeError(at, "a composed model's field has either from or expression"));
            continue;
        }
        if (field['from'] !== undefined && !isSourcePath(field['from'], seen)) errors.push(shapeError(`${at}.from`, `must be <source>.<field> of a source (${seen.join(', ')})`));
        if (field['expression'] !== undefined) {
            try {
                if (typeof field['expression'] !== 'string' || field['expression'].trim() === '') throw new TypeError('empty');
                Expression(field['expression']);
            } catch {
                errors.push(shapeError(`${at}.expression`, 'must be an expression that compiles'));
            }
        }
    }
}

/**
 * Reads a model part: `fields` (each a key name and a `ModelField`), optional `summary` and `purposes`, at most one form
 * (`roleOf`, `relates` or `classifies`, whose ends are part references), optional `subtypes` (key names, each with its
 * own fields, none of them a field the model has) and a well-formed `@version`. A field may not take a name the form or
 * the subtypes imply. Each problem is `SUI-MODEL-SHAPE` (or `SUI-VERSION-SHAPE`) with its path (`$` is the model)
 */
export function readModel(json: JsonValue): ReadModelResult {
    if (!isObject(json)) return { errors: [shapeError('$', 'a model must be an object { "fields" }')] };
    const errors: BuildError[] = [];
    for (const key of Object.keys(json)) {
        if (!MODEL_KEYS.includes(key)) errors.push(shapeError(`$.${key}`, `unknown key "${key}"`));
    }
    errors.push(...describedProblems(json, (path, reason) => shapeError(path, reason)));
    readForm(json, errors);
    const subtypes = json['subtypes'];
    const implied = new Set(Object.keys(formFields(json as unknown as ModelPart)));
    if (subtypes !== undefined) implied.add(SUBTYPE_KEY);
    readFields(json['fields'], '$.fields', implied, errors);
    if (subtypes !== undefined) {
        if (!isObject(subtypes) || Object.keys(subtypes).length === 0) errors.push(shapeError('$.subtypes', 'must be an object of at least one subtype by name'));
        else {
            const taken = new Set([...implied, ...Object.keys(isObject(json['fields']) ? json['fields'] : {})]);
            for (const [name, subtype] of Object.entries(subtypes)) {
                const at = `$.subtypes.${name}`;
                if (!isKeyName(name)) errors.push(shapeError(at, `subtype name "${name}" must be a key name`));
                if (!isObject(subtype)) {
                    errors.push(shapeError(at, 'must be a subtype { summary?, fields }'));
                    continue;
                }
                for (const key of Object.keys(subtype)) {
                    if (key !== 'summary' && key !== 'fields') errors.push(shapeError(`${at}.${key}`, `unknown key "${key}"`));
                }
                if (subtype['summary'] !== undefined && typeof subtype['summary'] !== 'string') errors.push(shapeError(`${at}.summary`, 'must be a string'));
                readFields(subtype['fields'], `${at}.fields`, taken, errors);
            }
        }
    }
    readLocal(json, errors);
    errors.push(...fitsProblems(json, shapeError));
    readExtends(json, errors);
    readComposes(json, errors);
    errors.push(...versionProblems(json, 'models'));
    if (errors.length > 0) return { errors };
    return { model: json as unknown as ModelPart, errors: [] };
}

/** The reference sets a record check looks codes and units up in, by part name */
export interface RecordContext {
    readonly references?: Readonly<Record<string, ReferencePart>>;
}

/** What a value of a model's own type looks like, for the message of one that does not fit; never the value itself */
const TYPE_FORMS: Partial<Record<ModelFieldType, string>> = {
    date: 'must be a date YYYY-MM-DD that exists',
    dateTime: 'must be a dateTime YYYY-MM-DDThh:mm, with optional seconds, and a time zone: Z or +hh:mm (a local time has none)',
    code: 'must be a code: a key name',
    quantity: 'must be a quantity { value, unit, uncertainty? } with a finite value, a unit code and an uncertainty of at least 0'
};

/** Why a value does not fit its field, or undefined when it fits */
function misfit(declaration: ModelField, value: JsonValue, context: RecordContext): string | undefined {
    if (!fitsModelType(declaration.type, value)) return TYPE_FORMS[declaration.type] ?? `must be ${declaration.type}`;
    if (declaration.validators !== undefined && !passesValidators(value, declaration.validators)) return 'fails its validators';
    if (declaration.type === 'code' || declaration.type === 'quantity') {
        const set = declaration.type === 'code' ? declaration.reference : declaration.units;
        const name = localPartName(set);
        const values = name === undefined ? undefined : context.references?.[name]?.values;
        const code = declaration.type === 'code' ? (value as string) : (value as { unit: string }).unit;
        if (values !== undefined && !Object.hasOwn(values, code)) return declaration.type === 'code' ? `is not a code of ${String(set)}` : `has a unit that is not in ${String(set)}`;
    }
    return undefined;
}

/** True when a record holds no value for the field: the key is absent or the value is null */
function isAbsent(value: JsonValue | undefined): value is undefined | null {
    return value === undefined || value === null;
}

function fieldError(key: string, name: string, reason: string): BuildError {
    return buildError('SUI-MODEL-FIELD', { key, name, reason });
}

/**
 * Checks one record against a model (`modelFields`, with the subtype the record names): every value fits its field's
 * type and validators, a code is in its reference set and a quantity's unit in its unit set when `context` has the set,
 * a required field without a default has a value, `thruDate` is not before `fromDate`, and the record has no field the
 * model does not declare. A field set to null counts as absent. Each problem is `SUI-MODEL-FIELD` naming the record
 * `key` and the field. Defaults are not applied (see `applyDefaults`)
 */
export function checkRecord(model: ModelPart, record: JsonValue, key = '', context: RecordContext = {}): BuildError[] {
    if (!isObject(record)) return [fieldError(key, '$', 'a record must be an object')];
    const named = record[SUBTYPE_KEY];
    const fields = modelFields(model, typeof named === 'string' ? named : undefined);
    const errors: BuildError[] = [];
    for (const [name, declaration] of Object.entries(fields)) {
        const value = record[name];
        if (isAbsent(value)) {
            // a stamped field is filled by the authority when the record is added
            if (declaration.required === true && declaration.default === undefined && declaration.stamp === undefined) errors.push(fieldError(key, name, 'is required'));
            continue;
        }
        const reason = misfit(declaration, value, context);
        if (reason !== undefined) errors.push(fieldError(key, name, reason));
    }
    const from = record['fromDate'];
    const thru = record['thruDate'];
    if (Object.hasOwn(fields, 'thruDate') && isDate(from) && isDate(thru) && thru < from) errors.push(fieldError(key, 'thruDate', 'is before fromDate'));
    for (const name of Object.keys(record)) {
        if (!Object.hasOwn(fields, name)) errors.push(fieldError(key, name, 'is not a field of the model'));
    }
    return errors;
}

/** Checks every record of a dataset (records by record key) with `checkRecord` */
export function checkDataset(model: ModelPart, records: Readonly<Record<string, JsonValue>>, context: RecordContext = {}): BuildError[] {
    return Object.entries(records).flatMap(([key, record]) => checkRecord(model, record, key, context));
}

/**
 * A copy of the record with the default of every field it holds no value for (absent or null), in the order of
 * `modelFields` for the record's subtype, followed by the record's other keys. The record itself is not changed
 */
export function applyDefaults(model: ModelPart, record: Readonly<JsonObject>): JsonObject {
    const named = record[SUBTYPE_KEY];
    const filled: JsonObject = {};
    for (const [name, declaration] of Object.entries(modelFields(model, typeof named === 'string' ? named : undefined))) {
        const value = ownValue(record, name);
        if (!isAbsent(value)) setOwn(filled, name, structuredClone(value));
        else if (declaration.default !== undefined) setOwn(filled, name, structuredClone(declaration.default));
        else if (value === null) setOwn(filled, name, null);
    }
    for (const [name, value] of Object.entries(record)) {
        if (!Object.hasOwn(filled, name) && value !== undefined) setOwn(filled, name, structuredClone(value));
    }
    return filled;
}

/** The field type of one JSON value; undefined for null, which says nothing about the type */
function typeOfValue(value: JsonValue): FieldType | undefined {
    if (value === null) return undefined;
    if (typeof value === 'string') return 'string';
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
    if (typeof value === 'boolean') return 'boolean';
    return Array.isArray(value) ? 'array' : 'object';
}

/** The type two sample types share: integers and numbers make a number, any other mix makes `any` */
function joinTypes(a: FieldType | undefined, b: FieldType | undefined): FieldType | undefined {
    if (a === undefined) return b;
    if (b === undefined || a === b) return a;
    const numeric = (type: FieldType): boolean => type === 'integer' || type === 'number';
    return numeric(a) && numeric(b) ? 'number' : 'any';
}

/**
 * A model from sample records (an array, or records by key): one field per name in the order first seen, typed from
 * the JSON values (an integer and a fraction make `number`, other mixes and a field that is only ever null make `any`),
 * every field optional, with no defaults or validators. Values that are not objects are skipped. Field names are kept
 * as found: one that is not a key name makes the model fail `readModel`, for the caller to rename
 */
export function inferModel(records: readonly JsonValue[] | Readonly<Record<string, JsonValue>>): ModelPart {
    const samples = Array.isArray(records) ? records : Object.values(records);
    const types = new Map<string, FieldType | undefined>();
    for (const record of samples) {
        if (!isObject(record)) continue;
        for (const [name, value] of Object.entries(record)) {
            types.set(name, joinTypes(types.get(name), typeOfValue(value)));
        }
    }
    const fields: Record<string, ModelField> = {};
    for (const [name, type] of types) fields[name] = { type: type !== undefined && (FIELD_TYPES as readonly string[]).includes(type) ? type : 'any' };
    return { fields };
}

/**
 * The part names a model reaches, by kind: the models of its form and `reference` fields, and the reference sets of its
 * classification, `code` fields and `quantity` units. Addresses (another owner's parts) are left out
 */
export function modelTargets(model: ModelPart): { models: string[]; references: string[] } {
    const models = new Set<string>();
    const references = new Set<string>();
    const add = (into: Set<string>, value: unknown): void => {
        const name = localPartName(value);
        if (name !== undefined) into.add(name);
    };
    add(models, model.extends);
    for (const source of Object.values(model.composes ?? {})) add(models, source.model);
    const all = [model.fields, ...Object.values(model.subtypes ?? {}).map((subtype) => subtype.fields)];
    for (const field of [...Object.values(formFields(model)), ...all.flatMap((fields) => Object.values(isObject(fields as unknown as JsonValue) ? fields : {}))]) {
        if (!isObject(field as unknown as JsonValue)) continue;
        if (field.type === 'reference') add(models, field.model);
        if (field.type === 'code') add(references, field.reference);
        if (field.type === 'quantity') add(references, field.units);
    }
    return { models: [...models], references: [...references] };
}

/** The template params a model names (`{player}`), each once, in the order found */
export function modelParams(model: ModelPart): string[] {
    const found = new Set<string>();
    const visit = (value: unknown): void => {
        if (isTemplateTarget(value)) found.add(TEMPLATE_TARGET.exec(value)?.[1] as string);
    };
    visit(model.roleOf);
    visit(model.extends);
    for (const source of Object.values(model.composes ?? {})) visit(source.model);
    visit(model.relates?.from);
    visit(model.relates?.to);
    visit(model.classifies?.of);
    visit(model.classifies?.by);
    for (const fields of [model.fields, ...Object.values(model.subtypes ?? {}).map((subtype) => subtype.fields)]) {
        for (const field of Object.values(fields)) {
            visit(field.model);
            visit(field.reference);
            visit(field.units);
        }
    }
    return [...found];
}

/**
 * A copy of a template model with its params filled: each `{name}` target becomes the part reference `values[name]`.
 * Throws a `RangeError` naming a param that has no value or a value that is not a part reference
 */
export function fillModelParams(model: ModelPart, values: Readonly<Record<string, string>>): ModelPart {
    for (const name of modelParams(model)) {
        if (parsePartReference(values[name]) === undefined) throw new RangeError(`The template param ${name} needs a part reference`);
    }
    const fill = (value: JsonValue): JsonValue => {
        if (typeof value === 'string' && isTemplateTarget(value)) return values[TEMPLATE_TARGET.exec(value)?.[1] as string] ?? value;
        if (Array.isArray(value)) return value.map(fill);
        if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'default' || key === 'validators' ? item : fill(item)]));
        return value;
    };
    return fill(model as unknown as JsonValue) as unknown as ModelPart;
}

/**
 * The fields of a model (and of its subtypes) the authority stamps when a record is added, by name: `actor` the party of
 * the person who adds it, `now` the time (docs/design/stateui-hard-ip-gaps.md, G1)
 */
export function stampedFields(model: ModelPart): Record<string, (typeof FIELD_STAMPS)[number]> {
    const stamped: Record<string, (typeof FIELD_STAMPS)[number]> = {};
    for (const fields of [model.fields, ...Object.values(model.subtypes ?? {}).map((subtype) => subtype.fields)]) {
        for (const [name, field] of Object.entries(fields)) if (field.stamp !== undefined && stamped[name] === undefined) stamped[name] = field.stamp;
    }
    return stamped;
}

/** The fields of a model (and of its subtypes) marked `sensitive`, whose values the authority keeps in `$.server` */
export function sensitiveFields(model: ModelPart): string[] {
    const names: string[] = [];
    for (const fields of [model.fields, ...Object.values(model.subtypes ?? {}).map((subtype) => subtype.fields)]) {
        for (const [name, field] of Object.entries(fields)) if (field.sensitive === true && !names.includes(name)) names.push(name);
    }
    return names;
}

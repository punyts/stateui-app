import Expression from '@punyts/expression';
import type { ModelField, ModelPart } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject, ownValue, setOwn } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { localPartName } from '../versions/address.js';
import { computeScope, computedJson } from './computed.js';
import { modelFields } from './model.js';

export interface ComposeResult {
    /** The composed records by the root record's key, in the root's order */
    records: Record<string, JsonObject>;
    /** `SUI-MODEL-COMPOSE` for each field an expression could not compute; the record keeps its other fields */
    errors: BuildError[];
}

/** The value at a dotted path below a value, through own keys only; undefined when a step is missing */
function valueAt(value: JsonValue | undefined, path: readonly string[]): JsonValue | undefined {
    let current = value;
    for (const segment of path) {
        if (current === undefined || current === null || !isObject(current)) return undefined;
        current = ownValue(current, segment);
    }
    return current;
}

/**
 * The records of a composed model, computed on read from the records of its sources (`records`, by source name, each
 * records by key; the caller reads them through the sources' datasets and needs read on every one). One record per
 * root record, under its key: each other source is the record whose key the `join` field holds, or none. A `from`
 * field takes the value at its source path; an `expression` field is `@punyts/expression` over `$` = the source
 * records by name, its numbers rounded to 15 significant digits. Keys are looked up as own keys only, so a join value
 * or a path that names an inherited property (`constructor`, `toString`) finds nothing. A field with no value is left
 * out. The result is never stored
 */
export function composeRecords(model: ModelPart, records: Readonly<Record<string, Readonly<Record<string, JsonObject>>>>): ComposeResult {
    const sources = Object.entries(model.composes ?? {});
    const result: ComposeResult = { records: {}, errors: [] };
    const root = sources[0];
    if (root === undefined) return result;
    for (const [key, record] of Object.entries(Object.hasOwn(records, root[0]) ? records[root[0]] : {})) {
        const scope: JsonObject = {};
        setOwn(scope, root[0], structuredClone(record));
        for (const [name, source] of sources.slice(1)) {
            const [from, field] = (source.join ?? '').split('.') as [string, string];
            const target = valueAt(scope[from], [field]);
            const joinedRecords = Object.hasOwn(records, name) ? records[name] : undefined;
            const joined = typeof target === 'string' && joinedRecords !== undefined && Object.hasOwn(joinedRecords, target) ? joinedRecords[target] : undefined;
            setOwn(scope, name, joined === undefined ? null : structuredClone(joined));
        }
        const composed: JsonObject = {};
        for (const [name, field] of Object.entries(model.fields)) {
            let value: unknown;
            if (field.from !== undefined) value = valueAt(scope, field.from.split('.'));
            else if (field.expression !== undefined) {
                try {
                    value = Expression(field.expression).execute(computeScope(scope), { quiet: true });
                } catch {
                    result.errors.push(buildError('SUI-MODEL-COMPOSE', { key, name, reason: 'the expression failed' }));
                    continue;
                }
                if (value !== undefined) {
                    const json = computedJson(value);
                    if (!json.ok) {
                        result.errors.push(buildError('SUI-MODEL-COMPOSE', { key, name, reason: `the expression ${json.reason}` }));
                        continue;
                    }
                    value = json.value;
                }
            }
            if (value !== undefined) setOwn(composed, name, structuredClone(value as JsonValue));
        }
        setOwn(result.records, key, composed);
    }
    return result;
}

/** What `composedSourceProblems` looks up: a source's model (resolved along its `extends`), and the model a dataset names */
export interface ComposedSourceLookup {
    /** The resolved model a part reference names; undefined when the owner has none */
    readonly model: (target: string) => ModelPart | undefined;
    /** The model a dataset names (its `model`), or undefined when the owner has no such dataset; null when it names none */
    readonly datasetModel: (dataset: string) => string | null | undefined;
}

/** Every field a record of the model may hold: its own, its form's and every subtype's */
function everyField(model: ModelPart): Record<string, ModelField> {
    const fields: Record<string, ModelField> = { ...modelFields(model) };
    for (const subtype of Object.values(model.subtypes ?? {})) Object.assign(fields, subtype.fields);
    return fields;
}

/**
 * The problems of a composed model's sources against the parts they name (`SUI-MODEL-SOURCE`): each source's dataset
 * holds records of the source's model; a `join` field is a reference field whose `model` is the joined source's model;
 * a `from` path starts with a field of its source's model. A source whose model or dataset the owner lacks is skipped
 * (it is a warning of its own). Nothing for a model that is not composed
 */
export function composedSourceProblems(model: ModelPart, lookup: ComposedSourceLookup): BuildError[] {
    const errors: BuildError[] = [];
    const sources = model.composes ?? {};
    const models = new Map<string, ModelPart>();
    const problem = (path: string, target: string, reason: string): void => {
        errors.push(buildError('SUI-MODEL-SOURCE', { path, target: `"${target}"`, reason }));
    };
    for (const [name, source] of Object.entries(sources)) {
        const found = lookup.model(source.model);
        if (found !== undefined) models.set(name, found);
        const named = lookup.datasetModel(source.dataset);
        if (named !== undefined && (named === null || localPartName(named) !== localPartName(source.model))) {
            problem(`$.composes.${name}.dataset`, source.dataset, `its records are not records of ${source.model}`);
        }
    }
    for (const [name, source] of Object.entries(sources)) {
        if (source.join === undefined) continue;
        const [from, field] = source.join.split('.') as [string, string];
        const holder = models.get(from);
        if (holder === undefined) continue;
        const declaration = Object.hasOwn(everyField(holder), field) ? everyField(holder)[field] : undefined;
        if (declaration === undefined) problem(`$.composes.${name}.join`, source.join, `${from} has no field ${field}`);
        else if (declaration.type !== 'reference' || localPartName(declaration.model) !== localPartName(source.model)) {
            problem(`$.composes.${name}.join`, source.join, `is not a reference field to ${source.model}`);
        }
    }
    for (const [name, field] of Object.entries(model.fields)) {
        if (field.from === undefined) continue;
        const [from, first] = field.from.split('.') as [string, string];
        const holder = models.get(from);
        if (holder !== undefined && !Object.hasOwn(everyField(holder), first)) problem(`$.fields.${name}.from`, field.from, `${from} has no field ${first}`);
    }
    return errors;
}

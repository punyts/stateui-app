import type { AppBlueprint, ModelField } from '../blueprint/types.js';
import { isObject } from '../resolve/merge.js';
import { SUBTYPE_KEY, modelFields } from '../models/model.js';
import type { ObjectField } from '../shape/types.js';
import type { JsonObject, JsonValue } from '../types.js';
import { ownModel } from './assembleApp.js';
import type { PartSource } from './types.js';

/** The parts of a quantity value a link may name: `{ value, unit, uncertainty? }` */
const QUANTITY_PARTS = ['value', 'unit', 'uncertainty'];

/**
 * True when the steps below an object field fit it: each step is a key the `fields` validator lists, where one is
 * declared, and steps go on only below a listed field of type `object`; below an object without listed fields any
 * steps fit
 */
function objectStepsFit(listed: Record<string, ObjectField> | undefined, steps: readonly string[]): boolean {
    if (steps.length === 0 || listed === undefined) return true;
    const [step, ...below] = steps as [string, ...string[]];
    const field = Object.hasOwn(listed, step) ? listed[step] : undefined;
    if (field === undefined) return false;
    if (below.length === 0) return true;
    const types = Array.isArray(field.type) ? field.type : [field.type];
    return types.includes('object') && objectStepsFit(field.validators?.fields, below);
}

/** True when a step below a declared field may be linked although the record does not hold it */
function stepsBelowFit(field: ModelField, steps: readonly string[]): boolean {
    if (steps.length === 0) return true;
    if (field.type === 'quantity') return steps.length === 1 && QUANTITY_PARTS.includes(steps[0] as string);
    if (field.type !== 'object') return false;
    return objectStepsFit(field.validators?.fields, steps);
}

/**
 * The `declaredData` test of `validateDocument` for an app: true for a `$.data` link target that is a field the model
 * of its binding declares, when the data leaves the field out. A dataset or composed binding holds records by key, so
 * the record must exist (`$.data.{binding}.{key}.{field}`, the record's subtype read for its fields); a person binding
 * holds one record (`$.data.{binding}.{field}`). Steps below the field fit an object field, each one a key its
 * `fields` validator lists where one is declared, at every level; a quantity field takes `value`, `unit` or
 * `uncertainty`. Anything else, a binding without a model included, is false
 */
export function declaredDataPaths(blueprint: AppBlueprint, parts: PartSource, data: JsonValue | undefined): (target: string) => boolean {
    const bindings = blueprint.uses?.data ?? {};
    return (target: string): boolean => {
        const [binding, ...rest] = target.split('.').slice(2);
        if (binding === undefined || !Object.hasOwn(bindings, binding)) return false;
        const bound = bindings[binding];
        if (bound === undefined) return false;
        const datasets = parts.datasets;
        const dataset = 'dataset' in bound && datasets !== undefined && Object.hasOwn(datasets, bound.dataset) ? datasets[bound.dataset] : undefined;
        const modelName = 'dataset' in bound ? dataset?.model : bound.model;
        const model = ownModel(parts, modelName);
        if (model === undefined) return false;
        const held = isObject(data) ? data[binding] : undefined;
        let record: JsonValue | undefined = held;
        let steps = rest;
        if (!('scope' in bound) || bound.scope === 'composed') {
            const [key, ...below] = rest;
            if (key === undefined || !isObject(held) || !Object.hasOwn(held, key)) return false;
            record = held[key];
            steps = below;
        }
        const [name, ...below] = steps;
        if (name === undefined) return false;
        const subtype = isObject(record) ? (record as JsonObject)[SUBTYPE_KEY] : undefined;
        const fields = modelFields(model, typeof subtype === 'string' ? subtype : undefined);
        const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
        return field !== undefined && stepsBelowFit(field, below);
    };
}

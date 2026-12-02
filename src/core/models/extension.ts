import type { ModelField, ModelPart, ModelSubtype } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import type { JsonObject } from '../types.js';
import { parsePartReference } from '../versions/address.js';
import { partVersionOf } from '../versions/hash.js';
import { parseVersion, satisfies } from '../versions/semver.js';
import { SUBTYPE_KEY, modelFields } from './model.js';

/** The fields of `base` in order, each replaced by the field of `own` of the same name, then the fields only `own` has */
function mergedFields(base: Readonly<Record<string, ModelField>>, own: Readonly<Record<string, ModelField>>): Record<string, ModelField> {
    const fields: Record<string, ModelField> = {};
    for (const [name, field] of Object.entries(base)) fields[name] = structuredClone(Object.hasOwn(own, name) ? (own[name] as ModelField) : field);
    for (const [name, field] of Object.entries(own)) if (!Object.hasOwn(fields, name)) fields[name] = structuredClone(field);
    return fields;
}

/**
 * The model an extension stands for: its base's definition (form, fields, subtypes) with the extension's fields and
 * subtypes added, and a field of the same name as a base field overriding it in its place (any key: label, default,
 * validation, type). A subtype of the same name as a base subtype keeps the base's fields with the extension's merged
 * over them. `summary`, `purposes` and `fits` are the extension's when it has them. The result has no `extends` and no
 * `@version`: it is the extension's own model, whose records are not the base's. `base` is the resolved base (see
 * `resolveModel`); neither argument is changed
 */
export function extendedModel(base: ModelPart, extension: ModelPart): ModelPart {
    const model: ModelPart = { fields: {} };
    const summary = extension.summary ?? base.summary;
    const purposes = extension.purposes ?? base.purposes;
    if (summary !== undefined) model.summary = summary;
    if (purposes !== undefined) model.purposes = [...purposes];
    const fits = extension.fits ?? base.fits;
    if (fits !== undefined) model.fits = structuredClone(fits);
    if (base.roleOf !== undefined) model.roleOf = base.roleOf;
    if (base.relates !== undefined) model.relates = { ...base.relates };
    if (base.classifies !== undefined) model.classifies = { ...base.classifies };
    model.fields = mergedFields(base.fields, extension.fields);
    const was = base.subtypes ?? {};
    const own = extension.subtypes ?? {};
    if (Object.keys(was).length > 0 || Object.keys(own).length > 0) {
        const subtypes: Record<string, ModelSubtype> = {};
        for (const [name, subtype] of Object.entries(was)) {
            const over = own[name];
            const merged: ModelSubtype = { fields: mergedFields(subtype.fields, over?.fields ?? {}) };
            const words = over?.summary ?? subtype.summary;
            subtypes[name] = words === undefined ? merged : { summary: words, ...merged };
        }
        for (const [name, subtype] of Object.entries(own)) if (!Object.hasOwn(subtypes, name)) subtypes[name] = structuredClone(subtype);
        model.subtypes = subtypes;
    }
    return model;
}

/** Why a model's `extends` chain does not resolve */
export const RESOLVE_FAILURES = ['missing', 'cycle', 'range', 'composed'] as const;

export type ResolveFailure = (typeof RESOLVE_FAILURES)[number];

export interface ResolveModelResult {
    /** The model with every base along its `extends` chain applied; absent when there are errors */
    model?: ModelPart;
    /** Why the chain does not resolve, when it does not */
    failure?: ResolveFailure;
    errors: BuildError[];
}

const FAILURE_REASONS: Readonly<Record<ResolveFailure, string>> = {
    missing: 'the owner has no such model',
    cycle: 'the chain of bases comes back to it',
    range: "the base's released version is not in the range",
    composed: 'a composed model has no stored records to extend'
};

function failed(failure: ResolveFailure, target: string): ResolveModelResult {
    return { failure, errors: [buildError('SUI-MODEL-EXTENDS', { path: '$.extends', target, reason: FAILURE_REASONS[failure] })] };
}

/** True when a base answers the range of a reference to it: no range or `*`, or a released version in the range */
function inRange(target: string, base: ModelPart): boolean {
    const range = parsePartReference(target)?.range;
    if (range === undefined || range === '*') return true;
    const version = parseVersion(partVersionOf(base as unknown as JsonObject, 'models')?.version);
    return version !== undefined && satisfies(version, range);
}

/**
 * Follows a model's `extends` chain with `lookup` (a part reference to the model it names, or undefined when the owner
 * has none) and applies each base (`extendedModel`). The chain fails with `SUI-MODEL-EXTENDS` and a `failure` code:
 * `missing` for a base that is not found, `cycle` for a chain that comes back to a model it passed, `range` for a base
 * whose released version is not in the reference's range (an unreleased base is in no range but `*`), `composed` for
 * a composed base. A model without `extends` resolves to itself
 */
export function resolveModel(model: ModelPart, lookup: (target: string) => ModelPart | undefined): ResolveModelResult {
    const chain: ModelPart[] = [model];
    const seen = new Set<string>();
    let current = model;
    while (current.extends !== undefined) {
        const target = current.extends;
        if (seen.has(target)) return failed('cycle', target);
        seen.add(target);
        const base = lookup(target);
        if (base === undefined) return failed('missing', target);
        if (base.composes !== undefined) return failed('composed', target);
        if (!inRange(target, base)) return failed('range', target);
        chain.push(base);
        current = base;
    }
    let resolved = chain[chain.length - 1] as ModelPart;
    for (let index = chain.length - 2; index >= 0; index -= 1) resolved = extendedModel(resolved, chain[index] as ModelPart);
    return { model: resolved, errors: [] };
}

/**
 * The paths of the extension's fields that override a name its base (`base` resolved along its own chain) already has.
 * A top-level field overrides when the base resolves that name for any of its records: its fields, the fields its form
 * implies (`player` of a `roleOf`; `from`, `to`, `fromDate`, `thruDate` of `relates`; `subject`, `code` of
 * `classifies`), `subtype`, or a field of any base subtype (the subtype's field would shadow it). A field of an
 * extension subtype overrides when the base resolves that name for a record of that subtype (the base's subtype of the
 * same name, or the base's own fields for a subtype only the extension has). Additions are not overrides
 */
export function extensionOverrides(base: ModelPart, extension: ModelPart): string[] {
    const baseSubtypes = base.subtypes ?? {};
    const anywhere = new Set([...Object.keys(modelFields(base)), SUBTYPE_KEY, ...Object.values(baseSubtypes).flatMap((subtype) => Object.keys(subtype.fields))]);
    const paths = Object.keys(extension.fields)
        .filter((name) => anywhere.has(name))
        .map((name) => `$.fields.${name}`);
    for (const [name, subtype] of Object.entries(extension.subtypes ?? {})) {
        const resolved = new Set([...Object.keys(modelFields(base, Object.hasOwn(baseSubtypes, name) ? name : undefined)), SUBTYPE_KEY]);
        for (const field of Object.keys(subtype.fields)) if (resolved.has(field)) paths.push(`$.subtypes.${name}.fields.${field}`);
    }
    return paths;
}

/**
 * True when an extension only adds fields and subtypes: its records are records of the base, which apps and searches
 * over the base see with the base's fields (`baseView`). An extension with any override is not a substitute; base
 * readers see its records only through a lens it ships
 */
export function isSubstitute(base: ModelPart, extension: ModelPart): boolean {
    return extensionOverrides(base, extension).length === 0;
}

/**
 * A substitute extension's record as a reader of the base sees it: only the base's fields (`modelFields` of the base,
 * with the record's subtype when the base has it; a subtype only the extension has is left out with its fields), in
 * the record's order. The record itself is not changed
 */
export function baseView(base: ModelPart, record: Readonly<JsonObject>): JsonObject {
    const named = record[SUBTYPE_KEY];
    const known = typeof named === 'string' && Object.hasOwn(base.subtypes ?? {}, named) ? named : undefined;
    const fields = modelFields(base, known);
    const view: JsonObject = {};
    for (const [name, value] of Object.entries(record)) {
        if (name === SUBTYPE_KEY && known === undefined) continue;
        if (Object.hasOwn(fields, name) && value !== undefined) view[name] = structuredClone(value);
    }
    return view;
}

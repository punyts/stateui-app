import type { PartKind } from '../blueprint/types.js';
import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { canonicalJson } from './canonical.js';
import { VERSION_BUMPS } from './semver.js';
import type { VersionBump } from './semver.js';

/** One difference between two versions of a part and what it does to data written against the older one */
export interface VersionChange {
    /** Where, from the body (`$.fields.price`) */
    path: string;
    bump: Exclude<VersionBump, 'none'>;
    /** What changed, in words that name no value */
    reason: string;
}

/** The bump two versions differ by: the largest of their changes, `none` when there are none */
export interface VersionDiff {
    bump: VersionBump;
    changes: VersionChange[];
}

/** The keys whose values are words for people: a change to them is a patch */
const TEXT_KEYS = new Set(['summary', 'purposes', 'label', 'description', 'title', 'symbol']);

function same(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return canonicalJson(a) === canonicalJson(b);
}

function objectAt(value: JsonValue | undefined): JsonObject {
    return isObject(value as JsonValue) ? (value as JsonObject) : {};
}

/** The largest bump of a list of changes */
export function largestBump(changes: readonly VersionChange[]): VersionBump {
    let best: VersionBump = 'none';
    for (const change of changes) {
        if (VERSION_BUMPS.indexOf(change.bump) < VERSION_BUMPS.indexOf(best)) best = change.bump;
    }
    return best;
}

/** A change when two entries maps keep their shared keys in a different order: a minor change, since order is meaning */
function orderChange(before: JsonObject, after: JsonObject, path: string): VersionChange[] {
    const shared = Object.keys(before).filter((key) => Object.hasOwn(after, key));
    const now = Object.keys(after).filter((key) => Object.hasOwn(before, key));
    return shared.join('\u0000') === now.join('\u0000') ? [] : [{ path, bump: 'minor', reason: 'entries reordered' }];
}

/** The changes of the words of a part (summary, purposes): patches */
function textChanges(before: JsonObject, after: JsonObject, path: string, keys: readonly string[]): VersionChange[] {
    return keys.filter((key) => !same(before[key], after[key])).map((key) => ({ path: `${path}.${key}`, bump: 'patch' as const, reason: `${key} changed` }));
}

/** True when `after`'s validators are `before`'s with some taken out, each kept one unchanged: a looser validation */
function looser(before: JsonObject, after: JsonObject): boolean {
    return Object.entries(after).every(([name, options]) => Object.hasOwn(before, name) && same(before[name], options));
}

function fieldChanges(before: JsonObject, after: JsonObject, path: string): VersionChange[] {
    const changes: VersionChange[] = [];
    if (before['type'] !== after['type']) return [{ path, bump: 'major', reason: 'the field was retyped' }];
    for (const key of ['model', 'reference', 'units'] as const) {
        if (!same(before[key], after[key])) changes.push({ path: `${path}.${key}`, bump: 'major', reason: 'the reference was retargeted' });
    }
    for (const key of ['from', 'expression'] as const) {
        if (!same(before[key], after[key])) changes.push({ path: `${path}.${key}`, bump: 'major', reason: 'how the value is composed changed' });
    }
    const wasRequired = before['required'] === true && before['default'] === undefined;
    const isRequired = after['required'] === true && after['default'] === undefined;
    if (!wasRequired && isRequired) changes.push({ path: `${path}.required`, bump: 'major', reason: 'the field became required' });
    else if (wasRequired && !isRequired) changes.push({ path: `${path}.required`, bump: 'patch', reason: 'the field is no longer required' });
    if (!same(before['default'], after['default'])) changes.push({ path: `${path}.default`, bump: 'minor', reason: 'the default changed' });
    if (!same(before['validators'], after['validators'])) {
        const loosened = looser(objectAt(before['validators']), objectAt(after['validators']));
        changes.push({ path: `${path}.validators`, bump: loosened ? 'patch' : 'major', reason: loosened ? 'a validation was loosened' : 'a validation changed' });
    }
    if (!same(before['sensitive'], after['sensitive'])) changes.push({ path: `${path}.sensitive`, bump: 'major', reason: 'where the value is kept changed' });
    if (!same(before['embed'], after['embed'])) changes.push({ path: `${path}.embed`, bump: 'patch', reason: 'the embedding changed' });
    changes.push(...textChanges(before, after, path, ['label', 'description']));
    return changes;
}

/** The changes between two field maps: removed and retyped fields are major, an optional field added is minor */
function fieldsChanges(before: JsonObject, after: JsonObject, path: string): VersionChange[] {
    const changes: VersionChange[] = [];
    for (const name of Object.keys(before)) {
        if (!Object.hasOwn(after, name)) changes.push({ path: `${path}.${name}`, bump: 'major', reason: 'the field was removed or renamed' });
    }
    for (const [name, field] of Object.entries(after)) {
        const at = `${path}.${name}`;
        if (!Object.hasOwn(before, name)) {
            const declared = objectAt(field);
            const required = declared['required'] === true && declared['default'] === undefined;
            changes.push(required ? { path: at, bump: 'major', reason: 'a required field was added' } : { path: at, bump: 'minor', reason: 'an optional field was added' });
        } else changes.push(...fieldChanges(objectAt(before[name]), objectAt(field), at));
    }
    return [...changes, ...orderChange(before, after, path)];
}

function modelChanges(before: JsonObject, after: JsonObject): VersionChange[] {
    const changes = textChanges(before, after, '$', ['summary', 'purposes']);
    for (const key of ['roleOf', 'relates', 'classifies'] as const) {
        if (!same(before[key], after[key])) changes.push({ path: `$.${key}`, bump: 'major', reason: 'what the records are about was retargeted' });
    }
    if (!same(before['extends'], after['extends'])) changes.push({ path: '$.extends', bump: 'major', reason: 'the base was retargeted' });
    if (!same(before['composes'], after['composes'])) changes.push({ path: '$.composes', bump: 'major', reason: 'the sources changed' });
    changes.push(...fieldsChanges(objectAt(before['fields']), objectAt(after['fields']), '$.fields'));
    const was = objectAt(before['subtypes']);
    const now = objectAt(after['subtypes']);
    for (const name of Object.keys(was)) {
        if (!Object.hasOwn(now, name)) changes.push({ path: `$.subtypes.${name}`, bump: 'major', reason: 'the subtype was removed or renamed' });
    }
    for (const [name, subtype] of Object.entries(now)) {
        const at = `$.subtypes.${name}`;
        if (!Object.hasOwn(was, name)) {
            changes.push({ path: at, bump: 'minor', reason: 'a subtype was added' });
            continue;
        }
        changes.push(...textChanges(objectAt(was[name]), objectAt(subtype), at, ['summary']));
        changes.push(...fieldsChanges(objectAt(objectAt(was[name])['fields']), objectAt(objectAt(subtype)['fields']), `${at}.fields`));
    }
    return [...changes, ...orderChange(was, now, '$.subtypes')];
}

function referenceChanges(before: JsonObject, after: JsonObject): VersionChange[] {
    const changes = textChanges(before, after, '$', ['summary', 'purposes']);
    if (!same(before['dimension'], after['dimension'])) changes.push({ path: '$.dimension', bump: 'major', reason: 'the dimension changed' });
    const was = objectAt(before['values']);
    const now = objectAt(after['values']);
    for (const code of Object.keys(was)) {
        if (!Object.hasOwn(now, code)) changes.push({ path: `$.values.${code}`, bump: 'major', reason: 'the code was removed or renamed' });
    }
    for (const [code, value] of Object.entries(now)) {
        const at = `$.values.${code}`;
        if (!Object.hasOwn(was, code)) {
            changes.push({ path: at, bump: 'minor', reason: 'a code was added' });
            continue;
        }
        const old = objectAt(was[code]);
        const next = objectAt(value);
        changes.push(...textChanges(old, next, at, ['label', 'description', 'symbol']));
        for (const key of ['factor', 'offset'] as const) {
            if (!same(old[key], next[key])) changes.push({ path: `${at}.${key}`, bump: 'major', reason: 'the conversion changed' });
        }
        if (!same(old['parent'], next['parent'])) changes.push({ path: `${at}.parent`, bump: 'minor', reason: 'the value moved in the hierarchy' });
    }
    return [...changes, ...orderChange(was, now, '$.values')];
}

function lensChanges(before: JsonObject, after: JsonObject): VersionChange[] {
    const changes = textChanges(before, after, '$', ['summary', 'purposes']);
    for (const key of ['from', 'to', 'operations'] as const) {
        if (!same(before[key], after[key])) changes.push({ path: `$.${key}`, bump: 'major', reason: key === 'operations' ? 'the mapping changed' : 'a model was retargeted' });
    }
    return changes;
}

/**
 * A bundle: a part it names added is minor, one removed major; its words and sources are patches, its fits minor; its
 * terms' credit a patch, its licence or price minor
 */
function bundleChanges(before: JsonObject, after: JsonObject): VersionChange[] {
    const changes = textChanges(before, after, '$', ['title', 'summary', 'sources']);
    if (!same(before['fits'], after['fits'])) changes.push({ path: '$.fits', bump: 'minor', reason: 'the fits changed' });
    const termsWas = objectAt(before['terms']);
    const termsNow = objectAt(after['terms']);
    if (!same(termsWas['licence'], termsNow['licence']) || !same(termsWas['price'], termsNow['price'])) changes.push({ path: '$.terms', bump: 'minor', reason: 'the terms changed' });
    else if (!same(termsWas['credit'], termsNow['credit'])) changes.push({ path: '$.terms.credit', bump: 'patch', reason: 'the credit changed' });
    const was = objectAt(before['parts']);
    const now = objectAt(after['parts']);
    const names = (value: JsonValue | undefined): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []);
    for (const kind of new Set([...Object.keys(was), ...Object.keys(now)])) {
        const old = names(was[kind]);
        const next = names(now[kind]);
        if (old.some((name) => !next.includes(name))) changes.push({ path: `$.parts.${kind}`, bump: 'major', reason: 'a part was removed' });
        if (next.some((name) => !old.includes(name))) changes.push({ path: `$.parts.${kind}`, bump: 'minor', reason: 'a part was added' });
    }
    return changes;
}

/**
 * The changes of any other kind, read structurally: a key removed is major, a key added or a value changed minor, a
 * word for people (`TEXT_KEYS`) a patch, entries reordered minor
 */
function structuralChanges(before: JsonValue, after: JsonValue, path: string): VersionChange[] {
    if (same(before, after)) return [];
    if (!isObject(before) || !isObject(after)) return [{ path, bump: 'minor', reason: 'the value changed' }];
    const changes: VersionChange[] = [];
    for (const key of Object.keys(before)) {
        if (!Object.hasOwn(after, key)) changes.push({ path: `${path}.${key}`, bump: TEXT_KEYS.has(key) ? 'patch' : 'major', reason: 'removed' });
    }
    for (const [key, value] of Object.entries(after)) {
        const at = `${path}.${key}`;
        if (!Object.hasOwn(before, key)) changes.push({ path: at, bump: TEXT_KEYS.has(key) ? 'patch' : 'minor', reason: 'added' });
        else if (TEXT_KEYS.has(key)) {
            if (!same(before[key], value)) changes.push({ path: at, bump: 'patch', reason: `${key} changed` });
        } else changes.push(...structuralChanges(before[key] as JsonValue, value, at));
    }
    return [...changes, ...orderChange(before, after, path)];
}

/**
 * The bump between two versions of a part's content (bodies without `@version`), judged by what the change does to
 * data written against the older one. A model: a field removed, renamed or retyped, a new required field, a reference
 * retargeted, a stricter validation or a removed subtype is major; an optional field, a subtype, a default or a
 * reordering is minor; words and a looser validation are patches. A reference set: a code removed or a conversion
 * changed is major, a code added or moved minor, words patches. A lens: any change to its models or operations is major.
 * A bundle: a part removed is major, one added minor.
 * Other kinds are read structurally (`structuralChanges`)
 */
export function versionBump(kind: PartKind, before: Readonly<JsonObject>, after: Readonly<JsonObject>): VersionDiff {
    const changes =
        kind === 'models'
            ? modelChanges(before, after)
            : kind === 'references'
              ? referenceChanges(before, after)
              : kind === 'lenses'
                ? lensChanges(before, after)
                : kind === 'bundles'
                  ? bundleChanges(before, after)
                  : structuralChanges(before as JsonObject, after as JsonObject, '$');
    return { bump: largestBump(changes), changes };
}

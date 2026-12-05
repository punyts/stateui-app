import { isPartName } from '../blueprint/names.js';
import { PART_KINDS } from '../blueprint/types.js';
import type { BundlePart, PartKind } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import type { JsonValue } from '../types.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';
import { fitsProblems } from './model.js';

const BUNDLE_KEYS = ['title', 'summary', 'sources', 'fits', 'parts', VERSION_KEY];

/** The kinds a bundle may name: every part kind but `bundles` */
export type BundledKind = Exclude<PartKind, 'bundles'>;

export interface ReadBundleResult {
    /** Absent when there are errors */
    bundle?: BundlePart;
    errors: BuildError[];
}

function shapeError(path: string, reason: string): BuildError {
    return buildError('SUI-BUNDLE-SHAPE', { path, reason });
}

function isText(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

/** The problems of `parts`: an object of part kinds (never `bundles`), each a non-empty list of distinct part names */
function partsProblems(parts: JsonValue | undefined): BuildError[] {
    if (!isObject(parts) || Object.keys(parts).length === 0) return [shapeError('$.parts', 'needs parts, an object of part names by kind such as { "models": [...] }')];
    const errors: BuildError[] = [];
    for (const [kind, names] of Object.entries(parts)) {
        const at = `$.parts.${kind}`;
        if (kind === 'bundles') errors.push(shapeError(at, 'a bundle never names a bundle'));
        else if (!(PART_KINDS as readonly string[]).includes(kind)) errors.push(shapeError(at, `unknown part kind "${kind}" (the kinds are ${PART_KINDS.filter((known) => known !== 'bundles').join(', ')})`));
        else if (!Array.isArray(names) || names.length === 0 || !names.every((name) => isPartName(name)) || new Set(names).size !== names.length) {
            errors.push(shapeError(at, 'must be a non-empty list of distinct part names'));
        }
    }
    return errors;
}

/**
 * Reads a bundle: a `title` and a `summary` (non-empty strings), `sources` (a list of non-empty strings), an optional
 * `fits` (the model `fits` shape), `parts` (part names by kind, any kind but `bundles`) and a well-formed `@version`.
 * Each problem is `SUI-BUNDLE-SHAPE` (or `SUI-VERSION-SHAPE`) with its path. Whether the owner has the parts it names
 * is `bundlePartProblems`
 */
export function readBundle(json: JsonValue): ReadBundleResult {
    if (!isObject(json)) return { errors: [shapeError('$', 'a bundle must be an object { "title", "summary", "sources", "parts" }')] };
    const errors: BuildError[] = [];
    for (const key of Object.keys(json)) {
        if (!BUNDLE_KEYS.includes(key)) errors.push(shapeError(`$.${key}`, `unknown key "${key}"`));
    }
    for (const key of ['title', 'summary'] as const) {
        if (!isText(json[key])) errors.push(shapeError(`$.${key}`, 'needs a non-empty string'));
    }
    const sources = json['sources'];
    if (!Array.isArray(sources) || !sources.every(isText)) errors.push(shapeError('$.sources', 'must be a list of non-empty strings'));
    errors.push(...fitsProblems(json, shapeError));
    errors.push(...partsProblems(json['parts']));
    errors.push(...versionProblems(json, 'bundles'));
    if (errors.length > 0) return { errors };
    return { bundle: json as unknown as BundlePart, errors: [] };
}

/** Each part a bundle names, in the order written */
export function bundleParts(bundle: Pick<BundlePart, 'parts'>): { kind: BundledKind; name: string }[] {
    return Object.entries(bundle.parts).flatMap(([kind, names]) => (names ?? []).map((name) => ({ kind: kind as BundledKind, name })));
}

/** `SUI-BUNDLE-PART` for each part a bundle names that the owner has none of (`has` answers for the owner) */
export function bundlePartProblems(bundle: Pick<BundlePart, 'parts'>, has: (kind: BundledKind, name: string) => boolean): BuildError[] {
    return bundleParts(bundle)
        .filter(({ kind, name }) => !has(kind, name))
        .map(({ kind, name }) => buildError('SUI-BUNDLE-PART', { path: `$.parts.${kind}`, target: `"${name}"`, other: kind }));
}

import { isPartName } from '../blueprint/names.js';
import { PACK_LICENCES, PART_KINDS } from '../blueprint/types.js';
import type { BundlePart, BundleTerms, PartKind } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import type { JsonValue } from '../types.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';
import { fitsProblems } from './model.js';

const BUNDLE_KEYS = ['title', 'summary', 'sources', 'fits', 'parts', 'terms', VERSION_KEY];
const TERMS_KEYS = ['licence', 'credit', 'price'];
const PRICE_KEYS = ['amount', 'currency', 'period'];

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
 * The problems of `terms`: a licence from `PACK_LICENCES`, an optional credit (a non-empty string), and a price for a
 * sale or a lease only (`{ amount, currency, period? }`: a whole amount in the minor unit, an ISO 4217 code, and a
 * period for a lease only, which needs one)
 */
function termsProblems(terms: JsonValue | undefined): BuildError[] {
    if (terms === undefined) return [];
    if (!isObject(terms)) return [shapeError('$.terms', 'must be an object { "licence", "credit"?, "price"? }')];
    const errors: BuildError[] = [];
    for (const key of Object.keys(terms)) {
        if (!TERMS_KEYS.includes(key)) errors.push(shapeError(`$.terms.${key}`, `unknown key "${key}"`));
    }
    const licence = terms['licence'];
    if (typeof licence !== 'string' || !(PACK_LICENCES as readonly string[]).includes(licence)) errors.push(shapeError('$.terms.licence', `must be one of ${PACK_LICENCES.join(', ')}`));
    if (terms['credit'] !== undefined && !isText(terms['credit'])) errors.push(shapeError('$.terms.credit', 'needs a non-empty string'));
    const price = terms['price'];
    if (licence === 'free') {
        if (price !== undefined) errors.push(shapeError('$.terms.price', 'a free pack has no price'));
        return errors;
    }
    if (licence !== 'sale' && licence !== 'lease') return errors;
    if (!isObject(price)) return [...errors, shapeError('$.terms.price', `a ${licence} needs a price { "amount", "currency"${licence === 'lease' ? ', "period"' : ''} }`)];
    for (const key of Object.keys(price)) {
        if (!PRICE_KEYS.includes(key)) errors.push(shapeError(`$.terms.price.${key}`, `unknown key "${key}"`));
    }
    const amount = price['amount'];
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) errors.push(shapeError('$.terms.price.amount', "must be a whole number above 0, in the currency's minor unit"));
    if (typeof price['currency'] !== 'string' || !/^[A-Z]{3}$/.test(price['currency'])) errors.push(shapeError('$.terms.price.currency', 'must be an ISO 4217 code such as USD'));
    const period = price['period'];
    if (licence === 'lease' && period !== 'month' && period !== 'year') errors.push(shapeError('$.terms.price.period', 'a lease needs a period: month or year'));
    if (licence === 'sale' && period !== undefined) errors.push(shapeError('$.terms.price.period', 'a sale has no period'));
    return errors;
}

/** Whether a bundle can be taken now: one with no terms, or a free pack */
export function isTakeable(bundle: { terms?: BundleTerms | undefined }): boolean {
    return bundle.terms === undefined || bundle.terms.licence === 'free';
}

/**
 * Whether an owner may take a pack (docs/design/packs.md, "Sold and leased packs"): a free pack or a bundle without
 * terms always; a pack for sale once the owner bought it, linked or copied; a leased pack while the owner's lease runs,
 * linked only, so its links stop resolving when the lease ends. `held` is the licence the owner holds for the pack
 */
export function mayTake(terms: BundleTerms | undefined, take: 'link' | 'copy', held: 'sale' | 'lease' | undefined): boolean {
    if (terms === undefined || terms.licence === 'free') return true;
    if (terms.licence === 'sale') return held === 'sale';
    return held === 'lease' && take === 'link';
}

/**
 * Reads a bundle: a `title` and a `summary` (non-empty strings), `sources` (a list of non-empty strings), an optional
 * `fits` (the model `fits` shape), `parts` (part names by kind, any kind but `bundles`), optional `terms` (a pack's
 * licence, credit and price) and a well-formed `@version`.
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
    errors.push(...termsProblems(json['terms']));
    const terms = json['terms'];
    const parts = json['parts'];
    // a lease is taken as links, which stop resolving when it ends; a dataset is always copied, so a leased pack has none
    if (isObject(terms) && terms['licence'] === 'lease' && isObject(parts) && Array.isArray(parts['data']) && parts['data'].length > 0) {
        errors.push(shapeError('$.parts.data', 'a leased pack holds no datasets: they are copied when taken, and a lease is linked'));
    }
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

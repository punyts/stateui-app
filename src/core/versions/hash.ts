import type { PartKind, PartVersion } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { parsePartReference } from './address.js';
import { canonicalJson } from './canonical.js';
import { isVersion } from './semver.js';
import { sha256Text } from './sha256.js';

/** The key of a part body that holds its last release; never part of the content a hash covers */
export const VERSION_KEY = '@version';

/** The first-layer key each part kind sits under, singular as the statenet names it; the hash covers this kind */
export const HASH_KINDS: Readonly<Record<PartKind, string>> = {
    apps: 'component',
    components: 'component',
    patterns: 'component',
    themes: 'theme',
    logic: 'logic',
    models: 'model',
    references: 'reference',
    lenses: 'lens',
    data: 'data'
};

/** The part kinds that carry versions: every kind (owner, 2026-11-29) */
export const VERSIONED_KINDS = ['apps', 'themes', 'logic', 'models', 'references', 'lenses', 'data', 'components', 'patterns'] as const satisfies readonly PartKind[];

export type VersionedKind = (typeof VERSIONED_KINDS)[number];

/** True for a kind of `VERSIONED_KINDS` */
export function isVersionedKind(kind: unknown): kind is VersionedKind {
    return (VERSIONED_KINDS as readonly unknown[]).includes(kind);
}

/** A copy of a part body without its `@version`, keys in their order: the content a version names */
export function partContent(body: Readonly<JsonObject>): JsonObject {
    const content: JsonObject = {};
    for (const [key, value] of Object.entries(body)) {
        if (key !== VERSION_KEY && value !== undefined) content[key] = value;
    }
    return content;
}

/**
 * A part's identity: `sha256:<hex>` of the canonical JSON (`canonicalJson`, keys in their order) of its kind (as
 * `HASH_KINDS` names it), its declared base when it has one, and its content (`partContent`). The name, path,
 * revision and timestamps are not covered, so a rename or a move keeps the identity
 */
export function partHash(kind: PartKind, body: Readonly<JsonObject>, base?: string): string {
    const identity: JsonObject = { kind: HASH_KINDS[kind], ...(base !== undefined && { base }), content: partContent(body) };
    return `sha256:${sha256Text(canonicalJson(identity))}`;
}

const HASH = /^sha256:[0-9a-f]{64}$/;

/** True for a part hash, `sha256:` and 64 lower-case hex digits */
export function isPartHash(value: unknown): value is string {
    return typeof value === 'string' && HASH.test(value);
}

/** A derived part's base: a part reference with an exact version, such as `library.model.business.accounting.fundLedger@4.1.1` */
export function isBaseReference(value: unknown): value is string {
    const reference = parsePartReference(value);
    return reference?.range !== undefined && isVersion(reference.range);
}

function versionError(path: string, reason: string): BuildError {
    return buildError('SUI-VERSION-SHAPE', { path, reason });
}

/**
 * The problems of a body's `@version` (`PartVersion`): a semver `version`, a part `hash` that names the released body
 * (`partHash` of `kind`, `released` and `base`), an optional `base` with an exact version, and the `released` body, an
 * object without `@version` of its own. None when the body has no `@version`
 */
export function versionProblems(body: Readonly<JsonObject>, kind: PartKind): BuildError[] {
    const value: JsonValue | undefined = body[VERSION_KEY];
    if (value === undefined) return [];
    const at = `$.${VERSION_KEY}`;
    if (!isObject(value)) return [versionError(at, 'must be an object { version, hash, base?, released }')];
    const errors: BuildError[] = [];
    for (const key of Object.keys(value)) {
        if (!['version', 'hash', 'base', 'released'].includes(key)) errors.push(versionError(`${at}.${key}`, `unknown key "${key}"`));
    }
    if (!isVersion(value['version'])) errors.push(versionError(`${at}.version`, 'must be a semantic version such as 1.2.0'));
    if (!isPartHash(value['hash'])) errors.push(versionError(`${at}.hash`, 'must be sha256: and 64 hex digits'));
    if (value['base'] !== undefined && !isBaseReference(value['base'])) errors.push(versionError(`${at}.base`, 'must be a part reference with an exact version'));
    const released = value['released'];
    if (!isObject(released)) errors.push(versionError(`${at}.released`, 'must be the released body, an object'));
    else if (Object.hasOwn(released, VERSION_KEY)) errors.push(versionError(`${at}.released`, `the released body has no ${VERSION_KEY} of its own`));
    if (errors.length > 0) return errors;
    const base = value['base'] as string | undefined;
    let named: string | undefined;
    try {
        named = partHash(kind, released as JsonObject, base);
    } catch {
        named = undefined;
    }
    if (named !== value['hash']) errors.push(versionError(`${at}.hash`, 'does not name the released body'));
    return errors;
}

/** The `@version` of a body of `kind`, when it has a well-formed one */
export function partVersionOf(body: Readonly<JsonObject>, kind: PartKind): PartVersion | undefined {
    return body[VERSION_KEY] !== undefined && versionProblems(body, kind).length === 0 ? (body[VERSION_KEY] as unknown as PartVersion) : undefined;
}

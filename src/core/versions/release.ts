import type { PartKind, PartVersion } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject, ownValue, setOwn } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { parsePartReference } from './address.js';
import { versionBump } from './bump.js';
import type { VersionChange } from './bump.js';
import { canonicalJson } from './canonical.js';
import { isBaseReference, partContent, partHash, partVersionOf } from './hash.js';
import { bumpVersion, derivedOf, derivedVersion, formatVersion, parseVersion } from './semver.js';
import type { VersionBump } from './semver.js';

/** The first release of a part that is not derived */
export const FIRST_VERSION = '1.0.0';

/** What releasing a part's content now would give */
export interface ReleasePlan {
    /** The hash of the content now */
    hash: string;
    /** The version the release gets; the current one when nothing changed */
    version: string;
    /** The bump from the last release; `none` for an unchanged part; absent for a first release, which has nothing to bump from */
    bump?: VersionBump;
    /** True for a first release: the part was never released */
    first?: true;
    changes: VersionChange[];
    /** True when the content is what the last release named */
    unchanged: boolean;
    /** The last release, when there was one */
    previous?: { version: string; hash: string };
    /** The `@version` the part takes when released */
    next: PartVersion;
}

export interface ReleaseOptions {
    /** The revision of the part's namespace that holds `body`: the release records it */
    revision: number;
    /**
     * The body at the revision of the last release (`@version.revision`), read from the namespace's history, which the
     * diff compares with. Absent when the history no longer has it, or not the body `@version.hash` names (a
     * renamed part's revisions start again): the release is then a major one
     */
    released?: Readonly<JsonObject>;
    /** A derived part's base, `<reference>@<exact version>`; kept from the last release when absent */
    base?: string;
    /** The owner a derived version names (`+<owner>.<n>`); kept from the last release when absent */
    owner?: string;
}

/**
 * Plans the release of a part's current content. A part that was never released gets `1.0.0`, or, derived from a base,
 * `<base version>+<owner>.1`, with `first` and no bump. A released part whose content hash is unchanged keeps its version. Otherwise the content is
 * diffed with the released body (`versionBump`; a released body the history no longer has is a major change): an own part's release goes up by that bump (a change the diff does
 * not see, such as a new base, is at least a patch); a derived part's goes to `<base version>+<owner>.<n + 1>`, or `.1`
 * on a new base, since a derived version is never newer than its base. Throws a `RangeError` for a base that is not a
 * reference with an exact version, or a derived release without an owner
 */
export function planRelease(kind: PartKind, body: Readonly<JsonObject>, options: ReleaseOptions): ReleasePlan {
    const current = partVersionOf(body, kind);
    const base = options.base ?? current?.base;
    if (base !== undefined && !isBaseReference(base)) throw new RangeError('A base is a part reference with an exact version');
    const content = partContent(body);
    const hash = partHash(kind, content, base);
    const previous = current === undefined ? undefined : { version: current.version, hash: current.hash };
    const baseVersion = base === undefined ? undefined : parseVersion(parsePartReference(base)?.range);
    const derived = current === undefined ? undefined : derivedOf(parseVersion(current.version) ?? { major: 0, minor: 0, patch: 0, prerelease: [], build: [] });
    const owner = options.owner ?? derived?.owner;
    if (baseVersion !== undefined && owner === undefined) throw new RangeError('A derived release names its owner');

    if (current !== undefined && current.hash === hash) {
        return { hash, version: current.version, bump: 'none', changes: [], unchanged: true, ...(previous && { previous }), next: current };
    }
    const next: PartVersion = { version: '', hash, ...(base !== undefined && { base }), revision: options.revision };
    if (current === undefined) {
        next.version = baseVersion === undefined ? FIRST_VERSION : formatVersion(derivedVersion(baseVersion, owner as string, 1));
        return { hash, version: next.version, first: true, changes: [], unchanged: false, next };
    }
    const diff: { bump: VersionBump | 'none'; changes: VersionChange[] } =
        options.released === undefined || partHash(kind, partContent(options.released), current.base) !== current.hash
            ? { bump: 'major', changes: [{ path: '$', bump: 'major', reason: 'the released body is no longer in the history' }] }
            : versionBump(kind, partContent(options.released), content);
    let version: string;
    if (baseVersion !== undefined) {
        const sameBase = current.base === base && derived !== undefined && derived.owner === owner;
        version = formatVersion(derivedVersion(baseVersion, owner as string, sameBase ? derived.n + 1 : 1));
    } else {
        const was = parseVersion(current.version) as NonNullable<ReturnType<typeof parseVersion>>;
        version = formatVersion(bumpVersion(was, diff.bump === 'none' ? 'patch' : diff.bump));
    }
    next.version = version;
    return { hash, version, bump: diff.bump === 'none' ? 'patch' : diff.bump, changes: diff.changes, unchanged: false, ...(previous && { previous }), next };
}

function same(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return canonicalJson(a) === canonicalJson(b);
}

/** True when the keys `a` and `b` share stand in the same order in both */
function sameOrder(a: readonly string[], b: readonly string[]): boolean {
    const shared = a.filter((key) => b.includes(key));
    const other = b.filter((key) => a.includes(key));
    return shared.every((key, index) => key === other[index]);
}

/** `order` with each key of `other` it lacks slotted in after that key's nearest predecessor in `other` it has (first when none) */
function slotted(order: readonly string[], other: readonly string[]): string[] {
    const keys = [...order];
    for (const [index, key] of other.entries()) {
        if (keys.includes(key)) continue;
        let at = -1;
        for (let before = index - 1; before >= 0 && at === -1; before -= 1) at = keys.indexOf(other[before] as string);
        keys.splice(at + 1, 0, key);
    }
    return keys;
}

function merge3(base: JsonValue | undefined, upstream: JsonValue | undefined, edit: JsonValue | undefined, path: string, conflicts: BuildError[]): JsonValue | undefined {
    if (same(upstream, edit)) return upstream;
    if (same(base, upstream)) return edit;
    if (same(base, edit)) return upstream;
    if (isObject(upstream as JsonValue) && isObject(edit as JsonValue)) {
        const b = isObject(base as JsonValue) ? (base as JsonObject) : {};
        const u = upstream as JsonObject;
        const e = edit as JsonObject;
        const merged: JsonObject = {};
        const [baseKeys, upstreamKeys, editKeys] = [Object.keys(b), Object.keys(u), Object.keys(e)];
        const editMoved = !sameOrder(baseKeys, editKeys);
        const upstreamMoved = !sameOrder(baseKeys, upstreamKeys);
        if (editMoved && upstreamMoved && !sameOrder(upstreamKeys, editKeys)) conflicts.push(buildError('SUI-VERSION-MERGE', { path: `${path} (key order)` }));
        // the order of the side that moved keys (the edit's when both or neither did), with the other side's new keys slotted in
        const keys = upstreamMoved && !editMoved ? slotted(upstreamKeys, editKeys) : slotted(editKeys, upstreamKeys);
        for (const key of keys) {
            const value = merge3(ownValue(b, key), ownValue(u, key), ownValue(e, key), `${path}.${key}`, conflicts);
            if (value !== undefined) setOwn(merged, key, value);
        }
        return merged;
    }
    conflicts.push(buildError('SUI-VERSION-MERGE', { path }));
    return edit;
}

/**
 * The three-way merge of a derived part when its base publishes a new version: `base` is the content the edit was
 * derived from, `upstream` the base's new content, `edit` the owner's. What only one side changed is taken; objects
 * merge key by key. Key order is the edit's, with upstream's new keys after their upstream predecessor; when only
 * upstream reordered keys, upstream's order with the edit's new keys slotted in the same way. Where both changed one
 * value differently, or both reordered the same keys differently, the edit is kept and the path listed
 * (`SUI-VERSION-MERGE`, a warning)
 */
export function mergeDerived(base: Readonly<JsonObject>, upstream: Readonly<JsonObject>, edit: Readonly<JsonObject>): { merged: JsonObject; conflicts: BuildError[] } {
    const conflicts: BuildError[] = [];
    const merged = merge3(partContent(base), partContent(upstream), partContent(edit), '$', conflicts);
    return { merged: isObject(merged as JsonValue) ? (merged as JsonObject) : {}, conflicts };
}

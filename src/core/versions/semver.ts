/** What a change does to data written against a part, from most to least: see `versionBump` */
export const VERSION_BUMPS = ['major', 'minor', 'patch', 'none'] as const;

export type VersionBump = (typeof VERSION_BUMPS)[number];

/** A semantic version (semver 2.0.0): precedence ignores `build` */
export interface Version {
    major: number;
    minor: number;
    patch: number;
    /** Pre-release identifiers, empty for a release */
    prerelease: string[];
    /** Build metadata identifiers: a derived version's `<owner>.<n>`, or the first 12 hex of a hash */
    build: string[];
}

const NUMBER = '(0|[1-9]\\d*)';
const IDENTIFIER = '[0-9A-Za-z-]+';
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?(?:\\+(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?$`);

/** The version a text names, or undefined when it is not semver. A numeric pre-release identifier has no leading zero */
export function parseVersion(text: unknown): Version | undefined {
    if (typeof text !== 'string') return undefined;
    const found = VERSION.exec(text);
    if (found === null) return undefined;
    const prerelease = found[4] === undefined ? [] : found[4].split('.');
    if (prerelease.some((id) => /^\d+$/.test(id) && id.length > 1 && id.startsWith('0'))) return undefined;
    const numbers = [found[1], found[2], found[3]].map(Number);
    if (numbers.some((n) => !Number.isSafeInteger(n))) return undefined;
    return { major: numbers[0] as number, minor: numbers[1] as number, patch: numbers[2] as number, prerelease, build: found[5] === undefined ? [] : found[5].split('.') };
}

/** True when the text is a semantic version */
export function isVersion(text: unknown): text is string {
    return parseVersion(text) !== undefined;
}

/** The text of a version */
export function formatVersion(version: Version): string {
    const core = `${version.major}.${version.minor}.${version.patch}`;
    const pre = version.prerelease.length > 0 ? `-${version.prerelease.join('.')}` : '';
    const build = version.build.length > 0 ? `+${version.build.join('.')}` : '';
    return `${core}${pre}${build}`;
}

function compareIdentifiers(a: string, b: string): number {
    const an = /^\d+$/.test(a);
    const bn = /^\d+$/.test(b);
    if (an && bn) return Math.sign(Number(a) - Number(b));
    if (an) return -1;
    if (bn) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Semver precedence: negative, zero or positive. Build metadata counts for nothing, so a derived version ties its base */
export function compareVersions(a: Version, b: Version): number {
    for (const key of ['major', 'minor', 'patch'] as const) {
        if (a[key] !== b[key]) return Math.sign(a[key] - b[key]);
    }
    if (a.prerelease.length === 0 || b.prerelease.length === 0) return Math.sign(b.prerelease.length - a.prerelease.length);
    for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i += 1) {
        const x = a.prerelease[i];
        const y = b.prerelease[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        const order = compareIdentifiers(x, y);
        if (order !== 0) return order;
    }
    return 0;
}

/** The release after `version` for a bump; pre-release and build are dropped. `none` keeps the release */
export function bumpVersion(version: Version, bump: VersionBump): Version {
    const { major, minor, patch } = version;
    switch (bump) {
        case 'major':
            return { major: major + 1, minor: 0, patch: 0, prerelease: [], build: [] };
        case 'minor':
            return { major, minor: minor + 1, patch: 0, prerelease: [], build: [] };
        case 'patch':
            return { major, minor, patch: patch + 1, prerelease: [], build: [] };
        case 'none':
            return { major, minor, patch, prerelease: [...version.prerelease], build: [] };
    }
}

/** An owner in build metadata: a semver identifier that is not only digits after the first edit, such as `rodger` or `o42` */
const BUILD_OWNER = /^[0-9A-Za-z-]+$/;

/**
 * An owner's derived version of `base`: `<base>+<owner>.<n>`, `n` counting the owner's edits from 1. The base's own
 * build metadata is replaced. Throws a `RangeError` for an owner that is not a semver identifier or an `n` below 1
 */
export function derivedVersion(base: Version, owner: string, n: number): Version {
    if (!BUILD_OWNER.test(owner)) throw new RangeError('An owner in a version is letters, digits and dashes');
    if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('A derived version counts from 1');
    return { ...base, prerelease: [...base.prerelease], build: [owner, String(n)] };
}

/** The version of `base` pinned to a hash: `<base>+<first 12 hex of the hash>` */
export function pinnedVersion(base: Version, hash: string): Version {
    const hex = hash.startsWith('sha256:') ? hash.slice('sha256:'.length) : hash;
    if (!/^[0-9a-f]{12,}$/.test(hex)) throw new RangeError('A pinned version needs a sha256 hash');
    return { ...base, prerelease: [...base.prerelease], build: [hex.slice(0, 12)] };
}

/** The owner and edit count of a derived version (`+<owner>.<n>`), or undefined when it is not one */
export function derivedOf(version: Version): { owner: string; n: number } | undefined {
    const [owner, count, ...rest] = version.build;
    if (owner === undefined || count === undefined || rest.length > 0 || !/^[1-9]\d*$/.test(count)) return undefined;
    return { owner, n: Number(count) };
}

/** One comparator of a range: the versions from `low` (inclusive) below `high` (exclusive), or exactly `low` */
interface Bounds {
    low: Version;
    high?: Version;
    exact: boolean;
}

/**
 * The bounds of a range: `*` (any release), an exact version `1.2.3`, `^1.2.3` (compatible: below the next major, or
 * the next minor for `0.x`, or the next patch for `0.0.x`) or `~1.2.3` (below the next minor). Undefined when the text
 * is none of these
 */
function rangeBounds(range: string): Bounds | undefined {
    if (range === '*') return { low: { major: 0, minor: 0, patch: 0, prerelease: [], build: [] }, exact: false };
    const operator = range.startsWith('^') || range.startsWith('~') ? range[0] : '';
    const low = parseVersion(range.slice(operator.length));
    if (low === undefined) return undefined;
    if (operator === '') return { low, exact: true };
    const zero = { prerelease: [], build: [] };
    if (operator === '~') return { low, high: { major: low.major, minor: low.minor + 1, patch: 0, ...zero }, exact: false };
    if (low.major > 0) return { low, high: { major: low.major + 1, minor: 0, patch: 0, ...zero }, exact: false };
    if (low.minor > 0) return { low, high: { major: 0, minor: low.minor + 1, patch: 0, ...zero }, exact: false };
    return { low, high: { major: 0, minor: 0, patch: low.patch + 1, ...zero }, exact: false };
}

/** True when the text is a range `satisfies` reads */
export function isVersionRange(range: unknown): range is string {
    return typeof range === 'string' && rangeBounds(range) !== undefined;
}

/**
 * True when `version` is in `range` (see `rangeBounds`). Build metadata is ignored, so a derived version satisfies what
 * its base does. A pre-release satisfies a range only when the range's own version is a pre-release of the same release
 */
export function satisfies(version: Version, range: string): boolean {
    const bounds = rangeBounds(range);
    if (bounds === undefined) return false;
    const { low } = bounds;
    if (version.prerelease.length > 0) {
        const sameRelease = low.prerelease.length > 0 && low.major === version.major && low.minor === version.minor && low.patch === version.patch;
        if (!sameRelease) return false;
    }
    if (bounds.exact) return compareVersions(version, low) === 0;
    if (compareVersions(version, low) < 0) return false;
    return bounds.high === undefined || compareVersions(version, bounds.high) < 0;
}

/**
 * The highest of `versions` in `range`, or undefined when none is. A base and a version derived from it compare equal
 * (build metadata is ignored); the tie goes to the base
 */
export function maxSatisfying(versions: readonly string[], range: string): string | undefined {
    let best: { text: string; version: Version } | undefined;
    for (const text of versions) {
        const version = parseVersion(text);
        if (version === undefined || !satisfies(version, range)) continue;
        const order = best === undefined ? 1 : compareVersions(version, best.version);
        const baseOverDerived = order === 0 && best !== undefined && best.version.build.length > 0 && version.build.length === 0;
        if (order > 0 || baseOverDerived) best = { text, version };
    }
    return best?.text;
}

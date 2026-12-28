import { MAX_PATH_LENGTH } from './limits.js';

/**
 * The URLs of media records on the `/paths` route (docs/design/statenet-media.md, "Every byte is state"). The host's
 * `load` names the view's instance namespace on `/paths` (`paths.url`) and the read grant the frame appends
 * (`paths.grant`); a `grant` message replaces the grant before it runs out. A record is read at its state path, its
 * `init` and segments joined by the edge: `$.data.docs.records.r1.photo` is `<url>/data/docs/records/r1/photo`. The
 * runtime frame's requests carry no cookie, so a media URL carries the grant as `?g=`
 */

/** The longest read grant the runtime holds, the same bound the server checks (a signed grant token) */
export const MAX_GRANT_LENGTH = 4096;

/** The longest `paths.url` of a `load` */
export const MAX_PATHS_URL_LENGTH = 512;

/** A read grant: two base64url parts joined by a dot, the signed body and its mac */
const GRANT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** One step of a media path: a key or a list index */
const STEP = /^[A-Za-z0-9_-]+$/;

/** The branches that never hold media a reader reaches: the runtime's own state and the authority's */
const PRIVATE_BRANCHES = new Set(['runtime', 'server']);

/** Steps that would reach an object's prototype */
const FORBIDDEN_STEPS = new Set(['__proto__', 'constructor', 'prototype']);

/** Where the view's media records are read, as a `load` gives it */
export interface PathsSource {
    /** The absolute URL of the view's instance namespace on `/paths`, such as `https://host/paths/<owner>/instance/<app>` */
    url: string;
    /** The read grant appended to each media URL; absent where the reader needs none */
    grant?: string;
}

/** Gives the URL of the media record at a resolved state path, or undefined when the runtime cannot read it there */
export type MediaUrl = (path: string) => string | undefined;

/** True when `value` has the shape of a read grant */
export function isGrant(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_GRANT_LENGTH && GRANT.test(value);
}

/** True when `value` is an `http:` or `https:` URL with no credentials, query or fragment */
export function isPathsUrl(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > MAX_PATHS_URL_LENGTH) return false;
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && !value.includes('?') && !value.includes('#');
}

/** True when `value` is a `PathsSource` the runtime takes: only `url` and `grant`, each of its shape */
export function isPathsSource(value: unknown): value is PathsSource {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const entry = value as Record<string, unknown>;
    if (!Object.keys(entry).every((key) => key === 'url' || key === 'grant')) return false;
    return isPathsUrl(entry['url']) && (entry['grant'] === undefined || isGrant(entry['grant']));
}

/**
 * The steps of a state path media may be read or uploaded at, `$` left out; undefined for `$` itself, a path under
 * `$.runtime` or `$.server`, a step that is not letters, digits, `_` and `-` (a list index is plain digits), or one that names a prototype
 */
export function mediaSteps(path: unknown): string[] | undefined {
    if (typeof path !== 'string' || path.length > MAX_PATH_LENGTH || !path.startsWith('$.')) return undefined;
    const steps = path.slice(2).split('.');
    if (!steps.every((step) => STEP.test(step) && !FORBIDDEN_STEPS.has(step)) || PRIVATE_BRANCHES.has(steps[0] as string)) return undefined;
    return steps;
}

/** Where the app's model and texture assets sit in the runtime's state (docs/design/magnetic-market.md) */
const ASSETS_PREFIX = '$.runtime.assets.';

/**
 * The steps of a state path under `$.runtime.assets` (`$.runtime.assets.synty.darkFantasy.wagon.file` gives
 * `synty`, `darkFantasy`, `wagon`, `file`): a record of an asset the page reads from `/assets`, which the runtime opens
 * windows on and the host writes the bytes of. Undefined for any other path
 */
export function assetMediaSteps(path: unknown): string[] | undefined {
    if (typeof path !== 'string' || path.length > MAX_PATH_LENGTH || !path.startsWith(ASSETS_PREFIX)) return undefined;
    const steps = path.slice(ASSETS_PREFIX.length).split('.');
    return steps.every((step) => STEP.test(step) && !FORBIDDEN_STEPS.has(step)) ? steps : undefined;
}

/** True when `path` is a state path media may be read or uploaded at (`mediaSteps`) */
export function isMediaPath(path: unknown): path is string {
    return mediaSteps(path) !== undefined;
}

export interface MediaUrls {
    mediaUrl: MediaUrl;
    /** Sets where media records are read, from a `load`; undefined when the host names none */
    set(source: PathsSource | undefined): void;
    /** Replaces the grant, from a `grant` message; ignored while the runtime knows no paths URL */
    grant(grant: string): void;
}

/** The media URLs of a runtime: the paths URL and the grant the host gave last */
export function createMediaUrls(): MediaUrls {
    let base: string | undefined;
    let current: string | undefined;
    return {
        mediaUrl(path) {
            const steps = mediaSteps(path);
            if (base === undefined || steps === undefined) return undefined;
            return `${base}/${steps.join('/')}${current === undefined ? '' : `?g=${current}`}`;
        },
        set(source) {
            base = source?.url.replace(/\/+$/, '');
            current = source?.grant;
        },
        grant(grant) {
            if (base !== undefined) current = grant;
        }
    };
}

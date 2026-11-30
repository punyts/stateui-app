import { MAX_PATH_LENGTH } from './limits.js';

/**
 * The URLs of stored streams on the `/paths` route (docs/design/statenet-media.md, "Stored media are streams"). The
 * host's `load` names the view's instance namespace on `/paths` (`streams.url`) and the read grant the frame appends
 * (`streams.grant`); a `grant` message replaces the grant before it runs out. A stream is read at the path of the
 * record that holds it: `$.data.docs.records.r1.photo` is `<url>/data/docs/records/r1/photo`. The runtime frame's
 * requests carry no cookie, so a stream URL carries the grant as `?g=`
 */

/** The longest read grant the runtime holds, the same bound the server checks (a signed grant token) */
export const MAX_GRANT_LENGTH = 4096;

/** The longest `streams.url` of a `load` */
export const MAX_STREAMS_URL_LENGTH = 512;

/** A read grant: two base64url parts joined by a dot, the signed body and its mac */
const GRANT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** One step of a stream path: a key or a list index */
const STEP = /^[A-Za-z0-9_-]+$/;

/** The branches whose records are never streams: the runtime's own state and the authority's */
const PRIVATE_BRANCHES = new Set(['runtime', 'server']);

/** Steps that would reach an object's prototype */
const FORBIDDEN_STEPS = new Set(['__proto__', 'constructor', 'prototype']);

/** Where the view's streams are read, as a `load` gives it */
export interface StreamsSource {
    /** The absolute URL of the view's instance namespace on `/paths`, such as `https://host/paths/<owner>/instance/<app>` */
    url: string;
    /** The read grant appended to each stream URL; absent where the reader needs none */
    grant?: string;
}

/** Gives the URL of the stream whose record is at a resolved state path, or undefined when the runtime cannot read it there */
export type StreamUrl = (path: string) => string | undefined;

/** True when `value` has the shape of a read grant */
export function isGrant(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_GRANT_LENGTH && GRANT.test(value);
}

/** True when `value` is an `http:` or `https:` URL with no credentials, query or fragment */
export function isStreamsUrl(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > MAX_STREAMS_URL_LENGTH) return false;
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && !value.includes('?') && !value.includes('#');
}

/** True when `value` is a `StreamsSource` the runtime takes: only `url` and `grant`, each of its shape */
export function isStreamsSource(value: unknown): value is StreamsSource {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const entry = value as Record<string, unknown>;
    if (!Object.keys(entry).every((key) => key === 'url' || key === 'grant')) return false;
    return isStreamsUrl(entry['url']) && (entry['grant'] === undefined || isGrant(entry['grant']));
}

/**
 * The steps of a state path a stream may be read or uploaded at, `$` left out; undefined for `$` itself, a path under
 * `$.runtime` or `$.server`, a step that is not letters, digits, `_` and `-` (a list index is plain digits), or one that names a prototype
 */
export function streamSteps(path: unknown): string[] | undefined {
    if (typeof path !== 'string' || path.length > MAX_PATH_LENGTH || !path.startsWith('$.')) return undefined;
    const steps = path.slice(2).split('.');
    if (!steps.every((step) => STEP.test(step) && !FORBIDDEN_STEPS.has(step)) || PRIVATE_BRANCHES.has(steps[0] as string)) return undefined;
    return steps;
}

/** True when `path` is a state path a stream may be read or uploaded at (`streamSteps`) */
export function isStreamPath(path: unknown): path is string {
    return streamSteps(path) !== undefined;
}

export interface StreamUrls {
    streamUrl: StreamUrl;
    /** Sets where the streams are read, from a `load`; undefined when the host names none */
    set(source: StreamsSource | undefined): void;
    /** Replaces the grant, from a `grant` message; ignored while the runtime knows no streams URL */
    grant(grant: string): void;
}

/** The stream URLs of a runtime: the streams URL and the grant the host gave last */
export function createStreamUrls(): StreamUrls {
    let base: string | undefined;
    let current: string | undefined;
    return {
        streamUrl(path) {
            const steps = streamSteps(path);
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

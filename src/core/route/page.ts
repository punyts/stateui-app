import { EdgeFailure, edgeCall, routeProblem } from '../logic/request.js';
import type { JsonValue } from '../types.js';

/** The most characters a page path `navigate` leaves for may have */
export const MAX_PAGE_PATH = 2048;

/**
 * The host's way to load another page of the app's origin (`navigate` with a `/…` target): the app is left. A host
 * passes one only for an app that is the page itself; an app in a frame or inside another app has none
 */
export type LeaveAdapter = (path: string) => void;

/** True when a `navigate` target names a page of the app's origin (`/apps/{id}`) rather than a screen */
export function isPageTarget(target: unknown): target is string {
    return typeof target === 'string' && target.startsWith('/');
}

/**
 * Why a path is not a page of the app's origin `navigate` may leave for, or undefined when it is: one leading `/`, no
 * backslash or control character, at most `MAX_PAGE_PATH` characters. A query is allowed
 */
export function pagePathProblem(path: string): string | undefined {
    if (path.length > MAX_PAGE_PATH) return `the page path is longer than ${MAX_PAGE_PATH} characters`;
    if (!path.startsWith('/') || path.startsWith('//')) return 'the page path must start with one "/": a page of the app\'s origin, never another host';
    // eslint-disable-next-line no-control-regex
    if (/[\\\u0000-\u001f\u007f]/.test(path)) return 'the page path has a backslash or a control character';
    return undefined;
}

/**
 * The page a literal `navigate` target leaves for: the target is a route of the origin as a request effect's is
 * (`/apps/{id}`, each step unreserved text or a whole `{name}` step), each `{name}` step filled from the params' field
 * of that name, URL-encoded, and the other fields as the query, as a `GET` request effect sends them. The reason when
 * it cannot be made
 */
export function pageHref(target: string, params: JsonValue | undefined): string | { reason: string } {
    const problem = routeProblem(target);
    if (problem !== undefined) return { reason: problem.replace('"route"', 'a page target') };
    try {
        const { path } = edgeCall({ method: 'GET', route: target }, params ?? null);
        const pathProblem = pagePathProblem(path);
        return pathProblem === undefined ? path : { reason: pathProblem };
    } catch (error) {
        if (error instanceof EdgeFailure) return { reason: error.message.replace('the request', 'the params').replace('the route', 'the page') };
        throw error;
    }
}

import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import type { LogicEdgeCall, LogicEffect, RequestMethod } from '../logic/types.js';

/** A literal step of a route: unreserved URL characters, never `.` or `..` alone */
const LITERAL_STEP = /^[A-Za-z0-9._~-]+$/;
/** A step filled from the request: `{name}` */
const FIELD_STEP = /^\{([A-Za-z][A-Za-z0-9_]{0,63})\}$/;

/** The most characters a route may have */
export const MAX_ROUTE_LENGTH = 512;

/** A failure of a request effect's call, with the HTTP status when the route answered */
export class EdgeFailure extends Error {
    constructor(
        message: string,
        readonly status?: number,
        /** The route's answer to the refused call, when it sent one */
        readonly value?: JsonValue
    ) {
        super(message);
    }
}

/** A step as the edge reads it: decoded (when it decodes) and lower-cased */
function stepOf(step: string): string {
    try {
        return decodeURIComponent(step).toLowerCase();
    } catch {
        return step.toLowerCase();
    }
}

/**
 * True for a path of an app's hard IP relay (`/apps/<app>/hardip` and any path under it), however its steps are
 * encoded or cased. Only the browser's own primitives call the relay (`relayPrimitive`): a request effect never
 * does, so one app's logic never posts to another app's relay
 */
export function isRelayPath(path: string): boolean {
    const steps = (path.split(/[?#]/)[0] ?? '').split('/').map(stepOf);
    return steps[0] === '' && steps[1] === 'apps' && steps[3] === 'hardip';
}

/**
 * Why a route is not a path of the browser edge, or undefined when it is: it starts with one `/`, and each step is
 * unreserved URL text (not `.` or `..`) or a whole `{name}` step. No scheme, host, query, fragment or backslash, so a
 * request effect never leaves the page's origin. A route of an app's hard IP relay (`isRelayPath`) is refused
 */
export function routeProblem(route: JsonValue | undefined): string | undefined {
    if (typeof route !== 'string' || route === '') return '"route" must be a path of the browser edge, such as "/apps/{app}/screens"';
    if (route.length > MAX_ROUTE_LENGTH) return `"route" is longer than ${MAX_ROUTE_LENGTH} characters`;
    if (!route.startsWith('/') || route.startsWith('//')) return '"route" must start with one "/": a path relative to the page\'s origin, never another host';
    if (route === '/') return undefined;
    const steps = route.slice(1).split('/');
    for (const step of steps) {
        if (step === '' || step === '.' || step === '..') return '"route" has an empty, "." or ".." step';
        if (!LITERAL_STEP.test(step) && !FIELD_STEP.test(step)) {
            return '"route" steps are letters, digits and "._~-", or a whole "{name}" step filled from the request';
        }
    }
    if (isRelayPath(route)) return '"route" is an app\'s hard IP relay, which only the browser\'s own primitives call';
    return undefined;
}

/** The names of a route's `{name}` steps, in order */
export function routeFields(route: string): string[] {
    return route
        .split('/')
        .map((step) => FIELD_STEP.exec(step)?.[1])
        .filter((name): name is string => name !== undefined);
}

/** A query value as text: text as it is, numbers and booleans as written, anything else as JSON */
function queryText(value: JsonValue): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return JSON.stringify(value);
}

/** True for a method that sends the request's fields as the query rather than a body */
function sendsQuery(method: RequestMethod): boolean {
    return method === 'GET' || method === 'DELETE';
}

/**
 * The call a request effect makes for a request value: the route with each `{name}` step replaced by the request's
 * field of that name (text or a number, URL-encoded), and the other fields as the query (`GET`, `DELETE`; a `null`
 * field is left out) or as the JSON body (the other methods; a request that is not an object is the body as it is).
 * Throws an `EdgeFailure` when a step's field is missing, is not text or a number, or is `.` or `..` (which would
 * resolve out of the route), or when the filled path is an app's hard IP relay (`isRelayPath`)
 */
export function edgeCall(effect: Pick<LogicEffect, 'method' | 'route'>, request: JsonValue): LogicEdgeCall {
    const method = effect.method ?? 'GET';
    const route = effect.route ?? '/';
    const fields: JsonObject | undefined = isObject(request) ? { ...request } : undefined;
    const path = route
        .split('/')
        .map((step) => {
            const name = FIELD_STEP.exec(step)?.[1];
            if (name === undefined) return step;
            const value = fields?.[name];
            if (!(typeof value === 'string' && value !== '') && !(typeof value === 'number' && Number.isFinite(value))) {
                throw new EdgeFailure(`the request has no text or number field "${name}" for the route`);
            }
            // A filled step of . or .. would resolve out of the route, to another path of the origin
            if (value === '.' || value === '..') throw new EdgeFailure(`the request's field "${name}" is "." or "..", which would leave the route`);
            delete (fields as JsonObject)[name];
            return encodeURIComponent(String(value));
        })
        .join('/');
    if (isRelayPath(path)) throw new EdgeFailure('the route is an app\'s hard IP relay, which a request effect never calls');
    if (sendsQuery(method)) {
        const query = new URLSearchParams();
        for (const [name, value] of Object.entries(fields ?? {})) {
            if (value !== null) query.set(name, queryText(value));
        }
        const text = query.toString();
        return { method, path: text === '' ? path : `${path}?${text}` };
    }
    return { method, path, body: fields ?? request };
}

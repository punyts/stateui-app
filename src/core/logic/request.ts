import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import type { LogicEdgeAnswer, LogicEdgeCall, LogicEffect, LogicEffectAnswer, RequestMethod } from './types.js';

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
        readonly status?: number
    ) {
        super(message);
    }
}

/**
 * Why a route is not a path of the browser edge, or undefined when it is: it starts with one `/`, and each step is
 * unreserved URL text (not `.` or `..`) or a whole `{name}` step. No scheme, host, query, fragment or backslash, so a
 * request effect never leaves the page's origin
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
 * resolve out of the route)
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

/** The reason a failed answer gives: its body's `message` or `error` text, else its status */
function failureReason(answer: LogicEdgeAnswer): string {
    const body = answer.value;
    if (isObject(body)) {
        for (const key of ['message', 'error']) {
            const text = body[key];
            if (typeof text === 'string' && text !== '') return text;
        }
    }
    return `the route answered ${answer.status}`;
}

/**
 * The effect answer of a route's answer. A status outside 200–299 throws an `EdgeFailure` with the body's `message` or
 * `error` text and the status. An effect with `records` or `window` takes a body `{ first?, records, total? }` as
 * records; any other body is the answer's `value`
 */
export function edgeAnswer(effect: Pick<LogicEffect, 'records' | 'window'>, answer: LogicEdgeAnswer): LogicEffectAnswer {
    if (!Number.isInteger(answer.status) || answer.status < 200 || answer.status > 299) throw new EdgeFailure(failureReason(answer), answer.status);
    const body = answer.value;
    if ((effect.records !== undefined || effect.window !== undefined) && isObject(body) && Array.isArray(body['records'])) {
        return {
            records: body['records'],
            ...(typeof body['first'] === 'number' ? { first: body['first'] } : {}),
            ...(typeof body['total'] === 'number' ? { total: body['total'] } : {})
        };
    }
    return body === undefined ? {} : { value: body };
}

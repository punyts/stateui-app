import { APP_PAGE, CallRefused, type Endpoint, type HttpCall, type HttpConnection, type MediaBody } from './types.js';

/** A `{param}` template filled from the params; a missing one is an error the app's owner can read */
export function fill(template: string, params: Readonly<Record<string, unknown>>, encode: (value: string) => string = (value) => value): string {
    if (template.includes(`{${APP_PAGE}}`)) return fillPage(template, params, encode);
    return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_mark, name: string) => {
        const value = params[name];
        if (value === undefined || value === null || typeof value === 'object') throw new CallRefused(`The request has no param "${name}".`);
        return encode(String(value));
    });
}

/**
 * A value that starts with `{app.page}`: the running app's page (the request's `APP_PAGE` param, which only the edge
 * sets), then the rest filled, which must stay on that page: `/screens/<name>`, a query or nothing
 */
function fillPage(template: string, params: Readonly<Record<string, unknown>>, encode: (value: string) => string): string {
    const mark = `{${APP_PAGE}}`;
    const page = params[APP_PAGE];
    if (typeof page !== 'string') throw new CallRefused(`Only an app that runs has a page to come back to: ${mark} is filled when an app calls.`);
    if (!template.startsWith(mark) || template.indexOf(mark, 1) >= 0) throw new CallRefused(`${mark} starts a value, once.`);
    const rest = fill(template.slice(mark.length), params, encode);
    const base = new URL(page);
    let url: URL | undefined;
    try {
        url = new URL(page + rest);
    } catch {
        url = undefined;
    }
    if (url === undefined || !/^([/?#]|$)/.test(rest) || url.origin !== base.origin || !(url.pathname === base.pathname || url.pathname.startsWith(`${base.pathname}/`))) {
        throw new CallRefused(`What follows ${mark} stays on the app's page: /screens/<name>, a query or nothing.`);
    }
    return url.href;
}

/** A body template filled: a string that is one `{param}` becomes the param's own value, other strings are filled */
export function fillBody(template: unknown, params: Readonly<Record<string, unknown>>): unknown {
    if (typeof template === 'string') {
        const whole = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(template);
        if (whole !== null) {
            const value = params[whole[1] as string];
            if (value === undefined) throw new CallRefused(`The request has no param "${whole[1]}".`);
            return value;
        }
        return fill(template, params);
    }
    if (Array.isArray(template)) return template.map((item) => fillBody(item, params));
    if (template !== null && typeof template === 'object') return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillBody(value, params)]));
    return template;
}

/** The URL of an endpoint's call: the base URL, the path with its params, the query with its params */
export function urlOf(connection: Pick<HttpConnection, 'baseUrl'>, endpoint: Endpoint, params: Readonly<Record<string, unknown>>): URL {
    const base = new URL(connection.baseUrl);
    // A param of `.` or `..` would climb out of the endpoint's path (encoding leaves dots as they are): refused
    const path = fill(endpoint.path, params, (value) => {
        const encoded = encodeURIComponent(value);
        if (/^\.{1,2}$/.test(encoded)) throw new CallRefused('A path param may not be . or ..');
        return encoded;
    });
    const basePath = base.pathname.replace(/\/+$/, '');
    const url = new URL(base.origin + basePath + path + base.search);
    if (url.origin !== base.origin) throw new CallRefused('An endpoint may only call its connection\'s own host.');
    if (basePath !== '' && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) throw new CallRefused('An endpoint may only call under its connection\'s base path.');
    for (const [key, value] of Object.entries(endpoint.query ?? {})) url.searchParams.set(key, fill(value, params));
    return url;
}

/**
 * A connection's secrets as a call reads them, by name: the values live on the edge, which hands them over only to
 * fill the call it makes. `key` is the connection's key, also `{secret.key}`; `bearer` an OAuth access token
 */
export interface CallSecrets {
    readonly key?: string;
    readonly bearer?: string;
    named(name: string): string | undefined;
}

/** No secrets: what the browser has for a direct endpoint */
export const NO_SECRETS: CallSecrets = { named: () => undefined };

/** The secret names a template uses (`{secret.<name>}`) */
export const secretNames = (template: string): string[] => [...template.matchAll(/\{secret\.([A-Za-z0-9_-]+)\}/g)].map((match) => match[1] as string);

/** A header value filled: `{param}` from the params, `{secret.<name>}` from the connection's named secrets */
export function fillHeader(template: string, params: Readonly<Record<string, unknown>>, secrets: CallSecrets, connection: Pick<HttpConnection, 'name'>): string {
    const withSecrets = template.replace(/\{secret\.([A-Za-z0-9_-]+)\}/g, (_mark, name: string) => {
        const value = name === 'key' ? secrets.key : secrets.named(name);
        if (value === undefined) throw new CallRefused(`The connection "${connection.name}" has no secret "${name}" yet.`);
        // A secret's braces must not be read as a param
        return value.replace(/[{}]/g, (brace) => (brace === '{' ? '\u0000' : '\u0001'));
    });
    return fill(withSecrets, params).replace(/\u0000/g, '{').replace(/\u0001/g, '}');
}

/**
 * The workspace's media store as a call sees it: the bytes of a media record a dataset holds, for a media body, and an
 * answer's bytes kept as a media record, for a media answer
 */
export interface MediaAccess {
    /** The bytes and type of the media record at `field` of the record `key` of `dataset`; undefined when there is none */
    file(place: MediaBody): Promise<{ readonly bytes: Uint8Array; readonly type: string } | undefined>;
    /** Keeps bytes in the media store: their media record, or why it was refused (a type it does not take, the quota) */
    keep(name: string, bytes: Uint8Array): Promise<Record<string, unknown> | string>;
}

/** A media body's bytes: the file its place names, the key filled from the params */
async function mediaBodyOf(body: MediaBody, params: Readonly<Record<string, unknown>>, media: MediaAccess | undefined): Promise<{ readonly body: Uint8Array; readonly type: string }> {
    if (media === undefined) throw new CallRefused('This node cannot send a stored file.');
    const key = fill(body.key, params);
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(key)) throw new CallRefused('The key of the file to send is not a record key.');
    const file = await media.file({ dataset: body.dataset, key, field: body.field });
    if (file === undefined) throw new CallRefused(`There is no file at ${body.dataset}.${key}.${body.field}.`);
    return { body: file.bytes, type: file.type };
}

/** The body of a call, by the endpoint's kind, and the content type it goes with */
export async function bodyOf(endpoint: Endpoint, params: Readonly<Record<string, unknown>>, media: MediaAccess | undefined): Promise<{ readonly body: string | Uint8Array; readonly type: string } | undefined> {
    if (endpoint.body === undefined) return undefined;
    const kind = endpoint.bodyKind ?? 'json';
    if (kind === 'media') return mediaBodyOf(endpoint.body as MediaBody, params, media);
    if (kind === 'text') return { body: fill(typeof endpoint.body === 'string' ? endpoint.body : JSON.stringify(endpoint.body), params), type: 'text/plain; charset=utf-8' };
    const filled = fillBody(endpoint.body, params);
    if (kind === 'form') {
        if (filled === null || typeof filled !== 'object' || Array.isArray(filled)) throw new CallRefused('A form body is an object of fields.');
        const form = new URLSearchParams();
        for (const [key, value] of Object.entries(filled as Record<string, unknown>)) if (value !== undefined && value !== null) form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
        return { body: form.toString(), type: 'application/x-www-form-urlencoded' };
    }
    return { body: JSON.stringify(filled), type: 'application/json' };
}

/** Which page of an endpoint a call reads: `at` replaces the URL (a `Link` header's next page), `query` adds the page's params */
export interface PageAt {
    readonly at?: URL;
    readonly query?: Readonly<Record<string, string>>;
}

/**
 * One call of an endpoint, ready for a transport: its URL, its headers (the connection's, then the endpoint's, each
 * filled, then the sign-in: the key in its header or query, or the bearer token) and its body. A missing param or
 * secret is refused here, before anything goes out
 */
export async function prepareCall(
    connection: HttpConnection,
    endpoint: Endpoint,
    params: Readonly<Record<string, unknown>>,
    secrets: CallSecrets,
    options: { readonly media?: MediaAccess; readonly page?: PageAt } = {}
): Promise<HttpCall> {
    const url = options.page?.at ?? urlOf(connection, endpoint, params);
    for (const [key, value] of Object.entries(options.page?.query ?? {})) url.searchParams.set(key, value);
    const headers: Record<string, string> = {};
    for (const [name, template] of Object.entries({ ...connection.headers, ...endpoint.headers })) headers[name] = fillHeader(template, params, secrets, connection);
    const auth = connection.auth;
    if (auth.kind === 'key') {
        if (secrets.key === undefined) throw new CallRefused(`The connection "${connection.name}" has no key yet.`);
        if (auth.in === 'header') headers[auth.name] = (auth.prefix ?? '') + secrets.key;
        else url.searchParams.set(auth.name, secrets.key);
    } else if (auth.kind === 'oauth-client' || auth.kind === 'oauth-code') {
        if (secrets.bearer === undefined) throw new CallRefused(`The connection "${connection.name}" is not signed in.`);
        headers['Authorization'] = `Bearer ${secrets.bearer}`;
    }
    const body = await bodyOf(endpoint, params, options.media);
    if (body !== undefined) headers['Content-Type'] = body.type;
    return { method: endpoint.method, url: url.toString(), headers, ...(body !== undefined && { body: body.body }) };
}

/** The secrets an endpoint's call would read: its connection's sign-in and every `{secret.<name>}` of their headers */
export function secretsUsed(connection: Pick<HttpConnection, 'auth' | 'headers'>, endpoint: Endpoint): string[] {
    const names = new Set<string>();
    if (connection.auth.kind !== 'none') names.add(connection.auth.kind === 'key' ? 'key' : 'oauth');
    for (const template of Object.values({ ...connection.headers, ...endpoint.headers })) for (const name of secretNames(template)) names.add(name);
    return [...names];
}

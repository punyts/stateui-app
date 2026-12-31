import { buildError } from '../../errors/buildError.js';
import type { ErrorCode } from '../../errors/catalog.js';
import type { ErrorDetails } from '../../errors/types.js';
import type { SignedRequest } from '../crypto/signatures.js';

/** How a connection signs in to its API; the secret parts are kept apart, on the edge */
export type ConnectionAuth =
    | { readonly kind: 'none' }
    /** A static key, in a header (such as Authorization with a "Bearer " prefix, or X-API-Key) or in the query */
    | { readonly kind: 'key'; readonly in: 'header' | 'query'; readonly name: string; readonly prefix?: string }
    /** OAuth 2 client credentials: the edge gets a token with the client id and secret */
    | { readonly kind: 'oauth-client'; readonly tokenUrl: string; readonly clientId: string; readonly scope?: string }
    /** OAuth 2 authorization code with refresh: someone signs in at the provider once, with Connect */
    | { readonly kind: 'oauth-code'; readonly authorizeUrl: string; readonly tokenUrl: string; readonly clientId: string; readonly scope?: string };

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type Method = (typeof METHODS)[number];

/**
 * How an endpoint's body is sent: JSON, form-encoded (the body template is an object of fields), text (a string
 * template), or media: the bytes of a stored file, the body naming where it is (`MediaBody`)
 */
export const BODY_KINDS = ['json', 'form', 'text', 'media'] as const;
export type BodyKind = (typeof BODY_KINDS)[number];

/**
 * How an endpoint's answer is read: JSON (the default; text that is not JSON stays text), text, CSV (records by its
 * header row), or media: the bytes are stored in the workspace's media store and the value is `{ media }`
 */
export const ANSWER_KINDS = ['json', 'text', 'csv', 'media'] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** How an endpoint's records come in pages */
export const PAGE_KINDS = ['cursor', 'page', 'offset', 'link'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** The most pages one call reads, whatever an endpoint asks */
export const MAX_PAGES = 20;

/**
 * An endpoint's pages, read in one call until the last page or `max` pages:
 * - `cursor`: the answer's `next` (a dotted path) is sent as the query param `param` of the next call; none ends it;
 * - `page`: `param` counts pages from `start` (default 1); a page with no records ends it;
 * - `offset`: `param` is the number of records read so far; a page with no records ends it;
 * - `link`: the next page is the `Link` header's `rel="next"`, on the connection's own host
 */
export interface Paging {
    readonly kind: PageKind;
    /** The query param that carries the cursor, page or offset (not for link) */
    readonly param?: string;
    /** cursor: where the next cursor is in the answer, as a dotted path */
    readonly next?: string;
    /** page: the first page's number; default 1 */
    readonly start?: number;
    /** At most this many pages a call; default 5, never above `MAX_PAGES` */
    readonly max?: number;
}

/**
 * Where a media body's file is: the field `field` of the record `key` (filled from the params) of the workspace's
 * dataset `dataset`, a media record
 */
export interface MediaBody {
    readonly dataset: string;
    readonly key: string;
    readonly field: string;
}

/**
 * An endpoint read as a feed: each run follows the pages from the saved cursor, writes each item into the dataset
 * `into` keyed by its provider id, and saves the new cursor only after every record landed
 */
export interface EndpointSync {
    /** Where the next cursor is in each answer, as a dotted path; none (or an empty one) ends the run */
    readonly cursor: string;
    /** The query param the saved cursor is sent in; default `cursor` */
    readonly param?: string;
    /** Where the items are in each answer, as a dotted path */
    readonly items: string;
    /** The field of an item holding its provider id, which keys its record */
    readonly key: string;
    /** The workspace dataset the records go to */
    readonly into: string;
    /** Each item mapped before it is written: field name to an expression over the item */
    readonly map?: Readonly<Record<string, string>>;
    /** When it runs: a cron text that runs at most once each 5 minutes; absent, it runs only when nudged */
    readonly every?: string;
}

/**
 * One call a connection offers apps, by name: `{param}` in the path, query values, header values and body strings is
 * filled from the request's params; `{secret.<name>}` in a header value is a named secret of the connection, which the
 * app never sees
 */
export interface Endpoint {
    readonly name: string;
    readonly method: Method;
    /** From the base URL's path on, such as /forecast/{city} */
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    /** Headers of this endpoint, over the connection's */
    readonly headers?: Readonly<Record<string, string>>;
    /** A body for POST, PUT and PATCH: JSON by default */
    readonly body?: unknown;
    readonly bodyKind?: BodyKind;
    readonly answer?: AnswerKind;
    /** Where the records are in the answer, as a dotted path (`data.items`); the answer is the value without one */
    readonly records?: string;
    /** Each record of the answer mapped: field name to an expression over the item (`$.name`) */
    readonly map?: Readonly<Record<string, string>>;
    readonly pages?: Paging;
    /**
     * Where a page of the provider is in the answer (a dotted path, such as `url` of a hosted checkout): the effect's
     * value gets `leave`, a path of the edge that sends the person there, which the app navigates to
     */
    readonly leave?: string;
    /** Read as a feed into a dataset */
    readonly sync?: EndpointSync;
    /**
     * The browser calls it itself, with `fetch`, instead of relaying to the edge. Off by default; refused on an endpoint
     * that uses a secret (`directProblems`)
     */
    readonly direct?: boolean;
}

/** What a connection is to the core: where it calls, how it signs in, its headers and endpoints */
export interface HttpConnection {
    readonly name: string;
    readonly baseUrl: string;
    readonly auth: ConnectionAuth;
    /** Headers every endpoint sends; `{secret.<name>}` is a named secret */
    readonly headers?: Readonly<Record<string, string>>;
    readonly endpoints: readonly Endpoint[];
}


/**
 * What a hook answers its sender at once, such as TwiML: `body` is a text with `{{ }}` expressions over `$.body` (the
 * request's form or JSON fields), `$.headers` (only the headers `headers` names, lower-cased) and each record `reads`
 * names (`$.<name>`, the record of `key`, an expression over the same, in `dataset`). Each value is escaped for the
 * content type (XML, HTML, JSON); it is computed from what is stored, never by logic
 */
export interface HookReplyTemplate {
    readonly contentType: string;
    readonly body: string;
    readonly headers?: readonly string[];
    readonly reads?: Readonly<Record<string, { readonly dataset: string; readonly key: string }>>;
}

/**
 * The page of the running app, `https://<host>/apps/<id>`, which a body or query value may start with
 * (`{app.page}/screens/{screen}`): where a provider sends the person back. What follows it stays on that page
 */
export const APP_PAGE = 'app.page';

/** The `{param}` names in a template; `{secret.<name>}` is not a param */
export function templateNames(template: string): string[] {
    return [...template.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1] as string).filter((name) => !name.startsWith('secret.') && name !== APP_PAGE);
}

/** What a refusal carries beside its code: the names, paths and limits its message names, and the API's answer status */
export interface RefusalDetails extends ErrorDetails {
    /** The status the API answered, when the refusal is about it: shown to the person, never in the message */
    readonly status?: number;
}

/**
 * A call refused before it went out, or an answer that broke a limit. Its message is the catalog's template for
 * `code` (`buildError`), filled with names, paths and limits, never values, so it is safe to show and to log.
 * `status` keeps the API's answer status for the person to see
 */
export class CallRefused extends Error {
    readonly code: ErrorCode;
    readonly status?: number;

    constructor(code: ErrorCode, details: RefusalDetails = {}) {
        super(buildError(code, details).message);
        this.name = 'CallRefused';
        this.code = code;
        if (details.status !== undefined) this.status = details.status;
    }

    /** What a route shows of the refusal: its code, message and the API's status, when there is one */
    shown(): { readonly code: ErrorCode; readonly message: string; readonly status?: number } {
        return { code: this.code, message: this.message, ...(this.status !== undefined && { status: this.status }) };
    }
}

/** One call out, as a transport sends it: the URL already checked by the core */
export interface HttpCall {
    readonly method: string;
    readonly url: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string | Uint8Array;
    /** Milliseconds before the call is given up; default `CALL_TIMEOUT_MS`. A streamed call counts it until the answer starts */
    readonly timeoutMs?: number;
    /** The most bytes of the answer read; default `MAX_ANSWER_BYTES`. Not for a streamed call */
    readonly maxBytes?: number;
    /** The answer's body is handed over as it comes (`HttpAnswer.chunks`), unread */
    readonly stream?: boolean;
    /** What the call may reach beyond the public internet over https: a test or a server on loopback */
    readonly reach?: AddressRules;
}

/** What a call answers. A redirect is answered as it is (3xx and its `location`): the core decides whether to follow it */
export interface HttpAnswer {
    readonly status: number;
    readonly contentType: string;
    /** The body as text; empty for a streamed call */
    readonly body: string;
    /** The body as bytes, for audio and other binary answers */
    readonly bytes?: Uint8Array;
    /** The answer's headers, lower-cased, each joined with commas */
    readonly headers: Readonly<Record<string, string>>;
    /** A streamed call's body, as it comes */
    readonly chunks?: AsyncIterable<Uint8Array>;
}

/**
 * A node's way out: sends one call and answers. The edge's resolves the host, refuses a private address and pins the
 * connection to the checked one; the browser's is `fetch`. It holds no policy: URL rules, retries, pages and mapping
 * are the core's
 */
export interface HttpTransport {
    send(call: HttpCall, signal?: AbortSignal): Promise<HttpAnswer>;
}

/**
 * A node's way in: takes requests posted to its hooks and hands each, read up to the limit, to `take`, which answers
 * the status, content type and body to send back. The edge's serves `/hooks/<id>`
 */
export interface HttpListener {
    listen(take: (hook: string, request: SignedRequest | 'too-large') => Promise<HookAnswer>): void;
}

/** What a hook answers its sender */
export interface HookAnswer {
    readonly status: number;
    readonly contentType: string;
    readonly body: string;
    readonly headers?: Readonly<Record<string, string>>;
}

/** What a call may reach beyond https on the public internet: tests and a development server on loopback */
export interface AddressRules {
    readonly allowHttp?: boolean;
    readonly allowPrivate?: boolean;
}

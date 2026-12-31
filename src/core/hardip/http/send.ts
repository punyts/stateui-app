import { refuseRedirect } from './address.js';
import { answersRecords, pageRecords, pageValue } from './answer.js';
import { valueAt } from './mapping.js';
import type { PageAt } from './request.js';
import { CallRefused, MAX_PAGES, type Endpoint, type HttpAnswer } from './types.js';

/** Methods a retry may send again: they change nothing more the second time */
const IDEMPOTENT = /* @__PURE__ */ new Set(['GET', 'PUT', 'DELETE']);
/** How many times an idempotent call is tried at most, and the longest wait between tries */
export const MAX_TRIES = 3;
export const MAX_RETRY_WAIT_MS = 10_000;
/** The wait before the first retry, doubled for each after it */
const BACKOFF_MS = 500;

/** How a call waits between tries: a timer, or a test's own clock */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;
const sleep: Sleep = (ms, signal) =>
    new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new CallRefused('SUI-HTTP-REPLACED'));
        }, { once: true });
    });

/** The wait a `Retry-After` header asks for, in ms: seconds or an HTTP date; undefined without one */
export function retryAfterMs(value: string | undefined, now = Date.now()): number | undefined {
    if (value === undefined || value.trim() === '') return undefined;
    if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/**
 * Sends a call, and sends an idempotent one (GET, PUT, DELETE) again on 429 or a 5xx: after 0.5 s, then 1 s, or after
 * what `Retry-After` asks; at most `MAX_TRIES` tries. An answer that asks for a longer wait than `MAX_RETRY_WAIT_MS`
 * is given back as it is
 */
export async function withRetry(method: string, send: () => Promise<HttpAnswer>, options: { readonly sleep?: Sleep; readonly signal?: AbortSignal } = {}): Promise<HttpAnswer> {
    let answer = await send();
    for (let tried = 1; tried < MAX_TRIES && IDEMPOTENT.has(method) && (answer.status === 429 || answer.status >= 500); tried++) {
        const wait = retryAfterMs(answer.headers['retry-after']) ?? BACKOFF_MS * 2 ** (tried - 1);
        if (wait > MAX_RETRY_WAIT_MS) return answer;
        await (options.sleep ?? sleep)(wait, options.signal);
        answer = await send();
    }
    return answer;
}

/** The next page of a `Link` header (`<url>; rel="next"`), when there is one */
export function nextLink(header: string | undefined): string | undefined {
    for (const part of (header ?? '').split(/,(?=\s*<)/)) {
        const match = /<([^>]*)>\s*;(.*)$/.exec(part.trim());
        if (match !== null && /rel="?([^";]*\s)?next(\s[^";]*)?"?/i.test(match[2] as string)) return match[1];
    }
    return undefined;
}

/**
 * Reads an endpoint's pages with `call` (one page each, with its retries): one call without `pages`, else page after
 * page until the last or the endpoint's `max` (at most `MAX_PAGES`), by its kind: `link` (the `Link` header's next, on
 * the connection's host only), `cursor` (the answer's `next`), `page` and `offset` (until a page has no records). A
 * redirect is refused
 */
export async function readPages(endpoint: Endpoint, baseUrl: string, call: (page: PageAt) => Promise<HttpAnswer>): Promise<HttpAnswer[]> {
    const first = refuseRedirect(await call({}));
    const paging = endpoint.pages;
    if (paging === undefined) return [first];
    const max = Math.min(Math.max(1, paging.max ?? 5), MAX_PAGES);
    const answers = [first];
    let read = 0;
    let pageNumber = paging.start ?? 1;
    let last = first;
    while (answers.length < max) {
        const value = pageValue(endpoint, last);
        const records = answersRecords(endpoint) ? pageRecords(endpoint, value) : [];
        read += records.length;
        let next: PageAt | undefined;
        if (paging.kind === 'link') {
            const link = nextLink(last.headers['link']);
            if (link === undefined) break;
            const at = new URL(link, baseUrl);
            if (at.origin !== new URL(baseUrl).origin) throw new CallRefused('SUI-HTTP-SCOPE', { reason: 'a next page on another host is not read' });
            next = { at };
        } else if (paging.kind === 'cursor') {
            const cursor = valueAt(value, paging.next);
            if (cursor === undefined || cursor === null || cursor === '' || cursor === false) break;
            next = { query: { [paging.param ?? 'cursor']: String(cursor) } };
        } else {
            if (records.length === 0) break;
            pageNumber += 1;
            next = { query: { [paging.param ?? (paging.kind === 'page' ? 'page' : 'offset')]: String(paging.kind === 'page' ? pageNumber : read) } };
        }
        last = refuseRedirect(await call(next));
        if (last.status < 200 || last.status >= 300) throw new CallRefused('SUI-HTTP-STATUS', { status: last.status });
        answers.push(last);
    }
    // A page or offset that came back empty is the end: it adds no records
    return answers;
}

/** The longest redirect chain `followRedirects` follows */
export const MAX_REDIRECTS = 5;

/**
 * Sends a GET and follows its redirects, each next URL checked by `check` before it is called (it throws to refuse),
 * at most `MAX_REDIRECTS`: for a caller that reads a document from a URL a person gave, such as a provider's metadata.
 * A connection's calls never follow redirects
 */
export async function followRedirects(url: string, send: (url: string) => Promise<HttpAnswer>, check: (url: string) => void): Promise<{ readonly url: string; readonly answer: HttpAnswer }> {
    let at = url;
    for (let hop = 0; ; hop++) {
        check(at);
        const answer = await send(at);
        const location = answer.headers['location'];
        if (answer.status < 300 || answer.status >= 400 || location === undefined) return { url: at, answer };
        if (hop >= MAX_REDIRECTS) throw new CallRefused('SUI-HTTP-REDIRECT', { reason: `the address redirected more than ${MAX_REDIRECTS} times` });
        at = new URL(location, at).href;
    }
}

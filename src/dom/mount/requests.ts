import type { JsonValue } from '../../core/types.js';
import type { LogicBrowserAdapter, LogicEdgeAnswer, LogicRequestAdapter } from '../../core/logic/index.js';
import type { LeaveAdapter } from '../../core/route/index.js';

/** The most bytes of a response body a request effect reads; a longer body is answered without a value */
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024;

/** The body's JSON, or undefined when it is empty or not JSON */
function bodyJson(text: string): JsonValue | undefined {
    if (text === '') return undefined;
    try {
        return JSON.parse(text) as JsonValue;
    } catch {
        return undefined;
    }
}

/**
 * The response body as text when it is at most `limit` bytes, else undefined: a `Content-Length` above the limit is
 * not read at all, and the stream is cancelled as soon as more bytes than the limit have come
 */
export async function boundedText(response: Response, limit = MAX_ANSWER_BYTES): Promise<string | undefined> {
    const length = Number(response.headers.get('Content-Length') ?? NaN);
    if (Number.isFinite(length) && length > limit) {
        await response.body?.cancel().catch(() => undefined);
        return undefined;
    }
    if (response.body === null) return '';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) {
            await reader.cancel().catch(() => undefined);
            return undefined;
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
}

/**
 * Reads a stream of events (`text/event-stream`) to its end, handing each event's data, as JSON, to `heard`. A comment
 * line, a field other than `data` and data that is not JSON are passed over; an event longer than `limit` bytes
 * cancels the stream and fails the read
 */
export async function readEvents(response: Response, heard: (event: JsonValue) => void, limit = MAX_ANSWER_BYTES): Promise<void> {
    if (response.body === null) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    const dispatch = (block: string): void => {
        const data = block
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5));
        if (data.length === 0) return;
        const value = bodyJson(data.join('\n'));
        if (value !== undefined) heard(value);
    };
    for (;;) {
        const { done, value } = await reader.read();
        pending += decoder.decode(value, { stream: !done }).replace(/\r\n?/g, '\n');
        let end = pending.indexOf('\n\n');
        while (end >= 0) {
            dispatch(pending.slice(0, end));
            pending = pending.slice(end + 2);
            end = pending.indexOf('\n\n');
        }
        if (pending.length > limit) {
            await reader.cancel().catch(() => undefined);
            throw new Error('an event of the stream is too long');
        }
        if (done) break;
    }
    dispatch(pending);
}

/**
 * The request adapter of a page (`MountOptions.request`): a request effect's call goes to `origin` (the page's own, the
 * browser edge) with `fetch`, the page's cookies (`credentials: 'same-origin'`), `Accept: application/json` and a JSON
 * body. It answers with the status and the body's JSON; a body that is empty, not JSON or longer than
 * `MAX_ANSWER_BYTES` bytes (by `Content-Length`, else counted while it is read) gives no value. A call whose path
 * would leave the origin is refused before it is made, and a redirect fails the call (`redirect: 'error'`). A streaming
 * read asks for `text/event-stream` and, when the route answers one, hands each event to `heard` (`readEvents`) and
 * answers with the status once it ends
 */
export function fetchRequests(origin: string): LogicRequestAdapter {
    const base = new URL(origin);
    return async (call, signal, heard): Promise<LogicEdgeAnswer> => {
        const url = new URL(call.path, base);
        if (url.origin !== base.origin) throw new Error('the route leaves the page\'s origin');
        const streaming = call.stream === true && heard !== undefined;
        const headers: Record<string, string> = { Accept: streaming ? 'text/event-stream' : 'application/json' };
        if (call.body !== undefined) headers['Content-Type'] = 'application/json';
        const response = await fetch(url, {
            method: call.method,
            headers,
            credentials: 'same-origin',
            redirect: 'error',
            signal,
            ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) })
        });
        if (streaming && response.ok && (response.headers.get('Content-Type') ?? '').startsWith('text/event-stream')) {
            await readEvents(response, heard);
            return { status: response.status };
        }
        const text = await boundedText(response);
        const value = text === undefined ? undefined : bodyJson(text);
        return { status: response.status, ...(value === undefined ? {} : { value }) };
    };
}

/** A request adapter that makes no call: a runtime frame, whose origin is not the browser edge's, until its host gives one */
export function noRequests(reason: string): LogicRequestAdapter {
    return () => Promise.reject(new Error(reason));
}

/**
 * The request adapter of an app mounted `embedded` (inside another app, or framed) when its host gives none: it calls
 * no route, so an app inside another never calls the browser edge with the viewer's cookies unless its host says so
 */
export const EMBEDDED_REQUESTS = noRequests('an app inside another calls no route until its host gives a request adapter');

/** The request adapter of the page `host` is in: `fetchRequests` of its origin, or none outside a window */
export function pageRequests(host: Element): LogicRequestAdapter {
    const href = host.ownerDocument.defaultView?.location.href;
    return href === undefined ? noRequests('the app is not in a window, so no route can be called') : fetchRequests(href);
}

/**
 * A leave adapter (`MountOptions.leave`) that loads a page of the window `host` is in, only on that window's origin; none
 * outside a window
 */
export function pageLeave(host: Element): LeaveAdapter | undefined {
    const view = host.ownerDocument.defaultView;
    if (view === null) return undefined;
    return (path) => {
        const url = new URL(path, view.location.href);
        if (url.origin === view.location.origin) view.location.assign(url.href);
    };
}

/** A leave adapter (`MountOptions.open`) that opens a page of the window `host` is in, in a new tab, only on that window's origin */
export function pageOpen(host: Element): LeaveAdapter | undefined {
    const view = host.ownerDocument.defaultView;
    if (view === null) return undefined;
    return (path) => {
        const url = new URL(path, view.location.href);
        if (url.origin === view.location.origin) view.open(url.href, '_blank', 'noopener');
    };
}

/** Where a browser effect's kept values are, in the window's `localStorage`: this prefix, then the request's key */
export const KEPT_PREFIX = 'stateui.kept.';

/** The most characters of a kept key */
export const MAX_KEPT_KEY = 200;

/**
 * The browser adapter (`MountOptions.browser`) of the window `host` is in: the clipboard of its navigator, and values
 * kept in its `localStorage` (`KEPT_PREFIX` before each key); a value kept that is not JSON is none. Outside a window
 * every browser effect fails
 */
export function pageBrowser(host: Element): LogicBrowserAdapter {
    const view = host.ownerDocument.defaultView;
    return async (kind, request) => {
        if (view === null) throw new Error('no window');
        const asked = request !== null && typeof request === 'object' && !Array.isArray(request) ? request : {};
        if (kind === 'clipboard') {
            const text = asked['text'];
            if (typeof text !== 'string') throw new Error('no "text"');
            await view.navigator.clipboard.writeText(text);
            return { value: true };
        }
        const key = asked['key'];
        if (typeof key !== 'string' || key === '' || key.length > MAX_KEPT_KEY) throw new Error('no "key", or too long');
        if (Object.hasOwn(asked, 'value')) {
            view.localStorage.setItem(KEPT_PREFIX + key, JSON.stringify(asked['value']));
            return { value: asked['value'] as JsonValue };
        }
        const kept = view.localStorage.getItem(KEPT_PREFIX + key);
        if (kept === null) return { value: null };
        try {
            return { value: JSON.parse(kept) as JsonValue };
        } catch {
            return { value: null };
        }
    };
}

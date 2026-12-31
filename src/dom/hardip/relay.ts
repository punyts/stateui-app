import type { JsonValue } from '../../core/types.js';
import type { LogicEdgeAnswer, LogicEffectAnswer, LogicRequestAdapter } from '../../core/logic/index.js';
import { EdgeFailure, isRelayPath } from '../../core/route/edge.js';

/** The most bytes of a response body a request effect reads; a longer body is answered without a value */
export const MAX_RELAY_ANSWER_BYTES = 4 * 1024 * 1024;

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
export async function boundedText(response: Response, limit = MAX_RELAY_ANSWER_BYTES): Promise<string | undefined> {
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
export async function readEvents(response: Response, heard: (event: JsonValue) => void, limit = MAX_RELAY_ANSWER_BYTES): Promise<void> {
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
 * The browser's way to its edge, the request adapter of a page (`MountOptions.request`): a request effect's call goes to `origin` (the page's own, the
 * browser edge) with `fetch`, the page's cookies (`credentials: 'same-origin'`), `Accept: application/json` and a JSON
 * body. It answers with the status and the body's JSON; a body that is empty, not JSON or longer than
 * `MAX_RELAY_ANSWER_BYTES` bytes (by `Content-Length`, else counted while it is read) gives no value. A call whose path
 * would leave the origin is refused before it is made, as is a path of an app's hard IP relay (`isRelayPath`) unless the
 * call is the browser's own relay (`hardIp`, `relayPrimitive`), and a redirect fails the call (`redirect: 'error'`). A streaming
 * read asks for `text/event-stream` and, when the route answers one, hands each event to `heard` (`readEvents`) and
 * answers with the status once it ends
 */
export function relayRequests(origin: string): LogicRequestAdapter {
    const base = new URL(origin);
    return async (call, signal, heard): Promise<LogicEdgeAnswer> => {
        const url = new URL(call.path, base);
        if (url.origin !== base.origin) throw new Error('the route leaves the page\'s origin');
        if (call.hardIp !== true && isRelayPath(url.pathname)) throw new Error('the route is an app\'s hard IP relay, which only the browser\'s own primitives call');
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


/** The edge's relay route of an app: `POST /apps/<app>/hardip` with `{ primitive, request }` */
export const relayPath = (appId: string): string => `/apps/${encodeURIComponent(appId)}/hardip`;

/** Runs a primitive of the edge for the app: its answer, or a failure carrying the edge's refusal */
export type PrimitiveRelay = (primitive: string, request: JsonValue, signal?: AbortSignal) => Promise<LogicEffectAnswer>;

/**
 * The browser's relay of the hard IP primitives: each call goes to the edge's relay route of the app (`relayPath`),
 * through `requests` (the page's `relayRequests`), and the edge runs its own primitive under the app's and the
 * person's rights, limits and logging. A 2xx answer is the primitive's answer. Any other fails the call with an
 * `EdgeFailure` of the edge's `message` whose value is the refusal `{ code, message, status? }` when the edge sent one, so
 * the client-lane effect's `error` has the shape a server-lane effect's has: `{ reason, value: { code, message, status? } }`
 */
export function relayPrimitive(requests: LogicRequestAdapter, appId: string): PrimitiveRelay {
    return async (primitive, request, signal) => {
        const answer = await requests({ method: 'POST', path: relayPath(appId), body: { primitive, request }, hardIp: true }, signal ?? new AbortController().signal);
        const value = answer.value;
        if (answer.status < 200 || answer.status >= 300) {
            const shown = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
            const message = typeof shown['message'] === 'string' ? shown['message'] : `the edge answered ${answer.status}`;
            // A refusal keeps the catalog code and the API's status, as a server-lane CallRefused shows them
            const code = shown['code'];
            const status = shown['status'];
            if (typeof code !== 'string') throw new EdgeFailure(message);
            throw new EdgeFailure(message, undefined, { code, message, ...(typeof status === 'number' && { status }) });
        }
        return (value ?? {}) as unknown as LogicEffectAnswer;
    };
}

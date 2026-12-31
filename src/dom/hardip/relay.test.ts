// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundedText, readEvents, relayPrimitive, relayRequests } from './relay.js';

/** A response whose body streams `chunks` (text), with the given headers */
function streamed(chunks: string[], headers: Record<string, string> = {}, status = 200): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
            controller.close();
        }
    });
    return new Response(body, { status, headers });
}

describe('relayRequests', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('should call the page’s origin with its cookies, JSON and no redirects, and answer the status and the JSON', async () => {
        // Arrange
        const seen: { url: string; init: RequestInit | undefined }[] = [];
        vi.stubGlobal('fetch', (url: URL, init?: RequestInit) => {
            seen.push({ url: String(url), init });
            return Promise.resolve(streamed(['{"ok":', 'true}'], {}, 201));
        });
        const request = relayRequests('https://edge.example/apps/home');

        // Act
        const answer = await request({ method: 'POST', path: '/apps/shop/notes', body: { text: 'Hi' } }, new AbortController().signal);

        // Assert
        expect(answer).toEqual({ status: 201, value: { ok: true } });
        expect(seen[0]?.url).toBe('https://edge.example/apps/shop/notes');
        expect(seen[0]?.init).toEqual(
            expect.objectContaining({ method: 'POST', credentials: 'same-origin', redirect: 'error', body: '{"text":"Hi"}', headers: { Accept: 'application/json', 'Content-Type': 'application/json' } })
        );
    });

    it('should refuse a path that leaves the origin before calling', async () => {
        // Arrange
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const request = relayRequests('https://edge.example/');

        // Act
        const answer = request({ method: 'GET', path: '//evil.example/x' }, new AbortController().signal);

        // Assert
        await expect(answer).rejects.toThrow("the route leaves the page's origin");
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe('boundedText', () => {
    it('should read a body within the byte limit', async () => {
        // Act
        const text = await boundedText(streamed(['ab', 'cd']), 4);

        // Assert
        expect(text).toBe('abcd');
    });

    it('should not read a body whose Content-Length is over the limit', async () => {
        // Act
        const text = await boundedText(streamed(['ab'], { 'Content-Length': '5' }), 4);

        // Assert
        expect(text).toBeUndefined();
    });

    it('should stop a body that streams more bytes than the limit, counting bytes rather than characters', async () => {
        // Act
        const long = await boundedText(streamed(['abc', 'de']), 4);
        const wide = await boundedText(streamed(['ééé']), 4);

        // Assert
        expect(long).toBeUndefined();
        expect(wide).toBeUndefined();
    });
});

describe('readEvents', () => {
    it("should hand each event's data as JSON, across chunks, and pass over comments and data that is not JSON", async () => {
        // Arrange
        const heard: unknown[] = [];
        const response = streamed([': open\n\n', 'data: {"type":"say",', '"delta":"Hi"}\n\n', 'data: nope\n\n: beat\r\n\r\n', 'event: x\ndata: {"type":"done"}\n\n']);

        // Act
        await readEvents(response, (event) => heard.push(event));

        // Assert
        expect(heard).toEqual([{ type: 'say', delta: 'Hi' }, { type: 'done' }]);
    });
});

describe('relayRequests: streaming reads', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('should ask for an event stream, hand each event to heard and answer with the status at its end', async () => {
        // Arrange
        const fetched = vi.fn(async () => streamed(['data: {"n":1}\n\n', 'data: {"n":2}\n\n'], { 'Content-Type': 'text/event-stream; charset=utf-8' }));
        vi.stubGlobal('fetch', fetched);
        const heard: unknown[] = [];

        // Act
        const answer = await relayRequests('https://edge.example/edit/a')({ method: 'GET', path: '/edit/a/events', stream: true }, new AbortController().signal, (event) => heard.push(event));

        // Assert
        expect(answer).toEqual({ status: 200 });
        expect(heard).toEqual([{ n: 1 }, { n: 2 }]);
        expect((fetched.mock.calls[0] as unknown[])[1]).toEqual(expect.objectContaining({ headers: { Accept: 'text/event-stream' } }));
    });

    it('should answer a refusal of a stream as JSON', async () => {
        // Arrange
        vi.stubGlobal('fetch', vi.fn(async () => streamed(['{"message":"no"}'], { 'Content-Type': 'application/json' }, 403)));

        // Act
        const answer = await relayRequests('https://edge.example/')({ method: 'GET', path: '/events', stream: true }, new AbortController().signal, () => undefined);

        // Assert
        expect(answer).toEqual({ status: 403, value: { message: 'no' } });
    });
});

describe('relayPrimitive', () => {
    it("should post the primitive and its request to the app's relay route and answer its value", async () => {
        // Arrange
        const calls: unknown[] = [];
        const relay = relayPrimitive(async (call) => {
            calls.push(call);
            return { status: 200, value: { value: { temp: 21 } } };
        }, 'app 1');

        // Act
        const answer = await relay('http', { connection: 'weather', endpoint: 'now' });

        // Assert
        expect(calls).toEqual([{ method: 'POST', path: '/apps/app%201/hardip', body: { primitive: 'http', request: { connection: 'weather', endpoint: 'now' } } }]);
        expect(answer).toEqual({ value: { temp: 21 } });
    });

    it("should fail with the edge's message when the relay refuses", async () => {
        // Arrange
        const relay = relayPrimitive(async () => ({ status: 403, value: { message: 'Your access to this app does not include using it.' } }), 'a');

        // Act
        const calling = relay('http', {});

        // Assert
        await expect(calling).rejects.toThrow('Your access to this app does not include using it.');
    });
});

import { CALL_TIMEOUT_MS, MAX_ANSWER_BYTES } from '../../../core/hardip/http/address.js';
import { CallRefused, type HttpAnswer, type HttpCall, type HttpTransport } from '../../../core/hardip/http/types.js';

/** A response's body as bytes, at most `limit`: a `Content-Length` above it is not read, and a stream over it is cancelled */
async function boundedBytes(response: Response, limit: number): Promise<Uint8Array> {
    const length = Number(response.headers.get('Content-Length') ?? NaN);
    const tooLarge = (): CallRefused => new CallRefused('SUI-HTTP-SIZE', { limit: limit / 1_000_000 });
    if (Number.isFinite(length) && length > limit) {
        await response.body?.cancel().catch(() => undefined);
        throw tooLarge();
    }
    if (response.body === null) return new Uint8Array();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) {
            await reader.cancel().catch(() => undefined);
            throw tooLarge();
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
}

/**
 * The browser's transport for a `direct` endpoint: `fetch` without the page's cookies (`credentials: 'omit'`), no
 * redirect followed (`redirect: 'error'`), given up after the call's timeout, and the answer read up to the call's
 * byte limit. The core checked the URL and filled the call; it carries no secret
 */
export const fetchTransport: HttpTransport = {
    async send(call: HttpCall, signal?: AbortSignal): Promise<HttpAnswer> {
        const timeout = AbortSignal.timeout(call.timeoutMs ?? CALL_TIMEOUT_MS);
        const both = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
        let response: Response;
        try {
            response = await fetch(call.url, {
                method: call.method,
                headers: { ...call.headers },
                credentials: 'omit',
                redirect: 'error',
                signal: both,
                ...(call.body !== undefined && { body: call.body as BodyInit })
            });
        } catch {
            throw (timeout.aborted ? new CallRefused('SUI-HTTP-TIMEOUT', { limit: (call.timeoutMs ?? CALL_TIMEOUT_MS) / 1000 }) : new CallRefused('SUI-HTTP-FAILED', { reason: 'the API was not reached' }));
        }
        const headers: Record<string, string> = {};
        response.headers.forEach((value, name) => {
            headers[name.toLowerCase()] = value;
        });
        const contentType = response.headers.get('Content-Type') ?? '';
        if (call.stream === true && response.body !== null) {
            const body = response.body;
            const chunks: AsyncIterable<Uint8Array> = {
                async *[Symbol.asyncIterator]() {
                    const reader = body.getReader();
                    for (;;) {
                        const { done, value } = await reader.read();
                        if (done) return;
                        yield value;
                    }
                }
            };
            return { status: response.status, contentType, body: '', headers, chunks };
        }
        const bytes = await boundedBytes(response, call.maxBytes ?? MAX_ANSWER_BYTES);
        return { status: response.status, contentType, body: new TextDecoder().decode(bytes), bytes, headers };
    }
};

import type { JsonValue } from '../../core/types.js';
import type { LogicEffectFunction } from '../../core/logic/index.js';
import { NO_SECRETS, answerOf, checkUrl, directProblems, prepareCall, readPages, withRetry, type HttpConnection, type HttpTransport } from '../../core/hardip/http/index.js';
import { fetchTransport } from './fetch.js';
import type { PrimitiveRelay } from './relay.js';

/** What the browser's `http` needs: the relay to the edge, and the connections whose `direct` endpoints it may call itself */
export interface BrowserHttpOptions {
    readonly relay: PrimitiveRelay;
    /** A connection of the app's workspace by name, as the edge gave the page (no secrets); undefined for one it did not */
    readonly connection?: (name: string) => HttpConnection | undefined;
    /** Default `fetchTransport` */
    readonly transport?: HttpTransport;
}

/**
 * The browser's `http` primitive: a request `{ connection, endpoint, params }` is relayed to the edge, unless the page
 * holds that connection and the endpoint says `direct` and reads no secret; then the browser fills the call, sends
 * it with `fetch`, reads its pages and maps the answer, as the edge would
 */
export function browserHttp(options: BrowserHttpOptions): LogicEffectFunction {
    const transport = options.transport ?? fetchTransport;
    return async (request, { signal }) => {
        const asked = (request ?? {}) as { connection?: unknown; endpoint?: unknown; params?: unknown };
        const connection = typeof asked.connection === 'string' ? options.connection?.(asked.connection) : undefined;
        const endpoint = connection?.endpoints.find((each) => each.name === asked.endpoint);
        if (connection === undefined || endpoint?.direct !== true || directProblems({ ...connection, endpoints: [endpoint] }).length > 0) return options.relay('http', request as JsonValue, signal);
        const params = asked.params !== null && typeof asked.params === 'object' && !Array.isArray(asked.params) ? (asked.params as Record<string, unknown>) : {};
        const answers = await readPages(endpoint, connection.baseUrl, async (page) => {
            const call = await prepareCall(connection, endpoint, params, NO_SECRETS, { page });
            checkUrl(call.url);
            return withRetry(endpoint.method, () => transport.send(call, signal), { signal });
        });
        return answerOf(endpoint, answers);
    };
}

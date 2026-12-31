import { FunctionTable, hostCatalog } from '../../core/functions/table.js';
import type { HostFunction } from '../../core/functions/table.js';
import type { FunctionLookup, LogicRequestAdapter } from '../../core/logic/types.js';
import { cryptoHostFunctions } from '../../core/hardip/crypto/hostFunctions.js';
import type { HttpConnection } from '../../core/hardip/http/types.js';
import { browserCrypto } from './crypto/index.js';
import { browserHttp } from './http/browserHttp.js';
import { relayPrimitive } from './relay.js';

/**
 * What the page tells the browser's primitives of the app it runs (`MountOptions.hardIp`): the app the relay runs calls
 * under, and the connections of its workspace with the endpoints the browser may call itself (`direct`). The edge
 * gives only direct endpoints that read no secret, with no headers and no sign-in
 */
export interface BrowserHardIp {
    readonly appId: string;
    readonly connections?: readonly HttpConnection[];
}

/** The GUID of `$.functions.host.http`, the edge's own (statenet's `httpCatalog`), kept for the function's life */
export const HTTP_FUNCTION_ID = '60871aeb-9cfa-4205-beba-9895049d94bb';

/** True for a connection as the edge gives the page: a name, a base URL, no sign-in and a list of endpoints */
function isDirectConnection(value: unknown): value is HttpConnection {
    if (value === null || typeof value !== 'object') return false;
    const connection = value as Partial<HttpConnection>;
    return typeof connection.name === 'string' && typeof connection.baseUrl === 'string' && connection.auth?.kind === 'none' && Array.isArray(connection.endpoints);
}

/**
 * The browser's hard IP primitives as the host's functions on the client side (`$.functions.host.<name>`): `cryptoHash`,
 * `cryptoRandom` and `cryptoVerify` over WebCrypto (the keyed ones run on the edge only, so this side has none), and,
 * when the page names its app and gives a request adapter, `http`: a `direct` endpoint of a connection the page holds
 * is called with `fetch`, any other call is relayed to the edge (`relayPrimitive`)
 */
export function browserHostFunctions(options: { readonly request?: LogicRequestAdapter; readonly hardIp?: BrowserHardIp }): Record<string, HostFunction> {
    const functions: Record<string, HostFunction> = { ...cryptoHostFunctions(browserCrypto()) };
    const { request, hardIp } = options;
    if (request === undefined || hardIp === undefined || typeof hardIp.appId !== 'string' || hardIp.appId === '') return functions;
    const connections = Array.isArray(hardIp.connections) ? hardIp.connections.filter(isDirectConnection) : [];
    const http = browserHttp({ relay: relayPrimitive(request, hardIp.appId), connection: (name) => connections.find((each) => each.name === name) });
    functions['http'] = {
        id: HTTP_FUNCTION_ID,
        kind: 'effect',
        runs: ['client'],
        summary: 'Calls an endpoint of a connection of the workspace: itself where the endpoint is direct, else through the edge',
        code: http,
        inputs: {
            type: 'object',
            properties: { connection: { type: 'string' }, endpoint: { type: 'string' }, params: { type: 'object' } },
            required: ['connection', 'endpoint']
        }
    };
    return functions;
}

/**
 * The functions logic in the browser runs: the browser's own host functions (`browserHostFunctions`) first, then the
 * page's (`rest`, the operator's catalogs)
 */
export function withBrowserHostFunctions(host: Readonly<Record<string, HostFunction>>, rest?: FunctionLookup): FunctionLookup {
    const table = new FunctionTable([hostCatalog(host)], 'client');
    // Every loader of a host catalog answers at once
    table.prepare(table.entries().map((entry) => entry.path));
    return {
        has: (path, kind) => table.has(path, kind) || (rest?.has(path, kind) ?? false),
        compute: (path) => table.compute(path) ?? rest?.compute(path),
        expression: (path) => table.expression(path) ?? rest?.expression(path),
        effect: (path) => table.effect(path) ?? rest?.effect(path),
        entry: (path) => table.entry(path) ?? rest?.entry?.(path)
    };
}


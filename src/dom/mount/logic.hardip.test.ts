// @vitest-environment node
import { createStore } from '@punyts/state';
import type { Store } from '@punyts/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseShape } from '../../core/shape/index.js';
import { resolveNode } from '../../core/resolve/index.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import type { LogicEdgeAnswer, LogicEdgeCall } from '../../core/logic/index.js';
import type { AppDocument, JsonValue, Node } from '../../core/types.js';
import type { HttpConnection } from '../../core/hardip/http/types.js';
import { startBrowserLogic } from './logic.js';
import type { BrowserLogicOptions } from './logic.js';

const shape = parseShape({ summary: 'Fixture', properties: { phase: { type: 'string', default: '' } }, events: [] }, 'fixture.state.json').shape;
const library: ComponentLibrary = { page: { tier: 'root', tag: 'x-hardip-page', shape: shape! } };

/** Starts a document's logic on a store, as `mountApp` does, with the options given */
function start(logic: Record<string, unknown>, data: Record<string, unknown>, options: Partial<BrowserLogicOptions> = {}, run: typeof startBrowserLogic = startBrowserLogic): { store: Store<unknown>; stop: () => void } {
    const document = { data, app: { component: 'page' }, logic } as unknown as AppDocument;
    const store = createStore<Record<string, unknown>>({ data: structuredClone(data), app: { component: 'page' } }) as unknown as Store<unknown>;
    const resolved = resolveNode({ component: 'page' } as unknown as Node, library, {}, { path: '$.app' });
    const stop = run({ store, document, library, tree: { node: resolved.node, instances: resolved.instances }, raise: () => undefined, ...options });
    if (stop === undefined) throw new Error('the logic did not start');
    return { store, stop };
}

/** Waits until `ready` holds, a few turns at most */
async function until(ready: () => boolean): Promise<void> {
    for (let turn = 0; turn < 50 && !ready(); turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const weather: HttpConnection = {
    name: 'weather',
    baseUrl: 'https://api.weather.example/v1',
    auth: { kind: 'none' },
    endpoints: [
        { name: 'now', method: 'GET', path: '/now/{city}', direct: true },
        { name: 'week', method: 'GET', path: '/week/{city}' }
    ]
};

const HTTP_LOGIC = { effects: { call: { request: '$.data.ask', run: '$.functions.host.http', status: '$.data.status', value: '$.data.answer' } } };

describe('the browser logic and the hard IP primitives', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('should run cryptoHash on the client side as a host function', async () => {
        // Arrange
        const { store, stop } = start({ effects: { digest: { request: '$.data.ask', run: '$.functions.host.cryptoHash', status: '$.data.status', value: '$.data.digest' } } }, { ask: null });

        // Act
        store.set('$.data.ask', { algorithm: 'sha256', data: 'abc' } as never);
        await until(() => store.get('$.data.digest') !== undefined);
        stop();

        // Assert
        expect(store.get('$.data.digest')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });

    it('should refuse cryptoHmac on the client side', async () => {
        // Arrange
        const { store, stop } = start({ effects: { mac: { request: '$.data.ask', run: '$.functions.host.cryptoHmac', status: '$.data.status', error: '$.data.error', value: '$.data.mac' } } }, { ask: null });

        // Act
        store.set('$.data.ask', { algorithm: 'sha256', secret: 'key', data: 'abc' } as never);
        await until(() => store.get('$.data.error') !== undefined);
        stop();

        // Assert
        expect(store.get('$.data.mac')).toBeUndefined();
        expect(store.get('$.data.error')).toBeDefined();
    });

    it('should call a direct endpoint with fetch and relay the others to the edge', async () => {
        // Arrange
        const fetched: string[] = [];
        vi.stubGlobal('fetch', async (url: string) => (fetched.push(String(url)), new Response(JSON.stringify({ temp: 21 }), { headers: { 'Content-Type': 'application/json' } })));
        const relayed: LogicEdgeCall[] = [];
        const request = async (call: LogicEdgeCall): Promise<LogicEdgeAnswer> => (relayed.push(call), { status: 200, value: { value: { days: 7 } } });
        const { store, stop } = start(HTTP_LOGIC, { ask: null }, { request, hardIp: { appId: 'app1', connections: [weather] } });

        // Act
        store.set('$.data.ask', { connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } } as never);
        await until(() => store.get('$.data.status') === 'ready');
        const direct = JSON.parse(JSON.stringify(store.get('$.data.answer'))) as JsonValue;
        store.set('$.data.ask', { connection: 'weather', endpoint: 'week', params: { city: 'Oslo' } } as never);
        await until(() => relayed.length > 0 && store.get('$.data.status') === 'ready');
        const relayedAnswer = JSON.parse(JSON.stringify(store.get('$.data.answer'))) as JsonValue;
        stop();

        // Assert
        expect(fetched).toEqual(['https://api.weather.example/v1/now/Oslo']);
        expect(direct).toEqual({ temp: 21 });
        expect(relayed.map((call) => [call.method, call.path, call.body])).toEqual([['POST', '/apps/app1/hardip', { primitive: 'http', request: { connection: 'weather', endpoint: 'week', params: { city: 'Oslo' } } }]]);
        expect(relayedAnswer).toEqual({ days: 7 });
    });

    it("should put the edge's refusal of a relayed call in the effect's error, as a server-lane effect has it", async () => {
        // Arrange
        const refusal = { code: 'SUI-HTTP-UNBOUND', message: 'The app\'s browser logic does not call the endpoint "week" of "weather", so the edge does not relay it' };
        const request = async (): Promise<LogicEdgeAnswer> => ({ status: 400, value: refusal });
        const { store, stop } = start({ effects: { call: { ...HTTP_LOGIC.effects.call, error: '$.data.error' } } }, { ask: null }, { request, hardIp: { appId: 'app1' } });

        // Act
        store.set('$.data.ask', { connection: 'weather', endpoint: 'week' } as never);
        await until(() => store.get('$.data.error') !== undefined);
        const error = JSON.parse(JSON.stringify(store.get('$.data.error'))) as JsonValue;
        stop();

        // Assert
        expect(error).toEqual({ reason: refusal.message, value: refusal });
    });

    it('should have no http host function when the page names no app', async () => {
        // Arrange
        vi.stubGlobal('fetch', vi.fn());
        const request = vi.fn();
        const { store, stop } = start({ effects: { call: { ...HTTP_LOGIC.effects.call, error: '$.data.error' } } }, { ask: null }, { request });

        // Act
        store.set('$.data.ask', { connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } } as never);
        await until(() => store.get('$.data.error') !== undefined);
        stop();

        // Assert
        expect(request).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(store.get('$.data.error')).toBeDefined();
    });

    it('should wake client-lane timers on the browser clock', async () => {
        // Arrange: a fresh logic module whose browser clock is watched (the setup file loaded the shared one)
        vi.resetModules();
        const clocks: { wake: ReturnType<typeof vi.fn> }[] = [];
        vi.doMock('../hardip/timer/browserClock.js', async (importOriginal) => {
            const original = await importOriginal<typeof import('../hardip/timer/browserClock.js')>();
            return {
                browserClock: () => {
                    const clock = original.browserClock();
                    const watched = { now: clock.now, wake: vi.fn(clock.wake) };
                    clocks.push(watched);
                    return watched;
                }
            };
        });
        const fresh = (await import('./logic.js')).startBrowserLogic;
        vi.useFakeTimers();
        const logic = {
            machines: {
                toast: {
                    state: '$.app.phase',
                    initial: 'hidden',
                    transitions: [
                        { from: 'hidden', when: { path: '$.data.text' }, to: 'shown' },
                        { from: 'shown', when: { after: 3000 }, to: 'hidden' }
                    ]
                }
            }
        };
        const { store, stop } = start(logic, { text: '' }, {}, fresh);

        // Act
        store.set('$.data.text', 'Saved' as never);
        await vi.advanceTimersByTimeAsync(2999);
        const shown = store.get('$.app.phase');
        await vi.advanceTimersByTimeAsync(1);
        const hidden = store.get('$.app.phase');
        stop();
        vi.useRealTimers();
        vi.doUnmock('../hardip/timer/browserClock.js');

        // Assert
        expect(clocks).toHaveLength(1);
        expect(clocks[0]?.wake).toHaveBeenCalled();
        expect([shown, hidden]).toEqual(['shown', 'hidden']);
    });
});

// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogicEdgeAnswer, LogicEffectFunction } from '../../core/logic/types.js';
import { browserHostFunctions, withBrowserHostFunctions } from './hostFunctions.js';

const signal = new AbortController().signal;

describe('browserHostFunctions', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('should give crypto on the client side and no keyed crypto or http without an app', () => {
        // Arrange
        const host = browserHostFunctions({});

        // Act
        const functions = withBrowserHostFunctions(host);

        // Assert
        expect(['cryptoHash', 'cryptoRandom', 'cryptoVerify'].map((name) => functions.has(`$.functions.host.${name}`, 'effect'))).toEqual([true, true, true]);
        expect(['cryptoHmac', 'cryptoSign', 'http'].map((name) => functions.has(`$.functions.host.${name}`, 'effect'))).toEqual([false, false, false]);
    });

    it('should relay a call to a connection that signs in, even when the page was given it as direct', async () => {
        // Arrange
        vi.stubGlobal('fetch', vi.fn());
        const relayed: unknown[] = [];
        const request = async (call: { body?: unknown }): Promise<LogicEdgeAnswer> => (relayed.push(call.body), { status: 200, value: { value: 1 } });
        const connections = [{ name: 'crm', baseUrl: 'https://crm.example', auth: { kind: 'key', in: 'header', name: 'X-Key' }, endpoints: [{ name: 'list', method: 'GET', path: '/list', direct: true }] }] as never;
        const http = withBrowserHostFunctions(browserHostFunctions({ request, hardIp: { appId: 'app1', connections } })).effect('$.functions.host.http') as LogicEffectFunction;

        // Act
        const answer = await http({ connection: 'crm', endpoint: 'list' }, { signal } as never);

        // Assert
        expect(fetch).not.toHaveBeenCalled();
        expect(relayed).toEqual([{ primitive: 'http', request: { connection: 'crm', endpoint: 'list' } }]);
        expect(answer).toEqual({ value: 1 });
    });

    it('should run the page\'s functions where the browser has none of its own', () => {
        // Arrange
        const page = { has: (path: string) => path === '$.functions.page.f', compute: () => undefined, expression: () => undefined, effect: () => undefined };

        // Act
        const functions = withBrowserHostFunctions(browserHostFunctions({}), page);

        // Assert
        expect(functions.has('$.functions.page.f', 'effect')).toBe(true);
        expect(functions.has('$.functions.page.g', 'effect')).toBe(false);
    });
});

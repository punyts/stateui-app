// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { HttpCall, HttpConnection, HttpTransport } from '../../../core/hardip/http/types.js';
import { browserHttp } from './browserHttp.js';

const signal = new AbortController().signal;

/** A transport that answers JSON and keeps the calls it was given */
function recording(body: unknown): { transport: HttpTransport; calls: HttpCall[] } {
    const calls: HttpCall[] = [];
    return {
        calls,
        transport: { send: async (call) => (calls.push(call), { status: 200, contentType: 'application/json', body: JSON.stringify(body), headers: {} }) }
    };
}

const weather = (direct: boolean, headers?: Record<string, string>): HttpConnection => ({
    name: 'weather',
    baseUrl: 'https://api.weather.example/v1',
    auth: { kind: 'none' },
    ...(headers !== undefined && { headers }),
    endpoints: [{ name: 'now', method: 'GET', path: '/now/{city}', direct }]
});

describe('browserHttp', () => {
    it('should call a direct endpoint itself and map its answer', async () => {
        // Arrange
        const { transport, calls } = recording({ temp: 21 });
        const relayed: unknown[] = [];
        const http = browserHttp({ relay: async (primitive, request) => (relayed.push([primitive, request]), {}), connection: () => weather(true), transport });

        // Act
        const answer = await http({ connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } }, { signal });

        // Assert
        expect(calls.map((call) => call.url)).toEqual(['https://api.weather.example/v1/now/Oslo']);
        expect(answer).toEqual({ value: { temp: 21 } });
        expect(relayed).toEqual([]);
    });

    it('should relay an endpoint that is not direct', async () => {
        // Arrange
        const { transport, calls } = recording({});
        const http = browserHttp({ relay: async (primitive) => ({ value: primitive }), connection: () => weather(false), transport });

        // Act
        const answer = await http({ connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } }, { signal });

        // Assert
        expect(answer).toEqual({ value: 'http' });
        expect(calls).toEqual([]);
    });

    it('should relay a direct endpoint whose call reads a secret', async () => {
        // Arrange
        const { transport, calls } = recording({});
        const http = browserHttp({ relay: async () => ({ value: 'relayed' }), connection: () => weather(true, { 'X-Key': '{secret.token}' }), transport });

        // Act
        const answer = await http({ connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } }, { signal });

        // Assert
        expect(answer).toEqual({ value: 'relayed' });
        expect(calls).toEqual([]);
    });
});

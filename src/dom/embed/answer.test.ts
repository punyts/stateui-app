import { addListener, clearListeners, setCategories } from '@punyts/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answerAppRequests } from './answer.js';
import { APP_OPEN_EVENT } from './types.js';
import type { AppAsk, AppOpenRequest, EmbeddedApp } from './types.js';

const flush = async (): Promise<void> => {
    for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

describe('answerAppRequests: reports', () => {
    let seen: unknown[] = [];
    const listener = (_timestamp: number, _category: string, message: string, details?: unknown): void => {
        seen.push({ message, details });
    };

    beforeEach(() => {
        seen = [];
        setCategories(['warning']);
        addListener(listener, ['warning']);
    });

    afterEach(() => {
        setCategories(['info', 'error', 'stack']);
        clearListeners();
    });

    it('should never log an address the host refuses, and log a name', async () => {
        // Arrange
        const host = document.createElement('div');
        const asks: AppAsk[] = [];
        const stop = answerAppRequests(host, { open: (ask) => (asks.push(ask), Promise.reject(new Error('refused'))) }, () => {
            throw new Error('not mounted');
        });
        const ask = (app: string, by?: 'address'): void => {
            const detail: AppOpenRequest = {
                app,
                live: true,
                ...(by === undefined ? {} : { by }),
                element: document.createElement('div'),
                onRaised: () => undefined,
                onNavigate: () => undefined,
                respond: (result: Promise<EmbeddedApp>) => void result.catch(() => undefined)
            };
            host.dispatchEvent(new CustomEvent(APP_OPEN_EVENT, { detail }));
        };

        // Act
        ask('ada/person-7/app', 'address');
        ask('shop');
        await flush();
        stop();

        // Assert
        expect(asks).toEqual([{ app: 'ada/person-7/app', by: 'address', live: true }, { app: 'shop', live: true }]);
        expect(JSON.stringify(seen)).not.toContain('ada/person-7/app');
        expect(seen).toEqual([
            { message: 'An embedded app was not opened', details: { by: 'address', reason: 'Error: refused' } },
            { message: 'An embedded app was not opened', details: { app: 'shop', reason: 'Error: refused' } }
        ]);
    });
});

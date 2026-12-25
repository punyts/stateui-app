import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from '@punyts/state';
import { answerAppRequests } from './answer.js';
import { APP_OPEN_EVENT } from './types.js';
import type { AppHost, AppOpenRequest, EmbeddedApp } from './types.js';

describe('answerAppRequests with an app its host attaches', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('should have the host attach the app in the request\'s element, without mounting a document', async () => {
        // Arrange
        const host = document.body.appendChild(document.createElement('div'));
        const element = host.appendChild(document.createElement('section'));
        const attached: EmbeddedApp = { navigate: () => undefined, dispose: () => undefined };
        const attach = vi.fn<(request: Pick<AppOpenRequest, 'element' | 'screen' | 'onRaised' | 'onNavigate'>) => EmbeddedApp>(() => attached);
        const apps: AppHost = { open: () => Promise.resolve({ attach }) };
        const mount = vi.fn();
        const stop = answerAppRequests(host, apps, mount);
        let result: Promise<EmbeddedApp> | undefined;
        const onRaised = (): void => undefined;
        const onNavigate = (): void => undefined;
        const detail = { app: 'shop', live: true, screen: 'cart', element, onRaised, onNavigate, respond: (given: Promise<EmbeddedApp>) => void (result = given) };

        // Act
        element.dispatchEvent(new CustomEvent(APP_OPEN_EVENT, { detail, bubbles: true, composed: true }));
        const embedded = await result;
        stop();

        // Assert
        expect(embedded).toBe(attached);
        expect(attach).toHaveBeenCalledTimes(1);
        expect(attach.mock.calls[0]?.[0]).toMatchObject({ element, screen: 'cart', onRaised, onNavigate });
        expect(mount).not.toHaveBeenCalled();
    });
});

describe('answerAppRequests with an app it mounts', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('should write values into the mounted app\'s state as changes it hears', async () => {
        // Arrange
        const host = document.body.appendChild(document.createElement('div'));
        const element = host.appendChild(document.createElement('section'));
        const store = createStore({ data: { theme: { app: '' } } });
        const heard: unknown[] = [];
        store.on(['$.data.theme.app'], (_path: string, value: unknown) => void heard.push(value));
        const mounted = { store, errors: [], visibleScreen: () => 'home', navigate: () => undefined, raise: () => undefined, dispose: () => undefined };
        const apps: AppHost = { open: () => Promise.resolve({ document: {} as never, library: {} }) };
        const stop = answerAppRequests(host, apps, (() => mounted) as never);
        let result: Promise<EmbeddedApp> | undefined;
        const detail = { app: 'theme', live: true, element, onRaised: () => undefined, onNavigate: () => undefined, respond: (given: Promise<EmbeddedApp>) => void (result = given) };
        element.dispatchEvent(new CustomEvent(APP_OPEN_EVENT, { detail, bubbles: true, composed: true }));
        const embedded = await result;

        // Act
        embedded?.write?.([{ path: '$.data.theme.app', value: 'a1' }]);
        stop();

        // Assert
        expect(store.get('$.data.theme.app')).toBe('a1');
        expect(heard).toEqual(['a1']);
    });

    it('should write a working value below a branch the app holds none of yet, with the objects that lead to it', async () => {
        // Arrange
        const host = document.body.appendChild(document.createElement('div'));
        const element = host.appendChild(document.createElement('section'));
        const store = createStore({ data: {}, work: { other: 1 } });
        const mounted = { store, errors: [], visibleScreen: () => 'home', navigate: () => undefined, raise: () => undefined, dispose: () => undefined };
        const apps: AppHost = { open: () => Promise.resolve({ document: {} as never, library: {} }) };
        const stop = answerAppRequests(host, apps, (() => mounted) as never);
        let result: Promise<EmbeddedApp> | undefined;
        const detail = { app: 'screens', live: true, element, onRaised: () => undefined, onNavigate: () => undefined, respond: (given: Promise<EmbeddedApp>) => void (result = given) };
        element.dispatchEvent(new CustomEvent(APP_OPEN_EVENT, { detail, bubbles: true, composed: true }));
        const embedded = await result;

        // Act
        embedded?.write?.([{ path: '$.work.screens.settings.columns', value: 3 }]);
        stop();

        // Assert
        expect(store.get('$.work')).toEqual({ other: 1, screens: { settings: { columns: 3 } } });
    });
});

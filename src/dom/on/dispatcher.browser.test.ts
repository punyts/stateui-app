import { report } from '@punyts/core';
import { createStore } from '@punyts/state';
import type { Store } from '@punyts/state';
import { defineComponent, mount, unmount } from '@punyts/stateui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildError } from '../../core/errors/index.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import { parseShape } from '../../core/shape/index.js';
import type { Shape } from '../../core/shape/index.js';
import { createDispatcher } from './index.js';
import type { CommandElement, Dispatcher, RaisedReport } from './index.js';

function shapeOf(properties: Record<string, unknown>, events: string[], commands: string[]): Shape {
    const result = parseShape({ summary: 'Fixture', properties, events, commands }, 'fixture.state.json');
    if (!result.shape) throw new Error(JSON.stringify(result.errors));
    return result.shape;
}

const library: ComponentLibrary = {
    panel: {
        tier: 'root',
        tag: 'x-on-panel',
        shape: shapeOf({ children: { type: 'map', items: 'string', default: {} } }, [], [])
    },
    button: {
        tier: 'root',
        tag: 'x-on-button',
        shape: shapeOf({ enabled: { type: 'boolean', default: true } }, ['press'], [])
    },
    dialog: {
        tier: 'root',
        tag: 'x-on-dialog',
        shape: shapeOf({ open: { type: 'boolean', default: true }, children: { type: 'map', items: 'string', default: {} } }, ['close'], ['close', 'select'])
    },
    // A drawing and its shapes (G1.7): a shape has no element, so the drawing raises its events with detail.shape
    drawing: {
        tier: 'root',
        tag: 'x-on-drawing',
        shape: shapeOf({ title: { type: 'string', default: '' }, children: { type: 'map', items: 'string', default: {} } }, ['press'], [])
    },
    dot: { tier: 'shape', shape: shapeOf({ r: { type: 'number', default: 1 } }, ['press', 'hover'], []) },
    group: { tier: 'shape', shape: shapeOf({ children: { type: 'map', items: 'string', default: {} } }, ['press', 'hover'], []) },
    repeat: {
        tier: 'shape',
        shape: shapeOf({ records: { type: ['array', 'object'] }, row: { type: 'node', row: true } }, ['press', 'hover'], [])
    }
};

defineComponent({
    tag: 'x-on-panel',
    template: '<sui-node repeat="{{ $k,$i,$v in $.children }}" key="{{ $k }}" state="{{ $v }}"></sui-node>'
});
defineComponent({ tag: 'x-on-button', template: '<b>button</b>' });
defineComponent({ tag: 'x-on-drawing', template: '<i>drawing</i>' });
defineComponent({
    tag: 'x-on-dialog',
    template: '<i>dialog</i><sui-node repeat="{{ $k,$i,$v in $.children }}" key="{{ $k }}" state="{{ $v }}"></sui-node>'
});

interface Fixture {
    store: Store<unknown>;
    host: HTMLElement;
    hooks: { onRaised: ReturnType<typeof vi.fn<(report: RaisedReport) => void>>; onError: ReturnType<typeof vi.fn> };
    dispatcher: Dispatcher;
    element(path: string): HTMLElement;
}

const tags: Record<string, string> = { panel: 'x-on-panel', button: 'x-on-button', dialog: 'x-on-dialog', drawing: 'x-on-drawing' };

function mountApp(app: unknown, data: unknown = {}, keyEvents: readonly string[] = []): Fixture {
    // As mountApp builds it: the events have their own branch from the start
    const store = createStore<unknown>({ app, data, raised: {} });
    const host = document.body.appendChild(document.createElement('div'));
    mount(host, store, '$', { resolver: (name) => tags[name] });
    const root = host.appendChild(document.createElement('sui-node'));
    root.setAttribute('state', '$.app');
    const hooks = { onRaised: vi.fn<(report: RaisedReport) => void>(), onError: vi.fn() };
    const dispatcher = createDispatcher({ host, store, library, hooks, keyEvents });
    const element = (path: string): HTMLElement => {
        const found = find(host, path);
        if (!found) throw new Error(`no element at ${path}`);
        return found;
    };
    return { store, host, hooks, dispatcher, element };
}

function find(root: ParentNode, path: string): HTMLElement | undefined {
    for (const candidate of Array.from(root.querySelectorAll('*'))) {
        const scope = (candidate as { scope?: { basePath?: string } }).scope;
        if (scope?.basePath === path && candidate.localName.startsWith('x-on-')) return candidate as HTMLElement;
        const inner = candidate.shadowRoot ? find(candidate.shadowRoot, path) : undefined;
        if (inner) return inner;
    }
    return undefined;
}

function raise(element: Element, name: string, detail?: unknown): void {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
}

const panel = (children: Record<string, unknown>) => ({ component: 'panel', children });

describe('on dispatch in Chromium', () => {
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        errorSpy = vi.spyOn(report, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        errorSpy.mockRestore();
        for (const host of Array.from(document.body.children)) unmount(host);
        document.body.replaceChildren();
    });

    it('should write every event into $.raised by the node path, each time, and leave the node alone', () => {
        // Arrange: a button with no on entry
        const fixture = mountApp(panel({ save: { component: 'button' } }));
        // The first press makes the missing parents in one write, so the branch is watched, not the leaf
        const heard: string[] = [];
        fixture.store.on('$.$all', (path, _value, _old, action) => {
            if (typeof path === 'string' && path.startsWith('$.raised.') && !String(action).endsWith('-child')) heard.push(path);
        });

        // Act
        raise(fixture.element('$.app.children.save'), 'press');
        raise(fixture.element('$.app.children.save'), 'press');

        // Assert
        expect(fixture.store.get('$.raised')).toEqual({ app: { children: { save: { press: true } } } });
        expect(heard).toEqual(['$.raised.app', '$.raised.app.children.save.press']);
        expect(fixture.store.get('$.app.children.save')).toEqual({ component: 'button' });
    });

    it('should run set when press is raised and change the store', () => {
        // Arrange
        const { store, element } = mountApp(
            panel({ save: { component: 'button', on: { press: { command: 'set', target: '$.data.saved', value: true } } } }),
            { saved: false }
        );

        // Act
        raise(element('$.app.children.save'), 'press');

        // Assert
        expect(store.get('$.data.saved')).toBe(true);
    });

    it('should set a property of the node itself through an own-subtree target', () => {
        // Arrange
        const { store, element } = mountApp(
            panel({ b: { component: 'button', enabled: true, on: { press: { command: 'set', target: '.enabled', value: false } } } })
        );

        // Act
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(store.get('$.app.children.b.enabled')).toBe(false);
    });

    it('should copy the value at from with set, a copy that later writes do not change', () => {
        // Arrange
        const { store, element } = mountApp(
            panel({
                b: { component: 'button', on: { press: [{ command: 'set', target: '$.data.chosen', from: '$.data.colors.blue' }, { command: 'set', target: '.enabled', from: '$.data.flag' }] } }
            }),
            { colors: { blue: { hex: '#00f' } }, flag: false }
        );

        // Act
        raise(element('$.app.children.b'), 'press');
        store.set('$.data.colors.blue.hex', '#11f' as never);

        // Assert
        expect(store.get('$.data.chosen')).toEqual({ hex: '#00f' });
        expect(store.get('$.app.children.b.enabled')).toBe(false);
    });

    it('should fail a set whose from has no value and write nothing', () => {
        // Arrange
        const { store, hooks, element } = mountApp(
            panel({ b: { component: 'button', on: { press: { command: 'set', target: '$.data.chosen', from: '$.data.missing' } } } }),
            { chosen: 'old' }
        );

        // Act
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(store.get('$.data.chosen')).toBe('old');
        expect(hooks.onError).toHaveBeenCalled();
    });

    it('should tell onRaised the id, the event and the payload of a node that carries an @id', () => {
        // Arrange
        const { hooks, element } = mountApp(panel({ b: { component: 'button', '@id': 'save' } }));

        // Act
        raise(element('$.app.children.b'), 'press', { id: 7 });

        // Assert
        expect(hooks.onRaised).toHaveBeenCalledWith({ id: 'save', event: 'press', value: { id: 7 } });
    });

    it('should run a list in order', () => {
        // Arrange
        const { store, element } = mountApp(
            panel({
                b: {
                    component: 'button',
                    on: {
                        press: [
                            { command: 'set', target: '$.data.step', value: 'one' },
                            { command: 'set', target: '$.data.step', value: 'two' }
                        ]
                    }
                }
            }),
            { step: '' }
        );

        // Act
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(store.get('$.data.step')).toBe('two');
    });

    it('should stop the list at a failing command, report SUI-RUN with the state path and skip the rest', () => {
        // Arrange
        const { store, element, hooks } = mountApp(
            panel({
                b: {
                    component: 'button',
                    on: {
                        press: [
                            { command: 'set', target: '#nobody.enabled', value: false },
                            { command: 'set', target: '$.data.step', value: 'ran' }
                        ]
                    }
                }
            }),
            { step: 'untouched' }
        );

        // Act
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(store.get('$.data.step')).toBe('untouched');
        expect(hooks.onError).toHaveBeenCalledTimes(1);
        const error = hooks.onError.mock.calls[0]?.[0] as BuildError;
        expect(error.code).toBe('SUI-RUN-ON-TARGET');
        expect(error.statePath).toBe('$.app.children.b');
        expect(errorSpy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ state: '$.app.children.b' }));
    });

    it('should report an unresolved target at runtime and do nothing else', () => {
        // Arrange
        const { store, element, hooks } = mountApp(
            panel({ b: { component: 'button', on: { press: { command: 'toggle', target: '.missing' } } } }),
            { flag: false }
        );

        // Act
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(hooks.onError).toHaveBeenCalledTimes(1);
        expect((hooks.onError.mock.calls[0]?.[0] as BuildError).code).toBe('SUI-RUN-ON-TARGET');
        expect(store.get('$.data.flag')).toBe(false);
    });

    it('should tell onRaised nothing about a node without an @id, and still run its on entry', () => {
        // Arrange
        const { element, hooks, store } = mountApp(panel({ b: { component: 'button', on: { press: { command: 'set', target: '$.data.saved', value: true } } } }), { saved: false });

        // Act
        raise(element('$.app.children.b'), 'press', { id: 7 });

        // Assert
        expect(hooks.onRaised).not.toHaveBeenCalled();
        expect(store.get('$.data.saved')).toBe(true);
    });

    it('should flip a boolean with toggle and fail on a value that is not a boolean', () => {
        // Arrange
        const { store, element, hooks } = mountApp(
            panel({
                b: { component: 'button', on: { press: { command: 'toggle', target: '$.data.flag' } } },
                c: { component: 'button', on: { press: { command: 'toggle', target: '$.data.name' } } }
            }),
            { flag: false, name: 'x' }
        );

        // Act
        raise(element('$.app.children.b'), 'press');
        raise(element('$.app.children.b'), 'press');
        raise(element('$.app.children.b'), 'press');
        raise(element('$.app.children.c'), 'press');

        // Assert
        expect(store.get('$.data.flag')).toBe(true);
        expect(store.get('$.data.name')).toBe('x');
        expect(hooks.onError).toHaveBeenCalledTimes(1);
    });

    it('should reach the target element through its commands object', () => {
        // Arrange
        const { element, hooks } = mountApp(
            panel({
                dlg: { component: 'dialog' },
                b: { component: 'button', on: { press: { command: 'close', target: '$.app.children.dlg', value: 'now' } } }
            })
        );
        const close = vi.fn();
        (element('$.app.children.dlg') as CommandElement).commands = { close };

        // Act
        raise(element('$.app.children.b'), 'press', 'payload');

        // Assert
        expect(close).toHaveBeenCalledWith('now', 'payload');
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('should run a component command on the node itself when it has no target', () => {
        // Arrange
        const { element } = mountApp(panel({ dlg: { component: 'dialog', on: { close: { command: 'close' } } } }));
        const close = vi.fn();
        const dialog = element('$.app.children.dlg') as CommandElement;
        dialog.commands = { close };

        // Act
        raise(dialog, 'close');

        // Assert
        expect(close).toHaveBeenCalledWith(undefined, null);
    });

    it('should find the nearest provider for $parent', () => {
        // Arrange
        const { element } = mountApp({
            component: 'dialog',
            children: { b: { component: 'button', on: { press: { command: 'close', target: '$parent' } } } }
        });
        const close = vi.fn();
        (element('$.app') as CommandElement).commands = { close };

        // Act
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('should report a component command the element does not handle or throws from', () => {
        // Arrange
        const { element, hooks, store } = mountApp(
            panel({
                dlg: { component: 'dialog' },
                b: { component: 'button', on: { press: [{ command: 'close', target: '$.app.children.dlg' }, { command: 'set', target: '$.data.after', value: true }] } }
            })
        );

        // Act
        raise(element('$.app.children.b'), 'press');
        (element('$.app.children.dlg') as CommandElement).commands = {
            close: () => {
                throw new Error('boom');
            }
        };
        raise(element('$.app.children.b'), 'press');

        // Assert
        expect(hooks.onError).toHaveBeenCalledTimes(2);
        expect(store.get('$.data.after')).toBeUndefined();
    });

    it('should ignore an event the node does not map', () => {
        // Arrange
        const { store, element, hooks } = mountApp(
            panel({ dlg: { component: 'dialog', on: { close: { command: 'set', target: '$.data.x', value: 1 } } } }),
            { x: 0 }
        );

        // Act
        raise(element('$.app.children.dlg'), 'select');

        // Assert
        expect(store.get('$.data.x')).toBe(0);
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('should release the handlers of a removed node', () => {
        // Arrange
        const { store, element, host } = mountApp(
            panel({ b: { component: 'button', on: { press: { command: 'set', target: '$.data.x', value: 1 } } } }),
            { x: 0 }
        );
        const button = element('$.app.children.b');

        // Act
        store.delete('$.app.children.b');
        raise(button, 'press');

        // Assert
        expect(button.isConnected).toBe(false);
        expect(host.contains(button)).toBe(false);
        expect(store.get('$.data.x')).toBe(0);
    });

    it('should stop dispatching after dispose', () => {
        // Arrange
        const { store, element, dispatcher } = mountApp(
            panel({ b: { component: 'button', on: { press: { command: 'set', target: '$.data.x', value: 1 } } } }),
            { x: 0 }
        );
        const button = element('$.app.children.b');

        // Act
        dispatcher.dispose();
        dispatcher.dispose();
        raise(button, 'press');

        // Assert
        expect(store.get('$.data.x')).toBe(0);
    });
});

describe('ui-media-upload in Chromium', () => {
    const result = { path: '$.data.photos.0', record: { type: 'text/plain', size: 1, source: `sha256:${'a'.repeat(64)}` } };

    afterEach(() => {
        for (const host of Array.from(document.body.children)) unmount(host);
        document.body.replaceChildren();
    });

    function request(path: unknown, onProgress?: () => void, signal?: AbortSignal) {
        const respond = vi.fn<(result: Promise<unknown>) => void>();
        const file = new File(['a'], 'a.txt', { type: 'text/plain' });
        const detail = { path, file, respond, ...(onProgress ? { onProgress } : {}), ...(signal ? { signal } : {}) };
        return { respond, file, detail };
    }

    it('should hand the path, the file, the progress callback and the signal to hooks.upload and respond with its promise', async () => {
        // Arrange
        const { host, element, store, dispatcher } = mountApp(panel({ b: { component: 'button' } }));
        const upload = vi.fn(() => Promise.resolve(result));
        const second = createDispatcher({ host, store, library, hooks: { upload } });
        const onProgress = vi.fn();
        const controller = new AbortController();
        const { respond, file, detail } = request('$.data.photos', onProgress, controller.signal);

        // Act
        raise(element('$.app.children.b'), 'ui-media-upload', detail);

        // Assert
        expect(upload).toHaveBeenCalledWith('$.data.photos', file, { onProgress, signal: controller.signal });
        expect(respond).toHaveBeenCalledTimes(1);
        await expect(respond.mock.calls[0]?.[0]).resolves.toEqual(result);
        second.dispose();
        dispatcher.dispose();
    });

    it('should leave the request unanswered when the host gives no upload hook', () => {
        // Arrange
        const { element } = mountApp(panel({ b: { component: 'button' } }));
        const { respond, detail } = request('$.data.photos');

        // Act
        raise(element('$.app.children.b'), 'ui-media-upload', detail);

        // Assert
        expect(respond).not.toHaveBeenCalled();
    });

    it('should ignore a detail without a path or a file and stop listening after dispose', () => {
        // Arrange
        const { host, element, dispatcher, store } = mountApp(panel({ b: { component: 'button' } }));
        const upload = vi.fn(() => Promise.resolve(result));
        const second = createDispatcher({ host, store, library, hooks: { upload } });
        const { respond, detail } = request('$.data.photos');

        // Act
        raise(element('$.app.children.b'), 'ui-media-upload', { path: '$.data.photos', file: 'no', respond });
        raise(element('$.app.children.b'), 'ui-media-upload', request('').detail);
        second.dispose();
        raise(element('$.app.children.b'), 'ui-media-upload', detail);

        // Assert
        expect(upload).not.toHaveBeenCalled();
        expect(respond).not.toHaveBeenCalled();
        dispatcher.dispose();
    });
});

describe('ui-media-window and ui-media-url in Chromium', () => {
    const opened = { ready: Promise.resolve(), move: () => Promise.resolve(), close: () => undefined };

    afterEach(() => {
        for (const host of Array.from(document.body.children)) unmount(host);
        document.body.replaceChildren();
    });

    function request(path: unknown, more: Record<string, unknown> = {}) {
        const respond = vi.fn<(result: unknown) => void>();
        const detail = { path, respond, ...more };
        return { respond, detail };
    }

    it('should hand the segments path and the window to hooks.openMediaWindow and respond with the window', () => {
        // Arrange
        const { host, element, store, dispatcher } = mountApp(panel({ b: { component: 'button' } }));
        const openMediaWindow = vi.fn(() => opened);
        const second = createDispatcher({ host, store, library, hooks: { openMediaWindow } });
        const { respond, detail } = request('$.data.clip.segments', { from: 's4', count: 4 });

        // Act
        raise(element('$.app.children.b'), 'ui-media-window', detail);

        // Assert
        expect(openMediaWindow).toHaveBeenCalledWith('$.data.clip.segments', 's4', 4);
        expect(respond).toHaveBeenCalledWith(opened);
        second.dispose();
        dispatcher.dispose();
    });

    it('should respond with the URL hooks.mediaUrl gives for the path', () => {
        // Arrange
        const { host, element, store, dispatcher } = mountApp(panel({ b: { component: 'button' } }));
        const mediaUrl = vi.fn((path: string) => `https://host/paths/1/instance/a/${path.slice(2).replaceAll('.', '/')}`);
        const second = createDispatcher({ host, store, library, hooks: { mediaUrl } });
        const { respond, detail } = request('$.data.photo');

        // Act
        raise(element('$.app.children.b'), 'ui-media-url', detail);

        // Assert
        expect(respond).toHaveBeenCalledWith('https://host/paths/1/instance/a/data/photo');
        second.dispose();
        dispatcher.dispose();
    });

    it('should leave a window or URL request unanswered without the hook, and ignore one without a path or a range', () => {
        // Arrange
        const { host, element, store, dispatcher } = mountApp(panel({ b: { component: 'button' } }));
        const openMediaWindow = vi.fn(() => opened);
        const unanswered = request('$.data.photo');
        const pathless = request(5, { from: 's0', count: 1 });
        const rangeless = request('$.data.clip.segments');
        const second = createDispatcher({ host, store, library, hooks: { openMediaWindow } });

        // Act
        raise(element('$.app.children.b'), 'ui-media-url', unanswered.detail);
        raise(element('$.app.children.b'), 'ui-media-window', pathless.detail);
        raise(element('$.app.children.b'), 'ui-media-window', rangeless.detail);

        // Assert
        expect(unanswered.respond).not.toHaveBeenCalled();
        expect(pathless.respond).not.toHaveBeenCalled();
        expect(rangeless.respond).not.toHaveBeenCalled();
        expect(openMediaWindow).not.toHaveBeenCalled();
        second.dispose();
        dispatcher.dispose();
    });
});

describe('ui-load-3d in Chromium', () => {
    const chunk = { version: '0.1.0', createScene3d: () => ({}) };

    afterEach(() => {
        for (const host of Array.from(document.body.children)) unmount(host);
        document.body.replaceChildren();
    });

    function request() {
        const respond = vi.fn<(result: Promise<unknown>) => void>();
        return { respond, detail: { respond } };
    }

    it('should respond with the promise of hooks.load3d and stop the event', async () => {
        // Arrange
        const { host, hooks, element, store } = mountApp(panel({ b: { component: 'button' } }));
        const load3d = vi.fn(() => Promise.resolve(chunk));
        const dispatcher = createDispatcher({ host, store, library, hooks: { ...hooks, load3d } });
        const outside = vi.fn();
        document.body.addEventListener('ui-load-3d', outside);
        const { respond, detail } = request();

        // Act
        raise(element('$.app.children.b'), 'ui-load-3d', detail);

        // Assert
        expect(load3d).toHaveBeenCalledTimes(1);
        expect(respond).toHaveBeenCalledTimes(1);
        await expect(respond.mock.calls[0]?.[0]).resolves.toBe(chunk);
        expect(outside).not.toHaveBeenCalled();
        document.body.removeEventListener('ui-load-3d', outside);
        dispatcher.dispose();
    });

    it('should hand on the rejection of hooks.load3d', async () => {
        // Arrange
        const { host, hooks, element, store } = mountApp(panel({ b: { component: 'button' } }));
        const failure = Object.assign(new Error('The 3D chunk script could not be loaded'), { code: 'load_failed' });
        const dispatcher = createDispatcher({ host, store, library, hooks: { ...hooks, load3d: () => Promise.reject(failure) } });
        const { respond, detail } = request();

        // Act
        raise(element('$.app.children.b'), 'ui-load-3d', detail);

        // Assert
        await expect(respond.mock.calls[0]?.[0]).rejects.toBe(failure);
        dispatcher.dispose();
    });

    it('should leave the request unanswered when the host gives no load3d hook', () => {
        // Arrange
        const { element } = mountApp(panel({ b: { component: 'button' } }));
        const { respond, detail } = request();

        // Act
        raise(element('$.app.children.b'), 'ui-load-3d', detail);

        // Assert
        expect(respond).not.toHaveBeenCalled();
    });

    it('should not answer a request raised in another app’s store, and let it go on', () => {
        // Arrange
        const { host, element } = mountApp(panel({ b: { component: 'button' } }));
        const load3d = vi.fn(() => Promise.resolve(chunk));
        const around = createDispatcher({ host, store: createStore<unknown>({ app: {} }), library, hooks: { load3d } });
        const outside = vi.fn();
        document.body.addEventListener('ui-load-3d', outside);
        const { respond, detail } = request();

        // Act
        raise(element('$.app.children.b'), 'ui-load-3d', detail);

        // Assert
        expect(load3d).not.toHaveBeenCalled();
        expect(respond).not.toHaveBeenCalled();
        expect(outside).toHaveBeenCalledTimes(1);
        document.body.removeEventListener('ui-load-3d', outside);
        around.dispose();
    });

    it('should ignore a detail without respond and stop listening after dispose', () => {
        // Arrange
        const { host, element, dispatcher, store } = mountApp(panel({ b: { component: 'button' } }));
        const load3d = vi.fn(() => Promise.resolve(chunk));
        const second = createDispatcher({ host, store, library, hooks: { load3d } });
        const { respond, detail } = request();

        // Act
        raise(element('$.app.children.b'), 'ui-load-3d', { respond: 'no' });
        raise(element('$.app.children.b'), 'ui-load-3d');
        second.dispose();
        raise(element('$.app.children.b'), 'ui-load-3d', detail);

        // Assert
        expect(load3d).not.toHaveBeenCalled();
        expect(respond).not.toHaveBeenCalled();
        dispatcher.dispose();
    });
});

describe('shape events from a drawing in Chromium', () => {
    const MAP = '$.app.children.map';
    const SEATS = `${MAP}.children.seats`;
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        errorSpy = vi.spyOn(report, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        errorSpy.mockRestore();
        for (const host of Array.from(document.body.children)) unmount(host);
        document.body.replaceChildren();
    });

    const pick = (what: string) => ({ press: { command: 'set', target: '$.data.picked', value: what } });
    const pickLabel = { press: { command: 'set', target: '$.data.picked', value: '$row.label' } };

    /** A drawing `map` with its own press entry and the given shapes */
    const drawing = (children: Record<string, unknown>) =>
        panel({ map: { component: 'drawing', on: { press: { command: 'set', target: '$.data.drawing', value: true } }, children } });

    /** Raises `name` on the drawing as its controller does, naming `shape` */
    const raiseOn = (fixture: Fixture, shape: string, name = 'press'): void =>
        raise(fixture.element(MAP), name, { shape, key: shape.slice(shape.lastIndexOf('.') + 1), x: 1, y: 2 });

    it("should run the on entry of the shape detail.shape names, not the drawing's own", () => {
        // Arrange
        const fixture = mountApp(drawing({ a: { component: 'dot', on: pick('a') }, b: { component: 'dot', on: pick('b') } }), { picked: '', drawing: false });

        // Act
        raiseOn(fixture, `${MAP}.children.b`);

        // Assert
        expect(fixture.store.get('$.data.picked')).toBe('b');
        expect(fixture.store.get('$.data.drawing')).toBe(false);
    });

    it("should hand the detail to the shape's entry as the payload", () => {
        // Arrange
        const fixture = mountApp(drawing({ a: { component: 'dot', '@id': 'chosen' } }));

        // Act
        raiseOn(fixture, `${MAP}.children.a`);

        // Assert
        expect(fixture.hooks.onRaised).toHaveBeenCalledWith({ id: 'chosen', event: 'press', value: { shape: `${MAP}.children.a`, key: 'a', x: 1, y: 2 } });
    });

    it("should hear an event only shapes declare (hover) and run the shape's entry for it", () => {
        // Arrange
        const fixture = mountApp(drawing({ a: { component: 'dot', on: { hover: { command: 'set', target: '$.data.hovered', value: 'a' } } } }), { hovered: '' });

        // Act
        raiseOn(fixture, `${MAP}.children.a`, 'hover');

        // Assert
        expect(fixture.store.get('$.data.hovered')).toBe('a');
    });

    it("should run the drawing's own entry for an event without detail.shape", () => {
        // Arrange
        const fixture = mountApp(drawing({ a: { component: 'dot', on: pick('a') } }), { picked: '', drawing: false });

        // Act
        raise(fixture.element(MAP), 'press', { key: 'map' });

        // Assert
        expect(fixture.store.get('$.data.drawing')).toBe(true);
        expect(fixture.store.get('$.data.picked')).toBe('');
    });

    it("should refuse a shape outside the drawing, run nothing and report SUI-RUN-DRAW with the drawing's path", () => {
        // Arrange
        const fixture = mountApp(
            panel({
                map: { component: 'drawing', children: { a: { component: 'dot', on: pick('a') } } },
                other: { component: 'drawing', children: { x: { component: 'dot', on: pick('x') } } }
            }),
            { picked: '' }
        );

        // Act
        raiseOn(fixture, '$.app.children.other.children.x');
        raiseOn(fixture, MAP);
        raiseOn(fixture, `${MAP}x.children.a`);

        // Assert
        expect(fixture.store.get('$.data.picked')).toBe('');
        const draws = errorSpy.mock.calls.filter((call: unknown[]) => (call[1] as { code?: string } | undefined)?.code === 'SUI-RUN-DRAW');
        expect(draws).toHaveLength(3);
        expect(draws.every((call: unknown[]) => (call[1] as { state?: string }).state === MAP)).toBe(true);
        expect(fixture.hooks.onError).toHaveBeenCalledTimes(3);
        expect((fixture.hooks.onError.mock.calls[0]?.[0] as BuildError).statePath).toBe(MAP);
    });

    it('should do nothing for a shape below the drawing that is not there', () => {
        // Arrange
        const fixture = mountApp(drawing({ a: { component: 'dot', on: pick('a') } }), { picked: '' });

        // Act
        raiseOn(fixture, `${MAP}.children.gone`);

        // Assert
        expect(fixture.store.get('$.data.picked')).toBe('');
        expect(fixture.hooks.onError).not.toHaveBeenCalled();
    });

    it("should run the row template's entry for a repeat copy with $row pointing at the record of its key", () => {
        // Arrange
        const records = [
            { id: 's1', label: 'first' },
            { id: 's2', label: 'second' }
        ];
        const fixture = mountApp(drawing({ seats: { component: 'repeat', records, row: { component: 'dot', on: pickLabel } } }), { picked: '' });

        // Act
        raiseOn(fixture, `${SEATS}.rows.s2`);

        // Assert
        expect(fixture.store.get('$.data.picked')).toBe('second');
    });

    it('should key the copies of records without distinct ids by index, and of a map by its keys', () => {
        // Arrange
        const row = { component: 'dot', on: pickLabel };
        const fixture = mountApp(
            drawing({
                seats: { component: 'repeat', records: [{ label: 'zero' }, { label: 'one' }], row },
                marks: { component: 'repeat', records: { north: { label: 'N' }, south: { label: 'S' } }, row }
            }),
            { picked: '' }
        );

        // Act
        raiseOn(fixture, `${SEATS}.rows.1`);
        const byIndex = fixture.store.get('$.data.picked');
        raiseOn(fixture, `${MAP}.children.marks.rows.south`);

        // Assert
        expect(byIndex).toBe('one');
        expect(fixture.store.get('$.data.picked')).toBe('S');
    });

    it("should run the entry of a shape inside a copy's group, with $row and a #name target resolving through the repeat's frames", () => {
        // Arrange
        const dot = {
            component: 'dot',
            on: {
                press: [
                    { command: 'set', target: '$.data.picked', value: '$row.label' },
                    { command: 'set', target: '#map.title', from: '$row.label' }
                ]
            }
        };
        const fixture = mountApp(
            drawing({ seats: { component: 'repeat', records: { k1: { label: 'one' } }, row: { component: 'group', children: { dot } } } }),
            { picked: '' }
        );

        // Act
        raiseOn(fixture, `${SEATS}.rows.k1.children.dot`);

        // Assert
        expect(fixture.store.get('$.data.picked')).toBe('one');
        expect(fixture.store.get(`${MAP}.title`)).toBe('one');
        expect(fixture.hooks.onError).not.toHaveBeenCalled();
    });

    it('should run nothing for a copy whose record is not in the set', () => {
        // Arrange
        const fixture = mountApp(drawing({ seats: { component: 'repeat', records: { k1: { label: 'one' } }, row: { component: 'dot', on: pickLabel } } }), { picked: '' });

        // Act
        raiseOn(fixture, `${SEATS}.rows.k9`);

        // Assert
        expect(fixture.store.get('$.data.picked')).toBe('');
        expect(fixture.hooks.onError).not.toHaveBeenCalled();
    });
});

describe('key bindings in Chromium', () => {
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        errorSpy = vi.spyOn(report, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        errorSpy.mockRestore();
        for (const host of Array.from(document.body.children)) unmount(host);
        document.body.replaceChildren();
    });

    const set = (target: string, value: unknown) => ({ command: 'set', target, value });

    /** Sends a key event of `type` from `element` as a browser does: bubbling and composed */
    function send(element: Element, type: 'keydown' | 'keyup', key: string, held: KeyboardEventInit = {}): KeyboardEvent {
        const event = new KeyboardEvent(type, { key, bubbles: true, composed: true, cancelable: true, ...held });
        element.dispatchEvent(event);
        return event;
    }

    it('should run a key binding on press and a keyup binding on release, each only for its own event', () => {
        // Arrange
        const fixture = mountApp(
            { ...panel({ b: { component: 'button' } }), on: { 'key.space': set('$.data.panning', true), 'keyup.space': set('$.data.panning', false) } },
            { panning: 'never' }
        );
        const button = fixture.element('$.app.children.b');

        // Act
        const down = send(button, 'keydown', ' ');
        const held = fixture.store.get('$.data.panning');
        const up = send(button, 'keyup', ' ');

        // Assert
        expect(held).toBe(true);
        expect(fixture.store.get('$.data.panning')).toBe(false);
        expect([down.defaultPrevented, up.defaultPrevented]).toEqual([true, true]);
    });

    it('should run the keyup binding of the nearest node before the app node', () => {
        // Arrange
        const fixture = mountApp(
            { ...panel({ b: { component: 'button', on: { 'keyup.escape': set('$.data.closed', 'button') } } }), on: { 'keyup.escape': set('$.data.closed', 'app') } },
            { closed: '' }
        );

        // Act
        send(fixture.element('$.app.children.b'), 'keyup', 'Escape');

        // Assert
        expect(fixture.store.get('$.data.closed')).toBe('button');
    });

    it('should read the chord of a release from the modifiers still held', () => {
        // Arrange
        const fixture = mountApp({ ...panel({ b: { component: 'button' } }), on: { 'keyup.mod+z': set('$.data.undone', true), 'keyup.z': set('$.data.plain', true) } }, { undone: false, plain: false });
        const button = fixture.element('$.app.children.b');

        // Act
        send(button, 'keyup', 'z', /mac|iphone|ipad/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true });

        // Assert
        expect(fixture.store.get('$.data')).toEqual({ undone: true, plain: false });
    });

    it('should keep a release in a text field to the field, except the chords that fire while typing', () => {
        // Arrange
        const fixture = mountApp(
            { ...panel({ b: { component: 'button' } }), on: { 'keyup.space': set('$.data.space', true), 'keyup.escape': set('$.data.escape', true) } },
            { space: false, escape: false }
        );
        const input = fixture.element('$.app.children.b').appendChild(document.createElement('input'));

        // Act
        const space = send(input, 'keyup', ' ');
        send(input, 'keyup', 'Escape');

        // Assert
        expect(fixture.store.get('$.data')).toEqual({ space: false, escape: true });
        expect(space.defaultPrevented).toBe(false);
    });

    it('should write a release no node binds at the app node when logic listens for it', () => {
        // Arrange
        const fixture = mountApp(panel({ b: { component: 'button' } }), {}, ['keyup.f']);

        // Act
        send(fixture.element('$.app.children.b'), 'keyup', 'f');
        send(fixture.element('$.app.children.b'), 'keyup', 'g');

        // Assert
        expect(fixture.store.get('$.raised.app')).toEqual({ keyup: { f: { key: 'f', typing: false } } });
    });
});

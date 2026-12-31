import { describe, expect, it } from 'vitest';
import { cloneJson, isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { isAppEvent } from '../types.js';
import { requestToken } from './effects.js';
import { EdgeFailure, createLogicEngine, edgeAnswer, edgeCall, logicFor, readLogic, routeProblem } from './index.js';
import type { LogicDocument, LogicEdgeAnswer, LogicEdgeCall, LogicHost, LogicWrite } from './index.js';

function walk(state: JsonValue, path: string): JsonValue | undefined {
    let current: JsonValue | undefined = state;
    for (const step of path === '$' ? [] : path.slice(2).split('.')) {
        if (!isObject(current) || !Object.hasOwn(current, step)) return undefined;
        current = current[step];
    }
    return current;
}

/** A host over a plain state object that applies each commit */
function stateHost(initial: JsonObject, overrides: Partial<LogicHost> = {}) {
    const root = cloneJson(initial) as JsonObject;
    const apply = (write: LogicWrite): void => {
        const steps = write.path.slice(2).split('.');
        let current = root;
        for (const step of steps.slice(0, -1)) {
            if (!isObject(current[step])) current[step] = {};
            current = current[step] as JsonObject;
        }
        const last = steps[steps.length - 1] as string;
        if (write.value === undefined) delete current[last];
        else current[last] = cloneJson(write.value);
    };
    const host: LogicHost = {
        get: (path) => walk(root, path),
        commit: (writes) => {
            for (const write of writes) apply(write);
        },
        failed: () => undefined,
        ...overrides
    };
    return { host, get: (path: string) => walk(root, path) };
}

const flush = async (): Promise<void> => {
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

const SCREENS: LogicDocument = Object.freeze({
    effects: {
        loadScreens: {
            request: '$.data.screens.request',
            method: 'GET',
            route: '/apps/{app}/screens',
            status: '$.data.screens.status',
            value: '$.data.screens.list',
            error: '$.data.screens.error'
        }
    }
}) as LogicDocument;

describe('routeProblem', () => {
    it('should take a path of the page’s origin with literal and whole {name} steps', () => {
        // Act
        const problems = ['/', '/apps', '/apps/{app}/screens', '/a.b~c-d_e'].map(routeProblem);

        // Assert
        expect(problems).toEqual([undefined, undefined, undefined, undefined]);
    });

    it('should refuse another host, a scheme, a query, dot steps, empty steps and partial fields', () => {
        // Act
        const problems = ['', 'apps', '//evil.example/x', 'https://evil.example/x', '/apps?x=1', '/apps/../admin', '/apps/./x', '/apps//x', '/apps/x{id}', '/apps\\x', 3].map((route) =>
            routeProblem(route as JsonValue)
        );

        // Assert
        expect(problems.every((problem) => typeof problem === 'string')).toBe(true);
    });
});

describe('edgeCall', () => {
    it('should fill {name} steps from the request and send the other fields as the query of a GET', () => {
        // Act
        const call = edgeCall({ method: 'GET', route: '/apps/{app}/screens' }, { app: 'shop one', page: 2, filter: { open: true }, none: null });

        // Assert
        expect(call).toEqual({ method: 'GET', path: '/apps/shop%20one/screens?page=2&filter=%7B%22open%22%3Atrue%7D' });
    });

    it('should send the other fields as the JSON body of a POST, and a request that is not an object as it is', () => {
        // Act
        const fields = edgeCall({ method: 'POST', route: '/apps/{app}/notes' }, { app: 'shop', text: 'Hi' });
        const whole = edgeCall({ method: 'PUT', route: '/flags' }, ['a', 'b']);

        // Assert
        expect(fields).toEqual({ method: 'POST', path: '/apps/shop/notes', body: { text: 'Hi' } });
        expect(whole).toEqual({ method: 'PUT', path: '/flags', body: ['a', 'b'] });
    });

    it('should fail when a {name} step has no text or number field', () => {
        // Act
        const missing = (): LogicEdgeCall => edgeCall({ route: '/apps/{app}' }, { other: 1 });
        const empty = (): LogicEdgeCall => edgeCall({ route: '/apps/{app}' }, { app: '' });

        // Assert
        expect(missing).toThrow(EdgeFailure);
        expect(empty).toThrow('the request has no text or number field "app" for the route');
    });

    it("should refuse a route or a filled path of an app's hard IP relay, however it is encoded or cased", () => {
        // Act
        const literal = routeProblem('/apps/{app}/hardip');
        const filled = (): LogicEdgeCall => edgeCall({ method: 'POST', route: '/apps/{app}/{what}' }, { app: 'other', what: 'HardIP' });
        const encoded = (): LogicEdgeCall => edgeCall({ method: 'POST', route: '/apps/{app}/{what}/x' }, { app: 'other', what: 'hardip' });
        const other = edgeCall({ method: 'POST', route: '/apps/{app}/{what}' }, { app: 'other', what: 'notes' });

        // Assert
        expect(literal).toMatch(/hard IP relay/);
        expect(filled).toThrow(EdgeFailure);
        expect(encoded).toThrow("the route is an app's hard IP relay, which a request effect never calls");
        expect(other.path).toBe('/apps/other/notes');
    });
});

describe('edgeAnswer', () => {
    it('should answer a value, or records for an effect with records', () => {
        // Act
        const value = edgeAnswer({}, { status: 200, value: { ok: true } });
        const records = edgeAnswer({ records: { into: '$.data.r', key: 'id' } }, { status: 200, value: { first: 0, records: [{ id: 'a' }], total: 1 } });
        const empty = edgeAnswer({}, { status: 204 });

        // Assert
        expect(value).toEqual({ value: { ok: true } });
        expect(records).toEqual({ first: 0, records: [{ id: 'a' }], total: 1 });
        expect(empty).toEqual({});
    });

    it('should fail with the body’s message and the status outside 2xx', () => {
        // Act
        const failure = (answer: LogicEdgeAnswer): EdgeFailure | undefined => {
            try {
                edgeAnswer({}, answer);
                return undefined;
            } catch (error) {
                return error as EdgeFailure;
            }
        };

        // Assert
        expect(failure({ status: 403, value: { message: 'not yours' } })).toEqual(expect.objectContaining({ message: 'not yours', status: 403 }));
        expect(failure({ status: 500 })).toEqual(expect.objectContaining({ message: 'the route answered 500', status: 500 }));
    });
});

describe('createLogicEngine: request effects', () => {
    it('should call the route through the host’s adapter and write the value, clearing an earlier error', async () => {
        // Arrange
        const calls: LogicEdgeCall[] = [];
        const memory = stateHost(
            { data: { screens: { error: { reason: 'old' } } } },
            {
                request: (call) => {
                    calls.push(call);
                    return Promise.resolve({ status: 200, value: ['home', 'about'] });
                }
            }
        );
        const engine = createLogicEngine(SCREENS, memory.host);
        engine.start();

        // Act
        memory.host.commit([{ path: '$.data.screens.request', value: { app: 'shop' } }]);
        engine.changes([{ path: '$.data.screens.request', value: { app: 'shop' } }]);
        await flush();

        // Assert
        expect(calls).toEqual([{ method: 'GET', path: '/apps/shop/screens' }]);
        expect(memory.get('$.data.screens.list')).toEqual(['home', 'about']);
        expect(memory.get('$.data.screens.status')).toEqual(expect.objectContaining({ token: requestToken({ app: 'shop' }), state: 'ready' }));
        expect(memory.get('$.data.screens.error')).toBeUndefined();
    });

    it('should write the reason, the HTTP status and the answer at the error path when the route refuses', async () => {
        // Arrange
        const memory = stateHost({ data: { screens: { request: { app: 'shop' } } } }, { request: () => Promise.resolve({ status: 404, value: { error: 'no such app' } }) });

        // Act
        createLogicEngine(SCREENS, memory.host).start();
        await flush();

        // Assert
        expect(memory.get('$.data.screens.error')).toEqual({ reason: 'no such app', status: 404, value: { error: 'no such app' } });
        expect(memory.get('$.data.screens.status')).toEqual(expect.objectContaining({ state: 'error', reason: 'no such app' }));
    });

    it('should fail without a request adapter', async () => {
        // Arrange
        const memory = stateHost({ data: { screens: { request: { app: 'shop' } } } });

        // Act
        createLogicEngine(SCREENS, memory.host).start();
        await flush();

        // Assert
        expect(memory.get('$.data.screens.error')).toEqual({ reason: 'no request adapter is given, so no route can be called' });
    });
});

describe('readLogic: request effects', () => {
    it('should read a request effect, run it in the browser and list its error path in its writes', () => {
        // Act
        const result = readLogic(SCREENS as unknown as JsonValue);

        // Assert
        expect(result.errors).toEqual([]);
        expect(logicFor(SCREENS, 'client').effects).toHaveProperty('loadScreens');
        expect(logicFor(SCREENS, 'server').effects ?? {}).not.toHaveProperty('loadScreens');
    });

    it('should refuse a route beside run, a bad route or method, a method without a route and a request effect on the server', () => {
        // Arrange
        const logic = {
            effects: {
                both: { request: '$.data.r', run: '$.functions.host.f', route: '/x', status: '$.data.s' },
                away: { request: '$.data.r', route: 'https://evil.example/x', status: '$.data.s' },
                verb: { request: '$.data.r', route: '/x', method: 'TRACE', status: '$.data.s' },
                bare: { request: '$.data.r', run: '$.functions.host.f', method: 'GET', status: '$.data.s' },
                server: { request: '$.data.r', route: '/x', runs: 'server', status: '$.data.s' }
            }
        } as unknown as JsonValue;

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors.map((error) => error.statePath)).toEqual(
            expect.arrayContaining(['$.logic.effects.both.run', '$.logic.effects.away.route', '$.logic.effects.verb.method', '$.logic.effects.bare.method', '$.logic.effects.server'])
        );
    });
});

describe('createLogicEngine: streaming reads', () => {
    const EVENTS: LogicDocument = Object.freeze({
        effects: {
            hear: { request: '$.data.events.request', route: '/apps/{app}/events', stream: true, status: '$.data.events.status', value: '$.data.events.heard' }
        }
    }) as LogicDocument;

    it('should add each event heard to the list at value, numbered on over a later call, and be ready when the stream ends', async () => {
        // Arrange
        const ends: (() => void)[] = [];
        const calls: LogicEdgeCall[] = [];
        const hearers: ((event: JsonValue) => void)[] = [];
        const memory = stateHost({ data: { events: { request: { app: 'shop' } } } }, {
            request: (call, _signal, heard) => {
                calls.push(call);
                hearers.push(heard as (event: JsonValue) => void);
                return new Promise<LogicEdgeAnswer>((resolve) => ends.push(() => resolve({ status: 200 })));
            }
        });
        const engine = createLogicEngine(EVENTS, memory.host);
        engine.start();
        await flush();

        // Act
        hearers[0]?.({ type: 'say', delta: 'Hi' });
        hearers[0]?.('not an object');
        hearers[0]?.({ type: 'done' });
        const open = memory.get('$.data.events.status');
        ends[0]?.();
        await flush();
        const ended = memory.get('$.data.events.status');
        memory.host.commit([{ path: '$.data.events.request', value: { app: 'shop', again: 1 } }]);
        engine.changes([{ path: '$.data.events.request', value: { app: 'shop', again: 1 } }]);
        await flush();
        hearers[1]?.({ type: 'state' });

        // Assert
        expect(calls[0]).toEqual({ method: 'GET', path: '/apps/shop/events', stream: true });
        expect(open).toEqual(expect.objectContaining({ state: 'loading' }));
        expect(ended).toEqual(expect.objectContaining({ state: 'ready' }));
        expect((memory.get('$.data.events.heard') as JsonObject[]).map((event) => [event['type'], event['seq'], typeof event['at']])).toEqual([
            ['say', 1, 'string'],
            ['done', 2, 'string'],
            ['state', 3, 'string']
        ]);
    });

    it('should drop the events of a call a newer request replaced', async () => {
        // Arrange
        const hearers: ((event: JsonValue) => void)[] = [];
        const memory = stateHost({ data: { events: { request: { app: 'shop' } } } }, {
            request: (_call, _signal, heard) => {
                hearers.push(heard as (event: JsonValue) => void);
                return new Promise<LogicEdgeAnswer>(() => undefined);
            }
        });
        const engine = createLogicEngine(EVENTS, memory.host);
        engine.start();
        await flush();
        memory.host.commit([{ path: '$.data.events.request', value: { app: 'cafe' } }]);
        engine.changes([{ path: '$.data.events.request', value: { app: 'cafe' } }]);
        await flush();

        // Act
        hearers[0]?.({ type: 'old' });
        hearers[1]?.({ type: 'new' });

        // Assert
        expect((memory.get('$.data.events.heard') as JsonObject[]).map((event) => event['type'])).toEqual(['new']);
    });

    it('should refuse a stream that is not a GET with a value, or that keeps records', () => {
        // Arrange
        const logic = {
            effects: {
                posted: { request: '$.data.r', route: '/x', method: 'POST', stream: true, status: '$.data.s', value: '$.data.v' },
                nowhere: { request: '$.data.r', route: '/x', stream: true, status: '$.data.s' },
                kept: { request: '$.data.r', route: '/x', stream: true, status: '$.data.s', value: '$.data.v', records: { into: '$.data.m', key: 'id' } },
                fn: { request: '$.data.r', run: '$.functions.host.f', stream: true, status: '$.data.s', value: '$.data.v' },
                fine: { request: '$.data.r', route: '/x', stream: true, status: '$.data.s', value: '$.data.v' }
            }
        } as unknown as JsonValue;

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors.map((error) => error.statePath).filter((path) => path?.endsWith('.stream'))).toEqual([
            '$.logic.effects.posted.stream',
            '$.logic.effects.nowhere.stream',
            '$.logic.effects.kept.stream',
            '$.logic.effects.fn.stream'
        ]);
    });
});

describe('isAppEvent: messages', () => {
    it('should take message.<name> and refuse a message with no name', () => {
        // Act
        const named = isAppEvent('message.refresh');
        const bare = isAppEvent('message.');
        const odd = isAppEvent('message.1st');

        // Assert
        expect([named, bare, odd]).toEqual([true, false, false]);
    });
});

describe('review fixes: request effects', () => {
    it('should refuse a filled {name} step of "." or "..", which would leave the route', () => {
        // Act
        const up = (): unknown => edgeCall({ route: '/apps/{id}/archive' }, { id: '..' });
        const here = (): unknown => edgeCall({ route: '/apps/{id}/archive' }, { id: '.' });
        const dotted = edgeCall({ route: '/apps/{id}' }, { id: '...' });

        // Assert
        expect(up).toThrow(EdgeFailure);
        expect(here).toThrow('which would leave the route');
        expect(dotted.path).toBe('/apps/...');
    });

    it('should refuse $.server in any path of a request effect, with or without runs', () => {
        // Arrange
        const logic = {
            effects: {
                request: { request: '$.server.r', route: '/x', status: '$.data.s' },
                value: { request: '$.data.r', route: '/x', status: '$.data.s', value: '$.server.v' },
                status: { request: '$.data.r', route: '/x', status: '$.server.s' },
                error: { request: '$.data.r', route: '/x', status: '$.data.s', error: '$.server.e' },
                records: { request: '$.data.r', route: '/x', status: '$.data.s', records: { into: '$.server.orders', key: 'id' } },
                browser: { request: '$.data.r', route: '/x', status: '$.data.s', value: '$.server.v', runs: 'client' }
            }
        } as unknown as JsonValue;

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors.filter((error) => error.code === 'SUI-LOGIC-RUNS').map((error) => error.statePath)).toEqual([
            '$.logic.effects.request.request',
            '$.logic.effects.value.value',
            '$.logic.effects.status.status',
            '$.logic.effects.error.error',
            '$.logic.effects.records.records.into',
            '$.logic.effects.browser.value'
        ]);
    });
});

const WRITES: LogicDocument = Object.freeze({
    effects: {
        nodes: {
            request: '$.data.editor.nodes.request',
            method: 'POST',
            route: '/edit/{app}/nodes',
            status: '$.data.editor.nodes.status',
            value: '$.data.editor.nodes.value',
            error: '$.data.editor.nodes.error',
            revision: { at: '$.data.editor.revision', from: 'revision' }
        },
        views: {
            request: '$.data.editor.views.request',
            method: 'POST',
            route: '/edit/{app}/views/{what}',
            status: '$.data.editor.views.status',
            value: '$.data.editor.views.value',
            error: '$.data.editor.views.error',
            revision: { at: '$.data.editor.revision', from: 'appRevision' }
        }
    }
}) as LogicDocument;

/** A route adapter whose calls answer when the test says so */
function heldRoutes() {
    const calls: { call: LogicEdgeCall; signal: AbortSignal; answer(value: LogicEdgeAnswer): void }[] = [];
    const request = (call: LogicEdgeCall, signal: AbortSignal): Promise<LogicEdgeAnswer> =>
        new Promise((resolve) => {
            calls.push({ call, signal, answer: resolve });
        });
    return { calls, request };
}

describe('createLogicEngine: document writes', () => {
    const send = (memory: ReturnType<typeof stateHost>, engine: ReturnType<typeof createLogicEngine>, path: string, value: JsonValue): void => {
        memory.host.commit([{ path, value }]);
        engine.changes([{ path, value }]);
    };

    it('should send document writes one at a time, each at the revision the one before it left', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 4 } } }, { request: routes.request });
        const engine = createLogicEngine(WRITES, memory.host);
        engine.start();

        // Act
        send(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['a'] });
        send(memory, engine, '$.data.editor.views.request', { app: 'shop', what: 'logic', units: ['b'] });
        await flush();
        const sentFirst = routes.calls.length;
        routes.calls[0]?.answer({ status: 200, value: { revision: 5 } });
        await flush();
        routes.calls[1]?.answer({ status: 200, value: { appRevision: 6 } });
        await flush();

        // Assert
        expect(sentFirst).toBe(1);
        expect(routes.calls.map((each) => each.call)).toEqual([
            { method: 'POST', path: '/edit/shop/nodes', body: { operations: ['a'], revision: 4 } },
            { method: 'POST', path: '/edit/shop/views/logic', body: { units: ['b'], revision: 5 } }
        ]);
        expect(memory.get('$.data.editor.revision')).toBe(6);
    });

    it('should send a newer request after the one out, never aborting it', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 1 } } }, { request: routes.request });
        const engine = createLogicEngine(WRITES, memory.host);
        engine.start();

        // Act
        send(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['a'] });
        await flush();
        send(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['b'] });
        await flush();
        const aborted = routes.calls[0]?.signal.aborted;
        routes.calls[0]?.answer({ status: 200, value: { revision: 2 } });
        await flush();

        // Assert
        expect(aborted).toBe(false);
        expect(routes.calls.map((each) => (each.call.body as JsonObject)['operations'])).toEqual([['a'], ['b']]);
        expect((routes.calls[1]?.call.body as JsonObject)['revision']).toBe(2);
    });

    it('should take a null request as none, so clearing a write sends nothing more', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 1 } } }, { request: routes.request });
        const engine = createLogicEngine(WRITES, memory.host);
        engine.start();

        // Act
        send(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['a'] });
        await flush();
        send(memory, engine, '$.data.editor.nodes.request', null);
        routes.calls[0]?.answer({ status: 200, value: { revision: 2 } });
        await flush();
        send(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['b'] });
        await flush();

        // Assert
        expect(routes.calls.map((each) => (each.call.body as JsonObject)['operations'])).toEqual([['a'], ['b']]);
    });

    it('should fail a write its route cannot take and send the next one', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 1 } } }, { request: routes.request });
        const engine = createLogicEngine(WRITES, memory.host);
        engine.start();

        // Act
        send(memory, engine, '$.data.editor.nodes.request', { operations: ['a'] });
        send(memory, engine, '$.data.editor.views.request', { app: 'shop', what: 'logic', units: ['b'] });
        await flush();

        // Assert
        expect((memory.get('$.data.editor.nodes.status') as JsonObject)['state']).toBe('error');
        expect(routes.calls.map((each) => each.call.path)).toEqual(['/edit/shop/views/logic']);
    });

    it('should keep the held revision when an answer carries an older one, and go on after a refusal', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 9 } } }, { request: routes.request });
        const engine = createLogicEngine(WRITES, memory.host);
        engine.start();

        // Act
        send(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['a'] });
        send(memory, engine, '$.data.editor.views.request', { app: 'shop', what: 'locale', writes: [] });
        await flush();
        routes.calls[0]?.answer({ status: 409, value: { message: 'changed elsewhere' } });
        await flush();
        routes.calls[1]?.answer({ status: 200, value: { appRevision: 3 } });
        await flush();

        // Assert
        expect(memory.get('$.data.editor.nodes.error')).toEqual({ reason: 'changed elsewhere', status: 409, value: { message: 'changed elsewhere' } });
        expect(routes.calls).toHaveLength(2);
        expect(memory.get('$.data.editor.revision')).toBe(9);
    });

    it('should refuse a revision on an effect that calls no route, and a malformed one', () => {
        // Arrange
        const logic = {
            effects: {
                run: { request: '$.data.r', run: '$.functions.host.f', status: '$.data.s', revision: { at: '$.data.v', from: 'revision' } },
                shape: { request: '$.data.r', method: 'POST', route: '/x', status: '$.data.s', revision: { at: '$.data.v', from: 3, extra: 1 } }
            }
        } as unknown as JsonValue;

        // Act
        const read = readLogic(logic);

        // Assert
        expect(read.errors.map((error) => error.statePath)).toEqual(expect.arrayContaining(['$.logic.effects.run.revision', '$.logic.effects.shape.revision.from']));
    });
});

/** The editor's writes with a history: a request's undo field is its step */
const HISTORY: LogicDocument = Object.freeze({
    effects: Object.fromEntries(
        Object.entries(WRITES.effects ?? {}).map(([name, effect]) => [name, { ...effect, revision: { ...(effect.revision as { at: string; from: string }), history: '$.data.editor.history', step: 'undo' } }])
    )
});

describe('createLogicEngine: document write history', () => {
    const write = (memory: ReturnType<typeof stateHost>, engine: ReturnType<typeof createLogicEngine>, path: string, value: JsonValue): void => {
        memory.host.commit([{ path, value }]);
        engine.changes([{ path, value }]);
    };
    const step = (what: string, operations: string[]): JsonValue => ({ what, back: [{ effect: 'nodes', request: { app: 'shop', operations } }] });

    it('should keep a step answered, send its way back on undo and its way forward on redo', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 1 } } }, { request: routes.request });
        const engine = createLogicEngine(HISTORY, memory.host);
        engine.start();
        write(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['a'], undo: step('Set a', ['not a']) });
        await flush();
        routes.calls[0]?.answer({ status: 200, value: { revision: 2 } });
        await flush();
        const kept = memory.get('$.data.editor.history');

        // Act
        write(memory, engine, '$.data.editor.history.run', 'undo');
        await flush();
        const statusDuringUndo = memory.get('$.data.editor.nodes.status');
        routes.calls[1]?.answer({ status: 200, value: { revision: 3 } });
        await flush();
        const undone = memory.get('$.data.editor.history');
        write(memory, engine, '$.data.editor.history.run', 'redo');
        await flush();
        routes.calls[2]?.answer({ status: 200, value: { revision: 4 } });
        await flush();

        // Assert
        expect(routes.calls.map((each) => each.call.body)).toEqual([
            { operations: ['a'], revision: 1 },
            { operations: ['not a'], revision: 2 },
            { operations: ['a'], revision: 3 }
        ]);
        expect(kept).toEqual({ undo: [{ what: 'Set a', forward: [{ effect: 'nodes', request: { app: 'shop', operations: ['a'] } }], back: [{ effect: 'nodes', request: { app: 'shop', operations: ['not a'] } }] }], redo: [], replayed: 0 });
        expect((statusDuringUndo as JsonObject)['state']).toBe('ready');
        expect(undone).toMatchObject({ undo: [], redo: [{ what: 'Set a' }], replayed: 1 });
        expect(memory.get('$.data.editor.history')).toMatchObject({ undo: [{ what: 'Set a' }], redo: [], replayed: 2 });
        expect(memory.get('$.data.editor.revision')).toBe(4);
    });

    it('should empty the history after a write without a step, a conflict, or a revision no write left', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 1 } } }, { request: routes.request });
        const engine = createLogicEngine(HISTORY, memory.host);
        engine.start();
        const keep = async (operations: string[], revision: number): Promise<void> => {
            write(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations, undo: step('Set', ['back']) });
            await flush();
            routes.calls[routes.calls.length - 1]?.answer({ status: 200, value: { revision } });
            await flush();
        };
        const sizes: number[] = [];
        const size = (): number => ((memory.get('$.data.editor.history') as JsonObject)['undo'] as JsonValue[]).length;

        // Act
        await keep(['a'], 2);
        sizes.push(size());
        write(memory, engine, '$.data.editor.views.request', { app: 'shop', what: 'logic', units: [] });
        await flush();
        routes.calls[routes.calls.length - 1]?.answer({ status: 200, value: { appRevision: 3 } });
        await flush();
        sizes.push(size());
        await keep(['b'], 4);
        write(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['c'], undo: step('Set', ['back']) });
        await flush();
        routes.calls[routes.calls.length - 1]?.answer({ status: 409, value: { message: 'changed elsewhere' } });
        await flush();
        sizes.push(size());
        await keep(['d'], 5);
        write(memory, engine, '$.data.editor.revision', 9);
        await flush();
        sizes.push(size());

        // Assert
        expect(sizes).toEqual([1, 0, 0, 0]);
    });

    it('should empty the history when a write of undo is refused', async () => {
        // Arrange
        const routes = heldRoutes();
        const memory = stateHost({ data: { editor: { revision: 1 } } }, { request: routes.request });
        const engine = createLogicEngine(HISTORY, memory.host);
        engine.start();
        write(memory, engine, '$.data.editor.nodes.request', { app: 'shop', operations: ['a'], undo: step('Set a', ['not a']) });
        await flush();
        routes.calls[0]?.answer({ status: 200, value: { revision: 2 } });
        await flush();

        // Act
        write(memory, engine, '$.data.editor.history.run', 'undo');
        await flush();
        routes.calls[1]?.answer({ status: 400, value: { message: 'refused' } });
        await flush();

        // Assert
        expect(memory.get('$.data.editor.history')).toEqual({ undo: [], redo: [], replayed: 1 });
        expect(memory.get('$.data.editor.history.run')).toBeUndefined();
    });

    it('should refuse a history without the field that carries a step', () => {
        // Arrange
        const logic = { effects: { nodes: { ...WRITES.effects?.['nodes'], revision: { at: '$.data.v', from: 'revision', history: '$.data.h' } } } } as unknown as JsonValue;

        // Act
        const read = readLogic(logic);

        // Assert
        expect(read.errors.map((error) => error.statePath)).toContain('$.logic.effects.nodes.revision');
    });
});

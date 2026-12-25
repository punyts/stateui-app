import { describe, expect, it } from 'vitest';
import { cloneJson, isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { createLogicEngine, readLogic } from './index.js';
import type { BrowserEffect, LogicDocument, LogicHost, LogicWrite } from './index.js';

function walk(state: JsonValue, path: string): JsonValue | undefined {
    let current: JsonValue | undefined = state;
    for (const step of path.slice(2).split('.')) {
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
        current[steps[steps.length - 1] as string] = cloneJson(write.value as JsonValue);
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

const KEPT: LogicDocument = Object.freeze({
    effects: { keptFrame: { request: '$.data.kept.request', browser: 'kept', status: '$.data.kept.status', value: '$.data.kept.value', runs: 'browser' } }
}) as LogicDocument;

describe('browser effects', () => {
    it('should ask the host’s browser adapter and write its answer at the value', async () => {
        // Arrange
        const asked: { kind: BrowserEffect; request: JsonValue }[] = [];
        const memory = stateHost(
            { data: { kept: {} } },
            {
                browser: (kind, request) => {
                    asked.push({ kind, request });
                    return Promise.resolve({ value: { size: 'phone' } });
                }
            }
        );
        const engine = createLogicEngine(KEPT, memory.host);
        engine.start();

        // Act
        memory.host.commit([{ path: '$.data.kept.request', value: { key: 'frame.a1' } }]);
        engine.changes([{ path: '$.data.kept.request', value: { key: 'frame.a1' } }]);
        await flush();

        // Assert
        expect(asked).toEqual([{ kind: 'kept', request: { key: 'frame.a1' } }]);
        expect(memory.get('$.data.kept.value')).toEqual({ size: 'phone' });
        expect(memory.get('$.data.kept.status')).toEqual(expect.objectContaining({ state: 'ready' }));
    });

    it('should hand a live ask to the host’s adapter and write its answer', async () => {
        // Arrange
        const asked: { kind: BrowserEffect; request: JsonValue }[] = [];
        const memory = stateHost({ data: { live: {} } }, {
            browser: (kind, request) => {
                asked.push({ kind, request });
                return Promise.resolve({ value: { added: ['$.screens.home.children.text'] } });
            }
        });
        const live = {
            effects: { liveDraw: { request: '$.data.live.request', browser: 'live', status: '$.data.live.status', value: '$.data.live.value', runs: 'browser' } }
        } as LogicDocument;
        const engine = createLogicEngine(live, memory.host);
        engine.start();

        // Act
        memory.host.commit([{ path: '$.data.live.request', value: { draw: [] } }]);
        engine.changes([{ path: '$.data.live.request', value: { draw: [] } }]);
        await flush();

        // Assert
        expect(asked).toEqual([{ kind: 'live', request: { draw: [] } }]);
        expect(memory.get('$.data.live.value')).toEqual({ added: ['$.screens.home.children.text'] });
    });

    it('should fail with no browser adapter', async () => {
        // Arrange
        const memory = stateHost({ data: { kept: { request: { key: 'frame.a1' } } } });

        // Act
        createLogicEngine(KEPT, memory.host).start();
        await flush();

        // Assert
        expect(memory.get('$.data.kept.status')).toEqual(expect.objectContaining({ state: 'error' }));
    });

    it('should refuse a browser effect of a kind not known, with a route, on the server or with records', () => {
        // Arrange
        const effects = {
            unknown: { request: '$.data.a.request', browser: 'camera', status: '$.data.a.status' },
            routed: { request: '$.data.b.request', browser: 'clipboard', route: '/apps', status: '$.data.b.status' },
            server: { request: '$.data.c.request', browser: 'kept', status: '$.data.c.status', runs: 'server' },
            listed: { request: '$.data.d.request', browser: 'kept', status: '$.data.d.status', records: { into: '$.data.d.rows', key: 'id' } }
        };

        // Act
        const read = readLogic({ effects } as unknown as JsonValue);

        // Assert
        const paths = read.errors.map((error) => error.statePath ?? '');
        for (const name of Object.keys(effects)) expect(paths.some((path) => path.includes(name))).toBe(true);
    });
});

describe('navigate with tab', () => {
    const OPENS: LogicDocument = Object.freeze({
        rules: { opens: { when: { path: '$.data.go' }, do: [{ command: 'navigate', target: '/apps/a1', tab: true }] } }
    }) as LogicDocument;

    it('should open the page in a new tab through the host and leave the page as it is', async () => {
        // Arrange
        const opened: string[] = [];
        const left: string[] = [];
        const memory = stateHost({ data: { go: 0 } }, { open: (path) => opened.push(path), leave: (path) => left.push(path) });
        const engine = createLogicEngine(OPENS, memory.host);
        engine.start();

        // Act
        memory.host.commit([{ path: '$.data.go', value: 1 }]);
        engine.changes([{ path: '$.data.go', value: 1 }]);
        await flush();

        // Assert
        expect(opened).toEqual(['/apps/a1']);
        expect(left).toEqual([]);
    });
});

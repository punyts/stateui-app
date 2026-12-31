import { describe, expect, it } from 'vitest';
import { logicFor, readLogic } from './index.js';
import type { LogicDocument } from './index.js';

const SET_COUNT = [{ command: 'set', target: '$.data.stats.count', value: '{{ size($.data.items) }}' }];

describe('readLogic: runs', () => {
    it('should keep runs on every kind of unit that may run in the browser', () => {
        // Arrange
        const logic = {
            machines: { phase: { runs: 'client', state: '$.data.phase', initial: 'idle', transitions: [{ when: { path: '$.data.go' }, to: 'idle' }] } },
            rules: { count: { runs: 'client', when: { path: '$.data.items' }, do: SET_COUNT } },
            tables: { fee: { runs: 'client', inputs: { total: '$.data.total' }, outputs: { fee: '$.data.fee' }, rows: [{ fee: 5 }] } },
            computes: { tax: { runs: 'server', inputs: { total: '$.data.total' }, run: '$.functions.host.tax', outputs: { tax: '$.data.tax' } } }
        };

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.logic.machines?.['phase']?.runs).toBe('client');
        expect(result.logic.rules?.['count']?.runs).toBe('client');
        expect(result.logic.tables?.['fee']?.runs).toBe('client');
        expect(result.logic.computes?.['tax']?.runs).toBe('server');
    });

    it('should leave runs absent on a unit that does not give it', () => {
        // Act
        const result = readLogic({ rules: { count: { when: { path: '$.data.items' }, do: SET_COUNT } } });

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.logic.rules?.['count']).not.toHaveProperty('runs');
    });

    it('should refuse a runs that is neither server nor browser with SUI-LOGIC-SHAPE', () => {
        // Act
        const result = readLogic({ rules: { count: { runs: 'edge', when: { path: '$.data.items' }, do: SET_COUNT } } });

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-SHAPE', '$.logic.rules.count.runs']]);
        expect(result.logic.rules).toBeUndefined();
    });

    it('should refuse a guard in the browser, since a guard protects the data', () => {
        // Act
        const result = readLogic({ rules: { noDrafts: { runs: 'client', when: { path: '$.data.items.{id}' }, do: [{ command: 'reject', reason: 'No' }] } } });

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-RUNS', '$.logic.rules.noDrafts']]);
        expect(result.errors[0]?.message).toContain('a guard protects the data');
        expect(result.logic.rules).toBeUndefined();
    });

    it('should refuse an effect in the browser, since its secrets are on the server', () => {
        // Act
        const result = readLogic({ effects: { fetch: { runs: 'client', request: '$.data.request', run: '$.functions.host.ordersFetch', status: '$.data.status' } } });

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-RUNS', '$.logic.effects.fetch']]);
        expect(result.errors[0]?.message).toContain('secrets are on the server');
        expect(result.logic.effects).toBeUndefined();
    });

    it('should keep a browser effect whose function runs on the client, and refuse one whose function runs on the server only', () => {
        // Arrange
        const entry = (runs: readonly ('server' | 'client')[]) => ({ id: 'f', path: '', kind: 'effect' as const, runs, summary: '', inputs: {}, outputs: {} });
        const functions = {
            has: () => true,
            compute: () => undefined,
            expression: () => undefined,
            effect: () => undefined,
            entry: (path: string) => (path === '$.functions.host.http' ? entry(['server', 'client']) : entry(['server']))
        };
        const effects = {
            call: { runs: 'client', request: '$.data.request', run: '$.functions.host.http', status: '$.data.status' },
            mac: { runs: 'client', request: '$.data.mac', run: '$.functions.host.cryptoHmac', status: '$.data.status' }
        };

        // Act
        const result = readLogic({ effects }, { functions: functions as never });

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-RUNS', '$.logic.effects.mac']]);
        expect(Object.keys(result.logic.effects ?? {})).toEqual(['call']);
    });

    it('should refuse a browser machine with a call command, since the server answers it', () => {
        // Arrange
        const machine = {
            runs: 'client',
            state: '$.data.phase',
            initial: 'idle',
            transitions: [{ when: { path: '$.data.go' }, to: 'idle', do: [{ command: 'call', target: 'charge', as: 'paid' }] }]
        };

        // Act
        const result = readLogic({ machines: { pay: machine } });

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-RUNS', '$.logic.machines.pay.transitions.0.do.0']]);
        expect(result.errors[0]?.message).toContain('"call" is answered by the server');
        expect(result.logic.machines).toBeUndefined();
    });

    it('should refuse a browser unit that reads or writes a $.server path, naming where, never the value', () => {
        // Arrange
        const logic = {
            rules: {
                reads: { runs: 'client', when: { path: '$.data.items' }, do: [{ command: 'set', target: '$.data.total', value: '{{ size($.server.secrets) }}' }] },
                writes: { runs: 'client', when: { path: '$.data.items' }, do: [{ command: 'set', target: '$.server.audit', value: 'hidden-value' }] },
                server: { runs: 'server', when: { path: '$.server.audit' }, do: SET_COUNT }
            }
        };

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-LOGIC-RUNS', '$.logic.rules.reads.do.0.value'],
            ['SUI-LOGIC-RUNS', '$.logic.rules.writes.do.0.target']
        ]);
        expect(result.errors[1]?.message).toContain('$.server never reaches a browser');
        expect(result.errors[1]?.message).not.toContain('hidden-value');
        expect(Object.keys(result.logic.rules ?? {})).toEqual(['server']);
    });
});

describe('logicFor', () => {
    it('should give both sides the working values', () => {
        // Arrange
        const work = { asked: '' };

        // Act
        const sides = [logicFor({ work }, 'server'), logicFor({ work }, 'client')];

        // Assert
        expect(sides).toEqual([{ work }, { work }]);
    });

    it('should give the browser a browser effect without runs, as it gives a request effect', () => {
        // Arrange
        const effects: LogicDocument['effects'] = { copy: { request: '$.data.copy', browser: 'clipboard', status: '$.data.copied' } };

        // Act
        const sides = [logicFor({ effects }, 'server'), logicFor({ effects }, 'client')];

        // Assert
        expect(sides).toEqual([{}, { effects }]);
    });

    const logic: LogicDocument = {
        machines: { phase: { runs: 'client', state: '$.data.phase', initial: 'idle', transitions: [] } },
        rules: {
            plain: { when: { path: '$.data.a' }, do: [] },
            server: { runs: 'server', when: { path: '$.data.b' }, do: [] },
            local: { runs: 'client', when: { path: '$.data.c' }, do: [] }
        },
        effects: { fetch: { request: '$.data.request', run: '$.functions.host.fetch', status: '$.data.status' } }
    };

    it('should give the server the units without runs and those with runs server', () => {
        // Act
        const server = logicFor(logic, 'server');

        // Assert
        expect(Object.keys(server)).toEqual(['rules', 'effects']);
        expect(Object.keys(server.rules ?? {})).toEqual(['plain', 'server']);
        expect(Object.keys(server.effects ?? {})).toEqual(['fetch']);
    });

    it('should give the browser only the units with runs browser', () => {
        // Act
        const browser = logicFor(logic, 'client');

        // Assert
        expect(Object.keys(browser)).toEqual(['machines', 'rules']);
        expect(Object.keys(browser.rules ?? {})).toEqual(['local']);
    });

    it('should give an empty document for a side with no units', () => {
        // Act
        const browser = logicFor({ rules: { plain: { when: { path: '$.data.a' }, do: [] } } }, 'client');

        // Assert
        expect(browser).toEqual({});
    });

    it('should let a browser rule watch and read $.runtime.view, the window the mount follows', () => {
        // Arrange
        const logic = { rules: { phone: { runs: 'client', when: { path: '$.runtime.view.below.md', if: '$.runtime.view.below.md' }, do: [{ command: 'set', target: '$.work.narrow', value: true }] } }, work: { narrow: false } };

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.logic.rules?.['phone']?.when).toMatchObject({ path: '$.runtime.view.below.md' });
    });

    it('should refuse a unit that reads $.runtime.view without runs browser with SUI-LOGIC-RUNS', () => {
        // Arrange
        const rule = { when: { path: '$.data.items' }, do: [{ command: 'set', target: '$.data.wide', value: '{{ !$.runtime.view.below.md }}' }] };

        // Act
        const absent = readLogic({ rules: { wide: rule } });
        const server = readLogic({ rules: { wide: { ...rule, runs: 'server' } } });

        // Assert
        expect(absent.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-RUNS', '$.logic.rules.wide']]);
        expect(server.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LOGIC-RUNS', '$.logic.rules.wide']]);
        expect(server.errors[0]?.message).toContain('$.runtime.view');
    });

    it('should refuse a write to $.runtime.view with SUI-LOGIC-PATH', () => {
        // Act
        const result = readLogic({ rules: { narrow: { runs: 'client', when: { path: '$.data.items' }, do: [{ command: 'set', target: '$.runtime.view.below.md', value: true }] } } });

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-LOGIC-PATH']);
    });
});

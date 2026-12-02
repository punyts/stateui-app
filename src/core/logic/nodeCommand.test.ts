import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../types.js';
import { createLogicEngine, LOGIC_FUNCTION_NAMES, readLogic } from './index.js';
import type { LogicHost } from './index.js';

const VIEWPORT = '$.screens.board.children.viewport';
const COMMANDS: Record<string, readonly string[]> = { [VIEWPORT]: ['zoomIn', 'zoomOut', 'fit'] };
const OPTIONS = {
    commands: (path: string) => COMMANDS[path],
    resolve: (reference: string) => (reference === '#viewport' ? VIEWPORT : undefined)
};

function fitRule(step: Record<string, JsonValue>, runs: string | null = 'browser') {
    return { rules: { fit: { ...(runs === null ? {} : { runs }), when: { path: '$.data.loaded' }, do: [{ command: 'node-command', ...step }] } } };
}

describe('readLogic: node-command', () => {
    it('should accept a command the target node declares, by #name or by path', () => {
        // Act
        const byName = readLogic(fitRule({ target: '#viewport', name: 'fit' }), OPTIONS);
        const byPath = readLogic(fitRule({ target: VIEWPORT, name: 'zoomIn', value: 2 }), OPTIONS);

        // Assert
        expect(byName.errors).toEqual([]);
        expect(byPath.errors).toEqual([]);
    });

    it('should refuse a command the component does not declare, naming the ones it has', () => {
        // Act
        const result = readLogic(fitRule({ target: '#viewport', name: 'spin' }), OPTIONS);

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-LOGIC-NODE-COMMAND']);
        expect(result.errors[0]?.message).toContain('zoomIn, zoomOut, fit');
    });

    it('should refuse a target that is no node and a missing name', () => {
        // Act
        const data = readLogic(fitRule({ target: '$.data.items', name: 'fit' }), OPTIONS);
        const gone = readLogic(fitRule({ target: '$.screens.board.children.none', name: 'fit' }), OPTIONS);
        const unnamed = readLogic(fitRule({ target: '#viewport' }), OPTIONS);

        // Assert
        expect(data.errors.map((error) => error.code)).toEqual(['SUI-LOGIC-NODE-COMMAND']);
        expect(gone.errors[0]?.message).toContain('is not a node');
        expect(unnamed.errors.map((error) => error.code)).toEqual(['SUI-LOGIC-SHAPE']);
    });

    it('should refuse a unit with a node command that runs on the server or does not say where it runs', () => {
        // Act
        const server = readLogic(fitRule({ target: '#viewport', name: 'fit' }, 'server'), OPTIONS);
        const absent = readLogic(fitRule({ target: '#viewport', name: 'fit' }, null), OPTIONS);

        // Assert
        expect(server.errors.map((error) => error.code)).toEqual(['SUI-LOGIC-RUNS']);
        expect(absent.errors.map((error) => error.code)).toEqual(['SUI-LOGIC-RUNS']);
    });
});

describe('createLogicEngine: node-command', () => {
    it('should hand the command to the host after the transition commits', () => {
        // Arrange
        const state: Record<string, JsonValue> = { '$.data.loaded': false, '$.data.zoom': 3 };
        const ran: [string, string, JsonValue | undefined][] = [];
        const host: LogicHost = {
            get: (path) => state[path],
            commit: (writes) => {
                for (const write of writes) if (write.value !== undefined) state[write.path] = write.value;
            },
            resolve: OPTIONS.resolve,
            command: (path, name, value) => ran.push([path, name, value])
        };
        const { logic, errors } = readLogic(fitRule({ target: '#viewport', name: 'zoomIn', value: '$.data.zoom' }), OPTIONS);
        const engine = createLogicEngine(logic, host);
        engine.start();

        // Act
        state['$.data.loaded'] = true;
        engine.changes([{ path: '$.data.loaded', value: true, previous: false }]);

        // Assert
        expect(errors).toEqual([]);
        expect(ran).toEqual([[VIEWPORT, 'zoomIn', 3]]);
    });

    it('should run a node command of an onLoad rule at start, as its data stands', () => {
        // Arrange
        const state: Record<string, JsonValue> = { '$.data.loaded': true };
        const ran: [string, string, JsonValue | undefined][] = [];
        const host: LogicHost = { get: (path) => state[path], commit: () => undefined, resolve: OPTIONS.resolve, command: (path, name, value) => ran.push([path, name, value]) };
        const source = fitRule({ target: '#viewport', name: 'fit', value: 24 });
        const { logic, errors } = readLogic({ rules: { fit: { ...source.rules.fit, onLoad: true } } }, OPTIONS);
        const engine = createLogicEngine(logic, host);

        // Act
        engine.start();

        // Assert
        expect(errors).toEqual([]);
        expect(ran).toEqual([[VIEWPORT, 'fit', 24]]);
    });
});

describe('LOGIC_FUNCTION_NAMES: fill', () => {
    it('should offer fill to logic expressions', () => {
        // Assert
        expect(LOGIC_FUNCTION_NAMES).toContain('fill');
    });
});

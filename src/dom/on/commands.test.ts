import { describe, expect, it } from 'vitest';
import { runCommand } from './commands.js';
import type { CommandContext } from './commands.js';

/** A context with a plain store, raised with the payload given */
function contextOf(payload: unknown): { context: CommandContext; written: Map<string, unknown> } {
    const written = new Map<string, unknown>();
    const store = {
        get: (path: string): unknown => written.get(path),
        set: (path: string, value: never): boolean => {
            written.set(path, value);
            return true;
        }
    };
    const frame = { path: '$.app', key: 'app', node: { component: 'panel' }, instances: [] };
    const context = { chain: [frame], relative: [frame], rootPath: '$.app', library: {}, host: {} as Element, store, payload } as unknown as CommandContext;
    return { context, written };
}

describe('runCommand', () => {
    it("should set the event's payload where a value is $event", () => {
        // Arrange
        const { context, written } = contextOf('f2');

        // Act
        runCommand({ command: 'set', target: '$.data.removed', value: '$event' }, context);

        // Assert
        expect(written.get('$.data.removed')).toBe('f2');
    });

    it("should set a field of the event's payload, also inside an object, where a value is $event.path", () => {
        // Arrange
        const { context, written } = contextOf({ key: 'f1', text: 'Hello' });

        // Act
        runCommand({ command: 'set', target: '$.data.asked', value: { text: '$event.text', kind: 'chip' } }, context);

        // Assert
        expect(written.get('$.data.asked')).toEqual({ text: 'Hello', kind: 'chip' });
    });
});

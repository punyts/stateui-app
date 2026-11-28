import { describe, expect, it } from 'vitest';
import { resolveNode } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { Node } from '../types.js';
import { validateOn } from './index.js';

function shapeOf(input: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', ...input }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const LIBRARY: ComponentLibrary = {
    panel: { tier: 'root', tag: 'ui-panel', shape: shapeOf({}) },
    button: { tier: 'root', tag: 'ui-button', shape: shapeOf({ events: ['press'] }) },
    tabs: {
        tier: 'root',
        tag: 'ui-tabs',
        shape: shapeOf({ properties: { body: { type: 'node' } }, commands: ['select', 'reset'], commandNeeds: { select: 'value' } })
    },
    records: {
        tier: 'root',
        tag: 'ui-records',
        shape: shapeOf({ properties: { row: { type: 'node', row: true }, header: { type: 'node' } }, commands: ['delete'], commandNeeds: { delete: 'row' } })
    },
    viewport: {
        tier: 'root',
        tag: 'ui-viewport',
        shape: shapeOf({ properties: { content: { type: 'node' } }, events: ['press'], commands: ['lookAt'], commandNeeds: { lookAt: 'box' } })
    },
    diagram: { tier: 'root', tag: 'ui-diagram', shape: shapeOf({ events: ['select', 'layout'], eventPayloads: { select: 'box' } }) },
    places: { tier: 'root', tag: 'ui-places', shape: shapeOf({ events: ['select'], eventPayloads: { select: 'place' } }) }
};

function check(app: Node): [string, string | undefined][] {
    const resolved = resolveNode(app, LIBRARY);
    expect(resolved.errors).toEqual([]);
    return validateOn(resolved, LIBRARY).map((error) => [error.code, error.statePath]);
}

const press = (on: unknown): Node => ({ component: 'button', on: { press: on } }) as Node;
const withTabs = (button: Node): Node => ({ component: 'panel', children: { tabs: { component: 'tabs' } as Node, b: button } }) as Node;

describe('commandNeeds', () => {
    it('should refuse a command that needs a value when it has neither value nor from', () => {
        // Arrange
        const app = withTabs(press({ command: 'select', target: '$.app.children.tabs' }));

        // Act
        const errors = check(app);

        // Assert
        expect(errors).toEqual([['SUI-ON-NEED', '$.app.children.b.on.press']]);
    });

    it('should accept a command that needs a value when it has a value or from, and a command that needs nothing', () => {
        // Arrange
        const valued = withTabs(press({ command: 'select', target: '$.app.children.tabs', value: 'second' }));
        const read = withTabs(press({ command: 'select', target: '$.app.children.tabs', from: '$.data.tab' }));
        const plain = withTabs(press({ command: 'reset', target: '$.app.children.tabs' }));

        // Act
        const errors = [check(valued), check(read), check(plain)];

        // Assert
        expect(errors).toEqual([[], [], []]);
    });

    it('should refuse a command that needs a value when it is sent to $parent without one', () => {
        // Arrange
        const app: Node = { component: 'tabs', body: press({ command: 'select', target: '$parent' }) } as Node;

        // Act
        const errors = check(app);

        // Assert
        expect(errors).toEqual([['SUI-ON-NEED', '$.app.body.on.press']]);
    });

    it('should accept a command that needs a row when it is aimed at $row from the row template, and refuse it otherwise', () => {
        // Arrange
        const inRow: Node = { component: 'records', row: press({ command: 'delete', target: '$row' }) } as Node;
        const outside: Node = {
            component: 'panel',
            children: { list: { component: 'records' } as Node, b: press({ command: 'delete', target: '$.app.children.list', value: 'k1' }) }
        } as Node;

        // Act
        const errors = [check(inRow), check(outside)];

        // Assert
        expect(errors).toEqual([[], [['SUI-ON-NEED', '$.app.children.b.on.press']]]);
    });

    it('should accept a payload command without a value on an event whose payload carries that kind', () => {
        // Arrange
        const app: Node = { component: 'viewport', content: { component: 'diagram', on: { select: { command: 'lookAt', target: '$parent' } } } } as Node;

        // Act
        const errors = check(app);

        // Assert
        expect(errors).toEqual([]);
    });

    it('should refuse a payload command without a value on a press, on an event with no payload and on one of another kind', () => {
        // Arrange
        const button: Node = { component: 'viewport', content: press({ command: 'lookAt', target: '$parent' }) } as Node;
        const layout: Node = { component: 'viewport', content: { component: 'diagram', on: { layout: { command: 'lookAt', target: '$parent' } } } } as Node;
        const place: Node = { component: 'viewport', content: { component: 'places', on: { select: { command: 'lookAt', target: '$parent' } } } } as Node;

        // Act
        const errors = [check(button), check(layout), check(place)];

        // Assert
        expect(errors).toEqual([
            [['SUI-ON-NEED', '$.app.content.on.press']],
            [['SUI-ON-NEED', '$.app.content.on.layout']],
            [['SUI-ON-NEED', '$.app.content.on.select']]
        ]);
    });

    it('should accept a payload command on a press when it has a value or from', () => {
        // Arrange
        const valued: Node = { component: 'viewport', content: press({ command: 'lookAt', target: '$parent', value: { x: 0, y: 0, width: 10, height: 10 } }) } as Node;
        const read: Node = { component: 'viewport', content: press({ command: 'lookAt', target: '$parent', from: '$.data.box' }) } as Node;

        // Act
        const errors = [check(valued), check(read)];

        // Assert
        expect(errors).toEqual([[], []]);
    });

    it('should name the command and the path in the message and never the value', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: { list: { component: 'records' } as Node, b: press({ command: 'delete', target: '$.app.children.list', value: 'secret-key' }) }
        } as Node;

        // Act
        const [error] = validateOn(resolveNode(app, LIBRARY), LIBRARY);

        // Assert
        expect(error?.message).toContain('"delete"');
        expect(error?.message).toContain('$.app.children.b.on.press');
        expect(error?.message).not.toContain('secret-key');
    });
});

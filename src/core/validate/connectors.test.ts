import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import type { JsonObject, Node } from '../types.js';
import { validateDocument } from './index.js';
import { findShape } from './connectors.js';

function shapeOf(source: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', ...source }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const KINDS = ['rect', 'drawGroup', 'drawRepeat', 'connector'];
const any = { type: 'any' };

// Fixtures named as the real components are, since the validator goes by those names: the real ones are in stateui-components
const LIBRARY: ComponentLibrary = {
    drawing: { tier: 'root', tag: 'ui-drawing', shape: shapeOf({ childComponents: KINDS, properties: {} }) },
    rect: { tier: 'shape', shape: shapeOf({ properties: { x: any, draggable: any } }) },
    drawGroup: { tier: 'shape', shape: shapeOf({ childComponents: KINDS, properties: { anchors: { type: 'object', validators: { anchors: true } }, arrange: any } }) },
    drawRepeat: { tier: 'shape', shape: shapeOf({ properties: { records: any, row: { type: 'node' } } }) },
    connector: { tier: 'shape', shape: shapeOf({ properties: { from: { type: ['string', 'array'] }, to: { type: ['string', 'array'] }, fromAnchor: any, toAnchor: any } }) }
};

function found(children: Record<string, JsonObject>): { code: string; statePath?: string }[] {
    const app = { component: 'drawing', children } as Node;
    return validateDocument({ app }, LIBRARY)
        .errors.filter((error) => error.code === 'SUI-STATE-CONNECT' || error.code === 'SUI-STATE-ARRANGE')
        .map((error) => ({ code: error.code, statePath: error.statePath }));
}

const shapeWithAnchors = { component: 'drawGroup', children: { body: { component: 'drawGroup', anchors: { e: [10, 0], w: [-10, 0] }, children: { outline: { component: 'rect' } } } } };

describe('the connectors document validator', () => {
    it('should accept ends that name shapes, nested shapes in either form, their anchors and points', () => {
        // Arrange
        const children = {
            a: shapeWithAnchors,
            pool: { component: 'drawGroup', children: { b: shapeWithAnchors } },
            one: { component: 'connector', from: 'a', fromAnchor: 'e', to: 'pool.children.b', toAnchor: 'auto' },
            two: { component: 'connector', from: 'pool.b', to: [10, 20] }
        };

        // Act
        const errors = found(children);

        // Assert
        expect(errors).toEqual([]);
    });

    it('should report an end that names no shape and an anchor the shape lacks as SUI-STATE-CONNECT', () => {
        // Arrange
        const children = { a: shapeWithAnchors, c: { component: 'connector', from: 'missing', to: 'a', toAnchor: 'n' } };

        // Act
        const errors = found(children);

        // Assert
        expect(errors).toEqual([
            { code: 'SUI-STATE-CONNECT', statePath: '$.app.children.c.from' },
            { code: 'SUI-STATE-CONNECT', statePath: '$.app.children.c.toAnchor' }
        ]);
    });

    it('should leave linked, templated and repeat ends to the run', () => {
        // Arrange
        const children = {
            nodes: { component: 'drawRepeat', records: {}, row: { component: 'rect' } },
            c: { component: 'connector', '<-from': '$.data.x', to: 'nodes.k1' },
            d: { component: 'connector', from: '{{ $.data.y }}', to: 'nodes.rows.k2' }
        };

        // Act
        const errors = found(children);

        // Assert
        expect(errors).toEqual([]);
    });

    it('should warn for a draggable shape in an arranged group', () => {
        // Arrange
        const children = { g: { component: 'drawGroup', arrange: { kind: 'grid' }, children: { r: { component: 'rect', draggable: 'both' } } } };

        // Act
        const errors = found(children);

        // Assert
        expect(errors).toEqual([{ code: 'SUI-STATE-ARRANGE', statePath: '$.app.children.g.children.r' }]);
    });

    it('should find a shape by its key path and say open inside a repeat', () => {
        // Arrange
        const children = { g: { component: 'drawGroup', children: { r: { component: 'rect' } } }, n: { component: 'drawRepeat', row: { component: 'rect' } } };

        // Act
        const results = [findShape(children, 'g.r'), findShape(children, 'g.children.r'), findShape(children, 'n.k'), findShape(children, 'g.x')];

        // Assert
        expect(results).toEqual([{ node: children.g.children.r }, { node: children.g.children.r }, 'open', undefined]);
    });
});

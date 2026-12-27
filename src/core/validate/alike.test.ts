import { describe, expect, it } from 'vitest';
import { STORE_LIBRARY } from '../assemble/fixtures/storeApp.js';
import type { JsonObject, Node } from '../types.js';
import { contentKeys, screenSignature, validateDocument } from './index.js';

const LIBRARY = STORE_LIBRARY;

/** A screen of a heading over a grid of three cards, or a column of them */
function screen(layout: 'grid' | 'column', heading = 'Orders'): Node {
    return {
        component: 'panel',
        layout: { type: 'column' },
        children: {
            heading: { component: 'text', _value: heading },
            body: {
                component: 'panel',
                layout: layout === 'grid' ? { type: 'grid', cols: 3 } : { type: 'column' },
                children: { first: { component: 'banner' }, second: { component: 'banner' }, third: { component: 'banner' } }
            }
        }
    } as unknown as Node;
}

function app(screens: Record<string, Node>): JsonObject {
    const entries = Object.fromEntries(Object.entries(screens).map(([name, root]) => [name, { root }]));
    return { app: { component: 'app' }, start: Object.keys(screens)[0] as string, screens: entries } as unknown as JsonObject;
}

describe('screens laid out alike', () => {
    it('should read components and layout types three levels deep, dropping keys and texts', () => {
        // Act
        const { signature, nodes } = screenSignature(screen('grid'), LIBRARY);

        // Assert
        expect(signature).toBe('panel[column](text,panel[grid](banner,banner,banner))');
        expect(nodes).toBe(6);
        expect(screenSignature(screen('grid', 'Returns'), LIBRARY).signature).toBe(signature);
    });

    it('should warn at the second of two screens with one signature, and not at screens laid out differently or too small to tell', () => {
        // Arrange
        const small = { component: 'panel', children: { heading: { component: 'text', _value: 'Soon' } } } as unknown as Node;
        const document = app({ orders: screen('grid'), returns: screen('grid', 'Returns'), stock: screen('column'), later: small, more: small });

        // Act
        const result = validateDocument(document, LIBRARY);
        const alike = result.errors.filter((error) => error.code === 'SUI-LAYOUT-ALIKE');
        expect(result.errors.filter((error) => error.severity !== 'warning')).toEqual([]);

        // Assert
        expect(alike.map((error) => [error.statePath, error.severity])).toEqual([['$.screens.returns', 'warning']]);
        expect(alike[0]?.message).toContain('"orders"');
        expect(alike[0]?.message).toContain('"returns"');
    });

    it('should read a framed screen from its content, so screens in one frame are told apart by what they hold, and pass over placeholders in it', () => {
        // Arrange
        const frame = {
            component: 'panel',
            layout: { type: 'column' },
            children: { header: { component: 'panel', children: { title: { component: 'text', _value: 'Shop' }, more: { component: 'text', _value: 'More' } } }, content: { component: 'panel', children: {} }, footer: { component: 'text', _value: 'Footer' } }
        };
        const framed = (layout: 'grid' | 'column'): Node => ({ component: 'shop-frame', children: { content: { children: { main: screen(layout) } } } }) as unknown as Node;
        const document = { ...app({ orders: framed('grid'), stock: framed('column'), later: { component: 'shop-frame' }, after: { component: 'shop-frame' } }), composed: { 'shop-frame': frame } } as unknown as JsonObject;

        // Act
        const result = validateDocument(document, LIBRARY);

        // Assert
        expect(contentKeys(framed('grid'))).toEqual(['content', 'main']);
        expect(contentKeys(screen('grid'))).toEqual([]);
        expect(result.errors.filter((error) => error.severity !== 'warning')).toEqual([]);
        expect(result.errors.filter((error) => error.code === 'SUI-LAYOUT-ALIKE')).toEqual([]);
    });
});

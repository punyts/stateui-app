import { describe, expect, it } from 'vitest';
import { STORE_LIBRARY } from '../assemble/fixtures/storeApp.js';
import type { JsonObject, Node } from '../types.js';
import { screenSignature, validateDocument } from './index.js';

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
});

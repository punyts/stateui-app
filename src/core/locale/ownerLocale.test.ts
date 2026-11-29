import { describe, expect, it } from 'vitest';
import type { ComponentLibrary } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { AppDocument, Node } from '../types.js';
import { applyOwnerLocale } from './index.js';
import type { OwnerLocale } from './index.js';

function shapeOf(properties: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', properties }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const LIBRARY: ComponentLibrary = {
    panel: { tier: 'root', tag: 'ui-panel', shape: shapeOf({ _title: { type: 'string', kind: 'content', default: '' } }) },
    text: { tier: 'root', tag: 'ui-text', shape: shapeOf({ _text: { type: 'string', kind: 'content', default: '' } }) },
    list: { tier: 'root', tag: 'ui-list', shape: shapeOf({ _empty: { type: 'string', kind: 'content', default: 'Nothing here' } }) }
};

const node = (value: Record<string, unknown>): Node => value as unknown as Node;

const DOCUMENT: AppDocument = {
    app: node({ component: 'panel', _title: 'Orders desk' }),
    screens: {
        home: {
            root: node({
                component: 'panel',
                _title: 'Home',
                children: { save: { component: 'text', _text: 'Save' }, customer: { component: 'text', _text: 'Customer' }, list: { component: 'list' } }
            })
        }
    },
    route: { screen: 'home' },
    locales: { de: { _title: 'Bestellpult' } }
} as unknown as AppDocument;

const OWNER: OwnerLocale = {
    languages: ['de', 'fr'],
    texts: [
        { source: 'Save', values: { de: 'Speichern', fr: 'Enregistrer' } },
        { source: 'Customer', values: { de: 'Kunde' } },
        { source: 'Nothing here', values: { de: 'Hier ist nichts' } },
        { source: 'Orders desk', values: { de: 'Auftragspult' } }
    ]
};

describe('applyOwnerLocale', () => {
    it("should translate the texts whose words are the owner's under the app's own translations", () => {
        // Arrange
        const document = structuredClone(DOCUMENT);

        // Act
        const applied = applyOwnerLocale(document, OWNER);

        // Assert
        expect(applied.locales?.['de']).toEqual({ _title: 'Bestellpult' });
        expect(applied.screens?.['home']?.locales).toEqual({
            de: { children: { save: { _text: 'Speichern' }, customer: { _text: 'Kunde' } } },
            fr: { children: { save: { _text: 'Enregistrer' } } }
        });
        expect(document).toEqual(DOCUMENT);
    });

    it("should give the app each of the owner's languages, never its own", () => {
        // Arrange
        const owner: OwnerLocale = { languages: ['en', 'fr', 'it'], texts: [] };

        // Act
        const applied = applyOwnerLocale(DOCUMENT, owner);

        // Assert
        expect(Object.keys(applied.locales ?? {}).sort()).toEqual(['de', 'fr', 'it']);
        expect(applied.locales?.['it']).toEqual({});
    });

    it("should override a component's own text when the library is given", () => {
        // Act
        const applied = applyOwnerLocale(DOCUMENT, OWNER, { library: LIBRARY });

        // Assert
        expect(applied.screens?.['home']?.locales?.['de']).toEqual({ children: { save: { _text: 'Speichern' }, customer: { _text: 'Kunde' }, list: { _empty: 'Hier ist nichts' } } });
    });

    it('should leave a document alone when the owner names no language and the app has none', () => {
        // Arrange
        const document = { ...DOCUMENT, locales: undefined } as unknown as AppDocument;

        // Act
        const applied = applyOwnerLocale(document, { languages: [], texts: OWNER.texts });

        // Assert
        expect(applied).toBe(document);
    });
});

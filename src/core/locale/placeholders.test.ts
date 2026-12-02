import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../types.js';
import { validateLocaleOverlay } from './index.js';

const APP: JsonObject = {
    component: 'panel',
    children: {
        usage: { component: 'text', _text: '{used} of {limit} parts' },
        labels: { component: 'select', options: { a: { _label: 'Since {when:date}', value: 'a' } } },
        parts: { component: 'text', _text: { one: 'One part of {owner}', other: '{count} parts of {owner}' } }
    }
};

describe('validateLocaleOverlay: placeholders', () => {
    it('should accept a translation that holds the same placeholders in another order', () => {
        // Arrange
        const overlay = { children: { usage: { _text: '{limit} Teile, davon {used}' } } };

        // Act
        const errors = validateLocaleOverlay('de', overlay, APP);

        // Assert
        expect(errors).toEqual([]);
    });

    it('should refuse a translation that drops or renames a placeholder, in a text and in a content map', () => {
        // Arrange
        const overlay = {
            children: {
                usage: { _text: '{used} von {max} Teilen' },
                labels: { options: { a: { _label: 'Seit' } } }
            }
        };

        // Act
        const errors = validateLocaleOverlay('de', overlay, APP);

        // Assert
        expect(errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-LOCALE-FIELDS', '$.app.children.usage._text'],
            ['SUI-LOCALE-FIELDS', '$.app.children.labels.options.a._label']
        ]);
    });

    it('should refuse a placeholder format that is not in the list', () => {
        // Arrange
        const overlay = { children: { usage: { _text: '{used:money} von {limit}' } } };

        // Act
        const errors = validateLocaleOverlay('de', overlay, APP);

        // Assert
        expect(errors[0]?.code).toBe('SUI-LOCALE-FIELDS');
        expect(errors[0]?.message).toContain('"money"');
    });
});

describe('validateLocaleOverlay: plural forms', () => {
    it('should accept a translation that gives the forms of its own language', () => {
        // Arrange
        const polish = { children: { parts: { _text: { one: 'Jedna część {owner}', few: '{count} części {owner}', many: '{count} części {owner}', other: '{count} części {owner}' } } } };
        const german = { children: { parts: { _text: { one: 'Ein Teil von {owner}', other: '{count} Teile von {owner}' } } } };

        // Act
        const errors = [...validateLocaleOverlay('pl', polish, APP, { baseLocale: 'en' }), ...validateLocaleOverlay('de', german, APP, { baseLocale: 'en' })];

        // Assert
        expect(errors).toEqual([]);
    });

    it('should refuse forms the language does not use or lacks, one text for forms, and a dropped placeholder', () => {
        // Arrange
        const overlays: [string, JsonObject][] = [
            ['de', { children: { parts: { _text: { one: 'Ein Teil von {owner}', few: 'x {owner}', other: '{count} Teile von {owner}' } } } }],
            ['pl', { children: { parts: { _text: { one: 'Jedna część {owner}', other: '{count} części {owner}' } } } }],
            ['de', { children: { parts: { _text: '{count} Teile von {owner}' } } }],
            ['de', { children: { parts: { _text: { one: 'Ein Teil', other: '{count} Teile' } } } }]
        ];

        // Act
        const errors = overlays.map(([code, overlay]) => validateLocaleOverlay(code, overlay, APP));

        // Assert
        expect(errors.map((list) => list.map((error) => error.code))).toEqual([['SUI-LOCALE-FIELDS'], ['SUI-LOCALE-FIELDS'], ['SUI-LOCALE-FIELDS'], ['SUI-LOCALE-FIELDS']]);
        expect(errors[0]?.[0]?.message).toContain('[few]');
        expect(errors[1]?.[0]?.message).toContain('[few, many]');
        expect(errors[3]?.[0]?.message).toContain('owner');
    });

    it('should refuse a translated base text that lacks a form of the base language', () => {
        // Arrange
        const app: JsonObject = { component: 'text', _text: { other: '{count} parts' } };
        const overlay = { _text: { one: 'Ein Teil', other: '{count} Teile' } };

        // Act
        const errors = validateLocaleOverlay('de', overlay, app, { baseLocale: 'en' });

        // Assert
        expect(errors.map((error) => error.code)).toEqual(['SUI-LOCALE-FIELDS']);
        expect(errors[0]?.message).toContain('base text that lacks the forms [one]');
    });
});

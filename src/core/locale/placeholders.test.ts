import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../types.js';
import { validateLocaleOverlay } from './index.js';

const APP: JsonObject = {
    component: 'panel',
    children: {
        usage: { component: 'text', _text: '{used} of {limit} parts' },
        labels: { component: 'select', options: { a: { _label: 'Since {when:date}', value: 'a' } } }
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

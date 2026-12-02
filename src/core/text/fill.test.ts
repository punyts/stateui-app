import { describe, expect, it } from 'vitest';
import { MAX_TEXT_PLACEHOLDERS, fillText, formatText, placeholderProblem, textPlaceholders } from './index.js';

describe('fillText', () => {
    it('should fill named placeholders from values in their formats', () => {
        // Arrange
        const text = '{used:integer} of {limit:number} parts, {share:percent}';

        // Act
        const filled = fillText(text, { used: 1234.6, limit: 5000, share: 0.25 }, 'en');

        // Assert
        expect(filled).toBe('1,235 of 5,000 parts, 25%');
    });

    it('should write numbers in the language given', () => {
        // Act
        const filled = fillText('{n}', { n: 1234.5 }, 'de');

        // Assert
        expect(filled).toBe('1.234,5');
    });

    it('should write a plain date as that calendar day in any time zone', () => {
        // Act
        const filled = fillText('Since {when:date}', { when: '2026-12-01' }, 'en');

        // Assert
        expect(filled).toBe('Since Dec 1, 2026');
    });

    it('should write a language code as its name', () => {
        // Act
        const filled = fillText('{lang:language}', { lang: 'de' }, 'en');

        // Assert
        expect(filled).toBe('German');
    });

    it('should leave a missing value empty, keep other braces and never write markup', () => {
        // Act
        const filled = fillText('{a} {{b}} {not a placeholder} {c}', { c: '<b>x</b>' }, 'en');

        // Assert
        expect(filled).toBe(' {{b}} {not a placeholder} <b>x</b>');
    });

    it('should write an object value as nothing and fall back to en for an unknown locale', () => {
        // Act
        const filled = fillText('{a}|{b}', { a: { x: 1 }, b: 2000 }, 'not a locale!');

        // Assert
        expect(filled).toBe('|2,000');
    });
});

describe('textPlaceholders', () => {
    it('should list each placeholder once, in order, with its format', () => {
        // Act
        const found = textPlaceholders('{a} {b:date} {a:number}');

        // Assert
        expect(found).toEqual([
            { name: 'a', format: undefined },
            { name: 'b', format: 'date' }
        ]);
    });
});

describe('placeholderProblem', () => {
    it('should refuse a format that is not in the list and too many placeholders', () => {
        // Arrange
        const many = Array.from({ length: MAX_TEXT_PLACEHOLDERS + 1 }, (_, index) => `{p${index}}`).join(' ');

        // Act
        const badFormat = placeholderProblem('{a:money}');
        const tooMany = placeholderProblem(many);
        const fine = placeholderProblem('{a:date} {b}');

        // Assert
        expect(badFormat).toContain('"money"');
        expect(tooMany).toContain('more than');
        expect(fine).toBeUndefined();
    });
});

describe('formatText', () => {
    it('should write text and booleans as they are and an unformattable value as nothing', () => {
        // Act
        const values = [formatText('x', 'text'), formatText(true, undefined), formatText('soon', 'date'), formatText(null, 'number')];

        // Assert
        expect(values).toEqual(['x', 'true', '', '']);
    });
});

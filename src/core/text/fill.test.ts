import { describe, expect, it } from 'vitest';
import {
    MAX_TEXT_PLACEHOLDERS,
    fillText,
    formatText,
    isPluralForms,
    placeholderProblem,
    pluralCategories,
    pluralFormsProblem,
    pluralLanguageProblem,
    textPlaceholders
} from './index.js';
import { fill } from '../logic/hostFunctions.js';

describe('fillText', () => {
    it('should fill named placeholders from values in their formats', () => {
        // Arrange
        const text = '{used:integer} of {limit:number} parts, {share:percent}';

        // Act
        const filled = fillText(text, { used: 1234.6, limit: 5000, share: 0.25 }, 'en');

        // Assert
        expect(filled).toBe('1,235 of 5,000 parts, 25%');
    });

    it('should write a number as money for a currency code, in the language given', () => {
        // Act
        const english = fillText('{price:USD}', { price: 1234.5 }, 'en');
        const german = fillText('{price:EUR}', { price: 1234.5 }, 'de');
        const notNumber = fillText('{price:USD}', { price: 'soon' }, 'en');

        // Assert
        expect(english).toBe('$1,234.50');
        expect(german).toBe('1.234,50\u00a0€');
        expect(notNumber).toBe('');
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
        const fine = placeholderProblem('{a:date} {b} {c:JPY}');
        const lowerCode = placeholderProblem('{a:usd}');

        // Assert
        expect(badFormat).toContain('"money"');
        expect(tooMany).toContain('more than');
        expect(fine).toBeUndefined();
        expect(lowerCode).toContain('currency code');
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

describe('plural forms', () => {
    const PARTS = { one: '{count} part', other: '{count:integer} parts' };

    it('should choose the form the count names in the language and fill it', () => {
        // Act
        const one = fillText(PARTS, { count: 1 }, 'en');
        const many = fillText(PARTS, { count: 1200 }, 'en');
        const zero = fillText(PARTS, { count: 0 }, 'en');

        // Assert
        expect([one, many, zero]).toEqual(['1 part', '1,200 parts', '0 parts']);
    });

    it('should follow the rules of each language, with other for a form the text lacks', () => {
        // Arrange
        const polish = { one: '{count} plik', few: '{count} pliki', many: '{count} plików', other: '{count} pliku' };
        const french = { one: '{count} partie', other: '{count} parties' };

        // Act
        const forms = [2, 5, 1.5].map((count) => fillText(polish, { count }, 'pl'));
        const zeroInFrench = fillText(french, { count: 0 }, 'fr');
        const millionInFrench = fillText(french, { count: 1000000 }, 'fr');

        // Assert
        expect(forms).toEqual(['2 pliki', '5 plików', '1,5 pliku']);
        expect(zeroInFrench).toBe('0 partie');
        expect(millionInFrench).toMatch(/^1\s000\s000 parties$/u);
    });

    it('should use other when the count is missing or not a number', () => {
        // Act
        const missing = fillText(PARTS, {}, 'en');
        const text = fillText({ one: '{count} part', other: '{count} parts' }, { count: '1' }, 'en');

        // Assert
        expect([missing, text]).toEqual([' parts', '1 parts']);
    });

    it('should fill plural forms through the logic function fill', () => {
        // Act
        const filled = fill(PARTS, { count: 1 }, 'de');
        const refused = fill({ some: 'x' }, { count: 1 }, 'de');

        // Assert
        expect(filled).toBe('1 part');
        expect(refused).toBe('');
    });

    it('should name the placeholders of every form once', () => {
        // Act
        const names = textPlaceholders({ one: 'One file in {folder}', other: '{count} files in {folder}' }).map((placeholder) => placeholder.name);

        // Assert
        expect(names).toEqual(['folder', 'count']);
    });

    it('should refuse a form outside the list, a missing other and a bad placeholder', () => {
        // Act
        const problems = [
            pluralFormsProblem({ one: 'a', several: 'b', other: 'c' }),
            pluralFormsProblem({ one: 'a' }),
            pluralFormsProblem({ one: 'a', other: 3 }),
            pluralFormsProblem({ other: '{count:money}' }),
            pluralFormsProblem(PARTS)
        ];

        // Assert
        expect(problems[0]).toContain('"several"');
        expect(problems[1]).toContain('"other"');
        expect(problems[2]).toContain('"other" form that is not text');
        expect(problems[3]).toContain('"money"');
        expect(problems[4]).toBeUndefined();
        expect(isPluralForms(PARTS)).toBe(true);
        expect(isPluralForms({ one: 'a', label: 'b', other: 'c' })).toBe(false);
    });

    it('should say which forms a language uses and whether forms fit it', () => {
        // Act
        const german = pluralCategories('de');
        const polish = pluralCategories('pl');
        const fits = pluralLanguageProblem({ one: 'a', other: 'b' }, 'de');
        const extra = pluralLanguageProblem({ one: 'a', few: 'b', other: 'c' }, 'de');
        const missing = pluralLanguageProblem({ one: 'a', other: 'b' }, 'pl');

        // Assert
        expect(german).toEqual(['one', 'other']);
        expect(polish).toEqual(['one', 'few', 'many', 'other']);
        expect(fits).toBeUndefined();
        expect(extra).toContain('[few]');
        expect(missing).toContain('[few, many]');
    });
});

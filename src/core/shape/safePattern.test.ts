import { describe, expect, it } from 'vitest';
import { compileSafePattern, isSafePattern } from './safePattern.js';
import { MAX_PATTERN_LENGTH } from './types.js';

describe('isSafePattern', () => {
    it.each([
        '^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$',
        '^$|^[A-Za-z][A-Za-z0-9_+-]*(?:/[A-Za-z0-9_+-]+)*$',
        '^(auto|(0|[1-9][0-9]*)(\\.[0-9]+)?(fr|px|%))$',
        '^(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?)?$',
        '^\\{[a-z][a-z0-9]*(\\.[a-z0-9]+)+\\}$',
        '^(?!data:|https:)',
        '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'
    ])('should accept the pattern %s that the library and its data use', (pattern) => {
        // Act and Assert
        expect(isSafePattern(pattern)).toBe(true);
    });

    it.each([
        ['a repeated group with alternatives', '^(a|b)+$'],
        ['a repeated group holding a quantifier', '^(a+)+$'],
        ['a group repeated a fixed number of times holding a quantifier', '(a+){3}'],
        ['a repeated group holding an optional atom', '(a?)*'],
        ['a separator group whose optional atom takes the separator', '^(\\.\\.?)*$'],
        ['four unbounded quantifiers', '^a+b+c+d+$'],
        ['unbounded atoms side by side over the same characters', '\\d+\\d*'],
        ['a chain of three that each take the text between them', '.*-.*-.*x'],
        ['a wide bounded quantifier counted as unbounded', 'a{0,100}a{0,100}'],
        ['more than eight branch points', '(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)'],
        ['a pattern that does not compile', '(']
    ])('should refuse %s', (_, pattern) => {
        // Act and Assert
        expect(isSafePattern(pattern)).toBe(false);
    });

    it('should hold a pattern to its maximum length, and cache what it compiles', () => {
        // Act
        const first = compileSafePattern('^a$');
        const again = compileSafePattern('^a$');

        // Assert
        expect(isSafePattern('a'.repeat(MAX_PATTERN_LENGTH))).toBe(true);
        expect(isSafePattern('a'.repeat(MAX_PATTERN_LENGTH + 1))).toBe(false);
        expect(isSafePattern('a'.repeat(20), 10)).toBe(false);
        expect(first).toBe(again);
    });
});

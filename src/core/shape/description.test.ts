import { describe, expect, it } from 'vitest';
import { parseShape } from './index.js';
import { MAX_DESCRIPTION_LENGTH } from './table.js';

const parse = (description: string): string[] =>
    parseShape({ summary: 'Test', properties: { label: { type: 'string', description } } }, 'f.state.json').errors.map((error) => error.code);

describe('a property description', () => {
    it('should take up to 400 characters and refuse a longer one', () => {
        // Arrange
        const longest = 'a'.repeat(MAX_DESCRIPTION_LENGTH);

        // Act
        const taken = parse(longest);
        const refused = parse(`${longest}a`);

        // Assert
        expect(MAX_DESCRIPTION_LENGTH).toBe(400);
        expect(taken).toEqual([]);
        expect(refused).toEqual(['SUI-BUILD-SHAPE']);
    });
});

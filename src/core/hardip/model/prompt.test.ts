import { describe, expect, it } from 'vitest';
import type { ModelPart, ReferencePart } from '../../blueprint/types.js';
import type { JsonValue } from '../../types.js';
import { answerSchema, MAX_PROMPT_INSTRUCTIONS, readPrompt } from './prompt.js';

const SIZES: ReferencePart = { values: { small: { label: 'Small' }, large: { label: 'Large' } } };
const WEIGHT: ReferencePart = { dimension: 'mass', values: { kg: { label: 'kilogram', factor: 1 }, g: { label: 'gram', factor: 0.001 } } };

describe('readPrompt', () => {
    it('should read a prompt with instructions, an answer model and a model tier', () => {
        // Arrange
        const json = { summary: 'Sorts a parcel', instructions: 'Read the parcel and give its size.', answer: 'parcel', model: 'balanced' };

        // Act
        const result = readPrompt(json);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.prompt).toEqual(json);
    });

    it('should refuse unknown keys, empty or too long instructions, a bad answer and an unknown model tier', () => {
        // Arrange
        const prompts = [
            { instructions: '  ', extra: true },
            { instructions: 'x'.repeat(MAX_PROMPT_INSTRUCTIONS + 1), answer: '', model: 'claude-opus-5-5' }
        ];

        // Act
        const results = prompts.map((json) => readPrompt(json as unknown as JsonValue));

        // Assert
        expect(results.map((result) => result.prompt)).toEqual([undefined, undefined]);
        expect(results[0]?.errors.map((error) => error.code)).toEqual(['SUI-PROMPT-SHAPE', 'SUI-PROMPT-SHAPE']);
        expect(results[1]?.errors.map((error) => error.message).join(' ')).toMatch(/at most 20000 characters.*name of a model.*fast, balanced, strong/s);
    });
});

describe('answerSchema', () => {
    it('should give an object of the fields with codes, units and dates, requiring the required fields without a default', () => {
        // Arrange
        const model: ModelPart = {
            fields: {
                title: { type: 'string', required: true, description: 'A short title' },
                size: { type: 'code', reference: 'sizes', required: true },
                weight: { type: 'quantity', units: 'weight' },
                due: { type: 'date', required: true, default: '2026-01-01' },
                tags: { type: 'array' }
            }
        } as never;

        // Act
        const result = answerSchema(model, { sizes: SIZES, weight: WEIGHT });

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.schema).toEqual({
            type: 'object',
            properties: {
                title: { type: 'string', description: 'A short title' },
                size: { type: 'string', enum: ['small', 'large'] },
                weight: { type: 'object', properties: { value: { type: 'number' }, unit: { type: 'string', enum: ['kg', 'g'] } }, required: ['value', 'unit'], additionalProperties: false },
                due: { type: 'string', format: 'date' },
                tags: { type: 'array', items: { type: 'string' } }
            },
            required: ['title', 'size'],
            additionalProperties: false
        });
    });

    it('should refuse object, any and sensitive fields with their paths', () => {
        // Arrange
        const model: ModelPart = { fields: { address: { type: 'object' }, note: { type: 'any' }, secret: { type: 'string', sensitive: true }, name: { type: 'string' } } } as never;

        // Act
        const result = answerSchema(model);

        // Assert
        expect(result.schema).toBeUndefined();
        expect(result.errors.map((error) => error.message)).toEqual([
            expect.stringContaining('$.answer.address'),
            expect.stringContaining('$.answer.note'),
            expect.stringContaining('$.answer.secret')
        ]);
    });
});

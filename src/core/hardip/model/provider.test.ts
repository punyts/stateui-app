import { describe, expect, it } from 'vitest';
import type { ModelPart } from '../../blueprint/types.js';
import { MockModelProvider, readAnswer } from './provider.js';

const TICKET: ModelPart = { fields: { title: { type: 'string', required: true }, count: { type: 'integer' } } } as ModelPart;

describe('readAnswer', () => {
    it('should read an answer that fits its model', () => {
        // Arrange
        const text = '{"title":"Broken","count":2}';

        // Act
        const read = readAnswer(text, TICKET);

        // Assert
        expect(read).toEqual({ value: { title: 'Broken', count: 2 } });
    });

    it('should tell an answer that is not JSON from one that does not fit', () => {
        // Arrange
        const texts = ['not json', '{"count":"two"}'];

        // Act
        const outcomes = texts.map((text) => readAnswer(text, TICKET));

        // Assert
        expect(outcomes.map((outcome) => ('outcome' in outcome ? outcome.outcome : 'value'))).toEqual(['not-json', 'not-fitting']);
    });
});

describe('MockModelProvider', () => {
    it('should answer with the value as JSON and count one token each way', async () => {
        // Arrange
        const provider = new MockModelProvider(() => ({ title: 'Hi' }));

        // Act
        const answer = await provider.ask({ instructions: 'Say hi', input: null, schema: {}, model: 'fast' }, new AbortController().signal);

        // Assert
        expect(answer).toEqual({ text: '{"title":"Hi"}', model: 'claude-haiku-5-5', usage: { input_tokens: 1, output_tokens: 1 } });
        expect(provider.prompts).toHaveLength(1);
    });
});

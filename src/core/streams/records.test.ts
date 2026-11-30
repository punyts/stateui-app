import { isImportedTextRecord, isStreamRecord, STREAM_SOURCE_PATTERN } from './records.js';

const SOURCE = `sha256:${'0123456789abcdef'.repeat(4)}`;

describe('isStreamRecord', () => {
    it('should accept a record with its optional keys', () => {
        // Act and Assert
        expect(isStreamRecord({ type: 'image/png', size: 10, source: SOURCE })).toBe(true);
        expect(isStreamRecord({ type: 'video/mp4', size: 10, source: SOURCE, name: 'a.mp4', duration: 1.5, width: 640, height: 480 })).toBe(true);
        expect(STREAM_SOURCE_PATTERN.test(SOURCE)).toBe(true);
    });

    it.each([
        ['a list', [SOURCE]],
        ['an old file reference', { id: '00000000-0000-0000-0000-000000000000', name: 'a', size: 1, type: 'image/png' }],
        ['a missing source', { type: 'image/png', size: 1 }],
        ['upper-case hex', { type: 'image/png', size: 1, source: `sha256:${'A'.repeat(64)}` }],
        ['a type that is not a media type', { type: 'png', size: 1, source: SOURCE }],
        ['a fractional size', { type: 'image/png', size: 1.5, source: SOURCE }],
        ['a negative width', { type: 'image/png', size: 1, source: SOURCE, width: -1 }],
        ['an extra key', { type: 'image/png', size: 1, source: SOURCE, content: 'x' }]
    ])('should refuse %s', (_, value) => {
        // Act and Assert
        expect(isStreamRecord(value)).toBe(false);
    });
});

describe('isImportedTextRecord', () => {
    it('should accept a text record with content and no source', () => {
        // Act and Assert
        expect(isImportedTextRecord({ type: 'text/markdown', size: 3, name: 'a.md', content: { p1: { _text: 'Hi' } } })).toBe(true);
        expect(isImportedTextRecord({ type: 'text/csv', size: 3, content: 'a,b' })).toBe(true);
    });

    it('should refuse a binary type, a source or a missing content', () => {
        // Act and Assert
        expect(isImportedTextRecord({ type: 'image/png', size: 3, content: 'x' })).toBe(false);
        expect(isImportedTextRecord({ type: 'text/plain', size: 3, content: 'x', source: SOURCE })).toBe(false);
        expect(isImportedTextRecord({ type: 'text/plain', size: 3 })).toBe(false);
    });
});

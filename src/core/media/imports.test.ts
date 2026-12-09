import { isImportedTextRecord, isMediaType } from './imports.js';

describe('isMediaType', () => {
    it('should accept a lower-case type and refuse others', () => {
        // Act and Assert
        expect(isMediaType('application/vnd.ms-excel')).toBe(true);
        expect(isMediaType('png')).toBe(false);
        expect(isMediaType('Image/PNG')).toBe(false);
    });
});

describe('isImportedTextRecord', () => {
    it('should accept a text record with content', () => {
        // Act and Assert
        expect(isImportedTextRecord({ type: 'text/markdown', size: 3, name: 'a.md', content: { p1: { _text: 'Hi' } } })).toBe(true);
        expect(isImportedTextRecord({ type: 'text/csv', size: 3, content: 'a,b' })).toBe(true);
    });

    it('should refuse a binary type, segments or a missing content', () => {
        // Act and Assert
        expect(isImportedTextRecord({ type: 'image/png', size: 3, content: 'x' })).toBe(false);
        expect(isImportedTextRecord({ type: 'text/plain', size: 3, content: 'x', segments: {} })).toBe(false);
        expect(isImportedTextRecord({ type: 'text/plain', size: 3 })).toBe(false);
    });
});

import { describe, expect, it } from 'vitest';
import { linkClaims, linkMinutes, mediaBodyFits, readLinkClaims, servedMediaType } from './links.js';

const PLACE = { dataset: 'sounds', key: 'greeting', field: 'audio' };

describe('media links', () => {
    it('should read back claims while they work and not after', () => {
        // Arrange
        const now = new Date('2026-12-30T10:00:00Z');
        const claims = linkClaims('w1', PLACE, 10, now);

        // Act
        const open = readLinkClaims(claims, new Date('2026-12-30T10:09:00Z'));
        const expired = readLinkClaims(claims, new Date('2026-12-30T10:11:00Z'));

        // Assert
        expect(open).toEqual({ workspaceId: 'w1', place: PLACE, expiresAt: new Date('2026-12-30T10:10:00Z') });
        expect(expired).toBeUndefined();
    });

    it('should refuse minutes past a week and a place with a bad key', () => {
        // Arrange
        const now = new Date();

        // Act
        const span = linkMinutes(8 * 24 * 60);
        const make = (): string => linkClaims('w1', { ...PLACE, key: '../x' }, 10, now);

        // Assert
        expect(span).toEqual({ reason: expect.stringContaining('minutes') });
        expect(make).toThrow('{ dataset, key, field }');
    });

    it('should serve a type that can run in a page as bytes', () => {
        // Arrange
        const types = ['audio/mpeg', 'image/svg+xml', 'text/html', 'nonsense'];

        // Act
        const served = types.map(servedMediaType);

        // Assert
        expect(served).toEqual(['audio/mpeg', 'application/octet-stream', 'application/octet-stream', 'application/octet-stream']);
    });

    it('should fit a body under the record limit only', () => {
        // Arrange
        const sizes = [0, 1024, 200 * 1024 * 1024, -1];

        // Act
        const fits = sizes.map((size) => mediaBodyFits(size));

        // Assert
        expect(fits).toEqual([true, true, false, false]);
    });
});

import { mediaErrorCode, mediaIdentity } from './stored.js';
import type { MediaRecord } from './types.js';

const HASH = 'a'.repeat(64);
const reference = (size: number) => ({ '@bytes': HASH, size });
const inline: MediaRecord = { type: 'image/png', codec: '', size: 2, segments: { s0: { at: 0, bytes: 'AQ' }, s1: { at: 1, bytes: 'Ag' } } };

describe('stored media', () => {
    it('should give a record an identity that changes with its bytes and holds no #', () => {
        // Act
        const first = mediaIdentity(inline);
        const other = mediaIdentity({ ...inline, segments: { s0: { at: 0, bytes: reference(1) } } });

        // Assert
        expect(first).toBe('2.2.AQ');
        expect(other).toBe(`2.1.${HASH}`);
        expect(first.includes('#')).toBe(false);
    });

    it('should read the code of a rejected upload or read and use internal for anything else', () => {
        // Assert
        expect(mediaErrorCode({ code: 'quota' })).toBe('quota');
        expect(mediaErrorCode({ code: 'refused' })).toBe('refused');
        expect(mediaErrorCode({ code: 'weird' })).toBe('internal');
        expect(mediaErrorCode(new Error('x'))).toBe('internal');
        expect(mediaErrorCode(undefined)).toBe('internal');
    });
});

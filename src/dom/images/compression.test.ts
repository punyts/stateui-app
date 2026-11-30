import { describe, expect, it } from 'vitest';
import { blockAt, decodeBlock, encodeBlock } from '../../core/images/index.js';
import { streamCompressor } from './compression.js';

describe('streamCompressor', () => {
    it('should inflate what it deflated', async () => {
        // Arrange
        const bytes = Uint8Array.from({ length: 4096 }, (_, index) => (index * 31) % 251);

        // Act
        const packed = await streamCompressor.deflate(bytes);
        const unpacked = await streamCompressor.inflate(packed, bytes.length);

        // Assert
        expect(packed.length).toBeLessThan(bytes.length);
        expect(unpacked).toEqual(bytes);
    });

    it('should refuse to inflate past the byte cap', async () => {
        // Arrange
        const packed = await streamCompressor.deflate(new Uint8Array(1000));

        // Act
        const failure = await streamCompressor.inflate(packed, 999).catch((error: unknown) => error);

        // Assert
        expect(failure).toBeInstanceOf(Error);
    });

    it('should inflate compressed bytes fed in many slices', async () => {
        // Arrange
        let seed = 7;
        const bytes = Uint8Array.from({ length: 20000 }, () => ((seed = (seed * 1103515245 + 12345) % 2147483648) >> 16) % 256);
        const packed = await streamCompressor.deflate(bytes);

        // Act
        const unpacked = await streamCompressor.inflate(packed, bytes.length);

        // Assert
        expect(packed.length).toBeGreaterThan(10000);
        expect(unpacked).toEqual(bytes);
    });

    it('should carry a block through the codec', async () => {
        // Arrange
        const ref = blockAt({ width: 16, height: 16, block: 16 }, 0, 0);
        const pixels = Uint8ClampedArray.from({ length: 16 * 16 * 4 }, (_, index) => (index * 7) % 256);

        // Act
        const value = await encodeBlock(pixels, 16, ref, 'rgba8', streamCompressor);
        const decoded = await decodeBlock(value, ref, 'rgba8', streamCompressor);

        // Assert
        expect(value.startsWith('deflate:')).toBe(true);
        expect(decoded).toEqual(pixels);
    });
});

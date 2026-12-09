import { describe, expect, it } from 'vitest';
import { LOSSY_BLOCK_SIZE, MAX_LOSSY_RASTER_SIDE, MAX_RASTER_SIDE, decodeImage, encodeBlocks, diffPixels, isLossyImage, readRasterImage } from '../../core/index.js';
import { streamCompressor } from './compression.js';
import { decodePicture, pictureToImage } from './decode.js';

/** A photo-like picture of the size as a JPEG: smooth colour gradients with a little grain */
async function photo(width: number, height: number, type = 'image/jpeg'): Promise<Blob> {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#2a6f97');
    gradient.addColorStop(0.5, '#f4d35e');
    gradient.addColorStop(1, '#8c2f39');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.fillStyle = 'rgba(255, 255, 255, 0.3)';
    for (let at = 0; at < 40; at += 1) context.fillRect((at * 97) % width, (at * 61) % height, 30, 30);
    return canvas.convertToBlob({ type, quality: 0.9 });
}

/** The mean difference per channel between two RGBA buffers of one size */
function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
    let total = 0;
    for (let at = 0; at < a.length; at += 1) total += Math.abs((a[at] as number) - (b[at] as number));
    return total / a.length;
}

describe('lossy webp blocks in Chromium', () => {
    it('should take a JPEG as webp blocks of 256 pixels that decode close to its pixels', async () => {
        // Arrange
        const blob = await photo(600, 400);
        const decoded = await decodePicture(blob);

        // Act
        const image = await pictureToImage(blob, { path: '$.data.photo' });
        const back = await decodeImage(image, streamCompressor);

        // Assert
        expect(readRasterImage(image, '$.data.photo').errors).toEqual([]);
        expect([image.block, image.pixel, isLossyImage(image)]).toEqual([LOSSY_BLOCK_SIZE, 'rgb8', true]);
        expect(image.pixels.r0?.c0?.startsWith('webp:')).toBe(true);
        expect(meanDifference(back, decoded.pixels)).toBeLessThan(6);
    });

    it('should keep a PNG lossless', async () => {
        // Arrange
        const blob = await photo(300, 200, 'image/png');

        // Act
        const image = await pictureToImage(blob);

        // Assert
        expect(isLossyImage(image)).toBe(false);
        expect(await decodeImage(image, streamCompressor)).toEqual((await decodePicture(blob)).pixels);
    });

    it('should write an edited block of a lossy image back as webp', async () => {
        // Arrange
        const image = await pictureToImage(await photo(512, 256));
        const before = await decodeImage(image, streamCompressor);
        const after = before.slice();
        for (let at = 0; at < 40 * 4; at += 4) after[at] = 0;

        // Act
        const changes = await encodeBlocks(after, image, diffPixels(before, after, image), streamCompressor, '$', isLossyImage(image));

        // Assert
        expect(changes.map((change) => change.path)).toEqual(['pixels.r0.c0']);
        expect(changes[0]?.value.startsWith('webp:')).toBe(true);
    });

    it('should take a photo of the lossy limit on its longer side and decode it', { timeout: 120_000 }, async () => {
        // Arrange
        const blob = await photo(MAX_LOSSY_RASTER_SIDE, 2304);

        // Act
        const image = await pictureToImage(blob);
        const back = await decodeImage(image, streamCompressor);

        // Assert
        expect(MAX_LOSSY_RASTER_SIDE).toBeGreaterThan(MAX_RASTER_SIDE);
        expect(readRasterImage(image, '$').errors).toEqual([]);
        expect(Object.keys(image.pixels)).toHaveLength(9);
        expect(back.length).toBe(MAX_LOSSY_RASTER_SIDE * 2304 * 4);
    });
});

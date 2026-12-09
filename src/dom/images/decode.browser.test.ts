import { describe, expect, it } from 'vitest';
import { MAX_LOSSY_RASTER_SIDE, RasterError, decodeImage, readRasterImage } from '../../core/index.js';
import { streamCompressor } from './compression.js';
import { decodePicture, pictureToImage } from './decode.js';

/** A PNG of the size: red on the left half, transparent on the right */
async function png(width: number, height: number): Promise<Blob> {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, Math.floor(width / 2), height);
    return canvas.convertToBlob({ type: 'image/png' });
}

describe('decoding a picture in Chromium', () => {
    it('should decode a PNG into its pixels', async () => {
        // Arrange
        const blob = await png(10, 4);

        // Act
        const decoded = await decodePicture(blob);

        // Assert
        expect([decoded.width, decoded.height]).toEqual([10, 4]);
        expect([...decoded.pixels.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
        expect([...decoded.pixels.subarray(9 * 4, 10 * 4)]).toEqual([0, 0, 0, 0]);
    });

    it('should encode a picture as blocks that decode to the same pixels', async () => {
        // Arrange
        const blob = await png(130, 70);
        const decoded = await decodePicture(blob);

        // Act
        const image = await pictureToImage(blob, { path: '$.data.photo' });

        // Assert
        expect(readRasterImage(image, '$.data.photo').errors).toEqual([]);
        expect(image.pixels.r0?.c0).toBe('#ff0000ff');
        expect(image.pixels.r0?.c2).toBe('#00000000');
        expect(await decodeImage(image, streamCompressor)).toEqual(decoded.pixels);
    });

    it('should refuse a picture over the lossy raster limit as SUI-IMAGE-SIZE', async () => {
        // Arrange
        const blob = await png(MAX_LOSSY_RASTER_SIDE + 1, 1);

        // Act
        const failure = await decodePicture(blob, '$.data.photo').catch((error: unknown) => error);

        // Assert
        expect(failure).toBeInstanceOf(RasterError);
        expect((failure as RasterError).error.code).toBe('SUI-IMAGE-SIZE');
    });

    it('should refuse bytes that are not a picture as SUI-IMAGE-DECODE', async () => {
        // Act
        const failure = await decodePicture(new Blob(['not a picture'], { type: 'image/png' })).catch((error: unknown) => error);

        // Assert
        expect((failure as RasterError).error.code).toBe('SUI-IMAGE-DECODE');
    });
});

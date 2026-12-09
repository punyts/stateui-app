import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LOSSY_BLOCK_SIZE, MAX_RASTER_SIDE, RasterError, blockAt, decodeBlock, decodeImage, diffPixels, encodeBlocks, encodeImage, isLossyImage, readRasterImage } from './index.js';
import type { BlockCompressor } from './index.js';

/** A compressor over node:zlib, with no lossy codec */
const zlib: BlockCompressor = {
    deflate: async (bytes) => new Uint8Array(deflateSync(bytes)),
    inflate: async (bytes, maxBytes) => new Uint8Array(inflateSync(bytes, { maxOutputLength: Math.max(maxBytes, 1) }))
};

/**
 * A stand-in lossy codec: it keeps each block's pixels with the low two bits of every channel dropped, as a lossy
 * codec changes them a little, and counts its calls
 */
function lossyStandIn(): BlockCompressor & { encoded: number } {
    const codec = {
        ...zlib,
        encoded: 0,
        lossy: {
            encode: async (pixels: Uint8ClampedArray, width: number, height: number) => {
                codec.encoded += 1;
                const out = new Uint8Array(4 + pixels.length);
                out.set([width >> 8, width & 255, height >> 8, height & 255]);
                for (let at = 0; at < pixels.length; at += 1) out[4 + at] = (pixels[at] as number) & 0xfc;
                return new Uint8Array(deflateSync(out));
            },
            decode: async (bytes: Uint8Array, width: number, height: number) => {
                const raw = new Uint8Array(inflateSync(bytes));
                if (((raw[0] as number) << 8) + (raw[1] as number) !== width || ((raw[2] as number) << 8) + (raw[3] as number) !== height) throw new Error('not the size');
                return new Uint8ClampedArray(raw.subarray(4));
            }
        }
    };
    return codec;
}

/** An RGBA buffer of the size, every pixel from `colour(x, y)` */
function picture(width: number, height: number, colour: (x: number, y: number) => [number, number, number, number]): Uint8ClampedArray {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) pixels.set(colour(x, y), (y * width + x) * 4);
    return pixels;
}

const opaqueNoise = (x: number, y: number): [number, number, number, number] => [(x * 7 + y) % 256, (x * y) % 256, (y * 13) % 256, 255];

describe('lossy blocks', () => {
    it('should encode a lossy image as webp blocks of 256 pixels that decode through the lossy codec', async () => {
        // Arrange
        const codec = lossyStandIn();
        const pixels = picture(300, 260, opaqueNoise);

        // Act
        const image = await encodeImage(pixels, 300, 260, codec, { lossy: true });
        const decoded = await decodeImage(image, codec);

        // Assert
        expect([image.block, image.pixel]).toEqual([LOSSY_BLOCK_SIZE, 'rgb8']);
        expect(Object.values(image.pixels).flatMap((cells) => Object.values(cells)).every((value) => value.startsWith('webp:'))).toBe(true);
        expect(readRasterImage(image, '$').errors).toEqual([]);
        expect(isLossyImage(image)).toBe(true);
        expect(codec.encoded).toBe(4);
        expect(decoded[4]).toBe((pixels[4] as number) & 0xfc);
        expect(decoded[3]).toBe(255);
    });

    it('should keep a block of one colour as #rrggbbaa in a lossy image', async () => {
        // Arrange
        const codec = lossyStandIn();

        // Act
        const image = await encodeImage(picture(256, 256, () => [10, 20, 30, 255]), 256, 256, codec, { lossy: true });

        // Assert
        expect(image.pixels.r0?.c0).toBe('#0a141eff');
        expect(codec.encoded).toBe(0);
    });

    it('should take a lossy image past the lossless limit, and refuse it there when a block falls back to deflate', async () => {
        // Arrange
        const width = MAX_RASTER_SIDE + 256;
        const pixels = picture(width, 16, opaqueNoise);

        // Act
        const lossy = await encodeImage(pixels, width, 16, lossyStandIn(), { lossy: true });
        const fallback = await encodeImage(pixels, width, 16, zlib, { lossy: true }).catch((error: unknown) => error);
        const lossless = await encodeImage(pixels, width, 16, zlib).catch((error: unknown) => error);

        // Assert
        expect(readRasterImage(lossy, '$').errors).toEqual([]);
        expect((fallback as RasterError).error.code).toBe('SUI-IMAGE-SIZE');
        expect((lossless as RasterError).error.code).toBe('SUI-IMAGE-SIZE');
    });

    it('should refuse a webp block with no lossy codec, or one that decodes to another size, as SUI-IMAGE-BLOCK', async () => {
        // Arrange
        const codec = lossyStandIn();
        const image = await encodeImage(picture(64, 32, opaqueNoise), 64, 32, codec, { lossy: true, block: 32 });
        const value = image.pixels.r0?.c0 as string;

        // Act
        const missing = await decodeBlock(value, blockAt(image, 0, 0), image.pixel, zlib, '$.data.photo').catch((error: unknown) => error);
        const wrong = await decodeBlock(value, { ...blockAt(image, 0, 0), width: 16 }, image.pixel, codec, '$.data.photo').catch((error: unknown) => error);

        // Assert
        expect((missing as RasterError).error.code).toBe('SUI-IMAGE-BLOCK');
        expect((wrong as RasterError).error.code).toBe('SUI-IMAGE-BLOCK');
        expect((missing as RasterError).message).not.toContain(value);
    });

    it('should encode the changed blocks of a lossy image as webp, its own codec', async () => {
        // Arrange
        const codec = lossyStandIn();
        const before = picture(64, 32, opaqueNoise);
        const image = await encodeImage(before, 64, 32, codec, { lossy: true, block: 32 });
        const after = before.slice();
        after[0] = (after[0] as number) ^ 0xff;

        // Act
        const changes = await encodeBlocks(after, image, diffPixels(before, after, image), codec, '$', isLossyImage(image));

        // Assert
        expect(changes.map((change) => change.path)).toEqual(['pixels.r0.c0']);
        expect(changes[0]?.value.startsWith('webp:')).toBe(true);
    });
});

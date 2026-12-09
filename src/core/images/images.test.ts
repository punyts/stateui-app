import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
    CLEAR_BLOCK,
    MAX_LOSSY_RASTER_SIDE,
    MAX_RASTER_SIDE,
    RasterError,
    blockAt,
    blocksOf,
    clearImage,
    decodeBlock,
    decodeImage,
    diffPixels,
    encodeBlocks,
    encodeImage,
    encodingCovers,
    fromBase64Url,
    isClearImage,
    isLossyImage,
    isRasterImage,
    maxBlockText,
    pickPixelEncoding,
    readPictureSize,
    readRasterImage,
    toBase64Url
} from './index.js';
import type { BlockCompressor, RasterImage } from './index.js';

/** A compressor over node:zlib, as a Node edge would pass one */
const zlib: BlockCompressor = {
    deflate: async (bytes) => new Uint8Array(deflateSync(bytes)),
    inflate: async (bytes, maxBytes) => new Uint8Array(inflateSync(bytes, { maxOutputLength: Math.max(maxBytes, 1) }))
};

/** An RGBA buffer of the size, every pixel from `colour(x, y)` */
function picture(width: number, height: number, colour: (x: number, y: number) => [number, number, number, number]): Uint8ClampedArray {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) pixels.set(colour(x, y), (y * width + x) * 4);
    return pixels;
}

const noise = (x: number, y: number): [number, number, number, number] => [(x * 7 + y) % 256, (x * y) % 256, (y * 13) % 256, (x + y * 3) % 256];

describe('base64url', () => {
    it('should give back the bytes it encoded, for every remainder of three', () => {
        // Arrange
        const lengths = [0, 1, 2, 3, 4, 5, 64];

        for (const length of lengths) {
            const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) % 256);

            // Act
            const text = toBase64Url(bytes);

            // Assert
            expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
            expect(text).toBe(Buffer.from(bytes).toString('base64url'));
            expect(fromBase64Url(text)).toEqual(bytes);
        }
    });

    it('should refuse text with another character or an impossible length', () => {
        // Act and Assert
        expect(fromBase64Url('ab+c')).toBeUndefined();
        expect(fromBase64Url('abcde')).toBeUndefined();
    });

    it('should refuse text whose trailing bits are not zero, so each byte string has one text', () => {
        // Act and Assert
        expect(fromBase64Url('AA')).toEqual(new Uint8Array([0]));
        expect(fromBase64Url('AB')).toBeUndefined();
        expect(fromBase64Url('AAB')).toBeUndefined();
    });
});

describe('the block grid', () => {
    it('should cut edge blocks to the image and key them r<row>.c<col>', () => {
        // Act
        const refs = blocksOf({ width: 100, height: 70, block: 64 });

        // Assert
        expect(refs.map((ref) => `${ref.rowKey}.${ref.colKey}`)).toEqual(['r0.c0', 'r0.c1', 'r1.c0', 'r1.c1']);
        expect(blockAt({ width: 100, height: 70, block: 64 }, 1, 1)).toMatchObject({ x: 64, y: 64, width: 36, height: 6 });
    });
});

describe('readRasterImage', () => {
    it('should accept a clear image of every size the grid gives', () => {
        // Arrange
        const image = clearImage(130, 64);

        // Act
        const result = readRasterImage(image, '$.data.sketch');

        // Assert
        expect(result.errors).toEqual([]);
        expect(Object.keys(image.pixels)).toEqual(['r0']);
        expect(Object.keys(image.pixels.r0 ?? {})).toEqual(['c0', 'c1', 'c2']);
        expect(isClearImage(image)).toBe(true);
    });

    it('should report SUI-IMAGE-SHAPE for a value that is not an image, with the path', () => {
        // Act
        const results = [readRasterImage('x', '$.data.a'), readRasterImage({ ...clearImage(8, 8), pixel: 'cmyk' }, '$.data.a')];

        // Assert
        expect(results.map((result) => result.errors.map((error) => error.code))).toEqual([['SUI-IMAGE-SHAPE'], ['SUI-IMAGE-SHAPE']]);
        expect(results[1]?.errors[0]?.message).toContain('$.data.a');
    });

    it('should read an image with its metadata beside its blocks', () => {
        // Act
        const result = readRasterImage({ title: 'Oak wood', alt: 'Light oak grain', licence: 'CC0-1.0', ...clearImage(8, 8) }, '$.data.images.oak');

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.image).toMatchObject({ width: 8, height: 8 });
    });

    it('should report SUI-IMAGE-SIZE for an image over the lossy raster limit', () => {
        // Arrange
        const image = { width: MAX_LOSSY_RASTER_SIDE + 1, height: 10, block: 64, pixel: 'rgba8', pixels: {} };

        // Act
        const result = readRasterImage(image, '$.data.photo');

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SIZE']);
        expect(result.errors[0]?.message).toContain(String(MAX_LOSSY_RASTER_SIDE));
    });

    it('should report SUI-IMAGE-SIZE for an image over the lossless limit with a deflate block, and accept it lossy', () => {
        // Arrange
        const width = MAX_RASTER_SIDE + 1;
        const row = (value: string): Record<string, string> => Object.fromEntries(Array.from({ length: 9 }, (_, col) => [`c${col}`, col === 0 ? value : CLEAR_BLOCK]));
        const lossless = { width, height: 10, block: 256, pixel: 'rgba8', pixels: { r0: row('deflate:AAAA') } };
        const lossy = { width, height: 10, block: 256, pixel: 'rgba8', pixels: { r0: row('webp:AAAA') } };

        // Act
        const results = [readRasterImage(lossless, '$.data.photo'), readRasterImage(lossy, '$.data.photo')];

        // Assert
        expect(results[0]?.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SIZE']);
        expect(results[0]?.errors[0]?.message).toContain(String(MAX_RASTER_SIDE));
        expect(results[1]?.errors).toEqual([]);
        expect(isLossyImage(lossy as unknown as RasterImage)).toBe(true);
        expect(isLossyImage(lossless as unknown as RasterImage)).toBe(false);
    });

    it('should report SUI-IMAGE-BLOCK for a missing block, an extra row and a value of another form, never quoting the value', () => {
        // Arrange
        const image = clearImage(128, 64) as RasterImage & { pixels: Record<string, Record<string, string>> };
        delete image.pixels.r0?.c1;
        image.pixels.r1 = { c0: CLEAR_BLOCK };
        (image.pixels.r0 as Record<string, string>).c0 = 'data:image/png;base64,secret';

        // Act
        const result = readRasterImage(image, '$.data.sketch');

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-IMAGE-BLOCK', '$.data.sketch.pixels.r1'],
            ['SUI-IMAGE-BLOCK', '$.data.sketch.pixels.r0.c0'],
            ['SUI-IMAGE-BLOCK', '$.data.sketch.pixels.r0.c1']
        ]);
        expect(result.errors.map((error) => error.message).join(' ')).not.toContain('secret');
        expect(isRasterImage(image)).toBe(false);
    });

    it('should report SUI-IMAGE-BLOCK for a compressed block longer than its pixels can deflate to', () => {
        // Arrange
        const image = clearImage(16, 16, 16);
        (image.pixels.r0 as Record<string, string>).c0 = `deflate:${'A'.repeat(maxBlockText(16, 'rgba8'))}`;

        // Act
        const result = readRasterImage(image, '$.data.sketch');

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-IMAGE-BLOCK', '$.data.sketch.pixels.r0.c0']]);
    });

    it('should refuse a block side under 16', () => {
        // Act
        const result = readRasterImage({ ...clearImage(16, 16), block: 8 }, '$.data.a');

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SHAPE']);
    });
});

describe('the block codec', () => {
    it('should give back every pixel of an image it encoded, in rgba8', async () => {
        // Arrange
        const pixels = picture(130, 70, noise);

        // Act
        const image = await encodeImage(pixels, 130, 70, zlib);
        const decoded = await decodeImage(image, zlib);

        // Assert
        expect(image.pixel).toBe('rgba8');
        expect(readRasterImage(image, '$').errors).toEqual([]);
        expect(image.pixels.r0?.c0).toMatch(/^deflate:[A-Za-z0-9_-]+$/);
        expect(decoded).toEqual(pixels);
    });

    it('should keep a block of one colour as #rrggbbaa', async () => {
        // Arrange
        const pixels = picture(100, 64, (x) => (x < 64 ? [255, 0, 16, 128] : [1, 2, 3, 4]));

        // Act
        const image = await encodeImage(pixels, 100, 64, zlib, { pixel: 'rgba8' });

        // Assert
        expect(image.pixels.r0).toEqual({ c0: '#ff001080', c1: '#01020304' });
        expect(await decodeImage(image, zlib)).toEqual(pixels);
    });

    it('should pick gray8 for opaque grey pixels and rgb8 for opaque colour, and decode both as opaque RGBA', async () => {
        // Arrange
        const gray = picture(20, 20, (x, y) => [(x * y) % 256, (x * y) % 256, (x * y) % 256, 255]);
        const colour = picture(20, 20, (x, y) => [x * 10, y * 10, 7, 255]);

        // Act
        const grayImage = await encodeImage(gray, 20, 20, zlib, { block: 16 });
        const colourImage = await encodeImage(colour, 20, 20, zlib, { block: 16 });

        // Assert
        expect(pickPixelEncoding(gray)).toBe('gray8');
        expect(grayImage.pixel).toBe('gray8');
        expect(colourImage.pixel).toBe('rgb8');
        expect(await decodeImage(grayImage, zlib)).toEqual(gray);
        expect(await decodeImage(colourImage, zlib)).toEqual(colour);
    });

    it('should refuse an image over the raster limit as SUI-IMAGE-SIZE', async () => {
        // Act
        const failure = await encodeImage(new Uint8ClampedArray(4), MAX_RASTER_SIDE + 1, 1, zlib).catch((error: unknown) => error);

        // Assert
        expect(failure).toBeInstanceOf(RasterError);
        expect((failure as RasterError).error.code).toBe('SUI-IMAGE-SIZE');
    });

    it('should refuse a block that inflates to more or fewer bytes than its pixels as SUI-IMAGE-BLOCK', async () => {
        // Arrange
        const ref = blockAt({ width: 16, height: 16, block: 16 }, 0, 0);
        const long = `deflate:${toBase64Url(new Uint8Array(deflateSync(new Uint8Array(16 * 16 * 4 + 1))))}`;
        const short = `deflate:${toBase64Url(new Uint8Array(deflateSync(new Uint8Array(3))))}`;

        // Act
        const failures = await Promise.all([long, short, 'deflate:AAAA'].map((value) => decodeBlock(value, ref, 'rgba8', zlib, '$.data.a').catch((error: unknown) => error)));

        // Assert
        for (const failure of failures) {
            expect(failure).toBeInstanceOf(RasterError);
            expect((failure as RasterError).error.code).toBe('SUI-IMAGE-BLOCK');
            expect((failure as RasterError).error.statePath).toBe('$.data.a.pixels.r0.c0');
        }
    });

    it('should refuse compressed bytes longer than the block can deflate to without inflating them', async () => {
        // Arrange
        const ref = blockAt({ width: 16, height: 16, block: 16 }, 0, 0);
        let inflated = 0;
        const counting: BlockCompressor = { deflate: zlib.deflate, inflate: async (bytes, maxBytes) => ((inflated += 1), zlib.inflate(bytes, maxBytes)) };
        const value = `deflate:${toBase64Url(new Uint8Array(16 * 16 * 4 + 400))}`;

        // Act
        const failure = await decodeBlock(value, ref, 'rgba8', counting, '$.data.a').catch((error: unknown) => error);

        // Assert
        expect((failure as RasterError).error.code).toBe('SUI-IMAGE-BLOCK');
        expect(inflated).toBe(0);
    });

    it('should refuse pixels the named encoding would lose, as SUI-IMAGE-BLOCK', async () => {
        // Arrange
        const translucent = picture(16, 16, () => [10, 20, 30, 128]);
        const colour = picture(16, 16, (x) => [x, 0, 0, 255]);
        const header = { width: 16, height: 16, block: 16, pixel: 'gray8' } as const;

        // Act
        const failures = await Promise.all([
            encodeImage(translucent, 16, 16, zlib, { pixel: 'rgb8', path: '$.data.a' }).catch((error: unknown) => error),
            encodeBlocks(colour, header, blocksOf(header), zlib, '$.data.a').catch((error: unknown) => error)
        ]);

        // Assert
        expect(failures.map((failure) => (failure as RasterError).error.code)).toEqual(['SUI-IMAGE-BLOCK', 'SUI-IMAGE-BLOCK']);
        expect(failures.map((failure) => (failure as RasterError).error.statePath)).toEqual(['$.data.a.pixels.r0.c0', '$.data.a.pixels.r0.c0']);
        expect([encodingCovers('rgba8', 'rgb8'), encodingCovers('rgb8', 'gray8'), encodingCovers('gray8', 'rgb8'), encodingCovers('rgb8', 'rgba8')]).toEqual([true, true, false, false]);
    });

    it('should compress and inflate at most eight blocks at a time', async () => {
        // Arrange
        let running = 0;
        let most = 0;
        const track = async <T>(work: () => Promise<T>): Promise<T> => {
            running += 1;
            most = Math.max(most, running);
            await new Promise((resolve) => setTimeout(resolve, 0));
            try {
                return await work();
            } finally {
                running -= 1;
            }
        };
        const counting: BlockCompressor = { deflate: (bytes) => track(() => zlib.deflate(bytes)), inflate: (bytes, maxBytes) => track(() => zlib.inflate(bytes, maxBytes)) };
        const pixels = picture(256, 256, noise);

        // Act
        const image = await encodeImage(pixels, 256, 256, counting, { block: 16 });
        const decoded = await decodeImage(image, counting);

        // Assert
        expect(most).toBe(8);
        expect(decoded).toEqual(pixels);
    });

    it('should leave a block that does not decode clear and decode the rest when onBlockError is given', async () => {
        // Arrange
        const pixels = picture(32, 16, () => [1, 2, 3, 255]);
        const image = await encodeImage(pixels, 32, 16, zlib, { block: 16, pixel: 'rgba8' });
        (image.pixels.r0 as Record<string, string>).c1 = 'deflate:AAAA';
        const failed: string[] = [];

        // Act
        const strict = await decodeImage(image, zlib, '$.data.a').catch((error: unknown) => error);
        const decoded = await decodeImage(image, zlib, '$.data.a', { onBlockError: (error) => failed.push(error.error.statePath ?? '') });

        // Assert
        expect((strict as RasterError).error.code).toBe('SUI-IMAGE-BLOCK');
        expect(failed).toEqual(['$.data.a.pixels.r0.c1']);
        expect([...decoded.subarray(0, 4)]).toEqual([1, 2, 3, 255]);
        expect([...decoded.subarray(16 * 4, 17 * 4)]).toEqual([0, 0, 0, 0]);
    });

    it('should read the header before decoding, and refuse a block side out of range in clearImage', async () => {
        // Arrange
        const huge = { width: 100000, height: 100000, block: 64, pixel: 'rgba8', pixels: {} } as RasterImage;

        // Act
        const failure = await decodeImage(huge, zlib, '$.data.a').catch((error: unknown) => error);
        const clear = ((): unknown => {
            try {
                return clearImage(16, 16, 0);
            } catch (error) {
                return error;
            }
        })();

        // Assert
        expect((failure as RasterError).error.code).toBe('SUI-IMAGE-SIZE');
        expect((clear as RasterError).error.code).toBe('SUI-IMAGE-SHAPE');
    });
});

describe('readPictureSize', () => {
    const bytes = (...parts: (number[] | string)[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part)));

    it('should read the size of a PNG, a GIF, a JPEG and each kind of WebP from their headers', () => {
        // Arrange
        const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13], 'IHDR', [0, 0, 0x0c, 0x80], [0, 0, 0, 0x40]);
        const gif = bytes('GIF89a', [0x40, 0x01, 0xf0, 0x00]);
        const jpeg = bytes([0xff, 0xd8], [0xff, 0xe0, 0, 4, 0, 0], [0xff, 0xc0, 0, 17, 8, 0x01, 0xe0, 0x02, 0x80], new Array<number>(12).fill(0));
        const riff = (chunk: string, body: number[]): Uint8Array => bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [0, 0, 0, 0], body, new Array<number>(8).fill(0));
        const lossy = riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x64, 0x00, 0x32, 0x00]);
        const lossless = riff('VP8L', [0x2f, 99, 0x40 | 0x00, 0x0c, 0x00]);
        const extended = riff('VP8X', [0, 0, 0, 0, 0xff, 0x07, 0x00, 0x09, 0x00, 0x00]);

        // Act
        const sizes = [png, gif, jpeg, lossy, lossless, extended].map((each) => readPictureSize(each));

        // Assert
        expect(sizes).toEqual([
            { type: 'png', width: 3200, height: 64 },
            { type: 'gif', width: 320, height: 240 },
            { type: 'jpeg', width: 640, height: 480 },
            { type: 'webp', width: 100, height: 50 },
            { type: 'webp', width: 100, height: 50 },
            { type: 'webp', width: 2048, height: 10 }
        ]);
    });

    it('should give undefined for another type or a header cut short', () => {
        // Act and Assert
        expect(readPictureSize(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeUndefined();
        expect(readPictureSize(bytes([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
        expect(readPictureSize(bytes('BM', new Array<number>(40).fill(0)))).toBeUndefined();
    });
});

describe('diffPixels', () => {
    it('should give only the blocks whose pixels changed, and encode them as changes at pixels.r<row>.c<col>', async () => {
        // Arrange
        const header = { width: 200, height: 130, block: 64, pixel: 'rgba8' } as const;
        const before = picture(200, 130, () => [0, 0, 0, 0]);
        const after = before.slice();
        after.set([10, 20, 30, 255], (70 * 200 + 150) * 4);
        for (let y = 128; y < 130; y += 1) for (let x = 192; x < 200; x += 1) after.set([10, 20, 30, 255], (y * 200 + x) * 4);

        // Act
        const changed = diffPixels(before, after, header);
        const changes = await encodeBlocks(after, header, changed, zlib);

        // Assert
        expect(changed.map((ref) => `${ref.rowKey}.${ref.colKey}`)).toEqual(['r1.c2', 'r2.c3']);
        expect(changes.map((change) => change.path)).toEqual(['pixels.r1.c2', 'pixels.r2.c3']);
        expect(changes[1]?.value).toBe('#0a141eff');
    });

    it('should give every block when there are no earlier pixels', () => {
        // Act
        const changed = diffPixels(undefined, new Uint8ClampedArray(100 * 100 * 4), { width: 100, height: 100, block: 64 });

        // Assert
        expect(changed).toHaveLength(4);
    });
});

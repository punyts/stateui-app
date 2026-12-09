import { buildError } from '../errors/buildError.js';
import type { BuildError } from '../errors/types.js';
import { fromBase64Url, toBase64Url } from './base64url.js';
import { blockGrid, blockPath, blocksOf, colKey, rowKey } from './grid.js';
import { COLOR_BLOCK, COMPRESSED_BLOCK, DEFLATE_BLOCK, LOSSY_BLOCK, readRasterImage } from './read.js';
import { BYTES_PER_PIXEL, DEFAULT_BLOCK_SIZE, LOSSY_BLOCK_SIZE, LOSSY_QUALITY, MAX_BLOCK_SIZE, MAX_LOSSY_RASTER_SIDE, MAX_RASTER_SIDE, MIN_BLOCK_SIZE, maxPackedBytes } from './types.js';
import type { BlockChange, BlockCompressor, BlockRef, PixelBuffer, PixelEncoding, RasterHeader, RasterImage } from './types.js';

/** A failure of the codec, carrying the catalog error (paths and names, never pixels) */
export class RasterError extends Error {
    readonly error: BuildError;

    constructor(error: BuildError) {
        super(error.message);
        this.name = 'RasterError';
        this.error = error;
    }
}

const DEFLATE_PREFIX = 'deflate:';
const LOSSY_PREFIX = 'webp:';

/** How many blocks are compressed or inflated at once, so a large image never holds all its blocks' bytes together */
const BLOCK_CONCURRENCY = 8;

const hex = (value: number): string => value.toString(16).padStart(2, '0');

/** Runs `run` over the items, at most `BLOCK_CONCURRENCY` at a time, and gives the results in the items' order */
async function mapBounded<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const index = next;
            next += 1;
            results[index] = await run(items[index] as T);
        }
    };
    await Promise.all(Array.from({ length: Math.min(BLOCK_CONCURRENCY, items.length) }, worker));
    return results;
}

/** How much each encoding keeps: `gray8` keeps opaque greys, `rgb8` opaque colours, `rgba8` everything */
const ENCODING_RANK: Readonly<Record<PixelEncoding, number>> = { gray8: 0, rgb8: 1, rgba8: 2 };

/** True when every pixel `needed` keeps is kept by `pixel` as well (`rgba8` covers all three) */
export const encodingCovers = (pixel: PixelEncoding, needed: PixelEncoding): boolean => ENCODING_RANK[pixel] >= ENCODING_RANK[needed];

/**
 * The encoding that keeps every pixel exactly in the fewest bytes: `gray8` when every pixel is opaque and grey,
 * `rgb8` when every pixel is opaque, else `rgba8`
 */
export function pickPixelEncoding(pixels: PixelBuffer): PixelEncoding {
    let gray = true;
    for (let at = 0; at < pixels.length; at += 4) {
        if (pixels[at + 3] !== 255) return 'rgba8';
        if (gray && (pixels[at] !== pixels[at + 1] || pixels[at] !== pixels[at + 2])) gray = false;
    }
    return gray ? 'gray8' : 'rgb8';
}

/** Checks a block side against `MIN_BLOCK_SIZE`..`MAX_BLOCK_SIZE`; throws `SUI-IMAGE-SHAPE` outside it */
export function checkBlockSize(block: number, path = '$'): void {
    if (!Number.isInteger(block) || block < MIN_BLOCK_SIZE || block > MAX_BLOCK_SIZE) {
        throw new RasterError(buildError('SUI-IMAGE-SHAPE', { path, reason: `block must be a whole number from ${MIN_BLOCK_SIZE} to ${MAX_BLOCK_SIZE}`, statePath: path }));
    }
}

/**
 * The block's pixels read out of an RGBA buffer `imageWidth` wide, in the encoding. Throws `SUI-IMAGE-BLOCK` for a
 * pixel the encoding cannot keep exactly (a translucent pixel in `rgb8`, a colour in `gray8`): an encoding never loses
 * pixels
 */
function blockBytes(pixels: PixelBuffer, imageWidth: number, ref: BlockRef, pixel: PixelEncoding, path: string): Uint8Array {
    const size = BYTES_PER_PIXEL[pixel];
    const bytes = new Uint8Array(ref.width * ref.height * size);
    const lossy = (): RasterError =>
        new RasterError(buildError('SUI-IMAGE-BLOCK', { path, key: `${ref.rowKey}.${ref.colKey}`, reason: `the pixels do not fit the encoding ${pixel}`, statePath: `${path}.${blockPath(ref)}` }));
    let out = 0;
    for (let y = 0; y < ref.height; y += 1) {
        let at = ((ref.y + y) * imageWidth + ref.x) * 4;
        for (let x = 0; x < ref.width; x += 1, at += 4) {
            const r = pixels[at] as number;
            const g = pixels[at + 1] as number;
            const b = pixels[at + 2] as number;
            const a = pixels[at + 3] as number;
            if (pixel !== 'rgba8' && a !== 255) throw lossy();
            if (pixel === 'gray8') {
                if (r !== g || r !== b) throw lossy();
                bytes[out++] = r;
            } else {
                bytes[out++] = r;
                bytes[out++] = g;
                bytes[out++] = b;
                if (pixel === 'rgba8') bytes[out++] = a;
            }
        }
    }
    return bytes;
}

/** The `#rrggbbaa` of a block whose pixels are all one colour in the encoding, or undefined */
function singleColor(bytes: Uint8Array, pixel: PixelEncoding): string | undefined {
    const size = BYTES_PER_PIXEL[pixel];
    for (let at = size; at < bytes.length; at += 1) if (bytes[at] !== bytes[at % size]) return undefined;
    if (pixel === 'gray8') return `#${hex(bytes[0] as number).repeat(3)}ff`;
    const alpha = pixel === 'rgba8' ? (bytes[3] as number) : 255;
    return `#${hex(bytes[0] as number)}${hex(bytes[1] as number)}${hex(bytes[2] as number)}${hex(alpha)}`;
}

/** The block's RGBA pixels read out of an RGBA buffer `imageWidth` wide */
function blockRgba(pixels: PixelBuffer, imageWidth: number, ref: BlockRef): Uint8ClampedArray {
    const out = new Uint8ClampedArray(ref.width * ref.height * 4);
    for (let y = 0; y < ref.height; y += 1) {
        const start = ((ref.y + y) * imageWidth + ref.x) * 4;
        out.set(pixels.subarray(start, start + ref.width * 4), y * ref.width * 4);
    }
    return out;
}

/**
 * The value of one block of an RGBA buffer `imageWidth` wide: its colour when it has one, else its deflated bytes, or
 * with `lossy` its bytes as a WebP picture through `compressor.lossy` (deflated when there is no lossy codec, the
 * platform cannot encode WebP, or the picture would be longer than deflate's cap). Throws `SUI-IMAGE-BLOCK` (with
 * `path`, the image's path) when a pixel does not fit the encoding
 */
export async function encodeBlock(pixels: PixelBuffer, imageWidth: number, ref: BlockRef, pixel: PixelEncoding, compressor: BlockCompressor, path = '$', lossy = false): Promise<string> {
    const bytes = blockBytes(pixels, imageWidth, ref, pixel, path);
    const color = singleColor(bytes, pixel);
    if (color !== undefined) return color;
    if (lossy && compressor.lossy !== undefined) {
        const encoded = await compressor.lossy.encode(blockRgba(pixels, imageWidth, ref), ref.width, ref.height, LOSSY_QUALITY);
        if (encoded !== undefined && encoded.length > 0 && encoded.length <= maxPackedBytes(bytes.length)) return `${LOSSY_PREFIX}${toBase64Url(encoded)}`;
    }
    return `${DEFLATE_PREFIX}${toBase64Url(await compressor.deflate(bytes))}`;
}

/** The RGBA pixels of a lossy block through `compressor.lossy`, made to fit the image's encoding (opaque, grey) */
async function decodeLossy(value: string, ref: BlockRef, pixel: PixelEncoding, compressor: BlockCompressor, fail: (reason: string) => RasterError): Promise<Uint8ClampedArray> {
    if (compressor.lossy === undefined) throw fail('there is no lossy codec to decode a webp block');
    if (Math.floor(((value.length - LOSSY_PREFIX.length) * 3) / 4) > maxPackedBytes(ref.width * ref.height * BYTES_PER_PIXEL[pixel])) throw fail('the compressed block is longer than its pixels can deflate to');
    const packed = fromBase64Url(value.slice(LOSSY_PREFIX.length));
    if (packed === undefined) throw fail('the base64url text does not decode');
    let out: Uint8ClampedArray;
    try {
        out = await compressor.lossy.decode(packed, ref.width, ref.height);
    } catch {
        throw fail('the webp bytes do not decode to a picture of the block');
    }
    if (out.length !== ref.width * ref.height * 4) throw fail('the webp bytes do not decode to a picture of the block');
    if (pixel === 'rgba8') return out;
    for (let at = 0; at < out.length; at += 4) {
        if (pixel === 'gray8') out[at + 1] = out[at + 2] = out[at] as number;
        out[at + 3] = 255;
    }
    return out;
}

/**
 * The RGBA pixels of one block (`ref.width` by `ref.height`) from its value. A colour fills the block; compressed bytes
 * are inflated and must be exactly the block's pixels in the encoding. Compressed bytes longer than `maxPackedBytes` of
 * the block are refused before they are inflated. Rejects with a `RasterError` (`SUI-IMAGE-BLOCK`, with `path`, the
 * image's path) for a value that does not decode
 */
export async function decodeBlock(value: string, ref: BlockRef, pixel: PixelEncoding, compressor: BlockCompressor, path = '$'): Promise<Uint8ClampedArray> {
    const fail = (reason: string): RasterError =>
        new RasterError(buildError('SUI-IMAGE-BLOCK', { path, key: `${ref.rowKey}.${ref.colKey}`, reason, statePath: `${path}.${blockPath(ref)}` }));
    if (COLOR_BLOCK.test(value)) {
        const out = new Uint8ClampedArray(ref.width * ref.height * 4);
        const r = parseInt(value.slice(1, 3), 16);
        const g = parseInt(value.slice(3, 5), 16);
        const b = parseInt(value.slice(5, 7), 16);
        const a = parseInt(value.slice(7, 9), 16);
        for (let at = 0; at < out.length; at += 4) {
            out[at] = r;
            out[at + 1] = g;
            out[at + 2] = b;
            out[at + 3] = a;
        }
        return out;
    }
    if (LOSSY_BLOCK.test(value)) return decodeLossy(value, ref, pixel, compressor, fail);
    if (!COMPRESSED_BLOCK.test(value)) throw fail('a block is #rrggbbaa, or deflate: or webp: and base64url');
    const size = BYTES_PER_PIXEL[pixel];
    const expected = ref.width * ref.height * size;
    if (Math.floor(((value.length - DEFLATE_PREFIX.length) * 3) / 4) > maxPackedBytes(expected)) throw fail('the compressed block is longer than its pixels can deflate to');
    const packed = fromBase64Url(value.slice(DEFLATE_PREFIX.length));
    if (packed === undefined) throw fail('the base64url text does not decode');
    let bytes: Uint8Array;
    try {
        bytes = await compressor.inflate(packed, expected);
    } catch {
        throw fail('the compressed bytes do not inflate to the pixels of the block');
    }
    if (bytes.length !== expected) throw fail('the compressed bytes do not inflate to the pixels of the block');
    const out = new Uint8ClampedArray(ref.width * ref.height * 4);
    for (let at = 0, out4 = 0; at < bytes.length; at += size, out4 += 4) {
        if (pixel === 'gray8') {
            out[out4] = out[out4 + 1] = out[out4 + 2] = bytes[at] as number;
            out[out4 + 3] = 255;
        } else {
            out[out4] = bytes[at] as number;
            out[out4 + 1] = bytes[at + 1] as number;
            out[out4 + 2] = bytes[at + 2] as number;
            out[out4 + 3] = pixel === 'rgba8' ? (bytes[at + 3] as number) : 255;
        }
    }
    return out;
}

/** Copies a block's RGBA pixels into an RGBA buffer `imageWidth` wide at the block's place */
export function placeBlock(target: PixelBuffer, imageWidth: number, ref: BlockRef, block: PixelBuffer): void {
    for (let y = 0; y < ref.height; y += 1) {
        const from = y * ref.width * 4;
        target.set(block.subarray(from, from + ref.width * 4), ((ref.y + y) * imageWidth + ref.x) * 4);
    }
}

/** Copies the block's place from one RGBA buffer `imageWidth` wide into another of the same size */
export function copyBlock(target: PixelBuffer, source: PixelBuffer, imageWidth: number, ref: BlockRef): void {
    for (let y = 0; y < ref.height; y += 1) {
        const start = ((ref.y + y) * imageWidth + ref.x) * 4;
        target.set(source.subarray(start, start + ref.width * 4), start);
    }
}

/**
 * The options of `encodeImage`: the block side (default 64, 256 for a lossy image), the pixel encoding (default:
 * `pickPixelEncoding`) and whether the blocks are lossy
 */
export interface EncodeImageOptions {
    block?: number;
    /** Encode the blocks as lossy WebP (`webp:`), for photos; such an image may be up to `MAX_LOSSY_RASTER_SIDE` */
    lossy?: boolean;
    /** The encoding; a pixel it cannot keep exactly is `SUI-IMAGE-BLOCK` */
    pixel?: PixelEncoding;
    /** The path the image will have, for the errors */
    path?: string;
}

/**
 * Checks a size against the raster limit (`MAX_RASTER_SIDE`, or `MAX_LOSSY_RASTER_SIDE` for a lossy image); throws
 * `SUI-IMAGE-SIZE` past it and `SUI-IMAGE-SHAPE` for a size that is no size
 */
export function checkRasterSize(width: number, height: number, path = '$', lossy = false): void {
    const limit = lossy ? MAX_LOSSY_RASTER_SIDE : MAX_RASTER_SIDE;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new RasterError(buildError('SUI-IMAGE-SHAPE', { path, reason: 'width and height must be whole numbers of at least 1', statePath: path }));
    }
    if (width > limit || height > limit) {
        throw new RasterError(buildError('SUI-IMAGE-SIZE', { path, actual: Math.max(width, height), limit, statePath: path }));
    }
}

/**
 * Encodes an RGBA buffer of `width` by `height` pixels as a raster image: every block, one colour, deflated or (with
 * `lossy`) WebP, a few at a time. Throws `SUI-IMAGE-SIZE` for an image over `MAX_RASTER_SIDE` (`MAX_LOSSY_RASTER_SIDE`
 * when lossy, and past `MAX_RASTER_SIDE` when a block could not be encoded lossy), `SUI-IMAGE-SHAPE` for a buffer of the
 * wrong length or a block side out of range, and `SUI-IMAGE-BLOCK` for a pixel the named `pixel` cannot keep
 */
export async function encodeImage(pixels: PixelBuffer, width: number, height: number, compressor: BlockCompressor, options: EncodeImageOptions = {}): Promise<RasterImage> {
    const path = options.path ?? '$';
    const lossy = options.lossy === true;
    checkRasterSize(width, height, path, lossy);
    if (pixels.length !== width * height * 4) {
        throw new RasterError(buildError('SUI-IMAGE-SHAPE', { path, reason: 'the pixels are not four bytes for each pixel of the size', statePath: path }));
    }
    const block = options.block ?? (lossy ? LOSSY_BLOCK_SIZE : DEFAULT_BLOCK_SIZE);
    checkBlockSize(block, path);
    const pixel = options.pixel ?? pickPixelEncoding(pixels);
    const header: RasterHeader = { width, height, block, pixel };
    const refs = blocksOf(header);
    const values = await mapBounded(refs, (ref) => encodeBlock(pixels, width, ref, pixel, compressor, path, lossy));
    if ((width > MAX_RASTER_SIDE || height > MAX_RASTER_SIDE) && values.some((value) => DEFLATE_BLOCK.test(value))) {
        throw new RasterError(buildError('SUI-IMAGE-SIZE', { path, actual: Math.max(width, height), limit: MAX_RASTER_SIDE, statePath: path }));
    }
    const blocks: Record<string, Record<string, string>> = {};
    refs.forEach((ref, index) => {
        (blocks[ref.rowKey] ??= {})[ref.colKey] = values[index] as string;
    });
    return { ...header, pixels: blocks };
}

/** The options of `decodeImage` */
export interface DecodeImageOptions {
    /**
     * Called for each block that does not decode, which is then left clear; decoding goes on. Without it the first
     * such block rejects the whole decode
     */
    onBlockError?: (error: RasterError, ref: BlockRef) => void;
}

/**
 * Decodes every block of a raster image into one RGBA buffer, a few blocks at a time. The image is read first
 * (`readRasterImage`): one that is not valid rejects with its first error. A block that does not decode rejects, or,
 * with `onBlockError`, is reported there and left clear
 */
export async function decodeImage(image: RasterImage, compressor: BlockCompressor, path = '$', options: DecodeImageOptions = {}): Promise<Uint8ClampedArray> {
    const read = readRasterImage(image, path);
    if (read.image === undefined) throw new RasterError(read.errors[0] as BuildError);
    const out = new Uint8ClampedArray(image.width * image.height * 4);
    await mapBounded(blocksOf(image), async (ref) => {
        let block: Uint8ClampedArray;
        try {
            block = await decodeBlock(image.pixels[ref.rowKey]?.[ref.colKey] ?? '', ref, image.pixel, compressor, path);
        } catch (error) {
            if (options.onBlockError === undefined || !(error instanceof RasterError)) throw error;
            options.onBlockError(error, ref);
            return;
        }
        placeBlock(out, image.width, ref, block);
    });
    return out;
}

/** True when the block's pixels differ between two RGBA buffers of one size */
function blockDiffers(before: PixelBuffer, after: PixelBuffer, imageWidth: number, ref: BlockRef): boolean {
    for (let y = 0; y < ref.height; y += 1) {
        const start = ((ref.y + y) * imageWidth + ref.x) * 4;
        const end = start + ref.width * 4;
        for (let at = start; at < end; at += 1) if (before[at] !== after[at]) return true;
    }
    return false;
}

/**
 * The blocks whose pixels differ between two RGBA buffers of the same size, `width` by `height`, row by row. A
 * `before` of another length (no earlier pixels) gives every block
 */
export function diffPixels(before: PixelBuffer | undefined, after: PixelBuffer, header: Pick<RasterHeader, 'width' | 'height' | 'block'>): BlockRef[] {
    const refs = blocksOf(header);
    if (before === undefined || before.length !== after.length) return refs;
    return refs.filter((ref) => blockDiffers(before, after, header.width, ref));
}

/**
 * Encodes the given blocks of an RGBA buffer as changes at `pixels.r<row>.c<col>` below the image, a few at a time,
 * lossy (`webp`) when `lossy`: an edited block is written in its image's own codec. Throws `SUI-IMAGE-BLOCK` for a
 * pixel the header's `pixel` cannot keep
 */
export async function encodeBlocks(pixels: PixelBuffer, header: RasterHeader, refs: readonly BlockRef[], compressor: BlockCompressor, path = '$', lossy = false): Promise<BlockChange[]> {
    const values = await mapBounded(refs, (ref) => encodeBlock(pixels, header.width, ref, header.pixel, compressor, path, lossy));
    return refs.map((ref, index) => ({ ref, path: blockPath(ref), value: values[index] as string }));
}

/** A clear image of this size: every block `#00000000`. Throws as `encodeImage` does for a size or block side out of range */
export function clearImage(width: number, height: number, block = DEFAULT_BLOCK_SIZE): RasterImage {
    checkRasterSize(width, height);
    checkBlockSize(block);
    const header: RasterHeader = { width, height, block, pixel: 'rgba8' };
    const { rows, cols } = blockGrid(header);
    const pixels: Record<string, Record<string, string>> = {};
    for (let row = 0; row < rows; row += 1) {
        const cells: Record<string, string> = {};
        for (let col = 0; col < cols; col += 1) cells[colKey(col)] = '#00000000';
        pixels[rowKey(row)] = cells;
    }
    return { ...header, pixels };
}

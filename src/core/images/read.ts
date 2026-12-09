import { buildError } from '../errors/buildError.js';
import type { BuildError } from '../errors/types.js';
import { blockGrid, colKey, rowKey } from './grid.js';
import { BYTES_PER_PIXEL, MAX_BLOCK_SIZE, MAX_LOSSY_RASTER_SIDE, MAX_RASTER_SIDE, MIN_BLOCK_SIZE, PIXEL_ENCODINGS, maxPackedBytes } from './types.js';
import type { PixelEncoding, RasterImage } from './types.js';

/** A block of one colour: `#rrggbbaa`, lower case */
export const COLOR_BLOCK = /^#[0-9a-f]{8}$/;

/** A compressed block: `deflate:` or `webp:` and base64url with no padding */
export const COMPRESSED_BLOCK = /^(?:deflate|webp):[A-Za-z0-9_-]+$/;

/** A lossy block: `webp:` and base64url with no padding */
export const LOSSY_BLOCK = /^webp:[A-Za-z0-9_-]+$/;

/** A lossless compressed block: `deflate:` and base64url with no padding */
export const DEFLATE_BLOCK = /^deflate:[A-Za-z0-9_-]+$/;

/** The colour of a block with nothing painted */
export const CLEAR_BLOCK = '#00000000';

/** What `readRasterImage` found: the image when it is valid, and the problems, each with a path and no value */
export interface ReadRasterResult {
    image?: RasterImage;
    errors: BuildError[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSide = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1;

/** True when the value is one of the pixel encodings */
export const isPixelEncoding = (value: unknown): value is PixelEncoding => (PIXEL_ENCODINGS as readonly unknown[]).includes(value);

/** True when the text has the form of a block value: one colour, or a compressed block */
export const isBlockValue = (value: unknown): value is string => typeof value === 'string' && (COLOR_BLOCK.test(value) || COMPRESSED_BLOCK.test(value));

/** The longest text a compressed block of a full `block` by `block` square may have: `deflate:` and the base64url of `maxPackedBytes` */
export const maxBlockText = (block: number, pixel: PixelEncoding): number => 'deflate:'.length + Math.ceil((maxPackedBytes(block * block * BYTES_PER_PIXEL[pixel]) * 4) / 3);

/**
 * Reads a raster image `{ width, height, block, pixel, pixels }` at `path`: those five keys are read, and any other key
 * is the image's metadata beside its blocks (`title`, `alt`, `source`, ...), left as it is;
 * `width` and `height` integers of at least 1 and at most `MAX_LOSSY_RASTER_SIDE` (`SUI-IMAGE-SIZE` past it, and past
 * `MAX_RASTER_SIDE` for an image with a `deflate` block: only a lossy image may be that large), `block` an
 * integer from `MIN_BLOCK_SIZE` to `MAX_BLOCK_SIZE`, `pixel` one of `PIXEL_ENCODINGS`, and `pixels` exactly the rows
 * `r0..` and in each the columns `c0..` the size gives, each a block value no longer than `maxBlockText`
 * (`SUI-IMAGE-BLOCK`). It checks forms only;
 * a compressed block's bytes are checked when it is decoded
 */
export function readRasterImage(value: unknown, path: string): ReadRasterResult {
    const shape = (reason: string): ReadRasterResult => ({ errors: [buildError('SUI-IMAGE-SHAPE', { path, reason, statePath: path })] });
    if (!isObject(value)) return shape('it is not an object');
    const { width, height, block, pixel, pixels } = value;
    if (!isSide(width) || !isSide(height)) return shape('width and height must be whole numbers of at least 1');
    if (width > MAX_LOSSY_RASTER_SIDE || height > MAX_LOSSY_RASTER_SIDE) {
        return { errors: [buildError('SUI-IMAGE-SIZE', { path, actual: Math.max(width, height), limit: MAX_LOSSY_RASTER_SIDE, statePath: path })] };
    }
    const large = width > MAX_RASTER_SIDE || height > MAX_RASTER_SIDE;
    if (typeof block !== 'number' || !Number.isInteger(block) || block < MIN_BLOCK_SIZE || block > MAX_BLOCK_SIZE) {
        return shape(`block must be a whole number from ${MIN_BLOCK_SIZE} to ${MAX_BLOCK_SIZE}`);
    }
    if (!isPixelEncoding(pixel)) return shape(`pixel must be one of ${PIXEL_ENCODINGS.join(', ')}`);
    if (!isObject(pixels)) return shape('pixels must be an object of block rows');

    const errors: BuildError[] = [];
    const blockError = (key: string, reason: string): void => {
        errors.push(buildError('SUI-IMAGE-BLOCK', { path, key, reason, statePath: `${path}.pixels.${key}` }));
    };
    const { rows, cols } = blockGrid({ width, height, block });
    const rowKeys = new Set(Array.from({ length: rows }, (_, row) => rowKey(row)));
    const colKeys = new Set(Array.from({ length: cols }, (_, col) => colKey(col)));
    const longest = maxBlockText(block, pixel);
    for (const key of Object.keys(pixels)) if (!rowKeys.has(key)) blockError(key, 'the image has no such row of blocks');
    for (const row of rowKeys) {
        const cells = pixels[row];
        if (!isObject(cells)) {
            blockError(row, 'the row is missing or not an object');
            continue;
        }
        for (const key of Object.keys(cells)) if (!colKeys.has(key)) blockError(`${row}.${key}`, 'the image has no such column of blocks');
        for (const col of colKeys) {
            const cell = cells[col];
            if (!isBlockValue(cell)) blockError(`${row}.${col}`, 'a block is #rrggbbaa, or deflate: or webp: and base64url');
            else if (cell.length > longest) blockError(`${row}.${col}`, 'the compressed block is longer than its pixels can deflate to');
            else if (large && DEFLATE_BLOCK.test(cell)) {
                return { errors: [buildError('SUI-IMAGE-SIZE', { path, actual: Math.max(width, height), limit: MAX_RASTER_SIDE, statePath: path })] };
            }
        }
    }
    if (errors.length > 0) return { errors };
    return { image: value as unknown as RasterImage, errors };
}

/** True when the value is a raster image `readRasterImage` accepts */
export function isRasterImage(value: unknown): value is RasterImage {
    return readRasterImage(value, '$').image !== undefined;
}

/** True when the image is lossy: one of its blocks is `webp`, so its edited blocks are written as `webp` too */
export function isLossyImage(image: Pick<RasterImage, 'pixels'>): boolean {
    for (const cells of Object.values(image.pixels)) for (const value of Object.values(cells)) if (LOSSY_BLOCK.test(value)) return true;
    return false;
}

/** True when every block of the image is clear (`#00000000`): nothing is painted */
export function isClearImage(image: RasterImage): boolean {
    return Object.values(image.pixels).every((cells) => Object.values(cells).every((value) => value === CLEAR_BLOCK));
}

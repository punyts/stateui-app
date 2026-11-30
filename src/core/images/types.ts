/** The pixel encodings a block's bytes may have: four, three or one byte per pixel */
export const PIXEL_ENCODINGS = ['rgba8', 'rgb8', 'gray8'] as const;

export type PixelEncoding = (typeof PIXEL_ENCODINGS)[number];

/** The compressions a block's bytes may have; a block's compression never spans blocks */
export const BLOCK_COMPRESSIONS = ['deflate'] as const;

export type BlockCompression = (typeof BLOCK_COMPRESSIONS)[number];

/** The keys of a raster image, in this order and no others */
export const RASTER_KEYS = ['width', 'height', 'block', 'pixel', 'pixels'] as const;

/** The side of a block in pixels when none is given */
export const DEFAULT_BLOCK_SIZE = 64;

/** The least and the greatest side of a block in pixels */
export const MIN_BLOCK_SIZE = 16;
export const MAX_BLOCK_SIZE = 256;

/** The bytes one pixel takes in each encoding */
export const BYTES_PER_PIXEL: Readonly<Record<PixelEncoding, number>> = { rgba8: 4, rgb8: 3, gray8: 1 };

/**
 * The most compressed bytes a block of `pixelBytes` decoded bytes may have: deflate never grows data by more than a
 * few bytes per 64 KiB, so anything longer is refused before it is inflated
 */
export const maxPackedBytes = (pixelBytes: number): number => pixelBytes + (pixelBytes >> 10) + 64;

/** The longest side a raster image may have; a larger picture is stored media */
export const MAX_RASTER_SIDE = 2048;

/**
 * A raster image as state: `width` by `height` decoded pixels in blocks of `block` by `block` (edge blocks cut to the
 * image), each at `pixels.r<row>.c<col>`. A block's value is `#rrggbbaa` for a block of one colour, or
 * `<compression>:<base64url>` of its pixels in row-major order in the `pixel` encoding
 */
export interface RasterImage {
    width: number;
    height: number;
    block: number;
    pixel: PixelEncoding;
    pixels: Record<string, Record<string, string>>;
}

/** The header of a raster image: everything but its blocks */
export type RasterHeader = Omit<RasterImage, 'pixels'>;

/** Decoded pixels: four bytes (red, green, blue, alpha) per pixel in row-major order */
export type PixelBuffer = Uint8Array | Uint8ClampedArray;

/**
 * Compresses and decompresses a block's bytes. Core has no zlib: the browser passes one over `CompressionStream`, a
 * test one over `node:zlib`. `inflate` refuses output longer than `maxBytes`, so a block never decodes to more than its
 * pixels
 */
export interface BlockCompressor {
    deflate(bytes: Uint8Array): Promise<Uint8Array>;
    inflate(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array>;
}

/** One block of an image: its keys (`r0`, `c0`), its place and its size in pixels */
export interface BlockRef {
    readonly row: number;
    readonly col: number;
    readonly rowKey: string;
    readonly colKey: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/** One block's new value, at `path` below the image (`pixels.r0.c1`) */
export interface BlockChange {
    readonly ref: BlockRef;
    readonly path: string;
    readonly value: string;
}

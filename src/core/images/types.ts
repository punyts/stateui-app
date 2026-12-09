/** The pixel encodings a block's bytes may have: four, three or one byte per pixel */
export const PIXEL_ENCODINGS = ['rgba8', 'rgb8', 'gray8'] as const;

export type PixelEncoding = (typeof PIXEL_ENCODINGS)[number];

/**
 * The compressions a block's bytes may have; a block's compression never spans blocks. `deflate` keeps the pixels
 * exactly; `webp` is lossy, the block encoded on its own as a WebP picture of its size
 */
export const BLOCK_COMPRESSIONS = ['deflate', 'webp'] as const;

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

/** The longest side a lossless raster image may have */
export const MAX_RASTER_SIDE = 2048;

/** The longest side a lossy raster image (a photo, its blocks `webp` or one colour) may have */
export const MAX_LOSSY_RASTER_SIDE = 4096;

/** The side of a block of a lossy image when none is given: large, so the encoding's overhead per block stays small */
export const LOSSY_BLOCK_SIZE = 256;

/** The quality a lossy block is encoded at, from 0 to 1 */
export const LOSSY_QUALITY = 0.85;

/**
 * A raster image as state: `width` by `height` decoded pixels in blocks of `block` by `block` (edge blocks cut to the
 * image), each at `pixels.r<row>.c<col>`. A block's value is `#rrggbbaa` for a block of one colour,
 * `deflate:<base64url>` of its pixels in row-major order in the `pixel` encoding, or `webp:<base64url>` of the block
 * as a lossy WebP picture. An image with a `webp` block is lossy, and its edited blocks are written as `webp` too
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
    /** The lossy codec of `webp` blocks; without it a `webp` block does not decode and lossy blocks are deflated */
    readonly lossy?: LossyBlockCodec;
}

/**
 * Encodes and decodes one lossy block as a picture of its own. Core has no picture codec: the browser passes one over
 * a canvas (`convertToBlob`, `createImageBitmap`), a test a stand-in
 */
export interface LossyBlockCodec {
    /** The encoded bytes of `width` by `height` RGBA pixels, or undefined when this platform cannot encode them */
    encode(pixels: Uint8ClampedArray, width: number, height: number, quality: number): Promise<Uint8Array | undefined>;
    /** The RGBA pixels of encoded bytes; rejects for bytes that are not a picture of `width` by `height` */
    decode(bytes: Uint8Array, width: number, height: number): Promise<Uint8ClampedArray>;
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

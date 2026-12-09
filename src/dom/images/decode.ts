import { buildError } from '../../core/errors/buildError.js';
import { MAX_LOSSY_RASTER_SIDE, MAX_RASTER_SIDE, RasterError, encodeImage, readPictureSize } from '../../core/images/index.js';
import type { BlockCompressor, EncodeImageOptions, PictureType, RasterImage } from '../../core/images/index.js';
import { streamCompressor } from './compression.js';

/** A picture's decoded pixels: four bytes per pixel, row by row */
export interface DecodedPicture {
    /** The picture's type, known by its magic number */
    type: PictureType;
    width: number;
    height: number;
    pixels: Uint8ClampedArray;
}

/** The options of `decodePicture` and `pictureToImage` */
export interface DecodePictureOptions extends EncodeImageOptions {
    /** The compressor of the blocks (default `streamCompressor`) */
    compressor?: BlockCompressor;
}

/** The largest picture file decoded */
export const MAX_PICTURE_BYTES = 64 * 1024 * 1024;

/** How much of a picture's start is read for its size: a JPEG's frame header may follow long metadata segments */
const HEADER_BYTES = 256 * 1024;

/** A 2D context that can draw a bitmap and read its pixels back: an offscreen canvas's, else a detached canvas's */
function pixelContext(width: number, height: number): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', { willReadFrequently: true });
}

/**
 * Decodes a picked or dropped picture (PNG, JPEG, GIF or WebP, known by its magic number) into its pixels with
 * `createImageBitmap` and an offscreen canvas. The file's size and the picture's size in its header are checked before
 * anything decodes it. This decodes; it reads no layout. Rejects with a `RasterError`: `SUI-IMAGE-DECODE` for a file
 * over `MAX_PICTURE_BYTES`, another type, or one the browser cannot decode, `SUI-IMAGE-SIZE` past
 * `MAX_LOSSY_RASTER_SIDE` (a photo may be that large as lossy blocks). `path` names where the image will go, for the
 * errors
 */
export async function decodePicture(picture: Blob, path = '$'): Promise<DecodedPicture> {
    if (picture.size > MAX_PICTURE_BYTES) {
        throw new RasterError(buildError('SUI-IMAGE-DECODE', { path, reason: 'the file is larger than a raster picture may be', statePath: path }));
    }
    const header = readPictureSize(new Uint8Array(await picture.slice(0, HEADER_BYTES).arrayBuffer()));
    if (header === undefined) {
        throw new RasterError(buildError('SUI-IMAGE-DECODE', { path, reason: 'it is not a PNG, JPEG, GIF or WebP picture', statePath: path }));
    }
    if (header.width > MAX_LOSSY_RASTER_SIDE || header.height > MAX_LOSSY_RASTER_SIDE) {
        throw new RasterError(buildError('SUI-IMAGE-SIZE', { path, actual: Math.max(header.width, header.height), limit: MAX_LOSSY_RASTER_SIDE, statePath: path }));
    }
    let bitmap: ImageBitmap;
    try {
        bitmap = await createImageBitmap(picture, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch {
        throw new RasterError(buildError('SUI-IMAGE-DECODE', { path, reason: 'the browser does not decode it as a picture', statePath: path }));
    }
    try {
        const { width, height } = bitmap;
        if (width > MAX_LOSSY_RASTER_SIDE || height > MAX_LOSSY_RASTER_SIDE) {
            throw new RasterError(buildError('SUI-IMAGE-SIZE', { path, actual: Math.max(width, height), limit: MAX_LOSSY_RASTER_SIDE, statePath: path }));
        }
        const context = pixelContext(width, height);
        if (context === null) throw new RasterError(buildError('SUI-IMAGE-DECODE', { path, reason: 'no 2D canvas is available', statePath: path }));
        context.drawImage(bitmap, 0, 0);
        return { type: header.type, width, height, pixels: context.getImageData(0, 0, width, height).data };
    } finally {
        bitmap.close();
    }
}

/**
 * Decodes a picture (`decodePicture`) and encodes it as a raster image in blocks, ready to be written at `options.path`.
 * A photo is lossy: a JPEG, or any picture over `MAX_RASTER_SIDE`, becomes `webp` blocks of 256 pixels unless
 * `options.lossy` says otherwise; a PNG, GIF or WebP up to `MAX_RASTER_SIDE` stays lossless. A lossy picture over
 * `MAX_RASTER_SIDE` in a browser that cannot encode WebP is `SUI-IMAGE-SIZE`
 */
export async function pictureToImage(picture: Blob, options: DecodePictureOptions = {}): Promise<RasterImage> {
    const decoded = await decodePicture(picture, options.path);
    const { compressor = streamCompressor, ...encode } = options;
    const lossy = encode.lossy ?? (decoded.type === 'jpeg' || Math.max(decoded.width, decoded.height) > MAX_RASTER_SIDE);
    return encodeImage(decoded.pixels, decoded.width, decoded.height, compressor, { ...encode, lossy });
}

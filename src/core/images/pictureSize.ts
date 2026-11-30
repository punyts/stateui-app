/** The picture types a browser decodes into a raster image, known by their magic numbers */
export type PictureType = 'png' | 'jpeg' | 'gif' | 'webp';

/** A picture's type and size as its header gives them, read before anything decodes it */
export interface PictureSize {
    type: PictureType;
    width: number;
    height: number;
}

const u16be = (bytes: Uint8Array, at: number): number => ((bytes[at] as number) << 8) | (bytes[at + 1] as number);
const u16le = (bytes: Uint8Array, at: number): number => (bytes[at] as number) | ((bytes[at + 1] as number) << 8);
const u24le = (bytes: Uint8Array, at: number): number => u16le(bytes, at) | ((bytes[at + 2] as number) << 16);
const u32be = (bytes: Uint8Array, at: number): number => u16be(bytes, at) * 65536 + u16be(bytes, at + 2);
const ascii = (bytes: Uint8Array, at: number, text: string): boolean => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The size of a JPEG from its first start-of-frame segment, walking the segments before it */
function jpegSize(bytes: Uint8Array): PictureSize | undefined {
    let at = 2;
    while (at + 9 < bytes.length) {
        if (bytes[at] !== 0xff) return undefined;
        const marker = bytes[at + 1] as number;
        if (marker === 0xff) {
            at += 1;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            at += 2;
            continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { type: 'jpeg', height: u16be(bytes, at + 5), width: u16be(bytes, at + 7) };
        }
        at += 2 + u16be(bytes, at + 2);
    }
    return undefined;
}

/** The size of a WebP from its first chunk: lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`) */
function webpSize(bytes: Uint8Array): PictureSize | undefined {
    if (bytes.length < 30) return undefined;
    if (ascii(bytes, 12, 'VP8 ')) {
        if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
        return { type: 'webp', width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
    }
    if (ascii(bytes, 12, 'VP8L')) {
        if (bytes[20] !== 0x2f) return undefined;
        const bits = u16le(bytes, 21) + u16le(bytes, 23) * 65536;
        return { type: 'webp', width: (bits & 0x3fff) + 1, height: (Math.floor(bits / 16384) & 0x3fff) + 1 };
    }
    if (ascii(bytes, 12, 'VP8X')) return { type: 'webp', width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
    return undefined;
}

/**
 * The type and size of a PNG, JPEG, GIF or WebP from its leading bytes, known by magic number and never by a claimed
 * type; undefined for any other bytes or a header cut short. Nothing is decoded, so a picture too large to be a raster
 * image is refused before a decoder allocates its pixels
 */
export function readPictureSize(bytes: Uint8Array): PictureSize | undefined {
    if (bytes.length >= 24 && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte) && ascii(bytes, 12, 'IHDR')) {
        return { type: 'png', width: u32be(bytes, 16), height: u32be(bytes, 20) };
    }
    if (bytes.length >= 10 && (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a'))) return { type: 'gif', width: u16le(bytes, 6), height: u16le(bytes, 8) };
    if (bytes.length >= 12 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return webpSize(bytes);
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(bytes);
    return undefined;
}

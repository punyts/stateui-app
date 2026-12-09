import { readAscii, spells, startsWith, viewOf } from './bytes.js';

/** What bytes are, by magic number alone */
export interface DetectedMedia {
    type: string;
}

export const MP4_TYPE = 'video/mp4';
export const M4A_TYPE = 'audio/mp4';
export const MOV_TYPE = 'video/quicktime';
export const WEBM_TYPE = 'video/webm';
export const MP3_TYPE = 'audio/mpeg';
export const PDF_TYPE = 'application/pdf';
export const GLB_TYPE = 'model/gltf-binary';
export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const DOC_TYPE = 'application/msword';
export const XLS_TYPE = 'application/vnd.ms-excel';
export const PPT_TYPE = 'application/vnd.ms-powerpoint';

const GLB_MAGIC: readonly number[] = [0x67, 0x6c, 0x54, 0x46];
const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_END = 0x06054b50;
const OLE_MAGIC: readonly number[] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Whether the four bytes at `at` are an MPEG-1, 2 or 2.5 layer III frame header with a known bitrate and sample rate */
export function isMp3Frame(bytes: Uint8Array, at = 0): boolean {
    if (at + 4 > bytes.length || bytes[at] !== 0xff || ((bytes[at + 1] as number) & 0xe0) !== 0xe0) return false;
    const second = bytes[at + 1] as number;
    const third = bytes[at + 2] as number;
    const version = (second >> 3) & 3;
    const layer = (second >> 1) & 3;
    const bitrate = third >> 4;
    const rate = (third >> 2) & 3;
    return version !== 1 && layer === 1 && bitrate !== 0 && bitrate !== 15 && rate !== 3;
}

/** The entry names of a ZIP from its central directory, or from its local file headers when that is missing */
function zipNames(bytes: Uint8Array): string[] {
    const view = viewOf(bytes);
    const decoder = new TextDecoder('utf-8');
    const names: string[] = [];
    const earliest = Math.max(0, bytes.length - 22 - 0xffff);
    for (let offset = bytes.length - 22; offset >= earliest; offset--) {
        if (view.getUint32(offset, true) !== ZIP_END) continue;
        const count = view.getUint16(offset + 10, true);
        let cursor = view.getUint32(offset + 16, true);
        for (let index = 0; index < count; index++) {
            if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== ZIP_CENTRAL) break;
            const nameLength = view.getUint16(cursor + 28, true);
            const end = cursor + 46 + nameLength;
            if (end > bytes.length) break;
            names.push(decoder.decode(bytes.subarray(cursor + 46, end)));
            cursor = end + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
        }
        if (names.length > 0) return names;
        break;
    }
    let cursor = 0;
    while (cursor + 30 <= bytes.length && view.getUint32(cursor, true) === ZIP_LOCAL) {
        const flags = view.getUint16(cursor + 6, true);
        const compressed = view.getUint32(cursor + 18, true);
        const nameLength = view.getUint16(cursor + 26, true);
        const extraLength = view.getUint16(cursor + 28, true);
        if (cursor + 30 + nameLength > bytes.length) break;
        names.push(decoder.decode(bytes.subarray(cursor + 30, cursor + 30 + nameLength)));
        // a data descriptor (flag bit 3) leaves the size unknown here, so the walk stops
        if ((flags & 8) !== 0) break;
        cursor += 30 + nameLength + extraLength + compressed;
    }
    return names;
}

function officeZipType(bytes: Uint8Array): string | undefined {
    const names = zipNames(bytes);
    if (!names.includes('[Content_Types].xml')) return undefined;
    if (names.some((name) => name.startsWith('word/'))) return DOCX_TYPE;
    if (names.some((name) => name.startsWith('xl/'))) return XLSX_TYPE;
    if (names.some((name) => name.startsWith('ppt/'))) return PPTX_TYPE;
    return undefined;
}

/** The type of a legacy Office file from the stream names in the first sector of its compound file directory */
function oleType(bytes: Uint8Array): string | undefined {
    if (bytes.length < 512) return undefined;
    const view = viewOf(bytes);
    const shift = view.getUint16(30, true);
    if (shift !== 9 && shift !== 12) return undefined;
    const sector = 1 << shift;
    const first = view.getUint32(48, true);
    const start = (first + 1) * sector;
    if (start + sector > bytes.length) return undefined;
    const names = new Set<string>();
    for (let entry = start; entry + 128 <= start + sector; entry += 128) {
        const length = view.getUint16(entry + 64, true);
        if (length < 2 || length > 64) continue;
        let name = '';
        for (let at = entry; at < entry + length - 2; at += 2) name += String.fromCharCode(view.getUint16(at, true));
        names.add(name);
    }
    if (names.has('WordDocument')) return DOC_TYPE;
    if (names.has('Workbook') || names.has('Book')) return XLS_TYPE;
    if (names.has('PowerPoint Document')) return PPT_TYPE;
    return undefined;
}

function webmDocType(bytes: Uint8Array): boolean {
    const head = bytes.subarray(0, 64);
    for (let offset = 4; offset + 7 <= head.length; offset++) {
        if (head[offset] !== 0x42 || head[offset + 1] !== 0x82) continue;
        // the DocType element (0x4282), its size (a variable-length integer) and the name
        const lead = head[offset + 2] as number;
        const length = Math.clz32(lead) - 23;
        if (length < 1 || length > 8) continue;
        let size = lead & (0xff >> length);
        for (let index = 1; index < length; index++) size = size * 256 + (head[offset + 2 + index] ?? 0);
        if (size >= 4 && spells(head, 'webm', offset + 2 + length)) return true;
    }
    return false;
}

/**
 * What the bytes are by magic number: MP4 and MOV, WebM, MP3, PDF, GLB 2, Word, Excel and PowerPoint (OOXML and the
 * legacy compound file when its streams say which), and PNG, JPEG, GIF and WebP. Anything else is `undefined`
 */
export function detectMedia(bytes: Uint8Array): DetectedMedia | undefined {
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: 'image/png' };
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { type: 'image/jpeg' };
    if (spells(bytes, 'GIF87a') || spells(bytes, 'GIF89a')) return { type: 'image/gif' };
    if (spells(bytes, 'RIFF') && spells(bytes, 'WEBP', 8)) return { type: 'image/webp' };
    if (spells(bytes, '%PDF-')) return { type: PDF_TYPE };
    if (startsWith(bytes, GLB_MAGIC)) {
        if (bytes.length >= 12 && viewOf(bytes).getUint32(4, true) === 2 && viewOf(bytes).getUint32(8, true) === bytes.length) return { type: GLB_TYPE };
        return undefined;
    }
    if (bytes.length >= 12 && spells(bytes, 'ftyp', 4)) {
        const size = viewOf(bytes).getUint32(0);
        if (size < 16 || size > 4096) return undefined;
        const brand = readAscii(bytes, 8, 4);
        if (brand === 'qt  ') return { type: MOV_TYPE };
        if (brand === 'M4A ' || brand === 'M4B ') return { type: M4A_TYPE };
        return { type: MP4_TYPE };
    }
    if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return webmDocType(bytes) ? { type: WEBM_TYPE } : undefined;
    if ((spells(bytes, 'ID3') && [2, 3, 4].includes(bytes[3] ?? 0)) || isMp3Frame(bytes)) return { type: MP3_TYPE };
    if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
        const type = officeZipType(bytes);
        return type === undefined ? undefined : { type };
    }
    if (startsWith(bytes, OLE_MAGIC)) {
        const type = oleType(bytes);
        return type === undefined ? undefined : { type };
    }
    return undefined;
}

/** Whether the type is media in time (segments start at seconds) rather than in order (segments start at bytes) */
export function isTimeMediaType(type: string): boolean {
    return type.startsWith('video/') || type.startsWith('audio/');
}

import { fromBase64Url, toBase64Url } from '../images/base64url.js';
import { concat } from './bytes.js';
import { MAX_MEDIA_BYTES, mediaFail } from './types.js';
import type { ByteReference, MediaParts, MediaRecord, MediaRecordSegment } from './types.js';

/** The base64url text of the bytes, with no padding */
export function base64UrlEncode(bytes: Uint8Array): string {
    return toBase64Url(bytes);
}

/** The bytes of base64url text with no padding, or `undefined` when the text is not that */
export function base64UrlDecode(text: string): Uint8Array | undefined {
    return fromBase64Url(text);
}

/** The key of the segment at `index`: `s0`, `s1`, … */
export function segmentKey(index: number): string {
    return `s${index}`;
}

const SEGMENT_KEY = /^s(0|[1-9][0-9]*)$/;

/** The index of a segment key (`s12` is 12), or `undefined` when the key is not one */
export function segmentIndex(key: string): number | undefined {
    return SEGMENT_KEY.test(key) ? Number(key.slice(1)) : undefined;
}

/** The segment keys of a record's `segments` in their order (`s0`, `s1`, … by number); other keys are left out */
export function segmentKeys(segments: Readonly<Record<string, unknown>>): string[] {
    return Object.keys(segments)
        .filter((key) => SEGMENT_KEY.test(key))
        .sort((left, right) => Number(left.slice(1)) - Number(right.slice(1)));
}

/** The media record of the parts, with the bytes as base64url text; `size` is the size of the original bytes */
export function mediaRecordOf(parts: MediaParts, size: number): MediaRecord {
    const segments: Record<string, MediaRecordSegment> = {};
    parts.segments.forEach((segment, index) => {
        segments[segmentKey(index)] = { at: segment.at, bytes: base64UrlEncode(segment.bytes) };
    });
    return {
        type: parts.type,
        codec: parts.codec,
        size,
        ...(parts.duration === undefined ? {} : { duration: parts.duration }),
        ...(parts.width === undefined ? {} : { width: parts.width }),
        ...(parts.height === undefined ? {} : { height: parts.height }),
        ...(parts.init === undefined ? {} : { init: base64UrlEncode(parts.init) }),
        segments
    };
}

/** Whether the value is a byte reference the node writes in place of a large string */
export function isByteReference(value: unknown): value is ByteReference {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const reference = value as Record<string, unknown>;
    return (
        typeof reference['@bytes'] === 'string' &&
        typeof reference.size === 'number' &&
        Number.isSafeInteger(reference.size) &&
        reference.size >= 0 &&
        (reference.prefix === undefined || typeof reference.prefix === 'string')
    );
}

function isBytes(value: unknown): boolean {
    return typeof value === 'string' || isByteReference(value);
}

function isOptionalNumber(value: unknown): boolean {
    return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

/** Whether the value has the shape of a media record; other keys (a playhead, markers) are allowed beside it */
export function isMediaRecord(value: unknown): value is MediaRecord {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    if (typeof record.type !== 'string' || typeof record.codec !== 'string') return false;
    if (typeof record.size !== 'number' || !Number.isSafeInteger(record.size) || record.size < 0) return false;
    if (!isOptionalNumber(record.duration) || !isOptionalNumber(record.width) || !isOptionalNumber(record.height)) return false;
    if (record.live !== undefined && typeof record.live !== 'boolean') return false;
    if (record.name !== undefined && typeof record.name !== 'string') return false;
    if (record.init !== undefined && !isBytes(record.init)) return false;
    const segments = record.segments;
    if (typeof segments !== 'object' || segments === null || Array.isArray(segments)) return false;
    for (const [key, segment] of Object.entries(segments)) {
        if (!SEGMENT_KEY.test(key) || typeof segment !== 'object' || segment === null) return false;
        const { at, bytes } = segment as Record<string, unknown>;
        if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || !isBytes(bytes)) return false;
    }
    return true;
}

function decodeValue(value: string | ByteReference, path: string): Uint8Array {
    if (typeof value !== 'string') mediaFail('SUI-MEDIA-SHAPE', { path, reason: 'the bytes are a reference the node has not read' });
    return base64UrlDecode(value) ?? mediaFail('SUI-MEDIA-SHAPE', { path, reason: 'the bytes are not base64url' });
}

/** The bytes of a record's `init` and segments joined in key order (`s0`, `s1`, …): the whole file for order media */
export function joinSegments(record: MediaRecord): Uint8Array {
    const parts: Uint8Array[] = [];
    if (record.init !== undefined) parts.push(decodeValue(record.init, 'init'));
    for (const key of segmentKeys(record.segments)) parts.push(decodeValue((record.segments[key] as MediaRecordSegment).bytes, `segments.${key}`));
    return concat(parts);
}

import type { JsonValue } from '../types.js';

/**
 * Stored media as state (docs/design/statenet-media.md, "Stored media are streams"): a record that points at the bytes
 * in the owner's stream store by their hash, never the bytes. The server writes records; a reader reads a stream by the
 * state path of the record that holds it, never by its hash
 */

/** The `source` of a stored stream: `sha256:` and the 64 lower-case hex characters of the bytes' hash */
export const STREAM_SOURCE_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** A media type such as `image/png` or `application/vnd.ms-excel` */
const MEDIA_TYPE = /^[a-z]+\/[a-z0-9][a-z0-9.+-]*$/;

/** The longest media type of a record, in characters */
export const MAX_RECORD_TYPE_LENGTH = 127;

/** The longest `name` of a record, in characters */
export const MAX_RECORD_NAME_LENGTH = 255;

/** The keys a stream record may hold */
const STREAM_KEYS = ['type', 'size', 'source', 'name', 'duration', 'width', 'height'];

/** The types a text upload is imported as: the server keeps the text as state (`content`) and no stream */
export const IMPORTED_TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json'] as const;

/** The keys an imported text record may hold */
const IMPORTED_KEYS = ['type', 'size', 'name', 'content'];

/** A stored stream as state holds it */
export interface StreamRecord {
    type: string;
    size: number;
    source: string;
    name?: string;
    duration?: number;
    width?: number;
    height?: number;
}

/** A text upload imported as state: its text (CSV as records, Markdown as paragraphs, JSON as it is) in `content` */
export interface ImportedTextRecord {
    type: (typeof IMPORTED_TEXT_TYPES)[number];
    size: number;
    name?: string;
    content: JsonValue;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSize(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isName(value: unknown): boolean {
    return value === undefined || (typeof value === 'string' && value.length <= MAX_RECORD_NAME_LENGTH);
}

function isMeasure(value: unknown): boolean {
    return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

/** True when the value is a media type of the form `type/subtype`, lower case */
export function isMediaType(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_RECORD_TYPE_LENGTH && MEDIA_TYPE.test(value);
}

/**
 * True when the value is a stream record: `{ type, size, source }` with `source` of `STREAM_SOURCE_PATTERN`, and
 * optionally `name`, `duration`, `width` and `height`; no other key
 */
export function isStreamRecord(value: unknown): value is StreamRecord {
    if (!isObject(value) || Object.keys(value).some((key) => !STREAM_KEYS.includes(key))) return false;
    return (
        isMediaType(value['type']) &&
        isSize(value['size']) &&
        typeof value['source'] === 'string' &&
        STREAM_SOURCE_PATTERN.test(value['source']) &&
        isName(value['name']) &&
        isMeasure(value['duration']) &&
        isMeasure(value['width']) &&
        isMeasure(value['height'])
    );
}

/** True when the value is an imported text record: `{ type, size, content }` of a text type, optionally `name`; no `source` */
export function isImportedTextRecord(value: unknown): value is ImportedTextRecord {
    if (!isObject(value) || Object.keys(value).some((key) => !IMPORTED_KEYS.includes(key))) return false;
    return (
        typeof value['type'] === 'string' &&
        (IMPORTED_TEXT_TYPES as readonly string[]).includes(value['type']) &&
        isSize(value['size']) &&
        isName(value['name']) &&
        'content' in value &&
        value['content'] !== undefined
    );
}

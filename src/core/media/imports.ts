import type { JsonValue } from '../types.js';

/**
 * Text uploads as state (docs/design/statenet-media.md): a text file (plain text, Markdown, CSV, JSON) is not media;
 * the server imports its text as state (`content`) and keeps no bytes
 */

/** A media type such as `image/png` or `application/vnd.ms-excel` */
const MEDIA_TYPE = /^[a-z]+\/[a-z0-9][a-z0-9.+-]*$/;

/** The longest media type of a record, in characters */
export const MAX_RECORD_TYPE_LENGTH = 127;

/** The longest `name` of a record, in characters */
export const MAX_RECORD_NAME_LENGTH = 255;

/** The types a text upload is imported as: the server keeps the text as state (`content`) and no bytes */
export const IMPORTED_TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json'] as const;

/** The keys an imported text record may hold */
const IMPORTED_KEYS = ['type', 'size', 'name', 'content'];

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

/** True when the value is a media type of the form `type/subtype`, lower case */
export function isMediaType(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_RECORD_TYPE_LENGTH && MEDIA_TYPE.test(value);
}

/** True when the value is an imported text record: `{ type, size, content }` of a text type, optionally `name` */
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

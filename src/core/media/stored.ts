import { segmentKeys } from './record.js';
import type { MediaRecord } from './types.js';

/** The types of the app's files that are pictures: what a `paintField` background, a `drawImage` file and a rich text picture may be */
export const IMAGE_FILE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** The codes an upload or a read rejects with (the runtime's `TRANSFER_ERROR_CODES`) */
export const MEDIA_ERROR_CODES: readonly string[] = ['too_large', 'unsupported_type', 'quota', 'not_found', 'unauthorized', 'refused', 'offline', 'cancelled', 'internal'];

/** The code of a rejected upload or read: the error's own `code` when it is one the runtime names, else `internal` */
export function mediaErrorCode(error: unknown): string {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
    return typeof code === 'string' && MEDIA_ERROR_CODES.includes(code) ? code : 'internal';
}

/** The first characters of a segment's text that `mediaIdentity` takes */
const IDENTITY_TEXT = 24;

/**
 * A short key that changes when a record is replaced: its size, its segment count and the hash of its first byte
 * reference or the first characters of its first bytes. Caches key on `<path>#<identity>`; it holds no `#`
 */
export function mediaIdentity(record: Readonly<MediaRecord>): string {
    const keys = segmentKeys(record.segments);
    const first = keys.length === 0 ? record.init : record.segments[keys[0] as string]?.bytes;
    const mark = first === undefined ? '' : typeof first === 'string' ? first.slice(0, IDENTITY_TEXT) : first['@bytes'];
    return `${record.size}.${keys.length}.${mark}`;
}

/** A record and its bytes, joined: `init` then the segments in order */
export interface StoredMedia {
    readonly record: Readonly<MediaRecord>;
    readonly data: ArrayBuffer;
}

/** Reads the record at a resolved state path and its bytes; rejects with an object whose `code` names the failure */
export type ReadStoredMedia = (path: string, signal: AbortSignal) => Promise<StoredMedia>;

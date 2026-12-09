import { buildError } from '../errors/buildError.js';
import type { ErrorCode } from '../errors/catalog.js';
import type { BuildError, ErrorDetails } from '../errors/types.js';

/** No segment (or `init`) holds more raw bytes than this, so each fits in a 4 MiB frame with room to spare */
export const MAX_SEGMENT_BYTES = 2 * 1024 * 1024;

/** The size of one segment of order media (documents, models, images) */
export const ORDER_SEGMENT_BYTES = 1024 * 1024;

/** The most bytes one media record holds */
export const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

/** The shortest a time segment aims to be, in seconds */
export const MIN_SEGMENT_SECONDS = 2;

/** The longest a time segment aims to be, in seconds, unless its key frames are further apart */
export const MAX_SEGMENT_SECONDS = 6;

/** One piece of media: its start (seconds for time media, a byte offset for order media) and its raw bytes */
export interface MediaSegment {
    at: number;
    bytes: Uint8Array;
}

/** Media split into segments, before its bytes become base64url text */
export interface MediaParts {
    type: string;
    codec: string;
    duration?: number;
    width?: number;
    height?: number;
    init?: Uint8Array;
    segments: MediaSegment[];
}

/** How the node writes a large string value: a reference to bytes it keeps, with their size */
export interface ByteReference {
    '@bytes': string;
    size: number;
    prefix?: string;
}

/** One segment of a media record as state */
export interface MediaRecordSegment {
    at: number;
    bytes: string | ByteReference;
}

/**
 * A media record as state (docs/design/statenet-media.md, "Every byte is state"). `live` is true while a publisher
 * still appends segments; once it is false (or absent) the record is a recording. `name` is the file name an upload
 * or a recording gives it, for people to read
 */
export interface MediaRecord {
    type: string;
    codec: string;
    size: number;
    name?: string;
    live?: boolean;
    duration?: number;
    width?: number;
    height?: number;
    init?: string | ByteReference;
    segments: Record<string, MediaRecordSegment>;
}

/** A failure to make media from bytes, carrying the catalog error (names and numbers, never bytes) */
export class MediaError extends Error {
    readonly error: BuildError;

    constructor(error: BuildError) {
        super(error.message);
        this.name = 'MediaError';
        this.error = error;
    }

    get code(): string {
        return this.error.code;
    }
}

/** Throws a `MediaError` for the code */
export function mediaFail(code: ErrorCode, details: ErrorDetails): never {
    throw new MediaError(buildError(code, details));
}

/** A number of seconds rounded to microseconds, so sums of ticks read cleanly */
export function seconds(ticks: number, timescale: number): number {
    return Math.round((ticks / timescale) * 1e6) / 1e6;
}

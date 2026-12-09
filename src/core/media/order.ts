import { ORDER_SEGMENT_BYTES } from './types.js';
import type { MediaParts, MediaSegment } from './types.js';

/** Splits bytes read in order (a document, a model, an image) into 1 MiB segments whose `at` is their byte offset */
export function splitOrder(bytes: Uint8Array, type: string): MediaParts {
    const segments: MediaSegment[] = [];
    for (let at = 0; at < bytes.length; at += ORDER_SEGMENT_BYTES) segments.push({ at, bytes: bytes.subarray(at, at + ORDER_SEGMENT_BYTES) });
    return { type, codec: '', segments };
}

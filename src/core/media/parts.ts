import { M4A_TYPE, MOV_TYPE, MP3_TYPE, MP4_TYPE, WEBM_TYPE, detectMedia } from './detect.js';
import { remuxMp4 } from './mp4.js';
import { splitMp3 } from './mp3.js';
import { splitOrder } from './order.js';
import { mediaRecordOf } from './record.js';
import { MAX_MEDIA_BYTES, mediaFail } from './types.js';
import type { MediaParts, MediaRecord } from './types.js';
import { splitWebm } from './webm.js';

// The parsers an upload goes through, apart from the record helpers (record.ts) so a reader of records (the runtime's
// core package) does not carry them

/**
 * Splits an upload's bytes into media parts, keeping the raw bytes: detected by magic number, then remuxed (MP4, MOV),
 * split by cluster (WebM), by frame (MP3) or by size (documents, models, images). Bytes over `limit` (100 MiB) are
 * refused before anything is read, and so are bytes of no known type
 */
export function mediaPartsOf(bytes: Uint8Array, limit: number = MAX_MEDIA_BYTES): MediaParts {
    if (bytes.byteLength > limit) mediaFail('SUI-MEDIA-SIZE', { actual: bytes.byteLength, limit });
    const detected = detectMedia(bytes) ?? mediaFail('SUI-MEDIA-TYPE', { reason: 'its bytes match no type that is taken' });
    try {
        switch (detected.type) {
            case MP4_TYPE:
            case M4A_TYPE:
            case MOV_TYPE:
                return remuxMp4(bytes);
            case WEBM_TYPE:
                return splitWebm(bytes);
            case MP3_TYPE:
                return splitMp3(bytes);
            default:
                return splitOrder(bytes, detected.type);
        }
    }
    catch (error) {
        //a read past the end of a truncated or forged file
        if (error instanceof RangeError) mediaFail('SUI-MEDIA-PARSE', { name: detected.type, reason: 'it ends inside a box or frame' });
        throw error;
    }
}

/** The media record of an upload's bytes: `mediaPartsOf`, with the bytes as base64url text */
export function toMediaRecord(bytes: Uint8Array, limit: number = MAX_MEDIA_BYTES): MediaRecord {
    return mediaRecordOf(mediaPartsOf(bytes, limit), bytes.byteLength);
}

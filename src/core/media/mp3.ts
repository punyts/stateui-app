import { concat, spells } from './bytes.js';
import { isMp3Frame } from './detect.js';
import { MAX_SEGMENT_BYTES, ORDER_SEGMENT_BYTES, mediaFail } from './types.js';
import type { MediaParts, MediaSegment } from './types.js';

/** Layer III bitrates in kbit/s by bitrate index, for MPEG-1 and for MPEG-2 and 2.5 */
const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** Sample rates by version bits (MPEG-2.5, reserved, MPEG-2, MPEG-1) and rate index */
const SAMPLE_RATES: readonly (readonly number[])[] = [[11025, 12000, 8000], [], [22050, 24000, 16000], [44100, 48000, 32000]];

/** One frame: its length in bytes, and its samples and sample rate */
interface Frame {
    length: number;
    samples: number;
    rate: number;
}

function readFrame(bytes: Uint8Array, at: number): Frame | undefined {
    if (!isMp3Frame(bytes, at)) return undefined;
    const version = ((bytes[at + 1] as number) >> 3) & 3;
    const third = bytes[at + 2] as number;
    const mpeg1 = version === 3;
    const bitrate = (mpeg1 ? MPEG1_BITRATES : MPEG2_BITRATES)[third >> 4] as number;
    const rate = (SAMPLE_RATES[version] as readonly number[])[(third >> 2) & 3] as number;
    const padding = (third >> 1) & 1;
    const length = Math.floor(((mpeg1 ? 144 : 72) * bitrate * 1000) / rate) + padding;
    return { length, samples: mpeg1 ? 1152 : 576, rate };
}

function round(value: number): number {
    return Math.round(value * 1e6) / 1e6;
}

/**
 * Splits an MP3 into segments of whole frames, about 1 MiB each and never over 2 MiB, after skipping an ID3v2 tag.
 * Bytes between frames that are not a frame (an ID3v1 tag, padding) are left out. `at` and the duration are in
 * seconds from the frame headers
 */
export function splitMp3(bytes: Uint8Array): MediaParts {
    let at = 0;
    if (spells(bytes, 'ID3') && bytes.length >= 10) {
        const size = (((bytes[6] as number) & 0x7f) << 21) | (((bytes[7] as number) & 0x7f) << 14) | (((bytes[8] as number) & 0x7f) << 7) | ((bytes[9] as number) & 0x7f);
        at = 10 + size + (((bytes[5] as number) & 0x10) !== 0 ? 10 : 0);
    }
    const segments: MediaSegment[] = [];
    let frames: Uint8Array[] = [];
    let pending = 0;
    let start = 0;
    let time = 0;
    const flush = (): void => {
        if (frames.length === 0) return;
        segments.push({ at: round(start), bytes: concat(frames) });
        frames = [];
        pending = 0;
    };
    while (at + 4 <= bytes.length) {
        const frame = readFrame(bytes, at);
        if (frame === undefined || at + frame.length > bytes.length) {
            at++;
            continue;
        }
        if (pending + frame.length > ORDER_SEGMENT_BYTES) flush();
        if (frames.length === 0) start = time;
        frames.push(bytes.subarray(at, at + frame.length));
        pending += frame.length;
        time += frame.samples / frame.rate;
        at += frame.length;
    }
    flush();
    if (segments.length === 0) mediaFail('SUI-MEDIA-PARSE', { name: 'MP3', reason: 'no audio frame was found' });
    for (const segment of segments) {
        if (segment.bytes.length > MAX_SEGMENT_BYTES) mediaFail('SUI-MEDIA-SEGMENT', { name: 'MP3', actual: segment.bytes.length, limit: MAX_SEGMENT_BYTES });
    }
    return { type: 'audio/mpeg', codec: 'mp3', duration: round(time), segments };
}

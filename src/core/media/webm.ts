import { concat, groupSpans, readAscii, viewOf } from './bytes.js';
import { MAX_SEGMENT_BYTES, mediaFail } from './types.js';
import type { MediaParts, MediaSegment } from './types.js';

const NAME = 'WebM';

const EBML = 0x1a45dfa3;
const DOC_TYPE = 0x4282;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_TYPE = 0x83;
const CODEC_ID = 0x86;
const VIDEO = 0xe0;
const PIXEL_WIDTH = 0xb0;
const PIXEL_HEIGHT = 0xba;
const CLUSTER = 0x1f43b675;
const TIMECODE = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const CUES = 0x1c53bb6b;
const VOID = 0xec;
const CRC32 = 0xbf;

/** The Segment's size as "unknown", so a player reads its children as they come */
const UNKNOWN_SEGMENT_SIZE = Uint8Array.of(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff);
const SEGMENT_ID = Uint8Array.of(0x18, 0x53, 0x80, 0x67);

/** Children of a Segment; one of them ends a Cluster of unknown size */
const TOP_LEVEL = new Set([SEEK_HEAD, INFO, TRACKS, CLUSTER, CUES, 0x1254c367, 0x1043a770, 0x1941a469, EBML, SEGMENT]);
/** Children of a Segment the initialization segment leaves out: their offsets no longer hold */
const DROPPED = new Set([SEEK_HEAD, CUES, VOID, CRC32]);

/** The codec strings of the WebM codec IDs taken without transcoding */
const CODECS: Readonly<Record<string, string>> = {
    V_VP8: 'vp8',
    V_VP9: 'vp9',
    V_AV1: 'av01.0.08M.08',
    A_OPUS: 'opus',
    A_VORBIS: 'vorbis'
};

function parseFail(reason: string): never {
    mediaFail('SUI-MEDIA-PARSE', { name: NAME, reason });
}

/** An element header: its ID, its data size (`undefined` when unknown) and where its data starts */
interface Header {
    id: number;
    size: number | undefined;
    data: number;
}

/** The header at `at`, or `undefined` when the bytes end before it does */
function readHeader(bytes: Uint8Array, at: number): Header | undefined {
    const first = bytes[at];
    if (first === undefined) return undefined;
    const idLength = Math.clz32(first) - 23;
    if (idLength < 1 || idLength > 4) parseFail('an element ID is not valid');
    if (at + idLength >= bytes.length) return undefined;
    let id = 0;
    for (let index = 0; index < idLength; index++) id = id * 256 + (bytes[at + index] as number);
    const sizeAt = at + idLength;
    const lead = bytes[sizeAt] as number;
    const sizeLength = Math.clz32(lead) - 23;
    if (sizeLength < 1 || sizeLength > 8) parseFail('an element size is not valid');
    if (sizeAt + sizeLength > bytes.length) return undefined;
    let size = lead & (0xff >> sizeLength);
    let unknown = size === 0xff >> sizeLength;
    for (let index = 1; index < sizeLength; index++) {
        const value = bytes[sizeAt + index] as number;
        size = size * 256 + value;
        unknown = unknown && value === 0xff;
    }
    if (!unknown && size > Number.MAX_SAFE_INTEGER) parseFail('an element is too large');
    return { id, size: unknown ? undefined : size, data: sizeAt + sizeLength };
}

function readUint(bytes: Uint8Array, start: number, end: number): number {
    let value = 0;
    for (let at = start; at < end; at++) value = value * 256 + (bytes[at] as number);
    return value;
}

/** The children of a master element of known size, all of which must fit */
function* children(bytes: Uint8Array, start: number, end: number): Generator<Header & { end: number }> {
    let at = start;
    while (at < end) {
        const header = readHeader(bytes, at);
        if (header === undefined || header.size === undefined || header.data + header.size > end) parseFail('an element does not fit its parent');
        const childEnd = header.data + header.size;
        yield { ...header, end: childEnd };
        at = childEnd;
    }
}

/** What the elements before the first Cluster say, and the initialization segment made from them */
interface Prelude {
    init: Uint8Array;
    next: number;
    end: number;
    scale: number;
    duration?: number;
    type: string;
    codec: string;
    width?: number;
    height?: number;
}

interface TrackInfo {
    video: boolean;
    codec: string;
    width?: number;
    height?: number;
}

function readTracks(bytes: Uint8Array, start: number, end: number): TrackInfo[] {
    const tracks: TrackInfo[] = [];
    for (const entry of children(bytes, start, end)) {
        if (entry.id !== TRACK_ENTRY) continue;
        let type = 0;
        let codecId = '';
        let width: number | undefined;
        let height: number | undefined;
        for (const item of children(bytes, entry.data, entry.end)) {
            if (item.id === TRACK_TYPE) type = readUint(bytes, item.data, item.end);
            else if (item.id === CODEC_ID) codecId = readAscii(bytes, item.data, item.end - item.data).replace(/\0+$/, '');
            else if (item.id === VIDEO) {
                for (const field of children(bytes, item.data, item.end)) {
                    if (field.id === PIXEL_WIDTH) width = readUint(bytes, field.data, field.end);
                    if (field.id === PIXEL_HEIGHT) height = readUint(bytes, field.data, field.end);
                }
            }
        }
        if (type !== 1 && type !== 2) continue;
        const codec = CODECS[codecId] ?? mediaFail('SUI-MEDIA-CODEC', { name: tracks.length + 1, target: codecId || 'none' });
        const track: TrackInfo = { video: type === 1, codec };
        if (width !== undefined) track.width = width;
        if (height !== undefined) track.height = height;
        tracks.push(track);
    }
    return tracks;
}

/** Reads the EBML header and the Segment's children up to its first Cluster; `undefined` when more bytes are needed */
function readPrelude(bytes: Uint8Array, final: boolean): Prelude | undefined {
    const more = (): undefined => (final ? parseFail('the file ends before its first Cluster') : undefined);
    const ebml = readHeader(bytes, 0);
    if (ebml === undefined) return more();
    if (ebml.id !== EBML || ebml.size === undefined) parseFail('the file does not start with an EBML header');
    const ebmlEnd = ebml.data + ebml.size;
    if (ebmlEnd > bytes.length) return more();
    let docType = '';
    for (const item of children(bytes, ebml.data, ebmlEnd)) if (item.id === DOC_TYPE) docType = readAscii(bytes, item.data, item.end - item.data).replace(/\0+$/, '');
    if (docType !== 'webm') parseFail('the document type is not webm');

    const segment = readHeader(bytes, ebmlEnd);
    if (segment === undefined) return more();
    if (segment.id !== SEGMENT) parseFail('the EBML header is not followed by a Segment');
    const end = segment.size === undefined ? Infinity : segment.data + segment.size;

    const kept: Uint8Array[] = [];
    let scale = 1_000_000;
    let duration: number | undefined;
    let tracks: TrackInfo[] | undefined;
    let at = segment.data;
    while (at < end) {
        if (at >= bytes.length) {
            if (!final) return undefined;
            break;
        }
        const header = readHeader(bytes, at);
        if (header === undefined) return more();
        if (header.id === CLUSTER) break;
        if (header.size === undefined) parseFail('an element before the first Cluster has an unknown size');
        const elementEnd = header.data + header.size;
        if (elementEnd > bytes.length) return more();
        if (header.id === INFO) {
            for (const item of children(bytes, header.data, elementEnd)) {
                if (item.id === TIMECODE_SCALE) scale = readUint(bytes, item.data, item.end);
                if (item.id === DURATION) {
                    const length = item.end - item.data;
                    if (length === 4) duration = viewOf(bytes).getFloat32(item.data);
                    else if (length === 8) duration = viewOf(bytes).getFloat64(item.data);
                }
            }
        } else if (header.id === TRACKS) {
            tracks = readTracks(bytes, header.data, elementEnd);
        }
        if (!DROPPED.has(header.id)) kept.push(bytes.subarray(at, elementEnd));
        at = elementEnd;
    }
    if (tracks === undefined || tracks.length === 0) parseFail('the Segment has no video or audio track');
    if (scale <= 0) parseFail('the timecode scale is 0');

    const video = tracks.find((track) => track.video);
    const prelude: Prelude = {
        init: concat([bytes.subarray(0, ebmlEnd), SEGMENT_ID, UNKNOWN_SEGMENT_SIZE, ...kept]),
        next: at,
        end,
        scale,
        type: video ? 'video/webm' : 'audio/webm',
        codec: tracks.map((track) => track.codec).join(',')
    };
    if (duration !== undefined && duration > 0) prelude.duration = roundSeconds((duration * scale) / 1e9);
    if (video?.width !== undefined) prelude.width = video.width;
    if (video?.height !== undefined) prelude.height = video.height;
    return prelude;
}

function roundSeconds(value: number): number {
    return Math.round(value * 1e6) / 1e6;
}

/** A Cluster: where it starts and ends, its timecode and the latest block time in it (in timecode ticks) */
interface ClusterSpan {
    start: number;
    end: number;
    timecode: number;
    last: number;
}

function blockTime(bytes: Uint8Array, start: number, end: number): number | undefined {
    const lead = bytes[start];
    if (lead === undefined) return undefined;
    const length = Math.clz32(lead) - 23;
    if (length < 1 || length > 8 || start + length + 2 > end) return undefined;
    return viewOf(bytes).getInt16(start + length);
}

/**
 * The Cluster at `at`, or `undefined` when more bytes are needed. A Cluster of unknown size ends where the next
 * top-level element starts, or where the bytes end when `final`
 */
function readCluster(bytes: Uint8Array, at: number, limit: number, final: boolean): ClusterSpan | undefined {
    const header = readHeader(bytes, at);
    if (header === undefined) return final ? parseFail('the file ends inside a Cluster') : undefined;
    const known = header.size !== undefined;
    const end = header.size === undefined ? limit : header.data + header.size;
    if (known && end > bytes.length) return final ? parseFail('the file ends inside a Cluster') : undefined;
    let timecode: number | undefined;
    let last = 0;
    let cursor = header.data;
    while (cursor < end) {
        if (cursor >= bytes.length) {
            if (!final) return undefined;
            break;
        }
        const item = readHeader(bytes, cursor);
        if (item === undefined) return final ? parseFail('the file ends inside a Cluster') : undefined;
        if (!known && TOP_LEVEL.has(item.id)) break;
        if (item.size === undefined) parseFail('an element in a Cluster has an unknown size');
        const itemEnd = item.data + item.size;
        if (itemEnd > bytes.length) return final ? parseFail('the file ends inside a Cluster') : undefined;
        if (item.id === TIMECODE) timecode = readUint(bytes, item.data, itemEnd);
        else if (item.id === SIMPLE_BLOCK) last = Math.max(last, blockTime(bytes, item.data, itemEnd) ?? 0);
        else if (item.id === BLOCK_GROUP) {
            for (const part of children(bytes, item.data, itemEnd)) if (part.id === BLOCK) last = Math.max(last, blockTime(bytes, part.data, part.end) ?? 0);
        }
        cursor = itemEnd;
    }
    if (!known && !final && cursor >= bytes.length) return undefined;
    if (timecode === undefined) parseFail('a Cluster has no Timecode');
    return { start: at, end: known ? end : cursor, timecode, last: timecode + last };
}

/**
 * Splits a WebM into an initialization segment (the EBML header and the Segment's children before its first Cluster,
 * the Segment's size made unknown, SeekHead and Cues left out) and segments of whole Clusters, 2 to 6 seconds and at
 * most 2 MiB each. Clusters of unknown size, as `MediaRecorder` writes them, end at the next top-level element. VP8,
 * VP9, AV1, Opus and Vorbis are taken; other codecs are refused
 */
export function splitWebm(bytes: Uint8Array): MediaParts {
    const prelude = readPrelude(bytes, true) as Prelude;
    const limit = Math.min(bytes.length, prelude.end);
    const clusters: ClusterSpan[] = [];
    let at = prelude.next;
    while (at < limit) {
        const header = readHeader(bytes, at) ?? parseFail('the file ends inside an element');
        if (header.id === CLUSTER) {
            const cluster = readCluster(bytes, at, limit, true) as ClusterSpan;
            clusters.push(cluster);
            at = cluster.end;
        } else {
            if (header.size === undefined) parseFail('an element after the first Cluster has an unknown size');
            at = Math.min(header.data + header.size, limit);
        }
    }
    const scale = prelude.scale / 1e9;
    const lastTime = clusters.reduce((latest, cluster) => Math.max(latest, cluster.last * scale), 0);
    const duration = prelude.duration ?? (lastTime > 0 ? roundSeconds(lastTime) : undefined);
    const spans = clusters.map((cluster, index) => {
        const next = clusters[index + 1];
        return {
            start: cluster.start,
            end: cluster.end,
            at: roundSeconds(cluster.timecode * scale),
            endTime: next === undefined ? (duration ?? cluster.last * scale) : next.timecode * scale
        };
    });
    const segments: MediaSegment[] = groupSpans(spans, NAME).map((group) => ({
        at: (group[0] as (typeof spans)[number]).at,
        bytes: concat(group.map((span) => bytes.subarray(span.start, span.end)))
    }));
    const parts: MediaParts = { type: prelude.type, codec: prelude.codec, init: prelude.init, segments };
    if (duration !== undefined) parts.duration = duration;
    if (prelude.width !== undefined) parts.width = prelude.width;
    if (prelude.height !== undefined) parts.height = prelude.height;
    return parts;
}

/** What one push of a live WebM gives: the initialization segment once, then each Cluster as it completes */
export interface WebmChunk {
    init?: Uint8Array;
    segments: MediaSegment[];
}

/** What the start of a live WebM says about it, known once its initialization segment has arrived */
export interface WebmHeader {
    type: string;
    codec: string;
    width?: number;
    height?: number;
}

/**
 * Splits a live WebM (from `MediaRecorder`) as its bytes arrive: `push` gives the initialization segment once it is
 * whole, then one segment per Cluster as each completes; `end` gives the last Cluster. A Cluster over 2 MiB is refused
 * as soon as it grows past the limit
 */
export class WebmSplitter {
    private buffer: Uint8Array = new Uint8Array(0);
    private prelude: Prelude | undefined;
    private ended = false;

    /** The type, codec and size, once the initialization segment has arrived */
    get header(): WebmHeader | undefined {
        if (this.prelude === undefined) return undefined;
        const header: WebmHeader = { type: this.prelude.type, codec: this.prelude.codec };
        if (this.prelude.width !== undefined) header.width = this.prelude.width;
        if (this.prelude.height !== undefined) header.height = this.prelude.height;
        return header;
    }

    push(chunk: Uint8Array): WebmChunk {
        if (this.ended) parseFail('bytes arrived after the end');
        this.buffer = this.buffer.length === 0 ? chunk.slice() : concat([this.buffer, chunk]);
        return this.drain(false);
    }

    /** Gives what the last bytes complete; nothing may be pushed after it */
    end(): WebmChunk {
        const result = this.drain(true);
        this.ended = true;
        return result;
    }

    private drain(final: boolean): WebmChunk {
        const result: WebmChunk = { segments: [] };
        if (this.prelude === undefined) {
            if (this.buffer.length === 0) return result;
            const prelude = readPrelude(this.buffer, final);
            if (prelude === undefined) return result;
            this.prelude = prelude;
            result.init = prelude.init.slice();
            this.buffer = this.buffer.slice(prelude.next);
        }
        const scale = this.prelude.scale / 1e9;
        let at = 0;
        while (at < this.buffer.length) {
            const header = readHeader(this.buffer, at);
            if (header === undefined) {
                if (final) parseFail('the stream ends inside an element');
                break;
            }
            if (header.id !== CLUSTER) {
                if (header.size === undefined) parseFail('an element after the first Cluster has an unknown size');
                if (header.data + header.size > this.buffer.length) {
                    if (final) parseFail('the stream ends inside an element');
                    break;
                }
                at = header.data + header.size;
                continue;
            }
            const cluster = readCluster(this.buffer, at, this.buffer.length, final);
            if (cluster === undefined) break;
            const size = cluster.end - cluster.start;
            if (size > MAX_SEGMENT_BYTES) mediaFail('SUI-MEDIA-SEGMENT', { name: NAME, actual: size, limit: MAX_SEGMENT_BYTES });
            result.segments.push({ at: roundSeconds(cluster.timecode * scale), bytes: this.buffer.slice(cluster.start, cluster.end) });
            at = cluster.end;
        }
        this.buffer = this.buffer.slice(at);
        if (this.buffer.length > MAX_SEGMENT_BYTES) mediaFail('SUI-MEDIA-SEGMENT', { name: NAME, actual: this.buffer.length, limit: MAX_SEGMENT_BYTES });
        return result;
    }
}

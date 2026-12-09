import { ascii, box, concat, fullBox, groupSpans, readAscii, u16, u32, u64, viewOf } from './bytes.js';
import { MAX_SEGMENT_BYTES, MAX_SEGMENT_SECONDS, MIN_SEGMENT_SECONDS, mediaFail, seconds } from './types.js';
import type { MediaParts, MediaSegment } from './types.js';

const NAME = 'MP4';

/** Sample flags of a key frame (depends on no other sample) and of any other frame (depends on others, not a sync sample) */
export const KEY_SAMPLE_FLAGS = 0x02000000;
export const OTHER_SAMPLE_FLAGS = 0x01010000;

/** trun flags: data offset, then per sample duration, size, flags and composition time offset */
const TRUN_FLAGS = 0x000f01;
/** tfhd flag: the base data offset is the start of the moof */
const DEFAULT_BASE_IS_MOOF = 0x020000;
/** Bytes a segment spends on its moof per sample, and on everything else, for planning cuts */
const SAMPLE_OVERHEAD = 16;
const FRAGMENT_OVERHEAD = 512;

/** One ISO BMFF box: its type and where it sits in the file */
export interface Mp4Box {
    type: string;
    start: number;
    body: number;
    end: number;
}

function parseFail(reason: string): never {
    mediaFail('SUI-MEDIA-PARSE', { name: NAME, reason });
}

/** The boxes between `start` and `end` */
export function readBoxes(bytes: Uint8Array, start = 0, end = bytes.length): Mp4Box[] {
    const view = viewOf(bytes);
    const boxes: Mp4Box[] = [];
    let at = start;
    while (at + 8 <= end) {
        let size = view.getUint32(at);
        const type = readAscii(bytes, at + 4, 4);
        let body = at + 8;
        if (size === 1) {
            if (at + 16 > end) parseFail(`the box ${type} is cut short`);
            size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
            body = at + 16;
        } else if (size === 0) {
            size = end - at;
        }
        if (size < body - at || at + size > end) parseFail(`the box ${type} does not fit its parent`);
        boxes.push({ type, start: at, body, end: at + size });
        at += size;
    }
    return boxes;
}

function child(bytes: Uint8Array, parent: Mp4Box, type: string, skip = 0): Mp4Box | undefined {
    return readBoxes(bytes, parent.body + skip, parent.end).find((item) => item.type === type);
}

function need(bytes: Uint8Array, parent: Mp4Box, type: string, skip = 0): Mp4Box {
    return child(bytes, parent, type, skip) ?? parseFail(`${parent.type} has no ${type}`);
}

/** One sample of a track: where its bytes are, its timing and whether it is a key frame */
interface Sample {
    offset: number;
    size: number;
    dts: number;
    duration: number;
    cts: number;
    sync: boolean;
}

interface Track {
    id: number;
    video: boolean;
    timescale: number;
    codec: string;
    width?: number;
    height?: number;
    stsd: Uint8Array;
    samples: Sample[];
    /** Each sample's decode time in seconds, and the planning bytes before it (one more entry than samples) */
    times: number[];
    before: number[];
}

function hex2(value: number): string {
    return value.toString(16).padStart(2, '0');
}

function avcCodec(bytes: Uint8Array, entry: string, config: Mp4Box): string {
    if (config.body + 4 > config.end) parseFail('the avcC box is cut short');
    return `${entry}.${hex2(bytes[config.body + 1] as number)}${hex2(bytes[config.body + 2] as number)}${hex2(bytes[config.body + 3] as number)}`;
}

function hevcCodec(bytes: Uint8Array, entry: string, config: Mp4Box): string {
    const at = config.body;
    if (at + 13 > config.end) parseFail('the hvcC box is cut short');
    const first = bytes[at + 1] as number;
    const compatibility = viewOf(bytes).getUint32(at + 2);
    let reversed = 0;
    for (let bit = 0; bit < 32; bit++) reversed = (reversed << 1) | ((compatibility >>> bit) & 1);
    const constraints = Array.from(bytes.subarray(at + 6, at + 12));
    while (constraints.length > 0 && constraints[constraints.length - 1] === 0) constraints.pop();
    const parts = [
        entry,
        `${['', 'A', 'B', 'C'][first >> 6]}${first & 31}`,
        (reversed >>> 0).toString(16).toUpperCase(),
        `${(first >> 5) & 1 ? 'H' : 'L'}${bytes[at + 12] as number}`,
        ...constraints.map((value) => value.toString(16).toUpperCase())
    ];
    return parts.join('.');
}

function aacCodec(bytes: Uint8Array, esds: Mp4Box, track: number): string {
    let at = esds.body + 4;
    const read = (): number => {
        if (at >= esds.end) parseFail('the esds box is cut short');
        return bytes[at++] as number;
    };
    const descriptor = (tag: number): void => {
        if (read() !== tag) parseFail('the esds box is not an ES descriptor');
        for (let index = 0; index < 4; index++) if ((read() & 0x80) === 0) break;
    };
    descriptor(3);
    at += 2;
    const flags = read();
    if (flags & 0x80) at += 2;
    if (flags & 0x40) at += read();
    if (flags & 0x20) at += 2;
    descriptor(4);
    const objectType = read();
    if (objectType !== 0x40) mediaFail('SUI-MEDIA-CODEC', { name: track, target: `mp4a.${hex2(objectType)}` });
    at += 12;
    descriptor(5);
    const head = read();
    let audioType = head >> 3;
    if (audioType === 31) audioType = 32 + (((head & 7) << 3) | (read() >> 5));
    return `mp4a.40.${audioType}`;
}

function findEsds(bytes: Uint8Array, start: number, end: number): Mp4Box | undefined {
    for (const item of readBoxes(bytes, start, end)) {
        if (item.type === 'esds') return item;
        if (item.type === 'wave') return findEsds(bytes, item.body, item.end);
    }
    return undefined;
}

/** The RFC 6381 codec of a track's first sample entry, and the entry's size for video; refuses what is not remuxed */
function sampleEntry(bytes: Uint8Array, stsd: Mp4Box, video: boolean, track: number): { codec: string; width: number; height: number } {
    const entry = readBoxes(bytes, stsd.body + 8, stsd.end)[0] ?? parseFail('stsd has no sample entry');
    const view = viewOf(bytes);
    if (video) {
        if (entry.body + 78 > entry.end) parseFail(`the sample entry ${entry.type} is cut short`);
        const children = readBoxes(bytes, entry.body + 78, entry.end);
        const find = (type: string): Mp4Box => children.find((item) => item.type === type) ?? parseFail(`${entry.type} has no ${type}`);
        let codec: string;
        if (entry.type === 'avc1' || entry.type === 'avc3') codec = avcCodec(bytes, entry.type, find('avcC'));
        else if (entry.type === 'hvc1' || entry.type === 'hev1') codec = hevcCodec(bytes, entry.type, find('hvcC'));
        else mediaFail('SUI-MEDIA-CODEC', { name: track, target: entry.type });
        return { codec, width: view.getUint16(entry.body + 24), height: view.getUint16(entry.body + 26) };
    }
    if (entry.type !== 'mp4a') mediaFail('SUI-MEDIA-CODEC', { name: track, target: entry.type });
    if (entry.body + 28 > entry.end) parseFail('the sample entry mp4a is cut short');
    const version = view.getUint16(entry.body + 8);
    const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
    const esds = findEsds(bytes, entry.body + 28 + extra, entry.end) ?? parseFail('mp4a has no esds');
    return { codec: aacCodec(bytes, esds, track), width: 0, height: 0 };
}

/** The table entries of a full box with an entry count after its version and flags */
function entries(bytes: Uint8Array, item: Mp4Box | undefined, width: number, skip = 0): { at: number; count: number } {
    if (item === undefined) return { at: 0, count: 0 };
    const at = item.body + 4 + skip;
    if (at + 4 > item.end) parseFail(`the ${item.type} box is cut short`);
    const count = viewOf(bytes).getUint32(at);
    if (at + 4 + count * width > item.end) parseFail(`the ${item.type} table is longer than its box`);
    return { at: at + 4, count };
}

function readSamples(bytes: Uint8Array, stbl: Mp4Box): Sample[] {
    const view = viewOf(bytes);
    const children = readBoxes(bytes, stbl.body, stbl.end);
    const find = (type: string): Mp4Box | undefined => children.find((item) => item.type === type);

    const sizes: number[] = [];
    const stsz = find('stsz');
    const stz2 = find('stz2');
    if (stsz !== undefined) {
        const fixed = view.getUint32(stsz.body + 4);
        const table = entries(bytes, stsz, fixed === 0 ? 4 : 0, 4);
        //a fixed size has no table to bound its count: the samples must fit in the file
        if (fixed !== 0 && table.count * fixed > bytes.byteLength) parseFail('the stsz samples are larger than the file');
        for (let index = 0; index < table.count; index++) sizes.push(fixed === 0 ? view.getUint32(table.at + index * 4) : fixed);
    } else if (stz2 !== undefined) {
        const field = bytes[stz2.body + 7] as number;
        if (field !== 4 && field !== 8 && field !== 16) parseFail('the stz2 field size is not 4, 8 or 16');
        const table = entries(bytes, stz2, field / 8, 4);
        for (let index = 0; index < table.count; index++) {
            if (field === 16) sizes.push(view.getUint16(table.at + index * 2));
            else if (field === 8) sizes.push(bytes[table.at + index] as number);
            else sizes.push(((bytes[table.at + (index >> 1)] as number) >> (index % 2 === 0 ? 4 : 0)) & 15);
        }
    } else {
        parseFail('stbl has no stsz or stz2');
    }
    const count = sizes.length;

    const durations: number[] = [];
    const stts = entries(bytes, find('stts'), 8);
    for (let index = 0; index < stts.count && durations.length < count; index++) {
        const run = view.getUint32(stts.at + index * 8);
        const delta = view.getUint32(stts.at + index * 8 + 4);
        for (let step = 0; step < run && durations.length < count; step++) durations.push(delta);
    }
    while (durations.length < count) durations.push(durations[durations.length - 1] ?? 0);

    const offsets: number[] = [];
    const ctts = entries(bytes, find('ctts'), 8);
    for (let index = 0; index < ctts.count && offsets.length < count; index++) {
        const run = view.getUint32(ctts.at + index * 8);
        const offset = view.getInt32(ctts.at + index * 8 + 4);
        for (let step = 0; step < run && offsets.length < count; step++) offsets.push(offset);
    }
    while (offsets.length < count) offsets.push(0);

    const stss = find('stss');
    let sync: boolean[];
    if (stss === undefined) {
        sync = new Array<boolean>(count).fill(true);
    } else {
        sync = new Array<boolean>(count).fill(false);
        const table = entries(bytes, stss, 4);
        for (let index = 0; index < table.count; index++) {
            const number = view.getUint32(table.at + index * 4);
            if (number >= 1 && number <= count) sync[number - 1] = true;
        }
    }

    const chunks: number[] = [];
    const stco = find('stco');
    const co64 = find('co64');
    if (stco !== undefined) {
        const table = entries(bytes, stco, 4);
        for (let index = 0; index < table.count; index++) chunks.push(view.getUint32(table.at + index * 4));
    } else if (co64 !== undefined) {
        const table = entries(bytes, co64, 8);
        for (let index = 0; index < table.count; index++) chunks.push(view.getUint32(table.at + index * 8) * 2 ** 32 + view.getUint32(table.at + index * 8 + 4));
    } else if (count > 0) {
        parseFail('stbl has no stco or co64');
    }

    const positions: number[] = [];
    const stsc = entries(bytes, find('stsc'), 12);
    for (let index = 0; index < stsc.count && positions.length < count; index++) {
        const first = view.getUint32(stsc.at + index * 12);
        const perChunk = view.getUint32(stsc.at + index * 12 + 4);
        const next = index + 1 < stsc.count ? view.getUint32(stsc.at + (index + 1) * 12) : chunks.length + 1;
        for (let chunk = first; chunk < next && chunk <= chunks.length && positions.length < count; chunk++) {
            let offset = chunks[chunk - 1] as number;
            for (let step = 0; step < perChunk && positions.length < count; step++) {
                positions.push(offset);
                offset += sizes[positions.length - 1] as number;
            }
        }
    }
    if (positions.length < count) parseFail('the chunk tables place fewer samples than stsz lists');

    const samples: Sample[] = [];
    let dts = 0;
    for (let index = 0; index < count; index++) {
        const offset = positions[index] as number;
        const size = sizes[index] as number;
        if (offset + size > bytes.length) parseFail('a sample lies past the end of the file');
        samples.push({ offset, size, dts, duration: durations[index] as number, cts: offsets[index] as number, sync: sync[index] as boolean });
        dts += durations[index] as number;
    }
    return samples;
}

/** A track of video or audio, or `undefined` for any other handler (text, timecode, hints) */
function readTrack(bytes: Uint8Array, trak: Mp4Box, fragmented: boolean): Track | undefined {
    const view = viewOf(bytes);
    const mdia = need(bytes, trak, 'mdia');
    const hdlr = need(bytes, mdia, 'hdlr');
    const handler = readAscii(bytes, hdlr.body + 8, 4);
    if (handler !== 'vide' && handler !== 'soun') return undefined;
    const video = handler === 'vide';

    const tkhd = need(bytes, trak, 'tkhd');
    const tkhdVersion = bytes[tkhd.body] as number;
    const id = view.getUint32(tkhd.body + (tkhdVersion === 1 ? 20 : 12));
    const sizeAt = tkhd.body + 4 + (tkhdVersion === 1 ? 84 : 72);
    const mdhd = need(bytes, mdia, 'mdhd');
    const timescale = view.getUint32(mdhd.body + ((bytes[mdhd.body] as number) === 1 ? 20 : 12));
    if (timescale === 0) parseFail(`track ${id} has a time scale of 0`);

    const stbl = need(bytes, need(bytes, mdia, 'minf'), 'stbl');
    const stsd = need(bytes, stbl, 'stsd');
    const entry = sampleEntry(bytes, stsd, video, id);
    const track: Track = {
        id,
        video,
        timescale,
        codec: entry.codec,
        stsd: bytes.subarray(stsd.start, stsd.end),
        samples: fragmented ? [] : readSamples(bytes, stbl),
        times: [],
        before: [0]
    };
    if (video) {
        const width = sizeAt + 8 <= tkhd.end ? view.getUint32(sizeAt) >>> 16 : 0;
        const height = sizeAt + 8 <= tkhd.end ? view.getUint32(sizeAt + 4) >>> 16 : 0;
        track.width = width || entry.width;
        track.height = height || entry.height;
    }
    for (const sample of track.samples) {
        track.times.push(sample.dts / timescale);
        track.before.push((track.before[track.before.length - 1] as number) + sample.size + SAMPLE_OVERHEAD);
    }
    return track;
}

/** The first index whose time is at or after `time` */
function lowerBound(times: readonly number[], time: number): number {
    let low = 0;
    let high = times.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if ((times[middle] as number) < time) low = middle + 1;
        else high = middle;
    }
    return low;
}

function bytesBefore(tracks: readonly Track[], time: number): number {
    let total = 0;
    for (const track of tracks) total += track.before[lowerBound(track.times, time)] as number;
    return total;
}

function movieHeader(bytes: Uint8Array, moov: Mp4Box): { timescale: number; duration: number } {
    const mvhd = need(bytes, moov, 'mvhd');
    const view = viewOf(bytes);
    if ((bytes[mvhd.body] as number) === 1) {
        return { timescale: view.getUint32(mvhd.body + 20), duration: view.getUint32(mvhd.body + 24) * 2 ** 32 + view.getUint32(mvhd.body + 28) };
    }
    return { timescale: view.getUint32(mvhd.body + 12), duration: view.getUint32(mvhd.body + 16) };
}

const MATRIX = concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/** The initialization segment: ftyp, then moov with empty sample tables and mvex */
function initSegment(tracks: readonly Track[]): Uint8Array {
    const ftyp = box('ftyp', ascii('iso5'), u32(512), ascii('iso5'), ascii('iso6'), ascii('mp41'), ascii('dash'));
    const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x00010000), u16(0x0100), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(Math.max(...tracks.map((track) => track.id)) + 1));
    const traks = tracks.map((track) => {
        const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(track.id), u32(0), u32(0), new Uint8Array(8), u16(0), u16(0), u16(track.video ? 0 : 0x0100), u16(0), MATRIX, u32((track.width ?? 0) * 65536), u32((track.height ?? 0) * 65536));
        const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(track.timescale), u32(0), u16(0x55c4), u16(0));
        const hdlr = fullBox('hdlr', 0, 0, u32(0), ascii(track.video ? 'vide' : 'soun'), new Uint8Array(12), ascii(track.video ? 'VideoHandler\0' : 'SoundHandler\0'));
        const header = track.video ? fullBox('vmhd', 0, 1, new Uint8Array(8)) : fullBox('smhd', 0, 0, new Uint8Array(4));
        const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
        const stbl = box('stbl', track.stsd, fullBox('stts', 0, 0, u32(0)), fullBox('stsc', 0, 0, u32(0)), fullBox('stsz', 0, 0, u32(0), u32(0)), fullBox('stco', 0, 0, u32(0)));
        return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', header, dinf, stbl)));
    });
    const mvex = box('mvex', ...tracks.map((track) => fullBox('trex', 0, 0, u32(track.id), u32(1), u32(0), u32(0), u32(0))));
    return concat([ftyp, box('moov', mvhd, ...traks, mvex)]);
}

/** One moof and its mdat, holding each track's run of samples */
function fragment(bytes: Uint8Array, sequence: number, runs: readonly { track: Track; samples: Sample[] }[]): Uint8Array {
    const build = (offsets: readonly number[]): Uint8Array => {
        const trafs = runs.map((run, index) => {
            const table = new Uint8Array(8 + run.samples.length * 16);
            const view = viewOf(table);
            view.setUint32(0, run.samples.length);
            view.setInt32(4, offsets[index] as number);
            run.samples.forEach((sample, at) => {
                view.setUint32(8 + at * 16, sample.duration);
                view.setUint32(12 + at * 16, sample.size);
                view.setUint32(16 + at * 16, sample.sync ? KEY_SAMPLE_FLAGS : OTHER_SAMPLE_FLAGS);
                view.setInt32(20 + at * 16, sample.cts);
            });
            return box(
                'traf',
                fullBox('tfhd', 0, DEFAULT_BASE_IS_MOOF, u32(run.track.id)),
                fullBox('tfdt', 1, 0, u64((run.samples[0] as Sample).dts)),
                fullBox('trun', 1, TRUN_FLAGS, table)
            );
        });
        return box('moof', fullBox('mfhd', 0, 0, u32(sequence)), ...trafs);
    };
    const size = build(runs.map(() => 0)).length;
    const offsets: number[] = [];
    let offset = size + 8;
    const payloads: Uint8Array[] = [];
    for (const run of runs) {
        offsets.push(offset);
        for (const sample of run.samples) {
            payloads.push(bytes.subarray(sample.offset, sample.offset + sample.size));
            offset += sample.size;
        }
    }
    return concat([build(offsets), box('mdat', ...payloads)]);
}

/** The reference track's sample indices where segments start: at key frames, 2 to 6 seconds apart, each under 2 MiB */
function planCuts(tracks: readonly Track[], reference: Track): number[] {
    const count = reference.samples.length;
    const target = reference.video ? MAX_SEGMENT_SECONDS : MIN_SEGMENT_SECONDS;
    const timeAt = (index: number): number => (index >= count ? Infinity : (reference.times[index] as number));
    const end = (reference.times[count - 1] ?? 0) + (reference.samples[count - 1]?.duration ?? 0) / reference.timescale;
    const cuts = [0];
    let start = 0;
    while (start < count) {
        const startBytes = cuts.length === 1 ? 0 : bytesBefore(tracks, timeAt(start));
        const startTime = reference.times[start] as number;
        const sizeTo = (index: number): number => bytesBefore(tracks, timeAt(index)) - startBytes + FRAGMENT_OVERHEAD;
        let chosen: number | undefined;
        for (let index = start + 1; index <= count; index++) {
            if (sizeTo(index) > MAX_SEGMENT_BYTES) break;
            if (index < count && reference.video && !(reference.samples[index] as Sample).sync) continue;
            const length = (index < count ? timeAt(index) : end) - startTime;
            if (chosen !== undefined && reference.video && length > target) break;
            chosen = index;
            if (!reference.video && length >= target) break;
        }
        if (chosen === undefined) {
            // no key frame fits under the limit: cut at the last sample that does, or after one sample
            chosen = start + 1;
            for (let index = start + 2; index <= count && sizeTo(index) <= MAX_SEGMENT_BYTES; index++) chosen = index;
        }
        if (chosen < count) cuts.push(chosen);
        start = chosen;
    }
    return cuts;
}

function remuxProgressive(bytes: Uint8Array, tracks: Track[]): { init: Uint8Array; segments: MediaSegment[] } {
    const reference = tracks.find((track) => track.video) ?? (tracks[0] as Track);
    const cuts = planCuts(tracks, reference);
    const segments: MediaSegment[] = [];
    cuts.forEach((cut, index) => {
        const from = index === 0 ? -Infinity : (reference.times[cut] as number);
        const nextCut = cuts[index + 1];
        const to = nextCut === undefined ? Infinity : (reference.times[nextCut] as number);
        const runs = tracks
            .map((track) => ({ track, samples: track.samples.slice(lowerBound(track.times, from), lowerBound(track.times, to)) }))
            .filter((run) => run.samples.length > 0);
        if (runs.length === 0) return;
        const segment = fragment(bytes, segments.length + 1, runs);
        if (segment.length > MAX_SEGMENT_BYTES) mediaFail('SUI-MEDIA-SEGMENT', { name: NAME, actual: segment.length, limit: MAX_SEGMENT_BYTES });
        const first = reference.samples[cut] as Sample | undefined;
        segments.push({ at: first === undefined ? 0 : seconds(first.dts, reference.timescale), bytes: segment });
    });
    return { init: initSegment(tracks), segments };
}

/** The decode time and length (in the track's ticks) of each track run of a moof */
function readMoof(bytes: Uint8Array, moof: Mp4Box, defaults: Map<number, number>): Map<number, { start: number; duration: number }> {
    const view = viewOf(bytes);
    const runs = new Map<number, { start: number; duration: number }>();
    for (const traf of readBoxes(bytes, moof.body, moof.end)) {
        if (traf.type !== 'traf') continue;
        const tfhd = need(bytes, traf, 'tfhd');
        const flags = view.getUint32(tfhd.body) & 0xffffff;
        if (flags & 1) parseFail('a fragment names an absolute data offset');
        const id = view.getUint32(tfhd.body + 4);
        let at = tfhd.body + 8;
        if (flags & 2) at += 4;
        const fallback = flags & 8 ? view.getUint32(at) : (defaults.get(id) ?? 0);
        const tfdt = child(bytes, traf, 'tfdt');
        const start = tfdt === undefined ? 0 : (bytes[tfdt.body] as number) === 1 ? view.getUint32(tfdt.body + 4) * 2 ** 32 + view.getUint32(tfdt.body + 8) : view.getUint32(tfdt.body + 4);
        let duration = 0;
        for (const trun of readBoxes(bytes, traf.body, traf.end)) {
            if (trun.type !== 'trun') continue;
            const runFlags = view.getUint32(trun.body) & 0xffffff;
            const count = view.getUint32(trun.body + 4);
            let cursor = trun.body + 8 + (runFlags & 1 ? 4 : 0) + (runFlags & 4 ? 4 : 0);
            const stride = [0x100, 0x200, 0x400, 0x800].filter((bit) => runFlags & bit).length * 4;
            if (cursor + count * stride > trun.end) parseFail('a trun table is longer than its box');
            if (count > bytes.byteLength) parseFail('a trun has more samples than the file has bytes');
            if (!(runFlags & 0x100)) duration += count * fallback;
            else for (let index = 0; index < count; index++, cursor += stride) duration += view.getUint32(cursor);
        }
        runs.set(id, { start, duration });
    }
    return runs;
}

function remuxFragmented(bytes: Uint8Array, top: readonly Mp4Box[], moov: Mp4Box, tracks: Track[]): { init: Uint8Array; segments: MediaSegment[]; end: number } {
    const ftyp = top.find((item) => item.type === 'ftyp');
    const init = concat([...(ftyp === undefined ? [] : [bytes.subarray(ftyp.start, ftyp.end)]), bytes.subarray(moov.start, moov.end)]);
    const defaults = new Map<number, number>();
    const mvex = need(bytes, moov, 'mvex');
    for (const trex of readBoxes(bytes, mvex.body, mvex.end)) {
        if (trex.type === 'trex') defaults.set(viewOf(bytes).getUint32(trex.body + 4), viewOf(bytes).getUint32(trex.body + 12));
    }
    const reference = tracks.find((track) => track.video) ?? (tracks[0] as Track);
    const spans: { start: number; end: number; at: number; endTime: number }[] = [];
    let end = 0;
    for (let index = 0; index < top.length; index++) {
        const moof = top[index] as Mp4Box;
        if (moof.type !== 'moof') continue;
        let mdat: Mp4Box | undefined;
        for (let next = index + 1; next < top.length && mdat === undefined; next++) {
            const item = top[next] as Mp4Box;
            if (item.type === 'mdat' || item.type === 'moof') mdat = item;
        }
        if (mdat === undefined || mdat.type !== 'mdat') parseFail('a moof has no mdat after it');
        const runs = readMoof(bytes, moof, defaults);
        const run = runs.get(reference.id) ?? runs.values().next().value;
        const timescale = runs.has(reference.id) ? reference.timescale : (tracks.find((track) => runs.has(track.id))?.timescale ?? reference.timescale);
        const at = run === undefined ? end : seconds(run.start, timescale);
        const endTime = run === undefined ? at : seconds(run.start + run.duration, timescale);
        for (const [id, value] of runs) {
            const track = tracks.find((item) => item.id === id);
            if (track !== undefined) end = Math.max(end, seconds(value.start + value.duration, track.timescale));
        }
        spans.push({ start: moof.start, end: mdat.end, at, endTime });
    }
    const segments = groupSpans(spans, NAME).map((group) => ({
        at: (group[0] as (typeof spans)[number]).at,
        bytes: concat(group.map((span) => bytes.subarray(span.start, span.end)))
    }));
    return { init, segments, end };
}

/**
 * Remuxes an MP4 or MOV with H.264 or HEVC video and AAC audio into fragmented MP4 without transcoding: an
 * initialization segment and moof and mdat segments that start at key frames, 2 to 6 seconds long and at most 2 MiB.
 * An MP4 that is already fragmented keeps its fragments, grouped up to the limits. Other codecs are refused
 */
export function remuxMp4(bytes: Uint8Array): MediaParts {
    const top = readBoxes(bytes);
    const moov = top.find((item) => item.type === 'moov') ?? parseFail('the file has no moov');
    const fragmented = child(bytes, moov, 'mvex') !== undefined;
    const tracks = readBoxes(bytes, moov.body, moov.end)
        .filter((item) => item.type === 'trak')
        .map((trak) => readTrack(bytes, trak, fragmented))
        .filter((track): track is Track => track !== undefined);
    if (tracks.length === 0) parseFail('the file has no video or audio track');

    const movie = movieHeader(bytes, moov);
    let duration = movie.timescale > 0 && movie.duration > 0 ? seconds(movie.duration, movie.timescale) : 0;
    let output: { init: Uint8Array; segments: MediaSegment[] };
    if (fragmented) {
        const result = remuxFragmented(bytes, top, moov, tracks);
        output = result;
        if (duration === 0) duration = result.end;
    } else {
        output = remuxProgressive(bytes, tracks);
        if (duration === 0) {
            for (const track of tracks) {
                const last = track.samples[track.samples.length - 1];
                if (last !== undefined) duration = Math.max(duration, seconds(last.dts + last.duration, track.timescale));
            }
        }
    }

    const video = tracks.find((track) => track.video);
    const parts: MediaParts = { type: video ? 'video/mp4' : 'audio/mp4', codec: tracks.map((track) => track.codec).join(','), segments: output.segments };
    if (duration > 0) parts.duration = duration;
    if (video?.width) parts.width = video.width;
    if (video?.height) parts.height = video.height;
    parts.init = output.init;
    return parts;
}

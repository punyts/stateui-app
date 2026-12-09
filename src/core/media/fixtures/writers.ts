import { ascii, box, concat, fullBox, u16, u32, u8 } from '../bytes.js';

/** Test writers for synthetic media files: MP4 boxes, EBML elements and MP3 frames */

/** Deterministic bytes for sample `index` of track `track` */
export function payload(track: number, index: number, size: number): Uint8Array {
    const bytes = new Uint8Array(size);
    for (let at = 0; at < size; at++) bytes[at] = (track * 31 + index * 7 + at) & 255;
    return bytes;
}

export interface SampleSpec {
    size: number;
    duration: number;
    sync?: boolean;
    cts?: number;
}

export interface TrackSpec {
    kind: 'video' | 'audio';
    entry?: string;
    timescale: number;
    samples: SampleSpec[];
    width?: number;
    height?: number;
    /** Samples per chunk */
    chunk?: number;
}

function videoEntry(type: string, width: number, height: number): Uint8Array {
    const name = new Uint8Array(32);
    const avcC = box('avcC', Uint8Array.of(1, 0x64, 0x00, 0x1f, 0xff, 0xe0, 0x00));
    return box(type, new Uint8Array(6), u16(1), new Uint8Array(16), u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), name, u16(0x18), u16(0xffff), avcC);
}

function audioEntry(rate: number): Uint8Array {
    const dsi = Uint8Array.of(0x05, 0x02, 0x12, 0x10);
    const config = concat([Uint8Array.of(0x04, 13 + dsi.length, 0x40, 0x15, 0, 0, 0), u32(128000), u32(128000), dsi]);
    const es = concat([Uint8Array.of(0x03, 3 + config.length + 3), u16(1), u8(0), config, Uint8Array.of(0x06, 0x01, 0x02)]);
    return box('mp4a', new Uint8Array(6), u16(1), new Uint8Array(8), u16(2), u16(16), u16(0), u16(0), u32(rate * 65536), fullBox('esds', 0, 0, es));
}

/** A progressive MP4 (ftyp, moov, mdat) with the tracks' samples in chunks, interleaved; and each track's sample bytes */
export function buildMp4(tracks: readonly TrackSpec[], brand = 'isom'): { bytes: Uint8Array; samples: Uint8Array[][] } {
    const samples = tracks.map((track, index) => track.samples.map((sample, at) => payload(index + 1, at, sample.size)));
    // lay the chunks out round robin, as a muxer interleaves them
    const chunks: { track: number; count: number; rel: number }[] = [];
    const cursors = tracks.map(() => 0);
    let rel = 0;
    const order: Uint8Array[] = [];
    while (cursors.some((cursor, index) => cursor < (tracks[index] as TrackSpec).samples.length)) {
        tracks.forEach((track, index) => {
            const first = cursors[index] as number;
            const count = Math.min(track.chunk ?? 2, track.samples.length - first);
            if (count <= 0) return;
            chunks.push({ track: index, count, rel });
            for (let at = first; at < first + count; at++) {
                const bytes = (samples[index] as Uint8Array[])[at] as Uint8Array;
                order.push(bytes);
                rel += bytes.length;
            }
            cursors[index] = first + count;
        });
    }
    const ftyp = box('ftyp', ascii(brand), u32(0), ascii(brand), ascii('mp41'));
    const moovFor = (base: number): Uint8Array => {
        const traks = tracks.map((track, index) => {
            const video = track.kind === 'video';
            const own = chunks.filter((chunk) => chunk.track === index);
            const total = track.samples.reduce((sum, sample) => sum + sample.duration, 0);
            const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(index + 1), u32(0), u32(total), new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), new Uint8Array(36), u32((track.width ?? 0) * 65536), u32((track.height ?? 0) * 65536));
            const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(track.timescale), u32(total), u16(0x55c4), u16(0));
            const hdlr = fullBox('hdlr', 0, 0, u32(0), ascii(video ? 'vide' : 'soun'), new Uint8Array(12), u8(0));
            const entry = video ? videoEntry(track.entry ?? 'avc1', track.width ?? 0, track.height ?? 0) : audioEntry(track.timescale);
            const parts = [fullBox('stsd', 0, 0, u32(1), entry), fullBox('stts', 0, 0, u32(track.samples.length), ...track.samples.flatMap((sample) => [u32(1), u32(sample.duration)]))];
            if (track.samples.some((sample) => sample.cts !== undefined)) {
                parts.push(fullBox('ctts', 0, 0, u32(track.samples.length), ...track.samples.flatMap((sample) => [u32(1), u32(sample.cts ?? 0)])));
            }
            if (track.samples.some((sample) => sample.sync === false)) {
                const keys = track.samples.map((sample, at) => (sample.sync === false ? 0 : at + 1)).filter((number) => number > 0);
                parts.push(fullBox('stss', 0, 0, u32(keys.length), ...keys.map((number) => u32(number))));
            }
            parts.push(fullBox('stsc', 0, 0, u32(own.length), ...own.flatMap((chunk, at) => [u32(at + 1), u32(chunk.count), u32(1)])));
            parts.push(fullBox('stsz', 0, 0, u32(0), u32(track.samples.length), ...track.samples.map((sample) => u32(sample.size))));
            parts.push(fullBox('stco', 0, 0, u32(own.length), ...own.map((chunk) => u32(base + chunk.rel))));
            const header = video ? fullBox('vmhd', 0, 1, new Uint8Array(8)) : fullBox('smhd', 0, 0, new Uint8Array(4));
            return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', header, box('stbl', ...parts))));
        });
        const longest = Math.max(...tracks.map((track) => track.samples.reduce((sum, sample) => sum + sample.duration, 0) / track.timescale));
        const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(Math.round(longest * 1000)), u32(0x00010000), u16(0x0100), new Uint8Array(10), new Uint8Array(36), new Uint8Array(24), u32(tracks.length + 1));
        return box('moov', mvhd, ...traks);
    };
    const size = moovFor(0).length;
    const moov = moovFor(ftyp.length + size + 8);
    return { bytes: concat([ftyp, moov, box('mdat', ...order)]), samples };
}

/** The bytes of an EBML ID */
function idBytes(id: number): Uint8Array {
    const out: number[] = [];
    for (let value = id; value > 0; value = Math.floor(value / 256)) out.unshift(value & 255);
    return Uint8Array.from(out);
}

/** An EBML element with an 8-byte size, or with an unknown size when its first payload is `'unknown'` */
export function element(id: number, ...payloads: (Uint8Array | 'unknown')[]): Uint8Array {
    const unknown = payloads[0] === 'unknown';
    const parts = payloads.filter((part): part is Uint8Array => part !== 'unknown');
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const size = new Uint8Array(8);
    size[0] = 0x01;
    if (unknown) size.fill(0xff, 1);
    else for (let at = 7, value = length; at >= 1; at--, value = Math.floor(value / 256)) size[at] = value & 255;
    return concat([idBytes(id), size, ...parts]);
}

export function uintElement(id: number, value: number): Uint8Array {
    return element(id, u32(value));
}

export function floatElement(id: number, value: number): Uint8Array {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value);
    return element(id, bytes);
}

/** A SimpleBlock for track 1 at `time` ticks after its Cluster, with `size` bytes of frame data */
export function simpleBlock(time: number, size: number, seed: number): Uint8Array {
    return element(0xa3, Uint8Array.of(0x81, (time >> 8) & 255, time & 255, 0x80), payload(seed, 0, size));
}

export interface ClusterSpec {
    timecode: number;
    blocks: number[];
    unknown?: boolean;
    blockSize?: number;
}

export function cluster(spec: ClusterSpec, seed: number): Uint8Array {
    const children = [uintElement(0xe7, spec.timecode), ...spec.blocks.map((time, index) => simpleBlock(time, spec.blockSize ?? 64, seed * 10 + index))];
    return spec.unknown ? element(0x1f43b675, 'unknown', ...children) : element(0x1f43b675, ...children);
}

/** The EBML header and the Segment's elements before its Clusters, for a VP9 (or `codec`) and Opus WebM */
export function webmHead(options: { codec?: string; duration?: number } = {}): { header: Uint8Array; head: Uint8Array[] } {
    const header = element(0x1a45dfa3, uintElement(0x4286, 1), element(0x4282, ascii('webm')), uintElement(0x4287, 4));
    const info = element(0x1549a966, uintElement(0x2ad7b1, 1_000_000), ...(options.duration === undefined ? [] : [floatElement(0x4489, options.duration)]));
    const video = element(0xae, uintElement(0xd7, 1), uintElement(0x83, 1), element(0x86, ascii(options.codec ?? 'V_VP9')), element(0xe0, uintElement(0xb0, 640), uintElement(0xba, 360)));
    const audio = element(0xae, uintElement(0xd7, 2), uintElement(0x83, 2), element(0x86, ascii('A_OPUS')));
    const seekHead = element(0x114d9b74, element(0x4dbb, element(0x53ab, idBytes(0x1549a966)), uintElement(0x53ac, 0)));
    return { header, head: [seekHead, info, element(0x1654ae6b, video, audio)] };
}

/** A whole WebM: a Segment of known size with Cues after the Clusters, or of unknown size and no Cues when `live` */
export function buildWebm(clusters: readonly Uint8Array[], options: { codec?: string; duration?: number; live?: boolean } = {}): Uint8Array {
    const { header, head } = webmHead(options);
    if (options.live) return concat([header, element(0x18538067, 'unknown', ...head, ...clusters)]);
    const cues = element(0x1c53bb6b, element(0xbb, uintElement(0xb3, 0)));
    return concat([header, element(0x18538067, ...head, ...clusters, cues)]);
}

/** One MPEG-1 layer III frame at 128 kbit/s and 44.1 kHz: 417 bytes, 1152 samples */
export function mp3Frame(seed: number): Uint8Array {
    const frame = payload(seed, 0, 417);
    frame.set([0xff, 0xfb, 0x90, 0x00]);
    return frame;
}

/** An ID3v2.4 tag holding `size` bytes after its header */
export function id3Tag(size: number): Uint8Array {
    return concat([ascii('ID3'), Uint8Array.of(4, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127), new Uint8Array(size)]);
}

/** Whether two byte arrays hold the same bytes (quicker than a deep equality on megabytes) */
export function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false;
    return true;
}

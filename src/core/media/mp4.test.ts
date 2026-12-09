import { concat, readAscii, viewOf } from './bytes.js';
import { buildMp4, sameBytes } from './fixtures/writers.js';
import type { SampleSpec, TrackSpec } from './fixtures/writers.js';
import { KEY_SAMPLE_FLAGS, OTHER_SAMPLE_FLAGS, readBoxes, remuxMp4 } from './mp4.js';
import type { Mp4Box } from './mp4.js';
import { MAX_SEGMENT_BYTES, MediaError } from './types.js';

function find(bytes: Uint8Array, parent: Mp4Box | undefined, path: string[]): Mp4Box {
    let boxes = readBoxes(bytes, parent?.body ?? 0, parent?.end ?? bytes.length);
    let found: Mp4Box | undefined;
    path.forEach((type, index) => {
        found = boxes.find((item) => item.type === type);
        if (found === undefined) throw new Error(`no ${type}`);
        if (index < path.length - 1) boxes = readBoxes(bytes, found.body + (type === 'stsd' ? 8 : 0), found.end);
    });
    return found as Mp4Box;
}

interface ParsedRun {
    track: number;
    decodeTime: number;
    samples: { duration: number; size: number; flags: number; cts: number; bytes: Uint8Array }[];
}

/** The runs of one moof and mdat segment, with each sample's bytes read through the trun data offset */
function parseSegment(bytes: Uint8Array): { sequence: number; runs: ParsedRun[] } {
    const view = viewOf(bytes);
    const [moof, mdat] = readBoxes(bytes);
    expect(moof?.type).toBe('moof');
    expect(mdat?.type).toBe('mdat');
    const sequence = view.getUint32(find(bytes, moof, ['mfhd']).body + 4);
    const runs: ParsedRun[] = [];
    for (const traf of readBoxes(bytes, (moof as Mp4Box).body, (moof as Mp4Box).end).filter((item) => item.type === 'traf')) {
        const tfhd = find(bytes, traf, ['tfhd']);
        const tfdt = find(bytes, traf, ['tfdt']);
        const trun = find(bytes, traf, ['trun']);
        expect(view.getUint32(tfhd.body) & 0xffffff).toBe(0x020000);
        expect(bytes[tfdt.body]).toBe(1);
        expect(bytes[trun.body]).toBe(1);
        expect(view.getUint32(trun.body) & 0xffffff).toBe(0x000f01);
        const count = view.getUint32(trun.body + 4);
        let offset = view.getInt32(trun.body + 8);
        const samples: ParsedRun['samples'] = [];
        for (let index = 0; index < count; index++) {
            const at = trun.body + 12 + index * 16;
            const size = view.getUint32(at + 4);
            samples.push({ duration: view.getUint32(at), size, flags: view.getUint32(at + 8), cts: view.getInt32(at + 12), bytes: bytes.subarray(offset, offset + size) });
            offset += size;
        }
        runs.push({ track: view.getUint32(tfhd.body + 4), decodeTime: view.getUint32(tfdt.body + 8), samples });
    }
    return { sequence, runs };
}

function videoSamples(count: number, every: number, size = 100): SampleSpec[] {
    return Array.from({ length: count }, (_, index) => ({ size: index % every === 0 ? size * 5 : size, duration: 100, sync: index % every === 0, cts: 200 }));
}

function audioSamples(seconds: number): SampleSpec[] {
    return Array.from({ length: Math.ceil((seconds * 48000) / 1024) }, () => ({ size: 10, duration: 1024 }));
}

const VIDEO: TrackSpec = { kind: 'video', timescale: 1000, width: 320, height: 240, samples: videoSamples(100, 20) };
const AUDIO: TrackSpec = { kind: 'audio', timescale: 48000, samples: audioSamples(10), chunk: 5 };

describe('remuxMp4', () => {
    it('should write an init segment with ftyp, empty sample tables and mvex', () => {
        // Arrange
        const { bytes } = buildMp4([VIDEO, AUDIO]);

        // Act
        const parts = remuxMp4(bytes);

        // Assert
        const init = parts.init as Uint8Array;
        const ftyp = find(init, undefined, ['ftyp']);
        expect(readAscii(init, ftyp.body, 4)).toBe('iso5');
        expect(readAscii(init, ftyp.body + 8, 16)).toBe('iso5iso6mp41dash');
        const moov = find(init, undefined, ['moov']);
        const traks = readBoxes(init, moov.body, moov.end).filter((item) => item.type === 'trak');
        expect(traks).toHaveLength(2);
        const stsz = find(init, traks[0], ['mdia', 'minf', 'stbl', 'stsz']);
        expect(viewOf(init).getUint32(stsz.body + 8)).toBe(0);
        expect(find(init, traks[0], ['mdia', 'minf', 'stbl', 'stsd', 'avc1'])).toBeDefined();
        const trex = readBoxes(init, find(init, moov, ['mvex']).body, find(init, moov, ['mvex']).end);
        expect(trex.map((item) => item.type)).toEqual(['trex', 'trex']);
        expect(trex.map((item) => viewOf(init).getUint32(item.body + 4))).toEqual([1, 2]);
    });

    it('should cut segments at key frames, 2 to 6 seconds long, with the codec, duration and size', () => {
        // Arrange
        const { bytes } = buildMp4([VIDEO, AUDIO]);

        // Act
        const parts = remuxMp4(bytes);

        // Assert
        expect(parts.type).toBe('video/mp4');
        expect(parts.codec).toBe('avc1.64001f,mp4a.40.2');
        expect(parts.duration).toBe(10.005);
        expect(parts.width).toBe(320);
        expect(parts.height).toBe(240);
        expect(parts.segments.map((segment) => segment.at)).toEqual([0, 6]);
        const first = parseSegment((parts.segments[0] as { bytes: Uint8Array }).bytes);
        const second = parseSegment((parts.segments[1] as { bytes: Uint8Array }).bytes);
        expect([first.sequence, second.sequence]).toEqual([1, 2]);
        expect(second.runs.map((run) => [run.track, run.decodeTime])).toEqual([
            [1, 6000],
            [2, 282 * 1024]
        ]);
        expect(first.runs[0]?.samples[0]?.flags).toBe(KEY_SAMPLE_FLAGS);
        expect(first.runs[0]?.samples[1]?.flags).toBe(OTHER_SAMPLE_FLAGS);
        expect(first.runs[0]?.samples[1]).toMatchObject({ duration: 100, size: 100, cts: 200 });
    });

    it('should carry every sample unchanged and in order', () => {
        // Arrange
        const { bytes, samples } = buildMp4([VIDEO, AUDIO]);

        // Act
        const parts = remuxMp4(bytes);

        // Assert
        const carried: Uint8Array[][] = [[], []];
        for (const segment of parts.segments) {
            for (const run of parseSegment(segment.bytes).runs) for (const sample of run.samples) carried[run.track - 1]?.push(sample.bytes);
        }
        expect(sameBytes(concat(carried[0] as Uint8Array[]), concat(samples[0] as Uint8Array[]))).toBe(true);
        expect(sameBytes(concat(carried[1] as Uint8Array[]), concat(samples[1] as Uint8Array[]))).toBe(true);
    });

    it('should cut audio alone about every 2 seconds', () => {
        // Arrange
        const { bytes } = buildMp4([AUDIO], 'M4A ');

        // Act
        const parts = remuxMp4(bytes);

        // Assert
        expect(parts.type).toBe('audio/mp4');
        expect(parts.codec).toBe('mp4a.40.2');
        expect(parts.segments).toHaveLength(5);
        expect(parts.segments[1]?.at).toBeCloseTo((94 * 1024) / 48000, 5);
    });

    it('should cut between key frames when a group of pictures is over 2 MiB', () => {
        // Arrange
        const samples = Array.from({ length: 10 }, (_, index) => ({ size: 300_000, duration: 100, sync: index === 0 }));
        const { bytes, samples: written } = buildMp4([{ kind: 'video', timescale: 1000, width: 64, height: 64, samples }]);

        // Act
        const parts = remuxMp4(bytes);

        // Assert
        expect(parts.segments).toHaveLength(2);
        for (const segment of parts.segments) expect(segment.bytes.length).toBeLessThanOrEqual(MAX_SEGMENT_BYTES);
        const carried = parts.segments.flatMap((segment) => parseSegment(segment.bytes).runs.flatMap((run) => run.samples.map((sample) => sample.bytes)));
        expect(sameBytes(concat(carried), concat(written[0] as Uint8Array[]))).toBe(true);
    });

    it('should keep the fragments of an MP4 that is already fragmented', () => {
        // Arrange
        const remuxed = remuxMp4(buildMp4([VIDEO, AUDIO]).bytes);
        const fragmented = concat([remuxed.init as Uint8Array, ...remuxed.segments.map((segment) => segment.bytes)]);

        // Act
        const parts = remuxMp4(fragmented);

        // Assert
        expect(parts.codec).toBe('avc1.64001f,mp4a.40.2');
        expect(parts.init).toEqual(remuxed.init);
        expect(parts.segments.map((segment) => segment.at)).toEqual([0, 6]);
        expect(parts.segments.map((segment) => segment.bytes)).toEqual(remuxed.segments.map((segment) => segment.bytes));
        expect(parts.duration).toBeCloseTo(10, 1);
    });

    it('should group short fragments of a fragmented MP4 up to 6 seconds', () => {
        // Arrange
        const short = remuxMp4(buildMp4([AUDIO]).bytes);
        const fragmented = concat([short.init as Uint8Array, ...short.segments.map((segment) => segment.bytes)]);

        // Act
        const parts = remuxMp4(fragmented);

        // Assert
        expect(short.segments).toHaveLength(5);
        expect(parts.segments.map((segment) => segment.at)).toEqual([0, Math.round(((188 * 1024) / 48000) * 1e6) / 1e6]);
        expect(sameBytes(concat(parts.segments.map((segment) => segment.bytes)), concat(short.segments.map((segment) => segment.bytes)))).toBe(true);
    });

    it('should refuse a codec it does not remux', () => {
        // Arrange
        const { bytes } = buildMp4([{ ...VIDEO, entry: 'mp4v' }]);

        // Act
        const run = (): unknown => remuxMp4(bytes);

        // Assert
        expect(run).toThrow(MediaError);
        try {
            run();
        } catch (error) {
            expect((error as MediaError).code).toBe('SUI-MEDIA-CODEC');
        }
    });
});

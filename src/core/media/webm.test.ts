import { concat } from './bytes.js';
import { buildWebm, cluster, sameBytes } from './fixtures/writers.js';
import { MediaError } from './types.js';
import { WebmSplitter, splitWebm } from './webm.js';

const CLUSTERS = [
    cluster({ timecode: 0, blocks: [0, 33, 66] }, 1),
    cluster({ timecode: 3000, blocks: [0, 33], unknown: true }, 2),
    cluster({ timecode: 6000, blocks: [0, 33, 2900] }, 3)
];

function indexOf(bytes: Uint8Array, sequence: readonly number[]): number {
    for (let at = 0; at + sequence.length <= bytes.length; at++) if (sequence.every((value, index) => bytes[at + index] === value)) return at;
    return -1;
}

function codeOf(run: () => unknown): string | undefined {
    try {
        run();
    } catch (error) {
        return error instanceof MediaError ? error.code : 'not a MediaError';
    }
    return undefined;
}

describe('splitWebm', () => {
    it('should write an init segment with an unknown Segment size and no SeekHead or Cues', () => {
        // Arrange
        const bytes = buildWebm(CLUSTERS, { duration: 9000 });

        // Act
        const parts = splitWebm(bytes);

        // Assert
        const init = parts.init as Uint8Array;
        const segmentAt = indexOf(init, [0x18, 0x53, 0x80, 0x67]);
        expect(Array.from(init.subarray(segmentAt, segmentAt + 12))).toEqual([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
        const text = new TextDecoder('latin1').decode(init);
        expect(text).toContain('V_VP9');
        expect(indexOf(init, [0x11, 0x4d, 0x9b, 0x74])).toBe(-1);
        expect(indexOf(init, [0x1c, 0x53, 0xbb, 0x6b])).toBe(-1);
        expect(parts.type).toBe('video/webm');
        expect(parts.codec).toBe('vp9,opus');
        expect([parts.width, parts.height, parts.duration]).toEqual([640, 360, 9]);
    });

    it('should group Clusters of known and unknown size into segments of up to 6 seconds', () => {
        // Arrange
        const bytes = buildWebm(CLUSTERS, { duration: 9000 });

        // Act
        const parts = splitWebm(bytes);

        // Assert
        expect(parts.segments.map((segment) => segment.at)).toEqual([0, 6]);
        expect(sameBytes(parts.segments[0]?.bytes as Uint8Array, concat([CLUSTERS[0] as Uint8Array, CLUSTERS[1] as Uint8Array]))).toBe(true);
        expect(sameBytes(parts.segments[1]?.bytes as Uint8Array, CLUSTERS[2] as Uint8Array)).toBe(true);
    });

    it('should take the duration from the last block when Info has none', () => {
        // Arrange
        const bytes = buildWebm(CLUSTERS, { live: true });

        // Act
        const parts = splitWebm(bytes);

        // Assert
        expect(parts.duration).toBe(8.9);
        expect(parts.segments).toHaveLength(2);
    });

    it('should refuse a codec it does not take and a Cluster over 2 MiB', () => {
        // Arrange
        const avc = buildWebm(CLUSTERS, { codec: 'V_MPEG4/ISO/AVC' });
        const large = buildWebm([cluster({ timecode: 0, blocks: [0, 1, 2], blockSize: 800_000 }, 1)]);

        // Act
        const codes = [codeOf(() => splitWebm(avc)), codeOf(() => splitWebm(large))];

        // Assert
        expect(codes).toEqual(['SUI-MEDIA-CODEC', 'SUI-MEDIA-SEGMENT']);
    });
});

describe('WebmSplitter', () => {
    it('should give the init segment, then each Cluster as it completes, from chunks of any size', () => {
        // Arrange
        const live = CLUSTERS.map((_, index) => cluster({ timecode: index * 3000, blocks: [0, 33], unknown: true }, index + 1));
        const bytes = buildWebm(live, { live: true });
        const splitter = new WebmSplitter();
        const inits: Uint8Array[] = [];
        const segments: { at: number; bytes: Uint8Array }[] = [];

        // Act
        for (let at = 0; at < bytes.length; at += 7) {
            const result = splitter.push(bytes.subarray(at, at + 7));
            if (result.init) inits.push(result.init);
            segments.push(...result.segments);
        }
        const beforeEnd = segments.length;
        segments.push(...splitter.end().segments);

        // Assert
        expect(inits).toHaveLength(1);
        expect(sameBytes(inits[0] as Uint8Array, splitWebm(bytes).init as Uint8Array)).toBe(true);
        expect(splitter.header).toEqual({ type: 'video/webm', codec: 'vp9,opus', width: 640, height: 360 });
        expect(beforeEnd).toBe(2);
        expect(segments.map((segment) => segment.at)).toEqual([0, 3, 6]);
        segments.forEach((segment, index) => expect(sameBytes(segment.bytes, live[index] as Uint8Array)).toBe(true));
    });

    it('should refuse a Cluster that grows past 2 MiB before it ends', () => {
        // Arrange
        const bytes = buildWebm([cluster({ timecode: 0, blocks: [0, 1, 2], blockSize: 800_000, unknown: true }, 1)], { live: true });
        const splitter = new WebmSplitter();

        // Act
        const code = codeOf(() => splitter.push(bytes));

        // Assert
        expect(code).toBe('SUI-MEDIA-SEGMENT');
    });
});

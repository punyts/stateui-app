import { ascii, concat, u32 } from './bytes.js';
import { detectMedia } from './detect.js';
import { buildMp4, buildWebm, cluster, id3Tag, mp3Frame, payload, sameBytes } from './fixtures/writers.js';
import { splitMp3 } from './mp3.js';
import { base64UrlDecode, base64UrlEncode, isMediaRecord, joinSegments, mediaRecordOf, segmentKey } from './record.js';
import { mediaPartsOf, toMediaRecord } from './parts.js';
import { MAX_MEDIA_BYTES, MediaError, ORDER_SEGMENT_BYTES } from './types.js';

const SIZE = 2.5 * 1024 * 1024;

function codeOf(run: () => unknown): string | undefined {
    try {
        run();
    } catch (error) {
        return error instanceof MediaError ? error.code : 'not a MediaError';
    }
    return undefined;
}

function pdf(size: number): Uint8Array {
    const bytes = payload(1, 0, size);
    bytes.set(ascii('%PDF-1.7\n'));
    return bytes;
}

function glb(size: number): Uint8Array {
    const bytes = payload(2, 0, size);
    const view = new DataView(bytes.buffer);
    bytes.set(ascii('glTF'));
    view.setUint32(4, 2, true);
    view.setUint32(8, size, true);
    return bytes;
}

/** A ZIP with local file headers only, holding empty entries of the names */
function zip(names: readonly string[]): Uint8Array {
    return concat(
        names.map((name) => {
            const header = new Uint8Array(30);
            const view = new DataView(header.buffer);
            view.setUint32(0, 0x04034b50, true);
            view.setUint16(26, name.length, true);
            return concat([header, ascii(name)]);
        })
    );
}

describe('detectMedia', () => {
    it('should name media, documents, models and images by their magic numbers', () => {
        // Arrange
        const samples: [Uint8Array, string][] = [
            [buildMp4([{ kind: 'audio', timescale: 48000, samples: [{ size: 4, duration: 1024 }] }]).bytes, 'video/mp4'],
            [concat([u32(20), ascii('ftypqt  '), u32(0), ascii('qt  ')]), 'video/quicktime'],
            [buildWebm([cluster({ timecode: 0, blocks: [0] }, 1)]), 'video/webm'],
            [concat([id3Tag(4), mp3Frame(1)]), 'audio/mpeg'],
            [mp3Frame(1), 'audio/mpeg'],
            [pdf(64), 'application/pdf'],
            [glb(64), 'model/gltf-binary'],
            [zip(['[Content_Types].xml', 'word/document.xml']), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
            [zip(['[Content_Types].xml', 'xl/workbook.xml']), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
            [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), 'image/png'],
            [Uint8Array.of(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg']
        ];

        // Act
        const types = samples.map(([bytes]) => detectMedia(bytes)?.type);

        // Assert
        expect(types).toEqual(samples.map(([, type]) => type));
    });

    it('should refuse bytes it cannot name', () => {
        // Arrange
        const samples = [ascii('hello world'), zip(['readme.txt']), Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), glb(64).subarray(0, 40)];

        // Act
        const types = samples.map((bytes) => detectMedia(bytes));

        // Assert
        expect(types).toEqual([undefined, undefined, undefined, undefined]);
    });
});

describe('splitMp3', () => {
    it('should skip the ID3 tag and cut whole frames into segments of about 1 MiB', () => {
        // Arrange
        const frames = Array.from({ length: 6000 }, (_, index) => mp3Frame(index));
        const bytes = concat([id3Tag(20), ...frames]);

        // Act
        const parts = splitMp3(bytes);

        // Assert
        const perSegment = Math.floor(ORDER_SEGMENT_BYTES / 417);
        expect(parts).toMatchObject({ type: 'audio/mpeg', codec: 'mp3', duration: Math.round(((6000 * 1152) / 44100) * 1e6) / 1e6 });
        expect(parts.init).toBeUndefined();
        expect(parts.segments).toHaveLength(3);
        expect(parts.segments[1]?.at).toBeCloseTo((perSegment * 1152) / 44100, 5);
        expect(sameBytes(concat(parts.segments.map((segment) => segment.bytes)), concat(frames))).toBe(true);
    });
});

describe('toMediaRecord', () => {
    it.each([
        ['a PDF', pdf(SIZE), 'application/pdf'],
        ['a GLB', glb(SIZE), 'model/gltf-binary']
    ])('should split %s into 1 MiB segments at byte offsets', (_name, bytes, type) => {
        // Act
        const record = toMediaRecord(bytes);

        // Assert
        expect(record).toMatchObject({ type, codec: '', size: SIZE });
        expect(Object.keys(record.segments)).toEqual(['s0', 's1', 's2']);
        expect(Object.values(record.segments).map((segment) => segment.at)).toEqual([0, ORDER_SEGMENT_BYTES, 2 * ORDER_SEGMENT_BYTES]);
        expect(isMediaRecord(record)).toBe(true);
        expect(sameBytes(joinSegments(record), bytes)).toBe(true);
    });

    it('should remux an MP4 into a record with init and base64url segments', () => {
        // Arrange
        const { bytes } = buildMp4([{ kind: 'audio', timescale: 48000, samples: Array.from({ length: 200 }, () => ({ size: 10, duration: 1024 })) }]);

        // Act
        const record = toMediaRecord(bytes);

        // Assert
        expect(record).toMatchObject({ type: 'audio/mp4', codec: 'mp4a.40.2', size: bytes.length });
        expect(typeof record.init).toBe('string');
        expect(Object.keys(record.segments)).toEqual(['s0', 's1', 's2']);
        expect(isMediaRecord(record)).toBe(true);
    });

    it('should give the raw parts that the record encodes', () => {
        // Arrange
        const bytes = pdf(SIZE);

        // Act
        const parts = mediaPartsOf(bytes);

        // Assert
        expect(parts.segments.map((segment) => segment.bytes.length)).toEqual([ORDER_SEGMENT_BYTES, ORDER_SEGMENT_BYTES, SIZE - 2 * ORDER_SEGMENT_BYTES]);
        expect(toMediaRecord(bytes)).toEqual(mediaRecordOf(parts, SIZE));
        expect(codeOf(() => mediaPartsOf(pdf(2048), 1024))).toBe('SUI-MEDIA-SIZE');
    });

    it('should refuse unknown bytes and bytes over the limit', () => {
        // Arrange
        const huge = { byteLength: MAX_MEDIA_BYTES + 1 } as Uint8Array;

        // Act
        const codes = [codeOf(() => toMediaRecord(ascii('plain text'))), codeOf(() => toMediaRecord(huge)), codeOf(() => toMediaRecord(pdf(2048), 1024))];

        // Assert
        expect(codes).toEqual(['SUI-MEDIA-TYPE', 'SUI-MEDIA-SIZE', 'SUI-MEDIA-SIZE']);
    });
});

describe('media records', () => {
    it('should encode base64url without padding and decode it back', () => {
        // Arrange
        const bytes = Uint8Array.of(0xfb, 0xff, 0x00, 0x10);

        // Act
        const text = base64UrlEncode(bytes);

        // Assert
        expect(text).toBe('-_8AEA');
        expect(base64UrlDecode(text)).toEqual(bytes);
        expect(segmentKey(12)).toBe('s12');
    });

    it('should build a record in key order and join its segments numerically', () => {
        // Arrange
        const segments = Array.from({ length: 11 }, (_, index) => ({ at: index, bytes: Uint8Array.of(index) }));

        // Act
        const record = mediaRecordOf({ type: 'application/pdf', codec: '', init: Uint8Array.of(99), segments }, 12);

        // Assert
        expect(Object.keys(record)).toEqual(['type', 'codec', 'size', 'init', 'segments']);
        expect(Array.from(joinSegments(record))).toEqual([99, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it('should accept byte references and refuse records of the wrong shape', () => {
        // Arrange
        const reference = { '@bytes': 'sha256:00', size: 2_000_000 };
        const valid = { type: 'video/mp4', codec: 'avc1.64001f', size: 10, duration: 4, init: reference, segments: { s0: { at: 0, bytes: reference }, s1: { at: 2, bytes: 'AA' } } };
        const invalid = [
            { ...valid, segments: { s01: { at: 0, bytes: 'AA' } } },
            { ...valid, segments: { s0: { at: -1, bytes: 'AA' } } },
            { ...valid, size: 1.5 },
            { ...valid, duration: Infinity },
            { ...valid, init: 7 },
            { ...valid, segments: { s0: { at: 0, bytes: { '@bytes': 'x' } } } }
        ];

        // Act
        const results = [isMediaRecord(valid), ...invalid.map((value) => isMediaRecord(value))];

        // Assert
        expect(results).toEqual([true, false, false, false, false, false, false]);
        expect(codeOf(() => joinSegments(valid))).toBe('SUI-MEDIA-SHAPE');
    });
});

import { liveMimeType, startLiveRecord } from './live.js';
import type { LiveWriter } from './live.js';
import type { JsonValue } from '../../core/types.js';

function recordingWriter(): LiveWriter & { writes: [string, JsonValue][] } {
    const writes: [string, JsonValue][] = [];
    return {
        writes,
        set(path, value): void {
            writes.push([path, value]);
        }
    };
}

describe('liveMimeType', () => {
    it('should take the first WebM type the browser records, with video when the stream has it', () => {
        // Arrange
        const supported = (type: string): boolean => type === 'video/webm;codecs=vp8,opus' || type === 'audio/webm';

        // Act and Assert
        expect(liveMimeType({ video: true, audio: true }, supported)).toBe('video/webm;codecs=vp8,opus');
        expect(liveMimeType({ video: false, audio: true }, supported)).toBe('audio/webm');
        expect(liveMimeType({ video: false, audio: false }, supported)).toBeUndefined();
        expect(liveMimeType({ video: true, audio: false }, () => false)).toBeUndefined();
    });
});

describe('startLiveRecord', () => {
    it('should write the live record, then the header and init once, then each segment with the size', () => {
        // Arrange
        const writer = recordingWriter();
        const path = '$.data.clips.records.r1.video';

        // Act
        const live = startLiveRecord(writer, path, 'video/webm', 'scene.webm');
        live.add({ segments: [] }, undefined);
        live.add({ init: new Uint8Array([1, 2, 3]), segments: [{ at: 0, bytes: new Uint8Array([4, 5]) }] }, { type: 'video/webm', codec: 'vp9', width: 640, height: 360 });
        live.add({ segments: [{ at: 2.5, bytes: new Uint8Array([6]) }] }, { type: 'video/webm', codec: 'vp9', width: 640, height: 360 });
        const record = live.end(4.0004);

        // Assert
        expect(writer.writes).toEqual([
            [path, { type: 'video/webm', codec: '', size: 0, name: 'scene.webm', live: true, segments: {} }],
            [`${path}.type`, 'video/webm'],
            [`${path}.codec`, 'vp9'],
            [`${path}.width`, 640],
            [`${path}.height`, 360],
            [`${path}.init`, 'AQID'],
            [`${path}.segments.s0`, { at: 0, bytes: 'BAU' }],
            [`${path}.size`, 5],
            [`${path}.segments.s1`, { at: 2.5, bytes: 'Bg' }],
            [`${path}.size`, 6],
            [`${path}.duration`, 4],
            [`${path}.live`, false]
        ]);
        expect(record).toMatchObject({ type: 'video/webm', codec: 'vp9', size: 6, duration: 4, live: false, init: 'AQID' });
        expect(Object.keys(record.segments)).toEqual(['s0', 's1']);
    });
});

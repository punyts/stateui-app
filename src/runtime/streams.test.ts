import { createStreamReads, createUploads, StreamError } from './streams.js';
import { MAX_STREAM_BYTES, STREAM_IDLE_TIMEOUT_MS } from './limits.js';

const SOURCE = `sha256:${'a'.repeat(64)}`;
const OTHER = `sha256:${'b'.repeat(64)}`;
const record = (size: number, source = SOURCE) => ({ type: 'image/png', size, source });

function uploadPort(sent = true) {
    const uploads: { requestId: number; path: string; name: string; size: number; mediaType: string; data: ArrayBuffer }[] = [];
    const cancels: number[] = [];
    return {
        uploads,
        cancels,
        sendUpload(message: (typeof uploads)[number]): boolean {
            uploads.push(message);
            return sent;
        },
        sendCancel(requestId: number): void {
            cancels.push(requestId);
        }
    };
}

function readPort(sent = true) {
    const reads: { requestId: number; path: string }[] = [];
    return {
        reads,
        sendRead(requestId: number, path: string): boolean {
            reads.push({ requestId, path });
            return sent;
        }
    };
}

async function flush(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('createUploads', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('should post the bytes to the path and resolve with the record and path the host answers', async () => {
        // Arrange
        const port = uploadPort();
        const uploads = createUploads(port);
        const progress: number[] = [];

        // Act
        const result = uploads.upload('$.data.docs.records.r1.photos', new File(['abc'], 'a.png', { type: 'image/png' }), { onProgress: (p) => progress.push(p.loaded) });
        await flush();
        const [sent] = port.uploads;
        uploads.progress({ type: 'uploadProgress', requestId: sent!.requestId, loaded: 2, total: 3 } as never);
        uploads.uploaded({ type: 'uploaded', requestId: sent!.requestId, ok: true, path: '$.data.docs.records.r1.photos.0', record: record(3) } as never);

        // Assert
        expect(sent).toMatchObject({ path: '$.data.docs.records.r1.photos', name: 'a.png', size: 3, mediaType: 'image/png' });
        expect(sent!.data.byteLength).toBe(3);
        expect(progress).toEqual([2]);
        await expect(result).resolves.toEqual({ path: '$.data.docs.records.r1.photos.0', record: record(3) });
    });

    it('should reject with the code of a failed upload', async () => {
        // Arrange
        const port = uploadPort();
        const uploads = createUploads(port);

        // Act
        const result = uploads.upload('$.data.a', new File(['abc'], 'a.png'));
        await flush();
        uploads.uploaded({ type: 'uploaded', requestId: port.uploads[0]!.requestId, ok: false, code: 'quota', message: 'Full' } as never);

        // Assert
        await expect(result).rejects.toMatchObject({ name: 'StreamError', code: 'quota' });
    });

    it('should refuse a file over MAX_STREAM_BYTES without posting it', async () => {
        // Arrange
        const port = uploadPort();
        const uploads = createUploads(port);
        const file = { size: MAX_STREAM_BYTES + 1, name: 'big', type: '' } as File;

        // Act and Assert
        await expect(uploads.upload('$.data.a', file)).rejects.toMatchObject({ code: 'too_large' });
        expect(port.uploads).toEqual([]);
    });

    it('should post uploadCancel and reject with cancelled when the signal aborts', async () => {
        // Arrange
        const port = uploadPort();
        const uploads = createUploads(port);
        const controller = new AbortController();

        // Act
        const result = uploads.upload('$.data.a', new File(['abc'], 'a.png'), { signal: controller.signal });
        await flush();
        controller.abort();

        // Assert
        await expect(result).rejects.toMatchObject({ code: 'cancelled' });
        expect(port.cancels).toEqual([port.uploads[0]!.requestId]);
    });

    it('should reject with internal when the upload cannot be sent', async () => {
        // Arrange
        const uploads = createUploads(uploadPort(false));

        // Act and Assert
        await expect(uploads.upload('$.data.a', new File(['abc'], 'a.png'))).rejects.toMatchObject({ code: 'internal' });
    });

    it('should reject with offline when the host stays silent for the idle timeout', async () => {
        // Arrange
        vi.useFakeTimers();
        const port = uploadPort();
        const uploads = createUploads(port);
        const file = { size: 3, name: 'a.png', type: 'image/png', arrayBuffer: () => Promise.resolve(new ArrayBuffer(3)) } as unknown as File;
        const result = uploads.upload('$.data.a', file);
        await Promise.resolve();
        await Promise.resolve();
        const caught = result.catch((error: unknown) => error);

        // Act
        vi.advanceTimersByTime(STREAM_IDLE_TIMEOUT_MS + 1);

        // Assert
        expect(await caught).toBeInstanceOf(StreamError);
        expect(((await caught) as StreamError).code).toBe('offline');
    });
});

describe('createStreamReads', () => {
    it('should share one streamRead between reads of the same path and give each a copy of the bytes', async () => {
        // Arrange
        const port = readPort();
        const reads = createStreamReads(port);

        // Act
        const first = reads.readStream('$.data.a.photo');
        const second = reads.readStream('$.data.a.photo');
        reads.data({ type: 'streamData', requestId: port.reads[0]!.requestId, ok: true, record: record(3), data: new Uint8Array([1, 2, 3]).buffer } as never);
        const [a, b] = await Promise.all([first, second]);

        // Assert
        expect(port.reads).toEqual([{ requestId: 1, path: '$.data.a.photo' }]);
        expect(a.record).toEqual(record(3));
        expect([...new Uint8Array(a.data)]).toEqual([1, 2, 3]);
        expect(a.data).not.toBe(b.data);
    });

    it('should answer from the cache only while the record at the path keeps its source', async () => {
        // Arrange
        const port = readPort();
        let source = SOURCE;
        const reads = createStreamReads(port, { sourceAt: () => source });
        const first = reads.readStream('$.data.a.photo');
        reads.data({ type: 'streamData', requestId: 1, ok: true, record: record(3), data: new ArrayBuffer(3) } as never);
        await first;

        // Act
        await reads.readStream('$.data.a.photo');
        const readsBefore = port.reads.length;
        source = OTHER;
        void reads.readStream('$.data.a.photo').catch(() => undefined);

        // Assert
        expect(readsBefore).toBe(1);
        expect(port.reads).toHaveLength(2);
    });

    it('should reject with the code of a failed read and keep nothing', async () => {
        // Arrange
        const port = readPort();
        const reads = createStreamReads(port, { sourceAt: () => SOURCE });

        // Act
        const result = reads.readStream('$.data.a.photo');
        reads.data({ type: 'streamData', requestId: 1, ok: false, code: 'not_found', message: 'Gone' } as never);

        // Assert
        await expect(result).rejects.toMatchObject({ code: 'not_found' });
        expect(reads.cached()).toEqual([]);
    });

    it('should reject an aborted read with cancelled and still cache the answer', async () => {
        // Arrange
        const port = readPort();
        const reads = createStreamReads(port, { sourceAt: () => SOURCE });
        const controller = new AbortController();

        // Act
        const result = reads.readStream('$.data.a.photo', controller.signal);
        controller.abort();
        reads.data({ type: 'streamData', requestId: 1, ok: true, record: record(3), data: new ArrayBuffer(3) } as never);

        // Assert
        await expect(result).rejects.toMatchObject({ code: 'cancelled' });
        expect(reads.cached()).toEqual(['$.data.a.photo']);
    });

    it('should drop the streams no value holds on release and evict past the byte cap', async () => {
        // Arrange
        const port = readPort();
        const held = new Set([SOURCE]);
        const reads = createStreamReads(port, { sourceAt: () => SOURCE, usedSources: () => held, cacheBytes: 5 });
        const a = reads.readStream('$.data.a');
        reads.data({ type: 'streamData', requestId: 1, ok: true, record: record(3), data: new ArrayBuffer(3) } as never);
        await a;
        const b = reads.readStream('$.data.b');
        reads.data({ type: 'streamData', requestId: 2, ok: true, record: record(2, OTHER), data: new ArrayBuffer(2) } as never);
        await b;

        // Act
        reads.release();

        // Assert
        expect(reads.cached()).toEqual(['$.data.a']);
    });

    it('should reject with internal when the read cannot be sent', async () => {
        // Arrange
        const reads = createStreamReads(readPort(false));

        // Act and Assert
        await expect(reads.readStream('$.data.a')).rejects.toMatchObject({ code: 'internal' });
    });
});

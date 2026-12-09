import { createMediaWindows, createUploads, TransferError, unionWindow } from './media.js';
import { MAX_UPLOAD_BYTES, MAX_WINDOW_SEGMENTS, UPLOAD_IDLE_TIMEOUT_MS } from './limits.js';

const record = (size: number) => ({ type: 'image/png', codec: '', size, segments: { s0: { at: 0, bytes: { '@bytes': 'a'.repeat(64), size } } } });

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

function windowPort(sent = true) {
    const opens: { requestId: number; path: string; from: string; count: number }[] = [];
    const closes: string[] = [];
    return {
        opens,
        closes,
        sendOpen(requestId: number, path: string, from: string, count: number): boolean {
            opens.push({ requestId, path, from, count });
            return sent;
        },
        sendClose(path: string): void {
            closes.push(path);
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
        await expect(result).rejects.toMatchObject({ name: 'TransferError', code: 'quota' });
    });

    it('should refuse a file over MAX_UPLOAD_BYTES without posting it', async () => {
        // Arrange
        const port = uploadPort();
        const uploads = createUploads(port);
        const file = { size: MAX_UPLOAD_BYTES + 1, name: 'big', type: '' } as File;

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
        vi.advanceTimersByTime(UPLOAD_IDLE_TIMEOUT_MS + 1);

        // Assert
        expect(await caught).toBeInstanceOf(TransferError);
        expect(((await caught) as TransferError).code).toBe('offline');
    });
});

describe('unionWindow', () => {
    it('should span every range, or keep the latest alone past the most segments', () => {
        // Act and Assert
        expect(unionWindow([])).toBeUndefined();
        expect(unionWindow([{ start: 4, count: 4 }, { start: 2, count: 3 }])).toEqual({ start: 2, count: 6 });
        expect(unionWindow([{ start: 0, count: 4 }, { start: 100, count: 4 }], { start: 100, count: 4 })).toEqual({ start: 100, count: 4 });
        expect(MAX_WINDOW_SEGMENTS).toBe(64);
    });
});

const SEGMENTS = '$.data.clips.records.r1.video.segments';
const windowed = (requestId: number, ok = true) => (ok ? { type: 'mediaWindowed', requestId, ok } : { type: 'mediaWindowed', requestId, ok, code: 'not_found', message: 'Gone' }) as never;

describe('createMediaWindows', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('should post the window and be ready once the host answers', async () => {
        // Arrange
        const port = windowPort();
        const windows = createMediaWindows(port);

        // Act
        const window = windows.open(SEGMENTS, 's4', 4);
        windows.windowed(windowed(port.opens[0]!.requestId));

        // Assert
        await expect(window.ready).resolves.toBeUndefined();
        expect(port.opens).toEqual([{ requestId: 1, path: SEGMENTS, from: 's4', count: 4 }]);
    });

    it('should share one window between readers of the same segments, and close it with the last', async () => {
        // Arrange
        const port = windowPort();
        const windows = createMediaWindows(port);
        const first = windows.open(SEGMENTS, 's0', 4);
        windows.windowed(windowed(1));
        await first.ready;

        // Act
        const second = windows.open(SEGMENTS, 's2', 4);
        windows.windowed(windowed(2));
        await second.ready;
        first.close();
        second.close();

        // Assert
        expect(port.opens.map(({ from, count }) => [from, count])).toEqual([
            ['s0', 4],
            ['s0', 6],
            ['s2', 4]
        ]);
        expect(port.closes).toEqual([SEGMENTS]);
    });

    it('should post a moved window and resolve the move with the answer', async () => {
        // Arrange
        const port = windowPort();
        const windows = createMediaWindows(port);
        const window = windows.open(SEGMENTS, 's0', 4);
        windows.windowed(windowed(1));
        await window.ready;

        // Act
        const moved = window.move('s8', 4);
        windows.windowed(windowed(2));

        // Assert
        await expect(moved).resolves.toBeUndefined();
        expect(port.opens[1]).toEqual({ requestId: 2, path: SEGMENTS, from: 's8', count: 4 });
        await expect(window.move('s8', 4)).resolves.toBeUndefined();
        expect(port.opens).toHaveLength(2);
    });

    it('should reject with the code of a failed window and ask again on the next move', async () => {
        // Arrange
        const port = windowPort();
        const windows = createMediaWindows(port);
        const window = windows.open(SEGMENTS, 's0', 2);

        // Act
        windows.windowed(windowed(1, false));

        // Assert
        await expect(window.ready).rejects.toMatchObject({ name: 'TransferError', code: 'not_found' });
        const again = window.move('s0', 2);
        windows.windowed(windowed(2));
        await expect(again).resolves.toBeUndefined();
    });

    it('should refuse a window that is not valid without posting it', async () => {
        // Arrange
        const port = windowPort();
        const windows = createMediaWindows(port);

        // Act and Assert
        await expect(windows.open(SEGMENTS, 'x0', 2).ready).rejects.toMatchObject({ code: 'internal' });
        await expect(windows.open(SEGMENTS, 's0', MAX_WINDOW_SEGMENTS + 1).ready).rejects.toMatchObject({ code: 'internal' });
        expect(port.opens).toEqual([]);
    });

    it('should reject with offline when the host stays silent, and with cancelled when closed', async () => {
        // Arrange
        vi.useFakeTimers();
        const port = windowPort();
        const windows = createMediaWindows(port, 1000);
        const silent = windows.open(SEGMENTS, 's0', 2).ready.catch((error: unknown) => error);
        const other = windows.open('$.data.b.segments', 's0', 2);
        const closed = other.ready.catch((error: unknown) => error);

        // Act
        other.close();
        vi.advanceTimersByTime(1001);

        // Assert
        expect(await silent).toMatchObject({ code: 'offline' });
        expect(await closed).toMatchObject({ code: 'cancelled' });
        expect(port.closes).toEqual(['$.data.b.segments']);
    });

    it('should close every window on closeAll', () => {
        // Arrange
        const port = windowPort();
        const windows = createMediaWindows(port);
        windows.open(SEGMENTS, 's0', 2).ready.catch(() => undefined);
        windows.open('$.data.b.segments', 's0', 2).ready.catch(() => undefined);

        // Act
        windows.closeAll();

        // Assert
        expect(port.closes).toEqual([SEGMENTS, '$.data.b.segments']);
    });
});

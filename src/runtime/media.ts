import { MAX_UPLOAD_BYTES, MAX_WINDOW_SEGMENTS, MEDIA_WINDOW_TIMEOUT_MS, UPLOAD_IDLE_TIMEOUT_MS } from './limits.js';
import type { JsonObject } from '../core/types.js';
import type { MediaWindowedMessage, TransferErrorCode, UploadedMessage, UploadProgressMessage } from './messages.js';

/**
 * Uploads and segment windows of media records (docs/design/statenet-media.md, "Every byte is state"). A stored file is
 * a media record in state: its `init` and segments are base64url text at state paths, written by the server for an
 * upload and by a publisher for live media. Components read the bytes from the store; a segment the store holds as a
 * byte reference is read by opening a window over the record's `segments`, which the host's sync client fills
 */

/** What `upload`, a media window and `exportFile` reject with: `code` is the host's, or `offline`, `cancelled`, `too_large` or `internal` raised here */
export class TransferError extends Error {
    readonly code: TransferErrorCode;

    constructor(code: TransferErrorCode, message: string) {
        super(message);
        this.name = 'TransferError';
        this.code = code;
    }
}

/** How far an upload has come, in bytes of the file */
export interface UploadProgress {
    loaded: number;
    total: number;
}

/** The third argument of the `upload` hook */
export interface UploadOptions {
    /** Called for each `uploadProgress` the host sends */
    onProgress?(progress: UploadProgress): void;
    /** Aborting it posts `uploadCancel` and rejects the upload with `cancelled` */
    signal?: AbortSignal;
}

/** Where the server put the record of an upload, and the record */
export interface UploadResult {
    /** The state path of the record: the path asked for, or the new item's path when that path holds a list */
    path: string;
    /** A media record (its bytes as references), or an imported text record for a text upload */
    record: JsonObject;
}

/**
 * The hook components use to upload a file. `path` is the resolved state path where the record goes; when the value
 * there is a list, the server appends the record and answers the item's path. It resolves with the record and its
 * path and rejects with a `TransferError`
 */
export type Upload = (path: string, file: File, options?: UploadOptions) => Promise<UploadResult>;

export interface UploadPort {
    /** Posts an `upload` with its `data` buffer in the transfer list; false when the message was not sent */
    sendUpload(message: { requestId: number; path: string; name: string; size: number; mediaType: string; data: ArrayBuffer }): boolean;
    sendCancel(requestId: number): void;
}

export interface Uploads {
    upload: Upload;
    /** Routes an `uploadProgress`; a request that is not waiting is ignored */
    progress(message: UploadProgressMessage): void;
    /** Routes an `uploaded`; a request that is not waiting is ignored */
    uploaded(message: UploadedMessage): void;
    /** Cancels every waiting upload: posts `uploadCancel` and rejects each with `cancelled` */
    cancelAll(): void;
}

interface PendingUpload {
    options: UploadOptions;
    resolve(result: UploadResult): void;
    reject(error: TransferError): void;
    timer: ReturnType<typeof setTimeout> | undefined;
    abort: (() => void) | undefined;
}

/** The uploads a runtime has under way. With no `uploadProgress` or `uploaded` for `UPLOAD_IDLE_TIMEOUT_MS` an upload rejects with `offline` */
export function createUploads(port: UploadPort): Uploads {
    const pending = new Map<number, PendingUpload>();
    let lastId = 0;

    function finish(requestId: number): PendingUpload | undefined {
        const entry = pending.get(requestId);
        if (!entry) return undefined;
        pending.delete(requestId);
        if (entry.timer !== undefined) clearTimeout(entry.timer);
        if (entry.abort) entry.options.signal?.removeEventListener('abort', entry.abort);
        return entry;
    }

    function armTimer(requestId: number, entry: PendingUpload): void {
        if (entry.timer !== undefined) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
            finish(requestId)?.reject(new TransferError('offline', 'The host did not answer'));
        }, UPLOAD_IDLE_TIMEOUT_MS);
    }

    function cancel(requestId: number): void {
        const entry = finish(requestId);
        if (!entry) return;
        port.sendCancel(requestId);
        entry.reject(new TransferError('cancelled', 'The upload was cancelled'));
    }

    async function upload(path: string, file: File, options: UploadOptions = {}): Promise<UploadResult> {
        if (options.signal?.aborted) throw new TransferError('cancelled', 'The upload was cancelled');
        if (file.size > MAX_UPLOAD_BYTES) throw new TransferError('too_large', 'The file is larger than the limit');
        const data = await file.arrayBuffer();
        if (options.signal?.aborted) throw new TransferError('cancelled', 'The upload was cancelled');
        lastId += 1;
        const requestId = lastId;
        return new Promise<UploadResult>((resolve, reject) => {
            const entry: PendingUpload = { options, resolve, reject, timer: undefined, abort: undefined };
            pending.set(requestId, entry);
            if (options.signal) {
                entry.abort = () => cancel(requestId);
                options.signal.addEventListener('abort', entry.abort, { once: true });
            }
            const sent = port.sendUpload({ requestId, path, name: file.name, size: data.byteLength, mediaType: file.type, data });
            if (!sent) {
                finish(requestId);
                reject(new TransferError('internal', 'The upload could not be sent'));
                return;
            }
            armTimer(requestId, entry);
        });
    }

    return {
        upload,
        progress(message): void {
            const entry = pending.get(message.requestId);
            if (!entry) return;
            armTimer(message.requestId, entry);
            entry.options.onProgress?.({ loaded: message.loaded, total: message.total });
        },
        uploaded(message): void {
            const entry = finish(message.requestId);
            if (!entry) return;
            if (message.ok) entry.resolve({ path: message.path, record: message.record });
            else entry.reject(new TransferError(message.code, message.message));
        },
        cancelAll(): void {
            for (const requestId of [...pending.keys()]) cancel(requestId);
        }
    };
}

/** The key of the segment at `index` in a window: `s0`, `s1`, … */
const SEGMENT_KEY = /^s(0|[1-9][0-9]*)$/;

/** True when `key` is a segment key (`s<n>`, no leading zero) */
export function isSegmentKey(key: unknown): key is string {
    return typeof key === 'string' && SEGMENT_KEY.test(key);
}

/** A range of segments by index: `start` and how many */
export interface SegmentRange {
    start: number;
    count: number;
}

/**
 * The one window the host opens for several readers of the same `segments`: from the lowest start to the highest end.
 * When that spans more than `MAX_WINDOW_SEGMENTS`, the reader that moved last (`latest`) gets its own range alone;
 * undefined when there is no range
 */
export function unionWindow(ranges: readonly SegmentRange[], latest?: SegmentRange): SegmentRange | undefined {
    if (ranges.length === 0) return undefined;
    const start = Math.min(...ranges.map((range) => range.start));
    const end = Math.max(...ranges.map((range) => range.start + range.count));
    if (end - start <= MAX_WINDOW_SEGMENTS) return { start, count: end - start };
    const own = latest ?? (ranges[ranges.length - 1] as SegmentRange);
    return { start: own.start, count: Math.min(own.count, MAX_WINDOW_SEGMENTS) };
}

/**
 * A window a component holds over the `segments` of a media record: while it is open, the segments in it (and the
 * ones appended after them, for live media) are text in the store, not byte references
 */
export interface MediaWindow {
    /** Resolves once the host has written the window's segments to the store; rejects with a `TransferError` */
    readonly ready: Promise<void>;
    /** Moves the window to `count` segments from the key `from`; resolves once they are in the store */
    move(from: string, count: number): Promise<void>;
    /** Closes the window; the host closes its own once no window of the runtime covers the segments */
    close(): void;
}

/**
 * The hook components use to open a window over a media record's `segments` (the resolved state path of the
 * `segments` map), `count` segments (at most `MAX_WINDOW_SEGMENTS`) from the key `from`
 */
export type OpenMediaWindow = (segmentsPath: string, from: string, count: number) => MediaWindow;

export interface MediaWindowPort {
    /** Posts a `mediaWindow`; false when the message was not sent */
    sendOpen(requestId: number, path: string, from: string, count: number): boolean;
    /** Posts a `mediaWindowClose` */
    sendClose(path: string): void;
}

export interface MediaWindows {
    open: OpenMediaWindow;
    /** Routes a `mediaWindowed`; an answer no window waits for is ignored */
    windowed(message: MediaWindowedMessage): void;
    /** Closes every window: posts `mediaWindowClose` for each path and rejects the waiting ones with `cancelled` */
    closeAll(): void;
}

interface Waiter {
    requestId: number;
    resolve(): void;
    reject(error: TransferError): void;
    timer: ReturnType<typeof setTimeout>;
}

interface Handle {
    range: SegmentRange;
    waiters: Set<Waiter>;
}

interface PathWindow {
    handles: Set<Handle>;
    /** The range the host was asked for last, and the request that asked */
    sent: SegmentRange | undefined;
    sentId: number;
    /** The last request the host answered */
    answeredId: number;
    /** The answer to the last request when it failed */
    failure: TransferError | undefined;
}

function rangeOf(from: string, count: number): SegmentRange | undefined {
    if (!isSegmentKey(from) || !Number.isSafeInteger(count) || count < 1 || count > MAX_WINDOW_SEGMENTS) return undefined;
    return { start: Number(from.slice(1)), count };
}

function sameRange(left: SegmentRange | undefined, right: SegmentRange | undefined): boolean {
    return left !== undefined && right !== undefined && left.start === right.start && left.count === right.count;
}

/**
 * The media windows of a runtime. Windows over the same `segments` share one `mediaWindow` to the host, the union of
 * their ranges (`unionWindow`); a move that changes the union posts it again, and the last window to close posts
 * `mediaWindowClose`. A window is ready once the host answers the request that covers it, after the writes that put
 * its segments in the store; with no answer for `MEDIA_WINDOW_TIMEOUT_MS` it rejects with `offline`
 */
export function createMediaWindows(port: MediaWindowPort, timeoutMs: number = MEDIA_WINDOW_TIMEOUT_MS): MediaWindows {
    const windows = new Map<string, PathWindow>();
    const requests = new Map<number, string>();
    let lastId = 0;

    function settle(waiter: Waiter, handle: Handle, error?: TransferError): void {
        clearTimeout(waiter.timer);
        handle.waiters.delete(waiter);
        if (error) waiter.reject(error);
        else waiter.resolve();
    }

    /** Posts the union of the path's ranges when it changed; gives the request the handle waits for */
    function update(path: string, entry: PathWindow, latest: SegmentRange | undefined): number | TransferError {
        const union = unionWindow([...entry.handles].map((handle) => handle.range), latest);
        if (union === undefined) return entry.sentId;
        if (sameRange(union, entry.sent) && entry.failure === undefined) return entry.sentId;
        lastId += 1;
        const requestId = lastId;
        if (!port.sendOpen(requestId, path, `s${union.start}`, union.count)) return new TransferError('internal', 'The window could not be asked for');
        entry.sent = union;
        entry.sentId = requestId;
        entry.failure = undefined;
        requests.set(requestId, path);
        return requestId;
    }

    function wait(path: string, entry: PathWindow, handle: Handle, requestId: number): Promise<void> {
        if (requestId <= entry.answeredId && entry.failure === undefined) return Promise.resolve();
        return new Promise<void>((resolve, reject) => {
            const waiter: Waiter = {
                requestId,
                resolve,
                reject,
                timer: setTimeout(() => settle(waiter, handle, new TransferError('offline', 'The host did not answer')), timeoutMs)
            };
            handle.waiters.add(waiter);
        });
    }

    function ask(path: string, entry: PathWindow, handle: Handle): Promise<void> {
        const requestId = update(path, entry, handle.range);
        if (requestId instanceof TransferError) return Promise.reject(requestId);
        return wait(path, entry, handle, requestId);
    }

    function closeHandle(path: string, handle: Handle): void {
        const entry = windows.get(path);
        if (!entry || !entry.handles.delete(handle)) return;
        for (const waiter of [...handle.waiters]) settle(waiter, handle, new TransferError('cancelled', 'The window was closed'));
        if (entry.handles.size === 0) {
            windows.delete(path);
            port.sendClose(path);
            return;
        }
        // The union may shrink; a window that could not be asked for again keeps the wider one the host has
        update(path, entry, undefined);
    }

    function open(segmentsPath: string, from: string, count: number): MediaWindow {
        const range = rangeOf(from, count);
        if (range === undefined) {
            const refused = Promise.reject(new TransferError('internal', 'The window is not valid'));
            refused.catch(() => undefined);
            return { ready: refused, move: () => Promise.reject(new TransferError('internal', 'The window is not valid')), close: () => undefined };
        }
        let entry = windows.get(segmentsPath);
        if (!entry) {
            entry = { handles: new Set(), sent: undefined, sentId: 0, answeredId: 0, failure: undefined };
            windows.set(segmentsPath, entry);
        }
        const handle: Handle = { range, waiters: new Set() };
        entry.handles.add(handle);
        const ready = ask(segmentsPath, entry, handle);
        let closed = false;
        return {
            ready,
            move(nextFrom: string, nextCount: number): Promise<void> {
                const next = rangeOf(nextFrom, nextCount);
                const current = windows.get(segmentsPath);
                if (closed || current === undefined) return Promise.reject(new TransferError('cancelled', 'The window was closed'));
                if (next === undefined) return Promise.reject(new TransferError('internal', 'The window is not valid'));
                handle.range = next;
                return ask(segmentsPath, current, handle);
            },
            close(): void {
                if (closed) return;
                closed = true;
                closeHandle(segmentsPath, handle);
            }
        };
    }

    return {
        open,
        windowed(message): void {
            const path = requests.get(message.requestId);
            if (path === undefined) return;
            for (const [id, at] of requests) if (at === path && id <= message.requestId) requests.delete(id);
            const entry = windows.get(path);
            if (!entry) return;
            entry.answeredId = Math.max(entry.answeredId, message.requestId);
            const error = message.ok ? undefined : new TransferError(message.code, message.message);
            if (error && message.requestId === entry.sentId) entry.failure = error;
            for (const handle of entry.handles) {
                for (const waiter of [...handle.waiters]) if (waiter.requestId <= message.requestId) settle(waiter, handle, error);
            }
        },
        closeAll(): void {
            for (const [path, entry] of [...windows]) {
                for (const handle of [...entry.handles]) closeHandle(path, handle);
            }
            requests.clear();
        }
    };
}

import { MAX_STREAM_BYTES, STREAM_CACHE_BYTES, STREAM_IDLE_TIMEOUT_MS, STREAM_READ_TIMEOUT_MS } from './limits.js';
import type { JsonObject } from '../core/types.js';
import type { StreamDataMessage, StreamErrorCode, UploadedMessage, UploadProgressMessage } from './messages.js';

/**
 * Uploads and reads of stored media (docs/design/statenet-media.md, "Stored media are streams"). A stored file is a
 * stream record in state, written by the server; components name a record by the state path that holds it, never by
 * its hash. Bytes pass through the runtime to the host and back; only reads are cached
 */

/** What `upload`, `readStream` and `exportFile` reject with: `code` is the host's, or `offline`, `cancelled`, `too_large` or `internal` raised here */
export class StreamError extends Error {
    readonly code: StreamErrorCode;

    constructor(code: StreamErrorCode, message: string) {
        super(message);
        this.name = 'StreamError';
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
    /** A stream record, or an imported text record for a text upload */
    record: JsonObject;
}

/**
 * The hook components use to upload a file. `path` is the resolved state path where the record goes; when the value
 * there is a list, the server appends the record and answers the item's path. It resolves with the record and its
 * path and rejects with a `StreamError`
 */
export type Upload = (path: string, file: File, options?: UploadOptions) => Promise<UploadResult>;

/** A stored stream as `readStream` gives it: the record and a copy of its bytes, which the caller may keep or transfer */
export interface StreamData {
    record: JsonObject;
    data: ArrayBuffer;
}

/**
 * The hook components use to read the bytes of the stream whose record is at `path`. It rejects with a `StreamError`
 * (`not_found`, `unauthorized`, `offline`, `too_large`, `cancelled`, `internal`); aborting `signal` rejects with
 * `cancelled`, and the host's answer is still kept for the next read
 */
export type ReadStream = (path: string, signal?: AbortSignal) => Promise<StreamData>;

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
    reject(error: StreamError): void;
    timer: ReturnType<typeof setTimeout> | undefined;
    abort: (() => void) | undefined;
}

/** The uploads a runtime has under way. With no `uploadProgress` or `uploaded` for `STREAM_IDLE_TIMEOUT_MS` an upload rejects with `offline` */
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
            finish(requestId)?.reject(new StreamError('offline', 'The host did not answer'));
        }, STREAM_IDLE_TIMEOUT_MS);
    }

    function cancel(requestId: number): void {
        const entry = finish(requestId);
        if (!entry) return;
        port.sendCancel(requestId);
        entry.reject(new StreamError('cancelled', 'The upload was cancelled'));
    }

    async function upload(path: string, file: File, options: UploadOptions = {}): Promise<UploadResult> {
        if (options.signal?.aborted) throw new StreamError('cancelled', 'The upload was cancelled');
        if (file.size > MAX_STREAM_BYTES) throw new StreamError('too_large', 'The file is larger than the limit');
        const data = await file.arrayBuffer();
        if (options.signal?.aborted) throw new StreamError('cancelled', 'The upload was cancelled');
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
                reject(new StreamError('internal', 'The upload could not be sent'));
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
            else entry.reject(new StreamError(message.code, message.message));
        },
        cancelAll(): void {
            for (const requestId of [...pending.keys()]) cancel(requestId);
        }
    };
}

export interface StreamReadPort {
    /** Posts a `streamRead`; false when the message was not sent */
    sendRead(requestId: number, path: string): boolean;
}

export interface StreamReadsOptions {
    /** The `source` of the record at a state path now; a cached read is used only while the record still has its source */
    sourceAt?(path: string): string | undefined;
    /** The sources among `sources` that a value of the app still holds; every cached stream counts as used when absent */
    usedSources?(sources: readonly string[]): ReadonlySet<string>;
    /** The most bytes the cache keeps; `STREAM_CACHE_BYTES` when absent */
    cacheBytes?: number;
    /** How long a read waits for `streamData`; `STREAM_READ_TIMEOUT_MS` when absent */
    timeoutMs?: number;
}

export interface StreamReads {
    readStream: ReadStream;
    /** Routes a `streamData`; a request that is not waiting is ignored */
    data(message: StreamDataMessage): void;
    /** Drops the cached streams whose source no value of the app holds (`usedSources`) */
    release(): void;
    /** The paths of the cached streams, least recently read first */
    cached(): string[];
    /** Rejects every waiting read with `cancelled` and empties the cache */
    cancelAll(): void;
}

interface Waiter {
    resolve(data: StreamData): void;
    reject(error: StreamError): void;
    signal: AbortSignal | undefined;
    abort: (() => void) | undefined;
}

interface ReadRequest {
    path: string;
    waiters: Set<Waiter>;
    timer: ReturnType<typeof setTimeout>;
}

/** A copy of the cached bytes, so a caller that transfers or changes its buffer leaves the cache whole */
function copyOf(entry: StreamData): StreamData {
    return { record: { ...entry.record }, data: entry.data.slice(0) };
}

function sourceOf(record: JsonObject): string | undefined {
    return typeof record['source'] === 'string' ? record['source'] : undefined;
}

/**
 * The stream reads of a runtime. Reads of the same path share one `streamRead`; the bytes of each answer are kept by
 * path and source up to `cacheBytes`, so a node that draws again does not ask the host again while the record at the
 * path keeps its source. Past the cap the streams no value holds go first, then the least recently read; `release()`
 * drops the streams no value holds at any time
 */
export function createStreamReads(port: StreamReadPort, options: StreamReadsOptions = {}): StreamReads {
    const cacheBytes = options.cacheBytes ?? STREAM_CACHE_BYTES;
    const timeoutMs = options.timeoutMs ?? STREAM_READ_TIMEOUT_MS;
    /** By path, in the order of the last read (a Map keeps insertion order) */
    const cache = new Map<string, StreamData>();
    const requests = new Map<number, ReadRequest>();
    const byPath = new Map<string, number>();
    let total = 0;
    let lastId = 0;

    function drop(path: string): void {
        const entry = cache.get(path);
        if (!entry) return;
        cache.delete(path);
        total -= entry.data.byteLength;
    }

    function unused(): string[] {
        if (!options.usedSources) return [];
        const entries = [...cache.entries()];
        const used = options.usedSources(entries.map(([, entry]) => sourceOf(entry.record) ?? ''));
        return entries.filter(([, entry]) => !used.has(sourceOf(entry.record) ?? '')).map(([path]) => path);
    }

    function store(path: string, entry: StreamData): void {
        drop(path);
        const size = entry.data.byteLength;
        if (size > cacheBytes) return;
        if (total + size > cacheBytes) for (const free of unused()) drop(free);
        for (const oldest of cache.keys()) {
            if (total + size <= cacheBytes) break;
            drop(oldest);
        }
        cache.set(path, entry);
        total += size;
    }

    function finish(requestId: number): ReadRequest | undefined {
        const request = requests.get(requestId);
        if (!request) return undefined;
        requests.delete(requestId);
        byPath.delete(request.path);
        clearTimeout(request.timer);
        for (const waiter of request.waiters) if (waiter.abort) waiter.signal?.removeEventListener('abort', waiter.abort);
        return request;
    }

    function request(path: string): ReadRequest | undefined {
        const known = byPath.get(path);
        if (known !== undefined) return requests.get(known);
        lastId += 1;
        const requestId = lastId;
        const timer = setTimeout(() => {
            for (const waiter of finish(requestId)?.waiters ?? []) waiter.reject(new StreamError('offline', 'The host did not answer'));
        }, timeoutMs);
        const created: ReadRequest = { path, waiters: new Set(), timer };
        requests.set(requestId, created);
        byPath.set(path, requestId);
        if (!port.sendRead(requestId, path)) {
            finish(requestId);
            return undefined;
        }
        return created;
    }

    function readStream(path: string, signal?: AbortSignal): Promise<StreamData> {
        if (signal?.aborted) return Promise.reject(new StreamError('cancelled', 'The read was cancelled'));
        const hit = cache.get(path);
        if (hit) {
            const current = options.sourceAt?.(path);
            if (current !== undefined && current === sourceOf(hit.record)) {
                // Read again: it moves to the end, the most recently read
                cache.delete(path);
                cache.set(path, hit);
                return Promise.resolve(copyOf(hit));
            }
            drop(path);
        }
        const pending = request(path);
        if (!pending) return Promise.reject(new StreamError('internal', 'The read could not be sent'));
        return new Promise<StreamData>((resolve, reject) => {
            const waiter: Waiter = { resolve, reject, signal, abort: undefined };
            if (signal) {
                waiter.abort = () => {
                    pending.waiters.delete(waiter);
                    reject(new StreamError('cancelled', 'The read was cancelled'));
                };
                signal.addEventListener('abort', waiter.abort, { once: true });
            }
            pending.waiters.add(waiter);
        });
    }

    return {
        readStream,
        data(message): void {
            const pending = requests.get(message.requestId);
            if (!pending) return;
            finish(message.requestId);
            if (!message.ok) {
                for (const waiter of pending.waiters) waiter.reject(new StreamError(message.code, message.message));
                return;
            }
            const entry: StreamData = { record: { ...message.record }, data: message.data };
            store(pending.path, entry);
            for (const waiter of pending.waiters) waiter.resolve(copyOf(entry));
        },
        release(): void {
            for (const path of unused()) drop(path);
        },
        cached: () => [...cache.keys()],
        cancelAll(): void {
            for (const requestId of [...requests.keys()]) {
                for (const waiter of finish(requestId)?.waiters ?? []) waiter.reject(new StreamError('cancelled', 'The read was cancelled'));
            }
            cache.clear();
            total = 0;
        }
    };
}

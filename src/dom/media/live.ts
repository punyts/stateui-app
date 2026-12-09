import { MediaError } from '../../core/media/types.js';
import type { MediaRecord } from '../../core/media/types.js';
import { base64UrlEncode, segmentKey } from '../../core/media/record.js';
import { WebmSplitter } from '../../core/media/webm.js';
import type { WebmChunk, WebmHeader } from '../../core/media/webm.js';
import type { JsonValue } from '../../core/types.js';

/**
 * Live media (docs/design/statenet-media.md, "Writing", R4): a publisher records a `MediaStream` with the browser's
 * `MediaRecorder` as WebM, splits the bytes into the initialization segment and one segment per Cluster
 * (`WebmSplitter`), and writes them to a media record in state as they are made: the record with `live: true` first,
 * then `init` once, then each segment at `segments.s<n>` with the record's `size`. The store posts each write as a
 * change, which the sync client sends; readers with a window open over the segments receive the appends. When the
 * recording stops, the record gets its `duration` and `live: false`, and is then a recording like any other
 */

/** Where a publisher writes: the store of the component, by resolved state path */
export interface LiveWriter {
    set(path: string, value: JsonValue): void;
}

/** The WebM types tried for a stream with video, best first */
const VIDEO_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/** The WebM types tried for a stream of sound only */
const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/webm'];

/** The bits a second a publisher asks for video, so a Cluster of a few seconds stays well under a segment's 2 MiB */
export const LIVE_VIDEO_BITS = 2_500_000;

/** How often the recorder hands over its bytes, in milliseconds */
export const LIVE_TIMESLICE_MS = 1000;

/**
 * The `MediaRecorder` type for a stream: a WebM type with video when the stream has a video track, else one of sound
 * only; undefined when the browser records none of them (`supported` is `MediaRecorder.isTypeSupported`)
 */
export function liveMimeType(tracks: { video: boolean; audio: boolean }, supported: (type: string) => boolean): string | undefined {
    if (!tracks.video && !tracks.audio) return undefined;
    return (tracks.video ? VIDEO_TYPES : AUDIO_TYPES).find((type) => supported(type));
}

/** A media record being written live: what the writes so far made of it */
export interface LiveRecord {
    /** Writes what one push of the splitter gave: the codec, size and `init` once the header is known, then the segments */
    add(chunk: WebmChunk, header: WebmHeader | undefined): void;
    /** Writes the `duration` and `live: false`, and gives the record as written (its bytes as text) */
    end(duration: number): MediaRecord;
}

/**
 * Starts a live record at `path`: writes `{ type, codec: '', size: 0, live: true, segments: {} }` (and `name` when
 * given), then each `add` writes only the keys it changes, so every write is small but a segment
 */
export function startLiveRecord(writer: LiveWriter, path: string, type: string, name?: string): LiveRecord {
    const record: MediaRecord = { type, codec: '', size: 0, ...(name === undefined ? {} : { name }), live: true, segments: {} };
    writer.set(path, { ...record, segments: {} } as unknown as JsonValue);
    let next = 0;
    let headed = false;
    return {
        add(chunk, header): void {
            if (!headed && header !== undefined) {
                headed = true;
                record.type = header.type;
                record.codec = header.codec;
                writer.set(`${path}.type`, header.type);
                writer.set(`${path}.codec`, header.codec);
                if (header.width !== undefined) {
                    record.width = header.width;
                    writer.set(`${path}.width`, header.width);
                }
                if (header.height !== undefined) {
                    record.height = header.height;
                    writer.set(`${path}.height`, header.height);
                }
            }
            if (chunk.init !== undefined) {
                const init = base64UrlEncode(chunk.init);
                record.init = init;
                record.size += chunk.init.byteLength;
                writer.set(`${path}.init`, init);
            }
            for (const segment of chunk.segments) {
                const key = segmentKey(next);
                next += 1;
                const value = { at: segment.at, bytes: base64UrlEncode(segment.bytes) };
                record.segments[key] = value;
                record.size += segment.bytes.byteLength;
                writer.set(`${path}.segments.${key}`, value);
            }
            if (chunk.init !== undefined || chunk.segments.length > 0) writer.set(`${path}.size`, record.size);
        },
        end(duration): MediaRecord {
            record.duration = Math.round(Math.max(0, duration) * 1000) / 1000;
            record.live = false;
            writer.set(`${path}.duration`, record.duration);
            writer.set(`${path}.live`, false);
            return record;
        }
    };
}

/** What `publishLive` rejects with: `unsupported_type` without a recorder for the stream, `too_large` for a Cluster over a segment, `internal` otherwise */
export interface LiveFailure {
    code: 'unsupported_type' | 'too_large' | 'internal';
}

/** A live publication under way */
export interface LivePublication {
    /** Resolves with the record once the recorder stopped and the record is a recording; rejects with a `LiveFailure` */
    readonly done: Promise<MediaRecord>;
    /** Stops the recording; the last segment is written, then `live: false` */
    stop(): void;
}

export interface LiveOptions {
    /** The `name` the record carries */
    name?: string;
    /** Stops the recording when it aborts, as `stop` does */
    signal?: AbortSignal;
}

/**
 * Publishes a `MediaStream` as a live media record at the resolved state `path` (`startLiveRecord`) until `stop` is
 * called or `signal` aborts. The tracks of the stream are left running: the caller owns the stream
 */
export function publishLive(writer: LiveWriter, path: string, stream: MediaStream, options: LiveOptions = {}): LivePublication {
    const Recorder = (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
    const mimeType = Recorder === undefined ? undefined : liveMimeType({ video: stream.getVideoTracks().length > 0, audio: stream.getAudioTracks().length > 0 }, (type) => Recorder.isTypeSupported(type));
    if (Recorder === undefined || mimeType === undefined || options.signal?.aborted === true) {
        const failed = Promise.reject<MediaRecord>({ code: Recorder === undefined || mimeType === undefined ? 'unsupported_type' : 'internal' } satisfies LiveFailure);
        failed.catch(() => undefined);
        return { done: failed, stop: () => undefined };
    }
    const video = mimeType.startsWith('video/');
    const recorder = new Recorder(stream, { mimeType, ...(video ? { videoBitsPerSecond: LIVE_VIDEO_BITS } : {}) });
    const splitter = new WebmSplitter();
    const live = startLiveRecord(writer, path, video ? 'video/webm' : 'audio/webm', options.name);
    const started = performance.now();
    let failure: LiveFailure | undefined;
    /** The pushes in the order the recorder handed the bytes over: reading a Blob is asynchronous */
    let queue: Promise<void> = Promise.resolve();
    const stop = (): void => {
        if (recorder.state !== 'inactive') recorder.stop();
    };
    const take = (bytes: Uint8Array | undefined): void => {
        if (failure !== undefined) return;
        try {
            const chunk = bytes === undefined ? splitter.end() : splitter.push(bytes);
            live.add(chunk, splitter.header);
        } catch (error) {
            failure = { code: error instanceof MediaError && error.code === 'SUI-MEDIA-SEGMENT' ? 'too_large' : 'internal' };
            stop();
        }
    };
    const done = new Promise<MediaRecord>((resolve, reject) => {
        recorder.ondataavailable = (event: BlobEvent) => {
            if (event.data.size === 0) return;
            const data = event.data;
            queue = queue.then(async () => take(new Uint8Array(await data.arrayBuffer())));
        };
        recorder.onstop = () => {
            options.signal?.removeEventListener('abort', stop);
            queue = queue.then(() => {
                take(undefined);
                const record = live.end((performance.now() - started) / 1000);
                if (failure === undefined) resolve(record);
                else reject(failure);
            });
        };
        recorder.onerror = () => {
            failure ??= { code: 'internal' };
            stop();
        };
    });
    done.catch(() => undefined);
    options.signal?.addEventListener('abort', stop, { once: true });
    recorder.start(LIVE_TIMESLICE_MS);
    return { done, stop };
}

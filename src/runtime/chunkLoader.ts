import { isReported, report } from '@punyts/core';
import { REPORT, elapsed, reportClock } from '../core/report.js';
import { CHUNK_LOAD_TIMEOUT_MS } from './limits.js';

/** The one global the 3D chunk script sets (`@punyts/stateui-3d`) */
export const SCENE3D_GLOBAL = '__stateui3d';

/**
 * What the 3D chunk puts in `globalThis.__stateui3d`: its version and the renderer's `createScene3d`. Typed loosely here,
 * as the runtime has no dependency on `@punyts/stateui-3d`; the `scene3d` controller uses the package's own types
 */
export interface Scene3dChunk {
    readonly version: string;
    readonly createScene3d: (...args: never[]) => unknown;
}

/**
 * Why a chunk did not load: `load_failed` (the script was not served: a 404 or no network), `script_error` (the script
 * ran but threw, or did not set its global) or `timeout` (no answer within `CHUNK_LOAD_TIMEOUT_MS`)
 */
export type ChunkLoadErrorCode = 'load_failed' | 'script_error' | 'timeout';

/** What a chunk load rejects with: the `load3d` hook's and a runtime package's */
export class ChunkLoadError extends Error {
    constructor(
        readonly code: ChunkLoadErrorCode,
        message: string
    ) {
        super(message);
        this.name = 'ChunkLoadError';
    }
}

/**
 * The hook that loads the 3D renderer chunk and resolves with `globalThis.__stateui3d`; it rejects with a `ChunkLoadError`.
 * Every call after the first returns the same promise
 */
export type Load3d = () => Promise<Scene3dChunk>;

export interface ChunkLoaderOptions {
    /** How long a load waits for the script; `CHUNK_LOAD_TIMEOUT_MS` when absent */
    timeoutMs?: number;
    /** Where the chunk scripts are, ending in `/`: `./` (beside the frame's page) when absent */
    base?: string;
}

/** One chunk to load: its script file beside the others, what it is called in reports, and how to read what it set */
export interface ChunkRequest<T> {
    /** The script's file name, `<hash>.js`; the load is kept by it */
    readonly file: string;
    /** The chunk's name for reports and messages: `3d`, or a runtime package's name */
    readonly chunk: string;
    /** What the script set once it ran; undefined when it set nothing usable */
    readonly read: (window: Window | null) => T | undefined;
}

export interface ChunkLoader {
    /** The `load3d` hook for the chunk named `hash`: one `<script src="<base><hash>.js">` for each hash, however often it is called */
    load3d(hash: string): Load3d;
    /** Loads one chunk script, once for each file: every later call with the same file returns the same promise */
    load<T>(request: ChunkRequest<T>): Promise<T>;
    /** True for an error event of a chunk script that is still loading: its load rejects with `script_error`, so the window's error report skips it */
    owns(event: Event): boolean;
    /** Stops the timers of the loads that are still waiting; they never settle */
    dispose(): void;
}

function isChunk(value: unknown): value is Scene3dChunk {
    if (typeof value !== 'object' || value === null) return false;
    const chunk = value as Partial<Scene3dChunk>;
    return typeof chunk.version === 'string' && typeof chunk.createScene3d === 'function';
}

interface Pending {
    script: HTMLScriptElement;
    timer: ReturnType<typeof setTimeout> | undefined;
    /** The message of an error the script threw while it ran */
    thrown: string | undefined;
}

/**
 * The chunk loads of a runtime or a page. A chunk is a classic script added to `doc`'s head, `<base><hash>.js` beside the
 * runtime page, which the frame's policy (`script-src 'self'`) allows; a module could not run in a frame of opaque
 * origin. A load resolves when the script has run and set what `read` looks for, and rejects with a `ChunkLoadError`
 * when the script element fails (`load_failed`), when it ran without setting it or threw (`script_error`), or after
 * `timeoutMs` (`timeout`). Loads are kept by file for the life of the loader, so a second document does not load a
 * chunk again
 */
export function createChunkLoader(doc: Document, options: ChunkLoaderOptions = {}): ChunkLoader {
    const timeoutMs = options.timeoutMs ?? CHUNK_LOAD_TIMEOUT_MS;
    const base = options.base ?? './';
    const loads = new Map<string, Promise<unknown>>();
    const pending = new Set<Pending>();

    function start<T>(request: ChunkRequest<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const script = doc.createElement('script');
            const entry: Pending = { script, timer: undefined, thrown: undefined };
            const settle = (): boolean => {
                if (!pending.has(entry)) return false;
                pending.delete(entry);
                clearTimeout(entry.timer);
                script.onload = null;
                script.onerror = null;
                return true;
            };
            script.onload = () => {
                if (!settle()) return;
                const value = entry.thrown === undefined ? request.read(doc.defaultView) : undefined;
                if (value !== undefined) resolve(value);
                else reject(new ChunkLoadError('script_error', entry.thrown ?? `The ${request.chunk} chunk set nothing it should`));
            };
            script.onerror = () => {
                if (settle()) reject(new ChunkLoadError('load_failed', `The ${request.chunk} chunk script could not be loaded`));
            };
            entry.timer = setTimeout(() => {
                if (settle()) reject(new ChunkLoadError('timeout', `The ${request.chunk} chunk did not load within ${timeoutMs} ms`));
            }, timeoutMs);
            pending.add(entry);
            script.src = `${base}${request.file}`;
            (doc.head ?? doc.documentElement).append(script);
        });
    }

    function load<T>(request: ChunkRequest<T>): Promise<T> {
        let loading = loads.get(request.file) as Promise<T> | undefined;
        if (loading === undefined) {
            const started = reportClock();
            const fields = { chunk: request.chunk, file: request.file };
            if (isReported(REPORT.mount)) report(REPORT.mount, 'Lazy chunk loading', fields);
            loading = start(request);
            loading.then(
                () => {
                    if (isReported(REPORT.mount)) report(REPORT.mount, 'Lazy chunk loaded', { ...fields, ms: elapsed(started) });
                },
                (error: unknown) => {
                    if (isReported(REPORT.mount)) report(REPORT.mount, 'Lazy chunk failed', { ...fields, code: error instanceof ChunkLoadError ? error.code : 'script_error', ms: elapsed(started) });
                }
            );
            loads.set(request.file, loading);
        }
        return loading;
    }

    return {
        load3d(hash) {
            const request: ChunkRequest<Scene3dChunk> = {
                file: `${hash}.js`,
                chunk: '3d',
                read: (view) => {
                    const chunk: unknown = (view as unknown as Record<string, unknown> | null)?.[SCENE3D_GLOBAL];
                    return isChunk(chunk) ? chunk : undefined;
                }
            };
            return () => load(request);
        },
        load,
        owns(event) {
            const { filename, message } = event as Partial<ErrorEvent>;
            if (typeof filename !== 'string' || filename === '') return false;
            for (const entry of pending) {
                if (filename !== entry.script.src) continue;
                entry.thrown ??= typeof message === 'string' && message !== '' ? message : 'The chunk script threw';
                return true;
            }
            return false;
        },
        dispose() {
            for (const entry of pending) clearTimeout(entry.timer);
            pending.clear();
        }
    };
}

import type { Store } from '@punyts/state';
import type { BuildError } from '../../core/errors/index.js';
import type { HistoryStep, RequestDecision } from '../../core/on/index.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import type { JsonValue } from '../../core/types.js';
import type { Load3d, Scene3dChunk } from '../../runtime/chunkLoader.js';
import type { MediaWindow, OpenMediaWindow, Upload, UploadProgress, UploadResult } from '../../runtime/media.js';
import type { MediaUrl } from '../../runtime/mediaUrl.js';
import type { ExportFile, FileExportSpec } from '../../runtime/fileExport.js';

/**
 * The event a component raises to upload a file through the host's `upload` hook (docs/design/statenet-media.md); a
 * controller cannot reach the hooks, so the dispatcher answers it. Bubbles and is composed
 */
export const MEDIA_UPLOAD_EVENT = 'ui-media-upload';

/**
 * The `detail` of `ui-media-upload`. The dispatcher calls `respond` once, synchronously, with the promise `hooks.upload`
 * returns, and stops the event. When the host gives no hook `respond` is never called, so a component treats an event
 * that comes back unanswered as an upload that cannot be made
 */
export interface MediaUploadRequest {
    /** The resolved state path where the record goes; when it holds a list, the server appends the record */
    readonly path: string;
    readonly file: File;
    /** Called for each progress report of the host */
    readonly onProgress?: (progress: UploadProgress) => void;
    /** Aborting it cancels the upload */
    readonly signal?: AbortSignal;
    respond(result: Promise<UploadResult>): void;
}

/**
 * The event a component raises to open a window over the `segments` of a media record through the host's
 * `openMediaWindow` hook, so the segments in it are text in the store. Bubbles and is composed
 */
export const MEDIA_WINDOW_EVENT = 'ui-media-window';

/**
 * The `detail` of `ui-media-window`. The dispatcher calls `respond` once, synchronously, with the window
 * `hooks.openMediaWindow` opens, and stops the event. When the host gives no hook `respond` is never called, so a
 * component reads what the store holds: inline segments, never the ones held as byte references
 */
export interface MediaWindowRequest {
    /** The resolved state path of the record's `segments` */
    readonly path: string;
    /** The key of the first segment, `s0`, `s1`, … */
    readonly from: string;
    /** How many segments, at most `MAX_WINDOW_SEGMENTS` */
    readonly count: number;
    respond(window: MediaWindow): void;
}

/** The event a component raises for the `/paths` URL of a media record through the host's `mediaUrl` hook. Bubbles and is composed */
export const MEDIA_URL_EVENT = 'ui-media-url';

/**
 * The `detail` of `ui-media-url`. The dispatcher calls `respond` once, synchronously, with the URL `hooks.mediaUrl`
 * gives (undefined when it has none for the path), and stops the event. When the host gives no hook `respond` is never
 * called, so a component treats an event that comes back unanswered as a record it has no URL for
 */
export interface MediaUrlRequest {
    /** The resolved state path of the media record */
    readonly path: string;
    respond(url: string | undefined): void;
}

/** The event a component raises to have its records exported as a file the user saves, through the host's `exportFile` hook (C1). Bubbles and is composed */
export const FILE_EXPORT_EVENT = 'ui-file-export';

/**
 * The `detail` of `ui-file-export`: the resolved state path of the records, the file name and the export request
 * (`RecordExportRequest`), never rows. The dispatcher calls `respond` once, synchronously, with the promise
 * `hooks.exportFile` returns (the rows written), and stops the event. When the host gives no hook `respond` is never
 * called, so a component treats an event that comes back unanswered as an export that cannot be made
 */
export interface FileExportRequest extends FileExportSpec {
    respond(result: Promise<number>): void;
}

/** The event a `scene3d` raises to get the 3D renderer chunk through the host's `load3d` hook (G3.3). Bubbles and is composed */
export const LOAD_3D_EVENT = 'ui-load-3d';

/**
 * The `detail` of `ui-load-3d`. The dispatcher calls `respond` once, synchronously, with the promise `hooks.load3d`
 * returns (it resolves with `globalThis.__stateui3d` and rejects with a `ChunkLoadError`), and stops the event. When the
 * host gives no hook (no chunk is served) `respond` is never called, so the scene treats an event that comes back
 * unanswered as a renderer it cannot load and shows its `_fallback`
 */
export interface Load3dRequest {
    respond(result: Promise<Scene3dChunk>): void;
}

/**
 * What a root component's `commands` object holds for one command: `value` is the command object's `value`
 * (absent when it has none; `$row` and `$row.path` are already read from the record), `payload` is the `detail`
 * of the event that started the list, and `row` is the store path of the record when the command was aimed at
 * `$row` from a row template. It throws to fail,
 * which stops the rest of the list; it is synchronous
 */
export type CommandHandler = (value: JsonValue | undefined, payload: unknown, row?: string) => void;

/**
 * The command interface of a root component: the element carries a `commands` object with one function per command
 * its shape declares in `commands`. A controller sets it when it runs and removes it in `dispose`
 */
export interface CommandElement extends Element {
    commands?: Readonly<Record<string, CommandHandler>>;
}

/**
 * An event a node with an `@id` raised, as the host gets it: the id, the event, its payload as JSON and, for a node in a
 * row template, the record of its row
 */
export interface RaisedReport {
    id: string;
    event: string;
    value?: JsonValue;
    row?: JsonValue;
}

/** What the host application hands to the dispatcher */
export interface DispatchHooks {
    /** Called with each event a node that carries an `@id` raises (`RaisedReport`): the host reads the app by ids */
    onRaised?(report: RaisedReport): void;
    /**
     * Called by the `request.*` commands with the decision on a request waiting for the owner
     * (docs/design/statenet-requests.md). Set by the runtime; absent when the app is mounted without a host that decides
     */
    decide?(decision: RequestDecision): void;
    /**
     * Called by the system commands `undo` and `redo`: the host's sync client asks the authority to step the person's app
     * instance through its history. Set by the runtime; absent when the app is mounted without a host that keeps one
     */
    travel?(step: HistoryStep): void;
    /**
     * Uploads a file to the state path where its record goes and resolves with the record and its path. Set by the
     * runtime inside the preview frame; absent when the app is mounted without a host that takes uploads
     */
    upload?: Upload;
    /**
     * Opens a window over the `segments` of a media record, so the segments in it are text in the store. Set by the
     * runtime; absent when the app is mounted without a host that syncs, where a record's bytes are inline
     */
    openMediaWindow?: OpenMediaWindow;
    /**
     * Gives the URL the media record at a state path is read from on `/paths` (its `init` and segments joined), with
     * the read grant the frame holds. Set by the runtime; absent when the app is mounted without a host that serves it
     */
    mediaUrl?: MediaUrl;
    /**
     * Has the authority build a CSV file of a grid's records and hands it to the browser to save (C1). Set by the
     * runtime inside the preview frame; absent when the app is mounted without a host that exports
     */
    exportFile?: ExportFile;
    /**
     * Loads the 3D renderer chunk and resolves with `globalThis.__stateui3d` (G3.3). Set by the runtime inside the
     * preview frame when the host named a `3d` chunk in `load`; absent otherwise
     */
    load3d?: Load3d;
    /** Called with every `SUI-RUN` error the dispatcher reports, after it is reported through `@punyts/core` */
    onError?(error: BuildError): void;
}

export interface DispatcherOptions {
    /** The element the store is mounted on; the dispatcher listens here for events raised by the nodes below it */
    host: Element;
    store: Store<unknown>;
    library: ComponentLibrary;
    /** `ResolveResult.instances`: where composed components were expanded, for `#name` targets; empty when absent */
    instances?: Readonly<Record<string, string[]>>;
    /** The state path of the root node; `$.app` when absent */
    rootPath?: string;
    /** More roots whose nodes raise events, such as the screens (`$.screens.home`); app events still run on `rootPath` */
    roots?: readonly string[];
    hooks?: DispatchHooks;
    /** Runs the `navigate` command: moves `$.route` to a screen, or returns why it cannot. Absent in an app without screens */
    navigate?(screen: string, params: JsonValue | undefined): string | undefined;
    /**
     * Writes `hover` events into state too (`$.raised.<node path>.hover`, throttled), which only a document that uses them
     * needs (`usesRaisedHover`); false when absent. Every other event is always written (`raised.ts`)
     */
    recordHover?: boolean;
    /**
     * Listens for key bindings (`key.<chord>` entries) on the document too, for presses made with nothing focused; only
     * an app that is the page's own does: one not embedded, or one its host lets leave the page. False when absent
     */
    pageKeys?: boolean;
    /**
     * The key events logic listens for at `$.raised.app.key.<chord>` (`raisedKeyEvents`): a press of one that no `on`
     * entry takes is written there, so logic hears it
     */
    keyEvents?: readonly string[];
}

export interface Dispatcher {
    /** Runs the root node's `on` entry for an app event (`sync.rejected`, `sync.requested`) with the payload; without one, a sync event shows its notice */
    raise(name: string, payload?: unknown): void;
    /**
     * Runs a component command of the node `target` names (`#name`, or a `$.app` or `$.screens` node path) with the
     * value, through the same dispatch as an `on` entry of the app node; a failure is reported as `SUI-RUN` and its
     * reason returned
     */
    command(target: string, name: string, value?: JsonValue): string | undefined;
    /** Removes every listener; later events do nothing. Safe to call more than once */
    dispose(): void;
}

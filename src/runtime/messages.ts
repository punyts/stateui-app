import type { AppInstance, MountLayer } from '../core/snapshot/index.js';
import type { PathsSource } from './mediaUrl.js';
import type { BrowserHardIp } from '../dom/hardip/hostFunctions.js';
import type { AppDocument, AppEventName, JsonObject, JsonValue } from '../core/types.js';

export { APP_EVENTS } from '../core/types.js';
export type { AppEventName } from '../core/types.js';

/** The protocol version every message carries in `v`. A message with another version is dropped */
export const PROTOCOL_VERSION = 1;

/** Messages the host sends to the runtime */
export const INBOUND_TYPES = ['load', 'write', 'command', 'locale', 'theme', 'grant', 'event', 'ping', 'inspect', 'watch', 'uploadProgress', 'uploaded', 'mediaWindowed', 'fileExported'] as const;

/** Messages the runtime sends to the host */
export const OUTBOUND_TYPES = ['ready', 'change', 'raised', 'error', 'pong', 'upload', 'uploadCancel', 'mediaWindow', 'mediaWindowClose', 'fileExport', 'key', 'inspected', 'watched', 'decide', 'history'] as const;

/** The whole closed set of message types */
export const MESSAGE_TYPES = [...INBOUND_TYPES, ...OUTBOUND_TYPES] as const;

export type InboundType = (typeof INBOUND_TYPES)[number];
export type OutboundType = (typeof OUTBOUND_TYPES)[number];
export type MessageType = (typeof MESSAGE_TYPES)[number];

/** One path of an icon: path data, or the styled form the icon component accepts */
export type IconPathData = string | { d: string; fill?: true; stroke?: false; opacity?: number };

/** What `$.runtime.icons` holds for one icon, as the icon component reads it */
export interface IconData {
    outline: IconPathData[];
    filled?: IconPathData[];
}

/** Icon name to path data */
export type IconsMap = Record<string, IconData>;

/** The state a `load` carries over the document: the data and the node state (`snapshotState`) */
export interface StateSnapshotData {
    data: JsonObject;
    app: JsonObject;
}

/** One path write: a value to set, or `remove: true` to delete the path. The runtime applies it as a sync write, so it posts no `change` */
export interface PathWrite {
    /** A state path, or a node's state by the node's id: `#save.hidden` */
    path: string;
    value?: JsonValue;
    remove?: true;
    /** With a path by id: a write whose node the app no longer has is left out, not refused */
    optional?: true;
}

/** A runtime error as it travels: the plain fields of a `BuildError` */
export interface ProtocolError {
    code: string;
    message: string;
    severity?: 'error' | 'warning';
    statePath?: string;
    component?: string;
}

/**
 * The reasons an upload, a media window or an export fails: what `uploaded`, `mediaWindowed` and `fileExported` carry
 * as `code`, and what `upload`, a media window and `exportFile` reject with. `quota` is the owner's storage limit,
 * `refused` the owner's authority refusing the record
 */
export const TRANSFER_ERROR_CODES = [
    'too_large',
    'unsupported_type',
    'quota',
    'not_found',
    'unauthorized',
    'refused',
    'offline',
    'cancelled',
    'internal'
] as const;

export type TransferErrorCode = (typeof TRANSFER_ERROR_CODES)[number];

interface Envelope<T extends MessageType> {
    /** The protocol version, `PROTOCOL_VERSION` */
    v: typeof PROTOCOL_VERSION;
    /** The per-load nonce the host made; both sides drop messages without it */
    nonce: string;
    type: T;
}

/** How an app keeps its state; the same names as `AppMode` of the validator */
export type RuntimeMode = 'standalone' | 'persisted' | 'full';

/** The operations of a change, as `@punyts/state-sync` names them */
export const CHANGE_OPS = ['set', 'replace', 'merge', 'delete'] as const;

export type ChangeOp = (typeof CHANGE_OPS)[number];

/** A change the user (or a controller) made in the runtime's store, without the base revision the host's sync client adds */
export interface RuntimeChange {
    id: string;
    path: string;
    op: ChangeOp;
    /** Absent for `delete` */
    value?: JsonValue;
}

/**
 * The scripts beside the runtime page that the runtime may load on demand, each named by its content hash: `3d` is
 * the renderer of `@punyts/stateui-3d`, loaded by the first `scene3d` that mounts (`load3d`)
 */
export interface RuntimeChunks {
    '3d'?: string;
}

/**
 * Mounts the application: the document, the state to load over it, the icons it uses beyond the core set and the
 * mode (`standalone` when absent). `defaults` is the org's defaults for the app and `instance` the person's instance,
 * laid over the definition in that order as `mountApp` lays `MountOptions.layers` (the app node, the screens, the data
 * and the route); `mounts` are the branches others shared that the person mounted, in their order, with `{ own: true }`
 * where the instance goes among them (first when absent), laid over the defaults (docs/design/instance-layers-and-history.md,
 * "Mounts"); `chunks` names the chunk scripts the
 * host serves beside the runtime page. `active` (theme overlays by kind, as `theme` messages name them), `locale` and
 * `open` (a screen to navigate to) are applied in the same task as the mount, so the first frame painted already shows
 * them; the theme and the language are the host's view and are not reported as changes
 */
export interface LoadMessage extends Envelope<'load'> {
    document: AppDocument;
    mode?: RuntimeMode;
    state?: StateSnapshotData;
    instance?: AppInstance;
    defaults?: AppInstance;
    mounts?: MountLayer[];
    icons?: IconsMap;
    /** The chunk scripts the host serves (`RuntimeChunks`); without `3d` a scene shows its `_fallback` */
    chunks?: RuntimeChunks;
    /**
     * Key chords the host handles itself while the app has the keyboard, such as `mod+shift+e` (`mod` is Ctrl, or Cmd
     * on a Mac). Each names one or more modifiers (`mod`, `shift`, `alt`, in that order) and one key, a letter or a digit.
     * The app never sees a chord the host names: the runtime posts `key` instead
     */
    keys?: string[];
    active?: Record<string, string>;
    locale?: string;
    open?: { screen: string; params?: JsonValue };
    /**
     * Where the view's media records are read by URL on `/paths` (the absolute URL of its instance namespace) and the
     * read grant the frame appends (`PathsSource`); absent where the host serves none
     */
    paths?: PathsSource;
    /**
     * The app the browser's hard IP primitives run for and its workspace's direct connections (`MountOptions.hardIp`);
     * absent, the logic has no `$.functions.host.http`
     */
    hardIp?: BrowserHardIp;
}

/** Path writes for `$.data` and `$.app`, with the icons the new revision uses for the first time */
export interface WriteMessage extends Envelope<'write'> {
    writes: PathWrite[];
    icons?: IconsMap;
    /**
     * True: the writes are the app's own changes, so its logic runs on them, as on a user's. Only for a host that is the
     * only writer of an unsynced app (a page that runs it in place); a synced app's writes come from the sync and the
     * logic skips them, so several windows run each transition once
     */
    logic?: boolean;
}

/**
 * A command from `ui_command`: `target` is the state path of a node (`$.app...` or `$.screens.{name}...`) and `command` a
 * command its component declares, or `navigate` with a screen name as `target` and the params as `value`
 */
export interface CommandMessage extends Envelope<'command'> {
    target: string;
    command: string;
    value?: JsonValue;
}

/** Switch the language to a code the document or the library has an overlay for */
export interface LocaleMessage extends Envelope<'locale'> {
    locale: string;
}

/** Replace the read grant of `/paths` the runtime appends to media URLs; the host sends one before the last runs out */
export interface GrantMessage extends Envelope<'grant'> {
    grant: string;
}

/** Apply the theme overlay `name` of `kind` (`mode`, `brand` or `motion`) */
export interface ThemeMessage extends Envelope<'theme'> {
    kind: string;
    name: string;
}

export interface PingMessage extends Envelope<'ping'> {
    id: number;
}

export interface PongMessage extends Envelope<'pong'> {
    id: number;
}

/**
 * Asks about the nodes on screen, for an editor over the frame: the node at a point of the frame (`at`, in CSS pixels
 * of the frame's viewport) with its ancestors, or the nodes of the given absolute `paths`. Answered with `inspected`
 */
export interface InspectMessage extends Envelope<'inspect'> {
    id: number;
    at?: { x: number; y: number };
    paths?: string[];
}

/** A box in CSS pixels of the frame's viewport */
export interface InspectRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** How a node flows its children now: a row or grid collapsed below its breakpoint flows as a column */
export type InspectFlow = 'row' | 'column' | 'grid' | 'free';

/**
 * The area a node lays its children out in, for an editor to show the layout itself: `rect` is the layout host's
 * content box, `settings` the node's layout settings as written (`gap`, `cols`, `collapseBelow`...), `flow` how
 * the children flow now, `gap` the space between them in pixels, and for a grid or region the sizes of its tracks
 */
export interface InspectedArea {
    rect: InspectRect;
    settings: Record<string, string>;
    flow: InspectFlow;
    gap: { row: number; column: number };
    columns?: number[];
    rows?: number[];
}

/** One node on screen: its box, its component, the layout type it gives its children, and their boxes */
export interface InspectedNode {
    path: string;
    component: string;
    layout?: string;
    rect: InspectRect;
    /** Present when the node lays out children (it has a layout host), whether or not it sets `layout` */
    area?: InspectedArea;
    children: { path: string; rect: InspectRect }[];
}

/**
 * The answer to `inspect`, with its `id`: `at` is the path of the node at the point (absent when there is none), and
 * `nodes` that node and its ancestors, innermost first, or the nodes of the paths asked for that are on screen
 */
export interface InspectedMessage extends Envelope<'inspected'> {
    id: number;
    at?: string;
    nodes: InspectedNode[];
}

/**
 * Asks the frame to tell where some nodes are, now and whenever they move or change size (the window resizes, a
 * write or a load changes the layout): `watched` comes with their boxes. A new `watch` replaces the paths watched;
 * an empty list stops. An editor uses it to lay something of its own over a node of the frame
 */
export interface WatchMessage extends Envelope<'watch'> {
    paths: string[];
}

/**
 * The event a component's popover raises on itself as it opens and closes (`detail.open`), composed so it leaves every
 * shadow root; stateui-components' `POPOVER_TOGGLE_EVENT`
 */
export const POPOVER_TOGGLE_EVENT = 'ui-popover-toggle';

/** The most popover boxes a `watched` carries */
export const MAX_FLOATING = 16;

/**
 * Where the watched nodes are now, each with its box; a node not on screen is left out. `floating` holds the boxes of
 * the popovers open now (tips, menus, option lists), absent when none is: a page that clips the frame to the watched
 * nodes adds them so a popover outside the nodes shows
 */
export interface WatchedMessage extends Envelope<'watched'> {
    nodes: { path: string; rect: InspectRect }[];
    floating?: InspectRect[];
}

/** Raises an app event: `sync.rejected` with the rejected path and the reason as its payload */
export interface EventMessage extends Envelope<'event'> {
    name: AppEventName;
    payload?: JsonValue;
}

/** Posted after `load` mounted the application */
export type ReadyMessage = Envelope<'ready'>;

/** One change of the store, posted as it is captured (never for a host write, `$.runtime` or a password value) */
export interface ChangeMessage extends Envelope<'change'> {
    change: RuntimeChange;
}

/**
 * An event a node with an `@id` raised (`RaisedReport`): the id, the event, its payload and, in a row template, the
 * row's record. The host reads the app by ids (docs/design/state-definitions-and-instances.md)
 */
export interface RaisedMessage extends Envelope<'raised'> {
    id: string;
    event: string;
    value?: JsonValue;
    row?: JsonValue;
}

/**
 * A `request.*` command of an `on` entry: the decision on a request waiting for the owner, for the host's sync client
 * (docs/design/statenet-requests.md)
 */
export interface DecideMessage extends Envelope<'decide'> {
    action: 'approve' | 'reject' | 'withdraw';
    id: string;
    note?: string;
}

/** An `undo` or `redo` command of an `on` entry, for the host's sync client (docs/design/state-definitions-and-instances.md) */
export interface HistoryMessage extends Envelope<'history'> {
    step: 'undo' | 'redo';
}

/** The person pressed a key chord the `load` named in `keys`; the app did not see it */
export interface KeyMessage extends Envelope<'key'> {
    key: string;
}

export interface ErrorMessage extends Envelope<'error'> {
    errors: ProtocolError[];
}

/**
 * A file the user gave a component, for the host to upload to its node (`POST /paths/<owner>/<path>`). `requestId` is a
 * positive integer the runtime makes; `path` the resolved state path where the record goes (when it holds a list, the
 * server appends); `data` an `ArrayBuffer` of `size` bytes that travels in the transfer list (moved, not copied)
 */
export interface UploadMessage extends Envelope<'upload'> {
    requestId: number;
    path: string;
    name: string;
    size: number;
    /** The media type the browser gave. Not `type`: that is the message type of the envelope. The server checks the bytes */
    mediaType: string;
    data: ArrayBuffer;
}

/** The user removed the file, or the component went away: the host aborts the upload */
export interface UploadCancelMessage extends Envelope<'uploadCancel'> {
    requestId: number;
}

/** How many bytes of the file the host has uploaded so far */
export interface UploadProgressMessage extends Envelope<'uploadProgress'> {
    requestId: number;
    loaded: number;
    total: number;
}

/**
 * The end of an upload: the path the server wrote the record at (the item's path when the upload's path holds a list)
 * and the record (a media record, its bytes as references, or an imported text record for a text file), or the reason
 * it failed. The bytes reach the store through the sync, never through this message
 */
export type UploadedMessage = Envelope<'uploaded'> &
    (
        | { requestId: number; ok: true; path: string; record: JsonObject }
        | { requestId: number; ok: false; code: TransferErrorCode; message: string }
    );

/**
 * Components read segments of the media record whose `segments` map is at `path` (docs/design/statenet-media.md,
 * "Reading"): the host opens a window of its sync client over `count` segments from the key `from`, writes their
 * text to the store (each segment in a `write` of its own, and the segments appended later while the window stays
 * open), then answers with `mediaWindowed`. A later `mediaWindow` for the same path moves the window. `requestId`
 * is a positive integer the runtime makes
 */
export interface MediaWindowMessage extends Envelope<'mediaWindow'> {
    requestId: number;
    path: string;
    from: string;
    count: number;
}

/** No component reads the segments at `path` any more: the host closes its window, and the segments become references again */
export interface MediaWindowCloseMessage extends Envelope<'mediaWindowClose'> {
    path: string;
}

/** The answer to `mediaWindow`, sent after the writes of the window's segments, or the reason it could not be opened */
export type MediaWindowedMessage = Envelope<'mediaWindowed'> & ({ requestId: number; ok: true } | { requestId: number; ok: false; code: TransferErrorCode; message: string });

/**
 * A grid asks for its records as a CSV file the user saves (`exportFile`). `source` is the resolved state path of its
 * records (under `$.data` or `$.external`), `name` the file name and `request` the visible columns, filters and sort
 * (`RecordExportRequest` of `@punyts/stateui-app/core`); never rows. The host has the authority build the file from the
 * person's own instance, saves it, and answers with `fileExported`
 */
export interface FileExportMessage extends Envelope<'fileExport'> {
    requestId: number;
    source: string;
    name: string;
    request: JsonObject;
}

/** The answer to `fileExport`: `ok: true` with the number of rows written once the file is handed to the browser to save, otherwise the reason */
export type FileExportedMessage = Envelope<'fileExported'> &
    ({ requestId: number; ok: true; rows: number } | { requestId: number; ok: false; code: TransferErrorCode; message: string });

export type InboundMessage =
    | LoadMessage
    | WriteMessage
    | CommandMessage
    | LocaleMessage
    | ThemeMessage
    | GrantMessage
    | EventMessage
    | PingMessage
    | InspectMessage
    | WatchMessage
    | UploadProgressMessage
    | UploadedMessage
    | MediaWindowedMessage
    | FileExportedMessage;
export type OutboundMessage =
    | ReadyMessage
    | ChangeMessage
    | RaisedMessage
    | DecideMessage
    | HistoryMessage
    | ErrorMessage
    | PongMessage
    | UploadMessage
    | UploadCancelMessage
    | MediaWindowMessage
    | MediaWindowCloseMessage
    | FileExportMessage
    | KeyMessage
    | InspectedMessage
    | WatchedMessage;
export type RuntimeMessage = InboundMessage | OutboundMessage;

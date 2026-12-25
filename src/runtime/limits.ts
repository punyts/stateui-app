/*
 * Closed limits of the runtime protocol. A message over its limit is dropped and counted, never truncated.
 * The sizes are serialised JSON in UTF-8 bytes
 */

/** Longest nonce, in characters */
export const MAX_NONCE_LENGTH = 128;

/** Longest change id, in characters */
export const MAX_CHANGE_ID_LENGTH = 128;

/** Largest `load`: a document at its limit (16 MiB), its data snapshot, articulation and icons, with room for the envelope */
export const MAX_LOAD_BYTES = 24 * 1024 * 1024;

/**
 * Largest `write` message: one segment of a media record as base64url text (2 MiB of bytes is about 2.7 MiB of text)
 * with room for the envelope. The host writes each segment of a window in a write of its own
 */
export const MAX_WRITE_BYTES = 4 * 1024 * 1024;

/** Largest `change`: one value, as large as a whole `write` (a segment a publisher appends to live media) */
export const MAX_CHANGE_BYTES = MAX_WRITE_BYTES;

/** Largest `emit`, `error` and `command` message */
export const MAX_EVENT_BYTES = 64 * 1024;

/** Largest message of the small types: `locale`, `theme`, `ready`, `ping`, `pong` */
export const MAX_SMALL_BYTES = 1024;

/** Largest `grant`: a read grant of `MAX_GRANT_LENGTH` in its envelope */
export const MAX_GRANT_BYTES = 8 * 1024;

/** Most path writes in one `write` message */
export const MAX_WRITES = 500;

/** Longest state path of a write, in characters */
export const MAX_PATH_LENGTH = 512;

/** Most errors in one `error` message */
export const MAX_ERRORS = 50;

/** Longest text of one error field, in characters */
export const MAX_ERROR_TEXT = 1000;

/** Longest event name, command name, locale code, theme kind and theme name, in characters */
export const MAX_NAME_LENGTH = 64;

/** Most icons in one icons map */
export const MAX_ICONS = 256;

/** Most paths of one icon variant */
export const MAX_ICON_PATHS = 32;

/** Longest path data string, in characters */
export const MAX_ICON_PATH_LENGTH = 8 * 1024;

/** Largest icons map, serialised, in UTF-8 bytes */
export const MAX_ICONS_BYTES = 256 * 1024;

/** Largest file a component can upload: the `data` buffer of an `upload` message (100 MiB, a media record's limit) */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/**
 * Largest JSON part of `upload`, `uploadCancel`, `uploadProgress`, `mediaWindow`, `mediaWindowClose` and
 * `mediaWindowed` (the `data` buffer of an upload is not counted)
 */
export const MAX_TRANSFER_JSON_BYTES = 4 * 1024;

/**
 * Largest `uploaded`: its record is a media record whose bytes are references (about 100 bytes a segment), or an
 * imported text record, whose `content` is state
 */
export const MAX_UPLOADED_BYTES = 512 * 1024;

/** Longest file name of an upload, in characters */
export const MAX_FILE_NAME_LENGTH = 255;

/** Longest media type of an upload, in characters */
export const MAX_FILE_TYPE_LENGTH = 127;

/** How long `upload` waits for the host, in milliseconds: with no `uploadProgress` or `uploaded` for this long it rejects with `offline` */
export const UPLOAD_IDLE_TIMEOUT_MS = 120_000;

/** How long `exportFile` waits for the host's `fileExported`, in milliseconds; then it rejects with `offline` */
export const FILE_EXPORT_TIMEOUT_MS = 120_000;

/** How long a media window waits for the host's `mediaWindowed`, in milliseconds; then it rejects with `offline` */
export const MEDIA_WINDOW_TIMEOUT_MS = 30_000;

/** Most segments one media window covers (a 64 MiB document, or minutes of video) */
export const MAX_WINDOW_SEGMENTS = 64;

/** The names of the scripts a `load` may name in `chunks`: the closed set, today only the 3D renderer */
export const CHUNK_NAMES = ['3d'] as const;

/** The hash that names a chunk script (`<hash>.js` beside the runtime page): 16 lower-case hex characters, as the runtime bundle's */
export const CHUNK_HASH_PATTERN = /^[0-9a-f]{16}$/;

/** How long the `load3d` hook waits for the 3D chunk script to load, in milliseconds; then it rejects with `timeout` */
export const CHUNK_LOAD_TIMEOUT_MS = 15_000;

/** Most nodes an `inspected` answer lists (the node at a point and its ancestors, or the paths asked for), and most paths an `inspect` asks for */
export const MAX_INSPECT_NODES = 50;

/** Most children an `inspected` answer lists for one node */
export const MAX_INSPECT_CHILDREN = 100;

/** The byte limit of each message type */
export const MESSAGE_BYTE_LIMITS = {
    load: MAX_LOAD_BYTES,
    write: MAX_WRITE_BYTES,
    command: MAX_EVENT_BYTES,
    locale: MAX_SMALL_BYTES,
    theme: MAX_SMALL_BYTES,
    grant: MAX_GRANT_BYTES,
    // an app event from the host may carry a whole document, as `message.live` does: as large as a load
    event: MAX_LOAD_BYTES,
    ready: MAX_SMALL_BYTES,
    change: MAX_CHANGE_BYTES,
    raised: MAX_EVENT_BYTES,
    error: MAX_EVENT_BYTES,
    ping: MAX_SMALL_BYTES,
    pong: MAX_SMALL_BYTES,
    key: MAX_SMALL_BYTES,
    decide: MAX_SMALL_BYTES,
    history: MAX_SMALL_BYTES,
    inspect: MAX_EVENT_BYTES,
    inspected: MAX_EVENT_BYTES,
    watch: MAX_EVENT_BYTES,
    watched: MAX_EVENT_BYTES,
    upload: MAX_TRANSFER_JSON_BYTES,
    uploadCancel: MAX_TRANSFER_JSON_BYTES,
    uploadProgress: MAX_TRANSFER_JSON_BYTES,
    uploaded: MAX_UPLOADED_BYTES,
    mediaWindow: MAX_TRANSFER_JSON_BYTES,
    mediaWindowClose: MAX_TRANSFER_JSON_BYTES,
    mediaWindowed: MAX_TRANSFER_JSON_BYTES,
    fileExport: MAX_EVENT_BYTES,
    fileExported: MAX_TRANSFER_JSON_BYTES
} as const;

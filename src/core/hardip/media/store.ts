import type { MediaFileRef } from './links.js';

/** A stored file's bytes and content type */
export interface StoredFile {
    readonly bytes: Uint8Array;
    readonly type: string;
}

/** Bytes kept: the media record to write into state, or why they were refused */
export type KeptFile = { readonly kind: 'kept'; readonly record: Record<string, unknown> } | { readonly kind: 'too-large' | 'quota' | 'unsupported-type' };

/**
 * The media primitive's adapter (docs/design/stateui-hard-ip-catalog.md): a workspace's stored files, in a bucket or a
 * folder on the edge. A call reads a media record's bytes for a media body, and keeps an answer's or a print's bytes as
 * a new media record. It holds no policy: links, limits and served types are the core's
 */
export interface MediaStore {
    /** The bytes and type of the media record at a place; undefined when there is none */
    file(place: MediaFileRef): Promise<StoredFile | undefined>;
    /** Keeps bytes as a new media record named `name`: the record, or why it was refused (too large, the quota, a type it does not take) */
    keep(name: string, bytes: Uint8Array): Promise<KeptFile>;
}

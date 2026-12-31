import { MAX_MEDIA_BYTES } from '../../media/types.js';

/** How long a link works when none is asked for, and at most, in minutes */
export const DEFAULT_LINK_MINUTES = 60;
export const MAX_LINK_MINUTES = 7 * 24 * 60;

/** Where a stored file is: the media record at field `field` of the record `key` of the workspace's dataset `dataset` */
export interface MediaFileRef {
    readonly dataset: string;
    readonly key: string;
    readonly field: string;
}

/** What a link names: a workspace's stored file, until a time */
export interface MediaLinkTarget {
    readonly workspaceId: string;
    readonly place: MediaFileRef;
    readonly expiresAt: Date;
}

const KEY = /^[A-Za-z0-9_-]{1,200}$/;
const DATASET = /^[A-Za-z][A-Za-z0-9_.-]{0,119}$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

/** Why a value names no stored file, or undefined when it is `{ dataset, key, field }` with names a link may carry */
export function mediaFileRefProblem(place: unknown): string | undefined {
    const asked = (place !== null && typeof place === 'object' ? place : {}) as Record<string, unknown>;
    const { dataset, key, field } = asked;
    if (typeof dataset !== 'string' || typeof key !== 'string' || typeof field !== 'string' || !KEY.test(key) || !DATASET.test(dataset) || !FIELD.test(field)) return 'A link names a file by { dataset, key, field }.';
    return undefined;
}

/** The whole minutes a link works for, default `DEFAULT_LINK_MINUTES`; a reason when it is not 1 to `MAX_LINK_MINUTES` */
export function linkMinutes(minutes: unknown = DEFAULT_LINK_MINUTES): number | { readonly reason: string } {
    const span = Math.round(Number(minutes));
    return span >= 1 && span <= MAX_LINK_MINUTES ? span : { reason: `A link works for 1 to ${MAX_LINK_MINUTES} minutes.` };
}

/**
 * The claims of a link, as the text a node seals with its key: the workspace, the file's place and the expiry in whole
 * seconds from `now`. Throws the reason when the place or the minutes are refused
 */
export function linkClaims(workspaceId: string, place: MediaFileRef, minutes: unknown, now: Date): string {
    const problem = mediaFileRefProblem(place);
    if (problem !== undefined) throw new Error(problem);
    const span = linkMinutes(minutes);
    if (typeof span !== 'number') throw new Error(span.reason);
    const expires = Math.floor(now.getTime() / 1000) + span * 60;
    return JSON.stringify({ w: workspaceId, d: place.dataset, k: place.key, f: place.field, e: expires });
}

/** What opened claims name while they work; undefined for claims that are not a link's, or expired at `now` */
export function readLinkClaims(text: string, now: Date): MediaLinkTarget | undefined {
    let sealed: { w?: unknown; d?: unknown; k?: unknown; f?: unknown; e?: unknown };
    try {
        sealed = JSON.parse(text) as typeof sealed;
    } catch {
        return undefined;
    }
    if (sealed === null || typeof sealed !== 'object') return undefined;
    if (typeof sealed.w !== 'string' || typeof sealed.d !== 'string' || typeof sealed.k !== 'string' || typeof sealed.f !== 'string' || typeof sealed.e !== 'number') return undefined;
    const expiresAt = new Date(sealed.e * 1000);
    if (expiresAt.getTime() <= now.getTime()) return undefined;
    return { workspaceId: sealed.w, place: { dataset: sealed.d, key: sealed.k, field: sealed.f }, expiresAt };
}

/**
 * The content type a stored file is served with to whoever opens its link: its own when it is a plain `type/subtype`
 * that cannot run in a page, else `application/octet-stream` (no SVG, HTML, XML or script)
 */
export function servedMediaType(type: string): string {
    return /^[a-z]+\/[a-z0-9.+-]+$/i.test(type) && !/svg|html|xml|javascript/i.test(type) ? type : 'application/octet-stream';
}

/** Whether a body of `size` bytes fits in one media record (`MAX_MEDIA_BYTES`), or a smaller `limit` */
export function mediaBodyFits(size: number, limit: number = MAX_MEDIA_BYTES): boolean {
    return Number.isFinite(size) && size >= 0 && size <= Math.min(limit, MAX_MEDIA_BYTES);
}

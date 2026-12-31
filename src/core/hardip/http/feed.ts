import { nextCronText } from '../timer/cron.js';
import { pageValue } from './answer.js';
import { recordKeyOf } from './hook.js';
import { mapRecord, valueAt } from './mapping.js';
import type { PageAt } from './request.js';
import { CallRefused, MAX_PAGES, type Endpoint, type HttpAnswer } from './types.js';

/** The most records one run of a feed writes */
export const MAX_FEED_RECORDS = 5_000;
/** The fewest minutes between two runs of a feed's `every` */
export const MIN_FEED_MINUTES = 5;

/** A record key from a provider id: letters, digits, dashes and underscores, never integer-like */
export const feedKey = (value: unknown): string | undefined => recordKeyOf(value);

/** Why a cron text may not drive a feed: it does not parse, or its next two runs are less than `MIN_FEED_MINUTES` apart */
export function feedEveryProblem(every: string, now = Date.now()): string | undefined {
    const first = nextCronText(every, now);
    if (typeof first !== 'number') return 'every is a cron text, such as */15 * * * *';
    const second = nextCronText(every, first);
    if (typeof second === 'number' && second - first < MIN_FEED_MINUTES * 60_000) return `a feed runs at most once each ${MIN_FEED_MINUTES} minutes`;
    return undefined;
}

/** What one run of a feed read */
export interface FeedPages {
    readonly records: number;
    readonly pages: number;
    /** The cursor after the last page; the saved one when nothing new came */
    readonly cursor?: string;
}

/**
 * Reads a feed endpoint from a saved cursor: page after page (with `call`, the cursor sent as the sync's `param`),
 * each page's items mapped and keyed by their provider id and handed to `write` before the next page is asked, until
 * the answer gives no new cursor or `MAX_PAGES`. More than `MAX_FEED_RECORDS` records fails the run. The caller saves
 * the cursor only once this resolves, so a failed run reads the same pages again and writes the same keys
 */
export async function readFeed(
    endpoint: Endpoint,
    saved: string | undefined,
    call: (page: PageAt) => Promise<HttpAnswer>,
    write: (records: Record<string, unknown>) => Promise<void>,
    progress: (pages: number) => void = () => undefined
): Promise<FeedPages> {
    const sync = endpoint.sync;
    if (sync === undefined) throw new CallRefused('SUI-HTTP-FEED', { reason: `the endpoint "${endpoint.name}" is not a feed` });
    let cursor = saved;
    let pages = 0;
    let written = 0;
    while (pages < MAX_PAGES) {
        const answer = await call(cursor === undefined ? {} : { query: { [sync.param ?? 'cursor']: cursor } });
        pages += 1;
        progress(pages);
        const value = pageValue(endpoint, answer);
        const items = valueAt(value, sync.items);
        if (!Array.isArray(items)) throw new CallRefused('SUI-HTTP-ANSWER-LIST', { path: sync.items });
        const records: Record<string, unknown> = {};
        for (const item of items) {
            const key = feedKey(valueAt(item, sync.key));
            if (key !== undefined) records[key] = mapRecord(sync.map, item);
        }
        written += Object.keys(records).length;
        if (written > MAX_FEED_RECORDS) throw new CallRefused('SUI-HTTP-FEED', { reason: `a run writes at most ${MAX_FEED_RECORDS} records` });
        if (Object.keys(records).length > 0) await write(records);
        const next = valueAt(value, sync.cursor);
        if (next === undefined || next === null || next === '' || next === false || String(next) === cursor) break;
        cursor = String(next);
    }
    return { records: written, pages, ...(cursor !== undefined && { cursor }) };
}

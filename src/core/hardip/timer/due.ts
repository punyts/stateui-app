import { nextCronText } from './cron.js';

/**
 * The longest delay of a `debounce` trigger, and of an `after` timer held in memory (a node without durable jobs, such
 * as a browser): 24 hours
 */
export const MAX_DELAY = 24 * 60 * 60 * 1000;

/** The longest delay of an `after` on a node with durable jobs: 366 days */
export const MAX_JOB_DELAY = 366 * 24 * 60 * 60 * 1000;

/** The longest `after` a node holds: `MAX_JOB_DELAY` with durable jobs, `MAX_DELAY` in memory */
export function afterCap(durable: boolean): number {
    return durable ? MAX_JOB_DELAY : MAX_DELAY;
}

/** When an `after` of `ms` set at `now` is due, or undefined when the delay is not a number from 0 to the cap */
export function afterDue(now: number, ms: unknown, durable: boolean): number | undefined {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > afterCap(durable)) return undefined;
    return now + ms;
}

/** A time as `at` reads it: an ISO date-time, or epoch milliseconds; undefined for anything else */
export function atDue(value: unknown): number | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value !== 'string') return undefined;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
}

/** The first time after `from` an `every` (a cron expression, UTC) names; undefined when it is not one or never runs */
export function everyDue(every: string, from: number): number | undefined {
    const due = nextCronText(every, from);
    return typeof due === 'number' ? due : undefined;
}

/**
 * The next run of an `every` job after the run due at `runDue`, never in the past: a node that was down does not catch
 * up run by run. Undefined for a one-off job
 */
export function nextRun(job: { readonly every?: string | undefined; readonly runDue: number }, now: number): number | undefined {
    return job.every === undefined ? undefined : everyDue(job.every, Math.max(now, job.runDue));
}

import type { Report } from '@punyts/core';
import type { JsonValue } from '../../types.js';
import type { Clock } from './clock.js';
import { nextRun } from './due.js';
import type { ClaimedJob, JobInstance, JobStore } from './jobs.js';

/** The event a job's last failed try records in the app's events (`ui_events_read`) */
export const JOB_FAILED_EVENT = 'job.failed';

/**
 * What firing a job did: `fired` or `skipped` complete the run, `unknown` (the logic has no such job) or `missing` (the
 * app is gone) remove it, `failed` tries it again
 */
export type JobFireOutcome = 'fired' | 'skipped' | 'failed' | 'unknown' | 'missing';

/** Runs a due job in its instance's logic: the edge's is `AppWake` (statenet), which starts the instance when needed */
export interface JobFirer {
    fire(instance: JobInstance, id: string, run: string, due: number): Promise<JobFireOutcome>;
    /** Records an event of the instance's app (`job.failed`) */
    record(instance: JobInstance, name: string, payload: JsonValue): Promise<void>;
}

export interface JobRunnerOptions {
    readonly store: JobStore;
    readonly firer: JobFirer;
    readonly clock: Clock;
    readonly report: Pick<Report, 'info'>;
    /** How often due jobs are claimed. Default 1 s */
    readonly intervalMs?: number;
    /** The most jobs one tick claims. Default 20 */
    readonly batch?: number;
    /** How long a claimed job is this node's before another may claim it again. Default 5 min */
    readonly leaseMs?: number;
    /** Tries of one run before it fails. Default 5 */
    readonly maxAttempts?: number;
    /** The wait before the first retry, doubled for each later one up to `maxBackoffMs`. Default 30 s */
    readonly backoffMs?: number;
    /** Default 1 h */
    readonly maxBackoffMs?: number;
    /**
     * The node's own jobs by the app id they are kept under, one no app has (the daily notice digest): run by the
     * handler instead of an app's logic, retried and completed like any job
     */
    readonly system?: Readonly<Record<string, (job: ClaimedJob) => Promise<JobFireOutcome>>>;
}

/**
 * Fires durable jobs when they are due. Each tick claims due jobs from the store (one node per job, `FOR UPDATE SKIP
 * LOCKED` over Postgres) and fires each through the firer. At least once: a node that stops mid-run leaves the job to
 * be claimed again when its lease runs out, with the same run key (`$trigger.run`), so the logic can tell a repeat.
 *
 * A run the logic fired or skipped is complete (an `every` moves on to its next time, a one-off is removed); a job the
 * logic no longer has, or of an app that is gone, is removed; a run that failed is tried again after a backoff and,
 * after `maxAttempts` tries, is failed and recorded as a `job.failed` event of the app
 */
export class JobRunner {
    private cancel: (() => void) | undefined;
    private started = false;
    private running: Promise<void> | undefined;

    constructor(private readonly options: JobRunnerOptions) {}

    start(): void {
        if (this.started) return;
        this.started = true;
        this.arm();
    }

    /** Stops claiming; resolves once the tick in progress has finished */
    async stop(): Promise<void> {
        this.started = false;
        this.cancel?.();
        this.cancel = undefined;
        await this.running;
    }

    /** Claims the due jobs and fires them, one tick at a time: a tick while one runs waits for it */
    tick(): Promise<void> {
        if (this.running !== undefined) return this.running;
        this.running = this.claimAndRun().finally(() => {
            this.running = undefined;
        });
        return this.running;
    }

    private arm(): void {
        const { clock } = this.options;
        this.cancel = clock.wake(clock.now() + (this.options.intervalMs ?? 1000), () => {
            this.cancel = undefined;
            void this.tick().finally(() => {
                if (this.started) this.arm();
            });
        });
    }

    private async claimAndRun(): Promise<void> {
        let jobs: ClaimedJob[];
        try {
            jobs = await this.options.store.claim(this.options.batch ?? 20, this.options.leaseMs ?? 5 * 60_000);
        } catch (error) {
            this.options.report.info('Jobs were not claimed', { reason: reasonOf(error) });
            return;
        }
        await Promise.all(jobs.map((job) => this.run(job)));
    }

    private async run(job: ClaimedJob): Promise<void> {
        let outcome: JobFireOutcome;
        try {
            const handler = this.options.system?.[job.instance.appId];
            outcome = handler === undefined ? await this.options.firer.fire(job.instance, job.id, job.run, job.runDue) : await handler(job);
        } catch (error) {
            await this.failed(job, reasonOf(error));
            return;
        }
        try {
            if (outcome === 'fired' || outcome === 'skipped') await this.options.store.complete(job, nextRun(job, this.options.clock.now()));
            else if (outcome === 'unknown' || outcome === 'missing') await this.options.store.remove(job);
            else await this.failed(job, 'the logic failed');
        } catch (error) {
            this.options.report.info('A job was not updated', { app: job.instance.appId, job: unitOf(job), reason: reasonOf(error) });
        }
    }

    private async failed(job: ClaimedJob, reason: string): Promise<void> {
        const attempts = job.attempts + 1;
        const report = { app: job.instance.appId, job: unitOf(job), attempts, reason };
        const now = this.options.clock.now();
        try {
            if (attempts < (this.options.maxAttempts ?? 5)) {
                const wait = Math.min((this.options.backoffMs ?? 30_000) * 2 ** job.attempts, this.options.maxBackoffMs ?? 3_600_000);
                await this.options.store.retry(job, now + wait, reason);
                this.options.report.info('A job failed and is tried again', report);
                return;
            }
            await this.options.store.fail(job, reason, nextRun(job, now));
            this.options.report.info('A job failed', report);
            await this.options.firer.record(job.instance, JOB_FAILED_EVENT, { job: unitOf(job), kind: job.kind, run: job.run, attempts, reason });
        } catch (error) {
            this.options.report.info('A failed job was not updated', { app: job.instance.appId, job: unitOf(job), reason: reasonOf(error) });
        }
    }
}

/** A job's unit and transition, without the record values it captured: what reports name */
function unitOf(job: ClaimedJob): string {
    const at = job.id.indexOf('@');
    return at < 0 ? job.id : job.id.slice(0, at);
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

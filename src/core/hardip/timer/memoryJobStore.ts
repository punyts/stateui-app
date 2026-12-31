import { jobRunKey } from './jobs.js';
import type { ClaimedJob, JobInstance, JobStore, StoredJob, TimerJob } from './jobs.js';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const instanceText = (instance: JobInstance): string => `${instance.workspaceId}/${instance.appId}/${instance.person}`.toLowerCase();

/**
 * Jobs in memory, for one process: an edge on a data folder and tests. Lost when the process ends; an edge over
 * Postgres keeps them in `logic_job` (statenet-pg `PgJobStore`)
 */
export class MemoryJobStore implements JobStore {
    private readonly jobs = new Map<string, Mutable<StoredJob>>();

    constructor(private readonly now: () => number = Date.now) {}

    private key(instance: JobInstance, id: string): string {
        return `${instanceText(instance)}#${id}`;
    }

    private fresh(instance: JobInstance, job: TimerJob, version: number): Mutable<StoredJob> {
        return { ...job, instance: { ...instance }, status: 'pending', attempts: 0, version, runDue: job.due };
    }

    async sync(instance: JobInstance, jobs: readonly TimerJob[]): Promise<void> {
        const prefix = `${instanceText(instance)}#`;
        const wanted = new Set(jobs.map((job) => this.key(instance, job.id)));
        for (const key of [...this.jobs.keys()]) if (key.startsWith(prefix) && !wanted.has(key)) this.jobs.delete(key);
        for (const job of jobs) {
            const had = this.jobs.get(this.key(instance, job.id));
            if (had !== undefined && had.spec === job.spec) continue;
            this.jobs.set(this.key(instance, job.id), this.fresh(instance, job, (had?.version ?? 0) + 1));
        }
    }

    async set(instance: JobInstance, job: TimerJob): Promise<void> {
        const had = this.jobs.get(this.key(instance, job.id));
        this.jobs.set(this.key(instance, job.id), this.fresh(instance, job, (had?.version ?? 0) + 1));
    }

    async drop(instance: JobInstance, id: string): Promise<void> {
        this.jobs.delete(this.key(instance, id));
    }

    async claim(limit: number, leaseMs: number): Promise<ClaimedJob[]> {
        const now = this.now();
        const due = [...this.jobs.values()].filter((job) => job.status === 'pending' && job.due <= now).sort((a, b) => a.due - b.due).slice(0, limit);
        return due.map((job) => {
            const claimed: ClaimedJob = { ...job, instance: { ...job.instance }, run: jobRunKey(job.id, job.runDue) };
            job.due = now + leaseMs;
            return claimed;
        });
    }

    /** The stored job while it is still the claimed version */
    private current(job: ClaimedJob): Mutable<StoredJob> | undefined {
        const stored = this.jobs.get(this.key(job.instance, job.id));
        return stored !== undefined && stored.version === job.version ? stored : undefined;
    }

    async complete(job: ClaimedJob, next?: number): Promise<void> {
        const stored = this.current(job);
        if (stored === undefined) return;
        // a finished one-off run is removed: nothing reads it again, and its id may hold record keys
        if (next === undefined) {
            this.jobs.delete(this.key(job.instance, job.id));
            return;
        }
        stored.attempts = 0;
        delete stored.reason;
        stored.due = next;
        stored.runDue = next;
    }

    async retry(job: ClaimedJob, at: number, reason: string): Promise<void> {
        const stored = this.current(job);
        if (stored === undefined) return;
        stored.attempts += 1;
        stored.reason = reason;
        stored.due = at;
    }

    async fail(job: ClaimedJob, reason: string, next?: number): Promise<void> {
        const stored = this.current(job);
        if (stored === undefined) return;
        stored.reason = reason;
        stored.attempts += 1;
        if (next === undefined) stored.status = 'failed';
        else {
            stored.attempts = 0;
            stored.due = next;
            stored.runDue = next;
        }
    }

    async remove(job: ClaimedJob): Promise<void> {
        if (this.current(job) !== undefined) this.jobs.delete(this.key(job.instance, job.id));
    }

    async list(instance: JobInstance): Promise<StoredJob[]> {
        const prefix = `${instanceText(instance)}#`;
        return [...this.jobs].filter(([key]) => key.startsWith(prefix)).map(([, job]) => ({ ...job, instance: { ...job.instance } }));
    }
}

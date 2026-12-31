/**
 * A timer kept as a job: an `after` armed in a machine's `from` state, an `at` time or an `every` schedule. The node
 * keeps it, fires it when it is due, at least once, and for `every` keeps it for its next time
 */
export interface TimerJob {
    /** `<unit id>#<transition index>`, then `@<captured values as JSON>` for a record field's `at`: unique in the logic */
    id: string;
    kind: 'after' | 'at' | 'every';
    /** When it is due, epoch milliseconds */
    due: number;
    /** The cron expression of an `every` job, from which its next time is computed (`nextRun`) */
    every?: string;
    /**
     * What the due time was computed from: a stored job with the same id and spec keeps its own due time when the logic
     * starts again (an `after` keeps counting across a restart; a fired `at` stays done)
     */
    spec: string;
}

/** The instance a job belongs to: a person's instance of an app of a workspace */
export interface JobInstance {
    readonly workspaceId: string;
    readonly appId: string;
    readonly person: string;
}

/** A job as the store keeps it */
export interface StoredJob extends TimerJob {
    readonly instance: JobInstance;
    /** `pending` until it ran out of retries (`failed`; a run that completes is removed, an `every` stays pending) */
    readonly status: 'pending' | 'done' | 'failed';
    /** Failed tries of the current run */
    readonly attempts: number;
    /** Why the last try failed: a reason, never a value */
    readonly reason?: string;
    /** Moves on with each `set`, so a run that finishes after its job was set again leaves the new one alone */
    readonly version: number;
    /** When the current run was due: its retries keep it, so they share its idempotency key */
    readonly runDue: number;
}

/** A job claimed to run: leased to one node until it finishes or the lease runs out */
export interface ClaimedJob extends StoredJob {
    /** The run's idempotency key, the same on every try of one run: `<job id>/<run due, epoch ms>` */
    readonly run: string;
}

/** The idempotency key of a run */
export function jobRunKey(id: string, runDue: number): string {
    return `${id}/${runDue}`;
}

/**
 * Where a node keeps durable timers: `PgJobStore` (statenet-pg) on the edge, `MemoryJobStore` in one process. `sync`,
 * `set` and `drop` are the logic's; `claim` and what follows are the runner's (`JobRunner`). `complete`, `retry`,
 * `remove` and `fail` change a job only while its version is the claimed one. A finished one-off run is removed
 */
export interface JobStore {
    /** The instance's jobs at its logic's start: same id and spec kept as they are, others added or replaced, the rest dropped */
    sync(instance: JobInstance, jobs: readonly TimerJob[]): Promise<void>;
    /** Adds a pending job, or replaces the one with its id (moving its version on) */
    set(instance: JobInstance, job: TimerJob): Promise<void>;
    drop(instance: JobInstance, id: string): Promise<void>;
    /**
     * Up to `limit` pending jobs whose due time has come, oldest first, leased for `leaseMs` (their due time moved on by
     * it, so a node that stops mid-run leaves them to be claimed again). Safe across nodes: one claim per job
     */
    claim(limit: number, leaseMs: number): Promise<ClaimedJob[]>;
    /** The run is complete: removed, or with `next` (an `every`) pending again at that time as a new run */
    complete(job: ClaimedJob, next?: number): Promise<void>;
    /** The run failed and is tried again at `at`, with the same run key */
    retry(job: ClaimedJob, at: number, reason: string): Promise<void>;
    /** The run ran out of tries: `failed`, or with `next` (an `every`) pending at its next time, the reason kept */
    fail(job: ClaimedJob, reason: string, next?: number): Promise<void>;
    /** The logic no longer has the job, or the app is gone: it is removed */
    remove(job: ClaimedJob): Promise<void>;
    /** The instance's jobs, for the tools and tests */
    list(instance: JobInstance): Promise<StoredJob[]>;
}

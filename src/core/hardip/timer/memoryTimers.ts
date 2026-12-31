import type { Clock } from './clock.js';
import { MAX_DELAY, nextRun } from './due.js';
import type { TimerJob } from './jobs.js';

/**
 * Timer jobs held in memory on a clock, on a node without durable jobs (a browser, or logic run outside a server): a
 * job further out than `MAX_DELAY` is looked at again after `MAX_DELAY`, and an `every` takes its next time after each
 * run. Lost when the node stops
 */
export class MemoryTimers {
    private readonly timers = new Map<string, () => void>();
    /** Moves on with each `set` and `drop` of an id, so a run that sets or drops its own job is not undone */
    private readonly generations = new Map<string, number>();

    constructor(private readonly clock: Clock) {}

    /** Holds a job, replacing the one with its id; `fire` runs when it is due with the run's key */
    set(job: TimerJob, fire: (job: TimerJob, run: string) => void): void {
        const generation = this.bump(job.id);
        const at = Math.min(job.due, this.clock.now() + MAX_DELAY);
        const cancel = this.clock.wake(at, () => {
            if (this.generations.get(job.id) !== generation) return;
            this.timers.delete(job.id);
            if (at < job.due) {
                this.set(job, fire);
                return;
            }
            fire(job, `${job.id}:${job.due}`);
            if (this.generations.get(job.id) !== generation) return;
            const next = nextRun({ every: job.every, runDue: job.due }, this.clock.now());
            if (next !== undefined) this.set({ ...job, due: next }, fire);
        });
        this.timers.set(job.id, cancel);
    }

    drop(id: string): void {
        this.bump(id);
    }

    /** Cancels every timer */
    clear(): void {
        for (const cancel of this.timers.values()) cancel();
        this.timers.clear();
        this.generations.clear();
    }

    private bump(id: string): number {
        this.timers.get(id)?.();
        this.timers.delete(id);
        const generation = (this.generations.get(id) ?? 0) + 1;
        this.generations.set(id, generation);
        return generation;
    }
}

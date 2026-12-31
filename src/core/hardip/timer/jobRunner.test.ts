import { describe, expect, it, vi } from 'vitest';
import type { Clock } from './clock.js';
import { JobRunner } from './jobRunner.js';
import type { JobFireOutcome } from './jobRunner.js';
import type { JobInstance } from './jobs.js';
import { MemoryJobStore } from './memoryJobStore.js';

const T0 = Date.parse('2027-01-04T08:00:00Z');
const INSTANCE: JobInstance = { workspaceId: 'w-1', appId: 'app-1', person: 'w-1' };
const QUIET = Object.freeze({ info: (): void => undefined });

/** A clock the test moves; its wake-ups run when it passes them */
function movedClock() {
    const state = { now: T0 };
    let wakes: { at: number; run: () => void }[] = [];
    const clock: Clock = {
        now: () => state.now,
        wake: (at, run) => {
            const wake = { at, run };
            wakes.push(wake);
            return () => {
                wakes = wakes.filter((each) => each !== wake);
            };
        }
    };
    const advance = (ms: number): void => {
        state.now += ms;
        const due = wakes.filter((wake) => wake.at <= state.now);
        wakes = wakes.filter((wake) => wake.at > state.now);
        for (const wake of due) wake.run();
    };
    return { state, clock, advance, pending: () => wakes.length };
}

function runnerWith(outcome: JobFireOutcome) {
    const moved = movedClock();
    const store = new MemoryJobStore(moved.clock.now);
    const firer = { fire: vi.fn(async () => outcome), record: vi.fn(async () => undefined) };
    const runner = new JobRunner({ store, firer, clock: moved.clock, report: QUIET, maxAttempts: 3, backoffMs: 1000 });
    return { ...moved, store, firer, runner };
}

describe('JobRunner', () => {
    it('should try a failing run again with a doubling backoff and the same run key, then fail it and record job.failed', async () => {
        // Arrange
        const { state, store, firer, runner } = runnerWith('failed');
        await store.set(INSTANCE, { id: 'rule:remind#0', kind: 'at', due: T0, spec: `at:${T0}` });

        // Act
        const dues: number[] = [];
        for (let i = 0; i < 3; i += 1) {
            await runner.tick();
            const [job] = await store.list(INSTANCE);
            dues.push((job?.due ?? 0) - state.now);
            state.now = job?.due ?? state.now;
        }
        const [job] = await store.list(INSTANCE);

        // Assert
        expect(dues.slice(0, 2)).toEqual([1000, 2000]);
        expect(job).toMatchObject({ status: 'failed', attempts: 3, reason: 'the logic failed' });
        expect(new Set(firer.fire.mock.calls.map((call) => (call as unknown[])[2]))).toEqual(new Set([`rule:remind#0/${T0}`]));
        expect(firer.record).toHaveBeenCalledWith(INSTANCE, 'job.failed', expect.objectContaining({ job: 'rule:remind#0', kind: 'at', attempts: 3 }));
    });

    it('should move an every job on to its next time, remove a finished one-off, and remove a job the logic no longer has', async () => {
        // Arrange
        const every = runnerWith('fired');
        await every.store.set(INSTANCE, { id: 'rule:digest#0', kind: 'every', every: '0 9 * * *', due: T0, spec: 'every:0 9 * * *' });
        await every.store.set(INSTANCE, { id: 'rule:once#0', kind: 'at', due: T0, spec: `at:${T0}` });
        const gone = runnerWith('unknown');
        await gone.store.set(INSTANCE, { id: 'rule:gone#0', kind: 'at', due: T0, spec: 'at:0' });

        // Act
        await every.runner.tick();
        await gone.runner.tick();
        const left = await every.store.list(INSTANCE);

        // Assert
        expect(left).toHaveLength(1);
        expect(left[0]).toMatchObject({ id: 'rule:digest#0', status: 'pending', due: Date.parse('2027-01-04T09:00:00Z'), runDue: Date.parse('2027-01-04T09:00:00Z') });
        expect(await gone.store.list(INSTANCE)).toEqual([]);
    });

    it('should claim on its clock once started, and stop claiming once stopped', async () => {
        // Arrange
        const { advance, pending, store, firer, runner } = runnerWith('fired');
        await store.set(INSTANCE, { id: 'rule:once#0', kind: 'at', due: T0 + 500, spec: 'at:1' });

        // Act
        runner.start();
        advance(1000);
        await vi.waitFor(() => expect(firer.fire).toHaveBeenCalledTimes(1));
        await runner.stop();

        // Assert
        expect(pending()).toBe(0);
        expect(await store.list(INSTANCE)).toEqual([]);
    });
});

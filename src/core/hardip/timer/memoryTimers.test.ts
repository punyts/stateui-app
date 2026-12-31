import { describe, expect, it } from 'vitest';
import type { Clock } from './clock.js';
import { MAX_DELAY, MAX_JOB_DELAY, afterDue, atDue, everyDue } from './due.js';
import type { TimerJob } from './jobs.js';
import { MemoryTimers } from './memoryTimers.js';

const T0 = Date.parse('2027-01-04T08:00:00Z');
const HOUR = 3_600_000;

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
        const until = state.now + ms;
        for (;;) {
            const next = wakes.filter((wake) => wake.at <= until).sort((a, b) => a.at - b.at)[0];
            if (!next) break;
            wakes = wakes.filter((wake) => wake !== next);
            state.now = next.at;
            next.run();
        }
        state.now = until;
    };
    return { clock, advance, wakes: () => wakes.map((wake) => wake.at - state.now) };
}

describe('timer due times', () => {
    it('should cap an after at a day in memory and 366 days with durable jobs', () => {
        // Arrange
        const twoDays = 2 * 24 * HOUR;

        // Act
        const inMemory = afterDue(T0, twoDays, false);
        const durable = afterDue(T0, twoDays, true);

        // Assert
        expect(inMemory).toBeUndefined();
        expect(durable).toBe(T0 + twoDays);
        expect(afterDue(T0, MAX_DELAY, false)).toBe(T0 + MAX_DELAY);
        expect(afterDue(T0, MAX_JOB_DELAY + 1, true)).toBeUndefined();
        expect(afterDue(T0, -1, true)).toBeUndefined();
    });

    it('should read an at from an ISO time or epoch milliseconds, and an every as UTC cron', () => {
        // Arrange
        const iso = '2027-01-05T10:00:00Z';

        // Act
        const at = atDue(iso);
        const every = everyDue('0 9 * * *', T0);

        // Assert
        expect(at).toBe(Date.parse(iso));
        expect(atDue(T0)).toBe(T0);
        expect(atDue('soon')).toBeUndefined();
        expect(every).toBe(Date.parse('2027-01-04T09:00:00Z'));
        expect(everyDue('not cron', T0)).toBeUndefined();
    });
});

describe('MemoryTimers', () => {
    it('should look again after a day at a job further out, and fire it at its time with its run key', () => {
        // Arrange
        const { clock, advance, wakes } = movedClock();
        const timers = new MemoryTimers(clock);
        const fired: string[] = [];
        const job: TimerJob = { id: 'rule:r#0', kind: 'at', due: T0 + 30 * HOUR, spec: 'at:x' };

        // Act
        timers.set(job, (_, run) => fired.push(run));
        const first = wakes();
        advance(24 * HOUR);
        const second = wakes();
        advance(6 * HOUR);

        // Assert
        expect(first).toEqual([24 * HOUR]);
        expect(second).toEqual([6 * HOUR]);
        expect(fired).toEqual([`rule:r#0:${T0 + 30 * HOUR}`]);
        expect(wakes()).toEqual([]);
    });

    it('should hold an every for its next time after each run, and not after it is dropped', () => {
        // Arrange
        const { clock, advance, wakes } = movedClock();
        const timers = new MemoryTimers(clock);
        let runs = 0;
        const job: TimerJob = { id: 'rule:d#0', kind: 'every', every: '0 * * * *', due: T0 + HOUR, spec: 'every:0 * * * *' };

        // Act
        timers.set(job, () => {
            runs += 1;
        });
        advance(2 * HOUR);
        timers.drop(job.id);
        advance(2 * HOUR);

        // Assert
        expect(runs).toBe(2);
        expect(wakes()).toEqual([]);
    });
});

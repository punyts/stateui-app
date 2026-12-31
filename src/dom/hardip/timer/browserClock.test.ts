import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserClock } from './browserClock.js';

describe('browserClock', () => {
    beforeEach(() => vi.useFakeTimers({ now: Date.parse('2027-01-04T08:00:00Z') }));
    afterEach(() => vi.useRealTimers());

    it('should run a wake-up at its time and not one that was cancelled', () => {
        // Arrange
        const clock = browserClock();
        const ran: string[] = [];
        clock.wake(clock.now() + 1000, () => ran.push('kept'));
        const cancel = clock.wake(clock.now() + 1000, () => ran.push('cancelled'));
        cancel();

        // Act
        vi.advanceTimersByTime(999);
        const early = [...ran];
        vi.advanceTimersByTime(1);

        // Assert
        expect(early).toEqual([]);
        expect(ran).toEqual(['kept']);
    });

    it('should wait again past the longest timeout and run a past time at once', () => {
        // Arrange
        const clock = browserClock();
        const ran: string[] = [];
        clock.wake(clock.now() + 30 * 86_400_000, () => ran.push('far'));
        clock.wake(clock.now() - 5, () => ran.push('past'));

        // Act
        vi.advanceTimersByTime(0);
        const first = [...ran];
        vi.advanceTimersByTime(30 * 86_400_000);

        // Assert
        expect(first).toEqual(['past']);
        expect(ran).toEqual(['past', 'far']);
    });
});

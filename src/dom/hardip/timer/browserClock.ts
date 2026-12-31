import type { Clock } from '../../../core/hardip/timer/clock.js';

/** The longest wait one `setTimeout` holds; a later wake waits again */
const MAX_TIMEOUT = 2 ** 31 - 1;

/**
 * The browser's clock for the timer primitive: the page's time and in-memory wake-ups, for client-lane timers.
 * Nothing outlives the page: durable timers are server-lane, kept and fired on the edge
 */
export function browserClock(): Clock {
    return {
        now: () => Date.now(),
        wake(at, run) {
            let timer: ReturnType<typeof setTimeout>;
            const wait = (): void => {
                const left = at - Date.now();
                timer = setTimeout(left > MAX_TIMEOUT ? wait : run, Math.min(Math.max(0, left), MAX_TIMEOUT));
            };
            wait();
            return () => clearTimeout(timer);
        }
    };
}

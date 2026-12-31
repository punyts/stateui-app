import { describe, expect, it } from 'vitest';
import { cloneJson, isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { nextCronText, parseCron } from '../hardip/timer/index.js';
import type { TimerJob } from '../hardip/timer/index.js';
import { createLogicEngine, readLogic } from './index.js';
import type { LogicDocument, LogicHost, LogicWrite } from './index.js';

const T0 = Date.parse('2027-01-04T08:00:00Z');

function walk(state: JsonValue, path: string): JsonValue | undefined {
    let current: JsonValue | undefined = state;
    for (const step of path.slice(2).split('.')) {
        if (!isObject(current)) return undefined;
        current = current[step];
    }
    return current;
}

/** A host over plain JSON with durable jobs kept in a map, as a server keeps them */
function jobsHost(initial: JsonObject, options: { stored?: Map<string, TimerJob> } = {}) {
    const state = { root: cloneJson(initial) as JsonValue };
    const stored = options.stored ?? new Map<string, TimerJob>();
    const clock = { now: T0 };
    const apply = (write: LogicWrite): void => {
        const steps = write.path.slice(2).split('.');
        let current = state.root as JsonObject;
        for (const step of steps.slice(0, -1)) {
            if (!isObject(current[step])) current[step] = {};
            current = current[step] as JsonObject;
        }
        const last = steps[steps.length - 1] as string;
        if (write.value === undefined) delete current[last];
        else current[last] = cloneJson(write.value);
    };
    const host: LogicHost = {
        get: (path) => walk(state.root, path),
        commit: (writes) => writes.forEach(apply),
        clock: { now: () => clock.now, wake: () => () => undefined },
        jobs: {
            sync: (jobs) => {
                const keep = new Map<string, TimerJob>();
                for (const job of jobs) {
                    const had = stored.get(job.id);
                    keep.set(job.id, had !== undefined && had.spec === job.spec ? had : job);
                }
                stored.clear();
                for (const [id, job] of keep) stored.set(id, job);
            },
            set: (job) => stored.set(job.id, job),
            drop: (id) => stored.delete(id)
        }
    };
    return { host, stored, clock, apply, get: (path: string) => walk(state.root, path) };
}

describe('cron', () => {
    it('should read five fields and find the next whole minute each names, in UTC', () => {
        // Arrange
        const weekdaysAtNine = '0 9 * * 1-5';

        // Act
        const monday = nextCronText(weekdaysAtNine, Date.parse('2027-01-04T08:00:00Z'));
        const friday = nextCronText(weekdaysAtNine, Date.parse('2027-01-08T09:00:00Z'));
        const quarter = nextCronText('*/15 * * * *', Date.parse('2027-01-04T08:07:30Z'));

        // Assert
        expect(new Date(monday as number).toISOString()).toBe('2027-01-04T09:00:00.000Z');
        expect(new Date(friday as number).toISOString()).toBe('2027-01-11T09:00:00.000Z');
        expect(new Date(quarter as number).toISOString()).toBe('2027-01-04T08:15:00.000Z');
        expect(parseCron('0 9 * *')).toContain('five fields');
        expect(parseCron('61 * * * *')).toContain('outside');
        expect(nextCronText('0 0 30 2 *', T0)).toBeUndefined();
        // a day field starting with * is not restricted: odd days that are Mondays, not odd days or Mondays
        expect(new Date(nextCronText('0 0 */2 * 1', T0) as number).toISOString()).toBe('2027-01-11T00:00:00.000Z');
        expect(parseCron('61 * * * *')).not.toContain('61');
    });
});

describe('readLogic: at, every and long after', () => {
    it('should take at, every and an after past a day on the server, and refuse what is not a time or a schedule', () => {
        // Arrange
        const logic = {
            rules: {
                digest: { when: { every: '0 9 * * 1' }, do: [{ command: 'set', target: '$.data.digest', value: 1 }] },
                launch: { when: { at: '2027-02-01T10:00:00Z' }, do: [{ command: 'set', target: '$.data.launched', value: true }] },
                remind: { when: { at: '$.data.reminders.{id}.due' }, do: [{ command: 'set', target: '$.data.reminders.{id}.sent', value: true }] },
                badTime: { when: { at: 'next tuesday' }, do: [{ command: 'set', target: '$.data.x', value: 1 }] },
                badCron: { when: { every: 'hourly' }, do: [{ command: 'set', target: '$.data.x', value: 1 }] },
                inBrowser: { when: { every: '0 * * * *' }, do: [{ command: 'set', target: '$.data.x', value: 1 }], runs: 'client' }
            },
            machines: {
                trial: { state: '$.data.trial', initial: 'running', transitions: [{ from: 'running', when: { after: 14 * 86_400_000 }, to: 'ended' }] }
            }
        };

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-LOGIC-TIME', '$.logic.rules.badTime.when.at'],
            ['SUI-LOGIC-CRON', '$.logic.rules.badCron.when.every'],
            ['SUI-LOGIC-RUNS', '$.logic.rules.inBrowser.when']
        ]);
        expect(Object.keys(result.logic.rules ?? {})).toEqual(['digest', 'launch', 'remind']);
        expect(result.logic.machines?.['trial']?.transitions[0]?.when.after).toBe(14 * 86_400_000);
    });
});

describe('createLogicEngine: durable jobs', () => {
    const LOGIC = {
        machines: {
            trial: {
                state: '$.data.trial',
                initial: 'running',
                transitions: [{ from: 'running', when: { after: 2 * 86_400_000 }, do: [{ command: 'set', target: '$.data.endedBy', value: '{{ $trigger.run }}' }], to: 'ended' }]
            }
        },
        rules: {
            digest: { when: { every: '0 9 * * *' }, do: [{ command: 'increment', target: '$.data.digests' }] },
            remind: { when: { at: '$.data.reminders.{id}.due' }, do: [{ command: 'set', target: '$.data.reminders.{id}.sent', value: '{{ $trigger.run }}' }] }
        }
    } as unknown as LogicDocument;
    const DATA = { data: { reminders: { r1: { due: '2027-01-05T10:00:00Z' } } } } as JsonObject;

    it('should give every job to the host at start, and fire each by id with its run key', () => {
        // Arrange
        const memory = jobsHost(DATA);
        const engine = createLogicEngine(LOGIC, memory.host);

        // Act
        engine.start();
        const jobs = [...memory.stored.values()].map((job) => [job.id, job.kind, new Date(job.due).toISOString()]);
        const digest = engine.fire('rule:digest#0', 'digest-1');
        const remind = engine.fire('rule:remind#0@["r1"]', 'remind-1');
        const trial = engine.fire('machine:trial#0', 'trial-1');
        const again = engine.fire('machine:trial#0', 'trial-2');

        // Assert
        expect(jobs).toEqual([
            ['machine:trial#0', 'after', '2027-01-06T08:00:00.000Z'],
            ['rule:digest#0', 'every', '2027-01-04T09:00:00.000Z'],
            ['rule:remind#0@["r1"]', 'at', '2027-01-05T10:00:00.000Z']
        ]);
        expect([digest, remind, trial, again]).toEqual(['fired', 'fired', 'fired', 'skipped']);
        expect(memory.get('$.data.digests')).toBe(1);
        expect(memory.get('$.data.reminders.r1.sent')).toBe('remind-1');
        expect(memory.get('$.data.trial')).toBe('ended');
        expect(memory.get('$.data.endedBy')).toBe('trial-1');
        expect(engine.fire('rule:gone#0', 'x')).toBe('unknown');
    });

    it('should move a record field job when the field changes and drop it with the record', () => {
        // Arrange
        const memory = jobsHost(DATA);
        const engine = createLogicEngine(LOGIC, memory.host);
        engine.start();

        // Act
        memory.apply({ path: '$.data.reminders.r1.due', value: '2027-01-07T10:00:00Z' });
        memory.apply({ path: '$.data.reminders.r2', value: { due: '2027-01-08T10:00:00Z' } });
        engine.changes([{ path: '$.data.reminders.r1.due', value: '2027-01-07T10:00:00Z' }, { path: '$.data.reminders.r2', value: { due: '2027-01-08T10:00:00Z' } }]);
        const moved = memory.stored.get('rule:remind#0@["r1"]')?.due;
        const added = memory.stored.get('rule:remind#0@["r2"]')?.due;
        memory.apply({ path: '$.data.reminders.r1' });
        engine.changes([{ path: '$.data.reminders.r1' }]);

        // Assert
        expect(moved).toBe(Date.parse('2027-01-07T10:00:00Z'));
        expect(added).toBe(Date.parse('2027-01-08T10:00:00Z'));
        expect(memory.stored.has('rule:remind#0@["r1"]')).toBe(false);
        expect(engine.fire('rule:remind#0@["r1"]', 'late')).toBe('skipped');
        expect(engine.fire('rule:remind#0@["r2"]', 'moved', Date.parse('2027-01-05T10:00:00Z'))).toBe('skipped');
        expect(engine.fire('rule:remind#0@["r2"]', 'due', Date.parse('2027-01-08T10:00:00Z'))).toBe('fired');
    });

    it('should keep the due time of a stored after when the logic starts again, as after a restart', () => {
        // Arrange: the first server armed the trial two days out, then stopped a day later
        const first = jobsHost(DATA);
        createLogicEngine(LOGIC, first.host).start();
        const second = jobsHost({ ...DATA, data: { ...(DATA['data'] as JsonObject), trial: 'running' } }, { stored: first.stored });
        second.clock.now = T0 + 86_400_000;

        // Act
        createLogicEngine(LOGIC, second.host).start();

        // Assert
        expect(second.stored.get('machine:trial#0')?.due).toBe(T0 + 2 * 86_400_000);
    });

    it('should answer fired when the job ran and only a unit later in its chain failed', () => {
        // Arrange
        const logic = {
            rules: {
                digest: { when: { every: '0 9 * * *' }, do: [{ command: 'increment', target: '$.data.digests' }] },
                after: { when: { path: '$.data.digests' }, do: [{ command: 'increment', target: '$.data.label' }] }
            }
        } as unknown as LogicDocument;
        const failures: string[] = [];
        const memory = jobsHost({ data: { digests: 0, label: 'text' } });
        const engine = createLogicEngine(logic, { ...memory.host, failed: (failure) => failures.push(failure.name) });
        engine.start();

        // Act
        const outcome = engine.fire('rule:digest#0', 'digest-1');

        // Assert
        expect(failures).toEqual(['after']);
        expect(outcome).toBe('fired');
        expect(memory.get('$.data.digests')).toBe(1);
    });

    it('should hold at and every on schedule within a day on a host without durable jobs', () => {
        // Arrange
        const timers: { ms: number; run: () => void }[] = [];
        const memory = jobsHost(DATA);
        const { jobs: _jobs, ...rest } = memory.host;
        const engine = createLogicEngine(LOGIC, { ...rest, clock: { now: () => memory.clock.now, wake: (at, run) => (timers.push({ ms: at - memory.clock.now, run }), () => undefined) } });

        // Act
        engine.start();
        timers[0]?.run();
        memory.clock.now = T0 + 86_400_000;
        timers[1]?.run();

        // Assert: the digest at 09:00 is an hour away; the reminder on the 5th and the next digest wait a day and come
        // back, and a day later the reminder is two hours away
        expect(timers.map((timer) => timer.ms)).toEqual([3_600_000, 86_400_000, 86_400_000, 7_200_000]);
        expect(memory.get('$.data.digests')).toBe(1);
    });
});

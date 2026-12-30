import { describe, expect, it } from 'vitest';
import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { createLogicEngine, readLogic } from './index.js';
import type { LogicBadge, LogicFailure, LogicHost, LogicNotice } from './index.js';

function walk(state: JsonValue, path: string): JsonValue | undefined {
    let current: JsonValue | undefined = state;
    for (const step of path.slice(2).split('.')) {
        if (!isObject(current)) return undefined;
        current = current[step];
    }
    return current;
}

describe('readLogic: notice and badge', () => {
    it('should take a notice and a badge on the server, and refuse them in the browser or without their keys', () => {
        // Arrange
        const logic = {
            rules: {
                tell: { when: { path: '$.data.messages.{id}' }, do: [{ command: 'notice', value: { to: '$trigger.to', title: 'New message', screen: 'thread' } }] },
                count: { when: { path: '$.data.unread' }, do: [{ command: 'badge', value: { count: '$trigger' } }] },
                noTitle: { when: { path: '$.data.a' }, do: [{ command: 'notice', value: { to: 'p1' } }] },
                address: { when: { path: '$.data.b' }, do: [{ command: 'notice', value: { to: 'p1', title: 'x', email: 'a@b.c' } }] },
                inBrowser: { when: { path: '$.data.c' }, do: [{ command: 'badge', value: { count: 1 } }], runs: 'browser' }
            }
        };

        // Act
        const result = readLogic(logic);

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-LOGIC-NOTICE', '$.logic.rules.noTitle.do.0.value'],
            ['SUI-LOGIC-NOTICE', '$.logic.rules.address.do.0.value'],
            ['SUI-LOGIC-RUNS', '$.logic.rules.inBrowser.do.0']
        ]);
        expect(Object.keys(result.logic.rules ?? {})).toEqual(['tell', 'count']);
    });
});

describe('createLogicEngine: notice and badge', () => {
    function run(host: Partial<LogicHost>, state: JsonObject, change: { path: string; value: JsonValue }) {
        const logic = readLogic({
            rules: {
                tell: {
                    when: { path: '$.data.messages.{id}' },
                    do: [{ command: 'notice', value: { to: '$trigger.to', title: 'From {{ $trigger.from }}', body: '$trigger.text', screen: 'thread', state: { '$.app.thread': '{{ id }}' } } }]
                },
                count: { when: { path: '$.data.unread' }, do: [{ command: 'badge', value: { count: '$trigger' } }] }
            }
        }).logic;
        const failures: LogicFailure[] = [];
        const engine = createLogicEngine(logic, { get: (path) => walk(state, path), commit: () => undefined, failed: (failure) => failures.push(failure), ...host });
        engine.start();
        engine.changes([change]);
        return failures;
    }

    it('should give the host the notice with its values resolved, after the transition commits', () => {
        // Arrange
        const notices: LogicNotice[] = [];
        const message = { to: ['p-1', 'p-2', 'p-1'], from: 'Ann', text: 'Lunch?' };

        // Act
        const failures = run({ notice: (notice) => notices.push(notice) }, { data: { messages: { m1: message } } }, { path: '$.data.messages.m1', value: message });

        // Assert
        expect(failures).toEqual([]);
        expect(notices).toEqual([{ to: ['p-1', 'p-2'], title: 'From Ann', body: 'Lunch?', screen: 'thread', state: { '$.app.thread': 'm1' } }]);
    });

    it('should fail a notice to an address, and a notice on a host that sends none', () => {
        // Arrange
        const notices: LogicNotice[] = [];
        const message = { to: 'ann@example.com', from: 'Ann', text: 'Hi' };

        // Act
        const refused = run({ notice: (notice) => notices.push(notice) }, { data: { messages: { m1: message } } }, { path: '$.data.messages.m1', value: message });
        const hostless = run({}, { data: { messages: { m1: { ...message, to: 'p-1' } } } }, { path: '$.data.messages.m1', value: { ...message, to: 'p-1' } });

        // Assert
        expect(notices).toEqual([]);
        expect(refused[0]?.reason).toContain('never an address');
        expect(hostless[0]?.reason).toContain('server');
    });

    it('should give the host a badge with a whole count', () => {
        // Arrange
        const badges: LogicBadge[] = [];

        // Act
        const failures = run({ badge: (badge) => badges.push(badge) }, { data: { unread: 3 } }, { path: '$.data.unread', value: 3 });

        // Assert
        expect(failures).toEqual([]);
        expect(badges).toEqual([{ count: 3 }]);
    });
});

import type { LogicDocument, LogicSide } from './types.js';

const GROUPS = ['machines', 'rules', 'tables', 'computes', 'effects'] as const;

/**
 * True for a request effect, which calls the browser edge as the person, and a browser effect, which asks the window:
 * both run in the browser
 */
function isRequestEffect(unit: object): boolean {
    return Object.hasOwn(unit, 'route') || Object.hasOwn(unit, 'browser');
}

/**
 * The units of a logic document that run on one side of a Full-mode app: `server` takes the units without `runs` and
 * those with `runs: "server"`, `browser` those with `runs: "browser"` and the request and browser effects. Groups left with no unit are absent; both sides
 * keep `work`, so the result of a side with no units is `{}` or the working values alone
 */
export function logicFor(logic: LogicDocument, side: LogicSide): LogicDocument {
    // Both sides start the working values: a unit of either may read them
    const kept: LogicDocument = logic.work === undefined ? {} : { work: logic.work };
    for (const group of GROUPS) {
        const entries = Object.entries(logic[group] ?? {}).filter(([, unit]) => (unit.runs ?? (isRequestEffect(unit) ? 'browser' : 'server')) === side);
        if (entries.length > 0) (kept as Record<string, unknown>)[group] = Object.fromEntries(entries);
    }
    return kept;
}


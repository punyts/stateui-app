import { BASIC_FUNCTIONS } from './functions/basic.js';

/*
 * The logic's closed vocabulary, which an editor reads to offer and check what logic may hold: its commands, the keys
 * each takes, and the names its expressions may call. It holds no engine code, so the browser runtime's `core` may
 * hold it (runtime-bundle/build.ts keeps `core/logic` out of `core`)
 */

/** The built-in commands, the only way logic changes anything */
export const LOGIC_COMMANDS = [
    'set',
    'merge',
    'copy',
    'toggle',
    'increment',
    'reset',
    'save-data',
    'delete-data',
    'pull-data',
    'query',
    'notify',
    'call',
    'reject',
    'navigate',
    'node-command',
    'notice',
    'badge'
] as const;

export type LogicCommandName = (typeof LOGIC_COMMANDS)[number];

/** The keys a logic command object may carry */
export const LOGIC_COMMAND_KEYS = [
    'command',
    'target',
    'value',
    'from',
    'into',
    'key',
    'as',
    'sort',
    'filter',
    'window',
    'reason',
    'await',
    'name',
    'tab',
    'group',
    'aggregate'
] as const;

/** A key of a logic command other than `command` */
export type LogicCommandKey = Exclude<(typeof LOGIC_COMMAND_KEYS)[number], 'command'>;

/** What a command needs to act (`needs`) and every key it reads (`takes`, `needs` included) */
export interface LogicCommandShape {
    readonly needs: readonly LogicCommandKey[];
    readonly takes: readonly LogicCommandKey[];
}

/**
 * The shape of each command: `readLogic` refuses a command that lacks a key it needs or carries one it does not take, and
 * an editor reads the same table for the lines a command holds
 */
export const LOGIC_COMMAND_SHAPES: Readonly<Record<LogicCommandName, LogicCommandShape>> = {
    set: { needs: ['target'], takes: ['target', 'value'] },
    merge: { needs: ['target', 'value'], takes: ['target', 'value'] },
    copy: { needs: ['from', 'target'], takes: ['from', 'target'] },
    toggle: { needs: ['target'], takes: ['target'] },
    increment: { needs: ['target'], takes: ['target', 'value'] },
    reset: { needs: ['target'], takes: ['target'] },
    'save-data': { needs: ['into', 'value'], takes: ['into', 'value', 'key', 'filter', 'as', 'await'] },
    'delete-data': { needs: ['target'], takes: ['target', 'filter', 'as', 'await'] },
    'pull-data': { needs: ['from', 'target'], takes: ['from', 'target'] },
    query: { needs: ['from', 'into'], takes: ['from', 'into', 'filter', 'sort', 'window', 'group', 'aggregate'] },
    notify: { needs: ['target'], takes: ['target', 'value'] },
    call: { needs: ['target', 'as'], takes: ['target', 'value', 'as'] },
    reject: { needs: [], takes: ['reason'] },
    navigate: { needs: ['target'], takes: ['target', 'value', 'tab'] },
    'node-command': { needs: ['target', 'name'], takes: ['target', 'name', 'value'] },
    notice: { needs: ['value'], takes: ['value'] },
    badge: { needs: ['value'], takes: ['value'] }
};

/** The host functions of logic expressions beyond the basic ones, by name (the engine's `HOST_FUNCTIONS`) */
const HOST_FUNCTION_NAMES = [
    'matches', 'contains', 'countWhere', 'sumWhere', 'dateOf', 'addDays', 'daysBetween', 'at', 'ancestors', 'criticalPath', 'checkDigits', 'fill',
    'loft', 'revolve', 'mirror', 'combine', 'customOf', 'scatter', 'sculpt', 'displace', 'blend', 'posedBones', 'reach', 'heading',
    'route', 'overlaps', 'hits', 'nextOccurrence', 'occurrences', 'recurrences', 'recurrenceText',
    'mailBuild', 'mailRead', 'base64urlEncode', 'base64urlDecode'
] as const;

/** The names a logic expression may call a function by: the fixed library and the engine's `lookup` */
export const LOGIC_FUNCTION_NAMES: readonly string[] = Object.freeze([...Object.keys(BASIC_FUNCTIONS), ...HOST_FUNCTION_NAMES, 'lookup']);

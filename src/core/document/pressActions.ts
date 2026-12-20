/**
 * What an event of a part does, as the inspector's "When …" sections read and write it: a node's `on` maps an event to
 * one command or a list of them.
 *
 * These functions are also the page scripts' own (statenet's `COMMANDS_TEXT_JS` and `PRESS_ACTIONS_JS` are their text). So each
 * must stay self-contained, using only its arguments, the language, the others of this file and `linkGroups` of
 * `linkChoices.ts` (which the inspector script holds too) by name
 */

import { linkGroups } from './linkChoices.js';

/** An operation of a node write (`POST /edit/<id>/nodes`) */
export interface ActionOperation {
    readonly op: 'set' | 'merge' | 'remove';
    readonly path: string;
    readonly value?: unknown;
}

/**
 * The sentence of the inspector an action is shown as: Go to a screen, Set a value, Switch a value on or off, Show or
 * hide a part, Tell a part to…, Undo and Redo; `other` is one the sentences do not cover, shown read-only
 */
export type ActionKind = 'navigate' | 'set' | 'toggle' | 'show' | 'tell' | 'undo' | 'redo' | 'other';

/** The name a write gives a part it names that has none yet: its `@id` path and the name */
export interface ActionName {
    readonly path: string;
    readonly value: string;
}

/**
 * A place Set a value or Switch a value on or off writes: its path, the kind of value it takes (and a text's closed
 * choices), and what the page says of it: its group of the Link chooser and the target in that group
 */
export interface WhereTarget {
    readonly path: string;
    readonly type: 'boolean' | 'number' | 'text';
    readonly values?: readonly string[];
    readonly group: { readonly kind: string; readonly title?: string };
    readonly target: { readonly field?: string; readonly part?: string; readonly property?: string };
    readonly name?: ActionName;
}

/** A part Show or hide a part acts on: the path of its `hidden`, its component and label */
export interface PartTarget {
    readonly path: string;
    readonly component: string;
    readonly label: string;
    readonly name?: ActionName;
}

/**
 * A part Tell a part to… may tell: its target (null for the part itself, `$parent` for the part around it, `$row` for
 * the row it lies in, `#name` for another part), its commands that are not system commands, and for each command whose
 * value is a key of a map, those keys
 */
export interface TellTarget {
    readonly target: string | null;
    readonly kind: 'self' | 'parent' | 'row' | 'part';
    readonly component: string;
    readonly label: string;
    readonly commands: readonly string[];
    readonly values: Readonly<Record<string, readonly string[]>>;
    readonly name?: ActionName;
}

/** What the sentences of an event may write: the places a value is set or switched, the parts shown or hidden, the parts told */
export interface ActionChoices {
    readonly where: readonly WhereTarget[];
    readonly parts: readonly PartTarget[];
    readonly tell: readonly TellTarget[];
    /** The parts named `#name`, by their paths: an action that names one by its path is the same action (`spelled`) */
    readonly named: Readonly<Record<string, string>>;
}

/**
 * What the sentences of an event of the node at `path` may write, from what the node may name (`GET /scope`), so that
 * every choice validates with no error and no warning:
 * - Set a value and Switch a value on or off write the Link chooser's targets of a text, a number or a yes or no
 *   (`linkGroups`), without the connection, a Selected group of a list that does not select one row, and a part's
 *   `hidden`, which Show or hide a part writes;
 * - Show or hide a part acts on the other parts of the tree and of the app node that have `hidden`;
 * - Tell a part to… offers the part itself, the part around it and the row it lies in when their components have
 *   commands, then the other parts that have; a command named as a system command (`toggle`, `undo`) is never offered,
 *   since `on` reads it as the system's, nor one that needs what the sentence cannot give (`commandNeeds`): a value
 *   with no keys to choose from, a row other than through `$row`, or a value or else an event's payload (`box`,
 *   `place`: a viewport's or a map's `lookAt`), which a sentence cannot give.
 * A part is named `#name` where that name reaches it alone (`unique`); one with no name gets it in the same write
 * (`name`). Any other part, such as one of the app node seen from a screen, is named by its path (`$.app.toasts`),
 * which stateui-app resolves against its own tree. On `change` and `input` nothing the node itself links to is offered
 * (`SUI-ON-LINKED`)
 */
export function actionChoices(scope: Record<string, unknown>, path: string, event: string): ActionChoices {
    const SYSTEM = ['set', 'toggle', 'navigate', 'request.approve', 'request.reject', 'request.withdraw', 'undo', 'redo'];
    const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((each) => each !== null && typeof each === 'object') : []);
    const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
    const treeOf = (at: string): string => (/^\$\.(app|screens\.[^.]+)/.exec(at) || [])[1] || '';
    const links = Object.values(record(scope['links']));
    const linked = event === 'change' || event === 'input' ? links : [];
    const everyPart = list(scope['parts']);
    const offered = (part: Record<string, unknown>): boolean => part['path'] !== path && part['inRow'] !== true && (treeOf(String(part['path'])) === treeOf(path) || treeOf(String(part['path'])) === 'app');
    const parts = everyPart.filter(offered);
    // What an action names a part by: `#name` where that name reaches it alone from the node, else its path
    const byName = (part: Record<string, unknown>): boolean => part['unique'] === true && treeOf(String(part['path'])) === treeOf(path);
    const baseOf = (part: Record<string, unknown>): string => (byName(part) ? '#' + String(part['suggested']) : String(part['path']));
    const naming = (part: Record<string, unknown>): { name?: ActionName } => (part['named'] === true || !byName(part) ? {} : { name: { path: String(part['path']) + '.@id', value: String(part['suggested']) } });
    // Whether the node links to a property of a part, by either name: its target as written or by the part's own name
    const linksTo = (part: Record<string, unknown>, rest: string): boolean => linked.includes(baseOf(part) + '.' + rest) || linked.includes('#' + String(part['name']) + '.' + rest);
    const RANK: Record<string, number> = { row: 0, selected: 1, dataset: 2, parts: 3 };
    const where: WhereTarget[] = [];
    const kinds: [WhereTarget['type'], string][] = [['boolean', 'boolean'], ['number', 'number'], ['text', 'string']];
    // The chooser is asked with each part marked by its place in the scope, so each target is put back on its own part
    const MARK = '\u0001';
    const marked = { ...scope, parts: everyPart.map((part, index) => ({ ...part, suggested: MARK + index, named: offered(part) ? true : part['named'] })) };
    for (const [type, takes] of kinds) {
        // Any property of a part, settings included: an event's set is how one node changes another's settings
        for (const group of linkGroups(marked, path, '', { type: takes }, true)) {
            if (group.kind === 'sync' || group.single !== undefined) continue;
            for (const target of group.targets) {
                if (target.word !== undefined || target.property === 'hidden') continue;
                const mark = new RegExp('^#' + MARK + '([0-9]+)\\.(.+)$').exec(target.path);
                const part = mark ? everyPart[Number(mark[1])] : undefined;
                if (mark && (!part || !offered(part))) continue;
                const written = part && mark ? baseOf(part) + '.' + mark[2] : target.path;
                if (linked.includes(written) || (part && mark && linksTo(part, String(mark[2])))) continue;
                const property = part && target.property !== undefined ? list(part['properties']).find((each) => each['name'] === target.property) : undefined;
                const values = property && Array.isArray(property['values']) ? (property['values'] as string[]) : undefined;
                where.push({
                    path: written,
                    type,
                    ...(values && { values }),
                    group: { kind: group.kind, ...(group.title !== undefined && { title: group.title }) },
                    target: { ...(target.field !== undefined && { field: target.field }), ...(target.part !== undefined && { part: target.part }), ...(target.property !== undefined && { property: target.property }) },
                    ...(part ? naming(part) : {})
                });
            }
        }
    }
    const ranked = where.map((each, index) => ({ each, index })).sort((a, b) => (RANK[a.each.group.kind] ?? 9) - (RANK[b.each.group.kind] ?? 9) || a.index - b.index).map((entry) => entry.each);
    const shown = parts
        .filter((part) => list(part['properties']).some((each) => each['name'] === 'hidden') && !linksTo(part, 'hidden'))
        .map((part) => ({ path: baseOf(part) + '.hidden', component: String(part['component']), label: String(part['label'] || part['name']), ...naming(part) }));
    const keysOf = (values: unknown): Record<string, readonly string[]> => Object.fromEntries(Object.entries(record(values)).filter((entry): entry is [string, string[]] => Array.isArray(entry[1])));
    // The commands a sentence can give what they need: a value command only with keys to choose from, a row command only through $row
    const told = (holder: Record<string, unknown>, kind: TellTarget['kind']): { commands: string[]; values: Record<string, readonly string[]> } => {
        const keys = keysOf(holder['commandValues']);
        const needs = record(holder['commandNeeds']);
        const fits = (command: string): boolean => (needs[command] === 'value' ? (keys[command] || []).length > 0 : needs[command] === 'row' ? kind === 'row' : needs[command] === undefined);
        const commands = Array.isArray(holder['commands']) ? holder['commands'].filter((each): each is string => typeof each === 'string' && !SYSTEM.includes(each) && fits(each)) : [];
        return { commands, values: Object.fromEntries(commands.flatMap((command) => (keys[command] ? [[command, keys[command]]] : []))) };
    };
    const tell: TellTarget[] = [];
    const add = (entry: TellTarget): void => {
        if (entry.commands.length > 0) tell.push(entry);
    };
    add({ target: null, kind: 'self', component: String(scope['component']), label: '', ...told(scope, 'self') });
    const parent = scope['parent'] !== null && typeof scope['parent'] === 'object' ? (scope['parent'] as Record<string, unknown>) : null;
    if (parent) add({ target: '$parent', kind: 'parent', component: String(parent['component']), label: '', ...told(parent, 'parent') });
    const row = scope['row'] !== null && typeof scope['row'] === 'object' ? (scope['row'] as Record<string, unknown>) : null;
    const owner = row ? everyPart.find((part) => part['path'] === row['owner']) : undefined;
    if (owner) add({ target: '$row', kind: 'row', component: String(owner['component']), label: '', ...told(owner, 'row') });
    for (const part of parts) {
        add({ target: baseOf(part), kind: 'part', component: String(part['component']), label: String(part['label'] || part['name']), ...told(part, 'part'), ...naming(part) });
    }
    const named = Object.fromEntries(parts.filter(byName).map((part) => [String(part['path']), '#' + String(part['suggested'])]));
    return { where: ranked, parts: shown, tell, named };
}

/**
 * An action with its target spelled as the sentences spell it: a part they name `#name` written by its path (as it was
 * offered before another part took a name, or written elsewhere) is named `#name`, so it reads as the same sentence.
 * Any other action is returned as it is
 */
export function spelled(action: unknown, choices: ActionChoices): unknown {
    if (action === null || typeof action !== 'object' || Array.isArray(action)) return action;
    const target = (action as Record<string, unknown>)['target'];
    if (typeof target !== 'string' || !target.startsWith('$.')) return action;
    const base = Object.keys(choices.named)
        .filter((path) => target === path || target.startsWith(path + '.'))
        .sort((a, b) => b.length - a.length)[0];
    return base === undefined ? action : { ...(action as Record<string, unknown>), target: choices.named[base] + target.slice(base.length) };
}

/**
 * A part Tell a part to… may tell, in words, from the language's texts: This part, The form around it (the component's
 * label filled in as the language places it: lower case after a word, a capital at the start, as German puts it),
 * This row, or the part by its component and label
 */
export function tellWords(entry: { readonly kind: string; readonly component: string; readonly label: string }, texts: Readonly<Record<string, string>>): string {
    if (entry.kind === 'self') return String(texts['inspect.thisPart']);
    if (entry.kind === 'row') return String(texts['inspect.fromRow']);
    if (entry.kind !== 'parent') return entry.component + ' · ' + entry.label;
    const words = entry.component.replace(/^_/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    const template = String(texts['inspect.around']);
    return template.replace('{component}', template.startsWith('{component}') ? words.charAt(0).toUpperCase() + words.slice(1) : words);
}

/** Commands in a line, each as its name and what it acts on: the Logic view's wording, and a read-only action's */
export function commandsText(commands: unknown): string {
    const shown = (value: unknown): string => (value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value));
    const list: unknown[] = Array.isArray(commands) ? commands : commands ? [commands] : [];
    return (
        list
            .map((command) => {
                if (command === null || typeof command !== 'object') return shown(command);
                const record = command as Record<string, unknown>;
                return [record['command'], record['target'] || record['path'] || record['name']].filter(Boolean).join(' ');
            })
            .join(', ') || '—'
    );
}

/** The actions of an event in order: its one command as a list of one, none when the `on` does not hold the event */
export function actionsOf(on: unknown, event: string): unknown[] {
    if (on === null || typeof on !== 'object' || Array.isArray(on) || !Object.prototype.hasOwnProperty.call(on, event)) return [];
    const entry = (on as Record<string, unknown>)[event];
    if (Array.isArray(entry)) return entry.slice();
    return entry === undefined || entry === null ? [] : [entry];
}

/**
 * The sentence an action is: `navigate` to one of the app's screens with nothing else, `undo` or `redo` alone, and,
 * given what the sentences may write (`actionChoices`), a `set` of a value of the target's kind to a place listed
 * (`set`), a `toggle` of a yes or no listed (`toggle`), a `set` to true or false or a `toggle` of a listed part's
 * `hidden` (`show`), and a command of a part listed that it has, with a value among its keys or none (`tell`). Any
 * other (a `from`, route params, a `$row` value, a screen or a target that is not listed) is `other`
 */
export function actionKind(command: unknown, screens: readonly string[], choices?: ActionChoices): ActionKind {
    if (command === null || typeof command !== 'object' || Array.isArray(command)) return 'other';
    const record = (choices ? spelled(command, choices) : command) as Record<string, unknown>;
    const keys = Object.keys(record);
    const only = (...names: string[]): boolean => keys.length === names.length && names.every((name) => keys.includes(name));
    const name = record['command'];
    const target = record['target'];
    const value = record['value'];
    if (name === 'navigate' && only('command', 'target') && typeof target === 'string' && screens.includes(target)) return 'navigate';
    if ((name === 'undo' || name === 'redo') && keys.length === 1) return name;
    if (!choices || typeof name !== 'string') return 'other';
    if (name === 'set' || name === 'toggle') {
        if (typeof target !== 'string') return 'other';
        if (choices.parts.some((part) => part.path === target)) return (name === 'set' ? only('command', 'target', 'value') && typeof value === 'boolean' : only('command', 'target')) ? 'show' : 'other';
        const place = choices.where.find((each) => each.path === target);
        if (!place) return 'other';
        if (name === 'toggle') return place.type === 'boolean' && only('command', 'target') ? 'toggle' : 'other';
        if (!only('command', 'target', 'value')) return 'other';
        if (place.values) return typeof value === 'string' && place.values.includes(value) ? 'set' : 'other';
        if (place.type === 'boolean') return typeof value === 'boolean' ? 'set' : 'other';
        if (place.type === 'number') return typeof value === 'number' ? 'set' : 'other';
        return typeof value === 'string' && value !== '$row' && !value.startsWith('$row.') ? 'set' : 'other';
    }
    if (['navigate', 'request.approve', 'request.reject', 'request.withdraw', 'undo', 'redo'].includes(name)) return 'other';
    if (!keys.every((key) => key === 'command' || key === 'target' || key === 'value')) return 'other';
    if (target !== undefined && typeof target !== 'string') return 'other';
    const told = choices.tell.find((each) => each.target === (target === undefined ? null : target));
    if (!told || !told.commands.includes(name)) return 'other';
    if (!('value' in record)) return 'tell';
    const allowed = told.values[name];
    return allowed !== undefined && typeof value === 'string' && allowed.includes(value) ? 'tell' : 'other';
}

/**
 * The node write that makes `next` the actions of an event of the node at `path`, whose `on` is `on` now, and the
 * write that takes it back. One action is written as the command itself, several as a list. A node without `on` gets
 * it by a `merge`; the last action removed takes the event away, and the `on` with it when no event is left. A
 * `remove` is sent only for a key the `on` holds, so there is nothing to write when nothing would change
 */
export function actionWrites(path: string, on: unknown, event: string, next: readonly unknown[]): { operations: ActionOperation[]; back: ActionOperation[] } {
    const held = on !== null && typeof on === 'object' && !Array.isArray(on) ? (on as Record<string, unknown>) : undefined;
    const had = held !== undefined && Object.prototype.hasOwnProperty.call(held, event);
    const at = path + '.on.' + event;
    if (next.length === 0) {
        if (held === undefined || !had) return { operations: [], back: [] };
        if (Object.keys(held).length === 1) return { operations: [{ op: 'remove', path: path + '.on' }], back: [{ op: 'merge', path, value: { on: held } }] };
        return { operations: [{ op: 'remove', path: at }], back: [{ op: 'set', path: at, value: held[event] }] };
    }
    const value = next.length === 1 ? next[0] : next.slice();
    if (held === undefined) return { operations: [{ op: 'merge', path, value: { on: { [event]: value } } }], back: [{ op: 'remove', path: path + '.on' }] };
    if (had && JSON.stringify(held[event]) === JSON.stringify(value)) return { operations: [], back: [] };
    return { operations: [{ op: 'set', path: at, value }], back: [had ? { op: 'set', path: at, value: held[event] } : { op: 'remove', path: at }] };
}

/**
 * Whether a screen of `GET /scope` can be gone to with route params of these names, as stateui-app's checkNavigate
 * holds: each param the screen needs (required, with no default) given, and each one given declared. `given` is null
 * for params known only when the command runs, which are not checked by name here. A Go to a screen gives none
 */
export function screenFits(screen: { readonly params?: readonly string[]; readonly needs?: readonly string[] }, given: readonly string[] | null): boolean {
    if (given === null) return true;
    const params = screen.params || [];
    return (screen.needs || []).every((name) => given.includes(name)) && given.every((name) => params.includes(name));
}

/**
 * The value a Set a value writes when its place is chosen, or when another place is chosen whose kind the value does
 * not fit: on for a yes or no, 0 for a number, the first closed choice, else an empty text. `held` is the value it had
 */
export function placeValue(place: WhereTarget, held?: unknown): unknown {
    if (place.values) return typeof held === 'string' && place.values.includes(held) ? held : place.values[0];
    if (place.type === 'boolean') return typeof held === 'boolean' ? held : true;
    if (place.type === 'number') return typeof held === 'number' ? held : 0;
    return typeof held === 'string' && held !== '$row' && !held.startsWith('$row.') ? held : '';
}

/** An action's write with the name of a part it names that has none yet: the name written first, and taken away last */
export function withName(writes: { operations: ActionOperation[]; back: ActionOperation[] }, name?: ActionName): { operations: ActionOperation[]; back: ActionOperation[] } {
    if (!name || writes.operations.length === 0) return writes;
    return { operations: [{ op: 'set', path: name.path, value: name.value }, ...writes.operations], back: [...writes.back, { op: 'remove', path: name.path }] };
}


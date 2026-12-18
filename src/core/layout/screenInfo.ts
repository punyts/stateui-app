import { logicRunOrder } from '../logic/engine.js';
import type { LogicDocument } from '../logic/types.js';
import { linkWrites, recordsProperty, screenLayout } from './screenLayout.js';
import type { ComponentShapes, LayoutBox } from './screenLayout.js';

/**
 * What a screen of an assembled app document uses and does, read from the document alone: its layout tree, the state
 * and outside data its nodes use, its handlers, the screens it leads to, the units of the app's logic that touch it,
 * and the nodes that show records. Any tool runs it: an editor's page, the server, the MCP.
 */

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The keys of a node that hold nodes of its own besides `children`: its slots */
function slotsOf(node: JsonRecord): [string, JsonRecord][] {
    return Object.entries(node).filter((entry): entry is [string, JsonRecord] => entry[0] !== 'children' && isRecord(entry[1]) && typeof entry[1]['component'] === 'string');
}

function childrenOf(node: JsonRecord): [string, JsonRecord][] {
    const children = isRecord(node['children']) ? node['children'] : {};
    return Object.entries(children).filter((entry): entry is [string, JsonRecord] => isRecord(entry[1]) && typeof entry[1]['component'] === 'string');
}

/** The property that names the fields a records component shows, by component: a table's columns, a chart's series */
export const FIELDS_PROPERTY: Readonly<Record<string, string>> = { table: 'columns', chart: 'series' };

/** Whether a node that shows records names no fields to show: a table without columns, a chart without series */
export function namesNoFields(node: Record<string, unknown>): boolean {
    const property = FIELDS_PROPERTY[String(node['component'])];
    if (property === undefined || `<-${property}` in node) return false;
    const value = node[property];
    return value === undefined || value === null || (typeof value === 'object' && Object.keys(value).length === 0);
}

function screenRoot(document: JsonRecord, screen: string): JsonRecord | undefined {
    const screens = isRecord(document['screens']) ? document['screens'] : {};
    const entry = screens[screen];
    return isRecord(entry) && isRecord(entry['root']) ? entry['root'] : undefined;
}

/** Each node of a tree with its runtime path, the root first */
function walkNodes(root: JsonRecord, path: string, visit: (node: JsonRecord, path: string) => void): void {
    visit(root, path);
    for (const [key, child] of childrenOf(root)) walkNodes(child, `${path}.children.${key}`, visit);
    for (const [key, slot] of slotsOf(root)) walkNodes(slot, `${path}.${key}`, visit);
}

// ---- A screen's data and logic -------------------------------------------------------------------------------------

/** A state path a screen uses: read by a link, written by a handler or by a link whose component writes the property; outside when it is `$.external` */
export interface ScreenPath {
    readonly path: string;
    reads: boolean;
    writes: boolean;
    readonly outside: boolean;
    /** The nodes that use it, by path */
    readonly nodes: string[];
}

/** A node's handler of one event: the commands it runs, in the browser */
export interface Handler {
    readonly node: string;
    readonly event: string;
    readonly commands: readonly JsonRecord[];
}

/** A move from a node's handler or a logic unit to another screen */
export interface Navigate {
    /** A node path, or `logic:<group>.<name>` */
    readonly from: string;
    readonly to: string;
}

/** Where a unit of the app's logic runs: on the app's server (its authority), or in the browser of each person */
export type Runs = 'server' | 'browser';

/** One unit of the app's logic: its kind, group, name, place in the run order, the paths it reads and writes, and where it runs */
export interface UnitInfo {
    readonly kind: string;
    readonly group: string;
    readonly name: string;
    readonly position?: number;
    readonly reads: readonly string[];
    readonly writes: readonly string[];
    readonly runs: Runs;
    /** The module it comes from (`module:unit` names), when it is not the app's own */
    readonly module?: string;
}

export interface ScreenInfo {
    readonly screen: string;
    readonly layout: LayoutBox;
    readonly paths: readonly ScreenPath[];
    readonly handlers: readonly Handler[];
    readonly navigates: readonly Navigate[];
    /** The app's units that read or write a path the screen uses */
    readonly units: readonly UnitInfo[];
    /** The nodes of the screen a rule of the app runs on a press of (its trigger is `#<name>.pressed`), with the rule */
    readonly pressed: readonly Pressed[];
    /** The nodes of the screen whose component shows records (a table, list, chart...): where a dataset can be dropped */
    readonly records: readonly RecordsPart[];
}

/** A node that shows records: its path, key and component, the property its records go in, and what that holds now */
export interface RecordsPart {
    readonly node: string;
    readonly key: string;
    readonly component: string;
    readonly property: string;
    /** The state path the property links to, or null; `literal` when it holds records of its own */
    readonly linked: string | null;
    readonly literal: boolean;
    /** It names no fields to show (a table without columns, a chart without series): a dataset dropped on it fills them */
    readonly bare: boolean;
}

/** A node a rule runs on a press of, and the rule as `rules.<name>` */
export interface Pressed {
    readonly node: string;
    /** The name the rule's trigger finds the node by */
    readonly part: string;
    readonly unit: string;
}

/** A rule's trigger that is only a node's press: `#addBook.pressed` names `addBook` */
const PRESS_TRIGGER = /^#([A-Za-z_][\w-]*)\.pressed$/;

/** The rules of the app's own logic that run on a press of a node, by the node's name */
function pressRules(document: JsonRecord): Map<string, string[]> {
    const rules = isRecord(document['logic']) && isRecord(document['logic']['rules']) ? document['logic']['rules'] : {};
    const found = new Map<string, string[]>();
    for (const [name, rule] of Object.entries(rules)) {
        const when = isRecord(rule) ? rule['when'] : undefined;
        const path = isRecord(when) && Object.keys(when).length === 1 && typeof when['path'] === 'string' ? when['path'] : '';
        const node = PRESS_TRIGGER.exec(path)?.[1];
        if (node !== undefined) found.set(node, [...(found.get(node) ?? []), `rules.${name}`]);
    }
    return found;
}

const GROUP_OF: Record<string, string> = { machine: 'machines', rule: 'rules', guard: 'rules', table: 'tables', compute: 'computes', effect: 'effects' };

/** The commands of a handler entry: one command or a list */
function commandsOf(entry: unknown): JsonRecord[] {
    return (Array.isArray(entry) ? entry : [entry]).filter(isRecord);
}

/** Every command in a value, however deep (a machine's transitions, a rule's `do`, a handler) */
function commandsIn(value: unknown, found: JsonRecord[] = []): JsonRecord[] {
    if (Array.isArray(value)) for (const item of value) commandsIn(item, found);
    else if (isRecord(value)) {
        if (typeof value['command'] === 'string') found.push(value);
        for (const inner of Object.values(value)) if (typeof inner === 'object') commandsIn(inner, found);
    }
    return found;
}

/** A path as far as a dataset or a value of `$.data`, `$.external` or `$.app`: `$.data.tasks.r1.done` is `$.data.tasks` */
export function rootOf(path: string): string {
    return path.split('.').slice(0, 3).join('.');
}

/** Whether two paths, which may hold `*` and `{name}` segments, meet: one is the other or lies under it */
function meets(a: string, b: string): boolean {
    const left = a.split('.');
    const right = b.split('.');
    for (let index = 0; index < Math.min(left.length, right.length); index++) {
        const x = left[index] as string;
        const y = right[index] as string;
        if (x === y || x === '*' || y === '*' || /^\{.*\}$/.test(x) || /^\{.*\}$/.test(y)) continue;
        return false;
    }
    return true;
}

/** The app's logic units in run order, with where each runs and the module it comes from */
export function unitsOf(document: JsonRecord): UnitInfo[] {
    const logic = document['logic'];
    if (!isRecord(logic)) return [];
    let places: ReturnType<typeof logicRunOrder>;
    try {
        places = logicRunOrder(logic as unknown as LogicDocument);
    } catch {
        return [];
    }
    return places.map((place) => {
        const group = GROUP_OF[place.kind] ?? `${place.kind}s`;
        const records = logic[group];
        const unit = isRecord(records) ? records[place.name] : undefined;
        const colon = place.name.indexOf(':');
        return {
            kind: place.kind,
            group,
            name: place.name,
            ...(place.position !== undefined && { position: place.position }),
            reads: place.reads,
            writes: place.writes,
            runs: isRecord(unit) && unit['runs'] === 'browser' ? 'browser' : 'server',
            ...(colon > 0 && { module: place.name.slice(0, colon) })
        };
    });
}

/**
 * The units whose last run failed, by `<kind>:<name>`, with the engine's reason, from the runs of the logic trace
 * (`ui_logic_trace`, oldest first). A unit that fired or was refused by a guard after it failed is no longer failing;
 * one whose trigger matched without running (a false condition, another state) keeps its last failure
 */
export function unitFailures(runs: unknown): Record<string, string> {
    const failures: Record<string, string> = {};
    for (const run of Array.isArray(runs) ? runs : []) {
        const events = isRecord(run) && Array.isArray(run['events']) ? run['events'] : [];
        for (const event of events) {
            if (!isRecord(event) || typeof event['kind'] !== 'string' || typeof event['name'] !== 'string') continue;
            const key = `${event['kind']}:${event['name']}`;
            if (event['outcome'] === 'failed') failures[key] = typeof event['reason'] === 'string' ? event['reason'] : '';
            else if (event['outcome'] === 'fired' || event['outcome'] === 'refused') delete failures[key];
        }
    }
    return failures;
}

/** The screens each `navigate` of the app's logic leads to, by unit */
function logicNavigates(document: JsonRecord): Navigate[] {
    const logic = document['logic'];
    if (!isRecord(logic)) return [];
    const found: Navigate[] = [];
    for (const [group, records] of Object.entries(logic)) {
        if (!isRecord(records)) continue;
        for (const [name, unit] of Object.entries(records)) {
            for (const command of commandsIn(unit)) {
                if (command['command'] === 'navigate' && typeof command['target'] === 'string') found.push({ from: `logic:${group}.${name}`, to: command['target'] });
            }
        }
    }
    return found;
}

/**
 * What a screen uses and does: its layout, the state paths its nodes link to and its handlers write (each with the
 * nodes that use it), its handlers, the screens it leads to (from its handlers, and from the app's units that read or
 * write its paths), and those units. A link is a store alias: it reads its target, and writes it too when the
 * component writes the linked property (a field's `value`; never content or a runtime property), which the library's
 * `shapes` say. Undefined when there is no such screen
 */
export function screenInfoOf(document: JsonRecord, screen: string, shapes: ComponentShapes): ScreenInfo | undefined {
    const root = screenRoot(document, screen);
    if (root === undefined) return undefined;
    const paths = new Map<string, ScreenPath>();
    const use = (path: string, node: string, how: 'reads' | 'writes'): void => {
        if (!/^\$\.(data|external|app)\./.test(path)) return;
        const key = rootOf(path);
        const entry = paths.get(key) ?? { path: key, reads: false, writes: false, outside: key.startsWith('$.external.'), nodes: [] };
        entry[how] = true;
        if (!entry.nodes.includes(node)) entry.nodes.push(node);
        paths.set(key, entry);
    };
    const handlers: Handler[] = [];
    const navigates: Navigate[] = [];
    const presses = pressRules(document);
    const pressed: Pressed[] = [];
    const records: RecordsPart[] = [];
    walkNodes(root, `$.screens.${screen}`, (node, path) => {
        const name = typeof node['@id'] === 'string' ? node['@id'] : path.slice(path.lastIndexOf('.') + 1);
        const property = recordsProperty(shapes, node['component']);
        if (property !== null) {
            const linked = node[`<-${property}`];
            records.push({ node: path, key: path.slice(path.lastIndexOf('.') + 1), component: String(node['component']), property, linked: typeof linked === 'string' ? linked : null, literal: property in node, bare: namesNoFields(node) });
        }
        for (const unit of presses.get(name) ?? []) pressed.push({ node: path, part: name, unit });
        for (const [key, value] of Object.entries(node)) {
            if (typeof value !== 'string' || !key.startsWith('<-')) continue;
            use(value, path, 'reads');
            if (linkWrites(shapes, node['component'], key.slice(2))) use(value, path, 'writes');
        }
        const on = node['on'];
        if (!isRecord(on)) return;
        for (const [event, entry] of Object.entries(on)) {
            const commands = commandsOf(entry);
            handlers.push({ node: path, event, commands });
            for (const command of commands) {
                if (command['command'] === 'navigate' && typeof command['target'] === 'string') navigates.push({ from: path, to: command['target'] });
                else if (typeof command['target'] === 'string') use(command['target'], path, 'writes');
                if (typeof command['from'] === 'string') use(command['from'], path, 'reads');
            }
        }
    });
    const used = [...paths.keys()];
    const units = unitsOf(document).filter((unit) => [...unit.reads, ...unit.writes].some((path) => used.some((mine) => meets(path, mine))));
    const touching = new Set(units.map((unit) => `logic:${unit.group}.${unit.name}`));
    navigates.push(...logicNavigates(document).filter((navigate) => touching.has(navigate.from)));
    return { screen, layout: screenLayout(document, screen, shapes) as LayoutBox, paths: [...paths.values()], handlers, navigates, units, pressed, records };
}

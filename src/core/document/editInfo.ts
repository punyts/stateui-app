import { ownState } from '../index.js';
import { linkWrites } from '../layout/screenLayout.js';
import { logicRunOrder } from '../index.js';
import type { LogicDocument } from '../index.js';
import { computedOf, expressionFieldMiss, expressionPaths } from './computedValue.js';
import type { ComputedChoice } from './computedValue.js';
import { guardParts, requiredMarks } from './saveRecord.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A path of a node as the runtime names it: `$.app…` or `$.screens.<screen>…`, keys of letters, digits, `_` and `-` */
const NODE_PATH = /^\$\.(app|screens\.[A-Za-z_][\w-]*)(\.[A-Za-z_][\w-]*)*$/;

/**
 * A path a node write may name: a node path, which may end in one link key (`<-value`) or in `@id`. Either in the
 * middle of a path is refused
 */
const WRITE_PATH = /^\$\.(app|screens\.[A-Za-z_][\w-]*)(\.[A-Za-z_][\w-]*)*(\.(<-[A-Za-z_][\w-]*|@id))?$/;

/**
 * The key no path, node or name may be: assigning it to an object sets the object's prototype instead of a key, so a
 * write of it would be reported as made, and move the revision on, with nothing stored
 */
const UNSAFE_KEY = '__proto__';

function isSafePath(path: string): boolean {
    return !path.split('.').includes(UNSAFE_KEY);
}

/** Whether a value holds the key no node may have (`__proto__`), at any depth, or names a node so (`@id`) */
function holdsUnsafeKey(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(holdsUnsafeKey);
    if (!isRecord(value)) return false;
    return Object.entries(value).some(([key, inner]) => key === UNSAFE_KEY || (key === '@id' && inner === UNSAFE_KEY) || holdsUnsafeKey(inner));
}

/**
 * Whether an operation of a node write would write `__proto__`: as the key of a node it adds, as the name it sets
 * (`….@id`), or as a key or a name inside its value. A path with such a step has no tree (`treeOf`)
 */
export function isUnsafeOperation(operation: unknown): boolean {
    if (!isRecord(operation)) return false;
    const path = operation['path'];
    const names = typeof path === 'string' && path.endsWith('.@id') && operation['value'] === UNSAFE_KEY;
    return operation['key'] === UNSAFE_KEY || names || holdsUnsafeKey(operation['value']);
}

/** The tree `ui_nodes_write` writes for a path of a node write: `app`, or the screen's name; undefined for any other path */
export function treeOf(path: string): string | undefined {
    if (!WRITE_PATH.test(path) || !isSafePath(path)) return undefined;
    if (path === '$.app' || path.startsWith('$.app.')) return 'app';
    return path.split('.')[2];
}

/** The value at a node path of the assembled document, or undefined */
export function nodeAt(document: JsonRecord, path: string): JsonRecord | undefined {
    if (!NODE_PATH.test(path) || !isSafePath(path)) return undefined;
    const [top, screen, ...rest] = path.slice(2).split('.');
    // The runtime path of a screen's root node is `$.screens.<name>`; the document keeps it as `screens.<name>.root`
    let current: unknown = top === 'app' ? document['app'] : screenRoot(document, screen as string);
    for (const key of top === 'app' ? [screen, ...rest].filter((step): step is string => step !== undefined) : rest) {
        if (!isRecord(current)) return undefined;
        current = current[key];
    }
    return isRecord(current) && typeof current['component'] === 'string' ? current : undefined;
}

/** The path of a node's parent: the node whose `children` hold it; undefined for a screen's root or the app node */
export function parentPath(path: string): string | undefined {
    const match = /^(.*)\.children\.[A-Za-z_][\w-]*$/.exec(path);
    return match === null ? undefined : match[1];
}

/** The layout a node lays its children out with: its `layout.type`, or `column` when it has children and no layout */
export function layoutTypeOf(node: JsonRecord | undefined): string | undefined {
    if (node === undefined) return undefined;
    const layout = node['layout'];
    if (isRecord(layout) && typeof layout['type'] === 'string') return layout['type'];
    return isRecord(node['children']) ? 'column' : undefined;
}

/** Each child's own placement in its parent, by the child's key */
export function childPlacements(node: JsonRecord): Record<string, JsonRecord> {
    const children = isRecord(node['children']) ? node['children'] : {};
    return Object.fromEntries(Object.entries(children).map(([key, child]) => [key, isRecord(child) && isRecord(child['placement']) ? child['placement'] : {}]));
}

/** A screen's title from its name: `order-details` is "Order details" */
export function titleOf(name: string): string {
    const words = name.replace(/-/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The screens of an assembled document in order, with their titles, and the one the app opens on */
export function screensOf(document: JsonRecord): { start: string | null; screens: { name: string; title: string }[] } {
    const screens = isRecord(document['screens']) ? document['screens'] : {};
    return {
        start: typeof document['start'] === 'string' ? document['start'] : null,
        screens: Object.entries(screens).map(([name, screen]) => ({ name, title: isRecord(screen) && typeof screen['title'] === 'string' ? screen['title'] : titleOf(name) }))
    };
}

/** The root node of a screen of the assembled document */
function screenRoot(document: JsonRecord, screen: string): unknown {
    const screens = document['screens'];
    const entry = isRecord(screens) ? screens[screen] : undefined;
    return isRecord(entry) ? entry['root'] : undefined;
}

/** A node's own settings: its properties, links and events, without its children and the nodes of its slots */
export function ownSettings(node: JsonRecord): JsonRecord {
    return Object.fromEntries(Object.entries(node).filter(([key, value]) => key !== 'children' && !(isRecord(value) && typeof value['component'] === 'string')));
}

/** The shapes of the library's components by name, as the catalog holds them (`loadCatalogFile().components[].shape`) */
export type Shapes = Readonly<Record<string, unknown>>;

/** The properties of a component's shape; none when the library has no such component */
function shapeProperties(shapes: Shapes, component: unknown): JsonRecord {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    return isRecord(shape) && isRecord(shape['properties']) ? shape['properties'] : {};
}




/** A link of a node to a state path: the node, the property, the path it reads, and whether the component may write it */
export interface StateBinding {
    readonly path: string;
    readonly node: string;
    readonly property: string;
    readonly writes: boolean;
}

/** The links of the app's nodes to `$.data`, found by walking the assembled document */
export function bindingsOf(document: JsonRecord, shapes: Shapes, limit = 500): StateBinding[] {
    const found: StateBinding[] = [];
    const visit = (value: unknown, path: string): void => {
        if (!isRecord(value) || found.length >= limit) return;
        const isNode = typeof value['component'] === 'string';
        for (const [key, inner] of Object.entries(value)) {
            if (isNode && typeof inner === 'string' && inner.startsWith('$.data') && key.startsWith('<-')) {
                const property = key.slice(2);
                found.push({ path: inner, node: path, property, writes: linkWrites(shapes, value['component'], property) });
            } else if (isRecord(inner)) {
                visit(inner, `${path}.${key}`);
            }
        }
    };
    visit(document['app'], '$.app');
    if (isRecord(document['screens'])) for (const name of Object.keys(document['screens'])) visit(screenRoot(document, name), `$.screens.${name}`);
    return found;
}

// ---- What a node may name ------------------------------------------------------------------------------------------

/** A node of the app with where it is: its path, its key, its tree and the nodes above it, the nearest last */
interface Placed {
    readonly node: JsonRecord;
    readonly path: string;
    readonly key: string;
    readonly tree: string;
    readonly above: readonly Placed[];
}

/** The keys of a node that hold settings, never nodes */
const SETTING_KEYS = new Set(['on', 'layout', 'placement', 'theme']);

/** Every node of a tree, the root first: its children, its slots and the nodes its maps hold (a column's cell) */
function nodesOf(root: unknown, path: string, key: string, tree: string): Placed[] {
    const found: Placed[] = [];
    const visit = (value: unknown, at: string, name: string, above: readonly Placed[]): void => {
        if (!isRecord(value)) return;
        let under = above;
        if (typeof value['component'] === 'string') {
            const placed = { node: value, path: at, key: name, tree, above };
            found.push(placed);
            under = [...above, placed];
        }
        for (const [inner, child] of Object.entries(value)) if (!SETTING_KEYS.has(inner) && isRecord(child)) visit(child, `${at}.${inner}`, inner, under);
    };
    visit(root, path, key, []);
    return found;
}

/** Every node of the app: the app node's tree, then each screen's */
function appNodes(document: JsonRecord): Placed[] {
    const screens = isRecord(document['screens']) ? Object.keys(document['screens']) : [];
    return [...nodesOf(document['app'], '$.app', 'app', 'app'), ...screens.flatMap((name) => nodesOf(screenRoot(document, name), `$.screens.${name}`, name, name))];
}

/** The name logic, links and `on` targets find a node by: its `@id`, otherwise its key */
function nameOf(placed: Placed): string {
    const id = placed.node['@id'];
    return typeof id === 'string' ? id : placed.key;
}

/** The name a reference starts with: `entry` for `#entry.hidden`; undefined for a text that is no reference */
function leadingName(text: unknown): string | undefined {
    return typeof text === 'string' ? /^#([A-Za-z_][\w-]*)(?![\w-])/.exec(text)?.[1] : undefined;
}

/** Where an `on` holds a reference: the event, the place in its list of commands (null for one command) and the key */
export type OnPlace = readonly [event: string, index: number | null, key: 'target' | 'from'];

/** The keys of an `on` command that hold a target (`#name.path`); its `value` is a literal and names nothing */
const ON_REFERENCE_KEYS = ['target', 'from'] as const;

/**
 * The references of a node's `on`, where the runtime resolves them: the `target` and the `from` of each command. A
 * text a command writes (`value: 'Issue #entry closed'`) is no reference
 */
function onReferences(on: unknown): { place: OnPlace; name: string }[] {
    const found: { place: OnPlace; name: string }[] = [];
    if (!isRecord(on)) return found;
    for (const [event, entry] of Object.entries(on)) {
        const commands: [number | null, unknown][] = Array.isArray(entry) ? entry.map((command, index) => [index, command]) : [[null, entry]];
        for (const [index, command] of commands) {
            if (!isRecord(command)) continue;
            for (const key of ON_REFERENCE_KEYS) {
                const name = leadingName(command[key]);
                if (name !== undefined) found.push({ place: [event, index, key], name });
            }
        }
    }
    return found;
}

/** A hex colour, which a logic value keeps as a literal (stateui-app's `HEX_COLOR`) */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/** The keys of a logic unit whose text is a path, where `#fff` would be a node too */
const LOGIC_PATH_KEYS = new Set(['path', 'target', 'from', 'into', 'form', 'record']);
const NAME_IN_EXPRESSION = /#([A-Za-z_][\w-]*)/g;

/**
 * The names a logic unit refers to, where the engine resolves them: a text that is a reference as a whole (a trigger
 * path, a command's target, a value such as `#title.value`; a hex colour in a value is a literal), every `#name` of a
 * `{{ }}` template and of an `if` expression. A text that only holds `#name` among other words names nothing
 */
function logicNames(value: unknown, key = '', found = new Set<string>()): Set<string> {
    if (typeof value === 'string') {
        if (key === 'if') for (const match of value.matchAll(NAME_IN_EXPRESSION)) found.add(match[1] as string);
        else if (value.includes('{{')) {
            for (const template of value.matchAll(/\{\{([\s\S]*?)\}\}/g)) for (const match of (template[1] as string).matchAll(NAME_IN_EXPRESSION)) found.add(match[1] as string);
        } else {
            const name = leadingName(value);
            if (name !== undefined && (LOGIC_PATH_KEYS.has(key) || !HEX_COLOR.test(value))) found.add(name);
        }
    } else if (Array.isArray(value)) for (const inner of value) logicNames(inner, key, found);
    else if (isRecord(value)) for (const [inner, child] of Object.entries(value)) logicNames(child, inner, found);
    return found;
}

/**
 * Something that names a node as `#name`: a link or the `on` of a node of the same tree (links and `on` targets find a
 * name in their own tree), or a unit of the app's logic. `value` is what holds the name: the link's target, or the
 * node's whole `on`, in which `at` lists the places a rename rewrites
 */
export interface NamedBy {
    readonly kind: 'link' | 'on' | 'logic';
    /** The path a rename writes: the link key of the node, or its `on` */
    readonly path?: string;
    /** The node that holds the link or the `on` */
    readonly node?: string;
    /** The logic unit, as `<group>.<name>` */
    readonly unit?: string;
    readonly tree?: string;
    readonly value?: unknown;
    /** For an `on`: where it names this node. A rename rewrites these texts and nothing else of the `on` */
    readonly at?: readonly OnPlace[];
}

/** A reference with the names it holds, and for an `on` where it holds each */
interface Reference {
    readonly entry: NamedBy;
    readonly names: ReadonlySet<string>;
    readonly places?: readonly { readonly place: OnPlace; readonly name: string }[];
}

/** Every `#name` reference of the app: the links and `on` entries of its nodes, and its logic units */
function referencesOf(document: JsonRecord, nodes: readonly Placed[]): Reference[] {
    const found: Reference[] = [];
    for (const placed of nodes) {
        for (const [key, value] of Object.entries(placed.node)) {
            if (!key.startsWith('<-') || typeof value !== 'string') continue;
            const name = leadingName(value);
            if (name !== undefined) found.push({ entry: { kind: 'link', path: `${placed.path}.${key}`, node: placed.path, tree: placed.tree, value }, names: new Set([name]) });
        }
        const places = onReferences(placed.node['on']);
        if (places.length > 0) {
            found.push({ entry: { kind: 'on', path: `${placed.path}.on`, node: placed.path, tree: placed.tree, value: placed.node['on'] }, names: new Set(places.map((each) => each.name)), places });
        }
    }
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    for (const [group, records] of Object.entries(logic)) {
        if (!isRecord(records)) continue;
        for (const [name, unit] of Object.entries(records)) {
            const names = logicNames(unit);
            if (names.size > 0) found.push({ entry: { kind: 'logic', unit: `${group}.${name}` }, names });
        }
    }
    return found;
}

/** What names a node: the links and `on` entries of its own tree and the logic units that hold `#<its name>` */
function namedByOf(placed: Placed, references: readonly Reference[]): NamedBy[] {
    const name = nameOf(placed);
    return references
        .filter((reference) => reference.names.has(name) && (reference.entry.kind === 'logic' || reference.entry.tree === placed.tree))
        .map((reference) => (reference.places === undefined ? reference.entry : { ...reference.entry, at: reference.places.filter((each) => each.name === name).map((each) => each.place) }));
}

/** A name a node write gives a node while another node of the app has it */
export interface NameClash {
    readonly name: string;
    /** The path of the operation that writes the name */
    readonly path: string;
    /** The node that has the name already */
    readonly other: string;
}

/** The `@id`s a value of a node write holds, at any depth */
function idsIn(value: unknown, found: string[] = []): string[] {
    if (Array.isArray(value)) for (const inner of value) idsIn(inner, found);
    else if (isRecord(value)) {
        if (typeof value['@id'] === 'string') found.push(value['@id']);
        for (const [key, inner] of Object.entries(value)) if (!SETTING_KEYS.has(key)) idsIn(inner, found);
    }
    return found;
}

/**
 * The names the operations of a node write give (a `set` of a node's `@id`, or the `@id` of a node a value holds) that
 * another node of the app has already, as its `@id` or else its key. The validator looks for an id twice in one tree
 * only, while logic finds a name on any screen, so a name is one node's in the whole app. A node an operation writes
 * over is not another node: a `set` or a `merge` leaves out the node at its path and those below it
 */
export function nameClashes(document: JsonRecord, operations: readonly unknown[]): NameClash[] {
    const nodes = appNodes(document);
    const clashes: NameClash[] = [];
    for (const operation of operations) {
        if (!isRecord(operation) || typeof operation['path'] !== 'string') continue;
        const path = operation['path'];
        const named = /^(.*)\.@id$/.exec(path);
        let names: string[];
        let own: (other: string) => boolean;
        if (named !== null) {
            names = operation['op'] === 'set' && typeof operation['value'] === 'string' ? [operation['value']] : [];
            own = (other) => other === named[1];
        } else {
            names = idsIn(operation['value']);
            own = operation['op'] === 'add' ? () => false : (other) => other === path || other.startsWith(`${path}.`);
        }
        for (const name of names) {
            const other = nodes.find((placed) => nameOf(placed) === name && !own(placed.path));
            if (other !== undefined) clashes.push({ name, path, other: other.path });
        }
    }
    return clashes;
}

/**
 * A screen's tree to place as a copy: each `@id` in it becomes a free name by the rule a name the editor writes follows
 * (the name without its number, then a number after it while another node of the app or of the copy has it), and the
 * links and `on` targets of the copy that name a renamed node follow it. Logic keeps naming the original's nodes
 */
export function copiedTree(document: JsonRecord, root: unknown): unknown {
    const taken = new Set<string>();
    for (const placed of appNodes(document)) for (const name of [placed.key, nameOf(placed)]) taken.add(name);
    const renamed = new Map<string, string>();
    for (const id of idsIn(root)) {
        if (renamed.has(id)) continue;
        const stem = id.replace(/[0-9]+$/, '') || id;
        let name = stem;
        for (let index = 2; taken.has(name); index += 1) name = `${stem}${index}`;
        taken.add(name);
        renamed.set(id, name);
    }
    const follow = (text: unknown): unknown => {
        const name = leadingName(text);
        const to = name === undefined ? undefined : renamed.get(name);
        return to === undefined ? text : `#${to}${(text as string).slice(name!.length + 1)}`;
    };
    const copy = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(copy);
        if (!isRecord(value)) return value;
        const isNode = typeof value['component'] === 'string';
        const out: JsonRecord = {};
        for (const [key, inner] of Object.entries(value)) {
            if (isNode && key === '@id' && typeof inner === 'string') out[key] = renamed.get(inner) ?? inner;
            else if (isNode && key.startsWith('<-')) out[key] = follow(inner);
            else if (isNode && key === 'on') out[key] = copyOn(inner, follow);
            else if (isNode && SETTING_KEYS.has(key)) out[key] = structuredClone(inner);
            else out[key] = copy(inner);
        }
        return out;
    };
    return copy(root);
}

/** A node's `on` with the target and the from of each command passed through `follow` */
function copyOn(on: unknown, follow: (text: unknown) => unknown): unknown {
    if (!isRecord(on)) return structuredClone(on);
    const command = (each: unknown): unknown => {
        if (!isRecord(each)) return structuredClone(each);
        const out: JsonRecord = structuredClone(each);
        for (const key of ON_REFERENCE_KEYS) if (key in out) out[key] = follow(out[key]);
        return out;
    };
    return Object.fromEntries(Object.entries(on).map(([event, entry]) => [event, Array.isArray(entry) ? entry.map(command) : command(entry)]));
}

/** What a person sees of a part: its label, its title or its text */
function labelOf(node: JsonRecord): string {
    for (const key of ['_label', '_title', '_text']) {
        const value = node[key];
        if (typeof value === 'string' && value !== '') return value;
    }
    return '';
}

/** The longest name the editor makes from a label */
const MAX_NAME_LENGTH = 24;

/**
 * A label in camel case, of letters and digits, starting with a letter: "Add book" is `addBook`, and a word in capitals
 * is one word ("SKU" is `sku`, "Order ID" `orderId`); empty when it has no letter
 */
export function nameFrom(label: string): string {
    const words = label.split(/[^A-Za-z0-9]+/).filter((word) => word !== '').map((word) => (word.length > 1 && word === word.toUpperCase() ? word.toLowerCase() : word));
    const joined = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('').replace(/^[0-9]+/, '');
    return (joined.charAt(0).toLowerCase() + joined.slice(1)).slice(0, MAX_NAME_LENGTH);
}

/** A part the selected node may name: a node of its tree or of the app node's */
export interface ScopePart {
    /** Its `@id`, otherwise its key */
    readonly name: string;
    /** Whether it has an `@id` */
    readonly named: boolean;
    /** The name the editor would write for it: its own once it has one, its key when something names it by its key, else one made from its label */
    readonly suggested: string;
    /**
     * Whether `#suggested` reaches it alone from the selected node, as stateui-app resolves a `#name` target: it is of
     * the node's tree, and no other node of that tree goes by that name (its `@id`, otherwise its key), so neither an
     * ancestor of the node nor a second match takes the name. False for a part of the app node seen from a screen,
     * which only its path reaches
     */
    readonly unique: boolean;
    readonly path: string;
    readonly component: string;
    readonly label: string;
    /** Whether its component is a field (its name ends in `Field`, the library's own rule) */
    readonly field: boolean;
    /** The properties a `#name` link may name: stored ones, and runtime ones the shape exposes; never content. `values` are a text's closed choices */
    readonly properties: readonly { readonly name: string; readonly type: unknown; readonly values?: readonly string[]; readonly written?: true }[];
    /** Its exposed runtime records (a list's `current`), each with the binding of `$.data` its `items` link to; null when they link to none */
    readonly records: readonly { readonly name: string; readonly binding: string | null }[];
    /** The list's or table's `selectable`: its own value, else the shape's default; absent when its shape has none */
    readonly selectable?: string;
    /** Whether it lies in a row template: a `#name` link from outside the template does not reach it */
    readonly inRow: boolean;
    readonly commands: readonly string[];
    /** The keys a command's value may be, for each command whose shape names a map property for it (`commandValues`) */
    readonly commandValues: Readonly<Record<string, readonly string[]>>;
    /** What a command needs to act, for each command its shape marks (`commandNeeds`): a `value`, the `row` of a row template, or a value or else the event's payload of a kind (`box`, `place`) */
    readonly commandNeeds: Readonly<Record<string, string>>;
    /** Its own links, by property: what each `<-x` reads (`{ value: '#title.value' }`), so a link to it that would loop is not offered */
    readonly links: Readonly<Record<string, string>>;
}

/** A field of a model, as a link target offers it */
export interface ScopeField {
    readonly name: string;
    readonly type: string;
    readonly required: boolean;
}

/** One binding of the app's `uses.data`: a dataset (records) or a model (one record) */
export interface ScopeDataset {
    readonly binding: string;
    /** The dataset's or model's part name */
    readonly name: string;
    readonly path: string;
    readonly kind: 'dataset' | 'model';
    /** Whether the part is the person's own, read from their workspace; a binding to a part they do not hold has no fields */
    readonly owned: boolean;
    /** The model's fields; for a binding to a model only those the assembled document holds (the ones with a default) */
    readonly fields: readonly ScopeField[];
}

/** The parts of the person's workspace a scope reads, which the assembled document does not hold */
export interface ScopeParts {
    /** The app part's `uses.data`: each binding's `{ dataset }` or `{ model }` */
    readonly uses: Readonly<Record<string, unknown>>;
    /** The bodies of the datasets the bindings name, by name: those the person holds */
    readonly datasets: Readonly<Record<string, unknown>>;
    /** The bodies of the models the bindings and those datasets name, by name: those the person holds */
    readonly models: Readonly<Record<string, unknown>>;
}

/**
 * A screen a node may go to: its title, the route params it declares, and those a navigate to it must give (required,
 * with no default), which the inspector cannot give yet
 */
export interface ScopeScreen {
    readonly name: string;
    readonly title: string;
    readonly params: readonly string[];
    readonly needs: readonly string[];
}

/** What the selected node may name (`GET /edit/<id>/scope`) */
export interface Scope {
    readonly screens: readonly ScopeScreen[];
    readonly datasets: readonly ScopeDataset[];
    readonly parts: readonly ScopePart[];
    /** The row template the node lies in: the list or table that owns it and the binding its `items` link to; null outside one */
    readonly row: { readonly owner: string; readonly binding: string | null } | null;
    /** The node's properties `SUI-LINK-OWN` watches: `hidden`, `open` and the shared looks its shape has */
    readonly own: readonly string[];
    /** The node's own links, by property: what each `<-x` reads */
    readonly links: Readonly<Record<string, string>>;
    /** The name a `#name` reference reaches the node by: its `@id`, otherwise its key */
    readonly name: string;
    /** The name the editor would write for the node, as a part's `suggested` is made */
    readonly suggested: string;
    /** The nearest node above it whose component has commands (`$parent`), with its field children's keys; null when none has */
    readonly parent: {
        readonly path: string;
        readonly component: string;
        readonly commands: readonly string[];
        readonly commandValues: Readonly<Record<string, readonly string[]>>;
        readonly commandNeeds: Readonly<Record<string, string>>;
        readonly fields: readonly string[];
    } | null;
    /** The node's component, its commands, the keys their values may be (`commandValues`) and what they need (`commandNeeds`) */
    readonly component: string;
    readonly commands: readonly string[];
    readonly commandValues: Readonly<Record<string, readonly string[]>>;
    readonly commandNeeds: Readonly<Record<string, string>>;
    /** Every `@id` and key of the app's other nodes: the names a new name of this node must differ from */
    readonly takenNames: readonly string[];
    readonly namedBy: readonly NamedBy[];
    /** The logic units triggered by the node's state by its name, each with the save it is when Save a record wrote it */
    readonly units: readonly ScopeUnit[];
    /** Every logic unit of the app as `<group>.<name>`: the names a new unit must differ from, as `ui_logic_write`'s set replaces a unit */
    readonly unitNames: readonly string[];
    /** The rules that set a property of the node by its name (`#count._text`): what "Shows a computed value" wrote, or a rule of another shape */
    readonly computed: readonly ScopeComputed[];
}

/** The route params a screen declares, and the ones a navigate must give: required, with no default (stateui-app's checkNavigate) */
function routeParamsOf(document: JsonRecord, screen: string): { params: string[]; needs: string[] } {
    const screens = document['screens'];
    const entry = isRecord(screens) ? screens[screen] : undefined;
    const declared = isRecord(entry) && isRecord(entry['params']) ? entry['params'] : {};
    const params = Object.keys(declared);
    const needed = (name: string): boolean => {
        const each = declared[name];
        return isRecord(each) && each['required'] === true && each['default'] === undefined;
    };
    return { params, needs: params.filter(needed) };
}

function commandsOf(shapes: Shapes, component: unknown): string[] {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    const commands = isRecord(shape) ? shape['commands'] : undefined;
    return Array.isArray(commands) ? commands.filter((command): command is string => typeof command === 'string') : [];
}

function nameableProperties(shapes: Shapes, component: unknown): { name: string; type: unknown; values?: string[]; written?: true }[] {
    const found: { name: string; type: unknown; values?: string[]; written?: true }[] = [];
    for (const [name, property] of Object.entries(shapeProperties(shapes, component))) {
        if (!isRecord(property) || name.startsWith('_') || property['kind'] === 'content' || property['type'] === 'node') continue;
        if (property['runtime'] === true && property['exposed'] !== true) continue;
        const values = property['values'];
        const closed = Array.isArray(values) && values.length > 0 && values.every((each) => typeof each === 'string') ? (values as string[]) : undefined;
        // What the component writes itself, which a link of another node may read (stateui-app's `SUI-LINK-SETTING`)
        const written = property['exposed'] === true || property['written'] === true || (Array.isArray(property['writtenOn']) && property['writtenOn'].length > 0);
        found.push({ name, type: property['type'] ?? null, ...(closed !== undefined && { values: closed }), ...(written && { written: true as const }) });
    }
    return found;
}

/**
 * The keys a command's value may be on a node, for each command its shape lists in `commandValues`: the keys of the
 * map property it names, read from the node or else the shape's default, as stateui-app's `SUI-ON-VALUE` reads them.
 * A command whose map is not a literal map on the node or in the shape (a link) is left out
 */
function commandValuesOf(shapes: Shapes, node: JsonRecord): Record<string, string[]> {
    const shape = shapeOf(shapes, node['component']);
    const named = shape !== undefined && isRecord(shape['commandValues']) ? shape['commandValues'] : {};
    const found: Record<string, string[]> = {};
    for (const [command, property] of Object.entries(named)) {
        if (typeof property !== 'string') continue;
        const declared = shapeProperties(shapes, node['component'])[property];
        const map = Object.hasOwn(node, property) ? node[property] : isRecord(declared) ? declared['default'] : undefined;
        if (isRecord(map)) found[command] = Object.keys(map);
    }
    return found;
}

/** What a component's commands need to act (`commandNeeds`): `value`, `row`, `box` or `place`, by command */
function commandNeedsOf(shapes: Shapes, component: unknown): Record<string, string> {
    const shape = shapeOf(shapes, component);
    const needs = shape !== undefined && isRecord(shape['commandNeeds']) ? shape['commandNeeds'] : {};
    return Object.fromEntries(Object.entries(needs).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/** The shape of a component; undefined when the library has none */
function shapeOf(shapes: Shapes, component: unknown): JsonRecord | undefined {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    return isRecord(shape) ? shape : undefined;
}

/** The fields of a model body as a link target offers them */
function modelFields(body: unknown): ScopeField[] {
    const fields = isRecord(body) && isRecord(body['fields']) ? body['fields'] : {};
    return Object.entries(fields).map(([name, field]) => ({
        name,
        type: isRecord(field) && typeof field['type'] === 'string' ? field['type'] : 'any',
        required: isRecord(field) && field['required'] === true
    }));
}

/**
 * The parts a scope reads for an app's body: its `uses.data`, the datasets the bindings name and the models of the
 * bindings and of those datasets, each found by `find` (the person's parts; one missing is left out)
 */
export async function scopePartsFor(body: JsonRecord, find: (kind: 'data' | 'models', name: string) => Promise<unknown>): Promise<ScopeParts> {
    const uses = isRecord(body['uses']) && isRecord(body['uses']['data']) ? body['uses']['data'] : {};
    const bodyOf = async (kind: 'data' | 'models', name: string): Promise<readonly [string, unknown] | undefined> => {
        const found = await find(kind, name);
        return found === undefined ? undefined : [name, found];
    };
    const named = (key: 'dataset' | 'model'): string[] => [...new Set(Object.values(uses).flatMap((use) => (isRecord(use) && typeof use[key] === 'string' ? [use[key]] : [])))];
    const datasets = Object.fromEntries((await Promise.all(named('dataset').map((name) => bodyOf('data', name)))).filter((entry) => entry !== undefined));
    const models = new Set(named('model'));
    for (const dataset of Object.values(datasets)) if (isRecord(dataset) && typeof dataset['model'] === 'string') models.add(dataset['model']);
    const modelBodies = Object.fromEntries((await Promise.all([...models].map((name) => bodyOf('models', name)))).filter((entry) => entry !== undefined));
    return { uses, datasets, models: modelBodies };
}

/** A logic unit's expression that names data the app lacks: the path of the value it is in, and what it names */
export interface LogicDataProblem {
    readonly path: string;
    /** A `$.data` path no binding of the app holds, or else a field the dataset's records lack */
    readonly data?: string;
    readonly field?: string;
    readonly dataset?: string;
}

/**
 * The expressions of logic units (each `{{ … }}` of a value, and each `if`) that read `$.data.<name>` the app binds no
 * data of, or name a field of a dataset's records its model lacks (expressionFieldMiss), the first of each value. The
 * records of a binding to a dataset are known; a binding to a model holds the person's own, whose fields are not checked
 */
export function logicDataProblems(document: JsonRecord, parts: ScopeParts, units: readonly { readonly unit: string; readonly value: unknown }[]): LogicDataProblem[] {
    const datasets = datasetsOf(document, parts);
    const bound = Object.keys(parts.uses).map((binding) => `$.data.${binding}`);
    const fields = Object.fromEntries(datasets.filter((each) => each.kind === 'dataset').map((each) => [each.path, each.fields.map((field) => field.name)]));
    const problems: LogicDataProblem[] = [];
    const check = (expression: string, path: string): boolean => {
        const unbound = expressionPaths(expression).find((each) => each.startsWith('$.data.') && !bound.some((binding) => each === binding || each.startsWith(`${binding}.`)));
        if (unbound !== undefined) {
            problems.push({ path, data: unbound });
            return true;
        }
        const miss = expressionFieldMiss(expression, fields);
        if (miss === null) return false;
        problems.push({ path, field: miss.field, dataset: datasets.find((each) => each.path === miss.path)?.name ?? miss.path });
        return true;
    };
    const visit = (value: unknown, path: string, key: string): void => {
        if (typeof value === 'string') {
            // The expressions of a value, as the logic engine reads them: each `{{ … }}`, or an `if` whole
            const expressions = key === 'if' ? [/^\s*\{\{([\s\S]*)\}\}\s*$/.exec(value)?.[1] ?? value] : [...value.matchAll(/\{\{([\s\S]+?)\}\}/g)].map((match) => match[1] as string);
            for (const expression of expressions) if (check(expression, path)) return;
        } else if (Array.isArray(value)) value.forEach((inner, index) => visit(inner, `${path}.${index}`, String(index)));
        else if (isRecord(value)) for (const [inner, child] of Object.entries(value)) visit(child, `${path}.${inner}`, inner);
    };
    for (const { unit, value } of units) visit(value, `$.logic.${unit}`, '');
    return problems;
}

/**
 * The app's data bindings with their models' fields. A binding the assembled document does not hold is left out, so
 * every `$.data` path offered is one `SUI-LINK-MISSING` accepts
 */
function datasetsOf(document: JsonRecord, parts: ScopeParts): ScopeDataset[] {
    const data = isRecord(document['data']) ? document['data'] : {};
    const found: ScopeDataset[] = [];
    for (const [binding, use] of Object.entries(parts.uses)) {
        if (!isRecord(use) || !Object.hasOwn(data, binding)) continue;
        const path = `$.data.${binding}`;
        if (typeof use['dataset'] === 'string') {
            const name = use['dataset'];
            const body = Object.hasOwn(parts.datasets, name) ? parts.datasets[name] : undefined;
            const model = isRecord(body) && typeof body['model'] === 'string' ? body['model'] : undefined;
            const fields = model !== undefined && Object.hasOwn(parts.models, model) ? modelFields(parts.models[model]) : [];
            found.push({ binding, name, path, kind: 'dataset', owned: body !== undefined, fields });
        } else if (typeof use['model'] === 'string') {
            const name = use['model'];
            const held = data[binding];
            const body = Object.hasOwn(parts.models, name) ? parts.models[name] : undefined;
            const fields = modelFields(body).filter((field) => isRecord(held) && Object.hasOwn(held, field.name));
            found.push({ binding, name, path, kind: 'model', owned: body !== undefined, fields });
        }
    }
    return found;
}

/** A link target of one binding of `$.data`: `$.data.books` is `books` */
const BINDING_PATH = /^\$\.data\.([A-Za-z_][\w-]*)$/;

/** The binding a node's `items` link to (`<-items` of `$.data.<binding>`); null when they link to none */
function itemsBinding(node: JsonRecord): string | null {
    const target = node['<-items'];
    return typeof target === 'string' ? (BINDING_PATH.exec(target)?.[1] ?? null) : null;
}

/**
 * The node whose row template holds a node: the nearest node above it reached through a `row: true` slot (a list's
 * `row`) or a `row: true` entry of a map's items (a table's `columns.<key>.cell`); undefined outside a template
 */
function rowOwnerOf(placed: Placed, shapes: Shapes): Placed | undefined {
    for (const above of [...placed.above].reverse()) {
        const steps = placed.path.slice(above.path.length + 1).split('.');
        const property = shapeProperties(shapes, above.node['component'])[steps[0] ?? ''];
        if (!isRecord(property)) continue;
        if (property['row'] === true) return above;
        const items = property['items'];
        const entry = isRecord(items) && steps.length >= 3 ? items[steps[2] ?? ''] : undefined;
        if (property['type'] === 'map' && isRecord(entry) && entry['row'] === true) return above;
    }
    return undefined;
}

/** The exposed runtime records of a component (a list's `current`) */
function recordProperties(shapes: Shapes, component: unknown): string[] {
    return Object.entries(shapeProperties(shapes, component))
        .filter(([, property]) => isRecord(property) && property['runtime'] === true && property['exposed'] === true && property['type'] === 'object')
        .map(([name]) => name);
}

/** A node's `selectable`: its own literal, else the shape's default; undefined when the shape has none */
function selectableOf(shapes: Shapes, node: JsonRecord): string | undefined {
    const property = shapeProperties(shapes, node['component'])['selectable'];
    if (!isRecord(property)) return undefined;
    const own = node['selectable'];
    if (typeof own === 'string') return own;
    return typeof property['default'] === 'string' ? property['default'] : undefined;
}

/** The properties of a node's shape that `SUI-LINK-OWN` watches (stateui-app's `ownState`) */
function ownOf(shapes: Shapes, component: unknown): string[] {
    const shape = shapeOf(shapes, component);
    if (shape === undefined) return [];
    const shared = Array.isArray(shape['shared']) ? shape['shared'].filter((name): name is string => typeof name === 'string') : [];
    return Object.keys(shapeProperties(shapes, component)).filter((name) => ownState({ shared }, name));
}

/**
 * What the node at `path` may name, read from the assembled document and the library's shapes: the app's screens, the
 * other parts of its tree and of the app node's, the node around it that takes `$parent` commands, the names taken and
 * what names it. Undefined when there is no node at the path. `$.server` and state values are never part of it
 */
export function scopeOf(document: JsonRecord, path: string, shapes: Shapes, parts: ScopeParts): Scope | undefined {
    if (nodeAt(document, path) === undefined) return undefined;
    const nodes = appNodes(document);
    const self = nodes.find((placed) => placed.path === path);
    if (self === undefined) return undefined;
    const references = referencesOf(document, nodes);
    // How many nodes hold each name, as an id or as a key: a node's own key and id do not make a name taken for it
    const held = new Map<string, number>();
    const namesOf = (placed: Placed): string[] => [...new Set([placed.key, nameOf(placed)])];
    for (const placed of nodes) for (const name of namesOf(placed)) held.set(name, (held.get(name) ?? 0) + 1);
    const takenFor = (placed: Placed) => (name: string): boolean => (held.get(name) ?? 0) - (namesOf(placed).includes(name) ? 1 : 0) > 0;
    const suggested = (placed: Placed): string => {
        const id = placed.node['@id'];
        if (typeof id === 'string') return id;
        if (namedByOf(placed, references).length > 0) return placed.key;
        const taken = takenFor(placed);
        const stem = nameFrom(labelOf(placed.node)) || placed.key;
        let name = stem;
        for (let index = 2; taken(name); index += 1) name = `${stem}${index}`;
        return name;
    };
    // How many nodes of the node's tree go by each name as a `#name` target finds them: the `@id`, otherwise the key
    const byName = new Map<string, number>();
    for (const placed of nodes) if (placed.tree === self.tree) byName.set(nameOf(placed), (byName.get(nameOf(placed)) ?? 0) + 1);
    const unique = (placed: Placed, name: string): boolean => placed.tree === self.tree && (byName.get(name) ?? 0) - (nameOf(placed) === name ? 1 : 0) === 0;
    const around = [...self.above].reverse().find((placed) => commandsOf(shapes, placed.node['component']).length > 0);
    const rowOwner = rowOwnerOf(self, shapes);
    return {
        screens: screensOf(document).screens.map((screen) => ({ ...screen, ...routeParamsOf(document, screen.name) })),
        datasets: datasetsOf(document, parts),
        parts: nodes
            .filter((placed) => placed !== self && (placed.tree === self.tree || placed.tree === 'app'))
            .map((placed) => ({
                name: nameOf(placed),
                named: typeof placed.node['@id'] === 'string',
                suggested: suggested(placed),
                unique: unique(placed, suggested(placed)),
                path: placed.path,
                component: String(placed.node['component']),
                label: labelOf(placed.node),
                field: String(placed.node['component']).endsWith('Field'),
                properties: nameableProperties(shapes, placed.node['component']),
                records: recordProperties(shapes, placed.node['component']).map((name) => ({ name, binding: itemsBinding(placed.node) })),
                ...(selectableOf(shapes, placed.node) !== undefined && { selectable: selectableOf(shapes, placed.node) }),
                inRow: rowOwnerOf(placed, shapes) !== undefined,
                commands: commandsOf(shapes, placed.node['component']),
                commandValues: commandValuesOf(shapes, placed.node),
                commandNeeds: commandNeedsOf(shapes, placed.node['component']),
                links: linksOf(placed.node)
            })),
        row: rowOwner === undefined ? null : { owner: rowOwner.path, binding: itemsBinding(rowOwner.node) },
        parent:
            around === undefined
                ? null
                : {
                      path: around.path,
                      component: String(around.node['component']),
                      commands: commandsOf(shapes, around.node['component']),
                      commandValues: commandValuesOf(shapes, around.node),
                      commandNeeds: commandNeedsOf(shapes, around.node['component']),
                      fields: Object.entries(isRecord(around.node['children']) ? around.node['children'] : {})
                          .filter(([, child]) => isRecord(child) && typeof child['component'] === 'string' && child['component'].endsWith('Field'))
                          .map(([key]) => key)
                  },
        component: String(self.node['component']),
        commands: commandsOf(shapes, self.node['component']),
        commandValues: commandValuesOf(shapes, self.node),
        commandNeeds: commandNeedsOf(shapes, self.node['component']),
        own: ownOf(shapes, self.node['component']),
        links: linksOf(self.node),
        name: nameOf(self),
        suggested: suggested(self),
        takenNames: [...held.keys()].filter(takenFor(self)),
        namedBy: namedByOf(self, references),
        units: unitsOfNode(document, nameOf(self)),
        unitNames: unitNamesOf(document),
        computed: computedOfNode(document, nameOf(self))
    };
}

/** A part of the app as a logic form offers it (`GET /edit/<id>/scope` without a path) */
export interface AppScopePart {
    /** Its `@id`, otherwise its key */
    readonly name: string;
    readonly named: boolean;
    /** Whether no other node of the app goes by its name, so `#name` reaches it alone from logic */
    readonly unique: boolean;
    readonly path: string;
    readonly component: string;
    readonly label: string;
    /** The properties logic may read or write by `#name`: the nameable ones, and the text content (`_text`) */
    readonly properties: readonly { readonly name: string; readonly type: unknown; readonly values?: readonly string[]; readonly written?: true }[];
    readonly commands: readonly string[];
}

/** What the logic forms may name across the app: its screens, data bindings, parts, unit names and command results */
export interface AppScope {
    readonly screens: readonly ScopeScreen[];
    readonly datasets: readonly ScopeDataset[];
    readonly parts: readonly AppScopePart[];
    readonly unitNames: readonly string[];
    /** Each `as` of a rule's or a machine transition's commands, with the unit that names it (`rules.addBook`) */
    readonly results: readonly { readonly name: string; readonly unit: string }[];
}

/** The text content properties of a component logic may write: `_` properties that take a string (a text of plural forms too) */
function contentProperties(shapes: Shapes, component: unknown): { name: string; type: unknown }[] {
    return Object.entries(shapeProperties(shapes, component))
        .filter(([name, property]) => name.startsWith('_') && isRecord(property) && (property['type'] === 'string' || (Array.isArray(property['type']) && property['type'].includes('string'))))
        .map(([name]) => ({ name, type: 'string' }));
}

/** The results the app's commands name (`as`), each once, with the first unit that names it */
function resultsOf(document: JsonRecord): { name: string; unit: string }[] {
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    const found: { name: string; unit: string }[] = [];
    const take = (commands: unknown, unit: string): void => {
        if (!Array.isArray(commands)) return;
        for (const command of commands) {
            const name = isRecord(command) ? command['as'] : undefined;
            if (typeof name === 'string' && name !== '' && !found.some((each) => each.name === name)) found.push({ name, unit });
        }
    };
    const rules = isRecord(logic['rules']) ? logic['rules'] : {};
    for (const [name, rule] of Object.entries(rules)) if (isRecord(rule)) take(rule['do'], `rules.${name}`);
    const machines = isRecord(logic['machines']) ? logic['machines'] : {};
    for (const [name, machine] of Object.entries(machines)) {
        const transitions = isRecord(machine) && Array.isArray(machine['transitions']) ? machine['transitions'] : [];
        for (const transition of transitions) if (isRecord(transition)) take(transition['do'], `machines.${name}`);
    }
    return found;
}

/**
 * What a logic unit may name across the app, read from the assembled document and the library's shapes: every screen
 * with its route params, the data bindings with their fields, the parts of every tree, the unit names and the results
 * commands name. `$.server` and state values are never part of it
 */
export function appScopeOf(document: JsonRecord, shapes: Shapes, parts: ScopeParts): AppScope {
    const nodes = appNodes(document);
    const held = new Map<string, number>();
    for (const placed of nodes) held.set(nameOf(placed), (held.get(nameOf(placed)) ?? 0) + 1);
    return {
        screens: screensOf(document).screens.map((screen) => ({ ...screen, ...routeParamsOf(document, screen.name) })),
        datasets: datasetsOf(document, parts),
        parts: nodes.map((placed) => ({
            name: nameOf(placed),
            named: typeof placed.node['@id'] === 'string',
            unique: held.get(nameOf(placed)) === 1,
            path: placed.path,
            component: String(placed.node['component']),
            label: labelOf(placed.node),
            properties: [...nameableProperties(shapes, placed.node['component']), ...contentProperties(shapes, placed.node['component'])],
            commands: commandsOf(shapes, placed.node['component'])
        })),
        unitNames: unitNamesOf(document),
        results: resultsOf(document)
    };
}

/**
 * A Save a record pair read back: the binding path it saves into, each model field's source by the name of its part
 * (or the form whose fields make the record), whether the fields are cleared after, the screen gone to after, and the
 * rule on the accepted result that does those (null when there is none), and the browser rule that marks an empty
 * required field (null when the press rule guards nothing)
 */
export interface ScopeSave {
    readonly into: string;
    readonly fields: Readonly<Record<string, string>>;
    readonly form: string | null;
    readonly clear: boolean;
    readonly then: string | null;
    readonly result: string | null;
    readonly required: string | null;
}

/** A logic unit triggered by the node's own state (`#<name>.<property>`), with the save it is when it is the pair Save a record writes */
export interface ScopeUnit {
    /** `<group>.<name>` */
    readonly unit: string;
    readonly trigger: string;
    readonly save: ScopeSave | null;
    /** The rules on the results the unit names with `as` (`{ "when": { "result": … } }`), as `rules.<name>`: removed with it, since they cannot stand without it */
    readonly results: readonly string[];
}

/** A source of a saved record: `#title.value` names the part `title` */
const SOURCE = /^#([A-Za-z_][\w-]*)\.value$/;
/** A form as the whole record: `#entry` */
const FORM_SOURCE = /^#([A-Za-z_][\w-]*)$/;

function keysAre(value: JsonRecord, ...keys: string[]): boolean {
    const own = Object.keys(value);
    return own.length === keys.length && keys.every((key) => own.includes(key));
}

/**
 * The save a press rule is when it has the shape Save a record writes: its only command a `save-data` into a binding
 * of `$.data` of a value whose fields each read a part's `value` (or `{ form: '#entry' }`), and, when it names a
 * result, a rule on that result being accepted that clears exactly those fields (resets the form), then goes to a
 * screen, or does one of the two. A press rule with an `if` is one only when the `if` is the guard Save a record writes over
 * its own sources, and a browser rule on the same press marks exactly those parts required. Null for any other shape:
 * the editor shows it as a unit it does not rewrite
 */
function saveOf(rule: JsonRecord, rules: JsonRecord, screens: readonly string[]): ScopeSave | null {
    const read = saveRead(rule, rules, screens);
    if (read === null) return null;
    const when = rule['when'] as JsonRecord;
    if (when['if'] === undefined) return { ...read, required: null };
    const parts = typeof when['if'] === 'string' ? guardParts(when['if']) : null;
    const sources = read.form === null ? Object.values(read.fields).map((part) => `#${part}`) : [];
    const owned = (part: string): boolean => (read.form === null ? sources.includes(part) : part.startsWith(`#${read.form}.children.`));
    if (parts === null || !parts.every(owned)) return null;
    const marks = JSON.stringify(requiredMarks(parts));
    const found = Object.entries(rules).filter(([, other]) => {
        if (!isRecord(other) || !keysAre(other, 'when', 'runs', 'do') || other['runs'] !== 'browser') return false;
        const on = other['when'];
        return isRecord(on) && keysAre(on, 'path') && on['path'] === when['path'] && JSON.stringify(other['do']) === marks;
    });
    return found.length === 1 ? { ...read, required: `rules.${(found[0] as [string, unknown])[0]}` } : null;
}

/** A rule of only `when`, `runs: "browser"` and `do`: Save a record runs its rules in the browser */
function inBrowser(rule: JsonRecord): boolean {
    return keysAre(rule, 'when', 'runs', 'do') && rule['runs'] === 'browser';
}

function saveRead(rule: JsonRecord, rules: JsonRecord, screens: readonly string[]): Omit<ScopeSave, 'required'> | null {
    const steps = rule['do'];
    if (!inBrowser(rule) || !Array.isArray(steps) || steps.length !== 1 || !isRecord(steps[0])) return null;
    const save = steps[0];
    const named = typeof save['as'] === 'string';
    // The form writes "await": "applied" with as; a save that waits for durability is read back the same
    const awaits = named && save['await'] !== undefined;
    if (awaits && save['await'] !== 'applied' && save['await'] !== 'durable') return null;
    if (save['command'] !== 'save-data' || !keysAre(save, 'command', 'into', 'value', ...(named ? ['as'] : []), ...(awaits ? ['await'] : []))) return null;
    if (typeof save['into'] !== 'string' || !BINDING_PATH.test(save['into']) || !isRecord(save['value'])) return null;
    const value = save['value'];
    const formName = keysAre(value, 'form') && typeof value['form'] === 'string' ? (FORM_SOURCE.exec(value['form'])?.[1] ?? null) : null;
    const fields: Record<string, string> = {};
    if (formName === null) {
        for (const [field, source] of Object.entries(value)) {
            const part = typeof source === 'string' ? SOURCE.exec(source)?.[1] : undefined;
            if (part === undefined) return null;
            fields[field] = part;
        }
        if (Object.keys(fields).length === 0) return null;
    }
    if (!named) return { into: save['into'], fields, form: formName, clear: false, then: null, result: null };
    const found = Object.entries(rules).filter(([, other]) => {
        const when = isRecord(other) ? other['when'] : undefined;
        return isRecord(when) && keysAre(when, 'result', 'is') && when['result'] === save['as'] && when['is'] === 'accepted';
    });
    if (found.length !== 1) return null;
    const [resultName, result] = found[0] as [string, JsonRecord];
    const after = result['do'];
    if (!inBrowser(result) || !Array.isArray(after) || !after.every(isRecord)) return null;
    const commands = after as JsonRecord[];
    const last = commands[commands.length - 1];
    const goes = last !== undefined && last['command'] === 'navigate' && keysAre(last, 'command', 'target') && typeof last['target'] === 'string' && screens.includes(last['target']);
    const clears = goes ? commands.slice(0, -1) : commands;
    let clear: boolean;
    if (formName !== null) {
        const reset = clears[0];
        clear = clears.length === 1 && reset !== undefined && reset['command'] === 'reset' && keysAre(reset, 'command', 'target') && reset['target'] === `#${formName}`;
        if (!clear && clears.length > 0) return null;
    } else {
        const sources = new Set(Object.values(fields));
        const targets = clears.map((command) => (command['command'] === 'set' && keysAre(command, 'command', 'target', 'value') && typeof command['target'] === 'string' ? (SOURCE.exec(command['target'])?.[1] ?? '') : ''));
        clear = clears.length > 0;
        if (clear && (targets.includes('') || new Set(targets).size !== targets.length || targets.length !== sources.size || !targets.every((target) => sources.has(target)))) return null;
    }
    if (!clear && !goes) return null;
    return { into: save['into'], fields, form: formName, clear, then: goes ? String((last as JsonRecord)['target']) : null, result: `rules.${resultName}` };
}

/** The logic groups of a document, each a map of units by name */
const LOGIC_GROUPS = ['machines', 'rules', 'tables', 'computes', 'effects'] as const;

/** Every logic unit of the document as `<group>.<name>` */
function unitNamesOf(document: JsonRecord): string[] {
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    return LOGIC_GROUPS.flatMap((group) => {
        const units = logic[group];
        return isRecord(units) ? Object.keys(units).map((name) => `${group}.${name}`) : [];
    });
}

/** The rules whose trigger is a result a rule's commands name with `as` */
function resultRules(rule: JsonRecord, rules: JsonRecord): string[] {
    const steps = Array.isArray(rule['do']) ? rule['do'] : [];
    const named = steps.map((step) => (isRecord(step) ? step['as'] : undefined)).filter((as): as is string => typeof as === 'string');
    return Object.entries(rules)
        .filter(([, other]) => isRecord(other) && isRecord(other['when']) && named.includes(other['when']['result'] as string))
        .map(([name]) => `rules.${name}`);
}

/** The app's logic units whose trigger is the node's own state by its name (`#addBook.pressed`): rules, and machines with such a transition */
function unitsOfNode(document: JsonRecord, name: string): ScopeUnit[] {
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    const rules = isRecord(logic['rules']) ? logic['rules'] : {};
    const machines = isRecord(logic['machines']) ? logic['machines'] : {};
    const screens = isRecord(document['screens']) ? Object.keys(document['screens']) : [];
    const mine = (path: unknown): path is string => typeof path === 'string' && path.startsWith(`#${name}.`);
    const found: ScopeUnit[] = [];
    for (const [unit, rule] of Object.entries(rules)) {
        const when = isRecord(rule) ? rule['when'] : undefined;
        if (!isRecord(when) || !mine(when['path'])) continue;
        const pressed = (keysAre(when, 'path') || keysAre(when, 'path', 'if')) && when['path'] === `#${name}.pressed`;
        found.push({ unit: `rules.${unit}`, trigger: when['path'], save: pressed ? saveOf(rule as JsonRecord, rules, screens) : null, results: resultRules(rule as JsonRecord, rules) });
    }
    // A save's rule that marks empty required fields is part of the save, not a line of its own
    const marking = found.map((each) => each.save?.required).filter((each): each is string => typeof each === 'string');
    found.splice(0, found.length, ...found.filter((each) => !marking.includes(each.unit)));
    for (const [unit, machine] of Object.entries(machines)) {
        const transitions = isRecord(machine) && Array.isArray(machine['transitions']) ? machine['transitions'] : [];
        const trigger = transitions.map((transition) => (isRecord(transition) && isRecord(transition['when']) ? transition['when']['path'] : undefined)).find(mine);
        if (trigger !== undefined) found.push({ unit: `machines.${unit}`, trigger, save: null, results: [] });
    }
    return found;
}

/**
 * A rule that sets a property of the node by its name: the unit as `<group>.<name>`, the property, what it computes
 * when "Shows a computed value" wrote it (null for a rule of another shape, which the editor does not rewrite) and the
 * expression inside its `string()`
 */
export interface ScopeComputed {
    readonly unit: string;
    readonly property: string;
    readonly choice: ComputedChoice | null;
    readonly expression: string | null;
}

/** The app's rules that set a property of the node by its name, in the order the logic holds them */
function computedOfNode(document: JsonRecord, name: string): ScopeComputed[] {
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    const rules = isRecord(logic['rules']) ? logic['rules'] : {};
    return Object.entries(rules).flatMap(([unit, rule]) => {
        const read = computedOf(rule, name);
        return read === undefined ? [] : [{ unit: `rules.${unit}`, ...read }];
    });
}

/**
 * The content properties an app rule holds, as state paths of the instance (`$.screens.home.children.total._text`): a
 * rule computedOf reads as holding a property of a named part, and only its `_` properties, which the running app
 * keeps in its instance once the rule wrote them. Empty for another unit, a rule of another shape or a name no node has
 */
export function heldContent(document: JsonRecord, unit: string): string[] {
    const [group, name] = unit.split('.');
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    const rules = group === 'rules' && isRecord(logic['rules']) ? logic['rules'] : {};
    const rule = name !== undefined && Object.hasOwn(rules, name) ? rules[name] : undefined;
    if (!isRecord(rule) || !Array.isArray(rule['do'])) return [];
    const names = new Set(rule['do'].map((command) => (isRecord(command) ? leadingName(command['target']) : undefined)).filter((each): each is string => each !== undefined));
    const nodes = appNodes(document);
    const paths: string[] = [];
    for (const named of names) {
        const read = computedOf(rule, named);
        const placed = nodes.find((each) => nameOf(each) === named);
        if (read !== undefined && placed !== undefined && read.property.startsWith('_')) paths.push(`${placed.path}.${read.property}`);
    }
    return paths;
}

/** A node's own links, by the property each links (`<-value` gives `value`) */
function linksOf(node: JsonRecord): Record<string, string> {
    return Object.fromEntries(Object.entries(node).flatMap(([key, value]) => (key.startsWith('<-') && typeof value === 'string' ? [[key.slice(2), value]] : [])));
}

/** A slot's node as `/node` answers it: its component, the field it shows when it is one linked text, and the `$row` fields its links name */
export interface Slot {
    readonly component: string;
    /** The field a row shows when it is one text whose only link is `<-_text` to `$row.<field>`, with no children; null for any other */
    readonly text: string | null;
    /** Every `$row` field the links of the slot's nodes name, once each, in the order found */
    readonly fields: readonly string[];
}

/** A link to a field of the row: `$row.title` (or `$row.title.more`) names `title` */
const ROW_FIELD = /^\$row\.([^.]+)/;

/**
 * Whether a property of a component holds a row template of its own: a `row: true` slot (a list's `row`) or a map with
 * a `row: true` entry in its items (a table's `columns.<key>.cell`). There `$row` is that node's row, not the outer one
 */
function holdsRow(shapes: Shapes, component: unknown, name: string): boolean {
    const property = shapeProperties(shapes, component)[name];
    if (!isRecord(property)) return false;
    if (property['row'] === true) return true;
    const items = property['items'];
    return property['type'] === 'map' && isRecord(items) && Object.values(items).some((entry) => isRecord(entry) && entry['row'] === true);
}

/** The `$row` fields the links of a slot's nodes name, at any depth, leaving out the row templates of nested lists and tables */
function rowFieldsIn(value: unknown, shapes: Shapes, found: string[] = []): string[] {
    if (!isRecord(value)) return found;
    const component = value['component'];
    for (const [key, inner] of Object.entries(value)) {
        if (key.startsWith('<-') && typeof inner === 'string') {
            const field = ROW_FIELD.exec(inner)?.[1];
            if (field !== undefined && !found.includes(field)) found.push(field);
        } else if (key !== 'on' && isRecord(inner) && !(typeof component === 'string' && holdsRow(shapes, component, key))) rowFieldsIn(inner, shapes, found);
    }
    return found;
}

/** The field a slot's node shows when it is a row of one linked text, the row the editor writes; null for any other */
function oneTextField(node: JsonRecord): string | null {
    if (node['component'] !== 'text' || node['children'] !== undefined) return null;
    const links = Object.keys(node).filter((key) => key.startsWith('<-'));
    const target = node['<-_text'];
    if (links.length !== 1 || typeof target !== 'string') return null;
    return /^\$row\.([A-Za-z_][\w-]*)$/.exec(target)?.[1] ?? null;
}

/**
 * The nodes a shape's node-typed properties hold on a node (its slots, such as a list's `row`): each one's component,
 * the field it shows when it is one linked text and the `$row` fields it names, or null while empty
 */
export function slotsOf(node: JsonRecord, shapes: Shapes): Record<string, Slot | null> {
    const slots: Record<string, Slot | null> = {};
    for (const [name, property] of Object.entries(shapeProperties(shapes, node['component']))) {
        if (!isRecord(property) || property['type'] !== 'node') continue;
        const held = node[name];
        slots[name] = isRecord(held) && typeof held['component'] === 'string' ? { component: held['component'], text: oneTextField(held), fields: rowFieldsIn(held, shapes) } : null;
    }
    return slots;
}

/** One unit of the app's logic with the paths it reads and writes, which may hold `*` and `{name}` segments */
export interface LogicUse {
    readonly kind: string;
    readonly name: string;
    readonly reads: readonly string[];
    readonly writes: readonly string[];
}

/** The units of the app's logic (its modules included), in run order; none when it has no logic */
export function logicOf(document: JsonRecord): LogicUse[] {
    const logic = document['logic'];
    if (!isRecord(logic)) return [];
    try {
        return logicRunOrder(logic as unknown as LogicDocument).map((unit) => ({ kind: unit.kind, name: unit.name, reads: unit.reads, writes: unit.writes }));
    } catch {
        return [];
    }
}

export type { Json };

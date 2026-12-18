/**
 * A screen of an assembled app document read as its layout tree: each node with its path, key, component, layout and
 * links, each container marked by the component library's shapes. Read from the document alone, never from a page, so
 * it runs wherever the document is: an editor's page, the server, a tool.
 */

type JsonRecord = Record<string, unknown>;

/** The component library's shapes by component name, as its catalog gives them (`properties`, `layout`, `events`...) */
export type ComponentShapes = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The properties of a component's shape; none when the library has no such component */
function shapeProperties(shapes: ComponentShapes, component: unknown): JsonRecord {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    return isRecord(shape) && isRecord(shape['properties']) ? shape['properties'] : {};
}

/**
 * The property a component shows records from (a table's `items`, a chart's `records`, a select's `options`): the
 * first of its shape that takes a list or a keyed map of records and is neither content nor runtime. Null for a
 * component that shows none, or one the library does not have
 */
export function recordsProperty(shapes: ComponentShapes, component: unknown): string | null {
    for (const [name, shape] of Object.entries(shapeProperties(shapes, component))) {
        if (!isRecord(shape) || name.startsWith('_') || shape['runtime'] === true || shape['kind'] === 'content') continue;
        const type = shape['type'];
        if (Array.isArray(type) && type.includes('array') && (type.includes('object') || type.includes('map'))) return name;
    }
    return null;
}

/**
 * Whether a linked property may write its target: a link is a store alias, so the component writes through it when it
 * writes the property at all. Content (`_text`) and runtime properties are never written by their component
 */
export function linkWrites(shapes: ComponentShapes, component: unknown, property: string): boolean {
    if (property.startsWith('_')) return false;
    const shape = shapeProperties(shapes, component)[property];
    return !isRecord(shape) || (shape['kind'] !== 'content' && shape['runtime'] !== true);
}

/** One part of a screen's layout: a node that lays out others, or one that lays out nothing (a leaf) */
export interface LayoutBox {
    readonly path: string;
    /** The node's key in its parent, or the screen's name for its root */
    readonly key: string;
    readonly component: string;
    /**
     * Its layout type, `column` when it has children and no layout; the component's name for one that arranges its
     * children itself (a toolbar, tabs); null for a leaf
     */
    readonly layout: string | null;
    /**
     * Whether it is a container: it has a layout of its own, or its component's shape lays out children (a panel, a
     * card, a form) or takes children it arranges itself (a toolbar, tabs, a menu), also while it holds none
     */
    readonly container: boolean;
    /** The components its children may be (an accordion's disclosures, a menu's items); null when any */
    readonly accepts: readonly string[] | null;
    /** The layout's settings in words, such as "gap md · align center" */
    readonly note: string;
    /** The events its component fires, from its shape: what a handler of it can be on */
    readonly events: readonly string[];
    /** Its links to state paths: the property, the path, and whether the component writes it */
    readonly links: readonly BoxLink[];
    /** Whether its component could take data: a field (it has a `value`) or a part that shows records */
    readonly takesData: boolean;
    readonly children: readonly LayoutBox[];
}

/** A node's link of one of its properties to a state path */
export interface BoxLink {
    readonly property: string;
    readonly path: string;
    readonly writes: boolean;
}

/** The deepest a layout tree is read: a screen is never deeper in practice, and the tree stays drawable */
const MAX_DEPTH = 24;

/** The keys of a node that hold nodes of its own besides `children`: its slots */
function slotsOf(node: JsonRecord): [string, JsonRecord][] {
    return Object.entries(node).filter((entry): entry is [string, JsonRecord] => entry[0] !== 'children' && isRecord(entry[1]) && typeof entry[1]['component'] === 'string');
}

function childrenOf(node: JsonRecord): [string, JsonRecord][] {
    const children = isRecord(node['children']) ? node['children'] : {};
    return Object.entries(children).filter((entry): entry is [string, JsonRecord] => isRecord(entry[1]) && typeof entry[1]['component'] === 'string');
}

/** The root node of a screen of the assembled document */
export function screenRoot(document: unknown, screen: string): JsonRecord | undefined {
    const screens = isRecord(document) && isRecord(document['screens']) ? document['screens'] : {};
    const entry = screens[screen];
    return isRecord(entry) && isRecord(entry['root']) ? entry['root'] : undefined;
}

/** The settings of a layout in a few words, `type` left out */
function layoutNote(layout: unknown): string {
    if (!isRecord(layout)) return '';
    return Object.entries(layout)
        .filter(([name]) => name !== 'type')
        .map(([name, value]) => (value === true ? name : `${name} ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`))
        .join(' · ');
}

function shapeOf(shapes: ComponentShapes, component: unknown): JsonRecord | undefined {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    return isRecord(shape) ? shape : undefined;
}

/** The components a component's children may be, from its shape's `childComponents`; null when any */
function acceptsOf(shapes: ComponentShapes, component: unknown): string[] | null {
    const names = shapeOf(shapes, component)?.['childComponents'];
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : null;
}

/** Whether a component takes children it arranges itself, with no `layout` (a toolbar, tabs, a menu) */
function arranges(shapes: ComponentShapes, component: unknown): boolean {
    const shape = shapeOf(shapes, component);
    return shape !== undefined && shape['layout'] !== true && (shape['takesChildren'] === true || Array.isArray(shape['childComponents']));
}

/** The events a component fires, from its shape */
function eventsOf(shapes: ComponentShapes, component: unknown): string[] {
    const events = shapeOf(shapes, component)?.['events'];
    return Array.isArray(events) ? events.filter((event): event is string => typeof event === 'string') : isRecord(events) ? Object.keys(events) : [];
}

function boxOf(node: JsonRecord, path: string, key: string, depth: number, shapes: ComponentShapes): LayoutBox {
    const layout = node['layout'];
    const component = node['component'];
    const children = [
        ...childrenOf(node).map(([childKey, child]) => ({ child, path: `${path}.children.${childKey}`, key: childKey })),
        ...slotsOf(node).map(([slot, child]) => ({ child, path: `${path}.${slot}`, key: slot }))
    ];
    const own = arranges(shapes, component);
    const type = isRecord(layout) && typeof layout['type'] === 'string' ? layout['type'] : own ? String(component) : children.length > 0 ? 'column' : null;
    return {
        path,
        key,
        component: String(component),
        layout: type,
        container: isRecord(layout) || own || shapeOf(shapes, component)?.['layout'] === true,
        accepts: acceptsOf(shapes, component),
        note: layoutNote(layout),
        events: eventsOf(shapes, component),
        links: Object.entries(node)
            .filter((entry): entry is [string, string] => entry[0].startsWith('<-') && typeof entry[1] === 'string')
            .map(([name, target]) => ({ property: name.slice(2), path: target, writes: linkWrites(shapes, component, name.slice(2)) })),
        takesData: 'value' in shapeProperties(shapes, component) || recordsProperty(shapes, component) !== null,
        children: depth >= MAX_DEPTH ? [] : children.map((entry) => boxOf(entry.child, entry.path, entry.key, depth + 1, shapes))
    };
}

/**
 * A screen's layout as nested boxes, its root first, each container marked by the library's `shapes`; undefined when
 * the document has no such screen
 */
export function screenLayout(document: unknown, screen: string, shapes: ComponentShapes): LayoutBox | undefined {
    const root = screenRoot(document, screen);
    return root === undefined ? undefined : boxOf(root, `$.screens.${screen}`, screen, 0, shapes);
}

/** Every node path of a layout tree, the root first */
export function layoutPaths(box: LayoutBox, out: string[] = []): string[] {
    out.push(box.path);
    for (const child of box.children) layoutPaths(child, out);
    return out;
}

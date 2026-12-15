import { isNodeValue, isObject } from '../resolve/merge.js';
import { META_KEYS } from '../types.js';
import type { JsonValue } from '../types.js';
import type { Frame, Located, ParsedTarget, TreeNode } from './types.js';

const APP_STEP = 'app';
const SCREENS_STEP = 'screens';

/**
 * Walks `segments` down from a node. A step is a slot (a node-typed property), the `children` map or a child key;
 * the first step that is not one of these names a property of the node it left, and the walk stops there
 */
function walk(start: TreeNode, startPath: string, segments: readonly string[]): Located | undefined {
    let current: JsonValue = start;
    let node: TreeNode = start;
    let path = startPath;

    for (const [index, step] of segments.entries()) {
        const next: JsonValue | undefined = isObject(current) && Object.hasOwn(current, step) ? current[step] : undefined;
        if (isNodeValue(current)) {
            if (isNodeValue(next)) {
                current = next;
                node = next;
            } else if (step === 'children' && isObject(next)) {
                current = next;
            } else {
                return { kind: 'property', path, node: current, property: step, rest: segments.slice(index + 1) };
            }
        } else {
            if (!isNodeValue(next)) return undefined;
            current = next;
            node = next;
        }
        path = `${path}.${step}`;
    }

    return isNodeValue(current) ? { kind: 'node', path, node } : undefined;
}

/** The id of a composed instance: the last segment of its name, so `universal.composed.confirmDialog` is `#confirmDialog` */
export function instanceId(name: string): string {
    return name.slice(name.lastIndexOf('.') + 1);
}

/** A node's id: its `@id` when it has one, otherwise its key */
export function nodeId(node: TreeNode, key: string): string {
    const id = (node as Record<string, unknown>)[META_KEYS.id];
    return typeof id === 'string' ? id : key;
}

/** Every node below `node` (itself included) whose id is `name`: slot properties and `children` entries */
function nodesNamed(node: TreeNode, path: string, key: string, name: string, found: { node: TreeNode; path: string }[]): void {
    if (nodeId(node, key) === name) found.push({ node, path });
    for (const [property, value] of Object.entries(node)) {
        if (isNodeValue(value)) nodesNamed(value, `${path}.${property}`, property, name, found);
        else if (property === 'children' && isObject(value)) {
            for (const [child, item] of Object.entries(value)) {
                if (isNodeValue(item)) nodesNamed(item, `${path}.children.${child}`, child, name, found);
            }
        }
    }
}

/** Every node at or below `root` by its id: `nodesNamed` for every name at once, in the same order */
function nodesById(node: TreeNode, path: string, key: string, index: Map<string, { node: TreeNode; path: string }[]>): void {
    const id = nodeId(node, key);
    const named = index.get(id);
    if (named === undefined) index.set(id, [{ node, path }]);
    else named.push({ node, path });
    for (const [property, value] of Object.entries(node)) {
        if (isNodeValue(value)) nodesById(value, `${path}.${property}`, property, index);
        else if (property === 'children' && isObject(value)) {
            for (const [child, item] of Object.entries(value)) {
                if (isNodeValue(item)) nodesById(item, `${path}.children.${child}`, child, index);
            }
        }
    }
}

/**
 * The nodes of a tree by their ids, indexed once per root the first time a name is looked up in it, for a caller
 * that resolves many named targets in a tree that does not change meanwhile (`extractLinks`). Without one, each named
 * target walks the whole tree, which grows with the square of a large document's nodes
 */
export type NamedNodes = (root: Frame, name: string) => readonly { node: TreeNode; path: string }[];

/** A `NamedNodes` that indexes each root once; only for trees that do not change while it is used */
export function namedNodes(): NamedNodes {
    const indexes = new Map<TreeNode, { readonly path: string; readonly index: Map<string, { node: TreeNode; path: string }[]> }>();
    return (root, name) => {
        let held = indexes.get(root.node);
        if (held === undefined || held.path !== root.path) {
            const index = new Map<string, { node: TreeNode; path: string }[]>();
            nodesById(root.node, root.path, root.key, index);
            held = { path: root.path, index };
            indexes.set(root.node, held);
        }
        return held.index.get(name) ?? [];
    };
}

/**
 * The state path of every node at or below `root` whose id (its `@id`, otherwise its key) is `id`. `path` is the
 * state path of `root`. A host that writes a node's state by its id (`#save.hidden`) finds the node with this
 */
export function pathsOfId(root: TreeNode, path: string, id: string): string[] {
    const found: { node: TreeNode; path: string }[] = [];
    nodesNamed(root, path, path.slice(path.lastIndexOf('.') + 1), id, found);
    return found.map((each) => each.path);
}

/**
 * Resolves a parsed target against the resolved tree. `chain` runs from the root of the validated tree down to the
 * node that holds the `on` entry (which is its last frame); `rootPath` is the state path of the first frame.
 *
 * - Named node (`#name`): the nearest frame, the node itself included, whose id (its `@id`, otherwise its key) is
 *   `name` or that is an instance of a composed component whose name ends in `name`; then the nearest ancestor, never
 *   the node itself, that is a `name` component (a footer in any page of a document reaches its own page as `#page`);
 *   then the one node of the tree with that id (a sibling's form, a drawer elsewhere). Then the steps below it.
 * - Own subtree: the steps below the node itself.
 * - Absolute: `$.app...` is walked from the root; any other `$.` path is `state` and not checked.
 * - `$row`: the record of a row template. `rowPath` is the path of the slot's `row` alias (the dispatcher) or any
 *   marker (the validator); without it the target is outside a row template and does not resolve. The result is
 *   `state`, so nothing is checked below it
 * - `$parent` needs the command, so it is not resolved here (see `findProvider`); it returns undefined
 *
 * Returns undefined when the ancestor or any step does not exist. `named` finds the nodes of an id in the tree when
 * the caller holds an index of it (`namedNodes`); without it the tree is walked
 */
export function resolveTarget(
    target: ParsedTarget,
    chain: readonly Frame[],
    rootPath: string,
    rowPath?: string,
    named?: NamedNodes
): Located | undefined {
    const self = chain[chain.length - 1];
    const root = chain[0];
    if (!self || !root) return undefined;

    if (target.form === 'parent') return undefined;
    if (target.form === 'row') {
        if (rowPath === undefined) return undefined;
        return { kind: 'state', path: [rowPath, ...target.segments].join('.') };
    }
    if (target.form === 'own') return walk(self.node, self.path, target.segments);

    if (target.form === 'named') {
        for (let index = chain.length - 1; index >= 0; index -= 1) {
            const frame = chain[index] as Frame;
            if (nodeId(frame.node, frame.key) === target.name || frame.instances.some((instance) => instanceId(instance) === target.name)) {
                return walk(frame.node, frame.path, target.segments);
            }
        }
        // Then the nearest ancestor that is a component of that name (a footer's `#page`); never the node itself,
        // whose own properties a link to itself would only cycle through
        for (let index = chain.length - 2; index >= 0; index -= 1) {
            const frame = chain[index] as Frame;
            if (frame.node.component === target.name) return walk(frame.node, frame.path, target.segments);
        }
        let found: readonly { node: TreeNode; path: string }[];
        if (named !== undefined) found = named(root, target.name);
        else {
            const walked: { node: TreeNode; path: string }[] = [];
            nodesNamed(root.node, root.path, root.key, target.name, walked);
            found = walked;
        }
        return found.length === 1 ? walk((found[0] as { node: TreeNode }).node, (found[0] as { path: string }).path, target.segments) : undefined;
    }

    const path = `$.${target.segments.join('.')}`;
    // In a screen, a path below its root `$.screens.{name}` names nodes as `$.app` paths do
    const inScreen = target.segments[0] === SCREENS_STEP && (path === rootPath || path.startsWith(`${rootPath}.`));
    if (target.segments[0] !== APP_STEP && !inScreen) return { kind: 'state', path };
    if (path === rootPath) return walk(root.node, rootPath, []);
    if (!path.startsWith(`${rootPath}.`)) return { kind: 'outside', path };
    return walk(root.node, rootPath, path.slice(rootPath.length + 1).split('.'));
}

/**
 * A command aimed at `$row` is handled by the node that owns the row template: the nearest frame of `chain` (the
 * owner's chain, the owner last) for which `declares` is true
 */
export function findRowProvider(chain: readonly Frame[], declares: (frame: Frame) => boolean): Frame | undefined {
    for (let index = chain.length - 1; index >= 0; index -= 1) {
        const frame = chain[index] as Frame;
        if (declares(frame)) return frame;
    }
    return undefined;
}

/** `$parent`: the nearest ancestor (not the node itself) for which `declares` is true */
export function findProvider(chain: readonly Frame[], declares: (frame: Frame) => boolean): Frame | undefined {
    for (let index = chain.length - 2; index >= 0; index -= 1) {
        const frame = chain[index] as Frame;
        if (declares(frame)) return frame;
    }
    return undefined;
}

import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import { PREFIXES } from '../types.js';
import type { JsonObject, JsonValue } from '../types.js';
import { forEachTree } from './paint.js';
import type { DocumentValidationContext } from './types.js';

/** The two ends of a connector and the property naming the anchor of each */
const ENDS = [
    ['from', 'fromAnchor'],
    ['to', 'toAnchor']
] as const;

/** A written value of a node's property: undefined when it is absent or given by a link */
function written(node: JsonObject, name: string): JsonValue | undefined {
    if (Object.hasOwn(node, `${PREFIXES.link}${name}`)) return undefined;
    return node[name];
}

/** What a key path finds below a drawing's `children`: the node, `open` inside a repeat (its copies are records), or nothing */
type Found = { node: JsonObject } | 'open' | undefined;

/**
 * The node a connector's key path names, from a drawing's `children` map: keys joined by dots, a group's `children.`
 * and a repeat's `rows.` optional (`pool.children.task` and `pool.task` name the same shape). A path into a
 * `drawRepeat` is `open`: its copies are the records, known only when it runs
 */
export function findShape(children: JsonValue | undefined, keyPath: string): Found {
    const segments = keyPath.split('.');
    let map = children;
    let node: JsonObject | undefined;
    for (let index = 0; index < segments.length; index++) {
        const segment = segments[index] as string;
        if (node !== undefined && node.component === 'drawRepeat') return 'open';
        if (node !== undefined && segment === 'children' && node.component === 'drawGroup') continue;
        if (!isObject(map) || !Object.hasOwn(map, segment) || !isObject(map[segment])) return undefined;
        node = map[segment] as JsonObject;
        map = node.children;
    }
    return node === undefined ? undefined : { node };
}

/** The anchor names of a shape: those of the first group with written `anchors`, itself or below, breadth first */
export function anchorNames(node: JsonObject): ReadonlySet<string> | undefined {
    const queue: JsonObject[] = [node];
    while (queue.length > 0) {
        const next = queue.shift() as JsonObject;
        if (Object.hasOwn(next, `${PREFIXES.link}anchors`)) return undefined;
        const anchors = next.anchors;
        if (isObject(anchors as JsonValue)) return new Set(Object.keys(anchors as JsonObject));
        const children = next.children;
        if (isObject(children as JsonValue)) for (const child of Object.values(children as JsonObject)) if (isObject(child)) queue.push(child);
    }
    return undefined;
}

/** Calls `visit` for each connector and each shape of an arranged group below a drawing's `children` */
function walkDrawing(children: JsonValue | undefined, path: string, visit: (node: JsonObject, at: string, arranged: boolean) => void, arranged = false): void {
    if (!isObject(children)) return;
    for (const [key, child] of Object.entries(children)) {
        if (!isObject(child)) continue;
        const at = `${path}.${key}`;
        visit(child, at, arranged);
        if (child.component === 'drawGroup') walkDrawing(child.children, `${at}.children`, visit, Object.hasOwn(child, 'arrange') || Object.hasOwn(child, `${PREFIXES.link}arrange`));
        if (child.component === 'drawRepeat' && isObject(child.row as JsonValue)) visit(child.row as JsonObject, `${at}.row`, arranged);
    }
}

/**
 * The `connectors` plug-in of `validateDocument` (docs/design/stateui-2d-connectors.md). In every drawing, a connector
 * end written as a key path that names no shape of the drawing is `SUI-STATE-CONNECT`, and so is an anchor the shape it
 * names does not have (`auto` is always there); a path into a `drawRepeat`, a linked end and a templated one are left
 * to the run. A shape that is draggable inside a group with `arrange` is `SUI-STATE-ARRANGE`, a warning
 */
export function validateConnectors(context: DocumentValidationContext): BuildError[] {
    const errors: BuildError[] = [];
    forEachTree(context, (drawing, drawingPath) => {
        if (drawing.component !== 'drawing') return;
        const children = (drawing as JsonObject).children as JsonValue | undefined;
        walkDrawing(children, `${drawingPath}.children`, (node, at, arranged) => {
            if (arranged && node.component !== 'connector' && written(node, 'draggable') !== undefined) {
                errors.push(buildError('SUI-STATE-ARRANGE', { path: at, statePath: at }));
            }
            if (node.component !== 'connector') return;
            for (const [end, anchorName] of ENDS) {
                const value = written(node, end);
                if (typeof value !== 'string' || value.includes('{{')) continue;
                const found = findShape(children, value);
                if (found === undefined) {
                    errors.push(buildError('SUI-STATE-CONNECT', { path: at, name: end, reason: `no shape of its drawing has the key path ${value}`, statePath: `${at}.${end}` }));
                    continue;
                }
                const anchor = written(node, anchorName);
                if (found === 'open' || typeof anchor !== 'string' || anchor === 'auto') continue;
                const names = anchorNames(found.node);
                if (names !== undefined && !names.has(anchor)) {
                    errors.push(buildError('SUI-STATE-CONNECT', { path: at, name: anchorName, reason: `the shape at ${value} has no anchor ${anchor}`, statePath: `${at}.${anchorName}` }));
                }
            }
        });
    });
    return errors;
}

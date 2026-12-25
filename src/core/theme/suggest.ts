import type { ComponentLibrary } from '../resolve/types.js';
import { RESERVED_KEYS } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import { themedProperty, themedValueFits } from './presentation.js';

/** The metadata key of a composed or pattern part that lists the look values it means as node values */
export const FIXED_KEY = 'fixed';

function isTree(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNode(value: unknown): value is Node {
    return isTree(value) && typeof value[RESERVED_KEYS.component] === 'string';
}

function joined(path: string, key: string): string {
    return path === '' ? key : `${path}.${key}`;
}

/**
 * A copy of a library part's tree (a composed component's default tree or a pattern's tree) with each look value moved
 * into its node's `suggested` (docs/design/theme-presentation.md): a value of a `themed` property that the property
 * takes as a theme default becomes the part author's suggestion, chosen below the theme. A value at a path listed in
 * `fixed` (the part's own list, paths as `exposes` writes them) stays a node value, as does a value a theme may not
 * give (`nodeOnly`, an expression). Nodes of composed components are left as they are: their keys are overrides of
 * their own tree, which is split when it is expanded. Pure: the tree is not changed
 */
export function suggestThemed(tree: Node, library: ComponentLibrary, fixed: readonly string[] = []): Node {
    const kept = new Set(fixed);
    const visit = (node: Node, path: string): Node => {
        const entry = Object.hasOwn(library, node.component) ? library[node.component] : undefined;
        const shape = entry === undefined || entry.tier === 'composed' ? undefined : entry.shape;
        if (shape === undefined) return structuredClone(node);
        const copy: JsonObject = {};
        const suggested: JsonObject = isTree(node[RESERVED_KEYS.suggested]) ? { ...(node[RESERVED_KEYS.suggested] as JsonObject) } : {};
        for (const [key, value] of Object.entries(node)) {
            if (key === RESERVED_KEYS.suggested) continue;
            const property = themedProperty(shape, key);
            if (property !== undefined && !kept.has(joined(path, key)) && themedValueFits(property, value)) {
                suggested[key] = value as JsonValue;
            } else if (key === RESERVED_KEYS.children && isTree(value)) {
                copy[key] = Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, isNode(child) ? visit(child, joined(path, `${key}.${childKey}`)) : structuredClone(child)]));
            } else if (shape.properties[key]?.type === 'node' && isNode(value)) {
                copy[key] = visit(value, joined(path, key));
            } else if (typeof shape.properties[key]?.items === 'object' && isTree(value)) {
                copy[key] = Object.fromEntries(Object.entries(value).map(([mapKey, item]) => [
                    mapKey,
                    isTree(item) ? Object.fromEntries(Object.entries(item).map(([field, fieldValue]) => [field, isNode(fieldValue) ? visit(fieldValue, joined(path, `${key}.${mapKey}.${field}`)) : structuredClone(fieldValue)])) : structuredClone(item)
                ]));
            } else {
                copy[key] = structuredClone(value);
            }
        }
        if (Object.keys(suggested).length > 0) copy[RESERVED_KEYS.suggested] = suggested;
        return copy as Node;
    };
    return visit(tree, '');
}

/** The `fixed` paths a part's JSON lists: an array of non-empty strings, or none */
export function fixedPaths(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    return value.every((item) => typeof item === 'string' && item !== '' && !item.split('.').includes('')) ? (value as string[]) : undefined;
}

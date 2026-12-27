import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { entryShape } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { nodeChildren } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { JsonObject, Node } from '../types.js';
import type { DocumentValidationContext } from './types.js';

/**
 * The child keys from a screen's root to its own content, when the root is a composed component the screen fills in,
 * as a framed screen is (docs/design/framed-screens.md): following the root's overrides (children entries with no
 * component) to the first node with one. Empty when the screen holds its own tree, so its signature reads from the root
 */
export function contentKeys(root: Node): string[] {
    const find = (node: JsonObject, keys: string[]): string[] | undefined => {
        const children = node['children'];
        if (typeof children !== 'object' || children === null || Array.isArray(children)) return undefined;
        for (const [key, child] of Object.entries(children)) {
            if (typeof child !== 'object' || child === null || Array.isArray(child)) continue;
            const entry = child as JsonObject;
            if (typeof entry['component'] === 'string') {
                if (keys.length > 0) return [...keys, key];
                continue;
            }
            const found = find(entry, [...keys, key]);
            if (found !== undefined) return found;
        }
        return undefined;
    };
    return find(root as JsonObject, []) ?? [];
}

/** The node at child keys below a node; undefined when the keys are empty or one is missing */
function nodeAt(node: Node, keys: readonly string[]): Node | undefined {
    if (keys.length === 0) return undefined;
    let at: JsonObject | undefined = node as JsonObject;
    for (const key of keys) {
        const children: unknown = at?.['children'];
        at = typeof children === 'object' && children !== null && !Array.isArray(children) ? (children as JsonObject)[key] as JsonObject | undefined : undefined;
    }
    return at as Node | undefined;
}

/** How deep a screen's signature reads its tree: the root and two levels of children (docs/design/varied-screens.md) */
export const SIGNATURE_DEPTH = 3;

/** The fewest nodes a signature counts before two screens that share it are warned about; smaller screens are alike by nature */
export const MIN_ALIKE_NODES = 6;

function shapeOf(library: ComponentLibrary, component: string): Shape | undefined {
    return Object.hasOwn(library, component) ? entryShape(library[component]) : undefined;
}

/**
 * A screen's signature (docs/design/varied-screens.md): its tree to `SIGNATURE_DEPTH` levels, each node reduced to its
 * component and its layout's type, in the order of its children, with keys, texts and every other value dropped, as
 * `panel[column](text,panel[grid](card,card))`. Two screens with one signature are laid out alike. `nodes` counts the
 * nodes it reads
 */
export function screenSignature(root: Node, library: ComponentLibrary, path = '$'): { signature: string; nodes: number } {
    let nodes = 0;
    const read = (node: Node, at: string, depth: number): string => {
        nodes += 1;
        const layout = node.layout as JsonObject | undefined;
        const own = `${node.component}${typeof layout?.type === 'string' ? `[${layout.type}]` : ''}`;
        if (depth >= SIGNATURE_DEPTH) return own;
        const children = nodeChildren(node as JsonObject, at, shapeOf(library, node.component)).map((child) => read(child.node as Node, child.path, depth + 1));
        return children.length === 0 ? own : `${own}(${children.join(',')})`;
    };
    const signature = read(root, path, 1);
    return { signature, nodes };
}

/**
 * The `alike` plug-in of `validateDocument`: a warning (`SUI-LAYOUT-ALIKE`) at each screen whose signature an earlier
 * screen of the app already has, when it reads at least `MIN_ALIKE_NODES` nodes. Two screens on one pattern and
 * arrangement look alike; the warning asks whether that is meant (a list of orders and a list of returns) or another
 * arrangement or pattern fits one of them better
 */
export function validateAlikeScreens(context: DocumentValidationContext): BuildError[] {
    const seen = new Map<string, string>();
    const errors: BuildError[] = [];
    for (const [name, tree] of Object.entries(context.screens ?? {})) {
        const path = `$.screens.${name}`;
        const raw = context.document.screens?.[name]?.root;
        // A root that is only a component placed whole (a placeholder in its frame) holds no content of its own to compare
        if (raw !== undefined && Object.keys(raw).length === 1 && typeof raw.component === 'string') continue;
        const keys = raw === undefined ? [] : contentKeys(raw);
        const content = nodeAt(tree.node, keys);
        const { signature, nodes } = screenSignature(content ?? tree.node, context.library, content === undefined ? path : `${path}.${keys.map((key) => `children.${key}`).join('.')}`);
        if (nodes < MIN_ALIKE_NODES) continue;
        const first = seen.get(signature);
        if (first === undefined) seen.set(signature, name);
        else errors.push(buildError('SUI-LAYOUT-ALIKE', { path, name, other: first, statePath: path }));
    }
    return errors;
}

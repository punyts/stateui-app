import type { NodeDefaults } from '@punyts/stateui';
import { entryShape } from '../../core/resolve/index.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import { chooseThemed } from '../../core/theme/presentation.js';
import type { Presentation, PresentationDefaults } from '../../core/theme/presentation.js';
import type { Shape } from '../../core/shape/index.js';
import type { JsonValue } from '../../core/types.js';

/** The active theme's presentation in the store (docs/design/theme-presentation.md) */
export const PRESENTATION_PATH = '$.theme.presentation';

/** True while the app is narrower than the `sm` breakpoint: the theme's `narrow` defaults apply */
export const NARROW_PATH = '$.theme.narrow';

const PRESENTATION = 'presentation';

const SUGGESTED = 'suggested';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The node paths above `basePath`, nearest first: each shorter prefix that holds a node */
function ancestorPaths(basePath: string, read: (path: string) => unknown): string[] {
    const segments = basePath.split('.');
    const found: string[] = [];
    for (let length = segments.length - 1; length >= 2; length -= 1) {
        const path = segments.slice(0, length).join('.');
        const value = read(path);
        if (isRecord(value) && typeof value['component'] === 'string') found.push(path);
    }
    return found;
}

/**
 * The node defaults that choose a `themed` property's value for a node that leaves it unset: the nearest ancestor's
 * `presentation` (or a `subtree` property it sets, as a form's `titlePosition`), then the active theme's presentation at
 * `$.theme.presentation` (its `narrow` defaults while `$.theme.narrow` is true), then the node's own `suggested` value
 * (a library part's suggestion), then the shape's default. Each node
 * watches the presentation, the narrow flag and its ancestors' defaults, so a theme switch redraws it without a write
 * into the node
 */
export function presentationDefaults(library: ComponentLibrary): NodeDefaults {
    const shapes = new Map<string, Shape | undefined>();
    const shapeOf = (component: unknown): Shape | undefined => {
        if (typeof component !== 'string') return undefined;
        if (!shapes.has(component)) shapes.set(component, entryShape(Object.hasOwn(library, component) ? library[component] : undefined));
        return shapes.get(component);
    };
    /** The properties of a component a node passes to its subtree when it sets them */
    const subtreeOf = (component: unknown): string[] => {
        const shape = shapeOf(component);
        return shape === undefined ? [] : Object.entries(shape.properties).flatMap(([name, property]) => (property.subtree === true ? [name] : []));
    };
    const ancestorDefaults = (path: string, read: (path: string) => unknown): PresentationDefaults | undefined => {
        const node = read(path) as Record<string, unknown>;
        const own = isRecord(node[PRESENTATION]) ? (node[PRESENTATION] as PresentationDefaults) : undefined;
        const passed: Record<string, JsonValue> = {};
        for (const name of subtreeOf(node['component'])) if (node[name] !== undefined) passed[name] = node[name] as JsonValue;
        if (own === undefined && Object.keys(passed).length === 0) return undefined;
        return { shared: { ...passed, ...(isRecord(own?.shared) ? own.shared : {}) }, ...(isRecord(own?.components) && { components: own.components }) };
    };
    return {
        watch(basePath, read) {
            const paths = [PRESENTATION_PATH, `${PRESENTATION_PATH}.$all`, NARROW_PATH, `${basePath}.${SUGGESTED}`, `${basePath}.${SUGGESTED}.$all`];
            for (const path of ancestorPaths(basePath, read)) {
                paths.push(`${path}.${PRESENTATION}`, `${path}.${PRESENTATION}.$all`);
                for (const name of subtreeOf((read(path) as Record<string, unknown>)['component'])) paths.push(`${path}.${name}`);
            }
            return paths;
        },
        value(component, name, basePath, read) {
            const shape = shapeOf(component);
            if (shape?.properties[name]?.themed !== true) return undefined;
            const ancestors = ancestorPaths(basePath, read).flatMap((path) => ancestorDefaults(path, read) ?? []);
            const theme = read(PRESENTATION_PATH);
            const suggested = read(`${basePath}.${SUGGESTED}`);
            return chooseThemed(shape, component, name, {
                ...(isRecord(suggested) && { suggested: suggested as Record<string, JsonValue> }),
                ancestors,
                ...(isRecord(theme) && { theme: theme as Presentation }),
                narrow: read(NARROW_PATH) === true
            });
        }
    };
}

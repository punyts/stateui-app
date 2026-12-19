/**
 * The Style tab of a property inspector: a node's own values for its component's tokens, which override the theme for
 * that node alone. A node's `theme` nests the token path's steps as keys (`{ "button": { "radius": "{radius.lg}" } }`).
 * Data only, DOM-free (docs/design/inspector-tabs.md)
 */
import { isObject } from '../resolve/merge.js';
import { DEFAULT_LEAVES } from '../theme/defaults.js';
import type { JsonObject, JsonValue } from '../types.js';

/** A component token as the component view gives it */
export interface StyleToken {
    readonly path: string;
    readonly type?: string;
    readonly default?: string;
}

/** One token's line in the Style tab */
export interface StyleLine {
    readonly path: string;
    /** The default the component gives it, such as `{radius.md}` */
    readonly default: string;
    /** The node's own value, or undefined while the theme decides */
    readonly own: string | undefined;
    /**
     * The theme's tokens that fit, as references (`{radius.lg}`): those of the same type one step away from the default
     * reference (`{radius.md}` offers `radius.*`, `{text.label.size}` every `text.*.size`), or every token of the type
     * when the default is not a reference
     */
    readonly choices: readonly string[];
}

const byType = new Map<string, string[]>();
for (const leaf of DEFAULT_LEAVES) {
    if (leaf.type === undefined) continue;
    const list = byType.get(leaf.type) ?? [];
    list.push(`{${leaf.path}}`);
    byType.set(leaf.type, list);
}

/** The references of all one step away from the reference given (the same steps but one); all when it is none */
function near(all: readonly string[], given: string): string[] {
    const match = /^\{([^{}]+)\}$/.exec(given);
    if (match === null) return [...all];
    const steps = (match[1] as string).split('.');
    const close = all.filter((each) => {
        const other = each.slice(1, -1).split('.');
        return other.length === steps.length && other.filter((step, index) => step !== steps[index]).length <= 1;
    });
    return close.length > 0 ? close : [...all];
}

/** The value a node's theme holds at a dotted token path, or undefined */
export function styleValue(theme: unknown, path: string): string | undefined {
    let at: unknown = theme;
    for (const step of path.split('.')) {
        if (!isObject(at as JsonValue)) return undefined;
        at = (at as JsonObject)[step];
    }
    return typeof at === 'string' ? at : undefined;
}

/** The lines of the Style tab: each token of the component with the node's own value and the theme's tokens that fit it */
export function styleLines(tokens: unknown, theme: unknown): StyleLine[] {
    if (!Array.isArray(tokens)) return [];
    return tokens.flatMap((token: StyleToken) => {
        if (!token || typeof token.path !== 'string') return [];
        const own = styleValue(theme, token.path);
        const fallback = typeof token.default === 'string' ? token.default : '';
        const all = token.type !== undefined ? byType.get(token.type) ?? [] : [];
        return [{ path: token.path, default: fallback, own, choices: near(all, fallback) }];
    });
}

/**
 * The node's theme with the token at path set to value, or taken out when value is undefined or empty (the theme
 * decides again); a step left empty is taken out with it. The answer is a new object; the given one is not changed
 */
export function withStyle(theme: unknown, path: string, value: string | undefined): JsonObject {
    const steps = path.split('.');
    const put = (at: unknown, index: number): JsonObject => {
        const copy: JsonObject = isObject(at as JsonValue) ? { ...(at as JsonObject) } : {};
        const step = steps[index] as string;
        if (index === steps.length - 1) {
            if (value === undefined || value === '') delete copy[step];
            else copy[step] = value;
        } else {
            const inner = put(copy[step], index + 1);
            if (Object.keys(inner).length === 0) delete copy[step];
            else copy[step] = inner;
        }
        return copy;
    };
    return put(theme, 0);
}

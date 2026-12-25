import type { JsonObject } from '../types.js';
import type { Shape } from './types.js';

/**
 * The default state of a shape: every property that has a default, as a fresh copy the caller may change. A `themed`
 * property is left out: a node that leaves it unset shows the value chosen from its ancestors and the theme where it
 * is shown (docs/design/theme-presentation.md), so its state never holds a default a theme would have to override
 */
export function buildDefaults(shape: Shape): JsonObject {
    const state: JsonObject = {};
    for (const [name, property] of Object.entries(shape.properties)) {
        if (property.default !== undefined && property.themed !== true) state[name] = JSON.parse(JSON.stringify(property.default));
    }
    return state;
}

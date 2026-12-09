import { isKeyName } from '../blueprint/declaration.js';

/** The most anchors a composed shape may name */
export const MAX_ANCHORS = 32;

/** The largest coordinate an anchor may have, either way, in the shape's own units */
export const MAX_ANCHOR_COORDINATE = 10_000;

/**
 * The named points of a composed shape a line attaches to (docs/design/shapes-org.md): `[x, y]` in the units of its
 * unscaled outline, which is centred on its origin. A line drawn to a placed shape ends at
 * `[x + ax * sx, y + ay * sy]`, where `x`, `y` place the shape and `[sx, sy]` is its body's scale
 */
export type ComposedAnchors = Readonly<Record<string, readonly [number, number]>>;

/**
 * Why `value` is no anchors map, as a phrase, or undefined when it is one: an object of at most `MAX_ANCHORS` names
 * (each a key name, such as `n` or `inLeft`) to `[x, y]` pairs of finite numbers within `MAX_ANCHOR_COORDINATE`
 */
export function anchorsProblem(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'must be an object of anchor name to [x, y]';
    const entries = Object.entries(value);
    if (entries.length > MAX_ANCHORS) return `may name at most ${MAX_ANCHORS} anchors`;
    for (const [name, point] of entries) {
        if (!isKeyName(name)) return `has a name that is not a key name (a letter, then letters and digits): ${name}`;
        if (!Array.isArray(point) || point.length !== 2) return `${name} must be [x, y]`;
        if (!point.every((each) => typeof each === 'number' && Number.isFinite(each) && Math.abs(each) <= MAX_ANCHOR_COORDINATE)) {
            return `${name} must be two finite numbers within ${MAX_ANCHOR_COORDINATE} of the shape's centre`;
        }
    }
    return undefined;
}

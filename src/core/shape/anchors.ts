/** The most anchors a group may name */
export const MAX_ANCHORS = 32;

/** The largest coordinate an anchor may have, either way, in the group's own units */
export const MAX_ANCHOR_COORDINATE = 10_000;

/** A name an anchor may have: a letter, then letters and digits (`n`, `inLeft`) */
const ANCHOR_NAME = /^[A-Za-z][A-Za-z0-9]*$/;

/**
 * The named points of a `drawGroup` a connector attaches to (docs/design/stateui-2d-connectors.md): `[x, y]` in the
 * group's own units, so the group's transform (a shape body's `scale`) carries them, or `[x, y, angle]` for a point a
 * line leaves at a slant (degrees, clockwise from +x, as `rotate`). Without an angle a line leaves an anchor through the
 * side of the group's bounds it is nearest
 */
export type ShapeAnchors = Readonly<Record<string, readonly [number, number] | readonly [number, number, number]>>;

/**
 * Why `value` is no anchors map, as a phrase, or undefined when it is one: an object of at most `MAX_ANCHORS` names
 * (each a letter, then letters and digits) to `[x, y]` or `[x, y, angle]` of finite numbers, the point within
 * `MAX_ANCHOR_COORDINATE`
 */
export function anchorsProblem(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'must be an object of anchor name to [x, y]';
    const entries = Object.entries(value);
    if (entries.length > MAX_ANCHORS) return `may name at most ${MAX_ANCHORS} anchors`;
    for (const [name, point] of entries) {
        if (!ANCHOR_NAME.test(name)) return `has a name that is not a letter followed by letters and digits: ${name}`;
        if (!Array.isArray(point) || (point.length !== 2 && point.length !== 3)) return `${name} must be [x, y] or [x, y, angle]`;
        if (!point.every((each) => typeof each === 'number' && Number.isFinite(each))) return `${name} must hold finite numbers`;
        if (Math.abs(point[0] as number) > MAX_ANCHOR_COORDINATE || Math.abs(point[1] as number) > MAX_ANCHOR_COORDINATE) {
            return `${name} must lie within ${MAX_ANCHOR_COORDINATE} of the group's origin`;
        }
    }
    return undefined;
}

import type { JsonValue } from '../types.js';

/** The most obstacles a route weighs */
export const MAX_ROUTE_OBSTACLES = 64;

/** The most keys a route gives (a keyframes animation takes 256) */
export const MAX_ROUTE_KEYS = 160;

/** What a route keeps by default: jump what is at most `jump` high, pass `clearance` from an edge, a key each `step` */
export const ROUTE_DEFAULTS = { jump: 0.4, clearance: 0.35, lift: 0.25, step: 0.12 } as const;

type Point = readonly [number, number];

interface Obstacle {
    readonly at: Point;
    readonly radius: number;
    readonly height: number;
}

/** One key of a route, in the shape of a keyframes key */
export interface RouteKey {
    readonly at: number;
    readonly position: [number, number, number];
    readonly rotation: [number, number, number];
    /** `takeoff` on the key a jump leaves the floor at, `land` on the one it lands at: a keyframes animation raises them as markers */
    readonly event?: 'takeoff' | 'land';
}

/** A route: its keys, its length on the floor, and each jump as the part of it (0 to 1) in the air */
export interface Route {
    readonly length: number;
    readonly keys: RouteKey[];
    readonly jumps: { from: number; to: number }[];
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const floorPoint = (value: unknown, name: string): Point => {
    if (!Array.isArray(value) || value.length !== 3 || !value.every(isNumber)) throw new Error(`route needs ${name} as [x, y, z]`);
    return [value[0] as number, value[2] as number];
};

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const plus = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const times = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const size = (a: Point): number => Math.hypot(a[0], a[1]);

const sizeOf = (geometry: Record<string, unknown>, name: string, fallback: number): number => {
    const value = geometry[name];
    return isNumber(value) && value >= 0 ? value : fallback;
};

/**
 * The footprint radius and half height of a primitive geometry as the 3D library draws it (centred on the node, its sizes
 * and defaults; a missing or unknown kind is a box), or undefined for a custom one
 */
export function geometryFootprint(value: unknown): { radius: number; half: number } | undefined {
    const geometry = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    switch (geometry.kind) {
        case 'custom':
            return undefined;
        case 'sphere':
            return { radius: sizeOf(geometry, 'radius', 0.5), half: sizeOf(geometry, 'radius', 0.5) };
        case 'cylinder': {
            const radius = sizeOf(geometry, 'radius', 0.5);
            return { radius: Math.max(sizeOf(geometry, 'radiusTop', radius), sizeOf(geometry, 'radiusBottom', radius)), half: sizeOf(geometry, 'height', 1) / 2 };
        }
        case 'cone':
            return { radius: sizeOf(geometry, 'radius', 0.5), half: sizeOf(geometry, 'height', 1) / 2 };
        case 'plane':
            return { radius: sizeOf(geometry, 'width', 1) / 2, half: sizeOf(geometry, 'height', 1) / 2 };
        case 'torus': {
            const reach = sizeOf(geometry, 'radius', 0.4) + sizeOf(geometry, 'tube', 0.1);
            return { radius: reach, half: reach };
        }
        case 'capsule':
            return { radius: sizeOf(geometry, 'radius', 0.25), half: sizeOf(geometry, 'height', 0.5) / 2 + sizeOf(geometry, 'radius', 0.25) };
        default:
            // A box, as the 3D library draws a missing or unknown kind: the circle reaches its corners
            return { radius: Math.hypot(sizeOf(geometry, 'width', 1), sizeOf(geometry, 'depth', 1)) / 2, half: sizeOf(geometry, 'height', 1) / 2 };
    }
}

/** The most nodes a group given as an obstacle is read through, its own children and theirs */
const MAX_GROUP_NODES = 64;

interface Extent {
    readonly at: Point;
    readonly radius: number;
    readonly top: number;
}

/**
 * The circle on the floor and the top of a node in its parent's space: a mesh from its primitive `geometry`, a group
 * from the meshes in it (the circle around theirs), each grown by its `scale` (the larger of x and z for the circle) and
 * moved by its `position`; rotation is not weighed. Undefined for a node with neither
 */
function nodeExtent(record: Record<string, unknown>, index: number, budget: { left: number }): Extent | undefined {
    budget.left -= 1;
    if (budget.left < 0) throw new Error(`route reads at most ${MAX_GROUP_NODES} nodes of obstacle ${index}`);
    const position = record.position === undefined ? [0, 0, 0] : record.position;
    if (!Array.isArray(position) || position.length !== 3 || !position.every(isNumber)) throw new Error(`route needs the position of obstacle ${index} as [x, y, z]`);
    const scale = Array.isArray(record.scale) && record.scale.length === 3 && record.scale.every(isNumber) ? (record.scale as number[]) : [1, 1, 1];
    const wide = Math.max(Math.abs(scale[0]!), Math.abs(scale[2]!));
    const high = Math.abs(scale[1]!);
    const at: Point = [position[0] as number, position[2] as number];
    if (record.geometry !== undefined || record.component === 'mesh') {
        const footprint = geometryFootprint(record.geometry);
        if (footprint === undefined) throw new Error(`route needs obstacle ${index} with a primitive geometry, or a radius and height`);
        return { at, radius: footprint.radius * wide, top: (position[1] as number) + footprint.half * high };
    }
    if (typeof record.children !== 'object' || record.children === null) return undefined;
    const parts = Object.values(record.children as Record<string, unknown>)
        .map((child) => (typeof child === 'object' && child !== null ? nodeExtent(child as Record<string, unknown>, index, budget) : undefined))
        .filter((part): part is Extent => part !== undefined);
    if (parts.length === 0) return undefined;
    // The circle around the parts: centred on the middle of their x and z, out to the farthest edge
    const middle: Point = [
        (Math.min(...parts.map((p) => p.at[0] - p.radius)) + Math.max(...parts.map((p) => p.at[0] + p.radius))) / 2,
        (Math.min(...parts.map((p) => p.at[1] - p.radius)) + Math.max(...parts.map((p) => p.at[1] + p.radius))) / 2
    ];
    const reach = Math.max(...parts.map((p) => size(minus(p.at, middle)) + p.radius));
    return { at: plus(at, [middle[0] * scale[0]!, middle[1] * scale[2]!]), radius: reach * wide, top: (position[1] as number) + Math.max(...parts.map((p) => p.top)) * high };
}

/** An obstacle given as a mesh node or a group of them (`nodeExtent`), or undefined for another node */
function nodeObstacle(record: Record<string, unknown>, index: number): Obstacle | undefined {
    const extent = nodeExtent(record, index, { left: MAX_GROUP_NODES });
    if (extent === undefined) return undefined;
    if (extent.radius <= 0) throw new Error(`route needs obstacle ${index} with a radius above 0 and a height`);
    return { at: extent.at, radius: extent.radius, height: Math.max(0, extent.top) };
}

/**
 * The obstacles of a list or a keyed map: each { at: [x, y, z], radius, height }, or a mesh node (`geometry`,
 * `position`, `scale`) sized from its shape, or a group sized from the meshes in it. Another node (a light, a
 * group with no mesh) is left out, so the `children` of a group can be given as they are
 */
function readObstacles(value: unknown): Obstacle[] {
    if (value === null || value === undefined) return [];
    const entries = Array.isArray(value) ? value : typeof value === 'object' ? Object.values(value as Record<string, unknown>) : undefined;
    if (entries === undefined) throw new Error('route needs obstacles as a list or a map of { at, radius, height } or mesh nodes');
    if (entries.length > MAX_ROUTE_OBSTACLES) throw new Error(`route takes at most ${MAX_ROUTE_OBSTACLES} obstacles`);
    const obstacles: Obstacle[] = [];
    entries.forEach((entry, index) => {
        const record = (entry ?? {}) as Record<string, unknown>;
        if (record.radius === undefined && (record.geometry !== undefined || record.component !== undefined)) {
            const obstacle = nodeObstacle(record, index);
            if (obstacle !== undefined) obstacles.push(obstacle);
        } else {
            if (!isNumber(record.radius) || record.radius <= 0 || !isNumber(record.height) || record.height < 0)
                throw new Error(`route needs obstacle ${index} with a radius above 0 and a height`);
            obstacles.push({ at: floorPoint(record.at, `obstacle ${index}'s at`), radius: record.radius, height: record.height });
        }
    });
    return obstacles;
}


/** Where along a → b (0 to 1) the point nearest `c` is, and how far it is from `c` */
function nearest(a: Point, b: Point, c: Point): { t: number; distance: number } {
    const ab = minus(b, a);
    const span = ab[0] * ab[0] + ab[1] * ab[1];
    const t = span === 0 ? 0 : Math.max(0, Math.min(1, ((c[0] - a[0]) * ab[0] + (c[1] - a[1]) * ab[1]) / span));
    return { t, distance: size(minus(plus(a, times(ab, t)), c)) };
}

/**
 * The way from `a` to `b` around the walls (the obstacles too high to jump, each grown by the clearance): the first wall
 * the straight line crosses is passed on the side nearer the line, through a point beside it, and each half is routed
 * again, up to `depth` times
 */
function around(a: Point, b: Point, walls: readonly { at: Point; reach: number }[], depth: number): Point[] {
    if (depth <= 0) return [a, b];
    let hit: { wall: { at: Point; reach: number }; t: number } | undefined;
    for (const wall of walls) {
        const { t, distance } = nearest(a, b, wall.at);
        if (distance < wall.reach && (hit === undefined || t < hit.t)) hit = { wall, t };
    }
    if (hit === undefined) return [a, b];
    const { at, reach } = hit.wall;
    const ab = minus(b, a);
    const across: Point = size(ab) === 0 ? [1, 0] : times([-ab[1], ab[0]], 1 / size(ab));
    const foot = plus(a, times(ab, hit.t));
    const away = minus(foot, at);
    // The side of the wall the line already leans to; straight through its middle, the left
    const side = away[0] * across[0] + away[1] * across[1] >= 0 ? 1 : -1;
    // Two points beside the wall, before and after its middle, so the way between them keeps clear of it
    const ahead = size(ab) === 0 ? ([0, 1] as Point) : times(ab, 1 / size(ab));
    const beside = plus(at, times(across, side * reach * 1.2));
    const [enter, leave] = [plus(beside, times(ahead, -reach * 0.7)), plus(beside, times(ahead, reach * 0.7))];
    const first = around(a, enter, walls, depth - 1);
    const second = around(leave, b, walls, depth - 1);
    return [...first, ...second];
}

/**
 * The run from `from` to `to` on the floor (x and z; y is left out) past `obstacles` ({ at: [x, y, z], radius,
 * height }, a list or a keyed map): one taller than `options.jump` is gone around, `clearance` from its edge; one as
 * low or lower is jumped, the keys rising over it to its height and `lift` more. A `to` inside an obstacle ends at its
 * edge. Gives `{ length, keys, jumps }`: keys `{ at: 0 to 1, position, rotation }` a `step` apart, ready for a
 * keyframes animation, each facing (rotation y) the way it goes, within 180 degrees of the key before; length the floor distance; jumps each `{ from, to }`
 * the part of the run in the air. Pure.
 *
 * `route(from, to, obstacles, { jump?, clearance?, lift?, step? })`
 */
export function route(from: unknown, to: unknown, obstacles: unknown, options: unknown = {}): Route {
    const start = floorPoint(from, 'from');
    let end = floorPoint(to, 'to');
    const given = (options ?? {}) as Record<string, unknown>;
    const pick = (name: keyof typeof ROUTE_DEFAULTS, least: number): number =>
        isNumber(given[name]) && (given[name] as number) >= least ? (given[name] as number) : ROUTE_DEFAULTS[name];
    const [jump, clearance, lift, step] = [pick('jump', 0), pick('clearance', 0), pick('lift', 0), Math.max(0.02, pick('step', 0.02))];
    // An obstacle he stands in does not hold him; a target inside one moves out to its edge
    const all = readObstacles(obstacles).filter((obstacle) => size(minus(start, obstacle.at)) > obstacle.radius);
    for (const obstacle of all) {
        const out = minus(end, obstacle.at);
        const room = obstacle.radius + clearance;
        if (size(out) < room) end = plus(obstacle.at, size(out) === 0 ? times(minus(start, obstacle.at), room / Math.max(1e-9, size(minus(start, obstacle.at)))) : times(out, room / size(out)));
    }
    const walls = all.filter((obstacle) => obstacle.height > jump).map((obstacle) => ({ at: obstacle.at, reach: obstacle.radius + clearance }));
    const corners = around(start, end, walls, 6);
    const lengths = [0];
    for (let index = 1; index < corners.length; index += 1) lengths.push(lengths[index - 1]! + size(minus(corners[index]!, corners[index - 1]!)));
    const length = lengths[lengths.length - 1]!;
    const pointAt = (d: number): { point: Point; way: Point } => {
        let index = 1;
        while (index < corners.length - 1 && lengths[index]! < d) index += 1;
        const [a, b] = [corners[index - 1]!, corners[index]!];
        const span = lengths[index]! - lengths[index - 1]!;
        const t = span === 0 ? 0 : (d - lengths[index - 1]!) / span;
        return { point: plus(a, times(minus(b, a), Math.max(0, Math.min(1, t)))), way: minus(b, a) };
    };
    // Each low obstacle the run passes over: the stretch within its radius and a takeoff of it, an arc above it
    const hurdles = all.filter((obstacle) => obstacle.height <= jump);
    const samples = Math.max(2, Math.min(MAX_ROUTE_KEYS, Math.ceil(length / step) + 1));
    const spans: [number, number][] = [];
    const heights = new Array<number>(samples).fill(0);
    for (const hurdle of hurdles) {
        const span = hurdle.radius + clearance;
        let first = -1;
        let last = -1;
        for (let index = 0; index < samples; index += 1) {
            const d = (index / (samples - 1)) * length;
            if (size(minus(pointAt(d).point, hurdle.at)) < span) {
                if (first < 0) first = index;
                last = index;
            }
        }
        if (first < 0) continue;
        const [lo, hi] = [Math.max(0, first - 1), Math.min(samples - 1, last + 1)];
        spans.push([lo, hi]);
        for (let index = lo; index <= hi; index += 1)
            heights[index] = Math.max(heights[index]!, (hurdle.height + lift) * Math.sin((Math.PI * (index - lo)) / Math.max(1, hi - lo)));
    }
    // Jumps that overlap or meet are one: one takeoff and one landing, none in the air
    const merged: [number, number][] = [];
    for (const [lo, hi] of spans.sort((a, b) => a[0] - b[0])) {
        const before = merged[merged.length - 1];
        if (before !== undefined && lo <= before[1]) before[1] = Math.max(before[1], hi);
        else merged.push([lo, hi]);
    }
    const events = new Map<number, 'takeoff' | 'land'>();
    for (const [lo, hi] of merged) {
        events.set(lo, 'takeoff');
        events.set(hi, 'land');
    }
    const jumps = merged.map(([lo, hi]) => ({ from: lo / (samples - 1), to: hi / (samples - 1) }));
    const round = (n: number, places = 4): number => Math.round(n * 10 ** places) / 10 ** places + 0;
    const keys: RouteKey[] = [];
    let previous: number | undefined;
    for (let index = 0; index < samples; index += 1) {
        const at = index / (samples - 1);
        const { point, way } = pointAt(at * length);
        const facing = way[0] === 0 && way[1] === 0 ? 0 : (Math.atan2(way[0], way[1]) * 180) / Math.PI;
        // Each facing within 180 degrees of the one before, so keys between them turn the short way
        const yaw = previous === undefined ? facing : previous + ((((facing - previous) % 360) + 540) % 360) - 180;
        previous = yaw;
        keys.push({ at: round(at), position: [round(point[0]), round(heights[index]!), round(point[1])], rotation: [0, round(yaw, 2), 0], ...(events.has(index) && { event: events.get(index)! }) });
    }
    return { length: round(length), keys, jumps: jumps.map((j) => ({ from: round(j.from), to: round(j.to) })) };
}

/** `route` as a logic function */
export const routeFunction = (from: unknown, to: unknown, obstacles: unknown, options: unknown): JsonValue => route(from, to, obstacles, options ?? {}) as unknown as JsonValue;

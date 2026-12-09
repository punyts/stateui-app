import type { JsonValue } from '../types.js';

/** The most nodes one side of an overlap check is read through: a node, its children and theirs */
export const MAX_OVERLAP_NODES = 64;

/** The most nodes `hits` checks against */
export const MAX_HIT_NODES = 64;

/** The most vertices of a custom geometry read for its box */
const MAX_BOX_VERTICES = 20_000;

type Vector = [number, number, number];

/** A box along the axes of the space it is in */
interface Box {
    readonly min: Vector;
    readonly max: Vector;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isVector = (value: unknown): value is Vector => Array.isArray(value) && value.length === 3 && value.every(isNumber);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const sizeOf = (geometry: Record<string, unknown>, name: string, fallback: number): number => {
    const value = geometry[name];
    return isNumber(value) && value >= 0 ? value : fallback;
};

const halfBox = (x: number, y: number, z: number): Box => ({ min: [-x, -y, -z], max: [x, y, z] });

/** The box of points, or undefined for none */
function boxOfPoints(points: readonly Vector[]): Box | undefined {
    if (points.length === 0) return undefined;
    const min: Vector = [Infinity, Infinity, Infinity];
    const max: Vector = [-Infinity, -Infinity, -Infinity];
    for (const point of points)
        for (let axis = 0; axis < 3; axis += 1) {
            min[axis] = Math.min(min[axis]!, point[axis]!);
            max[axis] = Math.max(max[axis]!, point[axis]!);
        }
    return { min, max };
}

/**
 * The box of a geometry in the node's own space, as the 3D library draws it: a primitive centred on the node with its
 * sizes and defaults (a plane and a torus stand in x and y), a custom geometry around its vertices; a missing or unknown
 * kind is a box
 */
export function geometryBox(value: unknown): Box | undefined {
    const geometry = isRecord(value) ? value : {};
    switch (geometry.kind) {
        case 'custom': {
            const vertices = Array.isArray(geometry.vertices) ? geometry.vertices.slice(0, MAX_BOX_VERTICES).filter(isVector) : [];
            return boxOfPoints(vertices);
        }
        case 'sphere': {
            const radius = sizeOf(geometry, 'radius', 0.5);
            return halfBox(radius, radius, radius);
        }
        case 'cylinder': {
            const radius = sizeOf(geometry, 'radius', 0.5);
            const reach = Math.max(sizeOf(geometry, 'radiusTop', radius), sizeOf(geometry, 'radiusBottom', radius));
            return halfBox(reach, sizeOf(geometry, 'height', 1) / 2, reach);
        }
        case 'cone': {
            const radius = sizeOf(geometry, 'radius', 0.5);
            return halfBox(radius, sizeOf(geometry, 'height', 1) / 2, radius);
        }
        case 'plane':
            return halfBox(sizeOf(geometry, 'width', 1) / 2, sizeOf(geometry, 'height', 1) / 2, 0);
        case 'torus': {
            const tube = sizeOf(geometry, 'tube', 0.1);
            const reach = sizeOf(geometry, 'radius', 0.4) + tube;
            return halfBox(reach, reach, tube);
        }
        case 'capsule': {
            const radius = sizeOf(geometry, 'radius', 0.25);
            return halfBox(radius, sizeOf(geometry, 'height', 0.5) / 2 + radius, radius);
        }
        default:
            return halfBox(sizeOf(geometry, 'width', 1) / 2, sizeOf(geometry, 'height', 1) / 2, sizeOf(geometry, 'depth', 1) / 2);
    }
}

const RADIANS = Math.PI / 180;

/** A point scaled, turned by an XYZ Euler rotation in degrees (z first, as three.js applies it) and moved */
function place(point: Vector, position: Vector, rotation: Vector, scale: Vector): Vector {
    let [x, y, z] = [point[0] * scale[0], point[1] * scale[1], point[2] * scale[2]];
    const [ax, ay, az] = [rotation[0] * RADIANS, rotation[1] * RADIANS, rotation[2] * RADIANS];
    [x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
    [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
    [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
    return [x + position[0], y + position[1], z + position[2]];
}

/** The eight corners of a box */
const corners = (box: Box): Vector[] =>
    [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [(n & 1 ? box.max : box.min)[0], (n & 2 ? box.max : box.min)[1], (n & 4 ? box.max : box.min)[2]]);

/**
 * The box of a node in its parent's space: its geometry's box (a mesh) and its children's, turned and scaled by its
 * `rotation` and `scale` and moved by its `position`. Undefined for a node that draws nothing (a light, a camera)
 */
function nodeBox(record: Record<string, unknown>, budget: { left: number }): Box | undefined {
    budget.left -= 1;
    if (budget.left < 0) throw new Error(`overlap reads at most ${MAX_OVERLAP_NODES} nodes of one side`);
    for (const name of ['position', 'rotation', 'scale'])
        if (record[name] !== undefined && !isVector(record[name])) throw new Error(`overlap needs the ${name} of a node as [x, y, z]`);
    const parts: Box[] = [];
    if (record.geometry !== undefined || record.component === 'mesh') {
        const own = geometryBox(record.geometry);
        if (own !== undefined) parts.push(own);
    }
    if (isRecord(record.children))
        for (const child of Object.values(record.children)) {
            const part = isRecord(child) ? nodeBox(child, budget) : undefined;
            if (part !== undefined) parts.push(part);
        }
    if (parts.length === 0) return undefined;
    const position = isVector(record.position) ? record.position : [0, 0, 0];
    const rotation = isVector(record.rotation) ? record.rotation : [0, 0, 0];
    const scale = isVector(record.scale) ? record.scale : [1, 1, 1];
    return boxOfPoints(parts.flatMap(corners).map((corner) => place(corner, position as Vector, rotation as Vector, scale as Vector)));
}

/**
 * The box of one side of a check: a point [x, y, z], a box { at: [x, y, z], size: [x, y, z] } centred on at, or a node
 * (`nodeBox`); undefined for null or a node that draws nothing
 */
function boxOf(value: unknown): Box | undefined {
    if (value === null || value === undefined) return undefined;
    if (isVector(value)) return { min: value, max: value };
    if (!isRecord(value)) throw new Error('overlap needs a node, a point [x, y, z] or a box { at, size }');
    if (value.at !== undefined && value.component === undefined) {
        if (!isVector(value.at) || !isVector(value.size) || !value.size.every((n) => n >= 0)) throw new Error('overlap needs a box as { at: [x, y, z], size: [x, y, z] }');
        const [at, half] = [value.at, value.size.map((n) => n / 2)];
        return { min: [at[0] - half[0]!, at[1] - half[1]!, at[2] - half[2]!], max: [at[0] + half[0]!, at[1] + half[1]!, at[2] + half[2]!] };
    }
    return nodeBox(value, { left: MAX_OVERLAP_NODES });
}

/** Whether two boxes overlap on every axis: a point strictly inside a box counts, touching faces do not */
const meets = (a: Box, b: Box): boolean => [0, 1, 2].every((axis) => a.min[axis]! < b.max[axis]! && b.min[axis]! < a.max[axis]!);

/**
 * Whether two nodes overlap, as boxes along the axes of the space they share (siblings, or nodes under groups at the
 * origin). Each is a node (a mesh from its geometry, a group from the meshes in it), a point [x, y, z] or a box
 * { at, size }. The nodes are read as state holds them: an animation moves what is drawn, not the node's position
 */
export function overlaps(a: unknown, b: unknown): boolean {
    const [first, second] = [boxOf(a), boxOf(b)];
    return first !== undefined && second !== undefined && meets(first, second);
}

/** The keys of a keyed map of nodes (or the indexes of a list) that overlap `a`, in their order */
export function hits(a: unknown, nodes: unknown): JsonValue {
    if (nodes === null || nodes === undefined) return [];
    if (!Array.isArray(nodes) && !isRecord(nodes)) throw new Error('hits needs a list or a keyed map of nodes');
    const entries: [string | number, unknown][] = Array.isArray(nodes) ? nodes.map((node, index) => [index, node]) : Object.entries(nodes);
    if (entries.length > MAX_HIT_NODES) throw new Error(`hits checks at most ${MAX_HIT_NODES} nodes`);
    const own = boxOf(a);
    if (own === undefined) return [];
    return entries.filter(([, node]) => {
        const box = boxOf(node);
        return box !== undefined && meets(own, box);
    }).map(([key]) => key);
}

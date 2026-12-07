import { MAX_EDIT_FACES, MAX_EDIT_VERTICES, MAX_FACE_SIDES } from '../shape/types.js';
import { DEFAULT_MIRROR_WELD, MIRROR_AXES, mirror } from '../geometry/mirror.js';
import type { CustomGeometry, MeshPoint, MirrorAxis } from '../geometry/mirror.js';
import type { JsonObject, JsonValue } from '../types.js';

/**
 * Mesh generators (docs/design/stateui-mesh-editor.md, V5): pure code that makes a `mesh`'s `custom` geometry from a
 * few numbers, so an app, its logic or an agent builds a shape from parameters instead of writing every vertex. Each is
 * a built-in logic function (`{{ loft($.data.dog.body) }}`); a bad input throws with the reason, naming the input and
 * never its value. Every result is a `custom` geometry within the `polyMesh` limits, its numbers rounded to 4 decimals
 */

export type { CustomGeometry, MeshPoint, MirrorAxis } from '../geometry/mirror.js';

/** The most points of a loft's path or a revolve's profile */
export const MAX_GENERATOR_POINTS = 256;
/** The fewest and the most sides of a loft's rings and a revolve's turn */
export const MIN_GENERATOR_SIDES = 3;
export const MAX_GENERATOR_SIDES = 64;
/** The sides a loft's rings have when `sides` is not set */
export const DEFAULT_LOFT_SIDES = 12;
/** The sides a revolve's turn has when `sides` is not set */
export const DEFAULT_REVOLVE_SIDES = 16;
/** The primitive kinds `customOf` turns into a custom geometry */
export const PRIMITIVE_KINDS = ['box', 'sphere', 'cylinder', 'cone', 'plane', 'torus', 'capsule'] as const;

const DECIMALS = 4;
const SHADINGS = ['flat', 'smooth'] as const;

const round = (value: number): number => {
    const rounded = Math.round(value * 10 ** DECIMALS) / 10 ** DECIMALS;
    return Object.is(rounded, -0) ? 0 : rounded;
};
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPoint = (value: unknown): value is MeshPoint => Array.isArray(value) && value.length === 3 && value.every(isNumber);
const sub = (a: MeshPoint, b: MeshPoint): MeshPoint => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: MeshPoint, b: MeshPoint): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: MeshPoint, b: MeshPoint): MeshPoint => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaled = (a: MeshPoint, k: number): MeshPoint => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: MeshPoint): MeshPoint | undefined => {
    const length = Math.hypot(...a);
    return length < 1e-12 ? undefined : scaled(a, 1 / length);
};

/** A builder of vertices and faces: a face drops a vertex repeated next to itself, and is left out under three */
class Builder {
    readonly vertices: MeshPoint[] = [];
    readonly faces: number[][] = [];

    vertex(point: MeshPoint): number {
        this.vertices.push(point);
        return this.vertices.length - 1;
    }

    face(indices: readonly number[]): void {
        const face: number[] = [];
        for (const index of indices) if (face[face.length - 1] !== index) face.push(index);
        while (face.length > 1 && face[0] === face[face.length - 1]) face.pop();
        if (face.length >= 3 && new Set(face).size === face.length) this.faces.push(face);
    }

    /** A cap over a ring, as one face, or a fan of triangles about its centre when the ring has more sides than a face may */
    cap(ring: readonly number[], centre: MeshPoint): void {
        if (new Set(ring).size < 3) return;
        if (ring.length <= MAX_FACE_SIDES) {
            this.face(ring);
            return;
        }
        const middle = this.vertex(centre);
        ring.forEach((index, i) => this.face([middle, index, ring[(i + 1) % ring.length] as number]));
    }

    geometry(name: string, shading: 'flat' | 'smooth'): CustomGeometry {
        if (this.vertices.length > MAX_EDIT_VERTICES || this.faces.length > MAX_EDIT_FACES) {
            throw new Error(`${name} would make more than ${MAX_EDIT_VERTICES} vertices or ${MAX_EDIT_FACES} faces`);
        }
        return { kind: 'custom', vertices: this.vertices.map((point) => point.map(round) as MeshPoint), faces: this.faces, shading };
    }
}

function sidesOf(spec: JsonObject, name: string, fallback: number): number {
    const sides = spec['sides'];
    if (sides === undefined) return fallback;
    if (!Number.isInteger(sides) || (sides as number) < MIN_GENERATOR_SIDES || (sides as number) > MAX_GENERATOR_SIDES) {
        throw new Error(`${name} needs sides as a whole number from ${MIN_GENERATOR_SIDES} to ${MAX_GENERATOR_SIDES}`);
    }
    return sides as number;
}

function shadingOf(spec: JsonObject, name: string, fallback: 'flat' | 'smooth'): 'flat' | 'smooth' {
    const shading = spec['shading'];
    if (shading === undefined) return fallback;
    if (!(SHADINGS as readonly unknown[]).includes(shading)) throw new Error(`${name} takes shading flat or smooth`);
    return shading as 'flat' | 'smooth';
}

function specOf(value: unknown, name: string): JsonObject {
    if (!isObject(value)) throw new Error(`${name} needs an object of its inputs`);
    return value;
}

/** The [width, height] of each point of a loft: one number for every point, a number or a pair per point */
function radiiOf(radii: unknown, count: number): Array<[number, number]> {
    const pair = (value: unknown): [number, number] | undefined => {
        if (isNumber(value) && value >= 0) return [value, value];
        if (Array.isArray(value) && value.length === 2 && value.every((n) => isNumber(n) && n >= 0)) return [value[0] as number, value[1] as number];
        return undefined;
    };
    const one = pair(radii);
    if (one !== undefined && !Array.isArray(radii)) return Array.from({ length: count }, () => one);
    if (Array.isArray(radii) && radii.length === count) {
        const each = radii.map(pair);
        if (each.every((item) => item !== undefined)) return each as Array<[number, number]>;
    }
    throw new Error('loft needs radii as one number of 0 or more, or one per path point (a number, or [width, height])');
}

/**
 * A tube along a path: a ring of `sides` points at each point of `path`, at right angles to the path, its size the
 * point's radius (a number, or `[width, height]`: width sideways, height along the ring's up), joined by four-sided
 * faces. Rings keep their turn along the path (no twist), and up starts as +y, or +x for a path that starts along y. A
 * ring of radius 0 is one point, so a radius 0 at an end closes it to a tip; `caps` (true by default) closes an open
 * end with a face. Faces look outwards. Smooth by default.
 *
 * `loft({ path: [[x, y, z], ...], radii, sides?, caps?, shading? })`
 */
export function loft(input: unknown): CustomGeometry {
    const spec = specOf(input, 'loft');
    const path = spec['path'];
    if (!Array.isArray(path) || path.length < 2 || path.length > MAX_GENERATOR_POINTS || !path.every(isPoint)) {
        throw new Error(`loft needs path as 2 to ${MAX_GENERATOR_POINTS} points of [x, y, z]`);
    }
    const points = path as MeshPoint[];
    const radii = radiiOf(spec['radii'], points.length);
    const sides = sidesOf(spec, 'loft', DEFAULT_LOFT_SIDES);
    const caps = spec['caps'] ?? true;
    if (typeof caps !== 'boolean') throw new Error('loft takes caps as true or false');
    const shading = shadingOf(spec, 'loft', 'smooth');

    const tangents = points.map((point, i) => unit(sub(points[Math.min(i + 1, points.length - 1)] as MeshPoint, points[Math.max(i - 1, 0)] as MeshPoint)));
    if (tangents.some((tangent) => tangent === undefined)) throw new Error('loft needs a path whose neighbouring points differ');
    const along = tangents as MeshPoint[];
    const first = along[0] as MeshPoint;
    let up = unit(sub([0, 1, 0], scaled(first, dot([0, 1, 0], first)))) ?? (unit(sub([1, 0, 0], scaled(first, first[0]))) as MeshPoint);

    const built = new Builder();
    const rings: number[][] = [];
    points.forEach((point, i) => {
        const tangent = along[i] as MeshPoint;
        // Carry up along the path: take out its part along the new tangent, so rings do not twist
        up = unit(sub(up, scaled(tangent, dot(up, tangent)))) ?? up;
        const side = cross(tangent, up);
        const [width, height] = radii[i] as [number, number];
        if (width === 0 && height === 0) {
            const tip = built.vertex(point);
            rings.push(Array.from({ length: sides }, () => tip));
            return;
        }
        rings.push(
            Array.from({ length: sides }, (_, j) => {
                const angle = (2 * Math.PI * j) / sides;
                const [c, s] = [Math.cos(angle), Math.sin(angle)];
                return built.vertex([
                    point[0] + side[0] * width * c + up[0] * height * s,
                    point[1] + side[1] * width * c + up[1] * height * s,
                    point[2] + side[2] * width * c + up[2] * height * s
                ]);
            })
        );
    });
    for (let i = 0; i + 1 < rings.length; i += 1) {
        const [a, b] = [rings[i] as number[], rings[i + 1] as number[]];
        for (let j = 0; j < sides; j += 1) {
            const next = (j + 1) % sides;
            built.face([a[j] as number, b[j] as number, b[next] as number, a[next] as number]);
        }
    }
    if (caps) {
        // A ring goes round from side to up, which looks back along the path: the first cap as it is, the last turned
        built.cap(rings[0] as number[], points[0] as MeshPoint);
        built.cap([...(rings[rings.length - 1] as number[])].reverse(), points[points.length - 1] as MeshPoint);
    }
    return built.geometry('loft', shading);
}

/**
 * A shape turned about the y axis: each `[radius, y]` point of `profile` (bottom to top for faces that look outwards)
 * makes a ring of `sides` points, joined by four-sided faces. A point of radius 0 is one point on the axis, so a profile
 * that starts and ends on the axis is closed. `angle` (degrees, 360 by default) turns less than a full circle, leaving
 * the shape open at its two sides. Smooth by default.
 *
 * `revolve({ profile: [[radius, y], ...], sides?, angle?, shading? })`
 */
export function revolve(input: unknown): CustomGeometry {
    const spec = specOf(input, 'revolve');
    const profile = spec['profile'];
    const isProfilePoint = (point: unknown): point is [number, number] => Array.isArray(point) && point.length === 2 && point.every(isNumber) && (point[0] as number) >= 0;
    if (!Array.isArray(profile) || profile.length < 2 || profile.length > MAX_GENERATOR_POINTS || !profile.every(isProfilePoint)) {
        throw new Error(`revolve needs profile as 2 to ${MAX_GENERATOR_POINTS} points of [radius, y], radius 0 or more`);
    }
    const sides = sidesOf(spec, 'revolve', DEFAULT_REVOLVE_SIDES);
    const angle = spec['angle'] ?? 360;
    if (!isNumber(angle) || angle <= 0 || angle > 360) throw new Error('revolve takes angle in degrees, more than 0 and at most 360');
    const shading = shadingOf(spec, 'revolve', 'smooth');
    return turned(profile as Array<[number, number]>, sides, angle).geometry('revolve', shading);
}

/** The rings of a profile turned about y; a full turn closes round, a part turn adds the last ring */
function turned(profile: ReadonlyArray<readonly [number, number]>, sides: number, angle: number): Builder {
    const full = angle >= 360;
    const count = full ? sides : sides + 1;
    const built = new Builder();
    const rings = profile.map(([radius, y]) => {
        if (radius === 0) {
            const pole = built.vertex([0, y, 0]);
            return Array.from({ length: count }, () => pole);
        }
        return Array.from({ length: count }, (_, j) => {
            const turn = (((angle * j) / sides) * Math.PI) / 180;
            return built.vertex([radius * Math.cos(turn), y, -radius * Math.sin(turn)]);
        });
    });
    for (let i = 0; i + 1 < rings.length; i += 1) {
        const [a, b] = [rings[i] as number[], rings[i + 1] as number[]];
        for (let j = 0; j < sides; j += 1) {
            const next = full ? (j + 1) % sides : j + 1;
            built.face([a[j] as number, a[next] as number, b[next] as number, b[j] as number]);
        }
    }
    return built;
}

/**
 * Several custom geometries as one mesh, their vertices and faces one after another: a body, legs and a head lofted
 * apart and drawn as one model. Takes geometries as arguments or one list of them; the shading is the first's
 *
 * `combine(a, b, ...)` or `combine([a, b, ...])`
 */
export function combine(...inputs: unknown[]): CustomGeometry {
    const parts = inputs.length === 1 && Array.isArray(inputs[0]) ? (inputs[0] as unknown[]) : inputs;
    if (parts.length === 0) throw new Error('combine needs one custom geometry or more');
    const built = new Builder();
    let shading: 'flat' | 'smooth' | undefined;
    for (const part of parts) {
        const { vertices, faces, shading: own } = readCustomGeometry(part, 'combine');
        shading ??= own ?? 'flat';
        const offset = built.vertices.length;
        for (const point of vertices) built.vertex([...point]);
        for (const face of faces) built.face(face.map((index) => index + offset));
    }
    return built.geometry('combine', shading ?? 'flat');
}

/** The segments `customOf` makes a round primitive with when `segments` is not set: fewer than the renderer draws, so the mesh stays easy to pick */
export const CUSTOM_OF_SEGMENTS: Readonly<Record<string, number>> = { sphere: 16, cylinder: 16, cone: 16, torus: 24, capsule: 16 };

/**
 * A primitive `mesh` geometry (`{ kind: 'sphere', radius }` and the rest, the renderer's defaults for what it leaves
 * out) as a custom geometry of the same shape and place, so the editor and the other generators can work on it. Round
 * kinds take `segments` (3 to 64; fewer than the renderer's default when not set); a sphere has half as many rings as
 * segments. A box and a plane are flat-shaded, the round kinds smooth. A custom geometry comes back as it is
 *
 * `customOf(geometry)`
 */
export function customOf(input: unknown): CustomGeometry {
    const spec = specOf(input, 'customOf');
    const kind = spec['kind'];
    if (kind === 'custom') return readCustomGeometry(spec, 'customOf');
    if (!(PRIMITIVE_KINDS as readonly unknown[]).includes(kind)) throw new Error(`customOf takes the kinds ${PRIMITIVE_KINDS.join(', ')}`);
    const size = (name: string, fallback: number): number => {
        const value = spec[name];
        if (value === undefined) return fallback;
        if (!isNumber(value) || value < 0) throw new Error(`customOf needs ${name} as a number of 0 or more`);
        return value;
    };
    const rawSegments = spec['segments'];
    if (rawSegments !== undefined && (!Number.isInteger(rawSegments) || (rawSegments as number) < MIN_GENERATOR_SIDES || (rawSegments as number) > MAX_GENERATOR_SIDES)) {
        throw new Error(`customOf needs segments as a whole number from ${MIN_GENERATOR_SIDES} to ${MAX_GENERATOR_SIDES}`);
    }
    const segments = (rawSegments as number | undefined) ?? CUSTOM_OF_SEGMENTS[kind as string] ?? DEFAULT_REVOLVE_SIDES;
    switch (kind) {
        case 'box': {
            const [x, y, z] = [size('width', 1) / 2, size('height', 1) / 2, size('depth', 1) / 2];
            const built = new Builder();
            for (const point of [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]] as MeshPoint[]) built.vertex(point);
            for (const face of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]) built.face(face);
            return built.geometry('customOf', 'flat');
        }
        case 'plane': {
            const [x, y] = [size('width', 1) / 2, size('height', 1) / 2];
            const built = new Builder();
            for (const point of [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0]] as MeshPoint[]) built.vertex(point);
            built.face([0, 1, 2, 3]);
            return built.geometry('customOf', 'flat');
        }
        case 'sphere': {
            const radius = size('radius', 0.5);
            const rings = Math.max(2, Math.round(segments / 2));
            const profile = Array.from({ length: rings + 1 }, (_, i): [number, number] => {
                const polar = Math.PI - (Math.PI * i) / rings;
                return [i === 0 || i === rings ? 0 : radius * Math.sin(polar), radius * Math.cos(polar)];
            });
            return turned(profile, segments, 360).geometry('customOf', 'smooth');
        }
        case 'cylinder': {
            const radius = size('radius', 0.5);
            const [top, bottom, height] = [size('radiusTop', radius), size('radiusBottom', radius), size('height', 1)];
            return capped([[bottom, -height / 2], [top, height / 2]], segments);
        }
        case 'cone': {
            const height = size('height', 1);
            return capped([[size('radius', 0.5), -height / 2], [0, height / 2]], segments);
        }
        case 'capsule': {
            const radius = size('radius', 0.25);
            const half = size('height', 0.5) / 2;
            const quarter = Math.max(2, Math.round(segments / 4));
            const profile: Array<[number, number]> = [];
            for (let i = 0; i <= quarter; i += 1) {
                const turn = (Math.PI / 2) * (i / quarter);
                profile.push([i === 0 ? 0 : radius * Math.sin(turn), -half - radius * Math.cos(turn)]);
            }
            for (let i = quarter; i >= 0; i -= 1) {
                const turn = (Math.PI / 2) * (i / quarter);
                profile.push([i === 0 ? 0 : radius * Math.sin(turn), half + radius * Math.cos(turn)]);
            }
            return turned(profile, segments, 360).geometry('customOf', 'smooth');
        }
        default: {
            // torus: a ring of radius about z in the xy plane, as the renderer lays it, its tube a circle of `tube`
            const [radius, tube] = [size('radius', 0.4), size('tube', 0.1)];
            const around = Math.max(MIN_GENERATOR_SIDES, Math.round(segments / 3));
            const built = new Builder();
            for (let i = 0; i < segments; i += 1) {
                const u = (2 * Math.PI * i) / segments;
                for (let j = 0; j < around; j += 1) {
                    const v = (2 * Math.PI * j) / around;
                    const r = radius + tube * Math.cos(v);
                    built.vertex([r * Math.cos(u), r * Math.sin(u), tube * Math.sin(v)]);
                }
            }
            for (let i = 0; i < segments; i += 1) {
                for (let j = 0; j < around; j += 1) {
                    const [a, b] = [i * around, ((i + 1) % segments) * around];
                    const nj = (j + 1) % around;
                    built.face([a + j, b + j, b + nj, a + nj]);
                }
            }
            return built.geometry('customOf', 'smooth');
        }
    }
}

/** A profile turned about y and closed with a face at each end that is not a point */
function capped(profile: ReadonlyArray<readonly [number, number]>, segments: number): CustomGeometry {
    const built = turned(profile, segments, 360);
    const ring = (from: number): number[] => Array.from({ length: segments }, (_, j) => from + j);
    const bottom = profile[0] as readonly [number, number];
    const top = profile[profile.length - 1] as readonly [number, number];
    // Rings are laid out in profile order, `segments` vertices each (one for a point on the axis)
    const starts: number[] = [];
    let next = 0;
    for (const [radius] of profile) {
        starts.push(next);
        next += radius === 0 ? 1 : segments;
    }
    if (bottom[0] > 0) built.cap(ring(starts[0] as number).reverse(), [0, bottom[1], 0]);
    if (top[0] > 0) built.cap(ring(starts[starts.length - 1] as number), [0, top[1], 0]);
    return built.geometry('customOf', 'smooth');
}

/** A custom geometry's vertices, faces and shading, or a throw naming what is wrong (never a value) */
export function readCustomGeometry(value: unknown, name: string): CustomGeometry {
    if (!isObject(value) || value['kind'] !== 'custom') throw new Error(`${name} needs a custom geometry (customOf turns a primitive into one)`);
    const { vertices, faces, shading } = value;
    if (!Array.isArray(vertices) || !vertices.every(isPoint) || !Array.isArray(faces)) throw new Error(`${name} needs a custom geometry of vertices and faces`);
    for (const face of faces) {
        if (!Array.isArray(face) || face.length < 3 || !face.every((index) => Number.isInteger(index) && (index as number) >= 0 && (index as number) < vertices.length)) {
            throw new Error(`${name} needs faces of 3 or more vertex indices in range`);
        }
    }
    return { kind: 'custom', vertices: vertices as MeshPoint[], faces: faces as number[][], ...((shading === 'flat' || shading === 'smooth') && { shading }) };
}

/**
 * The logic function `mirror(geometry, axis?, weld?)`: the core `mirror` of a custom geometry, its axis (x by default)
 * and weld (`DEFAULT_MIRROR_WELD`) checked, refused past the limits
 */
export function mirrorGeometry(geometry: unknown, axis: unknown = 'x', weld: unknown = DEFAULT_MIRROR_WELD): CustomGeometry {
    const read = readCustomGeometry(geometry, 'mirror');
    if (!(MIRROR_AXES as readonly unknown[]).includes(axis)) throw new Error('mirror takes axis x, y or z');
    if (!isNumber(weld) || weld < 0) throw new Error('mirror takes weld as a distance of 0 or more');
    const whole = mirror(read, axis as MirrorAxis, weld);
    if (whole.vertices.length > MAX_EDIT_VERTICES || whole.faces.length > MAX_EDIT_FACES) {
        throw new Error(`mirror would make more than ${MAX_EDIT_VERTICES} vertices or ${MAX_EDIT_FACES} faces`);
    }
    return whole;
}

/** The mesh generators as logic functions, by the names expressions call them */
export const MESH_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => JsonValue>> = {
    loft: (input) => loft(input) as unknown as JsonValue,
    revolve: (input) => revolve(input) as unknown as JsonValue,
    mirror: (geometry, axis, weld) => mirrorGeometry(geometry, axis ?? 'x', weld ?? DEFAULT_MIRROR_WELD) as unknown as JsonValue,
    combine: (...inputs) => combine(...inputs) as unknown as JsonValue,
    customOf: (input) => customOf(input) as unknown as JsonValue
};

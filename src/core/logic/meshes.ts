import { MAX_EDIT_FACES, MAX_EDIT_VERTICES, MAX_FACE_SIDES, MAX_SKIN_BONES } from '../shape/types.js';
import { DEFAULT_MIRROR_WELD, MIRROR_AXES, mirror } from '../geometry/mirror.js';
import type { CustomGeometry, MeshPoint, MeshUv, MirrorAxis } from '../geometry/mirror.js';
import { SCULPT_BRUSHES, sculptDab, vertexNormals } from '../geometry/sculpt.js';
import type { SculptDab } from '../geometry/sculpt.js';
import { isPose, isSkin } from '../shape/validators.js';
import { hits, overlaps } from './overlap.js';
import { routeFunction } from './route.js';
import type { JsonObject, JsonValue } from '../types.js';

/**
 * Mesh generators (docs/design/stateui-mesh-editor.md, V5): pure code that makes a `mesh`'s `custom` geometry from a
 * few numbers, so an app, its logic or an agent builds a shape from parameters instead of writing every vertex. Each is
 * a built-in logic function (`{{ loft($.data.dog.body) }}`); a bad input throws with the reason, naming the input and
 * never its value. Every result is a `custom` geometry within the `polyMesh` limits, its numbers rounded to 4 decimals.
 * The generators give texture coordinates (`uvs`, V7): a ring repeats its first vertex at its end with u 1, the seam a
 * texture wraps round at. V7 adds sculpting, noise, the smooth merge of primitives and skeletons
 */

export type { CustomGeometry, MeshPoint, MeshUv, MirrorAxis } from '../geometry/mirror.js';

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

/**
 * A builder of vertices and faces: a face drops a vertex repeated next to itself, and is left out under three. The
 * geometry has texture coordinates only when every vertex was given one
 */
class Builder {
    readonly vertices: MeshPoint[] = [];
    readonly faces: number[][] = [];
    readonly uvs: MeshUv[] = [];
    private allUvs = true;

    vertex(point: MeshPoint, uv?: MeshUv): number {
        this.vertices.push(point);
        if (uv === undefined) this.allUvs = false;
        else this.uvs.push(uv);
        return this.vertices.length - 1;
    }

    face(indices: readonly number[]): void {
        const face: number[] = [];
        for (const index of indices) if (face[face.length - 1] !== index) face.push(index);
        while (face.length > 1 && face[0] === face[face.length - 1]) face.pop();
        if (face.length >= 3 && new Set(face).size === face.length) this.faces.push(face);
    }

    /** A cap over a ring, as one face, or a fan of triangles about its centre when the ring has more sides than a face may */
    cap(ring: readonly number[], centre: MeshPoint, uv?: MeshUv): void {
        if (new Set(ring).size < 3) return;
        if (ring.length <= MAX_FACE_SIDES) {
            this.face(ring);
            return;
        }
        const middle = this.vertex(centre, uv);
        ring.forEach((index, i) => this.face([middle, index, ring[(i + 1) % ring.length] as number]));
    }

    geometry(name: string, shading: 'flat' | 'smooth'): CustomGeometry {
        if (this.vertices.length > MAX_EDIT_VERTICES || this.faces.length > MAX_EDIT_FACES) {
            throw new Error(`${name} would make more than ${MAX_EDIT_VERTICES} vertices or ${MAX_EDIT_FACES} faces`);
        }
        const uvs = this.allUvs && this.vertices.length > 0 ? { uvs: this.uvs.map((uv) => uv.map(round) as MeshUv) } : {};
        return { kind: 'custom', vertices: this.vertices.map((point) => point.map(round) as MeshPoint), faces: this.faces, shading, ...uvs };
    }
}

/** The share of a path's length at each of its points, from 0 to 1 */
function lengthShares(points: ReadonlyArray<readonly number[]>): number[] {
    const totals = [0];
    for (let i = 1; i < points.length; i += 1) {
        const [a, b] = [points[i - 1] as readonly number[], points[i] as readonly number[]];
        totals.push((totals[i - 1] as number) + Math.hypot(...a.map((n, k) => n - (b[k] as number))));
    }
    const whole = totals[totals.length - 1] as number;
    return totals.map((total, i) => (whole > 0 ? total / whole : i / Math.max(1, points.length - 1)));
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

/** One direction for every point, or one per point; undefined where none is given */
function directionsOf(value: unknown, count: number): Array<MeshPoint | undefined> {
    if (value === undefined) return Array.from({ length: count }, () => undefined);
    if (isPoint(value)) return Array.from({ length: count }, () => value);
    if (Array.isArray(value) && value.length === count && value.every(isPoint)) return value as MeshPoint[];
    throw new Error('loft takes up as one [x, y, z], or one per path point');
}

/** One angle in degrees for every point, or one per point; 0 where none is given */
function twistsOf(value: unknown, count: number): number[] {
    if (value === undefined) return Array.from({ length: count }, () => 0);
    if (isNumber(value)) return Array.from({ length: count }, () => value);
    if (Array.isArray(value) && value.length === count && value.every(isNumber)) return value as number[];
    throw new Error('loft takes twist as one angle in degrees, or one per path point');
}

/**
 * A tube along a path: a ring of `sides` points at each point of `path`, at right angles to the path, its size the
 * point's radius (a number, or `[width, height]`: width sideways, height along the ring's up), joined by four-sided
 * faces. Rings keep their turn along the path, and up starts as +y, or +x for a path that starts along y. `up` (one
 * `[x, y, z]`, or one per point) sets the direction the height faces there, so an oval turns with the body; `twist`
 * (degrees, one or one per point) turns each ring about the path after that. A ring of radius 0 is one point, so a
 * radius 0 at an end closes it to a tip; `caps` (true by default) closes an open end with a face. Faces look
 * outwards. Smooth by default. Texture coordinates go round each ring (u, 0 to 1, the ring's first vertex repeated
 * with u 1) and along the path by its length (v, 0 to 1); a tip has u 0.5, and a cap takes its ring's. A list or a keyed
 * map of inputs makes one mesh of them all (`pieces`); an input with `mirror` (x, y or z) adds its mirror image.
 *
 * `loft({ path: [[x, y, z], ...], radii, up?, twist?, sides?, caps?, shading?, mirror? })`
 */
export function loft(input: unknown): CustomGeometry {
    if (Array.isArray(input) || (isObject(input) && input['path'] === undefined)) return pieces(input, 'loft', loftOne);
    return mirrored(loftOne(input), input, 'loft');
}

function loftOne(input: unknown): CustomGeometry {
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
    const ups = directionsOf(spec['up'], points.length);
    const twists = twistsOf(spec['twist'], points.length);

    const tangents = points.map((point, i) => unit(sub(points[Math.min(i + 1, points.length - 1)] as MeshPoint, points[Math.max(i - 1, 0)] as MeshPoint)));
    if (tangents.some((tangent) => tangent === undefined)) throw new Error('loft needs a path whose neighbouring points differ');
    const along = tangents as MeshPoint[];
    const first = along[0] as MeshPoint;
    let up = unit(sub([0, 1, 0], scaled(first, dot([0, 1, 0], first)))) ?? (unit(sub([1, 0, 0], scaled(first, first[0]))) as MeshPoint);

    const built = new Builder();
    const rings: number[][] = [];
    const shares = lengthShares(points);
    points.forEach((point, i) => {
        const v = shares[i] as number;
        const tangent = along[i] as MeshPoint;
        // Carry up along the path: take out its part along the new tangent, so rings do not twist
        up = unit(sub(up, scaled(tangent, dot(up, tangent)))) ?? up;
        const asked = ups[i];
        if (asked !== undefined) up = unit(sub(asked, scaled(tangent, dot(asked, tangent)))) ?? up;
        const turn = ((twists[i] as number) * Math.PI) / 180;
        const flat = cross(tangent, up);
        const ringUp: MeshPoint = turn === 0 ? up : sub(scaled(up, Math.cos(turn)), scaled(flat, Math.sin(turn)));
        const side = cross(tangent, ringUp);
        const [width, height] = radii[i] as [number, number];
        if (width === 0 && height === 0) {
            const tip = built.vertex(point, [0.5, v]);
            rings.push(Array.from({ length: sides + 1 }, () => tip));
            return;
        }
        // A ring has a seam: its last vertex is its first again, with u 1, so a texture wraps round without smearing back
        rings.push(
            Array.from({ length: sides + 1 }, (_, j) => {
                const angle = (2 * Math.PI * (j % sides)) / sides;
                const [c, s] = [Math.cos(angle), Math.sin(angle)];
                return built.vertex(
                    [
                        point[0] + side[0] * width * c + ringUp[0] * height * s,
                        point[1] + side[1] * width * c + ringUp[1] * height * s,
                        point[2] + side[2] * width * c + ringUp[2] * height * s
                    ],
                    [j / sides, v]
                );
            })
        );
    });
    for (let i = 0; i + 1 < rings.length; i += 1) {
        const [a, b] = [rings[i] as number[], rings[i + 1] as number[]];
        for (let j = 0; j < sides; j += 1) built.face([a[j] as number, b[j] as number, b[j + 1] as number, a[j + 1] as number]);
    }
    if (caps) {
        // A ring goes round from side to up, which looks back along the path: the first cap as it is, the last turned.
        // A cap takes the ring's vertices, and with them their texture coordinates
        built.cap((rings[0] as number[]).slice(0, sides), points[0] as MeshPoint, [0.5, 0]);
        built.cap((rings[rings.length - 1] as number[]).slice(0, sides).reverse(), points[points.length - 1] as MeshPoint, [0.5, 1]);
    }
    return built.geometry('loft', shading);
}

/**
 * A shape turned about the y axis: each `[radius, y]` point of `profile` (bottom to top for faces that look outwards)
 * makes a ring of `sides` points, joined by four-sided faces. A point of radius 0 is one point on the axis, so a profile
 * that starts and ends on the axis is closed. `angle` (degrees, 360 by default) turns less than a full circle, leaving
 * the shape open at its two sides. Smooth by default. Texture coordinates go round the turn (u) and up the profile by
 * its length (v); a point on the axis has u 0.5.
 *
 * A list or a keyed map of inputs makes one mesh of them all; an input with `mirror` (x, y or z) adds its mirror image.
 *
 * `revolve({ profile: [[radius, y], ...], sides?, angle?, shading?, mirror? })`
 */
export function revolve(input: unknown): CustomGeometry {
    if (Array.isArray(input) || (isObject(input) && input['profile'] === undefined)) return pieces(input, 'revolve', revolveOne);
    return mirrored(revolveOne(input), input, 'revolve');
}

function revolveOne(input: unknown): CustomGeometry {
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

/**
 * The rings of a profile turned about y, `sides + 1` vertices each: a full turn's last vertex is its first again (the
 * texture seam). u goes round from 0 to 1, v up the profile by its length; a point on the axis is one vertex, u 0.5
 */
function turned(profile: ReadonlyArray<readonly [number, number]>, sides: number, angle: number): Builder {
    const full = angle >= 360;
    const built = new Builder();
    const shares = lengthShares(profile);
    const rings = profile.map(([radius, y], i) => {
        const v = shares[i] as number;
        if (radius === 0) {
            const pole = built.vertex([0, y, 0], [0.5, v]);
            return Array.from({ length: sides + 1 }, () => pole);
        }
        return Array.from({ length: sides + 1 }, (_, j) => {
            const turn = (((angle * (full ? j % sides : j)) / sides) * Math.PI) / 180;
            return built.vertex([radius * Math.cos(turn), y, -radius * Math.sin(turn)], [j / sides, v]);
        });
    });
    for (let i = 0; i + 1 < rings.length; i += 1) {
        const [a, b] = [rings[i] as number[], rings[i + 1] as number[]];
        for (let j = 0; j < sides; j += 1) built.face([a[j] as number, a[j + 1] as number, b[j + 1] as number, b[j] as number]);
    }
    return built;
}

/** The geometry, with its mirror image added when the input names a `mirror` axis */
function mirrored(geometry: CustomGeometry, input: unknown, name: string): CustomGeometry {
    const axis = isObject(input) ? input['mirror'] : undefined;
    if (axis === undefined) return geometry;
    if (!(MIRROR_AXES as readonly unknown[]).includes(axis)) throw new Error(`${name} takes mirror as x, y or z`);
    return mirrorGeometry(geometry, axis);
}

/**
 * One mesh of a list or a keyed map of a generator's inputs: each made (and mirrored when it says so), then combined.
 * A keyed map keeps the parameters of a model's pieces by name in data (`$.data.dog.pieces.body`)
 */
function pieces(input: unknown, name: string, make: (spec: unknown) => CustomGeometry): CustomGeometry {
    const list = Array.isArray(input) ? input : Object.values(input as JsonObject);
    if (list.length === 0) throw new Error(`${name} needs an object of its inputs, or a list or keyed map of them`);
    return combine(list.map((spec) => mirrored(make(spec), spec, name)));
}

/**
 * Several custom geometries as one mesh, their vertices and faces one after another: a body, legs and a head lofted
 * apart and drawn as one model. Takes geometries as arguments or one list of them; the shading is the first's. The
 * result has texture coordinates only when every geometry has them
 *
 * `combine(a, b, ...)` or `combine([a, b, ...])`
 */
export function combine(...inputs: unknown[]): CustomGeometry {
    const parts = inputs.length === 1 && Array.isArray(inputs[0]) ? (inputs[0] as unknown[]) : inputs;
    if (parts.length === 0) throw new Error('combine needs one custom geometry or more');
    const built = new Builder();
    let shading: 'flat' | 'smooth' | undefined;
    for (const part of parts) {
        const { vertices, faces, shading: own, uvs } = readCustomGeometry(part, 'combine');
        shading ??= own ?? 'flat';
        const offset = built.vertices.length;
        vertices.forEach((point, i) => built.vertex([...point], uvs?.[i]));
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
 * segments. A box and a plane are flat-shaded, the round kinds smooth. Each has texture coordinates: the round kinds
 * by their turn and profile (a torus round its ring and its tube), a plane by its corners, and a box, whose corners are
 * shared, by a projection. A custom geometry comes back as it is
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
            // Corners are shared, so the texture is a projection: v by height, u by x and z together, so no side is a line
            const [w, d] = [Math.max(x, 1e-9), Math.max(z, 1e-9)];
            for (const point of [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]] as MeshPoint[]) {
                built.vertex(point, [0.5 + (point[0] / w + point[2] / d) / 4, point[1] > 0 ? 1 : 0]);
            }
            for (const face of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]) built.face(face);
            return built.geometry('customOf', 'flat');
        }
        case 'plane': {
            const [x, y] = [size('width', 1) / 2, size('height', 1) / 2];
            const built = new Builder();
            for (const point of [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0]] as MeshPoint[]) built.vertex(point, [point[0] > 0 ? 1 : 0, point[1] > 0 ? 1 : 0]);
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
            // A grid of (segments + 1) by (around + 1): the last row and column repeat the first, the texture's seams
            for (let i = 0; i <= segments; i += 1) {
                const u = (2 * Math.PI * (i % segments)) / segments;
                for (let j = 0; j <= around; j += 1) {
                    const v = (2 * Math.PI * (j % around)) / around;
                    const r = radius + tube * Math.cos(v);
                    built.vertex([r * Math.cos(u), r * Math.sin(u), tube * Math.sin(v)], [i / segments, j / around]);
                }
            }
            for (let i = 0; i < segments; i += 1) {
                for (let j = 0; j < around; j += 1) {
                    const [a, b] = [i * (around + 1), (i + 1) * (around + 1)];
                    built.face([a + j, b + j, b + j + 1, a + j + 1]);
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
    // Rings are laid out in profile order, `segments + 1` vertices each (one for a point on the axis); a cap takes the
    // ring's first `segments`, leaving out the seam's repeat
    const starts: number[] = [];
    let next = 0;
    for (const [radius] of profile) {
        starts.push(next);
        next += radius === 0 ? 1 : segments + 1;
    }
    if (bottom[0] > 0) built.cap(ring(starts[0] as number).reverse(), [0, bottom[1], 0]);
    if (top[0] > 0) built.cap(ring(starts[starts.length - 1] as number), [0, top[1], 0]);
    return built.geometry('customOf', 'smooth');
}

/** A custom geometry's vertices, faces and shading, or a throw naming what is wrong (never a value) */
export function readCustomGeometry(value: unknown, name: string): CustomGeometry {
    if (!isObject(value) || value['kind'] !== 'custom') throw new Error(`${name} needs a custom geometry (customOf turns a primitive into one)`);
    const { vertices, faces, shading, uvs } = value;
    if (!Array.isArray(vertices) || !vertices.every(isPoint) || !Array.isArray(faces)) throw new Error(`${name} needs a custom geometry of vertices and faces`);
    const isUv = (uv: unknown): boolean => Array.isArray(uv) && uv.length === 2 && uv.every(isNumber);
    if (uvs !== undefined && (!Array.isArray(uvs) || uvs.length !== vertices.length || !uvs.every(isUv))) {
        throw new Error(`${name} needs uvs as one [u, v] for each vertex`);
    }
    for (const face of faces) {
        if (!Array.isArray(face) || face.length < 3 || !face.every((index) => Number.isInteger(index) && (index as number) >= 0 && (index as number) < vertices.length)) {
            throw new Error(`${name} needs faces of 3 or more vertex indices in range`);
        }
    }
    return {
        kind: 'custom',
        vertices: vertices as MeshPoint[],
        faces: faces as number[][],
        ...((shading === 'flat' || shading === 'smooth') && { shading }),
        ...(uvs !== undefined && { uvs: uvs as MeshUv[] })
    };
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

/** The most points `scatter` places: a record of each is kept in data */
export const MAX_SCATTER_POINTS = 2000;

/** A random number from 0 to 1 of a seed: the same seed gives the same numbers (mulberry32) */
function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The rotation in degrees (three.js's XYZ order) that turns +y to `normal` and then `spin` radians about it */
function rotationTo(normal: MeshPoint, spin: number): MeshPoint {
    // The quaternion from +y to the normal, then the spin about the normal
    const [x, y, z] = normal;
    let q: [number, number, number, number] = y < -0.999999 ? [1, 0, 0, 0] : (() => {
        const w = 1 + y;
        const length = Math.hypot(z, 0, -x, w);
        return [z / length, 0, -x / length, w / length];
    })();
    const [sh, ch] = [Math.sin(spin / 2), Math.cos(spin / 2)];
    const r: [number, number, number, number] = [x * sh, y * sh, z * sh, ch];
    q = [
        r[3] * q[0] + r[0] * q[3] + r[1] * q[2] - r[2] * q[1],
        r[3] * q[1] - r[0] * q[2] + r[1] * q[3] + r[2] * q[0],
        r[3] * q[2] + r[0] * q[1] - r[1] * q[0] + r[2] * q[3],
        r[3] * q[3] - r[0] * q[0] - r[1] * q[1] - r[2] * q[2]
    ];
    const [qx, qy, qz, qw] = q;
    const m11 = 1 - 2 * (qy * qy + qz * qz);
    const m12 = 2 * (qx * qy - qz * qw);
    const m13 = 2 * (qx * qz + qy * qw);
    const m22 = 1 - 2 * (qx * qx + qz * qz);
    const m23 = 2 * (qy * qz - qx * qw);
    const m32 = 2 * (qy * qz + qx * qw);
    const m33 = 1 - 2 * (qx * qx + qy * qy);
    const ry = Math.asin(Math.max(-1, Math.min(1, m13)));
    const [rx, rz] = Math.abs(m13) < 0.9999999 ? [Math.atan2(-m23, m33), Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), 0];
    const degrees = (radians: number): number => {
        const value = Math.round(((radians * 180) / Math.PI) * 100) / 100;
        return Object.is(value, -0) ? 0 : value;
    };
    return [degrees(rx), degrees(ry), degrees(rz)];
}

/**
 * `count` points on the surface of a custom geometry, spread by area and fixed by `seed` (0 by default), each
 * `{ at, rotation }`: where it is in the geometry's own space and the rotation in degrees that stands a copy's +y on
 * the surface, turned at random about it. A `repeat3d` in the same place as the mesh draws a small shape at each
 * (`"<-position": "$row.at"`, `"<-rotation": "$row.rotation"`): curls, fur or leaves.
 *
 * `scatter(geometry, count, seed?)`
 */
export function scatter(geometry: unknown, count: unknown, seed: unknown = 0): Array<{ at: MeshPoint; rotation: MeshPoint }> {
    const { vertices, faces } = readCustomGeometry(geometry, 'scatter');
    if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > MAX_SCATTER_POINTS) {
        throw new Error(`scatter needs count as a whole number from 1 to ${MAX_SCATTER_POINTS}`);
    }
    if (!isNumber(seed)) throw new Error('scatter takes seed as a number');
    // Each face as a fan of triangles, with its area and normal
    const triangles: Array<{ a: MeshPoint; b: MeshPoint; c: MeshPoint; normal: MeshPoint; area: number }> = [];
    for (const face of faces) {
        for (let k = 1; k + 1 < face.length; k += 1) {
            const [a, b, c] = [vertices[face[0] as number], vertices[face[k] as number], vertices[face[k + 1] as number]] as MeshPoint[];
            const normal = cross(sub(b as MeshPoint, a as MeshPoint), sub(c as MeshPoint, a as MeshPoint));
            const area = Math.hypot(...normal) / 2;
            const direction = unit(normal);
            if (area > 0 && direction !== undefined) triangles.push({ a: a as MeshPoint, b: b as MeshPoint, c: c as MeshPoint, normal: direction, area });
        }
    }
    if (triangles.length === 0) throw new Error('scatter needs a geometry with a surface');
    const total = triangles.reduce((sum, triangle) => sum + triangle.area, 0);
    const random = seeded(Math.floor(seed * 1000));
    return Array.from({ length: count as number }, () => {
        let pick = random() * total;
        const triangle = triangles.find((item) => (pick -= item.area) <= 0) ?? (triangles[triangles.length - 1] as (typeof triangles)[number]);
        let [u, v] = [random(), random()];
        if (u + v > 1) [u, v] = [1 - u, 1 - v];
        const { a, b, c } = triangle;
        const at = [0, 1, 2].map((k) => round((a[k] as number) + ((b[k] as number) - (a[k] as number)) * u + ((c[k] as number) - (a[k] as number)) * v)) as MeshPoint;
        return { at, rotation: rotationTo(triangle.normal, random() * 2 * Math.PI) };
    });
}

/** The most dabs one `sculpt` call takes */
export const MAX_SCULPT_DABS = 256;
/** The most pieces one `blend` joins */
export const MAX_BLEND_PIECES = 64;
/** The kinds of a `blend` piece */
export const BLEND_KINDS = ['sphere', 'box', 'capsule'] as const;
/** The most `reach` iterations, and the number it takes when none is given */
export const MAX_REACH_ITERATIONS = 64;
export const DEFAULT_REACH_ITERATIONS = 16;

function dabOf(value: unknown): SculptDab {
    if (!isObject(value)) throw new Error('sculpt needs a dab as { at, radius, amount, brush }, or a list of them');
    const { at, radius, amount, brush } = value;
    if (!isPoint(at)) throw new Error('sculpt needs a dab\'s at as [x, y, z]');
    if (!isNumber(radius) || radius <= 0) throw new Error('sculpt needs a dab\'s radius as a number more than 0');
    if (!isNumber(amount)) throw new Error('sculpt needs a dab\'s amount as a number');
    if (!(SCULPT_BRUSHES as readonly unknown[]).includes(brush)) throw new Error(`sculpt takes a dab's brush as ${SCULPT_BRUSHES.join(', ')}`);
    return { at, radius, amount, brush: brush as SculptDab['brush'] };
}

/**
 * A custom geometry after one dab of a sculpt brush or a list of them (at most `MAX_SCULPT_DABS`), one after another:
 * `raise` and `lower` move the vertices within `radius` of `at` along their normal, `smooth` evens them out and `pinch`
 * draws them in, by `amount` times a falloff that is 1 at `at` and 0 at `radius` (V7). Faces and texture coordinates
 * stay as they are
 *
 * `sculpt(geometry, { at: [x, y, z], radius, amount, brush })` or `sculpt(geometry, [dab, ...])`
 */
export function sculpt(geometry: unknown, dabs: unknown): CustomGeometry {
    let shape: CustomGeometry = readCustomGeometry(geometry, 'sculpt');
    const list = Array.isArray(dabs) ? dabs : [dabs];
    if (list.length === 0 || list.length > MAX_SCULPT_DABS) throw new Error(`sculpt needs 1 to ${MAX_SCULPT_DABS} dabs`);
    for (const dab of list.map(dabOf)) shape = sculptDab(shape, dab);
    return shape;
}

/** A number from -1 to 1 for each corner of a unit lattice, fixed by the seed */
function latticeValue(x: number, y: number, z: number, seed: number): number {
    let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ Math.imul(seed, 0x27d4eb2d);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    h ^= h >>> 15;
    return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth value noise in 3D: from -1 to 1, the lattice values blended with a smoothstep */
function valueNoise(point: MeshPoint, seed: number): number {
    const cell = point.map(Math.floor) as MeshPoint;
    const [fx, fy, fz] = point.map((n, k) => n - (cell[k] as number)).map((t) => t * t * (3 - 2 * t)) as MeshPoint;
    const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
    const at = (dx: number, dy: number, dz: number): number => latticeValue(cell[0] + dx, cell[1] + dy, cell[2] + dz, seed);
    return lerp(
        lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy),
        lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy),
        fz
    );
}

/**
 * A custom geometry with each vertex moved along its normal by `amount` times a smooth noise of its place, from -1 to 1:
 * bumpy skin, rough stone or bark (V7). `scale` (0.5 by default) is the size of a bump; `seed` (0 by default) fixes the
 * noise, so the same inputs give the same mesh. Vertices at the same place (a texture seam) move together
 *
 * `displace(geometry, amount, scale?, seed?)`
 */
export function displace(geometry: unknown, amount: unknown, scale: unknown = 0.5, seed: unknown = 0): CustomGeometry {
    const read = readCustomGeometry(geometry, 'displace');
    if (!isNumber(amount)) throw new Error('displace needs amount as a number');
    if (!isNumber(scale) || scale <= 0) throw new Error('displace takes scale as a number more than 0');
    if (!isNumber(seed)) throw new Error('displace takes seed as a number');
    const normals = vertexNormals(read.vertices, read.faces);
    const key = Math.floor(seed * 1000) | 0;
    const vertices = read.vertices.map((point, i): MeshPoint => {
        const k = amount * valueNoise(scaled(point, 1 / scale), key);
        const normal = normals[i] as MeshPoint;
        return [round(point[0] + normal[0] * k), round(point[1] + normal[1] * k), round(point[2] + normal[2] * k)];
    });
    return { ...read, vertices, faces: read.faces.map((face) => [...face]) };
}

/** One `blend` piece, read: its signed distance and its box */
interface BlendPiece {
    distance(point: MeshPoint): number;
    readonly low: MeshPoint;
    readonly high: MeshPoint;
}

function blendPieceOf(value: unknown): BlendPiece {
    if (!isObject(value) || !(BLEND_KINDS as readonly unknown[]).includes(value['kind'])) throw new Error(`blend needs each piece as { kind, at } with kind ${BLEND_KINDS.join(', ')}`);
    const at = value['at'];
    if (!isPoint(at)) throw new Error('blend needs a piece\'s at as [x, y, z]');
    const positive = (name: string, fallback: number): number => {
        const n = value[name] ?? fallback;
        if (!isNumber(n) || n <= 0) throw new Error(`blend needs a piece's ${name} as a number more than 0`);
        return n;
    };
    switch (value['kind']) {
        case 'sphere': {
            const radius = positive('radius', 0.5);
            return { distance: (p) => Math.hypot(...sub(p, at)) - radius, low: at.map((n) => n - radius) as MeshPoint, high: at.map((n) => n + radius) as MeshPoint };
        }
        case 'box': {
            const size = value['size'] ?? [1, 1, 1];
            if (!isPoint(size) || !size.every((n) => n > 0)) throw new Error('blend needs a box piece\'s size as [width, height, depth], each more than 0');
            const half = scaled(size, 0.5);
            return {
                distance: (p) => {
                    const q = sub(p, at).map((n, k) => Math.abs(n) - (half[k] as number)) as MeshPoint;
                    return Math.hypot(...q.map((n) => Math.max(n, 0))) + Math.min(Math.max(q[0], q[1], q[2]), 0);
                },
                low: sub(at, half),
                high: at.map((n, k) => n + (half[k] as number)) as MeshPoint
            };
        }
        default: {
            const radius = positive('radius', 0.25);
            const to = value['to'] ?? at;
            if (!isPoint(to)) throw new Error('blend needs a capsule piece\'s to as [x, y, z]');
            const line = sub(to, at);
            const length2 = dot(line, line);
            return {
                distance: (p) => {
                    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, at), line) / length2));
                    return Math.hypot(...sub(p, [at[0] + line[0] * t, at[1] + line[1] * t, at[2] + line[2] * t])) - radius;
                },
                low: at.map((n, k) => Math.min(n, to[k] as number) - radius) as MeshPoint,
                high: at.map((n, k) => Math.max(n, to[k] as number) + radius) as MeshPoint
            };
        }
    }
}

/** The smooth union of two signed distances (polynomial smooth minimum); k 0 is the plain union */
function smoothMin(a: number, b: number, k: number): number {
    if (k <= 0) return Math.min(a, b);
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}

/** The cells a blend's grid starts with along its longest side, before it coarsens to fit the limits */
const BLEND_CELLS = 24;

/**
 * One closed mesh of spheres, boxes and capsules melted together where they meet, as clay or a cartoon body: the
 * smooth merge (V7). Each piece is `{ kind: 'sphere', at, radius? }`, `{ kind: 'box', at, size? }` or
 * `{ kind: 'capsule', at, to?, radius? }`, at most `MAX_BLEND_PIECES` in a list or a keyed map; `smooth` (0.2 by default)
 * is how far apart pieces start to melt together, 0 a plain union. The surface is found on a grid of cubes (`cell`, by
 * default a 24th of the longest side), made coarser until the mesh fits the polyMesh limits: four-sided faces looking
 * outwards, smooth shaded
 *
 * `blend(pieces, { smooth?, cell? })`
 */
export function blend(input: unknown, options: unknown = {}): CustomGeometry {
    const list = Array.isArray(input) ? input : isObject(input) ? Object.values(input) : undefined;
    if (list === undefined || list.length === 0 || list.length > MAX_BLEND_PIECES) throw new Error(`blend needs 1 to ${MAX_BLEND_PIECES} pieces in a list or a keyed map`);
    const pieces = list.map(blendPieceOf);
    if (!isObject(options)) throw new Error('blend takes options as { smooth?, cell? }');
    const smooth = options['smooth'] ?? 0.2;
    if (!isNumber(smooth) || smooth < 0) throw new Error('blend takes smooth as a number of 0 or more');
    const low = [0, 1, 2].map((k) => Math.min(...pieces.map((piece) => piece.low[k] as number)) - smooth) as MeshPoint;
    const high = [0, 1, 2].map((k) => Math.max(...pieces.map((piece) => piece.high[k] as number)) + smooth) as MeshPoint;
    const longest = Math.max(...sub(high, low));
    const asked = options['cell'] ?? longest / BLEND_CELLS;
    if (!isNumber(asked) || asked <= 0) throw new Error('blend takes cell as a number more than 0');
    const distance = (p: MeshPoint): number => pieces.reduce((d, piece, i) => (i === 0 ? piece.distance(p) : smoothMin(d, piece.distance(p), smooth)), 0);
    // A cell no finer than a 64th of the longest side keeps the grid small; coarser each time the mesh would not fit
    let cell = Math.max(asked, longest / 64);
    for (let attempt = 0; attempt < 24; attempt += 1, cell *= 1.25) {
        const mesh = surfaceNets(distance, low, high, cell);
        if (mesh !== undefined) return mesh.geometry('blend', 'smooth');
    }
    throw new Error(`blend could not fit the surface within ${MAX_EDIT_VERTICES} vertices and ${MAX_EDIT_FACES} faces`);
}

/**
 * A point near the surface where a signed distance is 0 moved onto it: a few steps down the distance's gradient (taken
 * over a tenth of a cell), each step at most half a cell, so a vertex stays by its cube and the mesh does not fold
 */
function onSurface(distance: (p: MeshPoint) => number, point: MeshPoint, cell: number): MeshPoint {
    const h = cell / 10;
    let p = point;
    for (let step = 0; step < 3; step += 1) {
        const d = distance(p);
        const gradient = [0, 1, 2].map((axis) => {
            const ahead = [...p] as MeshPoint;
            const behind = [...p] as MeshPoint;
            ahead[axis] = (ahead[axis] as number) + h;
            behind[axis] = (behind[axis] as number) - h;
            return (distance(ahead) - distance(behind)) / (2 * h);
        }) as MeshPoint;
        const length = gradient[0] * gradient[0] + gradient[1] * gradient[1] + gradient[2] * gradient[2];
        if (length < 1e-12) break;
        const scale = d / length;
        const move = gradient.map((g) => g * scale) as MeshPoint;
        const size = Math.hypot(...move);
        const fit = size > cell / 2 ? cell / 2 / size : 1;
        p = [p[0] - move[0] * fit, p[1] - move[1] * fit, p[2] - move[2] * fit];
        if (Math.abs(d) < cell * 1e-4) break;
    }
    return p;
}

/**
 * The surface where a signed distance is 0, by naive surface nets on a grid of `cell` cubes over the box padded by one
 * cell: a vertex in each cube the surface crosses, at the mean of the crossings on its edges moved onto the surface
 * (`onSurface`), and a four-sided face for
 * each grid edge the surface crosses, joining the four cubes about it. Undefined when it would pass the polyMesh limits
 */
function surfaceNets(distance: (p: MeshPoint) => number, low: MeshPoint, high: MeshPoint, cell: number): Builder | undefined {
    const origin = low.map((n) => n - cell) as MeshPoint;
    const [nx, ny, nz] = [0, 1, 2].map((k) => Math.ceil(((high[k] as number) - (low[k] as number)) / cell) + 3) as MeshPoint;
    const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
    const values = new Float64Array(nx * ny * nz);
    for (let k = 0; k < nz; k += 1) {
        for (let j = 0; j < ny; j += 1) {
            for (let i = 0; i < nx; i += 1) values[at(i, j, k)] = distance([origin[0] + i * cell, origin[1] + j * cell, origin[2] + k * cell]);
        }
    }
    const built = new Builder();
    const vertexAt = new Map<number, number>();
    const corners: MeshPoint[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;
    for (let k = 0; k + 1 < nz; k += 1) {
        for (let j = 0; j + 1 < ny; j += 1) {
            for (let i = 0; i + 1 < nx; i += 1) {
                const d = corners.map(([a, b, c]) => values[at(i + a, j + b, k + c)] as number);
                if (d.every((n) => n < 0) || d.every((n) => n >= 0)) continue;
                const sum: MeshPoint = [0, 0, 0];
                let count = 0;
                for (const [p, q] of edges) {
                    const [dp, dq] = [d[p] as number, d[q] as number];
                    if (dp < 0 === dq < 0) continue;
                    const t = dp / (dp - dq);
                    const [cp, cq] = [corners[p] as MeshPoint, corners[q] as MeshPoint];
                    for (let axis = 0; axis < 3; axis += 1) sum[axis] = (sum[axis] as number) + (cp[axis] as number) + ((cq[axis] as number) - (cp[axis] as number)) * t;
                    count += 1;
                }
                if (built.vertices.length >= MAX_EDIT_VERTICES) return undefined;
                const mean: MeshPoint = [origin[0] + (i + sum[0] / count) * cell, origin[1] + (j + sum[1] / count) * cell, origin[2] + (k + sum[2] / count) * cell];
                vertexAt.set(at(i, j, k), built.vertex(onSurface(distance, mean, cell)));
            }
        }
    }
    const cube = (i: number, j: number, k: number): number => vertexAt.get(at(i, j, k)) as number;
    for (let k = 1; k + 1 < nz; k += 1) {
        for (let j = 1; j + 1 < ny; j += 1) {
            for (let i = 1; i + 1 < nx; i += 1) {
                const inside = (values[at(i, j, k)] as number) < 0;
                // Each edge from this grid point to the next along x, y and z; the face's corners go round so that it
                // looks along the edge when this point is inside, against it when outside
                const quads: Array<[boolean, number[]]> = [
                    [inside !== (values[at(i + 1, j, k)] as number) < 0, [cube(i, j - 1, k - 1), cube(i, j, k - 1), cube(i, j, k), cube(i, j - 1, k)]],
                    [inside !== (values[at(i, j + 1, k)] as number) < 0, [cube(i - 1, j, k - 1), cube(i - 1, j, k), cube(i, j, k), cube(i, j, k - 1)]],
                    [inside !== (values[at(i, j, k + 1)] as number) < 0, [cube(i - 1, j - 1, k), cube(i, j - 1, k), cube(i, j, k), cube(i - 1, j, k)]]
                ];
                for (const [crosses, quad] of quads) {
                    if (!crosses) continue;
                    if (built.faces.length >= MAX_EDIT_FACES) return undefined;
                    built.face(inside ? quad : [...quad].reverse());
                }
            }
        }
    }
    return built;
}

/** A 3 by 3 rotation, row by row */
type Rotation = [number, number, number, number, number, number, number, number, number];

const IDENTITY: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function multiply(a: Rotation, b: Rotation): Rotation {
    const out = [0, 0, 0, 0, 0, 0, 0, 0, 0] as Rotation;
    for (let r = 0; r < 3; r += 1) {
        for (let c = 0; c < 3; c += 1) out[r * 3 + c] = (a[r * 3] as number) * (b[c] as number) + (a[r * 3 + 1] as number) * (b[3 + c] as number) + (a[r * 3 + 2] as number) * (b[6 + c] as number);
    }
    return out;
}

const transpose = (m: Rotation): Rotation => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const apply = (m: Rotation, p: MeshPoint): MeshPoint => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2]];

/** The rotation of Euler angles in degrees, XYZ order as three.js applies it: Rx × Ry × Rz */
function fromEuler([x, y, z]: MeshPoint): Rotation {
    const [a, b, c] = [x, y, z].map((d) => (d * Math.PI) / 180) as MeshPoint;
    const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
    return [cb * cc, -cb * sc, sb, ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb, sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb];
}

/** The Euler angles in degrees (XYZ order) of a rotation, to 2 decimals */
function toEuler(m: Rotation): MeshPoint {
    return toEulerExact(m).map((degrees) => {
        const value = Math.round(degrees * 100) / 100;
        return Object.is(value, -0) ? 0 : value;
    }) as MeshPoint;
}

/** The rotation about a unit axis by an angle in radians (Rodrigues) */
function aboutAxis([x, y, z]: MeshPoint, angle: number): Rotation {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const t = 1 - c;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

/** A skeleton's bone: its parent and its rest head and tail in model space */
export interface SkinBone {
    readonly parent?: string;
    readonly head: MeshPoint;
    readonly tail: MeshPoint;
}

/** A skeleton: bones by name */
export interface Skin {
    readonly bones: Readonly<Record<string, SkinBone>>;
}

/** A bone's posed head and tail in model space */
export interface PosedBone {
    readonly head: MeshPoint;
    readonly tail: MeshPoint;
}

function skinOf(value: unknown, name: string): Skin {
    if (!isSkin(value as JsonValue)) {
        throw new Error(`${name} needs a skin as { bones } of 1 to ${MAX_SKIN_BONES} bones, each { parent?, head, tail }, every parent a bone and no cycles`);
    }
    return value as unknown as Skin;
}

function poseOf(value: unknown, name: string): Readonly<Record<string, MeshPoint>> {
    if (value === undefined) return {};
    if (!isPose(value as JsonValue)) throw new Error(`${name} needs a pose as bone names, each [rx, ry, rz] in degrees`);
    return value as Readonly<Record<string, MeshPoint>>;
}

/** Each bone's world rotation and the place of its head, its parents first */
function worldOf(skin: Skin, pose: Readonly<Record<string, MeshPoint>>): Map<string, { rotation: Rotation; head: MeshPoint }> {
    const world = new Map<string, { rotation: Rotation; head: MeshPoint }>();
    const place = (name: string): { rotation: Rotation; head: MeshPoint } => {
        const known = world.get(name);
        if (known !== undefined) return known;
        const bone = skin.bones[name] as SkinBone;
        const own = pose[name] === undefined ? IDENTITY : fromEuler(pose[name] as MeshPoint);
        let result: { rotation: Rotation; head: MeshPoint };
        if (bone.parent === undefined) result = { rotation: own, head: [...bone.head] };
        else {
            const parent = place(bone.parent);
            const offset = apply(parent.rotation, sub(bone.head, (skin.bones[bone.parent] as SkinBone).head));
            result = { rotation: multiply(parent.rotation, own), head: [parent.head[0] + offset[0], parent.head[1] + offset[1], parent.head[2] + offset[2]] };
        }
        world.set(name, result);
        return result;
    };
    for (const name of Object.keys(skin.bones)) place(name);
    return world;
}

/**
 * Each bone's posed head and tail in model space (V7). The convention, which the renderer's skinning follows too: a
 * skin's bones are at rest with no rotation of their own, placed by their heads, each pointing from head to tail; a
 * bone's world transform is its parent's world transform × translate(its rest head − its parent's rest head) ×
 * rotation(its pose's Euler angles in degrees, XYZ order as three.js applies them: Rx × Ry × Rz), and a root's is
 * translate(its rest head) × rotation(its pose). So a pose turns a bone, and every bone below it, about the bone's head,
 * in its parent's posed frame. The posed head is the world transform of the origin, the tail that of (rest tail − rest
 * head). A bone the pose leaves out is not turned
 *
 * `posedBones(skin, pose)`
 */
export function posedBones(skin: unknown, pose: unknown = {}): Record<string, PosedBone> {
    const read = skinOf(skin, 'posedBones');
    const world = worldOf(read, poseOf(pose, 'posedBones'));
    const out: Record<string, PosedBone> = {};
    for (const [name, bone] of Object.entries(read.bones)) {
        const { rotation, head } = world.get(name) as { rotation: Rotation; head: MeshPoint };
        const reach = apply(rotation, sub(bone.tail, bone.head));
        out[name] = { head: head.map(round) as MeshPoint, tail: [round(head[0] + reach[0]), round(head[1] + reach[1]), round(head[2] + reach[2])] };
    }
    return out;
}

/**
 * The pose that turns a chain of bones so the tip of its last bone reaches toward a target: inverse kinematics by
 * cyclic coordinate descent (V7), for a paw on the ground or a hand on a cup. `chain` names the bones from root to
 * tip, each the parent of the next; `target` is `[x, y, z]` in model space; `iterations` 16 by default, at most 64.
 * The result keeps every entry of `pose` and replaces the chain's, in degrees to 2 decimals (`posedBones` gives the
 * convention). An unreachable target leaves the chain stretched toward it
 *
 * `reach(skin, pose, chain, target, iterations?)`
 */
export function reach(skin: unknown, pose: unknown, chain: unknown, target: unknown, iterations: unknown = DEFAULT_REACH_ITERATIONS): Record<string, MeshPoint> {
    const read = skinOf(skin, 'reach');
    const start = poseOf(pose, 'reach');
    if (!Array.isArray(chain) || chain.length === 0 || chain.length > MAX_SKIN_BONES || !chain.every((name) => typeof name === 'string' && Object.hasOwn(read.bones, name))) {
        throw new Error(`reach needs chain as 1 to ${MAX_SKIN_BONES} bone names of the skin`);
    }
    const names = chain as string[];
    if (names.some((name, i) => i > 0 && read.bones[name]?.parent !== names[i - 1])) throw new Error('reach needs chain from root to tip, each bone the parent of the next');
    if (!isPoint(target)) throw new Error('reach needs target as [x, y, z]');
    if (!Number.isInteger(iterations) || (iterations as number) < 1 || (iterations as number) > MAX_REACH_ITERATIONS) {
        throw new Error(`reach takes iterations as a whole number from 1 to ${MAX_REACH_ITERATIONS}`);
    }
    const tipBone = read.bones[names[names.length - 1] as string] as SkinBone;
    const own = new Map<string, Rotation>(names.map((name) => [name, start[name] === undefined ? IDENTITY : fromEuler(start[name] as MeshPoint)]));
    const current = (): Record<string, MeshPoint> => ({ ...start, ...Object.fromEntries(names.map((name) => [name, toEuler(own.get(name) as Rotation)])) });
    // The pose read back from rotations, unrounded, so the descent does not drift on rounding
    const exact = (): Record<string, MeshPoint> => {
        const out: Record<string, MeshPoint> = { ...start };
        for (const name of names) out[name] = toEulerExact(own.get(name) as Rotation);
        return out;
    };
    const tipOf = (world: ReturnType<typeof worldOf>): MeshPoint => {
        const { rotation, head } = world.get(names[names.length - 1] as string) as { rotation: Rotation; head: MeshPoint };
        const reachOut = apply(rotation, sub(tipBone.tail, tipBone.head));
        return [head[0] + reachOut[0], head[1] + reachOut[1], head[2] + reachOut[2]];
    };
    for (let pass = 0; pass < (iterations as number); pass += 1) {
        for (let b = names.length - 1; b >= 0; b -= 1) {
            const name = names[b] as string;
            const world = worldOf(read, exact());
            const tip = tipOf(world);
            if (Math.hypot(...sub(tip, target)) < 1e-5) return current();
            const { rotation, head } = world.get(name) as { rotation: Rotation; head: MeshPoint };
            const [toTip, toTarget] = [unit(sub(tip, head)), unit(sub(target, head))];
            if (toTip === undefined || toTarget === undefined) continue;
            const axis = unit(cross(toTip, toTarget));
            if (axis === undefined) continue;
            const turn = aboutAxis(axis, Math.atan2(Math.hypot(...cross(toTip, toTarget)), dot(toTip, toTarget)));
            // The bone's world rotation is its parent's × its own: turning it in the world is parentᵀ × turn × parent × own
            const local = own.get(name) as Rotation;
            const parent = multiply(rotation, transpose(local));
            own.set(name, multiply(multiply(transpose(parent), multiply(turn, parent)), local));
        }
    }
    return current();
}

/** The Euler angles in degrees (XYZ order) of a rotation, not rounded */
function toEulerExact(m: Rotation): MeshPoint {
    const ry = Math.asin(Math.max(-1, Math.min(1, m[2])));
    const [rx, rz] = Math.abs(m[2]) < 0.9999999 ? [Math.atan2(-m[5], m[8]), Math.atan2(-m[1], m[0])] : [Math.atan2(m[7], m[4]), 0];
    return [rx, ry, rz].map((radians) => (radians * 180) / Math.PI) as MeshPoint;
}

/**
 * The turn about y in degrees, from -180 to 180 and to 2 decimals, that points a node's +z from `from` toward `to` on the
 * floor (their x and z; y is left out): 0 toward +z, 90 toward +x. A rule turns a character to where it goes with it.
 * The same two points give 0
 *
 * `heading(from, to)`
 */
export function heading(from: unknown, to: unknown): number {
    const point = (value: unknown, name: string): MeshPoint => {
        if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => typeof n === 'number' && Number.isFinite(n))) throw new Error(`heading needs ${name} as [x, y, z]`);
        return value as unknown as MeshPoint;
    };
    const [a, b] = [point(from, 'from'), point(to, 'to')];
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    if (dx === 0 && dz === 0) return 0;
    return Math.round(((Math.atan2(dx, dz) * 180) / Math.PI) * 100) / 100 + 0;
}

/** The mesh generators as logic functions, by the names expressions call them */
export const MESH_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => JsonValue>> = {
    loft: (input) => loft(input) as unknown as JsonValue,
    revolve: (input) => revolve(input) as unknown as JsonValue,
    mirror: (geometry, axis, weld) => mirrorGeometry(geometry, axis ?? 'x', weld ?? DEFAULT_MIRROR_WELD) as unknown as JsonValue,
    combine: (...inputs) => combine(...inputs) as unknown as JsonValue,
    customOf: (input) => customOf(input) as unknown as JsonValue,
    scatter: (geometry, count, seed) => scatter(geometry, count, seed ?? 0) as unknown as JsonValue,
    sculpt: (geometry, dabs) => sculpt(geometry, dabs) as unknown as JsonValue,
    displace: (geometry, amount, scale, seed) => displace(geometry, amount, scale ?? 0.5, seed ?? 0) as unknown as JsonValue,
    blend: (pieces, options) => blend(pieces, options ?? {}) as unknown as JsonValue,
    posedBones: (skin, pose) => posedBones(skin, pose ?? {}) as unknown as JsonValue,
    reach: (skin, pose, chain, target, iterations) => reach(skin, pose, chain, target, iterations ?? DEFAULT_REACH_ITERATIONS) as unknown as JsonValue,
    heading: (from, to) => heading(from, to),
    route: (from, to, obstacles, options) => routeFunction(from, to, obstacles, options),
    overlaps: (a, b) => overlaps(a, b),
    hits: (a, nodes) => hits(a, nodes)
};

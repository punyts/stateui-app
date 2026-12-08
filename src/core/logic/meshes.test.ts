import { isPolyMesh } from '../shape/validators.js';
import type { JsonValue } from '../types.js';
import { LOGIC_FUNCTIONS } from './values.js';
import { combine, customOf, loft, MAX_SCATTER_POINTS, mirrorGeometry as mirror, revolve, scatter } from './meshes.js';
import type { CustomGeometry, MeshPoint } from './meshes.js';

/** True when the polyMesh validator takes the geometry */
const valid = (geometry: CustomGeometry): boolean => isPolyMesh(geometry as unknown as JsonValue);

/** The normal of a face by Newell's method */
function normalOf(geometry: CustomGeometry, face: readonly number[]): MeshPoint {
    const normal: MeshPoint = [0, 0, 0];
    face.forEach((index, i) => {
        const a = geometry.vertices[index] as MeshPoint;
        const b = geometry.vertices[face[(i + 1) % face.length] as number] as MeshPoint;
        normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
        normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
        normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
    });
    return normal;
}

/** The centre of the vertices */
function centreOf(geometry: CustomGeometry): MeshPoint {
    const sum = geometry.vertices.reduce<MeshPoint>((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]);
    return sum.map((n) => n / geometry.vertices.length) as MeshPoint;
}

/** True when every face looks away from the shape's centre (a convex or nearly convex closed shape) */
function looksOutwards(geometry: CustomGeometry): boolean {
    const centre = centreOf(geometry);
    return geometry.faces.every((face) => {
        const normal = normalOf(geometry, face);
        const middle = face.reduce<MeshPoint>((s, i) => {
            const v = geometry.vertices[i] as MeshPoint;
            return [s[0] + v[0] / face.length, s[1] + v[1] / face.length, s[2] + v[2] / face.length];
        }, [0, 0, 0]);
        const out: MeshPoint = [middle[0] - centre[0], middle[1] - centre[1], middle[2] - centre[2]];
        return normal[0] * out[0] + normal[1] * out[1] + normal[2] * out[2] > 0;
    });
}

/** True when every edge is shared by exactly two faces, in opposite directions: a closed, consistently turned surface */
function isClosed(geometry: CustomGeometry): boolean {
    const directed = new Map<string, number>();
    for (const face of geometry.faces) {
        face.forEach((a, i) => {
            const key = `${a}>${face[(i + 1) % face.length]}`;
            directed.set(key, (directed.get(key) ?? 0) + 1);
        });
    }
    return [...directed.keys()].every((key) => {
        const [a, b] = key.split('>');
        return directed.get(key) === 1 && directed.get(`${b}>${a}`) === 1;
    });
}

describe('mesh generators', () => {
    describe('loft', () => {
        it('should make a closed tube along a path, rings at right angles to it', () => {
            // Arrange
            const spec = { path: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], radii: 0.5, sides: 8 };

            // Act
            const tube = loft(spec);

            // Assert
            expect(tube.vertices).toHaveLength(24);
            expect(tube.faces).toHaveLength(16 + 2);
            expect(tube.shading).toBe('smooth');
            expect(tube.vertices.slice(0, 8).every((v) => v[0] === 0 && Math.abs(Math.hypot(v[1], v[2]) - 0.5) < 1e-3)).toBe(true);
            expect(isClosed(tube)).toBe(true);
            expect(looksOutwards(tube)).toBe(true);
            expect(valid(tube)).toBe(true);
        });

        it('should close an end of radius 0 to a tip and take a width and height per point', () => {
            // Arrange
            const spec = { path: [[0, 0, 0], [0, 0, 1], [0, 0, 2]], radii: [[0.4, 0.2], [0.4, 0.2], 0], sides: 6 };

            // Act
            const nose = loft(spec);

            // Assert
            expect(nose.vertices).toHaveLength(13);
            expect(nose.vertices[12]).toEqual([0, 0, 2]);
            const ring = nose.vertices.slice(0, 6);
            expect(Math.max(...ring.map((v) => Math.abs(v[0])))).toBeCloseTo(0.4);
            expect(Math.max(...ring.map((v) => Math.abs(v[1])))).toBeCloseTo(0.2, 1);
            expect(isClosed(nose)).toBe(true);
            expect(looksOutwards(nose)).toBe(true);
        });

        it('should follow a bending path without twisting and leave the ends open when caps is false', () => {
            // Arrange
            const spec = { path: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 2, 0]], radii: 0.1, sides: 4, caps: false };

            // Act
            const bent = loft(spec);

            // Assert
            expect(bent.faces).toHaveLength(12);
            expect(isClosed(bent)).toBe(false);
            expect(valid(bent)).toBe(true);
        });

        it('should refuse a path of one point, bad radii and too many vertices, naming the input', () => {
            // Arrange
            const long = Array.from({ length: 256 }, (_, i) => [i, 0, 0]);

            // Act
            const calls = [
                () => loft({ path: [[0, 0, 0]], radii: 1 }),
                () => loft({ path: [[0, 0, 0], [1, 0, 0]], radii: [1] }),
                () => loft({ path: [[0, 0, 0], [0, 0, 0]], radii: 1 }),
                () => loft({ path: long, radii: 1, sides: 64 })
            ];

            // Assert
            expect(calls[0]).toThrow(/path/);
            expect(calls[1]).toThrow(/radii/);
            expect(calls[2]).toThrow(/neighbouring points differ/);
            expect(calls[3]).toThrow(/4000/);
        });
    });

    describe('revolve', () => {
        it('should turn a profile that starts and ends on the axis into a closed shape', () => {
            // Arrange
            const spec = { profile: [[0, 0], [0.5, 0.2], [0.3, 1], [0, 1.2]], sides: 10 };

            // Act
            const vase = revolve(spec);

            // Assert
            expect(vase.vertices).toHaveLength(2 + 20);
            expect(isClosed(vase)).toBe(true);
            expect(looksOutwards(vase)).toBe(true);
        });

        it('should leave a part turn open at its sides with one more ring point', () => {
            // Arrange
            const spec = { profile: [[1, 0], [1, 1]], sides: 4, angle: 90 };

            // Act
            const quarter = revolve(spec);

            // Assert
            expect(quarter.vertices).toHaveLength(10);
            expect(quarter.faces).toHaveLength(4);
            expect(quarter.vertices[4]).toEqual([0, 0, -1]);
        });
    });

    describe('mirror', () => {
        it('should join a half and its image at the plane and drop faces on the plane', () => {
            // Arrange: the half of a box with x from 0 to 1
            const half = customOf({ kind: 'box' });
            const moved = { ...half, vertices: half.vertices.map(([x, y, z]) => [x + 0.5, y, z] as MeshPoint) };

            // Act
            const whole = mirror(moved, 'x');

            // Assert
            expect(whole.vertices).toHaveLength(12);
            expect(whole.faces).toHaveLength(10);
            expect(isClosed(whole)).toBe(true);
            expect(looksOutwards(whole)).toBe(true);
        });

        it('should refuse an axis outside x, y and z and a primitive geometry', () => {
            // Arrange
            const box = customOf({ kind: 'box' });

            // Act
            const calls = [() => mirror(box, 'w'), () => mirror({ kind: 'box' })];

            // Assert
            expect(calls[0]).toThrow(/axis/);
            expect(calls[1]).toThrow(/custom geometry/);
        });
    });

    describe('combine', () => {
        it('should put geometries one after another, their faces renumbered', () => {
            // Arrange
            const a = customOf({ kind: 'box' });
            const b = customOf({ kind: 'plane' });

            // Act
            const both = combine([a, b]);
            const spread = combine(a, b);

            // Assert
            expect(both.vertices).toHaveLength(12);
            expect(both.faces[6]).toEqual([8, 9, 10, 11]);
            expect(spread).toEqual(both);
            expect(both.shading).toBe('flat');
        });
    });

    describe('customOf', () => {
        it('should turn every round primitive into a closed shape that looks outwards', () => {
            // Arrange
            const kinds = [
                { kind: 'sphere' },
                { kind: 'cylinder', radiusTop: 0.2 },
                { kind: 'cone' },
                { kind: 'capsule' },
                { kind: 'torus' },
                { kind: 'sphere', segments: 64 }
            ];

            // Act
            const shapes = kinds.map(customOf);

            // Assert
            for (const shape of shapes) {
                expect(valid(shape)).toBe(true);
                expect(isClosed(shape)).toBe(true);
            }
            for (const shape of shapes.filter((_, i) => i !== 4)) expect(looksOutwards(shape)).toBe(true);
            expect(shapes[0]?.vertices).toHaveLength(2 + 7 * 16);
        });

        it('should keep the renderer sizes: a capsule as tall as its middle and two radii', () => {
            // Arrange
            const spec = { kind: 'capsule', radius: 0.25, height: 0.5 };

            // Act
            const capsule = customOf(spec);

            // Assert
            const ys = capsule.vertices.map((v) => v[1]);
            expect(Math.min(...ys)).toBe(-0.5);
            expect(Math.max(...ys)).toBe(0.5);
        });

        it('should refuse an unknown kind', () => {
            // Arrange
            const spec = { kind: 'teapot' };

            // Act
            const call = (): unknown => customOf(spec);

            // Assert
            expect(call).toThrow(/kinds box/);
        });
    });

    describe('loft up and twist', () => {
        /** How far the vertices reach on each axis */
        const extents = (geometry: CustomGeometry): MeshPoint =>
            [0, 1, 2].map((k) => Math.max(...geometry.vertices.map((v) => v[k] as number)) - Math.min(...geometry.vertices.map((v) => v[k] as number))) as MeshPoint;

        it('should turn an oval with up, and the same with a twist of a quarter turn', () => {
            // Arrange: an oval 0.5 wide and 0.1 high along x; by default its height faces +y
            const spec = { path: [[0, 0, 0], [1, 0, 0]], radii: [[0.5, 0.1], [0.5, 0.1]], caps: false };

            // Act
            const plain = loft(spec);
            const turned = loft({ ...spec, up: [0, 0, 1] });
            const twisted = loft({ ...spec, twist: 90 });

            // Assert
            expect(extents(plain).map((n) => Math.round(n * 100) / 100)).toEqual([1, 0.2, 1]);
            expect(extents(turned).map((n) => Math.round(n * 100) / 100)).toEqual([1, 1, 0.2]);
            expect(extents(twisted).map((n) => Math.round(n * 100) / 100)).toEqual([1, 1, 0.2]);
        });

        it('should refuse an up or a twist that is not one value or one per point', () => {
            // Arrange
            const spec = { path: [[0, 0, 0], [1, 0, 0]], radii: 0.1 };

            // Act
            const badUp = (): unknown => loft({ ...spec, up: [[0, 1, 0]] });
            const badTwist = (): unknown => loft({ ...spec, twist: [1, 2, 3] });

            // Assert
            expect(badUp).toThrow('loft takes up as one [x, y, z], or one per path point');
            expect(badTwist).toThrow('loft takes twist as one angle in degrees, or one per path point');
        });
    });

    describe('pieces', () => {
        it('should make one mesh of a keyed map of loft inputs, mirroring the one that says so', () => {
            // Arrange
            const body = { path: [[0, 0, -1], [0, 0, 1]], radii: 0.4 };
            const leg = { path: [[0.3, 0, 0.5], [0.3, -1, 0.5]], radii: 0.1, sides: 6, mirror: 'x' };

            // Act
            const whole = loft({ body, leg });

            // Assert
            expect(whole).toEqual(combine(loft(body), mirror(loft({ ...leg, mirror: undefined }), 'x')));
            expect(valid(whole)).toBe(true);
        });

        it('should make one mesh of a list of revolve inputs, and refuse an empty one', () => {
            // Arrange
            const cup = { profile: [[0, 0], [0.5, 0], [0.5, 1]] };
            const ball = { profile: [[0, 1], [0.2, 1.2], [0, 1.4]], sides: 8 };

            // Act
            const both = revolve([cup, ball]);
            const none = (): unknown => revolve([]);

            // Assert
            expect(both.vertices).toHaveLength(revolve(cup).vertices.length + revolve(ball).vertices.length);
            expect(none).toThrow('revolve needs an object of its inputs, or a list or keyed map of them');
        });
    });

    describe('scatter', () => {
        /** +y turned by a rotation in degrees, in three.js's XYZ order */
        function upTurned([x, y, z]: MeshPoint): MeshPoint {
            const [a, b, c] = [x, y, z].map((d) => (d * Math.PI) / 180) as MeshPoint;
            // R = Rx(a) Ry(b) Rz(c), applied to (0, 1, 0): the middle column
            return [-Math.cos(b) * Math.sin(c), Math.cos(a) * Math.cos(c) - Math.sin(a) * Math.sin(b) * Math.sin(c), Math.sin(a) * Math.cos(c) + Math.cos(a) * Math.sin(b) * Math.sin(c)];
        }

        it('should place points on the surface, standing each copy\'s +y on it, the same for the same seed', () => {
            // Arrange: one square facing +z
            const square: CustomGeometry = { kind: 'custom', vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] };

            // Act
            const points = scatter(square, 40, 7);
            const again = scatter(square, 40, 7);
            const other = scatter(square, 40, 8);

            // Assert
            expect(points).toHaveLength(40);
            expect(points.every(({ at }) => at[2] === 0 && at[0] >= 0 && at[0] <= 1 && at[1] >= 0 && at[1] <= 1)).toBe(true);
            expect(points.every(({ rotation }) => upTurned(rotation).map((n) => Math.round(n * 100) / 100).join() === '0,0,1')).toBe(true);
            expect(again).toEqual(points);
            expect(other).not.toEqual(points);
        });

        it('should keep the points on a sphere near its surface', () => {
            // Arrange
            const ball = customOf({ kind: 'sphere', radius: 1 });

            // Act
            const points = scatter(ball, 100);

            // Assert
            expect(points.every(({ at }) => Math.hypot(...at) > 0.95 && Math.hypot(...at) <= 1.0001)).toBe(true);
        });

        it('should refuse a count out of range', () => {
            // Arrange
            const ball = customOf({ kind: 'sphere', radius: 1 });

            // Act
            const none = (): unknown => scatter(ball, 0);
            const many = (): unknown => scatter(ball, MAX_SCATTER_POINTS + 1);

            // Assert
            expect(none).toThrow(`scatter needs count as a whole number from 1 to ${MAX_SCATTER_POINTS}`);
            expect(many).toThrow(`scatter needs count as a whole number from 1 to ${MAX_SCATTER_POINTS}`);
        });
    });

    it('should be logic functions an expression calls by name', () => {
        // Arrange
        const names = ['loft', 'revolve', 'mirror', 'combine', 'customOf', 'scatter'];

        // Act
        const missing = names.filter((name) => typeof LOGIC_FUNCTIONS[name] !== 'function');

        // Assert
        expect(missing).toEqual([]);
    });
});

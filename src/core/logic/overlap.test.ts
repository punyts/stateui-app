import type { JsonValue } from '../types.js';
import { MAX_HIT_NODES, geometryBox, hits, overlaps } from './overlap.js';
import { evaluate } from './values.js';

const mesh = (position: number[], geometry: Record<string, unknown> = { kind: 'box' }, extra: Record<string, unknown> = {}) => ({ component: 'mesh', geometry, position, ...extra });

describe('overlaps', () => {
    it('should tell boxes that share volume from boxes that only touch or stand apart', () => {
        // Arrange
        const a = mesh([0, 0, 0]);

        // Act
        const results = [overlaps(a, mesh([0.9, 0, 0])), overlaps(a, mesh([1, 0, 0])), overlaps(a, mesh([3, 0, 0]))];

        // Assert
        expect(results).toEqual([true, false, false]);
    });

    it('should size each primitive as the 3D library draws it, a custom geometry from its vertices', () => {
        // Act
        const boxes = [
            geometryBox({ kind: 'sphere', radius: 2 }),
            geometryBox({ kind: 'capsule' }),
            geometryBox({ kind: 'torus' }),
            geometryBox({ kind: 'custom', vertices: [[0, 0, 0], [2, 1, -1], [1, 3, 0]], faces: [[0, 1, 2]] }),
            geometryBox({ kind: 'twisted' })
        ];

        // Assert
        expect(boxes).toEqual([
            { min: [-2, -2, -2], max: [2, 2, 2] },
            { min: [-0.25, -0.5, -0.25], max: [0.25, 0.5, 0.25] },
            { min: [-0.5, -0.5, -0.1], max: [0.5, 0.5, 0.1] },
            { min: [0, 0, -1], max: [2, 3, 0] },
            { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }
        ]);
    });

    it('should weigh scale and rotation, so a long box turned a quarter reaches along z', () => {
        // Arrange: a plank 4 long in x, turned 90 degrees about y
        const plank = mesh([0, 0, 0], { kind: 'box', width: 4, height: 0.2, depth: 0.2 }, { rotation: [0, 90, 0] });

        // Act
        const results = [overlaps(plank, [0, 0, 1.8]), overlaps(plank, [1.8, 0, 0]), overlaps(mesh([0, 0, 0], { kind: 'box' }, { scale: [3, 1, 1] }), [1.4, 0, 0])];

        // Assert
        expect(results).toEqual([true, false, true]);
    });

    it('should read a group from the meshes in it, moved by its own position, and leave out what draws nothing', () => {
        // Arrange: a stump of two logs, its group at x 5, and a light
        const stump = { component: 'group3d', position: [5, 0, 0], children: { low: mesh([0, 0.25, 0], { kind: 'cylinder', radius: 0.4, height: 0.5 }), top: mesh([0, 0.6, 0], { kind: 'sphere', radius: 0.2 }) } };
        const light = { component: 'light3d', position: [5, 0, 0] };

        // Act
        const results = [overlaps(stump, [5.2, 0.3, 0]), overlaps(stump, [0, 0.3, 0]), overlaps(stump, { at: [5, 0.75, 0], size: [0.1, 0.1, 0.1] }), overlaps(light, [5, 0, 0]), overlaps(null, stump)];

        // Assert
        expect(results).toEqual([true, false, true, false, false]);
    });

    it('should refuse a node whose position is not [x, y, z]', () => {
        // Act / Assert
        expect(() => overlaps(mesh([0, 0]), [0, 0, 0])).toThrow(/position/);
    });
});

describe('hits', () => {
    it('should give the keys of a map of nodes, or the indexes of a list, that overlap a node', () => {
        // Arrange
        const dog = mesh([0, 0.5, 0], { kind: 'box', width: 0.6, height: 1, depth: 1.2 });
        const obstacles = { stump: mesh([0, 0.3, 0.7]), bale: mesh([3, 0.3, 0]), rock: mesh([0.2, 0.2, -0.8], { kind: 'sphere', radius: 0.3 }) };

        // Act
        const keys = hits(dog, obstacles);
        const indexes = hits(dog, Object.values(obstacles));

        // Assert
        expect(keys).toEqual(['stump', 'rock']);
        expect(indexes).toEqual([0, 2]);
    });

    it('should refuse more nodes than it checks', () => {
        // Arrange
        const many = Array.from({ length: MAX_HIT_NODES + 1 }, (_, n) => mesh([n * 2, 0, 0]));

        // Act / Assert
        expect(() => hits([0, 0, 0], many)).toThrow(/at most/);
    });

    it('should be called by name in a logic expression', () => {
        // Arrange
        const state: Record<string, unknown> = { a: mesh([0, 0, 0]), b: mesh([0.5, 0, 0]), all: { b: mesh([0.5, 0, 0]), c: mesh([9, 0, 0]) } };
        const scope = { read: (path: string) => (state[path.replace('$.', '')] ?? null) as JsonValue, captures: {} };

        // Act
        const results = ['overlaps($.a, $.b)', 'hits($.a, $.all)'].map((text) => evaluate(text, scope));

        // Assert
        expect(results).toEqual([true, ['b']]);
    });
});

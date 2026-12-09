import { MESH_FUNCTIONS } from './meshes.js';
import { MAX_ROUTE_OBSTACLES, ROUTE_DEFAULTS, route } from './route.js';

/** The least distance on the floor from the keys' positions to a point */
const closest = (keys: { position: number[] }[], x: number, z: number): number =>
    Math.min(...keys.map((key) => Math.hypot(key.position[0]! - x, key.position[2]! - z)));

describe('route', () => {
    it('should run straight with no obstacle, a key each step, facing the way it goes', () => {
        // Act
        const run = route([0, 0, 0], [0, 0, 3], {});

        // Assert
        expect(run.length).toBe(3);
        expect(run.keys[0]).toEqual({ at: 0, position: [0, 0, 0], rotation: [0, 0, 0] });
        expect(run.keys[run.keys.length - 1]).toEqual({ at: 1, position: [0, 0, 3], rotation: [0, 0, 0] });
        expect(run.keys.length).toBe(Math.ceil(3 / ROUTE_DEFAULTS.step) + 1);
        expect(run.jumps).toEqual([]);
    });

    it('should go around an obstacle too high to jump, clear of its edge, and come out on its far side', () => {
        // Arrange: a rock of radius 0.5 in the middle of the way, a little to the left of the line
        const rock = { at: [0.1, 0, 2], radius: 0.5, height: 0.8 };

        // Act
        const run = route([0, 0, 0], [0, 0, 4], { rock });

        // Assert: no key within the rock and most of the clearance; longer than straight; on the ground all along
        expect(closest(run.keys, 0.1, 2)).toBeGreaterThan(0.5 + ROUTE_DEFAULTS.clearance * 0.8);
        expect(run.length).toBeGreaterThan(4);
        expect(run.keys.every((key) => key.position[1] === 0)).toBe(true);
        expect(run.keys.some((key) => key.position[0] < -0.5)).toBe(true);
        expect(run.keys[run.keys.length - 1]!.position).toEqual([0, 0, 4]);
    });

    it('should jump an obstacle as low as jump, rising above its height over it and landing after it', () => {
        // Arrange
        const bale = { at: [0, 0, 2], radius: 0.35, height: 0.3 };

        // Act
        const run = route([0, 0, 0], [0, 0, 4], [bale]);

        // Assert
        const over = run.keys.filter((key) => Math.abs(key.position[2] - 2) < 0.1);
        expect(run.length).toBe(4);
        expect(Math.max(...over.map((key) => key.position[1]))).toBeGreaterThan(0.3);
        expect(run.jumps).toHaveLength(1);
        expect(run.jumps[0]!.from).toBeLessThan(0.5);
        expect(run.jumps[0]!.to).toBeGreaterThan(0.5);
        expect(run.keys[0]!.position[1]).toBe(0);
        expect(run.keys[run.keys.length - 1]!.position[1]).toBe(0);
    });

    it('should end at the edge of an obstacle its target is inside, and leave one he stands in alone', () => {
        // Arrange
        const rock = { at: [0, 0, 3], radius: 0.5, height: 1 };
        const bush = { at: [0, 0, 0], radius: 0.6, height: 1 };

        // Act
        const run = route([0, 0, 0], [0, 0, 3], { rock, bush });

        // Assert
        const end = run.keys[run.keys.length - 1]!.position;
        expect(end[2]).toBeCloseTo(3 - 0.5 - ROUTE_DEFAULTS.clearance);
        expect(run.keys[0]!.position).toEqual([0, 0, 0]);
    });

    it('should take jump, clearance and lift from its options', () => {
        // Arrange: a 0.5 high box, too high by default, jumped with jump 0.6
        const box = { at: [0, 0, 2], radius: 0.3, height: 0.5 };

        // Act
        const around = route([0, 0, 0], [0, 0, 4], [box]);
        const over = route([0, 0, 0], [0, 0, 4], [box], { jump: 0.6, lift: 0 });

        // Assert
        expect(around.jumps).toEqual([]);
        expect(over.jumps).toHaveLength(1);
        expect(Math.max(...over.keys.map((key) => key.position[1]))).toBeCloseTo(0.5, 1);
    });

    it('should refuse a from that is not a point, a bad obstacle and too many obstacles', () => {
        // Act
        const calls = [
            () => route([0, 0], [0, 0, 1], []),
            () => route([0, 0, 0], [0, 0, 1], [{ at: [0, 0, 0], radius: 0, height: 1 }]),
            () => route([0, 0, 0], [0, 0, 1], new Array(MAX_ROUTE_OBSTACLES + 1).fill({ at: [9, 0, 9], radius: 1, height: 1 }))
        ];

        // Assert
        for (const call of calls) expect(call).toThrow(/route/);
    });

    it('should be a logic function by the name route', () => {
        // Act
        const run = MESH_FUNCTIONS.route!([0, 0, 0], [0, 0, 1], null, undefined) as { length: number };

        // Assert
        expect(run.length).toBe(1);
    });
});

describe('route facing', () => {
    it('should keep each facing within 180 degrees of the one before, across the back', () => {
        // Arrange: around a rock straight behind (-z), the facing passes 180
        const rock = { at: [0, 0, -2], radius: 0.5, height: 1 };

        // Act
        const run = route([0, 0, 0], [0, 0, -4], { rock });

        // Assert
        const yaws = run.keys.map((key) => key.rotation[1]);
        for (let index = 1; index < yaws.length; index += 1) expect(Math.abs(yaws[index]! - yaws[index - 1]!)).toBeLessThanOrEqual(180);
        expect(Math.max(...yaws) - Math.min(...yaws)).toBeLessThan(180);
    });
});

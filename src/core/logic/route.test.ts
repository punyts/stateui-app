import { MESH_FUNCTIONS } from './meshes.js';
import { MAX_ROUTE_OBSTACLES, ROUTE_DEFAULTS, geometryFootprint, route } from './route.js';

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

    it('should jump an obstacle as low as jump, rising above its height over it and landing after it, its keys marked takeoff and land', () => {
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
        expect(run.keys.filter((key) => key.event !== undefined).map((key) => [key.event, key.at])).toEqual([
            ['takeoff', run.jumps[0]!.from],
            ['land', run.jumps[0]!.to]
        ]);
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

describe('route past mesh nodes', () => {
    it('should size a mesh node from its geometry, position and scale, and leave a node with no geometry out', () => {
        // Arrange: a crate 0.9 wide and 0.7 high standing on the floor, a bale scaled to half height, and a light
        const children = {
            crate: { component: 'mesh', geometry: { kind: 'box', width: 0.9, height: 0.7, depth: 0.9 }, position: [0, 0.35, 2] },
            bale: { component: 'mesh', geometry: { kind: 'cylinder', radius: 0.35, height: 0.6 }, position: [0, 0.15, 4], scale: [1, 0.5, 1] },
            lamp: { component: 'light', kind: 'point', position: [0, 2, 3] }
        };

        // Act
        const run = route([0, 0, 0], [0, 0, 6], children);

        // Assert: around the crate (0.7 high), over the bale (top at 0.3)
        expect(closest(run.keys, 0, 2)).toBeGreaterThan(0.45 + ROUTE_DEFAULTS.clearance * 0.8);
        expect(run.jumps).toHaveLength(1);
        expect(Math.max(...run.keys.map((key) => key.position[1]))).toBeCloseTo(0.3 + ROUTE_DEFAULTS.lift, 1);
    });

    it('should give the footprint of each primitive as the 3D library draws it, and none for a custom geometry', () => {
        // Act
        const footprints = [{ kind: 'sphere', radius: 2 }, { kind: 'capsule' }, {}, { kind: 'custom' }].map(geometryFootprint);

        // Assert
        expect(footprints).toEqual([{ radius: 2, half: 2 }, { radius: 0.25, half: 0.5 }, { radius: Math.hypot(1, 1) / 2, half: 0.5 }, undefined]);
        expect(() => route([0, 0, 0], [0, 0, 1], [{ geometry: { kind: 'custom' }, position: [0, 0, 0.5] }])).toThrow('primitive geometry');
    });
});

describe('route past groups of meshes', () => {
    it('should size a group from the meshes in it, moved by its position, and run around one taller than jump', () => {
        // Arrange: a stump group at z 2, its body standing on the floor and rings on its top; a tower at z 5
        const stump = {
            component: 'group3d',
            position: [0, 0, 2],
            children: {
                body: { component: 'mesh', geometry: { kind: 'cylinder', radiusTop: 0.24, radiusBottom: 0.28, height: 0.25 }, position: [0, 0.125, 0] },
                top: { component: 'mesh', geometry: { kind: 'cylinder', radius: 0.235, height: 0.01 }, position: [0, 0.255, 0] }
            }
        };
        const tower = { component: 'group3d', position: [0, 0, 5], children: { block: { component: 'mesh', geometry: { kind: 'box', width: 1, height: 2, depth: 1 }, position: [0, 1, 0] } } };

        // Act
        const run = route([0, 0, 0], [0, 0, 7], { stump, tower });

        // Assert: over the stump (top 0.26) and around the tower
        expect(run.jumps).toHaveLength(1);
        expect(Math.max(...run.keys.map((key) => key.position[1]))).toBeCloseTo(0.26 + ROUTE_DEFAULTS.lift, 1);
        expect(closest(run.keys, 0, 5)).toBeGreaterThan(0.5 + ROUTE_DEFAULTS.clearance * 0.8);
    });
});

describe('route jumps that overlap', () => {
    it('should make one jump of two hurdles whose spans overlap, with one takeoff and one landing', () => {
        // Arrange: two bales side by side along the way
        const bales = [{ at: [0, 0, 2], radius: 0.35, height: 0.3 }, { at: [0, 0, 2.6], radius: 0.35, height: 0.3 }];

        // Act
        const run = route([0, 0, 0], [0, 0, 5], bales);

        // Assert
        expect(run.jumps).toHaveLength(1);
        expect(run.keys.filter((key) => key.event !== undefined).map((key) => key.event)).toEqual(['takeoff', 'land']);
    });
});

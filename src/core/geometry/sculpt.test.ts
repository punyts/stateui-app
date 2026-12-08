import { SCULPT_BRUSHES, sculptDab, vertexNormals } from './sculpt.js';
import type { CustomGeometry, MeshPoint } from './mirror.js';

/** A flat grid of 5 by 5 vertices in the xz plane, facing +y, with texture coordinates */
function grid(): CustomGeometry {
    const vertices: MeshPoint[] = [];
    const uvs: Array<[number, number]> = [];
    for (let z = 0; z < 5; z += 1) {
        for (let x = 0; x < 5; x += 1) {
            vertices.push([x - 2, 0, z - 2]);
            uvs.push([x / 4, z / 4]);
        }
    }
    const faces: number[][] = [];
    for (let z = 0; z < 4; z += 1) {
        for (let x = 0; x < 4; x += 1) {
            const a = z * 5 + x;
            faces.push([a, a + 5, a + 6, a + 1]);
        }
    }
    return { kind: 'custom', vertices, faces, shading: 'smooth', uvs };
}

const CENTRE = 12;

describe('sculptDab', () => {
    it('should list the four brushes', () => {
        // Assert
        expect(SCULPT_BRUSHES).toEqual(['raise', 'lower', 'smooth', 'pinch']);
    });

    it('should give a flat grid normals facing +y', () => {
        // Arrange
        const flat = grid();

        // Act
        const normals = vertexNormals(flat.vertices, flat.faces);

        // Assert
        expect(normals.every((n) => n[0] === 0 && n[1] === 1 && n[2] === 0)).toBe(true);
    });

    it('should raise and lower the vertices under the dab along their normal by the falloff, keeping faces and uvs', () => {
        // Arrange
        const flat = grid();
        const dab = { at: [0, 0, 0] as MeshPoint, radius: 1.5, amount: 0.4 };

        // Act
        const raised = sculptDab(flat, { ...dab, brush: 'raise' });
        const lowered = sculptDab(flat, { ...dab, brush: 'lower' });

        // Assert
        expect(raised.vertices[CENTRE]).toEqual([0, 0.4, 0]);
        // One unit away: (1 - (1 / 1.5)^2)^2 of the amount
        expect(raised.vertices[CENTRE + 1]?.[1]).toBeCloseTo(0.4 * (1 - 1 / 2.25) ** 2, 4);
        expect(raised.vertices[0]).toEqual([-2, 0, -2]);
        expect(lowered.vertices[CENTRE]).toEqual([0, -0.4, 0]);
        expect(raised.faces).toEqual(flat.faces);
        expect(raised.uvs).toEqual(flat.uvs);
    });

    it('should smooth a spike toward its neighbours and pinch vertices toward the dab', () => {
        // Arrange
        const flat = grid();
        const spiked: CustomGeometry = { ...flat, vertices: flat.vertices.map((v, i) => (i === CENTRE ? [0, 1, 0] : v)) };

        // Act
        const smoothed = sculptDab(spiked, { at: [0, 1, 0], radius: 0.5, amount: 0.5, brush: 'smooth' });
        const pinched = sculptDab(flat, { at: [0, 0, 0], radius: 2, amount: 0.5, brush: 'pinch' });

        // Assert
        expect(smoothed.vertices[CENTRE]).toEqual([0, 0.5, 0]);
        const before = flat.vertices[CENTRE + 1] as MeshPoint;
        const after = pinched.vertices[CENTRE + 1] as MeshPoint;
        expect(after[0]).toBeLessThan(before[0]);
        expect(after[0]).toBeGreaterThan(0);
        expect(pinched.vertices[CENTRE]).toEqual([0, 0, 0]);
    });

    it('should move vertices at the same place together, as at a texture seam', () => {
        // Arrange: two squares side by side that do not share the middle edge's vertices
        const seam: CustomGeometry = {
            kind: 'custom',
            vertices: [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0], [1, 0, 0], [1, 0, 1], [2, 0, 1], [2, 0, 0]],
            faces: [[0, 1, 2, 3], [4, 5, 6, 7]]
        };

        // Act
        const raised = sculptDab(seam, { at: [1, 0, 0.5], radius: 1, amount: 0.2, brush: 'raise' });

        // Assert
        expect(raised.vertices[3]).toEqual(raised.vertices[4]);
        expect(raised.vertices[2]).toEqual(raised.vertices[5]);
    });
});

import type { CustomGeometry, MeshPoint } from './mirror.js';

/**
 * One dab of a sculpt brush on a mesh's `custom` geometry (docs/design/stateui-mesh-editor.md, V7): the logic function
 * `sculpt` and the mesh editor's brushes both run it. It sits in `core`, beside `mirror`, because the editor's brushes run
 * in a page that may load no logic
 */

/** The brushes a dab takes */
export const SCULPT_BRUSHES = ['raise', 'lower', 'smooth', 'pinch'] as const;
export type SculptBrush = (typeof SCULPT_BRUSHES)[number];

/** One dab: where it lands, how far it reaches, how strong it is and which brush */
export interface SculptDab {
    readonly at: MeshPoint;
    readonly radius: number;
    readonly amount: number;
    readonly brush: SculptBrush;
}

const round = (value: number): number => {
    const rounded = Math.round(value * 1e4) / 1e4;
    return Object.is(rounded, -0) ? 0 : rounded;
};

/** The group of each vertex: vertices at the same place (a texture seam) share one */
function groupsOf(vertices: readonly MeshPoint[]): { group: number[]; firsts: number[] } {
    const seen = new Map<string, number>();
    const firsts: number[] = [];
    const group = vertices.map((point, i) => {
        const key = point.join(',');
        let id = seen.get(key);
        if (id === undefined) {
            id = firsts.length;
            seen.set(key, id);
            firsts.push(i);
        }
        return id;
    });
    return { group, firsts };
}

/**
 * The normal of each vertex: the sum of the area-weighted normals (Newell's method) of the faces about it, made unit
 * length. Vertices at the same place (a texture seam) share one normal, so they move together
 */
export function vertexNormals(vertices: readonly MeshPoint[], faces: readonly (readonly number[])[]): MeshPoint[] {
    const { group, firsts } = groupsOf(vertices);
    const sums: MeshPoint[] = firsts.map(() => [0, 0, 0]);
    for (const face of faces) {
        const normal: MeshPoint = [0, 0, 0];
        face.forEach((index, i) => {
            const a = vertices[index] as MeshPoint;
            const b = vertices[face[(i + 1) % face.length] as number] as MeshPoint;
            normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
            normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
            normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
        });
        for (const index of face) {
            const sum = sums[group[index] as number] as MeshPoint;
            sum[0] += normal[0];
            sum[1] += normal[1];
            sum[2] += normal[2];
        }
    }
    const units = sums.map((normal): MeshPoint => {
        const length = Math.hypot(...normal);
        return length < 1e-12 ? [0, 0, 0] : [normal[0] / length, normal[1] / length, normal[2] / length];
    });
    return group.map((id) => [...(units[id] as MeshPoint)] as MeshPoint);
}

/**
 * The geometry after one dab: each vertex within `radius` of `at` moves by `amount` times a smooth falloff
 * `(1 - (d / radius)^2)^2`. `raise` moves it along its vertex normal, `lower` against it, `smooth` toward the mean of
 * its edge neighbours (`amount` from 0 to 1 is the share of the way) and `pinch` toward `at`. Vertices at the same
 * place (a texture seam) move together. Faces and texture
 * coordinates stay as they are; numbers keep 4 decimals. The caller checks the dab and the geometry
 */
export function sculptDab(geometry: Omit<CustomGeometry, 'kind'>, dab: SculptDab): CustomGeometry {
    const { vertices, faces, shading, uvs } = geometry;
    const { at, radius, amount, brush } = dab;
    const weights = vertices.map((point) => {
        const distance = Math.hypot(point[0] - at[0], point[1] - at[1], point[2] - at[2]);
        if (radius <= 0 || distance >= radius) return 0;
        const t = 1 - (distance / radius) ** 2;
        return t * t;
    });
    const normals = brush === 'raise' || brush === 'lower' ? vertexNormals(vertices, faces) : [];
    // Edge neighbours by place: a seam's vertices are one place, with the neighbours of both sides
    const { group, firsts } = brush === 'smooth' ? groupsOf(vertices) : { group: [], firsts: [] };
    const neighbours: Array<Set<number>> = firsts.map(() => new Set<number>());
    for (const face of brush === 'smooth' ? faces : []) {
        face.forEach((index, i) => {
            const [a, b] = [group[index] as number, group[face[(i + 1) % face.length] as number] as number];
            if (a === b) return;
            neighbours[a]?.add(b);
            neighbours[b]?.add(a);
        });
    }
    const moved = vertices.map((point, i): MeshPoint => {
        const weight = weights[i] as number;
        if (weight === 0) return point.map(round) as MeshPoint;
        let step: MeshPoint = [0, 0, 0];
        if (brush === 'raise' || brush === 'lower') {
            const k = (brush === 'raise' ? amount : -amount) * weight;
            const normal = normals[i] as MeshPoint;
            step = [normal[0] * k, normal[1] * k, normal[2] * k];
        } else if (brush === 'smooth') {
            const around = [...(neighbours[group[i] as number] as Set<number>)];
            if (around.length > 0) {
                const mean = around.reduce<MeshPoint>((sum, id) => {
                    const v = vertices[firsts[id] as number] as MeshPoint;
                    return [sum[0] + v[0] / around.length, sum[1] + v[1] / around.length, sum[2] + v[2] / around.length];
                }, [0, 0, 0]);
                const k = Math.min(1, Math.max(0, amount)) * weight;
                step = [(mean[0] - point[0]) * k, (mean[1] - point[1]) * k, (mean[2] - point[2]) * k];
            }
        } else {
            const k = Math.min(1, amount * weight);
            step = [(at[0] - point[0]) * k, (at[1] - point[1]) * k, (at[2] - point[2]) * k];
        }
        return [round(point[0] + step[0]), round(point[1] + step[1]), round(point[2] + step[2])];
    });
    return {
        kind: 'custom',
        vertices: moved,
        faces: faces.map((face) => [...face]),
        ...(shading !== undefined && { shading }),
        ...(uvs !== undefined && { uvs: uvs.map((uv) => [uv[0], uv[1]] as [number, number]) })
    };
}

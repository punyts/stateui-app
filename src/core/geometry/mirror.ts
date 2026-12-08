/**
 * The mirror of a mesh's `custom` geometry (docs/design/stateui-mesh-editor.md, V5): the logic function `mirror` and the
 * mesh editor's `mirror` operation both run it. It sits in `core`, not with the other generators in the logic package,
 * because the editor's operation runs in a page that may load no logic
 */

export type MeshPoint = [number, number, number];
/** A texture coordinate `[u, v]` of a vertex */
export type MeshUv = [number, number];

/** A `custom` geometry as written to state */
export interface CustomGeometry {
    readonly kind: 'custom';
    readonly vertices: MeshPoint[];
    readonly faces: number[][];
    readonly shading?: 'flat' | 'smooth';
    /** One texture coordinate per vertex, when the geometry has them */
    readonly uvs?: MeshUv[];
}

/** Vertices this close to a mirror's plane are on it: shared by both halves, not copied */
export const DEFAULT_MIRROR_WELD = 0.0001;
/** The axes a mirror's plane is at right angles to */
export const MIRROR_AXES = ['x', 'y', 'z'] as const;
export type MirrorAxis = (typeof MIRROR_AXES)[number];

const round = (value: number): number => {
    const rounded = Math.round(value * 1e4) / 1e4;
    return Object.is(rounded, -0) ? 0 : rounded;
};

/**
 * The geometry and its mirror image across the plane at right angles to `axis` (x by default) through the origin, as one
 * mesh: a model's one half made whole. Vertices within `weld` (0.0001 by default) of the plane are put on it and shared
 * by both halves, so the halves join; a face that lies wholly on the plane is left out, as it would be inside. The
 * mirrored faces are turned so they look outwards. Texture coordinates, when the geometry has one per vertex, are copied
 * to the mirrored vertices. The shading is the geometry's, flat when it has none; numbers keep 4
 * decimals. The caller reads the geometry and checks the axis, the weld and the limits of the result (the logic
 * function `mirror` with `readCustomGeometry`, the editor with `readPoly`)
 */
export function mirror(geometry: Omit<CustomGeometry, 'kind'>, axis: MirrorAxis = 'x', weld = DEFAULT_MIRROR_WELD): CustomGeometry {
    const { vertices, faces, shading, uvs } = geometry;
    const keepUvs = uvs !== undefined && uvs.length === vertices.length;
    const outUvs: MeshUv[] = keepUvs ? uvs.map((uv) => [uv[0], uv[1]]) : [];
    const at = MIRROR_AXES.indexOf(axis);
    const onPlane = vertices.map((point) => Math.abs(point[at] as number) <= weld);
    const out: MeshPoint[] = vertices.map((point, i) => point.map((n, k) => (k === at && onPlane[i] ? 0 : round(n))) as MeshPoint);
    const image = vertices.map((point, i) => {
        if (onPlane[i]) return i;
        out.push(point.map((n, k) => round(k === at ? -n : n)) as MeshPoint);
        if (keepUvs) outUvs.push([...(uvs[i] as MeshUv)]);
        return out.length - 1;
    });
    const kept = faces.filter((face) => !face.every((index) => onPlane[index]));
    return {
        kind: 'custom',
        vertices: out,
        faces: [...kept.map((face) => [...face]), ...kept.map((face) => face.map((index) => image[index] as number).reverse())],
        shading: shading ?? 'flat',
        ...(keepUvs && { uvs: outUvs })
    };
}

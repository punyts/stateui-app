/**
 * Affine transforms of the plane, in the form SVG's `matrix()` writes them. Pure numbers: nothing here touches a DOM.
 */

/** An affine transform `[a, b, c, d, e, f]`: `x' = a x + c y + e`, `y' = b x + d y + f`. */
export type Matrix = readonly [number, number, number, number, number, number];

/** The transform that moves nothing. */
export const IDENTITY_MATRIX: Matrix = Object.freeze([1, 0, 0, 1, 0, 0]) as Matrix;

/** The product `m * n`: `n` applies first. */
export function multiplyMatrix(m: Matrix, n: Matrix): Matrix {
    return [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5]
    ];
}

/** The point `[x, y]` moved by `m`. */
export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** True when `m` moves nothing, within `epsilon`. */
export function isIdentityMatrix(m: Matrix, epsilon = 1e-9): boolean {
    return m.every((value, index) => Math.abs(value - (IDENTITY_MATRIX[index] as number)) <= epsilon);
}

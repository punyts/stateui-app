import { isKeyName } from '../blueprint/declaration.js';

/** The most sockets a composed prop may name */
export const MAX_SOCKETS = 32;

/** The largest coordinate a socket may have, either way, in metres from the prop's origin */
export const MAX_SOCKET_COORDINATE = 1_000;

/** One socket: where a figure or another prop meets the prop, and optionally the way it faces there */
export interface ComposedSocket {
    readonly at: readonly [number, number, number];
    /** A direction `[x, y, z]`, not all zero: the way a figure at the socket faces (a chair's seat faces +z) */
    readonly facing?: readonly [number, number, number];
}

/**
 * The named points of a composed 3D prop (docs/design/scene-org.md): `{ at: [x, y, z], facing? }` in metres from its
 * origin on the floor at its centre, front +z. The 3D counterpart of a shape's anchors
 */
export type ComposedSockets = Readonly<Record<string, ComposedSocket>>;

const isFinite3 = (value: unknown, limit: number): value is [number, number, number] =>
    Array.isArray(value) && value.length === 3 && value.every((each) => typeof each === 'number' && Number.isFinite(each) && Math.abs(each) <= limit);

/**
 * Why `value` is no sockets map, as a phrase, or undefined when it is one: an object of at most `MAX_SOCKETS` names
 * (each a key name, such as `seat` or `shelf1`) to `{ at: [x, y, z], facing?: [x, y, z] }`, `at` within
 * `MAX_SOCKET_COORDINATE` and `facing` a direction that is not all zero
 */
export function socketsProblem(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'must be an object of socket name to { at, facing? }';
    const entries = Object.entries(value);
    if (entries.length > MAX_SOCKETS) return `may name at most ${MAX_SOCKETS} sockets`;
    for (const [name, socket] of entries) {
        if (!isKeyName(name)) return `has a name that is not a key name (a letter, then letters and digits): ${name}`;
        if (typeof socket !== 'object' || socket === null || Array.isArray(socket)) return `${name} must be { at: [x, y, z], facing? }`;
        const keys = Object.keys(socket);
        if (keys.some((key) => key !== 'at' && key !== 'facing')) return `${name} may hold only at and facing`;
        const { at, facing } = socket as { at?: unknown; facing?: unknown };
        if (!isFinite3(at, MAX_SOCKET_COORDINATE)) return `${name}.at must be three finite numbers within ${MAX_SOCKET_COORDINATE} metres of the origin`;
        if (facing !== undefined && (!isFinite3(facing, 1) || facing.every((each) => each === 0))) {
            return `${name}.facing must be a direction [x, y, z] of numbers from -1 to 1, not all zero`;
        }
    }
    return undefined;
}

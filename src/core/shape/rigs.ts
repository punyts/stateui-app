import type { JsonValue } from '../types.js';

/**
 * The rig families (docs/design/scene-org.md): closed lists of bone names, the parent of each and the direction it
 * points at rest. Every member of a family stands in the same rest pose (y up, front +z, feet on y 0, limbs straight
 * down), so a clip of the family turns any member's bones the same way
 */
export const RIG_FAMILY_NAMES = ['biped', 'quadruped', 'bird', 'chain', 'hand', 'arm'] as const;

export type RigFamilyName = (typeof RIG_FAMILY_NAMES)[number];

/** One bone of a family: its parent (none for the root) and the unit direction from its head to its tail at rest */
export interface RigBone {
    readonly parent?: string;
    readonly direction: readonly [number, number, number];
}

export type RigFamily = Readonly<Record<string, RigBone>>;

/** How far, in degrees, a skin's bone may point from its family's rest direction */
export const MAX_REST_ANGLE = 20;

/** The prefix of a bone a figure adds beyond its family's (hair, a cape), which clips never key: `xHairL` */
export const EXTRA_BONE = /^x[A-Z0-9]/;

const UP = [0, 1, 0] as const;
const DOWN = [0, -1, 0] as const;
const FRONT = [0, 0, 1] as const;
const BACK = [0, 0, -1] as const;
const LEFT = [1, 0, 0] as const;
const RIGHT = [-1, 0, 0] as const;

function unit(x: number, y: number, z: number): readonly [number, number, number] {
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
}

/** Both sides of a limb: each bone named with `L` (the figure's left, +x) and `R` (its right, −x) */
function sides(bones: readonly (readonly [string, string | undefined, readonly [number, number, number]])[]): Record<string, RigBone> {
    const out: Record<string, RigBone> = {};
    for (const side of ['L', 'R'] as const) {
        for (const [name, parent, [x, y, z]] of bones) {
            const sided = (bone: string): string => (bones.some(([each]) => each === bone) ? `${bone}${side}` : bone);
            out[`${name}${side}`] = { ...(parent !== undefined && { parent: sided(parent) }), direction: side === 'L' ? [x, y, z] : [-x, y, z] };
        }
    }
    return out;
}

function chain(prefix: string, count: number, root: string | undefined, direction: readonly [number, number, number]): Record<string, RigBone> {
    const out: Record<string, RigBone> = {};
    for (let index = 1; index <= count; index += 1) {
        const parent = index === 1 ? root : `${prefix}${index - 1}`;
        out[`${prefix}${index}`] = { ...(parent !== undefined && { parent }), direction };
    }
    return out;
}

/** The families by name: the one closed list figures and clips keep to */
export const RIG_FAMILIES: Readonly<Record<RigFamilyName, RigFamily>> = {
    biped: {
        hips: { direction: UP },
        spine: { parent: 'hips', direction: UP },
        chest: { parent: 'spine', direction: UP },
        neck: { parent: 'chest', direction: UP },
        head: { parent: 'neck', direction: UP },
        ...sides([
            ['shoulder', 'chest', LEFT],
            ['upperArm', 'shoulder', DOWN],
            ['forearm', 'upperArm', DOWN],
            ['hand', 'forearm', DOWN]
        ]),
        ...sides([
            ['thigh', 'hips', DOWN],
            ['shin', 'thigh', DOWN],
            ['foot', 'shin', FRONT],
            ['toe', 'foot', FRONT]
        ])
    },
    quadruped: {
        hips: { direction: FRONT },
        spine: { parent: 'hips', direction: FRONT },
        chest: { parent: 'spine', direction: FRONT },
        neck: { parent: 'chest', direction: unit(0, 1, 1) },
        head: { parent: 'neck', direction: FRONT },
        jaw: { parent: 'head', direction: FRONT },
        earL: { parent: 'head', direction: UP },
        earR: { parent: 'head', direction: UP },
        ...chain('tail', 3, 'hips', BACK),
        ...sides([
            ['frontUpper', 'chest', DOWN],
            ['frontLower', 'frontUpper', DOWN],
            ['frontPaw', 'frontLower', FRONT]
        ]),
        ...sides([
            ['hindThigh', 'hips', DOWN],
            ['hindShin', 'hindThigh', DOWN],
            ['hindHock', 'hindShin', DOWN],
            ['hindPaw', 'hindHock', FRONT]
        ])
    },
    bird: {
        hips: { direction: FRONT },
        spine: { parent: 'hips', direction: FRONT },
        chest: { parent: 'spine', direction: FRONT },
        neck1: { parent: 'chest', direction: UP },
        neck2: { parent: 'neck1', direction: UP },
        head: { parent: 'neck2', direction: FRONT },
        beak: { parent: 'head', direction: FRONT },
        tail: { parent: 'hips', direction: BACK },
        ...sides([
            ['wingUpper', 'chest', LEFT],
            ['wingLower', 'wingUpper', LEFT],
            ['wingTip', 'wingLower', LEFT]
        ]),
        ...sides([
            ['thigh', 'hips', DOWN],
            ['shin', 'thigh', DOWN],
            ['foot', 'shin', FRONT]
        ])
    },
    chain: chain('seg', 12, undefined, BACK),
    hand: {
        wrist: { direction: UP },
        ...chain('thumb', 3, 'wrist', unit(1, 1, 0)),
        ...chain('index', 3, 'wrist', UP),
        ...chain('middle', 3, 'wrist', UP),
        ...chain('ring', 3, 'wrist', UP),
        ...chain('little', 3, 'wrist', UP)
    },
    arm: {
        base: { direction: UP },
        turret: { parent: 'base', direction: UP },
        upperArm: { parent: 'turret', direction: UP },
        forearm: { parent: 'upperArm', direction: UP },
        wrist: { parent: 'forearm', direction: UP },
        gripL: { parent: 'wrist', direction: UP },
        gripR: { parent: 'wrist', direction: UP }
    }
};

/** True for the name of a rig family */
export function isRigFamily(value: unknown): value is RigFamilyName {
    return typeof value === 'string' && (RIG_FAMILY_NAMES as readonly string[]).includes(value);
}

/** One way a skin or a clip breaks its family: the path under the value checked and the bone, as a phrase */
export interface RigIssue {
    /** The path below the checked value: `bones.thighL` of a skin, `3.pose.tailL` of a clip's keys */
    readonly path: string;
    readonly bone: string;
    readonly reason: string;
}

const isObject = (value: JsonValue | undefined): value is { [key: string]: JsonValue } =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isVector = (value: JsonValue | undefined): value is [number, number, number] =>
    Array.isArray(value) && value.length === 3 && value.every((each) => typeof each === 'number' && Number.isFinite(each));

/**
 * How a skeleton (`{ bones }`, a mesh's `skin`) breaks its family: a bone of the family it lacks, a family bone with
 * another parent or pointing more than `MAX_REST_ANGLE` degrees from its rest direction, or a bone the family lacks
 * that is not `x`-prefixed. A value that is not a skeleton gives none: the `skin` validator reports it
 */
export function rigSkinIssues(family: RigFamilyName, skin: JsonValue | undefined): RigIssue[] {
    if (!isObject(skin) || !isObject(skin.bones)) return [];
    const bones = skin.bones;
    const rig = RIG_FAMILIES[family];
    const issues: RigIssue[] = [];
    for (const [name, rest] of Object.entries(rig)) {
        const bone = bones[name];
        if (!isObject(bone)) {
            issues.push({ path: 'bones', bone: name, reason: `lacks the ${family} bone` });
            continue;
        }
        const parent = typeof bone.parent === 'string' ? bone.parent : undefined;
        if (parent !== rest.parent) {
            issues.push({ path: `bones.${name}`, bone: name, reason: rest.parent === undefined ? 'must be the root, with no parent' : `must have the parent ${rest.parent}` });
            continue;
        }
        if (!isVector(bone.head) || !isVector(bone.tail)) continue;
        const [hx, hy, hz] = bone.head;
        const [tx, ty, tz] = bone.tail;
        const length = Math.hypot(tx - hx, ty - hy, tz - hz);
        const [dx, dy, dz] = rest.direction;
        const cosine = length === 0 ? -1 : ((tx - hx) * dx + (ty - hy) * dy + (tz - hz) * dz) / length;
        const degrees = (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI;
        if (degrees > MAX_REST_ANGLE) {
            issues.push({ path: `bones.${name}`, bone: name, reason: `points more than ${MAX_REST_ANGLE} degrees from its rest direction` });
        }
    }
    for (const name of Object.keys(bones)) {
        if (Object.hasOwn(rig, name) || EXTRA_BONE.test(name)) continue;
        issues.push({ path: `bones.${name}`, bone: name, reason: `is not a ${family} bone; a bone beyond the family's is named with an x prefix (xHairL)` });
    }
    return issues;
}

/**
 * How a clip's keys (the `keys` of a `keyframes` animation) break its family: each bone a key's `pose` turns that is
 * not a bone of the family (an `x`-prefixed bone included: clips never key them)
 */
export function rigClipIssues(family: RigFamilyName, keys: JsonValue | undefined): RigIssue[] {
    if (!Array.isArray(keys)) return [];
    const rig = RIG_FAMILIES[family];
    const issues: RigIssue[] = [];
    keys.forEach((key, index) => {
        if (!isObject(key) || !isObject(key.pose)) return;
        for (const bone of Object.keys(key.pose)) {
            if (!Object.hasOwn(rig, bone)) issues.push({ path: `${index}.pose.${bone}`, bone, reason: `is not a ${family} bone` });
        }
    });
    return issues;
}

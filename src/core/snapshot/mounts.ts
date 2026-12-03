import { cloneJson, isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import type { AppInstance } from './instance.js';

/**
 * One layer of a person's mounts as the runtime lays it (docs/design/instance-layers-and-history.md, "Mounts"): a
 * branch someone shared, its value laid at `path` (under `$.app` or `$.screens`), or where the person's own instance
 * goes among them (`own`)
 */
export type MountLayer = { readonly own: true } | { readonly path: string; readonly value?: JsonValue };

/** The key of `$.mounts` that says where the person's own instance goes among the mounts */
export const OWN_MOUNT = 'own';

/** The most mounts one instance keeps */
export const MAX_MOUNTS = 16;

/** A path a mount may be laid at: `$.app` or `$.screens.<name>` and below, never data, a route or a theme */
const MOUNT_PATH = /^\$\.(app|screens\.[A-Za-z][A-Za-z0-9_-]*)(\.[A-Za-z_$][A-Za-z0-9_$-]*)*$/;

/** True for a path a branch may be mounted at */
export function isMountPath(path: string): boolean {
    return MOUNT_PATH.test(path) && path.length <= 500 && !path.split('.').includes('__proto__');
}

/** True when `path` is the mount's path or below it */
export function isUnder(path: string, mountPath: string): boolean {
    return path === mountPath || path.startsWith(`${mountPath}.`);
}

/** The articulation layer of a branch: the value set at its path in an empty instance */
function branchLayer(path: string, value: JsonValue | undefined): AppInstance {
    const layer: AppInstance = { app: {}, screens: {} };
    if (value === undefined) return layer;
    const [, root, ...steps] = path.split('.');
    let container: JsonObject = root === 'app' ? layer.app : layer.screens;
    if (steps.length === 0) {
        if (isObject(value)) layer.app = cloneJson(value) as JsonObject;
        return layer;
    }
    for (const step of steps.slice(0, -1)) {
        const next: JsonObject = {};
        container[step] = next;
        container = next;
    }
    container[steps[steps.length - 1] as string] = cloneJson(value);
    return layer;
}

/**
 * The layers of an instance with its mounts, lowest first: each mount's branch as a layer of its own, and the instance
 * where `own` stands among them (first, under every mount, when the mounts do not name it). A mount with no value
 * (its share heard nothing yet, or ended) lays nothing
 */
export function mountedLayers(instance: AppInstance | undefined, mounts: readonly MountLayer[] | undefined): AppInstance[] {
    const layers: AppInstance[] = [];
    const list = mounts ?? [];
    const placed = list.some((mount) => 'own' in mount);
    if (!placed && instance !== undefined) layers.push(instance);
    for (const mount of list) {
        if ('own' in mount) {
            if (instance !== undefined) layers.push(instance);
        } else if (mount.value !== undefined) layers.push(branchLayer(mount.path, mount.value));
    }
    return layers;
}

/**
 * Which layer a write at `path` goes to (docs/design/instance-layers-and-history.md, "Mounts"): the highest mount above
 * the person's own instance whose branch holds the path, by its index in `mounts`, or `own` when no mount above the
 * instance holds it
 */
export function mountOf(path: string, mounts: readonly MountLayer[]): number | 'own' {
    const ownAt = mounts.findIndex((mount) => 'own' in mount);
    for (let index = mounts.length - 1; index > ownAt; index--) {
        const mount = mounts[index] as MountLayer;
        if (!('own' in mount) && isUnder(path, mount.path)) return index;
    }
    return 'own';
}

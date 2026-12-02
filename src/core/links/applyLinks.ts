import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { RUNTIME_PATHS } from './runtimePath.js';
import type { Link, LinkStore } from './types.js';

/** What `applyLinks` created per store, so applying twice does not notify twice */
const applied = new WeakMap<object, Map<string, string>>();

function fromPath(link: Link): string {
    return `${link.statePath}.${link.key}`;
}

function isCycle(from: string, target: string): boolean {
    return target === from || target.startsWith(`${from}.`) || from.startsWith(`${target}.`);
}

/**
 * Makes the exposed property a node reference reaches exist before the link is made: each missing object of the
 * node's runtime branch is written (the store creates no parents), and a missing property becomes an alias of
 * `$.runtime.empty`, which the component re-points when it starts (a list points `current` at the selected record)
 */
function prepareExposed(store: LinkStore, exposed: string): void {
    if (store.set === undefined || store.get(exposed) !== undefined) return;
    const segments = exposed.split('.');
    for (let length = 3; length < segments.length; length += 1) {
        const prefix = segments.slice(0, length).join('.');
        if (store.get(prefix) === undefined) store.set(prefix, {});
    }
    store.link(exposed, RUNTIME_PATHS.empty);
}

/**
 * Creates a store link for each entry (`store.link(statePath.key, target)`). A refused link is
 * `SUI-LINK-CYCLE` when the target is the property, inside it, above it or loops back through other links,
 * and `SUI-LINK-MISSING` when the target does not exist; both carry the node path. A field of a `$.data` record the
 * record does not hold (an optional field left out of a sample record) is linked while the record exists: the
 * property reads empty until a write makes the field. Idempotent: a link already
 * applied to the store with the same target is skipped, and one with a new target is re-pointed. Every link is
 * tried; the errors of the refused ones are returned
 */
/** A target below a record of `$.data` (`$.data.<binding>.<key>.<field>`), linked while its record exists */
const DATA_FIELD = /^\$\.data\.[^.]+\.[^.]+\./;

export function applyLinks(store: LinkStore, links: readonly Link[]): BuildError[] {
    const errors: BuildError[] = [];
    const done = applied.get(store) ?? new Map<string, string>();
    applied.set(store, done);

    for (const link of links) {
        const from = fromPath(link);
        if (done.get(from) === link.target) continue;

        if (link.exposed !== undefined) prepareExposed(store, link.exposed);
        const options = link.allowMissing || DATA_FIELD.test(link.target) ? { allowMissing: true } : undefined;
        if (store.link(from, link.target, options)) {
            done.set(from, link.target);
            continue;
        }

        const missing = !isCycle(from, link.target) && !link.allowMissing && store.get(link.target) === undefined;
        const details = { target: link.target, path: link.statePath, statePath: link.statePath };
        errors.push(buildError(missing ? 'SUI-LINK-MISSING' : 'SUI-LINK-CYCLE', details));
    }
    return errors;
}

/** True when `applyLinks` has made this link in the store, pointing at its target now */
export function isLinkApplied(store: LinkStore, link: Link): boolean {
    return applied.get(store)?.get(fromPath(link)) === link.target;
}

/** Removes the store links `applyLinks` created for these entries. Listeners stay registered; remove them with `off` */
export function disposeLinks(store: LinkStore, links: readonly Link[]): void {
    const done = applied.get(store);
    for (const link of links) {
        const from = fromPath(link);
        if (done?.has(from)) {
            store.unlink(from);
            done.delete(from);
        }
    }
}

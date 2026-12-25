/** A store as `setWithParents` uses it: reads a path, and sets one with an origin */
export interface ParentedStore {
    get(path: never): unknown;
    set(path: never, value: never, origin?: never): boolean;
}

/**
 * Sets `value` at `path`, with the objects that lead to it where the store holds none: a store writes nothing below a
 * missing parent, and a working value an embedding app writes may come before the logic that starts its branch. The
 * write is one set, at the nearest parent the store holds. Returns whether the store took it
 */
export function setWithParents(store: ParentedStore, path: string, value: unknown, origin?: unknown): boolean {
    const steps = path.split('.');
    let at = steps.length - 1;
    while (at > 1 && store.get(steps.slice(0, at).join('.') as never) === undefined) at -= 1;
    const written = steps.slice(at + 1).reduceRight<unknown>((inner, step) => ({ [step]: inner }), value);
    return store.set(steps.slice(0, at + 1).join('.') as never, written as never, origin as never);
}

import type { ComponentLibrary } from '../resolve/index.js';

/** The library each mounted app's store was mounted with, so a record view resolves its slots' node references */
const LIBRARIES = new WeakMap<object, ComponentLibrary>();

/** Records the library a store's app was mounted with; the mount calls it once */
export function setStoreLibrary(store: object, library: ComponentLibrary): void {
    LIBRARIES.set(store, library);
}

/** The library a store's app was mounted with; undefined for a store no app was mounted on */
export function storeLibrary(store: object): ComponentLibrary | undefined {
    return LIBRARIES.get(store);
}

import { report } from '@punyts/core';
import { buildError } from '../core/errors/index.js';
import type { BuildError } from '../core/errors/index.js';
import type { FunctionCatalog } from '../core/functions/index.js';
import type { ComponentOverlays } from '../core/locale/index.js';
import { entryShape } from '../core/resolve/index.js';
import type { ComponentLibrary, LibraryEntry } from '../core/resolve/index.js';
import type { JsonObject, JsonValue, Node } from '../core/types.js';
import { createChunkLoader } from './chunkLoader.js';
import type { ChunkLoaderOptions } from './chunkLoader.js';

/** The global each runtime package script sets one entry of, by package name */
export const PACKAGES_GLOBAL = '__stateuiPackages';

/** The global the `core` package publishes the modules other packages import on, by module key */
export const MODULES_GLOBAL = '__stateuiModules';

/**
 * The package that holds the logic engine and runs a document's `logic` (docs/design/stateui-runtime-packages.md). It has
 * no components: it loads for a document with `logic`, and installs the logic validator and the browser logic
 */
export const LOGIC_PACKAGE = 'logic';

/**
 * What a runtime package script puts in `globalThis.__stateuiPackages[<name>]` (docs/design/stateui-runtime-packages.md):
 * its components' library entries (all that validation and mounting read), `register` for their elements, the
 * functions of its components and their locale overlays
 */
export interface RuntimePackage {
    readonly components: Readonly<Record<string, LibraryEntry>>;
    /** Defines the package's elements on the page's own window */
    register(window: Window): void;
    readonly functions?: FunctionCatalog;
    readonly overlays?: ComponentOverlays;
}

/** One package of the manifest the `core` package carries: its script beside core's, its components and the packages it needs */
export interface PackageManifestEntry {
    /** `<hash>.js` */
    readonly script: string;
    readonly components: readonly string[];
    /** The packages it reads modules of, or whose components its composed components use, which load first; never `core` */
    readonly needs: readonly string[];
}

/** The packages other than `core`, by name */
export type PackageManifest = Readonly<Record<string, PackageManifestEntry>>;

export interface PackageSetOptions extends ChunkLoaderOptions {
    /** The `core` package, installed at once */
    readonly core: RuntimePackage;
    readonly manifest: PackageManifest;
    /** What a node whose package did not load is mounted as, so the rest of its document mounts */
    readonly placeholder: Node;
}

/**
 * The runtime packages of one page: the library, functions and overlays they have added so far, shared by every runtime
 * of the page, and their loads
 */
export interface PackageSet {
    /** The component library: `core`'s entries, and each package's once it loaded. The same object as it grows */
    readonly library: ComponentLibrary;
    /** The component overlays of the packages loaded so far. The same object as it grows */
    readonly componentOverlays: ComponentOverlays;
    /** The function catalogs of the packages loaded so far */
    functions(): readonly FunctionCatalog[];
    /**
     * Starts the loads of the packages the components named in `values` are in, and of the `logic` package for a value
     * with `logic` (an app document), with the packages those need, in parallel. Undefined when nothing is left to wait
     * for: every such package has loaded or failed. The promise never rejects
     */
    prepare(values: readonly unknown[]): Promise<void> | undefined;
    /**
     * `value` with every node whose package failed replaced by the placeholder, and a `SUI-PACKAGE-LOAD` for each, under
     * `path`. When the `logic` package failed, a document at `$` loses its `logic`, with a `SUI-PACKAGE-LOAD` at `$.logic`
     */
    substitute<T>(value: T, path: string): { value: T; errors: BuildError[] };
    /** True for an error event of a package script still loading */
    owns(event: Event): boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The component names `value` uses: every string `component` of an object, at any depth */
export function componentNames(value: unknown, found: Set<string> = new Set()): Set<string> {
    if (Array.isArray(value)) {
        for (const item of value) componentNames(item, found);
    } else if (isRecord(value)) {
        if (typeof value['component'] === 'string') found.add(value['component']);
        for (const item of Object.values(value)) componentNames(item, found);
    }
    return found;
}

/** A path of a component's function, which names the component (`$.components.<component>.functions.<name>`) */
const FUNCTION_PATH = /^\$\.components\.([A-Za-z][A-Za-z0-9]*)\.functions\./;

/**
 * The components whose functions `value` runs: every string at any depth that is the path of a component's function,
 * as a logic unit names one in `run` or `function`. A page whose logic runs them needs their package, though it may
 * draw none of them
 */
export function functionComponents(value: unknown, found: Set<string> = new Set()): Set<string> {
    if (typeof value === 'string') {
        const named = FUNCTION_PATH.exec(value);
        if (named) found.add(named[1] as string);
    } else if (Array.isArray(value)) {
        for (const item of value) functionComponents(item, found);
    } else if (isRecord(value)) {
        for (const item of Object.values(value)) functionComponents(item, found);
    }
    return found;
}

/**
 * The component whose package draws vector images. A node that sets or links a property with the `vectorImage`
 * validator (an `image` or `avatar` drawn from shapes) needs that package, though its own component is in another
 */
export const VECTOR_COMPONENT = 'drawing';

/** True when `value` holds a node that sets or links a vector image property of its component, at any depth */
export function setsVectorImage(value: unknown, library: ComponentLibrary): boolean {
    if (Array.isArray(value)) return value.some((item) => setsVectorImage(item, library));
    if (!isRecord(value)) return false;
    const shape = typeof value['component'] === 'string' ? entryShape(library[value['component']]) : undefined;
    if (shape !== undefined) {
        for (const key of Object.keys(value)) {
            const name = key.startsWith('<-') ? key.slice(2) : key;
            if (shape.properties[name]?.validators.vectorImage === true) return true;
        }
    }
    return Object.values(value).some((item) => setsVectorImage(item, library));
}

/** True for an app document with `logic`, which runs only once the `logic` package has loaded */
function hasLogic(value: unknown): boolean {
    return isRecord(value) && value['logic'] !== undefined;
}

function isPackage(value: unknown): value is RuntimePackage {
    return isRecord(value) && isRecord(value['components']) && typeof value['register'] === 'function';
}

/**
 * The packages of a page. `core` is installed at once; another package loads, once for the life of the page, the first
 * time a document names one of its components: its script (`<base><hash>.js`) sets its entry of `__stateuiPackages`,
 * which adds its entries to the library, defines its elements and adds its functions and overlays. A package that fails
 * stays failed, and its components' nodes are mounted as the placeholder with `SUI-PACKAGE-LOAD`
 */
export function createPackageSet(window: Window, options: PackageSetOptions): PackageSet {
    const library: Record<string, LibraryEntry> = {};
    const componentOverlays: Record<string, Record<string, JsonObject>> = {};
    const catalogs: FunctionCatalog[] = [];
    const loader = createChunkLoader(window.document, options);
    const owner = new Map<string, string>();
    for (const [name, entry] of Object.entries(options.manifest)) for (const component of entry.components) owner.set(component, name);
    /** Packages whose load settled: true when installed, false when failed */
    const settled = new Map<string, boolean>();
    const loading = new Map<string, Promise<void>>();

    function install(runtimePackage: RuntimePackage): void {
        Object.assign(library, runtimePackage.components);
        runtimePackage.register(window);
        if (runtimePackage.functions !== undefined) catalogs.push(runtimePackage.functions);
        for (const [component, overlays] of Object.entries(runtimePackage.overlays ?? {})) componentOverlays[component] = { ...componentOverlays[component], ...overlays };
    }
    install(options.core);

    function load(name: string): Promise<void> {
        let started = loading.get(name);
        if (started !== undefined) return started;
        const entry = options.manifest[name] as PackageManifestEntry;
        // A package reads modules its needs publish when its script runs, so its needs load and install first
        started = Promise.all(entry.needs.map((need) => (options.manifest[need] === undefined ? Promise.resolve() : load(need))))
            .then(() => {
                const failed = entry.needs.find((need) => settled.get(need) === false);
                if (failed !== undefined) throw new Error(`the package it needs, ${failed}, did not load`);
                return loader.load({
                    file: entry.script,
                    chunk: name,
                    read: (view) => {
                        const table: unknown = (view as unknown as Record<string, unknown> | null)?.[PACKAGES_GLOBAL];
                        const found = isRecord(table) ? table[name] : undefined;
                        return isPackage(found) ? found : undefined;
                    }
                });
            })
            .then(
                (result) => {
                    install(result as RuntimePackage);
                    settled.set(name, true);
                },
                (error: unknown) => {
                    report.warning('A runtime package did not load', { package: name, reason: error instanceof Error ? error.message : String(error) });
                    settled.set(name, false);
                }
            );
        loading.set(name, started);
        return started;
    }

    return {
        library,
        componentOverlays,
        functions: () => catalogs.slice(),
        prepare(values) {
            const names = new Set<string>();
            for (const value of values) {
                componentNames(value, names);
                if (isRecord(value)) functionComponents(value['logic'], names);
            }
            if (values.some((value) => setsVectorImage(value, library))) names.add(VECTOR_COMPONENT);
            const packages = new Set([...names].flatMap((component) => owner.get(component) ?? []));
            if (options.manifest[LOGIC_PACKAGE] !== undefined && values.some(hasLogic)) packages.add(LOGIC_PACKAGE);
            const waits: Promise<void>[] = [];
            for (const name of packages) {
                if (!settled.has(name)) waits.push(load(name));
            }
            return waits.length === 0 ? undefined : Promise.all(waits).then(() => undefined);
        },
        substitute(value, path) {
            const errors: BuildError[] = [];
            const failed = (component: unknown): string | undefined => {
                if (typeof component !== 'string') return undefined;
                const name = owner.get(component);
                return name !== undefined && settled.get(name) === false ? name : undefined;
            };
            const walk = (item: unknown, at: string): unknown => {
                if (Array.isArray(item)) return item.map((each, index) => walk(each, `${at}.${index}`));
                if (!isRecord(item)) return item;
                const name = failed(item['component']);
                if (name !== undefined) {
                    errors.push(buildError('SUI-PACKAGE-LOAD', { component: item['component'] as string, path: at, name, statePath: at }));
                    return structuredClone(options.placeholder);
                }
                const out: Record<string, unknown> = {};
                for (const [key, each] of Object.entries(item)) out[key] = walk(each, `${at}.${key}`);
                return out;
            };
            if (settled.size === 0 || [...settled.values()].every(Boolean)) return { value, errors };
            let replaced = walk(value as JsonValue, path) as typeof value;
            // A document whose logic cannot run mounts without it; nothing else in the browser reads `logic`
            if (path === '$' && settled.get(LOGIC_PACKAGE) === false && hasLogic(replaced)) {
                const { logic: _logic, ...rest } = replaced as Record<string, unknown>;
                replaced = rest as typeof value;
                errors.push(buildError('SUI-PACKAGE-LOAD', { component: 'logic', path: '$.logic', name: LOGIC_PACKAGE, statePath: '$.logic' }));
            }
            return errors.length === 0 ? { value, errors } : { value: replaced, errors };
        },
        owns: (event) => loader.owns(event)
    };
}

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import type { Metafile, Plugin } from 'esbuild';

/**
 * The runtime packages (docs/design/stateui-runtime-packages.md), in load order. `core` is the runtime with the
 * everyday components and loads first; the component packages load when a document uses one of their components, and
 * `logic` (the logic engine, no components) when a document has `logic`. The 3D chunk of `@punyts/stateui-3d` is built
 * on its own
 */
export const PACKAGE_NAMES = ['core', 'standard', 'extended', 'graphics', 'logic'] as const;
export type PackageName = (typeof PACKAGE_NAMES)[number];

/** One package in the manifest: its script, its components and the packages it needs besides `core` */
export interface ManifestPackage {
    script: string;
    components: string[];
    needs: string[];
}

/** What a server reads to serve the runtime: the frame's core script, the page's core script and every package */
export interface RuntimeBundleManifest {
    /** The hash of the frame's `core` script */
    hash: string;
    /** The frame's `core` script, `<hash>.js`: the runtime page loads it */
    script: string;
    /** The page's `core` script (page-entry.ts), content-hashed too */
    page: string;
    /** Every package with its script; the servers serve each beside the core scripts */
    packages: Record<PackageName, ManifestPackage>;
    /** The names of every catalog component the packages were built with, so a server can tell when they are out of date */
    components: string[];
}

export interface RuntimeBundleOptions {
    /** The frame's entry file */
    entry: string;
    /** The page bundle's entry file */
    pageEntry: string;
    /** The folder the scripts and `manifest.json` are written to; files of earlier builds are removed from it */
    outDir: string;
    /** Most bytes the frame's `core` script may have gzipped; no gate when absent */
    coreGzipLimit?: number;
}

export const MANIFEST_FILE = 'manifest.json';
const HASH_LENGTH = 16;

/**
 * The gzip size gate of the frame's `core` script, a little above what it measured once `core` held only what the
 * sign-in and link pages use (2026-12-01: 283,608 bytes), raised by the key bindings, logic node commands and templated
 * texts every app runs (docs/design/stateui-page-gaps.md; 288,500 bytes), then lowered when the logic engine left
 * `core` for the `logic` package (239,406 bytes), and raised by the row and column sizing, overflow and label truncation
 * rules of the core components, with the property descriptions left out (docs/design/component-behaviour-vocabulary.md;
 * 246,203 bytes), and by `overflow: collapse` on tabs, nav and toolbar, whose more menu each of them draws (250,483 bytes), and by table column truncate, card overflow, drawer width and
 * region child widths (251,890 bytes), and by the `order` placement of rows and columns and the panel's measured
 * width and height (253,731 bytes), and by the `flow` layout and `clear` placement in each layout component's sheet
 * and the text's placeholder reads (256,038 bytes), and by the secondary and tertiary tones and the eight categories
 * of the shared sheet, which every component's sheet carries (261,302 bytes), and by the effect and effect colour of
 * every drawing shape and the built-in depth paints (262,370 bytes), and by a node written again keeping its components' runtime
 * properties except those the new node sets (263,040 bytes), and by the panel's `stow`, which moves a panel out past an edge
 * (263,286 bytes), and by a row's references to its own nodes, which each slot resolves with the library the mount
 * keeps for its store (263,511 bytes), and by a refused route's answer kept on its failure, a store alias made under an
 * aliased parent kept at the parent's target and the runtime nodes a written node keeps (265,254 bytes), and by a card's drag that lets go of the pointer and follows it on the window, so a drop lands on what is under it (265,461 bytes), and by the store holding the changes of a replacing set until its merge is done, so a listener below it never sees half the value (265,704 bytes), and by a field's `keepTyped`, which keeps what is typed over a value set from elsewhere while the control has the focus (267,468 bytes), and by the shape and layout errors that name their fix (268,201 bytes), and by the logic's vocabulary (its commands, their keys and the names its expressions call), which an editor checks logic against in the browser, and an on handler's `$event` (268,907 bytes), and by the browser effects (the clipboard, values kept in this browser) and `navigate`'s `tab` (269,303 bytes), and by the page's address as a browser effect and Back and Forward as `address.moved` (269,871 bytes), and by a panel's `measure`, which keeps where its children are for logic that places things around them (270,221 bytes), and by the working values an embedding app binds, written with the objects that lead to them and started inside an object the state holds part of (274,302 bytes), and by the presentation properties of the core components a theme can choose (error styles, action alignment, outline variants and the like; 280,139 bytes), and by each tone's and category's text colour in the shared sheet, which every component's sheet carries (282,990 bytes), and by the layout and shape errors that name the field a placement takes, the ends of a gap and an item field that takes a value (284,602 bytes), and by the looks a theme can choose for buttons, cards, stats, alerts, tables, lists, trees, the nav, tabs and modals (288,338 bytes), and by the second and third tiers of those looks: the core controls', fields' and overlays' (290,501 bytes), and by a row item that is no container, wrapping lines packed to their align, the hideBelow and showBelow placements, currency placeholders, a text's breaks, half stars and a menu item's count (291,933 bytes), and by the warnings on the colours a node fixes and the contrast of their pairs (293,524 bytes), and by building and reading mail messages and base64url as logic functions every expression may call (294,772 bytes), and by the hard IP catalog's refusal codes and its relay paths (297,058 bytes). Those pages load `core` alone, so `core` stays small: a component
 * that pushes it past the gate belongs in another package
 */
export const CORE_GZIP_LIMIT = 297_600;

const PACKAGES_GLOBAL = '__stateuiPackages';
const MODULES_GLOBAL = '__stateuiModules';
const CORE_MODULE = 'virtual:runtime-core';
const OVERLAY_FILE = /^(.+)\.locale\.([a-z]+(?:-[a-z0-9]+)*)\.json$/;

const require = createRequire(import.meta.url);

const here = dirname(fileURLToPath(import.meta.url));
/** This library's built modules */
const DIST = join(here, '..', 'dist');

/**
 * The barrels of this library the runtime packages read: the full ones hold the logic engine, models and versions, which
 * `core` must not (`src/runtimeIndex.ts`, `src/core/runtimeIndex.ts`)
 */
const ALIASES: Readonly<Record<string, string>> = {
    '@punyts/stateui-app': join(DIST, 'runtimeIndex.js'),
    '@punyts/stateui-app/core': join(DIST, 'core', 'runtimeIndex.js')
};

/** What the `logic` package runs: the browser logic, which installs itself and the logic validator when it loads */
const LOGIC_ENTRY = join(DIST, 'dom', 'mount', 'logic.js');

/** The modules of the logic engine, models and versions, and the browser logic: never in `core` */
const LOGIC_MODULE = /^stateui-app\/dist\/(core\/(logic|models|versions)\/|dom\/mount\/logic\.js$)/;

/** The folder every module key is relative to: the workspace, the parent of this library */
const ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));

interface CatalogComponent {
    name: string;
    tier: 'root' | 'shape' | 'composed';
    package?: string;
    tag?: string;
    shape?: Record<string, unknown>;
    placement?: unknown;
    tree?: unknown;
}

/** The library's components with what the runtime reads; read on the server, it never ships whole */
function readCatalog(): { folder: string; components: CatalogComponent[] } {
    const file = require.resolve('@punyts/stateui-components/catalog.json');
    const catalog = require(file) as { components: CatalogComponent[] };
    return { folder: dirname(file), components: catalog.components };
}

/** A table of properties without their descriptions, which only agents read; a map's items table is cut the same way */
function withoutDescriptions(table: unknown): unknown {
    if (typeof table !== 'object' || table === null || Array.isArray(table)) return table;
    return Object.fromEntries(
        Object.entries(table).map(([name, property]) => {
            if (typeof property !== 'object' || property === null || Array.isArray(property)) return [name, property];
            const { description: _description, ...rest } = property as Record<string, unknown>;
            return [name, typeof rest['items'] === 'object' ? { ...rest, items: withoutDescriptions(rest['items']) } : rest];
        })
    );
}

/**
 * A component's library entry, as `libraryFromCatalog` makes it, without the shape's summary and the property
 * descriptions, which only search and agents read
 */
function libraryEntry(component: CatalogComponent): unknown {
    if (component.tier === 'composed') return { tier: 'composed', tree: component.tree };
    const { summary: _summary, ...full } = component.shape ?? {};
    const shape: Record<string, unknown> = { ...full, properties: withoutDescriptions(full['properties']) };
    if (full['placement'] !== undefined) shape['placement'] = withoutDescriptions(full['placement']);
    if (component.tier === 'shape') return { tier: 'shape', shape };
    return { tier: 'root', tag: component.tag, shape: component.placement === undefined ? shape : { ...shape, placement: withoutDescriptions(component.placement) } };
}

/** The component names a composed tree uses */
function treeComponents(node: unknown, found: Set<string> = new Set()): Set<string> {
    if (Array.isArray(node)) for (const item of node) treeComponents(item, found);
    else if (typeof node === 'object' && node !== null) {
        const record = node as Record<string, unknown>;
        if (typeof record['component'] === 'string') found.add(record['component']);
        for (const value of Object.values(record)) treeComponents(value, found);
    }
    return found;
}

/** A module's key in `__stateuiModules`: its real path relative to the workspace, with forward slashes */
function keyOf(path: string): string {
    return relative(ROOT, realpathSync(path)).split(sep).join('/');
}

/** The keys of the files a metafile lists, real files only (no virtual modules) */
function inputKeys(metafile: Metafile, workingDir: string): Set<string> {
    const keys = new Set<string>();
    for (const input of Object.keys(metafile.inputs)) {
        // A virtual module (`pkg:`, `core-module:`) or the entry given as text is no file
        const absolute = resolve(workingDir, input);
        if (existsSync(absolute)) keys.add(keyOf(absolute));
    }
    return keys;
}

/**
 * The source of one package's module: imports of its components' modules, function modules and overlays, and the
 * package object. A component of tier `root` has a module (`<name>.js`), a function module when the library has one
 * (`dist/functions/<name>.js`) and its overlays (`<name>.locale.<code>.json`); `shape` and `composed` components have
 * their overlays only
 */
function packageSource(name: PackageName, components: readonly CatalogComponent[], folder: string): string {
    const functionsFolder = join(folder, '..', 'functions');
    const overlayFiles = readdirSync(folder).filter((file) => OVERLAY_FILE.test(file)).sort();
    const lines: string[] = name === 'logic' ? [`import ${JSON.stringify(LOGIC_ENTRY)};`] : [];
    const elements: string[] = [];
    const functions: string[] = [];
    const overlays: string[] = [];
    for (const component of components) {
        if (component.tier === 'root') {
            lines.push(`import * as element${elements.length} from ${JSON.stringify(join(folder, `${component.name}.js`))};`);
            elements.push(`element${elements.length}`);
        }
        const functionsFile = join(functionsFolder, `${component.name}.js`);
        if (existsSync(functionsFile)) {
            lines.push(`import { FUNCTIONS as functions${functions.length} } from ${JSON.stringify(functionsFile)};`);
            functions.push(`functions${functions.length}`);
        }
        for (const file of overlayFiles) {
            const match = OVERLAY_FILE.exec(file);
            if (match?.[1] !== component.name) continue;
            lines.push(`import overlay${overlays.length} from ${JSON.stringify(join(folder, file))} with { type: 'json' };`);
            overlays.push(`[${JSON.stringify(component.name)}, ${JSON.stringify(match[2])}, overlay${overlays.length}]`);
        }
    }
    if (functions.length > 0) lines.push(`import { componentFunctionCatalog } from ${JSON.stringify(join(functionsFolder, 'catalog.js'))};`);
    const entries: Record<string, unknown> = {};
    for (const component of components) entries[component.name] = libraryEntry(component);
    lines.push(
        `const elements = [${elements.join(', ')}];`,
        'const overlays = {};',
        `for (const [component, code, overlay] of [${overlays.join(', ')}]) (overlays[component] ??= {})[code] = overlay;`,
        `export const runtimePackage = {`,
        `    components: ${JSON.stringify(entries)},`,
        '    register(window) {',
        `        if (window.customElements !== globalThis.customElements) throw new Error('register needs the window the page runs in');`,
        '        for (const element of elements) if (!window.customElements.get(element.tag)) element.register();',
        '    },',
        ...(functions.length > 0 ? [`    functions: componentFunctionCatalog(${JSON.stringify(`components.${name}`)}, [${functions.join(', ')}]),`] : []),
        '    overlays',
        '};',
        ''
    );
    return lines.join('\n');
}

/** The entry of a package other than `core`: it sets the package's entry of `__stateuiPackages` */
/**
 * The lines that publish modules on `__stateuiModules` for the packages that load later, each under its short id and
 * marked as an ES module so a default import reads its `default`. Two keys can name one module object (a barrel and
 * the file it re-exports), so the mark is set once
 */
function publishLines(published: readonly string[], ids: ReadonlyMap<string, string>): string[] {
    if (published.length === 0) return [];
    return [
        ...published.map((key, index) => `import * as module${index} from ${JSON.stringify(join(ROOT, key))};`),
        `const modules = (globalThis.${MODULES_GLOBAL} ??= {});`,
        `for (const [id, module] of [${published.map((key, index) => `[${JSON.stringify(ids.get(key))}, module${index}]`).join(', ')}]) {`,
        `    if (!Object.hasOwn(module, '__esModule')) Object.defineProperty(module, '__esModule', { value: true });`,
        '    modules[id] = module;',
        '}'
    ];
}

/** The entry of a package other than `core`: it publishes the modules later packages read and sets its entry of `__stateuiPackages` */
function packageEntry(name: PackageName, published: readonly string[] = [], ids: ReadonlyMap<string, string> = new Map()): string {
    return [
        `import { runtimePackage } from 'pkg:${name}';`,
        ...publishLines(published, ids),
        `(globalThis.${PACKAGES_GLOBAL} ??= {})[${JSON.stringify(name)}] = runtimePackage;`,
        ''
    ].join('\n');
}

/**
 * The module `virtual:runtime-core`: the `core` package, the manifest of the others, and the publishing of the modules
 * of core's the others import
 */
function coreSource(published: readonly string[], ids: ReadonlyMap<string, string>, manifest: Record<string, ManifestPackage>): string {
    return [
        `import { runtimePackage } from 'pkg:core';`,
        ...publishLines(published, ids),
        `(globalThis.${PACKAGES_GLOBAL} ??= {}).core = runtimePackage;`,
        'export const core = runtimePackage;',
        `export const manifest = ${JSON.stringify(manifest)};`,
        ''
    ].join('\n');
}

interface Sources {
    folder: string;
    byPackage: Map<PackageName, CatalogComponent[]>;
}

/**
 * The virtual modules of a build: `pkg:<name>` (a package's module), `virtual:runtime-core`, and, for a package other
 * than `core`, every module `core` or an earlier package holds, read from `__stateuiModules` by its short id
 * (`external`). `used` collects the keys of those. This library's barrels resolve to their runtime ones (`ALIASES`)
 */
function virtualModules(sources: Sources, core: string, external?: { keys: ReadonlySet<string>; ids: ReadonlyMap<string, string>; used: Set<string> }): Plugin {
    return {
        name: 'runtime-packages',
        setup(esbuild) {
            esbuild.onResolve({ filter: /^pkg:/ }, (args) => ({ path: args.path.slice(4), namespace: 'pkg' }));
            esbuild.onLoad({ filter: /.*/, namespace: 'pkg' }, (args) => ({
                contents: packageSource(args.path as PackageName, sources.byPackage.get(args.path as PackageName) ?? [], sources.folder),
                loader: 'js',
                resolveDir: sources.folder
            }));
            esbuild.onResolve({ filter: /^virtual:runtime-core$/ }, () => ({ path: 'core', namespace: 'runtime-core' }));
            esbuild.onLoad({ filter: /.*/, namespace: 'runtime-core' }, () => ({ contents: core, loader: 'js', resolveDir: ROOT }));
            if (external === undefined) {
                esbuild.onResolve({ filter: /^@punyts\/stateui-app(\/core)?$/ }, (args) => ({ path: ALIASES[args.path] as string }));
                return;
            }
            esbuild.onResolve({ filter: /.*/ }, async (args) => {
                if (args.kind === 'entry-point' || args.pluginData === 'resolving' || args.namespace === 'core-module' || args.namespace === 'core-cjs') return undefined;
                if (args.path.startsWith('pkg:') || args.path.startsWith('core-cjs:')) return undefined;
                const resolved = await esbuild.resolve(Object.hasOwn(ALIASES, args.path) ? (ALIASES[args.path] as string) : args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: 'resolving', ...(args.with === undefined ? {} : { with: args.with }) });
                if (resolved.errors.length > 0 || resolved.external || resolved.namespace !== 'file') return undefined;
                const key = keyOf(resolved.path);
                if (!external.keys.has(key)) return { path: resolved.path, sideEffects: resolved.sideEffects };
                external.used.add(key);
                return { path: key, namespace: 'core-module' };
            });
            // An ES module over the CommonJS one, so a default import reads the module's `default` and not the whole module
            esbuild.onLoad({ filter: /.*/, namespace: 'core-module' }, (args) => ({
                contents: `export * from ${JSON.stringify(`core-cjs:${args.path}`)};\nexport { default } from ${JSON.stringify(`core-cjs:${args.path}`)};\n`,
                loader: 'js'
            }));
            esbuild.onResolve({ filter: /^core-cjs:/ }, (args) => ({ path: args.path.slice('core-cjs:'.length), namespace: 'core-cjs' }));
            esbuild.onLoad({ filter: /.*/, namespace: 'core-cjs' }, (args) => ({
                contents: `module.exports = globalThis.${MODULES_GLOBAL}[${JSON.stringify(external.ids.get(args.path))}];\n`,
                loader: 'js'
            }));
        }
    };
}

interface Bundled {
    hash: string;
    contents: Uint8Array;
    modules: Set<string>;
}

/** One entry bundled into one minified classic script, with the hash of its content and the modules it holds */
async function bundle(entry: { file: string } | { source: string }, plugin: Plugin): Promise<Bundled> {
    const result = await build({
        ...('file' in entry ? { entryPoints: [entry.file] } : { stdin: { contents: entry.source, resolveDir: ROOT, loader: 'js', sourcefile: 'package-entry.js' } }),
        absWorkingDir: ROOT,
        bundle: true,
        plugins: [plugin],
        write: false,
        metafile: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        legalComments: 'none',
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'silent'
    });
    const [output] = result.outputFiles;
    if (result.outputFiles.length !== 1 || !output) throw new Error(`A bundle must be one file, esbuild produced ${result.outputFiles.length}`);
    return {
        hash: createHash('sha256').update(output.contents).digest('hex').slice(0, HASH_LENGTH),
        contents: output.contents,
        modules: inputKeys(result.metafile, ROOT)
    };
}

/** Refuses a module bundled into two packages: every module has one copy, in one package */
function checkNoDuplicates(packages: Readonly<Record<string, Set<string>>>): void {
    const owners = new Map<string, string>();
    const twice: string[] = [];
    for (const [name, modules] of Object.entries(packages)) {
        for (const module of modules) {
            const owner = owners.get(module);
            if (owner === undefined) owners.set(module, name);
            else twice.push(`${module} (${owner} and ${name})`);
        }
    }
    if (twice.length > 0) throw new Error(`Modules bundled into two runtime packages:\n${twice.join('\n')}`);
}

/** The size of one script, raw and gzipped */
export interface ScriptSize {
    file: string;
    bytes: number;
    gzip: number;
}

function sizeOf(file: string, contents: Uint8Array): ScriptSize {
    return { file, bytes: contents.length, gzip: gzipSync(contents, { level: 9 }).length };
}

/**
 * Builds the runtime packages. Each is one classic script named after a hash of its content, so a changed source gives
 * a new name and a server can serve it as immutable; a classic script, not a module, because a frame sandboxed without
 * `allow-same-origin` has an opaque origin and a module script would need a CORS response.
 *
 * 1. The package that holds each module: `core` holds those its two entries (`entry`, the frame's, and `pageEntry`,
 *    the page's) reach; any other module is held by the first package in load order that reaches it.
 * 2. The other packages in load order, each reading the modules `core` and earlier packages hold from
 *    `globalThis.__stateuiModules` by a short id, and publishing there its own modules that a later package reaches. A
 *    package that reads a module of another names that package in its `needs`, which loads first.
 * 3. The frame's and the page's `core`, each publishing the modules of core's the others read, with the manifest of the
 *    others.
 *
 * The build refuses a module bundled into two packages, a `core` holding logic, model or version code, and a frame
 * `core` over `coreGzipLimit`
 */
export async function buildRuntimeBundle(options: RuntimeBundleOptions): Promise<{ manifest: RuntimeBundleManifest; sizes: Record<string, ScriptSize> }> {
    const catalog = readCatalog();
    const byPackage = new Map<PackageName, CatalogComponent[]>(PACKAGE_NAMES.map((name) => [name, []]));
    for (const component of catalog.components) {
        const list = byPackage.get(component.package as PackageName);
        if (list === undefined) throw new Error(`The component ${component.name} names no runtime package`);
        list.push(component);
    }
    const sources: Sources = { folder: catalog.folder, byPackage };
    const packageOf = new Map(catalog.components.map((component) => [component.name, component.package as PackageName]));
    const others = PACKAGE_NAMES.filter((name) => name !== 'core');

    // 1. What each package reaches on its own, and the package that holds each module: core for what its entries reach,
    // else the first package in load order that reaches it
    const emptyCore = coreSource([], new Map(), {});
    const reached = {
        core: new Set([
            ...(await bundle({ file: options.entry }, virtualModules(sources, emptyCore))).modules,
            ...(await bundle({ file: options.pageEntry }, virtualModules(sources, emptyCore))).modules
        ]),
        ...Object.fromEntries(await Promise.all(others.map(async (name) => [name, (await bundle({ source: packageEntry(name) }, virtualModules(sources, emptyCore))).modules] as const)))
    } as Record<PackageName, Set<string>>;
    const holder = new Map<string, PackageName>();
    for (const name of PACKAGE_NAMES) for (const key of reached[name]) if (!holder.has(key)) holder.set(key, name);
    // Every module's short id in `__stateuiModules`, from the sorted keys, so the same sources give the same ids
    const ids = new Map([...holder.keys()].sort().map((key, index) => [key, index.toString(36)]));
    const heldBy = (names: readonly PackageName[]): Set<string> => new Set([...holder].filter(([, name]) => names.includes(name)).map(([key]) => key));

    // 2. The other packages in load order, each over the modules core and the packages before it hold, publishing its
    // own modules that a later package reaches
    const used = new Map<PackageName, Set<string>>();
    const built = new Map<PackageName, Bundled>();
    const manifest: Record<string, ManifestPackage> = {};
    for (const [index, name] of others.entries()) {
        const before: PackageName[] = ['core', ...others.slice(0, index)];
        const later = others.slice(index + 1);
        const published = [...heldBy([name])].filter((key) => later.some((other) => reached[other].has(key))).sort();
        const reads = new Set<string>();
        built.set(name, await bundle({ source: packageEntry(name, published, ids) }, virtualModules(sources, emptyCore, { keys: heldBy(before), ids, used: reads })));
        const needs = new Set<string>();
        for (const key of reads) {
            const owner = holder.get(key) as PackageName;
            (used.get(owner) ?? used.set(owner, new Set()).get(owner))?.add(key);
            if (owner !== 'core') needs.add(owner);
        }
        // A composed tree and a component's default nodes name components the runtime does not see in the document
        for (const component of byPackage.get(name) ?? []) {
            for (const usedName of treeComponents(component.tier === 'composed' ? component.tree : component.shape?.['properties'])) {
                const owner = packageOf.get(usedName);
                if (owner !== undefined && owner !== 'core' && owner !== name) needs.add(owner);
            }
        }
        const components = (byPackage.get(name) ?? []).map((component) => component.name);
        manifest[name] = { script: `${(built.get(name) as Bundled).hash}.js`, components, needs: [...needs].sort() };
    }

    // 3. The two cores, publishing what the others read
    const core = coreSource([...(used.get('core') ?? [])].sort(), ids, manifest);
    const frame = await bundle({ file: options.entry }, virtualModules(sources, core));
    const page = await bundle({ file: options.pageEntry }, virtualModules(sources, core));
    built.set('core', frame);

    checkNoDuplicates(Object.fromEntries([...built].map(([name, result]) => [name, result.modules])));
    checkNoDuplicates({ page: page.modules, ...Object.fromEntries(others.map((name) => [name, (built.get(name) as Bundled).modules])) });
    const logicInCore = [...new Set([...frame.modules, ...page.modules])].filter((key) => LOGIC_MODULE.test(key)).sort();
    if (logicInCore.length > 0) throw new Error(`The core runtime package holds logic, model or version code, which belongs in the logic package:\n${logicInCore.join('\n')}`);

    const sizes: Record<string, ScriptSize> = {
        core: sizeOf(`${frame.hash}.js`, frame.contents),
        page: sizeOf(`${page.hash}.js`, page.contents),
        ...Object.fromEntries(others.map((name) => [name, sizeOf(manifest[name]?.script as string, (built.get(name) as Bundled).contents)]))
    };
    const limit = options.coreGzipLimit;
    if (limit !== undefined && (sizes['core'] as ScriptSize).gzip > limit) {
        throw new Error(`The core runtime package is ${(sizes['core'] as ScriptSize).gzip} bytes gzipped, over its gate of ${limit}: move components out of core`);
    }

    const result: RuntimeBundleManifest = {
        hash: frame.hash,
        script: `${frame.hash}.js`,
        page: `${page.hash}.js`,
        packages: {
            core: { script: `${frame.hash}.js`, components: (byPackage.get('core') ?? []).map((component) => component.name), needs: [] },
            ...(manifest as Record<Exclude<PackageName, 'core'>, ManifestPackage>)
        },
        components: catalog.components.map((component) => component.name).sort()
    };

    await mkdir(options.outDir, { recursive: true });
    for (const name of await readdir(options.outDir)) {
        if (name === MANIFEST_FILE || name.endsWith('.js')) await rm(join(options.outDir, name), { force: true });
    }
    await writeFile(join(options.outDir, result.script), frame.contents);
    await writeFile(join(options.outDir, result.page), page.contents);
    for (const name of others) await writeFile(join(options.outDir, manifest[name]?.script as string), (built.get(name) as Bundled).contents);
    await writeFile(join(options.outDir, MANIFEST_FILE), `${JSON.stringify(result)}\n`);
    return { manifest: result, sizes };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { sizes } = await buildRuntimeBundle({
        entry: join(here, 'entry.ts'),
        pageEntry: join(here, 'page-entry.ts'),
        outDir: join(here, '..', 'dist', 'runtime-bundle'),
        coreGzipLimit: CORE_GZIP_LIMIT
    });
    for (const [name, size] of Object.entries(sizes)) {
        process.stdout.write(`${name.padEnd(9)} ${size.file}  ${(size.bytes / 1024).toFixed(1)} KB, ${(size.gzip / 1024).toFixed(1)} KB gzipped\n`);
    }
}

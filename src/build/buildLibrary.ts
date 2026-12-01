import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isReported, report } from '@punyts/core';
import { dirname, join } from 'node:path';
import { checkComposedExposes, parseComposed, scanLibrary } from '../core/convention/index.js';
import type { ExposedPath, FileMap, ParsedComposed, ScannedComponent } from '../core/convention/index.js';
import { buildError } from '../core/errors/index.js';
import { REPORT, elapsed, reportClock } from '../core/report.js';
import type { BuildError } from '../core/errors/index.js';
import { validateComponentOverlay, validateLocaleOverlay } from '../core/locale/index.js';
import { resolveNode } from '../core/resolve/index.js';
import type { ComponentLibrary } from '../core/resolve/index.js';
import { MAX_SUMMARY_LENGTH, buildDefaults, categoryError, collectComponentTokens, normalizePurpose, parseShape, purposesError } from '../core/shape/index.js';
import type { ComponentCategory, RuntimePackageName } from '../core/shape/index.js';
import type { Shape, ShapePartials } from '../core/shape/index.js';
import type { ComponentToken } from '../core/theme/index.js';
import { generateSharedSheet } from '../dom/articulation/index.js';
import { checkTokens, lintCss } from './lint/index.js';
import { applyTokenFallbacks } from './tokenFallbacks.js';
import type { JsonObject, Node } from '../core/types.js';
import { composedEntry, emitCatalog, rootEntry, shapeEntry, sizeError, sizeOf } from './catalog.js';
import { buildPatterns } from './patterns.js';
import { buildPresets } from './presets.js';
import type { ThemePresetCatalogEntry } from './presets.js';
import type { PatternCatalogEntry } from './patterns.js';
import { buildThemeSection } from './theme.js';
import type { CatalogSize, ComponentCatalogEntry } from './catalog.js';
import { compileCheck } from './check.js';
import { compileController } from './controller.js';
import { loadStateUI } from './dom.js';
import type { StateUIModule } from './dom.js';
import { emitIndex, emitIndexTypes, emitModule, emitModuleTypes } from './emit.js';
import { buildFailure } from './failures.js';
import { inlineIncludes, readShapePartials } from './includes.js';
import { SHARED_SHEET_LINES, prependSharedSheet } from './sharedSheet.js';
import { LAYOUT_SHEET_LINES, checkLayoutHost, prependLayoutSheets } from './layoutSheets.js';
import { emitOverlay, inFile, overlayFileName, readOverlay } from './overlays.js';
import type { ReadOverlay } from './overlays.js';
import type { BuildOptions, BuildResult, BuiltComponent } from './types.js';

async function listFiles(root: string, relative = ''): Promise<string[]> {
    const entries = await readdir(join(root, relative), { withFileTypes: true });
    const paths: string[] = [];
    for (const entry of entries) {
        const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
        if (entry.isDirectory()) paths.push(...(await listFiles(root, path)));
        else if (entry.isFile()) paths.push(path);
    }
    return paths.sort();
}

/** The prepended shared sheet shifts the lines StateUI reports; this puts them back on the lines of the file */
function withoutSharedSheet(problem: BuildError, prependedLines: number): BuildError {
    if (problem.line === undefined) return problem;
    return { ...problem, line: Math.max(1, problem.line - prependedLines) };
}

/** The component tokens of the whole library, and the group conflicts by the state file that holds them */
interface LibraryTokens {
    tokens: readonly ComponentToken[];
    conflicts: ReadonlyMap<string, BuildError[]>;
}

interface Compiled {
    files: Map<string, string>;
    errors: BuildError[];
    shape?: Shape;
}

async function compileComponent(
    stateui: StateUIModule,
    sourceDir: string,
    component: ScannedComponent,
    options: BuildOptions,
    library: LibraryTokens,
    partials: ShapePartials
): Promise<Compiled> {
    const errors: BuildError[] = [...(library.conflicts.get(component.files.state as string) ?? [])];
    const files = new Map<string, string>();
    const viewFile = component.files.view as string;
    const stateFile = component.files.state as string;

    // Source text with LF newlines, so the output does not depend on the platform of the checkout
    const read = async (file: string): Promise<string | undefined> => {
        try {
            return (await readFile(join(sourceDir, file), 'utf8')).replace(/\r\n?/g, '\n');
        } catch {
            errors.push(buildFailure('file', file, 'could not be read'));
            return undefined;
        }
    };

    const stateText = await read(stateFile);
    const view = await read(viewFile);
    const cssFile = component.files.css;
    const rawCss = cssFile === undefined ? undefined : await read(cssFile);
    const cssSource = rawCss === undefined ? undefined : await inlineIncludes(rawCss, cssFile as string, options.sharedCssDir, errors);

    let defaultState: JsonObject = {};
    let shape: Shape | undefined;
    if (stateText !== undefined) {
        const result = parseShape(stateText, stateFile, { partials });
        errors.push(...result.errors);
        if (result.shape) {
            shape = result.shape;
            defaultState = buildDefaults(result.shape);
            if (options.requireSearchKeys === true) errors.push(...missingSearchKeys(shape, stateFile, false));
        }
    }
    if (sizeOf(component.group) === undefined) errors.push(sizeError(component.name, viewFile));

    for (const [code, file] of Object.entries(component.locales)) {
        const read = await readOverlay(sourceDir, code, file, errors);
        if (read === undefined || shape === undefined) continue;
        const problems = inFile(validateComponentOverlay(code, read.overlay, shape), file);
        errors.push(...problems);
        if (problems.length === 0) files.set(overlayFileName(component.name, code), emitOverlay(read.overlay));
    }

    // A component without a stylesheet still gets the shared one, under the file name the convention would give it
    const styleFile = cssFile ?? viewFile.replace(/\.html$/, '.css');
    let css: string | undefined = cssFile === undefined ? '' : cssSource;
    let prependedLines = SHARED_SHEET_LINES;
    if (css !== undefined) {
        const context = { component: component.name, file: styleFile, tokens: library.tokens };
        if (cssSource !== undefined) for (const check of [checkTokens, ...(options.cssChecks ?? [])]) errors.push(...check(cssSource, context));
        const supportsLayout = shape?.layout === true;
        const builtIn = supportsLayout ? [prependSharedSheet, prependLayoutSheets] : [prependSharedSheet];
        for (const transform of [...builtIn, applyTokenFallbacks, ...(options.cssTransforms ?? [])]) css = transform(css, context);
        prependedLines = SHARED_SHEET_LINES + (supportsLayout ? LAYOUT_SHEET_LINES : 0);
    }
    if (view !== undefined && shape !== undefined) errors.push(...checkLayoutHost(view, shape.layout, viewFile));

    if (view !== undefined && css !== undefined) {
        const problems = compileCheck(stateui, { file: viewFile, text: view }, { file: styleFile, text: css });
        errors.push(...problems.map((problem) => (problem.file === styleFile ? withoutSharedSheet(problem, prependedLines) : problem)));
    }

    let hasController = false;
    const controllerFile = component.files.controller;
    if (controllerFile !== undefined) {
        const text = await read(controllerFile);
        if (text !== undefined) {
            const compiled = compileController(text, controllerFile);
            errors.push(...compiled.errors);
            if (compiled.js !== undefined) {
                files.set(`${component.name}.controller.js`, compiled.js);
                hasController = true;
            }
        }
    }

    if (errors.length > 0 || view === undefined) return { files: new Map(), errors };

    files.set(
        `${component.name}.js`,
        emitModule({
            name: component.name,
            tag: component.tag as string,
            template: view,
            ...(css === undefined ? {} : { styles: css }),
            defaultState,
            controller: hasController
        })
    );
    files.set(`${component.name}.d.ts`, emitModuleTypes());
    return { files, errors, ...(shape === undefined ? {} : { shape }) };
}

/**
 * Reads a shape component: its state file and locale overlays, checked as a root component's are. It gives no module,
 * register entry or CSS, only the shape for its catalog entry and the overlay files
 */
async function compileShape(sourceDir: string, component: ScannedComponent, options: BuildOptions, partials: ShapePartials): Promise<Compiled> {
    const errors: BuildError[] = [];
    const files = new Map<string, string>();
    const stateFile = component.files.state as string;
    let stateText: string | undefined;
    try {
        stateText = (await readFile(join(sourceDir, stateFile), 'utf8')).replace(/\r\n?/g, '\n');
    } catch {
        errors.push(buildFailure('file', stateFile, 'could not be read'));
    }
    let shape: Shape | undefined;
    if (stateText !== undefined) {
        const result = parseShape(stateText, stateFile, { partials });
        errors.push(...result.errors);
        shape = result.shape;
        if (shape !== undefined && options.requireSearchKeys === true) errors.push(...missingSearchKeys(shape, stateFile, false));
    }
    if (sizeOf(component.group) === undefined) errors.push(sizeError(component.name, stateFile));
    for (const [code, file] of Object.entries(component.locales)) {
        const read = await readOverlay(sourceDir, code, file, errors);
        if (read === undefined || shape === undefined) continue;
        const problems = inFile(validateComponentOverlay(code, read.overlay, shape), file);
        errors.push(...problems);
        if (problems.length === 0) files.set(overlayFileName(component.name, code), emitOverlay(read.overlay));
    }
    if (errors.length > 0) return { files: new Map(), errors };
    return { files, errors, ...(shape === undefined ? {} : { shape }) };
}

/** The errors for search keys a file leaves out, under `requireSearchKeys`; a composed file also needs `summary` */
function missingSearchKeys(keys: { summary?: string; category?: string; purposes?: string[] }, file: string, composed: boolean): BuildError[] {
    return [
        ...(composed && keys.summary === undefined ? [buildError('SUI-BUILD-SUMMARY', { file, limit: MAX_SUMMARY_LENGTH })] : []),
        ...(keys.category === undefined ? [categoryError(file)] : []),
        ...(keys.purposes === undefined ? [purposesError(file, 'is missing')] : [])
    ];
}

/**
 * `SUI-BUILD-PURPOSE-DUPLICATE` for each purpose phrase that repeats one of an earlier component (in name order),
 * compared lowercased, trimmed and with inner spaces collapsed, across root and composed components
 */
function duplicatePurposes(entries: readonly ComponentCatalogEntry[], files: ReadonlyMap<string, string>): BuildError[] {
    const owners = new Map<string, string>();
    const errors: BuildError[] = [];
    for (const entry of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        for (const phrase of entry.purposes ?? []) {
            const key = normalizePurpose(phrase);
            const owner = owners.get(key);
            if (owner === undefined) owners.set(key, entry.name);
            else if (owner !== entry.name) errors.push(buildError('SUI-BUILD-PURPOSE-DUPLICATE', { key: phrase, component: entry.name, file: files.get(entry.name) ?? entry.name, other: owner }));
        }
    }
    return errors;
}

/** A composed component read from disk, waiting for the whole library to check its overlays */
interface PendingComposed {
    component: ScannedComponent;
    tree: Node;
    exposes: ExposedPath[];
    search: { summary?: string; category?: ComponentCategory; package?: RuntimePackageName; purposes?: string[] };
    size: CatalogSize;
    overlays: ReadOverlay[];
}

/** The components that built so far, as the resolver reads them */
function libraryOf(entries: readonly ComponentCatalogEntry[]): ComponentLibrary {
    const library: Record<string, ComponentLibrary[string]> = {};
    for (const entry of entries) {
        library[entry.name] =
            entry.tier === 'root'
                ? { tier: 'root', tag: entry.tag, shape: entry.shape }
                : entry.tier === 'shape'
                  ? { tier: 'shape', shape: entry.shape }
                  : { tier: 'composed', tree: entry.tree };
    }
    return library;
}

/** Checks each overlay of a composed component against the paths of its resolved default tree */
function checkComposedOverlays(item: PendingComposed, library: ComponentLibrary): BuildError[] {
    const resolved = resolveNode(item.tree, library, {}, { path: '$' }).node as JsonObject;
    return item.overlays.flatMap((read) => inFile(validateLocaleOverlay(read.code, read.overlay, resolved, { library, path: '$' }), read.file));
}

/** Reads a composed file with `parseComposed`: a JSON tree with a `component` name and a valid `exposes` map; anything else is an error on the file */
async function readComposed(sourceDir: string, file: string, errors: BuildError[]): Promise<ParsedComposed | undefined> {
    let text: string;
    try {
        text = await readFile(join(sourceDir, file), 'utf8');
    } catch {
        errors.push(buildFailure('file', file, 'could not be read'));
        return undefined;
    }
    let tree: unknown;
    try {
        tree = JSON.parse(text);
    } catch {
        errors.push(buildError('SUI-BUILD-SHAPE', { file, name: 'json' }));
        return undefined;
    }
    const parsed = parseComposed(tree, file);
    errors.push(...parsed.errors);
    return parsed.errors.length > 0 ? undefined : parsed;
}

/**
 * Reads every root component's shape ahead of the build, so a component's CSS can be checked and rewritten against the
 * tokens of the whole library. Shape errors are left for the component's own build; a group conflict is reported once
 * per state file and fails that component
 */
async function collectLibraryTokens(sourceDir: string, components: readonly ScannedComponent[], partials: ShapePartials): Promise<LibraryTokens> {
    const sources: { file: string; shape: Shape }[] = [];
    for (const component of components) {
        const file = component.files.state;
        if (component.tier !== 'root' || file === undefined) continue;
        try {
            const text = (await readFile(join(sourceDir, file), 'utf8')).replace(/\r\n?/g, '\n');
            const result = parseShape(text, file, { partials });
            if (result.shape) sources.push({ file, shape: result.shape });
        } catch {
            continue;
        }
    }
    const collected = collectComponentTokens(sources);
    const conflicts = new Map<string, BuildError[]>();
    for (const error of collected.errors) {
        const file = error.file as string;
        conflicts.set(file, [...(conflicts.get(file) ?? []), error]);
    }
    return { tokens: collected.tokens, conflicts };
}

/**
 * Builds a component library folder: scans it by convention, compiles each root component's template and
 * stylesheet with StateUI, and writes one module per root component (plus its compiled controller) and an
 * index to `outDir`. A component with an error gets no module and the others are still built, so one run
 * reports every problem. Composed components have no module. Also writes `catalog.json`, which describes every
 * component that built, root and composed, sorted by name, the patterns of `patternsDir` and the theme presets of `presetsDir`. Output depends on the sources only, so two
 * builds of the same input are byte-identical. Files in `outDir` from earlier builds are not removed
 */
export async function buildLibrary(sourceDir: string, outDir: string, options: BuildOptions = {}): Promise<BuildResult> {
    const started = reportClock();
    const stateui = await loadStateUI();
    const fileMap: Record<string, true> = {};
    for (const path of await listFiles(sourceDir)) fileMap[path] = true;
    const scan = scanLibrary(fileMap as FileMap);
    const errors: BuildError[] = [...scan.errors];
    if (isReported(REPORT.build)) report(REPORT.build, 'Library scanned', { components: scan.components.length, errors: scan.errors.length });

    const partials = await readShapePartials(options.sharedShapeDir);
    const library = await collectLibraryTokens(sourceDir, scan.components, partials);
    errors.push(
        ...lintCss(generateSharedSheet(), { file: 'generated shared sheet', tokens: library.tokens })
    );

    const output = new Map<string, string>();
    const built: BuiltComponent[] = [];
    const entries: ComponentCatalogEntry[] = [];
    const pending: PendingComposed[] = [];
    for (const component of scan.components) {
        if (component.tier === 'composed') {
            const file = component.files.composed as string;
            const size = sizeOf(component.group);
            if (size === undefined) {
                errors.push(sizeError(component.name, file));
                continue;
            }
            const parsed = await readComposed(sourceDir, file, errors);
            if (parsed?.tree === undefined) continue;
            if (options.requireSearchKeys === true) {
                const missing = missingSearchKeys(parsed, file, true);
                errors.push(...missing);
                if (missing.length > 0) continue;
            }
            const overlays: ReadOverlay[] = [];
            for (const [code, localeFile] of Object.entries(component.locales)) {
                const read = await readOverlay(sourceDir, code, localeFile, errors);
                if (read !== undefined) overlays.push(read);
            }
            const search = {
                ...(parsed.summary === undefined ? {} : { summary: parsed.summary }),
                ...(parsed.category === undefined ? {} : { category: parsed.category }),
                ...(parsed.package === undefined ? {} : { package: parsed.package }),
                ...(parsed.purposes === undefined ? {} : { purposes: parsed.purposes })
            };
            pending.push({ component, tree: parsed.tree, exposes: parsed.exposes, search, size, overlays });
            continue;
        }
        if (component.tier === 'shape') {
            const compiled = await compileShape(sourceDir, component, options, partials);
            errors.push(...compiled.errors);
            if (compiled.errors.length > 0 || compiled.shape === undefined) continue;
            for (const [file, text] of compiled.files) output.set(file, text);
            entries.push(shapeEntry(component, compiled.shape, sizeOf(component.group) as CatalogSize));
            continue;
        }
        const compiled = await compileComponent(stateui, sourceDir, component, options, library, partials);
        errors.push(...compiled.errors);
        if (isReported(REPORT.build)) {
            report(REPORT.build, compiled.errors.length > 0 ? 'Component not built' : 'Component built', { component: component.name, errors: compiled.errors.length });
        }
        if (compiled.errors.length > 0) continue;
        for (const [file, text] of compiled.files) output.set(file, text);
        built.push({ component, files: [...compiled.files.keys()].sort() });
        if (compiled.shape) entries.push(rootEntry(component, compiled.shape, sizeOf(component.group) as CatalogSize));
    }

    const resolver = libraryOf(entries);
    const withPending: Record<string, ComponentLibrary[string]> = { ...resolver };
    for (const item of pending) withPending[item.component.name] = { tier: 'composed', tree: item.tree };
    for (const item of pending) {
        const problems = [
            ...checkComposedExposes({ tree: item.tree, exposes: item.exposes, errors: [] }, withPending, item.component.files.composed as string),
            ...checkComposedOverlays(item, resolver)
        ];
        errors.push(...problems);
        if (problems.length > 0 || item.overlays.length !== Object.keys(item.component.locales).length) continue;
        entries.push(composedEntry(item.component, item.tree, item.size, item.exposes, item.search));
        for (const read of item.overlays) output.set(overlayFileName(item.component.name, read.code), emitOverlay(read.overlay));
    }

    const sourceFiles = new Map(scan.components.map((component) => [component.name, component.files.state ?? component.files.composed ?? component.files.view ?? component.name]));
    errors.push(...duplicatePurposes(entries, sourceFiles));

    const componentTokens = collectComponentTokens(entries.flatMap((entry) => (entry.tier === 'root' ? [{ file: entry.name, shape: entry.shape }] : []))).tokens;
    output.set('index.js', emitIndex(
            built.map((entry) => entry.component.name),
            componentTokens
        ));
    output.set('index.d.ts', emitIndexTypes());
    const themeSection = buildThemeSection({ descriptions: options.tokenDescriptions });
    errors.push(...themeSection.errors);
    let patterns: PatternCatalogEntry[] = [];
    if (options.patternsDir !== undefined) {
        const builtPatterns = await buildPatterns(options.patternsDir, libraryOf(entries));
        errors.push(...builtPatterns.errors);
        patterns = builtPatterns.patterns;
    }
    let themePresets: ThemePresetCatalogEntry[] = [];
    if (options.presetsDir !== undefined) {
        const builtPresets = await buildPresets(options.presetsDir, componentTokens);
        errors.push(...builtPresets.errors);
        themePresets = builtPresets.themePresets;
    }
    const { catalog, text } = emitCatalog(entries, themeSection.theme, patterns, themePresets);
    output.set('catalog.json', text);

    const files = [...output.keys()].sort();
    for (const file of files) {
        const target = join(outDir, file);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, output.get(file) as string, 'utf8');
    }

    if (isReported(REPORT.build)) {
        const warnings = errors.filter((error) => error.severity === 'warning').length;
        report(REPORT.build, 'Library built', {
            built: built.length,
            entries: entries.length,
            patterns: patterns.length,
            presets: themePresets.length,
            files: files.length,
            errors: errors.length - warnings,
            warnings,
            ms: elapsed(started)
        });
    }
    return { built, errors, files, catalog };
}

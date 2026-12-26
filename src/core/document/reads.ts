import { libraryFromCatalog } from '../index.js';
import type { CatalogSource, ComponentOverlays } from '../index.js';
import { appScopeOf, bindingsOf, childPlacements, layoutTypeOf, logicOf, nodeAt, ownSettings, parentPath, scopeOf, screensOf, slotsOf, treeOf } from './editInfo.js';
import type { AppScope, Scope, ScopeParts, Shapes } from './editInfo.js';
import { screenInfoOf } from '../layout/screenInfo.js';
import type { ScreenInfo } from '../layout/screenInfo.js';
import { nodeLocale } from './localeInfo.js';
import { nodeThemedChoices } from '../theme/presentation.js';
import type { ThemedChoice } from '../theme/presentation.js';
import { startPresentation } from '../theme/appThemes.js';
import type { LocaleLibrary } from './localeInfo.js';
import type { EditorCode } from './viewReads.js';

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * What the editor knows of the component library, the same for every app and person: the editor page reads it once
 * (`/assets/editor-library.json`). `catalog` is the library's catalog, `components` what the inspector shows of each
 * component (its summary, properties and events, as `ui_component_get` answers them), `overlays` the components'
 * shipped texts by language and component
 */
export interface EditorLibrary {
    readonly catalog: { readonly components: readonly ({ readonly name: string; readonly locales: readonly string[]; readonly shape?: unknown } & JsonRecord)[] } & JsonRecord;
    readonly components: Readonly<Record<string, InspectorComponent>>;
    readonly overlays: Readonly<Record<string, ComponentOverlays>>;
}

/** A component as the inspector shows it */
export interface InspectorComponent {
    readonly name: string;
    readonly summary: unknown;
    readonly properties: unknown;
    readonly events: unknown;
    /** The component's tokens, each `{ path, type, default }`, which a node's `theme` overrides (the Style tab) */
    readonly tokens: unknown;
    readonly layout: boolean;
    /**
     * The inspector group of each property merged from a shared set: `look` for the shared appearance properties (tone,
     * size, corners…) and paint, `motion` for transform, motion and interaction. A property not named is the
     * component's own
     */
    readonly groups: Readonly<Record<string, 'look' | 'motion'>>;
}

/** The inspector group of the properties of a shared shape partial, by its name; null keeps them the component's own */
function partialGroup(name: string): 'look' | 'motion' | null {
    if (name === 'paint') return 'look';
    return /^(transform|motion|interaction)/.test(name) ? 'motion' : null;
}

/** The groups of a component's properties that came from a shared set: its shared properties and the catalog's partials */
function groupsOf(entry: JsonRecord, partials: unknown, properties: unknown): Record<string, 'look' | 'motion'> {
    const groups: Record<string, 'look' | 'motion'> = {};
    if (!isRecord(properties)) return groups;
    if (isRecord(partials)) {
        for (const [name, names] of Object.entries(partials)) {
            const group = partialGroup(name);
            if (group !== null && Array.isArray(names)) for (const property of names) if (typeof property === 'string' && property in properties) groups[property] = group;
        }
    }
    const shared = entry['shared'];
    if (Array.isArray(shared)) for (const property of shared) if (typeof property === 'string' && property !== 'hidden' && property in properties) groups[property] = 'look';
    return groups;
}

/**
 * What the editor knows of one app besides its assembled document: the app part's revision and body, the parts its
 * bindings name (`ScopeParts`), each dataset as its model only, and the themes, modules and models the Code pane shows
 * (`EditorCode`) (`/edit/<id>/source`)
 */
export interface EditorSource {
    readonly revision: number;
    readonly body: JsonRecord;
    readonly parts: ScopeParts;
    readonly code?: EditorCode;
}

/** The editor library made ready to read with: the shapes by component and the locale library */
export interface Library {
    readonly shapes: Shapes;
    readonly components: Readonly<Record<string, InspectorComponent>>;
    readonly locale: LocaleLibrary;
}

/** The library the reads take, made once from what `/assets/editor-library.json` holds */
export function libraryOf(source: EditorLibrary): Library {
    const library = libraryFromCatalog(source.catalog as unknown as CatalogSource);
    const codes = [...new Set(source.catalog.components.flatMap((component) => component.locales))].sort();
    return {
        shapes: Object.fromEntries(source.catalog.components.map((component) => [component.name, component.shape ?? {}])),
        components: source.components,
        locale: { library, codes, overlays: (code) => source.overlays[code] ?? {} }
    };
}

/** The editor library's file from the catalog, what the inspector shows of each component, and their shipped texts */
export function editorLibrary(catalog: EditorLibrary['catalog'], component: (name: string) => JsonRecord | undefined, overlay: (name: string, code: string) => unknown): EditorLibrary {
    const components: Record<string, InspectorComponent> = {};
    const overlays: Record<string, Record<string, Record<string, unknown>>> = {};
    for (const entry of catalog.components) {
        const view = component(entry.name);
        if (view !== undefined) {
            components[entry.name] = { name: entry.name, summary: view['summary'], properties: view['properties'], events: view['events'], tokens: view['tokens'] ?? [], layout: view['layout'] === true, groups: groupsOf(entry, catalog['partials'], view['properties']) };
        }
        for (const code of entry.locales) {
            const texts = overlay(entry.name, code);
            if (isRecord(texts)) (overlays[code] ??= {})[entry.name] = { [code]: texts };
        }
    }
    return { catalog, components, overlays: overlays as unknown as Readonly<Record<string, ComponentOverlays>> };
}

/** The scope parts as the editor's source sends them: each dataset as its model only, so no records leave */
export function editorSourceParts(parts: ScopeParts): ScopeParts {
    const datasets: Record<string, unknown> = {};
    for (const [name, body] of Object.entries(parts.datasets)) datasets[name] = isRecord(body) && typeof body['model'] === 'string' ? { model: body['model'] } : {};
    return { uses: parts.uses, datasets, models: parts.models };
}

/** A node as the inspector reads it: its settings, slots, children, layout, translations and component */
export interface NodeRead {
    readonly path: string;
    readonly tree: string;
    readonly revision: number;
    /** The name logic, links and `on` targets find it by, once it has one */
    readonly id: string | null;
    readonly settings: JsonRecord;
    /** The nodes of its slots (a list's row), which its settings leave out */
    readonly slots: unknown;
    readonly children: string[];
    /** The layout its parent lays it out with (its Placement fields) */
    readonly parentLayout: string | null;
    /** Its children's placements, which a change of its own layout type may clear */
    readonly childPlacements: unknown;
    readonly languages: readonly string[];
    readonly translations: unknown;
    readonly library: unknown;
    readonly component?: InspectorComponent;
    /**
     * The look properties it leaves unset, each with the value it shows and where that comes from (an ancestor, the
     * app's start theme, the part's suggestion or the shape's default), by name (docs/design/theme-presentation.md)
     */
    readonly themed?: Readonly<Record<string, ThemedChoice>>;
}

/** The themed choices of the node at a path: its ancestors nearest first, under the app's start theme */
function themedAt(document: JsonRecord, library: Library, path: string, node: JsonRecord): Record<string, ThemedChoice> {
    const ancestors: JsonRecord[] = [];
    for (let at = parentPath(path); at !== undefined; at = parentPath(at)) {
        const above = nodeAt(document, at);
        if (above !== undefined) ancestors.push(above);
    }
    const presentation = startPresentation(document as unknown as Parameters<typeof startPresentation>[0]);
    return Object.fromEntries(nodeThemedChoices(library.locale.library, node, ancestors, presentation).map(({ name, value, from }) => [name, { value, from }]));
}

/**
 * The layout a parent lays its children out with, which gives them their Placement fields; null for a parent that
 * arranges its children itself (a toolbar, tabs, a menu: `takesChildren` or `childComponents` without `layout`),
 * whose children take no placement
 */
function parentLayoutOf(parent: JsonRecord | undefined, shapes: Shapes): string | null {
    const shape = parent === undefined ? undefined : shapes[String(parent['component'])];
    const arranges = isRecord(shape) && shape['layout'] !== true && (shape['takesChildren'] === true || Array.isArray(shape['childComponents']));
    return arranges ? null : (layoutTypeOf(parent) ?? null);
}

/** The node at a path of the assembled document, as the inspector reads it; undefined when there is none */
export function nodeInfo(document: JsonRecord, source: EditorSource, library: Library, path: string): NodeRead | undefined {
    const node = nodeAt(document, path);
    const tree = treeOf(path);
    if (node === undefined || tree === undefined) return undefined;
    const parent = parentPath(path);
    const translated = nodeLocale(document, source.body, library.locale, tree, path);
    const component = Object.hasOwn(library.components, String(node['component'])) ? library.components[String(node['component'])] : undefined;
    return {
        path,
        tree,
        revision: source.revision,
        id: typeof node['@id'] === 'string' ? node['@id'] : null,
        settings: ownSettings(node),
        slots: slotsOf(node, library.shapes),
        children: Object.keys(isRecord(node['children']) ? node['children'] : {}),
        parentLayout: parent === undefined ? null : parentLayoutOf(nodeAt(document, parent), library.shapes),
        childPlacements: childPlacements(node),
        languages: translated.languages,
        translations: translated.translations,
        library: translated.library,
        ...(component !== undefined && { component }),
        themed: themedAt(document, library, path, node)
    };
}

/** What the node at a path may name, with the revision; undefined when there is no node there */
export function nodeScope(document: JsonRecord, source: EditorSource, library: Library, path: string): (Scope & { readonly revision: number }) | undefined {
    const scope = scopeOf(document, path, library.shapes, source.parts);
    return scope === undefined ? undefined : { revision: source.revision, ...scope };
}

/** What a logic unit may name across the app, with the revision */
export function appScope(document: JsonRecord, source: EditorSource, library: Library): AppScope & { readonly revision: number } {
    return { revision: source.revision, ...appScopeOf(document, library.shapes, source.parts) };
}

/** The app's screens in order and the one it opens on, with the revision */
export function readScreens(document: JsonRecord, revision: number): ReturnType<typeof screensOf> & { readonly revision: number } {
    return { revision, ...screensOf(document) };
}

/** One screen's layout tree, paths, handlers, links and units, with the revision; undefined for no such screen */
export function readScreen(document: JsonRecord, revision: number, library: Library, screen: string): (ScreenInfo & { readonly revision: number }) | undefined {
    const info = screenInfoOf(document, screen, library.shapes);
    return info === undefined ? undefined : { revision, ...info };
}

/** The State tab: the instance's `$.data` as the live app holds it, and the nodes and logic that use each path */
export function readState(document: JsonRecord, data: unknown, library: Library): { readonly data: unknown; readonly bindings: ReturnType<typeof bindingsOf>; readonly logic: ReturnType<typeof logicOf> } {
    return { data: data ?? {}, bindings: bindingsOf(document, library.shapes), logic: logicOf(document) };
}

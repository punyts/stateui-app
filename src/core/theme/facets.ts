import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import type { JsonObject, JsonValue } from '../types.js';
import { DEFAULT_TOKENS } from './defaults.js';
import { isColorRoleReference } from './diagram.js';
import { isColor } from './value.js';
import { mergeTokenTrees } from './overlays/catalog.js';
import type { OverlayKind } from './overlays/types.js';
import { mergePresentation } from './presentation.js';
import type { Presentation } from './presentation.js';

/**
 * The kinds of facet, in the order a theme applies them; facets own disjoint token groups, so the order changes nothing.
 * A `presentation` facet holds no tokens: it holds the defaults of the properties a theme may set
 */
export const FACET_KINDS = ['palette', 'typography', 'spacing', 'shape', 'elevation', 'motion', 'material', 'diagram', 'presentation'] as const;

export type FacetKind = (typeof FACET_KINDS)[number];

/**
 * The groups of the default token tree each kind of facet may set. Every group of the default tree belongs to exactly
 * one kind. A `shape` facet also sets every component token whose last segment is `radius`
 */
export const FACET_GROUPS: Readonly<Record<FacetKind, readonly string[]>> = {
    palette: ['palette', 'color'],
    typography: ['font', 'text'],
    spacing: ['scale', 'space', 'size', 'density'],
    shape: ['radius', 'border', 'focus', 'icon'],
    elevation: ['elevation'],
    motion: ['motion'],
    material: ['material'],
    diagram: ['diagram'],
    presentation: []
};

/** The overlay kinds each kind of facet may carry */
export const FACET_OVERLAYS: Readonly<Record<FacetKind, readonly OverlayKind[]>> = {
    palette: ['mode'],
    typography: [],
    spacing: [],
    shape: [],
    elevation: ['mode'],
    motion: ['motion'],
    material: [],
    diagram: [],
    presentation: []
};

/** The reasons `SUI-THEME-FACET` gives; fixed phrases, never content */
export const FACET_REASONS = {
    kind: 'facet must be one of palette, typography, spacing, shape, elevation, motion, material, diagram, presentation',
    roleOnly: 'a diagram facet gives each slot one reference to a color role',
    group: 'token outside the facet\'s groups',
    overlay: 'overlay kind the facet may not carry',
    nested: 'a facet names no facets of its own',
    map: 'facets must map a facet kind to a facet name',
    notFacet: 'names a theme that is not a facet',
    otherKind: 'names a facet of another kind',
    listed: 'a facet is not a theme; name it in a theme\'s facets'
} as const;

export type FacetReason = keyof typeof FACET_REASONS;

/** A theme part as facets read it: a facet has `facet`, a composed theme `facets` */
export interface FacetedTheme {
    facet?: unknown;
    facets?: unknown;
    tokens?: unknown;
    overlays?: unknown;
    shared?: unknown;
    components?: unknown;
    narrow?: unknown;
}

/** The tokens and overlays a theme gives once its facets are applied */
export interface ResolvedTheme {
    tokens: JsonObject;
    overlays?: Record<string, { kind: string; tokens: JsonObject }>;
    /** The defaults of the properties the theme sets, its presentation facet's with its own over them */
    presentation?: Presentation;
}

export interface ThemeResolution {
    theme: ResolvedTheme;
    /** The facet names the theme reads, in the order of `FACET_KINDS` */
    facets: string[];
    errors: (BuildError & { theme: string })[];
}

function isTree(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFacetKind(value: unknown): value is FacetKind {
    return typeof value === 'string' && (FACET_KINDS as readonly string[]).includes(value);
}

/** True for a theme part that is a facet */
export function isFacet(theme: FacetedTheme | undefined): boolean {
    return theme !== undefined && theme.facet !== undefined;
}

/** The kind of facet a token path (segments below `tokens`) belongs to; undefined for a path no facet holds */
export function facetOfPath(path: readonly string[]): FacetKind | undefined {
    const [group] = path;
    if (group === undefined) return undefined;
    const kind = FACET_KINDS.find((facet) => FACET_GROUPS[facet].includes(group));
    if (kind !== undefined) return kind;
    if (!Object.hasOwn(DEFAULT_TOKENS, group) && path.length > 1 && path[path.length - 1] === 'radius') return 'shape';
    return undefined;
}

function leafEntries(tree: JsonObject, prefix: readonly string[] = []): [string[], JsonValue][] {
    const entries: [string[], JsonValue][] = [];
    for (const [key, value] of Object.entries(tree)) {
        const path = [...prefix, ...key.split('.')];
        if (isTree(value)) entries.push(...leafEntries(value, path));
        else entries.push([path, value]);
    }
    return entries;
}

function leafPaths(tree: JsonObject, prefix: readonly string[] = []): string[][] {
    const paths: string[][] = [];
    for (const [key, value] of Object.entries(tree)) {
        const path = [...prefix, ...key.split('.')];
        if (isTree(value)) paths.push(...leafPaths(value, path));
        else paths.push(path);
    }
    return paths;
}

export function facetError(reason: FacetReason, name: string, statePath: string): BuildError {
    return buildError('SUI-THEME-FACET', { name, path: statePath, reason: FACET_REASONS[reason], statePath });
}

/**
 * The shape errors of one theme part's facet fields: a facet (`facet` set) must be a known kind, name no `facets`, and
 * keep its tokens and its overlays' tokens in its groups, carrying only the overlay kinds its kind allows; a theme's
 * `facets` must map facet kinds to names. Paths are below `base` (`$` for the part on its own)
 */
export function facetProblems(name: string, theme: FacetedTheme, base = '$'): BuildError[] {
    const errors: BuildError[] = [];
    if (theme.facet === undefined) {
        if (theme.facets === undefined) return errors;
        if (!isTree(theme.facets)) return [facetError('map', name, `${base}.facets`)];
        for (const [kind, facet] of Object.entries(theme.facets)) {
            if (!isFacetKind(kind) || typeof facet !== 'string') errors.push(facetError('map', name, `${base}.facets.${kind}`));
        }
        return errors;
    }
    const kind = theme.facet;
    if (!isFacetKind(kind)) return [facetError('kind', name, `${base}.facet`)];
    if (theme.facets !== undefined) errors.push(facetError('nested', name, `${base}.facets`));
    const outside = (tree: unknown, at: string): void => {
        if (!isTree(tree)) return;
        for (const path of leafPaths(tree)) {
            if (facetOfPath(path) !== kind) errors.push(facetError('group', name, `${at}.${path.join('.')}`));
        }
    };
    outside(theme.tokens, `${base}.tokens`);
    // A diagram scheme follows whatever palette and mode it is used with, so it names color roles only (depth aside)
    if (kind === 'diagram' && isTree(theme.tokens)) {
        for (const [path, value] of leafEntries(theme.tokens)) {
            // Depth is light and shadow over the slot's colours, so it may also be a literal colour (white or black at an alpha)
            const depth = path[0] === 'diagram' && path[1] === 'depth' && typeof value === 'string' && isColor(value.trim());
            if (!isColorRoleReference(value) && !depth) errors.push(facetError('roleOnly', name, `${base}.tokens.${path.join('.')}`));
        }
    }
    if (isTree(theme.overlays)) {
        for (const [overlay, value] of Object.entries(theme.overlays)) {
            if (!isTree(value)) continue;
            const overlayKind = value['kind'];
            if (typeof overlayKind !== 'string' || !(FACET_OVERLAYS[kind] as readonly string[]).includes(overlayKind)) {
                errors.push(facetError('overlay', name, `${base}.overlays.${overlay}`));
            }
            outside(value['tokens'], `${base}.overlays.${overlay}.tokens`);
        }
    }
    return errors;
}

function overlaysOf(theme: FacetedTheme): Record<string, { kind: string; tokens: JsonObject }> {
    const found: Record<string, { kind: string; tokens: JsonObject }> = {};
    if (!isTree(theme.overlays)) return found;
    for (const [name, overlay] of Object.entries(theme.overlays)) {
        if (isTree(overlay) && typeof overlay['kind'] === 'string' && isTree(overlay['tokens'])) found[name] = { kind: overlay['kind'], tokens: overlay['tokens'] };
    }
    return found;
}

function cloneTree(tree: JsonObject): JsonObject {
    return JSON.parse(JSON.stringify(tree)) as JsonObject;
}

/**
 * The tokens and overlays of a theme with its facets applied: the facets' tokens in the order of `FACET_KINDS`, then
 * the theme's own tokens over them. Overlays of the same name and kind are merged (a palette's and an elevation's
 * `dark`), then the theme's own overlays over them. A token the theme sets in its own tokens is taken out of the
 * facets' overlays, so the theme's value holds in every mode unless its own overlay sets another. A facet the owner lacks is left to the caller, which reports it as
 * missing; a name that is not a facet, or a facet of another kind, is `SUI-THEME-FACET` and adds nothing. `at` is the
 * path the theme is named at, for the errors. Pure: the result shares nothing with the parts
 */
export function resolveTheme(name: string, theme: FacetedTheme, themes: Readonly<Record<string, FacetedTheme>>, at: string): ThemeResolution {
    const errors: ThemeResolution['errors'] = [];
    const facets: string[] = [];
    const trees: JsonObject[] = [];
    const overlays: Record<string, { kind: string; tokens: JsonObject }> = {};
    const addOverlays = (from: FacetedTheme): void => {
        for (const [overlay, value] of Object.entries(overlaysOf(from))) {
            const existing = overlays[overlay];
            overlays[overlay] =
                existing !== undefined && existing.kind === value.kind ? { kind: value.kind, tokens: mergeTokenTrees(existing.tokens, value.tokens) } : { kind: value.kind, tokens: cloneTree(value.tokens) };
        }
    };
    const named = isTree(theme.facets) && theme.facet === undefined ? theme.facets : {};
    let presentationFacet: FacetedTheme | undefined;
    for (const kind of FACET_KINDS) {
        const facet = named[kind];
        if (typeof facet !== 'string' || !Object.hasOwn(themes, facet)) continue;
        const part = themes[facet] as FacetedTheme;
        if (part.facet !== kind) {
            errors.push({ ...facetError(part.facet === undefined ? 'notFacet' : 'otherKind', name, `${at}.facets.${kind}`), theme: name });
            continue;
        }
        facets.push(facet);
        if (kind === 'presentation') presentationFacet = part;
        if (isTree(part.tokens)) trees.push(part.tokens);
        addOverlays(part);
    }
    if (isTree(theme.tokens)) {
        trees.push(theme.tokens);
        for (const overlay of Object.values(overlays)) overlay.tokens = withoutLeaves(overlay.tokens, theme.tokens);
    }
    addOverlays(theme);
    const tokens = mergeTokenTrees(...trees.map(cloneTree));
    // A theme that is itself a presentation facet gives its own presentation, as the one facet of a probe theme does
    const presentation = mergePresentation(presentationFacet, theme.facet === undefined || theme.facet === 'presentation' ? theme : undefined);
    return { theme: { tokens, ...(Object.keys(overlays).length > 0 && { overlays }), ...(presentation !== undefined && { presentation }) }, facets, errors };
}

/** `tree` without the leaves `own` sets: a copy, pruned of groups left empty */
function withoutLeaves(tree: JsonObject, own: JsonObject): JsonObject {
    const kept: JsonObject = {};
    for (const [key, value] of Object.entries(tree)) {
        if (!Object.hasOwn(own, key)) kept[key] = value;
        else if (isTree(value) && isTree(own[key])) {
            const inner = withoutLeaves(value, own[key] as JsonObject);
            if (Object.keys(inner).length > 0) kept[key] = inner;
        }
    }
    return kept;
}

/** The facet names a theme part names in `facets`, by kind; empty for a facet or a theme without facets */
export function namedFacets(theme: FacetedTheme): Partial<Record<FacetKind, string>> {
    if (theme.facet !== undefined || !isTree(theme.facets)) return {};
    const named: Partial<Record<FacetKind, string>> = {};
    for (const [kind, facet] of Object.entries(theme.facets as Record<string, JsonValue>)) {
        if (isFacetKind(kind) && typeof facet === 'string') named[kind] = facet;
    }
    return named;
}

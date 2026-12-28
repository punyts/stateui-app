import type { AppDocument, JsonObject, ThemeOverlay } from '../types.js';
import { buildOverlayCatalog, composeOverlays, hasOverlay, mergeTokenTrees } from './overlays/catalog.js';
import { SHIPPED_OVERLAYS } from './overlays/shipped.js';
import { KIND_GROUPS, OVERLAY_KINDS, SYSTEM, SYSTEM_KINDS, isOverlayKind } from './overlays/types.js';
import type { ThemeOverlays, TokenOverlay } from './overlays/types.js';
import type { TokenTree } from './types.js';
import type { Presentation } from './presentation.js';
import { mergeOverDefaults } from './validate.js';

/** The key of `$.theme.active` that names the active theme of an app with `appThemes` */
export const THEME_KEY = 'theme';

/** The tokens and overlays one theme gives: an entry of `appThemes`, or the document's `theme.tokens` and `themes` */
export interface ThemeSource {
    tokens: JsonObject;
    overlays?: Record<string, ThemeOverlay>;
    /** The defaults of the properties the theme sets */
    presentation?: Presentation;
}

type ThemeDocument = Pick<AppDocument, 'theme' | 'themes' | 'appThemes'>;

/** The names of the app's themes in order; empty for a document without `appThemes` */
export function appThemeNames(document: ThemeDocument): string[] {
    return Object.keys(document.appThemes ?? {});
}

/** True when the document lists a theme of that name */
export function hasAppTheme(document: ThemeDocument, name: unknown): name is string {
    return typeof name === 'string' && document.appThemes !== undefined && Object.hasOwn(document.appThemes, name);
}

/**
 * The theme an app starts with: `requested` when the app has it, then the document's `theme.active.theme`, then the
 * first of `appThemes`. Undefined for a document without `appThemes`
 */
export function startTheme(document: ThemeDocument, requested?: string): string | undefined {
    if (hasAppTheme(document, requested)) return requested;
    const own = document.theme?.active?.[THEME_KEY];
    if (hasAppTheme(document, own)) return own;
    return appThemeNames(document)[0];
}

/** The tokens and overlays of the named theme; the document's own `theme.tokens` and `themes` without that theme */
export function themeSource(document: ThemeDocument, name: string | undefined): ThemeSource {
    if (hasAppTheme(document, name)) {
        const entry = (document.appThemes as Record<string, ThemeSource>)[name] as ThemeSource;
        return { tokens: entry.tokens ?? {}, ...(entry.overlays === undefined ? {} : { overlays: entry.overlays }), ...(entry.presentation === undefined ? {} : { presentation: entry.presentation }) };
    }
    const presentation = document.theme?.presentation;
    return { tokens: document.theme?.tokens ?? {}, ...(document.themes === undefined ? {} : { overlays: document.themes }), ...(presentation === undefined ? {} : { presentation }) };
}

/**
 * The presentation of the theme an app starts with (`startTheme` with `requested`): what the nodes that leave a themed
 * property unset show
 */
export function startPresentation(document: ThemeDocument, requested?: string): Presentation | undefined {
    return themeSource(document, startTheme(document, requested)).presentation;
}

/** How a refused theme name names the app's themes in `SUI-STATE-INVALID` */
export function themeWords(document: ThemeDocument): string {
    return `the app's themes (${appThemeNames(document).join(', ')})`;
}

/**
 * The active overlay name of each kind once the theme with `catalog` (the shipped overlays plus its own, from
 * `buildOverlayCatalog`) and its own `overlays` is active: a name the new theme has stays, and `system` stays for
 * `mode` and `motion`; any other name falls back to the theme's own first overlay of that kind, then to `system` for
 * `mode` and `motion`, then to the first shipped overlay of the kind (`default` for `brand`)
 */
export function activeAfterSwitch(
    active: Readonly<Record<string, string>>,
    catalog: ThemeOverlays,
    overlays: Readonly<Record<string, ThemeOverlay>> | undefined
): Record<string, string> {
    const result: Record<string, string> = {};
    for (const kind of OVERLAY_KINDS) {
        const name = active[kind];
        const system = SYSTEM_KINDS.includes(kind);
        if (name !== undefined && (hasOverlay(catalog, kind, name) || (system && name === SYSTEM))) {
            result[kind] = name;
            continue;
        }
        const own = Object.entries(overlays ?? {}).find(([candidate, overlay]) => overlay.kind === kind && hasOverlay(catalog, kind, candidate));
        if (own !== undefined) result[kind] = own[0];
        else if (system) result[kind] = SYSTEM;
        else result[kind] = Object.keys(SHIPPED_OVERLAYS[kind] ?? {})[0] as string;
    }
    return result;
}

function isTree(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The part of `tokens` at or below the given group paths (`font.family`, `color`), as a sparse tree */
function withinGroups(tokens: JsonObject, groups: readonly string[]): JsonObject {
    const result: JsonObject = {};
    for (const group of groups) {
        const segments = group.split('.');
        let value: unknown = tokens;
        for (const segment of segments) value = isTree(value) ? value[segment] : undefined;
        if (value === undefined) continue;
        let cursor = result;
        for (const segment of segments.slice(0, -1)) {
            const next = cursor[segment];
            cursor = isTree(next) ? next : (cursor[segment] = {});
        }
        cursor[segments.at(-1) as string] = structuredClone(value) as JsonObject;
    }
    return result;
}

/**
 * The overlays a theme applies, at mount and on a live switch alike: the catalog of `buildOverlayCatalog`, where each
 * overlay the theme takes as its own has the theme's tokens within its kind's groups laid over it, and the theme's own
 * overlay of that name over those. The theme takes the first shipped overlay of each kind (`light`, `default`, `full`)
 * and every overlay it writes itself (a refinement of a shipped mode, or a name of its own). A shipped overlay the
 * theme leaves alone (`dark` without the theme's `dark`, `contrast`, `reduced`) stays as shipped and wins over the
 * theme's tokens, so high contrast and reduced motion always apply. So the layers are, last winning: the shipped
 * overlay, the theme's tokens where the theme takes the overlay, the theme's own overlay
 */
export function themeOverlays(source: ThemeSource): ThemeOverlays {
    const { overlays } = buildOverlayCatalog(source.overlays);
    const result: Record<string, Record<string, TokenOverlay>> = {};
    for (const [kind, named] of Object.entries(overlays)) {
        const own = isOverlayKind(kind) ? withinGroups(source.tokens, KIND_GROUPS[kind]) : {};
        const first = Object.keys(SHIPPED_OVERLAYS[kind] ?? {})[0];
        result[kind] = {};
        for (const [name, overlay] of Object.entries(named)) {
            const shipped = (SHIPPED_OVERLAYS[kind] as Record<string, TokenOverlay> | undefined)?.[name];
            const refined = overlay !== shipped ? source.overlays?.[name] : undefined;
            const taken = name === first || refined !== undefined;
            const refinement = refined?.kind === kind && isTree(refined.tokens) ? refined.tokens : {};
            result[kind][name] = { tokens: taken ? mergeTokenTrees(overlay.tokens, own, refinement) : overlay.tokens };
        }
    }
    return result;
}

/** A base token a theme write sets that the theme's own overlay hides */
export interface ShadowedToken {
    /** The token path as written, such as `color.accent.base` */
    readonly path: string;
    /** The theme's overlay that sets it too, such as `light` */
    readonly overlay: string;
}

/** True when the tree sets the path or something at or below it, or a leaf above it */
function setsPath(tree: JsonObject, segments: readonly string[]): boolean {
    let cursor: unknown = tree;
    for (const segment of segments) {
        if (!isTree(cursor)) return true;
        if (!Object.hasOwn(cursor, segment)) return false;
        cursor = cursor[segment];
    }
    return true;
}

/**
 * The base tokens among `paths` that the theme's own refinement of a shipped overlay it applies from the start (`light`,
 * `default`, `full`) also sets. That overlay is laid over the base (`themeOverlays`), so such a token never shows until
 * another overlay of its kind is chosen, and a write to the base looks as if it did nothing: the token belongs in that
 * overlay. Overlays chosen later, such as `dark`, are meant to differ from the base and are not counted
 */
export function shadowedTokens(source: ThemeSource, paths: readonly string[]): ShadowedToken[] {
    const shadowed: ShadowedToken[] = [];
    for (const [kind, named] of Object.entries(SHIPPED_OVERLAYS)) {
        const first = Object.keys(named)[0];
        const own = first === undefined ? undefined : source.overlays?.[first];
        if (first === undefined || own?.kind !== kind || !isTree(own.tokens)) continue;
        for (const path of paths) if (setsPath(own.tokens, path.split('.'))) shadowed.push({ path, overlay: first });
    }
    return shadowed;
}

/**
 * The whole token tree of a theme with the overlays `names` picks (by kind; `system` resolved by the caller): the
 * defaults, then the theme's tokens, then the overlays of `themeOverlays`. The runtime and the tools that show a
 * theme's values per mode use this one order
 */
export function themeTokens(source: ThemeSource, names: Readonly<Record<string, string>>): TokenTree {
    return mergeOverDefaults(mergeTokenTrees(source.tokens, composeOverlays(themeOverlays(source), names)));
}

import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { cloneJson, isObject } from '../resolve/merge.js';
import { initialRoute, isRouteRefusal, keptRoutes, routeTo } from '../route/index.js';
import type { RouteState } from '../route/index.js';
import { OVERLAY_KINDS, SYSTEM, SYSTEM_KINDS, THEME_KEY, buildOverlayCatalog, hasAppTheme, hasOverlay, startTheme, themeSource } from '../theme/index.js';
import type { OverlayKind } from '../theme/index.js';
import { PREFIXES, RESERVED_KEYS } from '../types.js';
import type { AppDocument, JsonObject, JsonValue } from '../types.js';

/**
 * What one person did in an app: the articulation of the app node (`app`) and of each screen (`screens`, by name), the
 * route, the active overlay names and the person's data. Shaped like a `StateSnapshot`; every part is sparse
 */
export interface AppInstance {
    app: JsonObject;
    screens: JsonObject;
    route?: RouteState;
    theme?: { active?: Record<string, string> };
    data?: JsonObject;
}

/** The definition's own starting values, before an instance is laid over them; never changed */
export interface InstanceBase {
    /** The resolved app node tree */
    app: JsonObject;
    /** Each screen's resolved root by name */
    screens?: Readonly<Record<string, JsonObject>>;
    data: JsonObject;
}

export interface LaidInstance {
    app: JsonObject;
    screens?: Record<string, JsonObject>;
    data: JsonObject;
    /** The instance's route when the app still has its screen and the params fit; otherwise the start route */
    route?: RouteState;
    /** The instance's active overlay names the app still has; the theme step lays them over the document's */
    active: Record<string, string>;
    /** `SUI-INSTANCE-STALE` warnings for the values that were dropped */
    warnings: BuildError[];
}

/** The keys of a node that belong to the definition, never to an instance */
const STRUCTURE: readonly string[] = [RESERVED_KEYS.component, RESERVED_KEYS.layout, RESERVED_KEYS.placement, RESERVED_KEYS.theme, RESERVED_KEYS.presentation, RESERVED_KEYS.suggested, RESERVED_KEYS.on];

/** The properties a component declares, by its name; undefined for a name it does not know */
export type DeclaredProperties = (component: string) => ReadonlySet<string> | undefined;

function isNodeValue(value: unknown): value is JsonObject {
    return isObject(value) && typeof value[RESERVED_KEYS.component] === 'string';
}

/** True for a value that holds nodes (a node, or a map of them such as `children`), whose keys the definition owns */
function holdsNodes(value: JsonObject): boolean {
    return isNodeValue(value) || Object.values(value).some(isNodeValue);
}

/**
 * Lays an articulation overlay on a copy of a node tree: an object recurses, any other value replaces. On a node, only
 * keys the definition has or the node's component declares are laid, so a value of a node or property the app no
 * longer has is dropped; inside a property's value (a list's `items`, a record), new keys are laid too, as the person's
 * own values. Content (`_` keys, a label) is laid where the definition has it. Links (`<-` keys), metadata (`@` keys)
 * and the node structure (`component`, `on`, `layout`, `placement`, `theme`) are never laid
 */
function layTree(base: JsonObject, overlay: JsonObject, declared: DeclaredProperties | undefined, open = false): JsonObject {
    const result = cloneJson(base) as JsonObject;
    const component = base[RESERVED_KEYS.component];
    const isNode = typeof component === 'string';
    const own = isNode && declared !== undefined ? declared(component) : undefined;
    for (const [key, value] of Object.entries(overlay)) {
        if (key.startsWith(PREFIXES.link)) continue;
        // Content is laid only where the definition has it: a person may change a label, never add one
        if (key.startsWith(PREFIXES.content) && !Object.hasOwn(base, key)) continue;
        if (isNode && (STRUCTURE.includes(key) || key.startsWith(PREFIXES.meta))) continue;
        if (!Object.hasOwn(base, key)) {
            const known = isNode ? own?.has(key) === true && key !== RESERVED_KEYS.children : open;
            if (known) result[key] = cloneJson(value);
            continue;
        }
        const current = base[key] as JsonValue;
        if (!(isObject(current) && isObject(value))) {
            result[key] = cloneJson(value);
            continue;
        }
        const nested = !(isNode && key === RESERVED_KEYS.children) && !holdsNodes(current);
        result[key] = layTree(current, value, declared, nested);
    }
    return result;
}

/**
 * Whether a value is a record (docs/design/statenet-media.md, "A record is the unit of media"): an object holding
 * `segments` or `pixels` objects, or an `init`
 */
export function isRecordValue(value: unknown): boolean {
    return isObject(value) && (isObject(value['segments']) || isObject(value['pixels']) || (value['init'] !== undefined && value['init'] !== null));
}

/**
 * Lays a sparse overlay over a copy of values: an object recurses, any other value replaces, and new keys are added.
 * Neither input is changed. An instance's data is laid over the definition's with it, and a person's persona over
 * their base settings (docs/design/person-settings.md)
 */
export function layValues(base: JsonObject, overlay: JsonObject): JsonObject {
    const result = cloneJson(base) as JsonObject;
    for (const [key, value] of Object.entries(overlay)) {
        const own = result[key];
        // a record (media or a raster image) is laid whole: an instance never merges its segments or blocks into the definition's
        result[key] = isObject(own) && isObject(value) && !isRecordValue(own) && !isRecordValue(value) ? layValues(own, value) : cloneJson(value);
    }
    return result;
}

function stale(target: string, path: string, reason: string): BuildError {
    return buildError('SUI-INSTANCE-STALE', { target, path, reason, statePath: path });
}

/**
 * The definition's starting values with the layers laid over them, lowest first (docs/design/instance-layers-and-history.md:
 * an org's defaults, then the person's instance). Each layer is laid as an instance is: its values, never structure, so a
 * higher layer wins at the paths it sets and the rest shows the layer below. The base and the layers are never changed.
 * Values of nodes and screens the definition no longer has are dropped without a word: they are what a person (or an
 * org) did with a part that is gone. The route is the highest layer's that has one; a route to a screen the app no
 * longer has (or whose params no longer fit) falls back to the start route (the params kept for screens that keep them
 * stay, those that no longer fit are dropped). The active overlay names are the layers' merged, higher over lower: a
 * theme (`theme.active.theme`) the app no longer lists falls back to its first, and an active overlay name the theme the
 * app opens with does not have falls back to the document's; each is a `SUI-INSTANCE-STALE` warning. With
 * `declared`, a node also takes a value of a property its component declares that the definition leaves unset (a list
 * filled by a `query`)
 */
export function layInstances(
    base: InstanceBase,
    layers: readonly AppInstance[],
    document: Pick<AppDocument, 'screens' | 'start' | 'theme' | 'themes' | 'appThemes'>,
    declared?: DeclaredProperties
): LaidInstance {
    const warnings: BuildError[] = [];
    let app = cloneJson(base.app) as JsonObject;
    for (const layer of layers) if (isObject(layer.app)) app = layTree(app, layer.app, declared);

    let screens: Record<string, JsonObject> | undefined;
    if (base.screens !== undefined) {
        screens = {};
        for (const [name, root] of Object.entries(base.screens)) {
            let laid = cloneJson(root) as JsonObject;
            for (const layer of layers) {
                const overlay = isObject(layer.screens) ? layer.screens[name] : undefined;
                if (isObject(overlay)) laid = layTree(laid, overlay, declared);
            }
            screens[name] = laid;
        }
    }

    let data = cloneJson(base.data) as JsonObject;
    for (const layer of layers) if (isObject(layer.data)) data = layValues(data, layer.data);

    const asked = [...layers].reverse().find((layer) => layer.route !== undefined)?.route;
    const start = initialRoute(document);
    let route = start;
    if (asked !== undefined && start !== undefined) {
        const target = routeTo(document.screens, asked.screen, asked.params);
        if (isRouteRefusal(target)) {
            const known = Object.hasOwn(document.screens ?? {}, asked.screen);
            const what = known ? `params for the screen "${asked.screen}"` : `the screen "${asked.screen}"`;
            warnings.push(stale(what, '$.route', `the app opens its start screen "${start.screen}"`));
        } else route = target;
    }
    // The params kept for other screens stay while their screens still keep them and they still fit
    const kept = keptRoutes(document.screens, asked?.kept);
    if (route !== undefined && kept !== undefined) route = { ...route, kept: { ...kept, ...(route.kept ?? {}) } };

    const active: Record<string, string> = {};
    const given: Record<string, string> = Object.assign({}, ...layers.map((layer) => layer.theme?.active ?? {}));
    const requested = given[THEME_KEY];
    if (requested !== undefined && document.appThemes !== undefined) {
        if (hasAppTheme(document, requested)) active[THEME_KEY] = requested;
        else warnings.push(stale(`the theme "${requested}"`, `$.theme.active.${THEME_KEY}`, `the app opens its theme "${startTheme(document) as string}"`));
    }
    // The overlay names are looked up in the theme the app opens with
    const { overlays } = buildOverlayCatalog(themeSource(document, startTheme(document, active[THEME_KEY])).overlays);
    for (const [kind, name] of Object.entries(given)) {
        if (kind === THEME_KEY && document.appThemes !== undefined) continue;
        const path = `$.theme.active.${kind}`;
        const known = (OVERLAY_KINDS as readonly string[]).includes(kind);
        if (known && (hasOverlay(overlays, kind, name) || (name === SYSTEM && SYSTEM_KINDS.includes(kind as OverlayKind)))) {
            active[kind] = name;
        } else {
            const what = known ? `the ${kind} overlay "${name}"` : `the overlay kind "${kind}"`;
            warnings.push(stale(what, path, 'the app keeps its own choice'));
        }
    }

    return { app, ...(screens === undefined ? {} : { screens }), data, ...(route === undefined ? {} : { route }), active, warnings };
}

/**
 * The paths whose value differs between two states, as a sparse object: an object recurses, any other value that
 * differs (arrays compared whole) is taken from `current`, and a key `current` no longer has is `null`. Two equal
 * states give `{}`. Neither input is changed
 */
export function diffInstance(definition: Readonly<JsonObject>, current: Readonly<JsonObject>): JsonObject {
    const diff: JsonObject = {};
    for (const [key, value] of Object.entries(current)) {
        const own = definition[key];
        if (isObject(own) && isObject(value) && !isRecordValue(own) && !isRecordValue(value)) {
            const inner = diffInstance(own, value);
            if (Object.keys(inner).length > 0) diff[key] = inner;
        } else if (own === undefined || JSON.stringify(own) !== JSON.stringify(value)) diff[key] = cloneJson(value);
    }
    for (const key of Object.keys(definition)) {
        if (!Object.hasOwn(current, key)) diff[key] = null;
    }
    return diff;
}

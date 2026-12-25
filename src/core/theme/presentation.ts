import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import type { ComponentLibrary } from '../resolve/types.js';
import type { PropertyShape, Shape } from '../shape/types.js';
import type { JsonObject, JsonValue } from '../types.js';

/**
 * The defaults of the properties a theme may set (docs/design/theme-presentation.md): `shared` for a property of every
 * component that declares it, `components` for a property of one component by its name
 */
export interface PresentationDefaults {
    shared?: Record<string, JsonValue>;
    components?: Record<string, Record<string, JsonValue>>;
}

/** A theme's presentation: its defaults, and the defaults that replace them while the app is narrow */
export interface Presentation extends PresentationDefaults {
    narrow?: PresentationDefaults;
}

/** The keys of a theme part, and of a node's `presentation`, that hold presentation defaults */
export const PRESENTATION_KEYS = ['shared', 'components', 'narrow'] as const;

/** The reasons `SUI-THEME-PRESENTATION` gives; fixed phrases, never values */
export const PRESENTATION_REASONS = {
    map: 'must be an object',
    key: 'is not shared, components or narrow',
    component: 'names no component of the catalog',
    property: 'names no property a theme may set',
    value: 'holds a value the property does not take',
    nodeOnly: 'holds a value only a node may choose',
    nested: 'a narrow default holds no narrow of its own',
    where: 'only a presentation facet or a theme holds presentation defaults'
} as const;

export type PresentationReason = keyof typeof PRESENTATION_REASONS;

function isTree(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function presentationError(reason: PresentationReason, name: string, statePath: string): BuildError {
    return buildError('SUI-THEME-PRESENTATION', { name, path: statePath, reason: PRESENTATION_REASONS[reason], statePath });
}

/** The shape of a component that has one: a root or a shape component */
function shapeOf(library: ComponentLibrary, component: string): Shape | undefined {
    const entry = Object.hasOwn(library, component) ? library[component] : undefined;
    return entry === undefined || entry.tier === 'composed' ? undefined : entry.shape;
}

/** The property a theme may set, or undefined for a property that is not `themed` */
export function themedProperty(shape: Shape | undefined, name: string): PropertyShape | undefined {
    const property = shape !== undefined && Object.hasOwn(shape.properties, name) ? shape.properties[name] : undefined;
    return property?.themed === true ? property : undefined;
}

/** True when a theme may give the property the value: one of its values, never one of its `nodeOnly` values */
export function themedValueFits(property: PropertyShape, value: unknown): boolean {
    if (property.nodeOnly?.some((item) => item === value) === true) return false;
    if (property.values !== undefined) return property.values.some((item) => item === value);
    return typeof value === 'boolean';
}

/** The names of the properties a theme may set, by component, as `ui_tokens_list` lists them */
export function themedProperties(library: ComponentLibrary): Record<string, Record<string, PropertyShape>> {
    const found: Record<string, Record<string, PropertyShape>> = {};
    for (const component of Object.keys(library)) {
        const shape = shapeOf(library, component);
        if (shape === undefined) continue;
        for (const [name, property] of Object.entries(shape.properties)) {
            if (property.themed !== true) continue;
            (found[component] ??= {})[name] = property;
        }
    }
    return found;
}

function defaultsProblems(name: string, defaults: unknown, at: string, library: ComponentLibrary | undefined, narrow: boolean): BuildError[] {
    if (!isTree(defaults)) return [presentationError('map', name, at)];
    const errors: BuildError[] = [];
    const shared = new Map<string, PropertyShape[]>();
    if (library !== undefined) {
        for (const component of Object.keys(library)) {
            const shape = shapeOf(library, component);
            for (const key of shape?.shared ?? []) {
                const property = themedProperty(shape, key);
                if (property !== undefined) shared.set(key, [...(shared.get(key) ?? []), property]);
            }
        }
    }
    for (const [key, value] of Object.entries(defaults)) {
        const where = `${at}.${key}`;
        if (key === 'narrow') {
            if (narrow) errors.push(presentationError('nested', name, where));
            else errors.push(...defaultsProblems(name, value, where, library, true));
            continue;
        }
        if (key !== 'shared' && key !== 'components') {
            errors.push(presentationError('key', name, where));
            continue;
        }
        if (!isTree(value)) {
            errors.push(presentationError('map', name, where));
            continue;
        }
        if (key === 'shared') {
            for (const [property, given] of Object.entries(value)) {
                if (library === undefined) continue;
                const declared = shared.get(property);
                if (declared === undefined) errors.push(presentationError('property', name, `${where}.${property}`));
                else if (!declared.some((shape) => themedValueFits(shape, given))) {
                    errors.push(presentationError(declared.some((shape) => shape.nodeOnly?.includes(given) === true) ? 'nodeOnly' : 'value', name, `${where}.${property}`));
                }
            }
            continue;
        }
        for (const [component, properties] of Object.entries(value)) {
            const at = `${where}.${component}`;
            if (!isTree(properties)) {
                errors.push(presentationError('map', name, at));
                continue;
            }
            if (library === undefined) continue;
            const shape = shapeOf(library, component);
            if (shape === undefined) {
                errors.push(presentationError('component', name, at));
                continue;
            }
            for (const [property, given] of Object.entries(properties)) {
                const declared = themedProperty(shape, property);
                if (declared === undefined) errors.push(presentationError('property', name, `${at}.${property}`));
                else if (!themedValueFits(declared, given)) errors.push(presentationError(declared.nodeOnly?.includes(given) === true ? 'nodeOnly' : 'value', name, `${at}.${property}`));
            }
        }
    }
    return errors;
}

/**
 * The errors of the presentation defaults a theme part holds in `shared`, `components` and `narrow`, at paths below
 * `base`. Only a presentation facet or a theme that is no facet may hold them. With the library, each name must be a
 * component of it and a property it marks `themed`, and each value one the property takes and not one of its `nodeOnly`
 * values; without it only the form is checked
 */
export function presentationProblems(name: string, theme: { facet?: unknown } & Record<string, unknown>, library?: ComponentLibrary, base = '$'): BuildError[] {
    const present = PRESENTATION_KEYS.filter((key) => theme[key] !== undefined);
    if (present.length === 0) return [];
    if (theme.facet !== undefined && theme.facet !== 'presentation') return present.map((key) => presentationError('where', name, `${base}.${key}`));
    const defaults: JsonObject = {};
    for (const key of present) defaults[key] = theme[key] as JsonValue;
    return defaultsProblems(name, defaults, base, library, false);
}

/**
 * The errors of a node's `suggested` (the look values a library part suggests for it): an object of properties of the
 * node's own component that a theme may set, each with a value the property takes as a theme default
 */
export function nodeSuggestedProblems(component: string, suggested: unknown, at: string, library: ComponentLibrary): BuildError[] {
    if (!isTree(suggested)) return [presentationError('map', component, at)];
    const shape = shapeOf(library, component);
    const errors: BuildError[] = [];
    for (const [name, value] of Object.entries(suggested)) {
        const property = themedProperty(shape, name);
        if (property === undefined) errors.push(presentationError('property', component, `${at}.${name}`));
        else if (!themedValueFits(property, value)) errors.push(presentationError(property.nodeOnly?.includes(value) === true ? 'nodeOnly' : 'value', component, `${at}.${name}`));
    }
    return errors;
}

/**
 * The errors of a node's `presentation` (the defaults of its subtree): an object of `shared` and `components`, checked
 * against the library as a theme's are. A node's presentation holds no `narrow`
 */
export function nodePresentationProblems(name: string, presentation: unknown, at: string, library: ComponentLibrary): BuildError[] {
    if (!isTree(presentation)) return [presentationError('map', name, at)];
    return defaultsProblems(name, presentation, at, library, true);
}

function mergeDefaults(layers: readonly (PresentationDefaults | undefined)[]): PresentationDefaults {
    const shared: Record<string, JsonValue> = {};
    const components: Record<string, Record<string, JsonValue>> = {};
    for (const layer of layers) {
        if (layer === undefined) continue;
        if (isTree(layer.shared)) Object.assign(shared, layer.shared);
        if (isTree(layer.components)) {
            for (const [component, properties] of Object.entries(layer.components)) {
                if (isTree(properties)) components[component] = { ...(components[component] ?? {}), ...properties };
            }
        }
    }
    return {
        ...(Object.keys(shared).length > 0 && { shared }),
        ...(Object.keys(components).length > 0 && { components })
    };
}

/**
 * The presentation of a theme from its layers, lowest first (the facet's, then the theme's own): a later layer's value
 * wins at each property. Undefined when no layer sets anything. Pure: the result shares nothing with the layers
 */
export function mergePresentation(...layers: readonly (Partial<Record<(typeof PRESENTATION_KEYS)[number], unknown>> | undefined)[]): Presentation | undefined {
    const read = layers.map((layer) => (layer === undefined ? undefined : (JSON.parse(JSON.stringify(layer)) as Presentation)));
    const base = mergeDefaults(read);
    const narrow = mergeDefaults(read.map((layer) => (isTree(layer?.narrow) ? layer.narrow : undefined)));
    const merged: Presentation = { ...base, ...(Object.keys(narrow).length > 0 && { narrow }) };
    return Object.keys(merged).length > 0 ? merged : undefined;
}

/** The value one layer of defaults gives a component's property: its component default, else its shared default */
function layerValue(defaults: PresentationDefaults | undefined, component: string, name: string): JsonValue | undefined {
    if (!isTree(defaults)) return undefined;
    const own = isTree(defaults.components) ? defaults.components[component] : undefined;
    if (isTree(own) && Object.hasOwn(own, name)) return own[name];
    if (isTree(defaults.shared) && Object.hasOwn(defaults.shared, name)) return defaults.shared[name];
    return undefined;
}

/** What a property's chosen value is chosen from, nearest first, for `chooseThemed` */
export interface ThemedSources {
    /** The defaults of the node's ancestors, nearest first: a node's `presentation`, or a property an ancestor passes down */
    ancestors: readonly PresentationDefaults[];
    /** The active theme's presentation */
    theme?: Presentation;
    /** True while the app is narrow: the theme's `narrow` defaults come first */
    narrow: boolean;
    /** The node's `suggested`: the look values the library part it came from suggests, below the theme */
    suggested?: Readonly<Record<string, JsonValue>>;
}

/**
 * The value a node that leaves a `themed` property unset shows: the nearest ancestor's default, then the theme's narrow
 * default while the app is narrow, its component default, its shared default, then the node's `suggested` value (a
 * library part's suggestion), then the shape's default. A value the
 * property does not take, or a `nodeOnly` one, is passed over. Undefined for a property that is not themed
 */
export function chooseThemed(shape: Shape | undefined, component: string, name: string, sources: ThemedSources): JsonValue | undefined {
    const property = themedProperty(shape, name);
    if (property === undefined) return undefined;
    const layers: (PresentationDefaults | undefined)[] = [
        ...sources.ancestors,
        ...(sources.narrow ? [sources.theme?.narrow] : []),
        sources.theme,
        ...(sources.suggested !== undefined ? [{ shared: { ...sources.suggested } }] : [])
    ];
    for (const layer of layers) {
        const value = layerValue(layer, component, name);
        if (value !== undefined && themedValueFits(property, value)) return value;
    }
    return property.default;
}

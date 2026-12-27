import { ARTICULATION_NAMES, isArticulationName } from '../articulation/index.js';
import { nearestNames } from '../assemble/nearest.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { META_KEYS, META_KEY_NAMES, PREFIXES, RESERVED_KEYS } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import { describeProperty, fitsAnyType, fitsProperty, fitsType, isScalar, typesOf } from './fit.js';
import { MAX_PATTERN_INPUT } from './types.js';
import { pluralFormsProblem } from '../text/fill.js';
import type { PropertyShape, Shape } from './types.js';
import { LINKED, propertyApplies } from './condition.js';

/**
 * Node keys the tree owns; their content is checked with the document (the `layout` and `placement` validators),
 * not against the properties
 */
const TREE_KEYS: readonly string[] = [
    RESERVED_KEYS.component,
    RESERVED_KEYS.children,
    RESERVED_KEYS.layout,
    RESERVED_KEYS.placement,
    RESERVED_KEYS.theme,
    RESERVED_KEYS.presentation,
    RESERVED_KEYS.suggested,
    RESERVED_KEYS.on
];

/** What the caller knows and the shape does not */
export interface ValidateContext {
    /**
     * True when the name is in the icon list. The server reads the list from `icons.json`; without this function
     * any name of lower-case letters, digits and `-` is accepted
     */
    isIconName?(name: string): boolean;
    /** True when the node is itself inside a row template (the value of a `row: true` property), where `$row` is legal */
    insideRow?: boolean;
}

type StateCode = 'SUI-STATE-INVALID' | 'SUI-STATE-UNKNOWN' | 'SUI-STATE-REQUIRED' | 'SUI-STATE-RUNTIME' | 'SUI-NODE-NAME' | 'SUI-NODE-META';

/** An `@share` rule: the peers of a path of the node (`peers of .board`) */
const PEERS_OF = /^peers of (\.[A-Za-z0-9_-]+)+$/;

/** An `@id`: a name a `#name` reference can carry */
const NODE_ID = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * Checks one metadata key of a node: `@id` is a name; `@local`, `@secret` and `@transient` are `true` or a list of
 * properties the component declares, and no property is in two of them; `@history` is `"none"` or such a list. An unknown `@` key is `SUI-NODE-NAME`
 */
function checkMeta(shape: Shape, node: Node, key: string, path: string, walk: Walk): void {
    if (!META_KEY_NAMES.includes(key)) {
        report(walk, 'SUI-NODE-NAME', key, path);
        return;
    }
    const value = node[key] as JsonValue;
    if (key === META_KEYS.id) {
        if (typeof value !== 'string' || !NODE_ID.test(value)) report(walk, 'SUI-NODE-META', key, path);
        return;
    }
    if (key === META_KEYS.share) {
        // a map of declared properties to the path whose value names the peers
        if (!isObject(value) || Object.keys(value).length === 0) {
            report(walk, 'SUI-NODE-META', key, path);
            return;
        }
        for (const [name, rule] of Object.entries(value)) {
            if (!Object.hasOwn(shape.properties, name) || typeof rule !== 'string' || !PEERS_OF.test(rule)) report(walk, 'SUI-NODE-META', key, path);
        }
        return;
    }
    // `@history` is "none" (the node's branch) or a list of properties, never `true`
    if (key === META_KEYS.history ? value === 'none' : value === true) return;
    if (!Array.isArray(value) || value.length === 0) {
        report(walk, 'SUI-NODE-META', key, path);
        return;
    }
    for (const name of value) {
        if (typeof name !== 'string' || !Object.hasOwn(shape.properties, name)) report(walk, 'SUI-NODE-META', key, path);
    }
}

function isObject(value: JsonValue | undefined): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRowReference(value: JsonValue): value is string {
    return typeof value === 'string' && (value === '$row' || value.startsWith('$row.'));
}

function sameJson(a: JsonValue | undefined, b: JsonValue): boolean {
    return a !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

interface Walk {
    component: string;
    context: ValidateContext;
    errors: BuildError[];
}

function report(walk: Walk, code: StateCode, name: string, path: string): void {
    walk.errors.push(buildError(code, { name, path, statePath: path, component: walk.component }));
}

/**
 * Names a writer gives a property that a component calls otherwise, which an edit distance does not find: the HTML
 * attribute `type` for a field's `inputType`, and `value` for a boolean field's `checked`. A closed list
 */
const PROPERTY_ALIASES: Readonly<Record<string, readonly string[]>> = {
    type: ['inputType'],
    value: ['checked', 'selected'],
    radius: ['corners'],
    rounded: ['corners'],
    borderRadius: ['corners'],
    path: ['src'],
    url: ['src', 'href'],
    image: ['src'],
    alt: ['_alt'],
    text: ['_text'],
    title: ['_title'],
    label: ['_label'],
    placeholder: ['_placeholder'],
    caption: ['_caption'],
    _title: ['_text', '_label'],
    _text: ['_title', '_label'],
    _label: ['_title', '_text']
};

/** The most property names a message of an unknown property lists when it finds no near one */
const MAX_LISTED_PROPERTIES = 24;

/**
 * The properties of `candidates` a writer most likely meant by `name`: its aliases the candidates have, then the
 * nearest names (`nearestNames`); at most three
 */
export function nearestProperties(name: string, candidates: readonly string[]): string[] {
    const aliases = (Object.hasOwn(PROPERTY_ALIASES, name) ? (PROPERTY_ALIASES[name] as readonly string[]) : []).filter((alias) => candidates.includes(alias));
    return [...new Set([...aliases, ...nearestNames(name, candidates)])].filter((candidate) => candidate !== name).slice(0, 3);
}

/** Reports SUI-STATE-UNKNOWN and adds the nearest of `candidates` to its message, when there are any */
function reportUnknownName(walk: Walk, name: string, path: string, candidates: readonly string[]): void {
    report(walk, 'SUI-STATE-UNKNOWN', name, path);
    const near = nearestProperties(name, candidates);
    const error = walk.errors[walk.errors.length - 1] as BuildError;
    // A link (`<-name`) to a property that takes only a value: the property is there, the link is not
    const linked = name.startsWith(PREFIXES.link) ? name.slice(PREFIXES.link.length) : undefined;
    if (linked !== undefined && candidates.includes(linked)) {
        error.message += `; ${linked} here takes a value, not a link: write the value, or set it from logic when it changes`;
        return;
    }
    // A name another component uses for the same thing (`_label` on a button): say what this one calls it
    const alias = (Object.hasOwn(PROPERTY_ALIASES, name) ? (PROPERTY_ALIASES[name] as readonly string[]) : []).find((candidate) => candidates.includes(candidate));
    if (alias !== undefined) {
        error.message += `; this ${walk.component} calls it ${alias}`;
        return;
    }
    if (near.length > 0) {
        error.message += `; nearest: ${near.join(', ')}`;
        return;
    }
    // No near name: list what the component takes, so the next write can pick one without a ui_component_get
    const listed = candidates.slice(0, MAX_LISTED_PROPERTIES).join(', ');
    const more = candidates.length > MAX_LISTED_PROPERTIES ? ` and ${candidates.length - MAX_LISTED_PROPERTIES} more` : '';
    if (candidates.length > 0) error.message += `; it takes ${listed}${more}`;
}

/** The properties a node may set or link: every declared property but those the controller writes */
function settable(shape: Shape): string[] {
    return Object.entries(shape.properties).flatMap(([name, property]) => (property.runtime ? [] : [name]));
}

/**
 * Reports a property the shape does not have. For a shared property (`tone`, `size`, ...) the component does not
 * support, `other` carries the supported ones so the message can name them
 */
function reportUnknown(walk: Walk, shape: Shape, name: string, path: string): void {
    if (!isArticulationName(name)) {
        reportUnknownName(walk, name, path, settable(shape));
        return;
    }
    const supported = ARTICULATION_NAMES.filter((entry) => Object.hasOwn(shape.properties, entry));
    walk.errors.push(
        buildError('SUI-STATE-SHARED', {
            name,
            path,
            statePath: path,
            component: walk.component,
            other: supported.length > 0 ? supported.join(', ') : 'none'
        })
    );
}

/** Warns of each property the node sets to other than its default that its component does not read as the node is set (`appliesWhen`) */
function checkApplies(properties: Record<string, PropertyShape>, present: ReadonlySet<string>, linked: ReadonlySet<string>, values: JsonObject, base: string, walk: Walk): void {
    const valueOf = (name: string): unknown => (linked.has(name) ? LINKED : Object.hasOwn(values, name) ? values[name] : properties[name]?.default);
    for (const name of present) {
        // A node merged with its component's defaults holds every property but the themed ones: only a value other than the default is set
        if (properties[name]?.appliesWhen === undefined || JSON.stringify(values[name] ?? properties[name].default) === JSON.stringify(properties[name].default) || propertyApplies(name, properties as never, valueOf)) continue;
        const path = `${base}.${name}`;
        walk.errors.push(buildError('SUI-STATE-UNUSED', { name, path, statePath: path, component: walk.component, other: properties[name].appliesWhen!.map((condition) => condition.property).join(', ') }));
    }
}

/** Reports every required property and every conditionally required property that has no value or link */
function checkRequired(
    properties: Record<string, PropertyShape>,
    present: ReadonlySet<string>,
    linked: ReadonlySet<string>,
    values: JsonObject,
    base: string,
    walk: Walk
): void {
    for (const [name, property] of Object.entries(properties)) {
        if (present.has(name)) continue;
        const path = `${base}.${name}`;
        if (property.required) {
            report(walk, 'SUI-STATE-REQUIRED', name, path);
            continue;
        }
        const condition = property.requiredWhen;
        if (!condition || linked.has(condition.property)) continue;
        const actual = values[condition.property] ?? properties[condition.property]?.default;
        const holds = 'equals' in condition ? sameJson(actual, condition.equals) : !sameJson(actual, condition.notEquals);
        if (holds) {
            walk.errors.push(
                buildError('SUI-STATE-CONDITION', {
                    name,
                    path,
                    statePath: path,
                    component: walk.component,
                    other: condition.property
                })
            );
        }
    }
}

/** Checks the fields of one map item against the item shape */
function checkItem(items: Record<string, PropertyShape>, entry: JsonObject, base: string, walk: Walk): void {
    const present = new Set<string>();
    for (const key of Object.keys(entry)) {
        const path = `${base}.${key}`;
        if (key.startsWith('$') || key.startsWith(PREFIXES.reserved)) {
            report(walk, 'SUI-NODE-NAME', key, path);
            continue;
        }
        const property = Object.hasOwn(items, key) ? items[key] : undefined;
        if (!property) {
            reportUnknownName(walk, key, path, Object.keys(items));
            continue;
        }
        present.add(key);
        checkValue(property, entry[key] as JsonValue, key, path, walk);
    }
    checkRequired(items, present, new Set(), entry, base, walk);
}

/** Walks a map so each violation carries the path with the map key */
function checkMap(property: PropertyShape, value: JsonObject, base: string, walk: Walk): void {
    const items = property.items;
    for (const [key, entry] of Object.entries(value)) {
        const path = `${base}.${key}`;
        if (items === 'string') {
            if (typeof entry !== 'string') report(walk, 'SUI-STATE-INVALID', key, path);
        } else if (items === 'scalar') {
            if (!isScalar(entry)) report(walk, 'SUI-STATE-INVALID', key, path);
        } else if (items !== undefined) {
            if (isObject(entry)) checkItem(items, entry, path, walk);
            else report(walk, 'SUI-STATE-INVALID', key, path);
        }
    }
}

/** True when an object value is read as a map: the property has a map type and no other type takes the object */
function readsAsMap(property: PropertyShape, value: JsonValue): value is JsonObject {
    const types = typesOf(property);
    return types.includes('map') && isObject(value) && !types.some((type) => type !== 'map' && fitsType(type, value));
}

/** Checks one value against its property: types, allowed values, validators, icon names and map contents */
function checkValue(property: PropertyShape, value: JsonValue, name: string, path: string, walk: Walk): void {
    const formsProblem = property.validators.pluralForms === true && readsAsMap(property, value) ? pluralFormsProblem(value) : undefined;
    if (formsProblem !== undefined) {
        walk.errors.push(buildError('SUI-STATE-FORMS', { name, path, reason: formsProblem, statePath: path, component: walk.component }));
        return;
    }
    if (readsAsMap(property, value)) {
        const before = walk.errors.length;
        checkMap(property, value, path, walk);
        if (walk.errors.length === before && !fitsProperty(property, value)) report(walk, 'SUI-STATE-INVALID', name, path);
        return;
    }
    if (!fitsProperty(property, value)) {
        report(walk, 'SUI-STATE-INVALID', name, path);
        const error = walk.errors[walk.errors.length - 1] as BuildError;
        if (property.validators.pattern !== undefined && typeof value === 'string' && value.length > MAX_PATTERN_INPUT) {
            error.message += `: the value is ${value.length} characters, over the ${MAX_PATTERN_INPUT} a pattern-checked value may have`;
        } else if (looksLikeStatePath(value)) {
            error.message += `: a state path written as a value is a string; link the property with "${PREFIXES.link}${name}" to follow the path`;
        } else {
            error.message += `; it takes ${describeProperty(property)}`;
        }
        return;
    }
    const isIconName = walk.context.isIconName;
    if (!isIconName || typeof value !== 'string' || value === '') return;
    const types = typesOf(property);
    const takenByOtherType = types.some((type) => type !== 'icon' && type !== 'map' && fitsType(type, value));
    if (types.includes('icon') && !takenByOtherType && fitsAnyType(property, value) && !isIconName(value)) {
        report(walk, 'SUI-STATE-INVALID', name, path);
        const error = walk.errors[walk.errors.length - 1] as BuildError;
        error.message += `: "${value}" is neither one of the app's own icons nor an icon of the set`;
    }
}

/** True when a plain value reads as a state path (`$.data.products`, `$row.title`): the writer meant a link */
function looksLikeStatePath(value: JsonValue): boolean {
    return typeof value === 'string' && /^\$(?:\.|row\b|item\b)/.test(value);
}

function reportRow(walk: Walk, target: string, path: string): void {
    walk.errors.push(buildError('SUI-LINK-ROW', { target, path, statePath: path, component: walk.component }));
}

function scanOn(value: JsonValue, path: string, walk: Walk): void {
    if (isRowReference(value)) {
        reportRow(walk, value, path);
    } else if (Array.isArray(value)) {
        value.forEach((entry, index) => scanOn(entry, `${path}.${index}`, walk));
    } else if (isObject(value)) {
        for (const [key, entry] of Object.entries(value)) scanOn(entry, `${path}.${key}`, walk);
    }
}

/**
 * Looks for `$row` links and `on` entries in a value that has no shape here. A node is read only at its own level:
 * a node below it (a row template in its slot) is left to the tree walk, which checks it against its own shape and
 * knows whether it is a row template. `insideNode` is true once a node has been entered
 */
function scanGeneric(value: JsonValue, path: string, walk: Walk, insideNode = false): void {
    if (Array.isArray(value)) {
        value.forEach((entry, index) => scanGeneric(entry, `${path}.${index}`, walk, insideNode));
    } else if (isObject(value)) {
        const isNode = typeof value[RESERVED_KEYS.component] === 'string';
        if (isNode && insideNode) return;
        for (const [key, entry] of Object.entries(value)) {
            if (key === RESERVED_KEYS.children) continue;
            const child = `${path}.${key}`;
            if (key === RESERVED_KEYS.on) scanOn(entry, child, walk);
            else if (key.startsWith(PREFIXES.link)) {
                if (isRowReference(entry)) reportRow(walk, entry, child);
            } else scanGeneric(entry, child, walk, insideNode || isNode);
        }
    }
}

/** Looks for `$row` in a property value, leaving out `row: true` properties and map fields */
function scanValue(property: PropertyShape, value: JsonValue, path: string, walk: Walk): void {
    if (property.row) return;
    const items = property.items;
    if (typeof items === 'object' && readsAsMap(property, value)) {
        for (const [key, entry] of Object.entries(value)) {
            if (!isObject(entry)) continue;
            for (const [field, fieldValue] of Object.entries(entry)) {
                const fieldProperty = Object.hasOwn(items, field) ? items[field] : undefined;
                const fieldPath = `${path}.${key}.${field}`;
                if (fieldProperty) scanValue(fieldProperty, fieldValue, fieldPath, walk);
                else scanGeneric(fieldValue, fieldPath, walk);
            }
        }
        return;
    }
    scanGeneric(value, path, walk);
}

function scanRow(shape: Shape, node: Node, statePath: string, walk: Walk): void {
    for (const key of Object.keys(node)) {
        const path = `${statePath}.${key}`;
        const value = node[key] as JsonValue;
        if (key === RESERVED_KEYS.on) {
            scanOn(value, path, walk);
        } else if (key.startsWith(PREFIXES.link)) {
            if (isRowReference(value)) reportRow(walk, value, path);
        } else if (!TREE_KEYS.includes(key)) {
            const property = Object.hasOwn(shape.properties, key) ? shape.properties[key] : undefined;
            if (property) scanValue(property, value, path, walk);
        }
    }
}

/**
 * Checks one node against its shape and returns the violations, each with the state path of the property.
 * Covers unknown properties, required and conditionally required
 * properties, runtime properties set by a node, value types, allowed values, validators, the URL rule, icon names
 * (checked with `context.isIconName` when given), node-typed slots and the contents of maps (with the map key in
 * the path). `$row` in a link or an `on` entry of the node, or inside a slot value that is not a `row: true`
 * property, is `SUI-LINK-ROW`; the caller sets `context.insideRow` for a node that is itself inside a row template.
 * A `<-name` link is checked only for its target property: the value comes from the store, not from the node
 */
export function validateNode(shape: Shape, node: Node, statePath: string, context: ValidateContext = {}): BuildError[] {
    const walk: Walk = { component: node.component, context, errors: [] };
    const present = new Set<string>();
    const linked = new Set<string>();

    for (const key of Object.keys(node)) {
        if (TREE_KEYS.includes(key)) continue;
        const path = `${statePath}.${key}`;

        if (key.startsWith('$') || key.startsWith(PREFIXES.reserved)) {
            report(walk, 'SUI-NODE-NAME', key, path);
            continue;
        }
        if (key.startsWith(PREFIXES.meta)) {
            checkMeta(shape, node, key, path, walk);
            continue;
        }
        if (key.startsWith(PREFIXES.link)) {
            const target = key.slice(PREFIXES.link.length);
            // A linked placement is the tree's, checked by the `placement` validator
            if (target === RESERVED_KEYS.placement) continue;
            present.add(target);
            linked.add(target);
            const linkedProperty = Object.hasOwn(shape.properties, target) ? shape.properties[target] : undefined;
            if (!linkedProperty) reportUnknown(walk, shape, target, path);
            else if (linkedProperty.runtime) report(walk, 'SUI-STATE-RUNTIME', target, path);
            continue;
        }

        const property = Object.hasOwn(shape.properties, key) ? shape.properties[key] : undefined;
        if (!property) {
            reportUnknown(walk, shape, key, path);
            continue;
        }
        present.add(key);
        if (property.runtime) {
            report(walk, 'SUI-STATE-RUNTIME', key, path);
            continue;
        }
        const value = node[key];
        if (value === undefined) report(walk, 'SUI-STATE-INVALID', key, path);
        else {
            const before = walk.errors.length;
            checkValue(property, value, key, path, walk);
            // `textRole: "muted"` for `muted: true`: the value names a switch of the same component
            const switched = typeof value === 'string' && Object.hasOwn(shape.properties, value) ? shape.properties[value] : undefined;
            if (walk.errors.length > before && switched?.type === 'boolean' && !switched.runtime) (walk.errors[before] as BuildError).message += `; "${value}" is a property of its own: set ${value}: true`;
        }
    }

    checkRequired(shape.properties, present, linked, node, statePath, walk);
    checkApplies(shape.properties, present, linked, node, statePath, walk);
    if (!context.insideRow) scanRow(shape, node, statePath, walk);
    return walk.errors;
}

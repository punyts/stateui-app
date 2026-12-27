import type { BuildError } from '../errors/index.js';
import { entryShape } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { isObject } from '../resolve/merge.js';
import { describeProperty, fitsProperty, nodeChildren } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import { PREFIXES, RESERVED_KEYS } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import type { DocumentValidationContext } from '../validate/types.js';
import { layoutError } from './errors.js';
import { describeField, fitsField } from './fits.js';
import { LAYOUTS, LAYOUT_TYPES, isLayoutType } from './lists.js';
import type { LayoutType } from './lists.js';

const APP_PATH = '$.app';

function shapeOf(library: ComponentLibrary, component: string): Shape | undefined {
    if (!Object.hasOwn(library, component)) return undefined;
    const entry = library[component];
    return entryShape(entry);
}

/** The node a child sits under: its layout and its component's declared placement shape decide what the child may place */
interface Parent {
    node: JsonObject;
    path: string;
    shape: Shape | undefined;
}

export type Check = (node: Node, path: string, shape: Shape | undefined, parent: Parent | undefined) => void;

/** Walks one resolved tree and calls `check` for every node with its parent */
function walk(root: Node, rootPath: string, library: ComponentLibrary, check: Check, rootParent?: Parent): void {
    const visit = (node: Node, path: string, parent: Parent | undefined): void => {
        const shape = shapeOf(library, node.component);
        check(node, path, shape, parent);
        for (const child of nodeChildren(node, path, shape)) {
            visit(child.node as Node, child.path, { node, path, shape });
        }
    };
    visit(root, rootPath, rootParent);
}

/**
 * The trees to check: the resolved `app` tree, every screen with the app node as the parent of its root (the app's
 * layout places the screens) and every composed tree on its own
 */
export function forEachTree(context: DocumentValidationContext, check: Check): void {
    const app = context.tree.node;
    walk(app, APP_PATH, context.library, check);
    const screenParent: Parent = { node: app, path: APP_PATH, shape: shapeOf(context.library, app.component) };
    for (const [name, tree] of Object.entries(context.screens ?? {})) walk(tree.node, `$.screens.${name}`, context.library, check, screenParent);
    for (const [name, tree] of Object.entries(context.composed ?? {})) walk(tree.node, `$.composed.${name}`, context.library, check);
}

/** The layout type a node declares, when it declares a valid one */
function layoutTypeOf(node: JsonObject): LayoutType | undefined {
    const layout = node[RESERVED_KEYS.layout];
    if (layout === undefined || !isObject(layout)) return undefined;
    return isLayoutType(layout.type) ? layout.type : undefined;
}

/** The settings a layout type takes, for the message of an unknown one: an agent that guessed can pick the right key */
function allowedSettings(type: LayoutType): string {
    const names = Object.keys(LAYOUTS[type].settings).map((name) => `"${name}"`);
    return names.length === 0 ? `the ${type} layout takes only "type"` : `the ${type} layout takes "type", ${names.join(', ')}`;
}

/** Layout names other systems use, which the edit distance does not find, and the type that does the same here */
const LAYOUT_ALIASES: Readonly<Record<string, LayoutType>> = { stack: 'column', vstack: 'column', vertical: 'column', hstack: 'row', horizontal: 'row', flex: 'row', inline: 'row' };

/**
 * The layout types for the message of an unknown one, with the type an alias such as `stack` means; the alias is
 * named only when it is one of the closed list, so the message holds no value of the document
 */
function layoutTypes(type: JsonValue | undefined): string {
    const listed = LAYOUT_TYPES.join(', ');
    if (typeof type !== 'string' || !Object.hasOwn(LAYOUT_ALIASES, type)) return listed;
    return `${listed} (a ${type} is "${LAYOUT_ALIASES[type] as LayoutType}")`;
}

function checkLayout(node: Node, path: string, shape: Shape | undefined, errors: BuildError[]): void {
    if (!Object.hasOwn(node, RESERVED_KEYS.layout) || shape === undefined) return;
    const at = `${path}.${RESERVED_KEYS.layout}`;
    if (!shape.layout) {
        errors.push(layoutError('SUI-LAYOUT-UNSUPPORTED', { component: node.component, path: at, statePath: at }));
        return;
    }
    const layout = node[RESERVED_KEYS.layout] as JsonValue;
    if (!isObject(layout)) {
        errors.push(layoutError('SUI-LAYOUT-SHAPE', { path: at, statePath: at }));
        return;
    }
    if (!isLayoutType(layout.type)) {
        errors.push(layoutError('SUI-LAYOUT-TYPE', { path: at, statePath: at, other: layoutTypes(layout.type) }));
        return;
    }
    const settings = LAYOUTS[layout.type].settings;
    for (const [name, value] of Object.entries(layout)) {
        if (name === 'type') continue;
        const settingPath = `${at}.${name}`;
        const spec = Object.hasOwn(settings, name) ? settings[name] : undefined;
        if (spec === undefined) {
            errors.push(layoutError('SUI-LAYOUT-SETTING', { name, path: settingPath, statePath: settingPath, reason: allowedSettings(layout.type) }));
        } else if (!fitsField(spec, value)) {
            // A gap of xs or xl is a common guess: say which ends the list has
            const ends = name === 'gap' ? ' (sm is the smallest gap and lg the largest)' : '';
            errors.push(layoutError('SUI-LAYOUT-VALUE', { name, path: settingPath, statePath: settingPath, reason: `${describeField(spec)}${ends}` }));
        }
    }
}

/** Placement names other systems use, and the field that does the same here */
const PLACEMENT_ALIASES: Readonly<Record<string, string>> = { colSpan: 'span', colspan: 'span', columnSpan: 'span', gridColumn: 'span', flexGrow: 'grow', flex: 'grow', flexBasis: 'basis' };

/** The fields a placement here takes, for the message of an unknown one, with the field an alias such as `colSpan` means */
function placementFields(name: string, fields: readonly string[]): string {
    const unique = [...new Set(fields)];
    if (unique.length === 0) return 'it takes no placement fields here';
    const listed = `it takes ${unique.map((field) => `"${field}"`).join(', ')}`;
    const alias = Object.hasOwn(PLACEMENT_ALIASES, name) ? PLACEMENT_ALIASES[name] : undefined;
    return alias !== undefined && unique.includes(alias) ? `${listed} (a ${name} is "${alias}")` : listed;
}

/**
 * Checks each placement field against the parent's declared placement shape and the placement of its layout type: a
 * declared field adds to the layout's (a slide's `build` beside a grid's `span`), and a name in both is the declared
 * one. A placement links as a whole (`<-placement`); a link to one field (`<-x`) is an unknown field
 */
function checkFields(placement: JsonObject, at: string, parent: Parent, type: LayoutType | undefined, errors: BuildError[]): void {
    const declared = parent.shape?.placement;
    const fields = type === undefined ? undefined : LAYOUTS[type].placement;
    for (const [name, value] of Object.entries(placement)) {
        const fieldPath = `${at}.${name}`;
        const details = { name, path: fieldPath, statePath: fieldPath };
        const property = declared !== undefined && Object.hasOwn(declared, name) ? declared[name] : undefined;
        if (property !== undefined) {
            if (!fitsProperty(property, value)) errors.push(layoutError('SUI-LAYOUT-PLACEMENT', { ...details, reason: describeProperty(property) }));
            continue;
        }
        const spec = fields !== undefined && Object.hasOwn(fields, name) ? fields[name] : undefined;
        if (spec === undefined) errors.push(layoutError('SUI-LAYOUT-FIELD', { ...details, reason: placementFields(name, [...Object.keys(declared ?? {}), ...Object.keys(fields ?? {})]) }));
        else if (!fitsField(spec, value)) errors.push(layoutError('SUI-LAYOUT-PLACEMENT', { ...details, reason: describeField(spec) }));
    }
}

function checkPlacement(node: Node, path: string, parent: Parent | undefined, errors: BuildError[]): void {
    const at = `${path}.${RESERVED_KEYS.placement}`;
    // A linked placement (`<-placement`) takes its fields from the store: only where it sits is checked
    const linked = Object.hasOwn(node, `${PREFIXES.link}${RESERVED_KEYS.placement}`);
    const present = Object.hasOwn(node, RESERVED_KEYS.placement) && !linked;
    const declared = parent?.shape?.placement;
    const value = node[RESERVED_KEYS.placement] as JsonValue | undefined;

    if (present && !isObject(value as JsonValue)) {
        errors.push(layoutError('SUI-LAYOUT-SHAPE', { path: at, statePath: at }));
        return;
    }
    const placement = (present ? value : {}) as JsonObject;

    if (parent !== undefined && declared !== undefined) {
        if (linked) return;
        const own = Object.hasOwn(parent.node, RESERVED_KEYS.layout) ? layoutTypeOf(parent.node) : undefined;
        checkFields(placement, at, parent, own, errors);
        for (const [name, property] of Object.entries(declared)) {
            if (property.required && !Object.hasOwn(placement, name)) {
                errors.push(layoutError('SUI-LAYOUT-REQUIRED', { name, path: at, statePath: at }));
            }
        }
        return;
    }
    if (!present && !linked) return;

    if (parent === undefined) {
        // A composed component's own root carries a default placement for where it is used; only the app root has none
        if (path === APP_PATH) errors.push(layoutError('SUI-LAYOUT-ROOT', { path: at, statePath: at }));
        return;
    }
    if (!Object.hasOwn(parent.node, RESERVED_KEYS.layout)) {
        errors.push(
            layoutError('SUI-LAYOUT-PARENT', { name: parent.node.component as string, other: parent.path, path: at, statePath: at })
        );
        return;
    }
    // An invalid parent layout is reported by the layout validator; the child is not checked against it
    const type = layoutTypeOf(parent.node);
    if (type !== undefined && !linked) checkFields(placement, at, parent, type, errors);
}

/**
 * The `layout` plug-in of `validateDocument`: a `layout` on a component whose shape does not support it, a layout
 * that is not an object with a known `type`, an unknown setting and a setting value outside its list
 */
export function validateLayouts(context: DocumentValidationContext): BuildError[] {
    const errors: BuildError[] = [];
    forEachTree(context, (node, path, shape) => checkLayout(node, path, shape, errors));
    return errors;
}

/**
 * The `placement` plug-in of `validateDocument`: a child's `placement` against its parent's layout type or declared
 * placement shape (unknown field, value outside its list, missing required field), and a `placement` under a parent
 * that has neither, which names the parent
 */
export function validatePlacements(context: DocumentValidationContext): BuildError[] {
    const errors: BuildError[] = [];
    forEachTree(context, (node, path, _shape, parent) => checkPlacement(node, path, parent, errors));
    return errors;
}

import { PATTERN_FIELD_PICKS, PATTERN_KINDS, PATTERN_PARAM_TYPES } from '../blueprint/types.js';
import type { PatternArrangement, PatternFieldPick, PatternFrame, PatternKind, PatternModel, PatternParam, PatternParamType, PatternPart, PatternSlot } from '../blueprint/types.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { entryShape, resolveNode } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { MAX_SUMMARY_LENGTH, checkPurposes, nodeChildren, normalizePurpose, validateNode } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import { RESERVED_KEYS } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import { acceptsComponent } from '../validate/tree.js';
import { exposedPathResolves } from './composed.js';
import { validateOn } from '../on/validateOn.js';
import { FIXED_KEY, fixedPaths } from '../theme/suggest.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';

/** The keys of a `*.pattern.json`; `kind` may be left out, the folder names it */
const PATTERN_KEYS = ['kind', 'summary', 'purposes', 'tree', 'slots', 'params', 'arrangements', 'frame', FIXED_KEY, VERSION_KEY] as const;
const ARRANGEMENT_KEYS = ['summary', 'purposes', 'writes'] as const;

/**
 * The node keys an arrangement writes: a layout or placement object, or a name for how a menu lays out its items
 * (`NAMED_ARRANGED_KEYS`); a write at a node's own path is `null`, which leaves the node out
 */
const ARRANGED_KEYS = ['layout', 'placement', 'orientation', 'collapseBelow', 'overflow'] as const;

/** The arranged keys written as a name: a menu's items in a column or a row, the width below which it folds into a menu button, and what a row does with items that do not fit */
const NAMED_ARRANGED_KEYS: readonly string[] = ['orientation', 'collapseBelow', 'overflow'];

/**
 * What an arrangement may not write, as each draws children in another order than the keyboard reaches them: a
 * placement's `order`, a grid child's `col` and `row`, and a `region` layout
 */
const OUT_OF_ORDER_PLACEMENT = ['order', 'col', 'row'] as const;

/** An arrangement name: a word in kebab case, such as `hero-figure` */
const ARRANGEMENT_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SLOT_KEYS = ['path', 'description'] as const;
const PARAM_KEYS = ['type', 'default', 'required', 'paths', 'description', 'of', 'pick', 'rows', 'count', 'each', 'options'] as const;

/** A field name or code a `field`, `fields` or `codes` param holds */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The field types a `fields` param left out takes from the model: values a table or card shows as they are */
const SHOWN_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'date', 'dateTime', 'code', 'quantity', 'url', 'email', 'phone']);

/** The field names a model's label field usually has, in the order they are preferred */
const LABEL_NAMES = ['name', 'title', 'number', 'code', 'label'];

/** The component of an app's root node; never in a screen */
const APP = 'app';

/** A state path a `path` param holds, such as `$.data.products` */
const STATE_PATH = /^\$\.[^\s.]+(?:\.[^\s.]+)*$/;

/** What `readPattern` returns: the typed pattern when the file has no problem, and every problem found */
export interface ReadPatternResult {
    pattern?: PatternPart;
    errors: BuildError[];
}

/** A slot of an applied pattern: where in the copied tree content goes */
export interface AppliedSlot {
    name: string;
    path: string;
    description: string;
}

/** What `applyPattern` returns: the copied tree with the values written, its slots, or the errors naming the params */
export interface ApplyPatternResult {
    tree?: Node;
    slots: AppliedSlot[];
    errors: BuildError[];
}

/** A pattern's purposes with where they come from, for the duplicate check across patterns */
export interface PatternPurposes {
    name: string;
    file: string;
    purposes: readonly string[];
}

function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNode(value: unknown): value is Node {
    return isObject(value) && typeof value[RESERVED_KEYS.component] === 'string';
}

function oneLine(value: unknown, limit = Infinity): value is string {
    return typeof value === 'string' && value.trim() !== '' && value.length <= limit && !/[\r\n]/.test(value);
}

function isTreePath(value: unknown): value is string {
    return typeof value === 'string' && value !== '' && value.split('.').every((segment) => segment !== '');
}

function quoted(keys: readonly string[]): string {
    return keys.map((key) => `"${key}"`).join(', ');
}

/** True when a value fits a param type */
export function fitsParamType(type: PatternParamType, value: JsonValue | undefined): boolean {
    switch (type) {
        case 'string':
        case 'choice':
            return typeof value === 'string';
        case 'number':
            return typeof value === 'number' && Number.isFinite(value);
        case 'boolean':
            return typeof value === 'boolean';
        case 'path':
            return typeof value === 'string' && STATE_PATH.test(value);
        case 'field':
            return typeof value === 'string' && NAME.test(value);
        case 'fields':
        case 'codes':
            return Array.isArray(value) && value.every((item) => typeof item === 'string' && NAME.test(item));
    }
}

/** The type a param's `of` names: a `path` param for `field` and `fields`, a `field` param for `codes` */
function ofType(type: PatternParamType): PatternParamType | undefined {
    if (type === 'field' || type === 'fields') return 'path';
    if (type === 'codes') return 'field';
    return undefined;
}

function isParamType(value: unknown): value is PatternParamType {
    return typeof value === 'string' && (PATTERN_PARAM_TYPES as readonly string[]).includes(value);
}

class PatternReader {
    readonly errors: BuildError[] = [];

    constructor(private readonly file: string) {}

    problem(path: string, reason: string): void {
        this.errors.push(buildError('SUI-PATTERN-SHAPE', { file: this.file, path, reason }));
    }

    unknownKeys(value: JsonObject, allowed: readonly string[], path: string): void {
        for (const key of Object.keys(value)) {
            if (!allowed.includes(key)) this.problem(`${path}.${key}`, `unknown key (the keys here are ${quoted(allowed)})`);
        }
    }

    slots(value: unknown): Record<string, PatternSlot> {
        const slots: Record<string, PatternSlot> = {};
        if (value === undefined) return slots;
        if (!isObject(value)) {
            this.problem('$.slots', 'must be an object of slot name to { path, description }');
            return slots;
        }
        for (const [name, slot] of Object.entries(value)) {
            const at = `$.slots.${name}`;
            if (!isObject(slot)) {
                this.problem(at, 'must be an object { path, description }');
                continue;
            }
            this.unknownKeys(slot, SLOT_KEYS, at);
            const before = this.errors.length;
            if (!isTreePath(slot.path)) this.problem(`${at}.path`, 'must be a path in the tree, such as "children.main"');
            if (!oneLine(slot.description)) this.problem(`${at}.description`, 'must be one line of text');
            if (this.errors.length === before) slots[name] = { path: slot.path as string, description: slot.description as string };
        }
        return slots;
    }

    arrangements(value: unknown): Record<string, PatternArrangement> | undefined {
        if (value === undefined) return undefined;
        const arrangements: Record<string, PatternArrangement> = {};
        if (!isObject(value) || Object.keys(value).length < 2) {
            this.problem('$.arrangements', 'must be an object of two or more arrangement names to { summary, purposes, writes }');
            return arrangements;
        }
        for (const [name, arrangement] of Object.entries(value)) {
            const at = `$.arrangements.${name}`;
            if (!ARRANGEMENT_NAME.test(name)) this.problem(at, 'must be named in kebab case, such as "hero-figure"');
            if (!isObject(arrangement)) {
                this.problem(at, 'must be an object { summary, purposes, writes }');
                continue;
            }
            this.unknownKeys(arrangement, ARRANGEMENT_KEYS, at);
            const before = this.errors.length;
            if (!oneLine(arrangement.summary, MAX_SUMMARY_LENGTH)) this.problem(`${at}.summary`, `must be one line of at most ${MAX_SUMMARY_LENGTH} characters`);
            const purposes = checkPurposes(arrangement.purposes);
            if (purposes !== undefined) this.problem(`${at}.purposes`, purposes);
            const writes = arrangement.writes;
            if (!isObject(writes)) {
                this.problem(`${at}.writes`, 'must be an object of tree path to a layout, a placement or null');
                continue;
            }
            for (const [path, write] of Object.entries(writes)) {
                const where = `${at}.writes.${path}`;
                if (!isTreePath(path)) {
                    this.problem(where, 'must be a path in the tree');
                    continue;
                }
                const key = path.split('.').at(-1) as string;
                const arranged = (ARRANGED_KEYS as readonly string[]).includes(key);
                if (write === null) {
                    if (arranged) this.problem(where, 'null leaves a node out: write it at the node\'s path, not its layout or placement');
                    continue;
                }
                if (NAMED_ARRANGED_KEYS.includes(key) ? typeof write !== 'string' : !arranged || !isObject(write)) {
                    this.problem(where, `writes a node's layout or placement as an object, its orientation, collapseBelow or overflow as a name, or null at a node's path`);
                    continue;
                }
                if (!isObject(write)) continue;
                if (key === 'layout' && write.type === 'region') this.problem(where, 'a "region" layout draws its children by area, not in the order a keyboard reaches them');
                const outOfOrder = key === 'placement' ? OUT_OF_ORDER_PLACEMENT.filter((name) => Object.hasOwn(write, name)) : [];
                if (outOfOrder.length > 0) this.problem(where, `sets ${quoted(outOfOrder)}, which draws a child out of the order a keyboard reaches it`);
            }
            if (this.errors.length > before) continue;
            arrangements[name] = { summary: arrangement.summary as string, purposes: [...(arrangement.purposes as string[])], writes: structuredClone(writes) };
        }
        return arrangements;
    }

    params(value: unknown): Record<string, PatternParam> {
        const params: Record<string, PatternParam> = {};
        if (value === undefined) return params;
        if (!isObject(value)) {
            this.problem('$.params', 'must be an object of param name to { type, default?, required?, paths, description }');
            return params;
        }
        for (const [name, param] of Object.entries(value)) {
            const at = `$.params.${name}`;
            if (!isObject(param)) {
                this.problem(at, 'must be an object { type, default?, required?, paths, description }');
                continue;
            }
            this.unknownKeys(param, PARAM_KEYS, at);
            const before = this.errors.length;
            const { type, required, paths, description, of, pick, rows, count, each, options } = param;
            if (!isParamType(type)) this.problem(`${at}.type`, `must be one of ${quoted(PATTERN_PARAM_TYPES)}`);
            const wants = isParamType(type) ? ofType(type) : undefined;
            if (wants === undefined && of !== undefined) this.problem(`${at}.of`, 'only a "field", "fields" or "codes" param names another');
            if (wants !== undefined) {
                const target = typeof of === 'string' && Object.hasOwn(value, of) ? value[of] : undefined;
                if (!isObject(target) || target.type !== wants) this.problem(`${at}.of`, `must name a "${wants}" param of this pattern`);
            }
            if (pick !== undefined && (type === 'field' ? !(PATTERN_FIELD_PICKS as readonly string[]).includes(pick as string) : type !== 'fields' || pick !== 'number')) {
                this.problem(`${at}.pick`, `a "field" param picks one of ${quoted(PATTERN_FIELD_PICKS)}, a "fields" param only "number"`);
            }
            if (rows !== undefined && (type !== 'field' || !Array.isArray(rows) || !rows.every(isTreePath))) {
                this.problem(`${at}.rows`, 'only a "field" param has rows, a list of paths in the tree');
            }
            if (count !== undefined && (type !== 'fields' || !Number.isInteger(count) || (count as number) < 1)) {
                this.problem(`${at}.count`, 'only a "fields" param has a count, a whole number of at least 1');
            }
            if (each !== undefined && ((type !== 'fields' && type !== 'codes') || !isObject(each))) {
                this.problem(`${at}.each`, 'only a "fields" or "codes" param has an entry, an object');
            }
            if (required !== undefined && typeof required !== 'boolean') this.problem(`${at}.required`, 'must be true or false');
            const isChoice = type === 'choice';
            if (options !== undefined && !isChoice) this.problem(`${at}.options`, 'only a "choice" param has options');
            if (isChoice && (!isObject(options) || Object.keys(options).length < 2 || !Object.values(options).every((option) => isObject(option) && Object.keys(option).every(isTreePath)))) {
                this.problem(`${at}.options`, 'must be an object of two or more option names, each to the values it writes, tree path to value');
            }
            if (isChoice && isObject(options) && Object.hasOwn(param, 'default') && !(typeof param.default === 'string' && Object.hasOwn(options, param.default))) {
                this.problem(`${at}.default`, 'must name one of the options');
            }
            const hasRows = Array.isArray(rows) && rows.length > 0;
            if (isChoice) {
                if (!Array.isArray(paths) || paths.length > 0) this.problem(`${at}.paths`, 'a "choice" param writes its options\' values, so its paths are empty');
            } else if (!Array.isArray(paths) || (paths.length === 0 && !hasRows) || !paths.every(isTreePath)) {
                this.problem(`${at}.paths`, 'must list one or more paths in the tree, or none when rows lists some');
            }
            if (!oneLine(description)) this.problem(`${at}.description`, 'must be one line of text');
            if (Object.hasOwn(param, 'default')) {
                if (isParamType(type) && !fitsParamType(type, param.default)) this.problem(`${at}.default`, `does not fit the type "${type}"`);
            } else if (required !== true) {
                this.problem(at, 'needs a "default" or "required": true');
            }
            if (this.errors.length > before) continue;
            params[name] = {
                type: type as PatternParamType,
                ...(Object.hasOwn(param, 'default') ? { default: param.default as JsonValue } : {}),
                ...(required === true ? { required: true } : {}),
                paths: [...(paths as string[])],
                description: description as string,
                ...(typeof of === 'string' ? { of } : {}),
                ...(pick !== undefined ? { pick: pick as PatternFieldPick } : {}),
                ...(Array.isArray(rows) ? { rows: [...(rows as string[])] } : {}),
                ...(count !== undefined ? { count: count as number } : {}),
                ...(isObject(each) ? { each: structuredClone(each) } : {}),
                ...(isChoice && isObject(options) ? { options: structuredClone(options) as Record<string, Record<string, JsonValue>> } : {})
            };
        }
        return params;
    }
}

/**
 * Reads the JSON of a `*.pattern.json`: a `summary` of one line, three to eight `purposes`, a `tree` (a node), and
 * optional `fixed` (the paths of look values it means as node values), `slots` (name to `{ path, description }`) and
 * `params` (name to `{ type, default?, required?, paths, description }`, `type` one of `PATTERN_PARAM_TYPES`) and
 * `arrangements` (two or more names to `{ summary, purposes, writes }`, each write a node's layout, placement,
 * orientation, collapseBelow or overflow, or null at a node's path; never a placement's `order`, `col` or `row`, nor a `region` layout). `kind`
 * comes from the pattern's folder; a `kind` key in the file must agree. Every problem is a `SUI-PATTERN-SHAPE` naming
 * its path; `pattern` is set only when there is none. Whether the tree's nodes and paths are right needs the library:
 * `checkPattern` does that
 */
export function readPattern(json: unknown, file: string, kind: PatternKind): ReadPatternResult {
    const reader = new PatternReader(file);
    if (!isObject(json)) {
        reader.problem('$', 'must be an object');
        return { errors: reader.errors };
    }
    reader.unknownKeys(json, PATTERN_KEYS, '$');
    reader.errors.push(...versionProblems(json, 'patterns'));
    if (!(PATTERN_KINDS as readonly string[]).includes(kind)) reader.problem('$.kind', `must be one of ${quoted(PATTERN_KINDS)}`);
    else if (json.kind !== undefined && json.kind !== kind) reader.problem('$.kind', `is "${String(json.kind)}" but the folder is "${kind}"`);
    if (!oneLine(json.summary, MAX_SUMMARY_LENGTH)) reader.problem('$.summary', `must be one line of at most ${MAX_SUMMARY_LENGTH} characters`);
    const purposes = checkPurposes(json.purposes);
    if (purposes !== undefined) reader.problem('$.purposes', purposes);
    if (!isNode(json.tree)) reader.problem('$.tree', 'must be a node with a "component" name');
    const slots = reader.slots(json.slots);
    const params = reader.params(json.params);
    const arrangements = reader.arrangements(json.arrangements);
    const fixed = json[FIXED_KEY] === undefined ? undefined : fixedPaths(json[FIXED_KEY]);
    if (json[FIXED_KEY] !== undefined && fixed === undefined) reader.problem(`$.${FIXED_KEY}`, 'must be a list of paths');
    const frame = readFrame(json.frame, slots, reader);
    if (reader.errors.length > 0) return { errors: reader.errors };
    return {
        pattern: { kind, summary: json.summary as string, purposes: [...(json.purposes as string[])], tree: json.tree as Node, slots, params, ...(fixed !== undefined && fixed.length > 0 && { fixed: [...fixed] }), ...(arrangements !== undefined && { arrangements }), ...(frame !== undefined && { frame }) },
        errors: []
    };
}

/** A pattern's `frame`: `content` and an optional `menu`, each the name of one of its slots */
function readFrame(value: unknown, slots: Readonly<Record<string, PatternSlot>>, reader: PatternReader): PatternFrame | undefined {
    if (value === undefined) return undefined;
    if (!isObject(value)) {
        reader.problem('$.frame', 'must be an object of content and menu slot names');
        return undefined;
    }
    reader.unknownKeys(value, ['content', 'menu'], '$.frame');
    for (const key of ['content', 'menu'] as const) {
        const slot = value[key];
        if (slot === undefined && key === 'menu') continue;
        if (typeof slot !== 'string' || !Object.hasOwn(slots, slot)) reader.problem(`$.frame.${key}`, 'must name a slot of the pattern');
    }
    return { content: value.content as string, ...(typeof value.menu === 'string' && { menu: value.menu }) };
}

function shapeOf(library: ComponentLibrary, component: string): Shape | undefined {
    const entry = Object.hasOwn(library, component) ? library[component] : undefined;
    return entryShape(entry);
}

/**
 * Checks a read pattern against a component library: every node's component is in the library and every node of a
 * root component passes `validateNode` (a composed node is not opened: the resolver checks its own tree), every slot
 * and param path resolves in the tree as an `exposes` path does, every `on` target resolves in the tree
 * (`SUI-ON-TARGET` of `validateOn`), and a screen holds no `app` node. Data links are not checked here: a `$.data` path is checked when the pattern is copied into an
 * app and the app is validated. Each problem is a `SUI-PATTERN-SHAPE` naming its path below `$.tree`, `$.slots` or `$.params`
 */
export function checkPattern(pattern: PatternPart, library: ComponentLibrary, file: string): BuildError[] {
    const errors = checkPatternTree(pattern, library, file);
    if (errors.length > 0) return errors;
    const resolved = resolveNode(pattern.tree, library, {}, { path: '$.tree' }).node;
    for (const [name, param] of Object.entries(pattern.params)) {
        for (const [option, writes] of Object.entries(param.options ?? {})) {
            const at = `$.params.${name}.options.${option}`;
            const missing = Object.keys(writes).filter((path) => !exposedPathResolves(resolved, path, library));
            for (const path of missing) errors.push(buildError('SUI-PATTERN-SHAPE', { file, path: `${at}.${path}`, reason: `"${path}" does not resolve in the tree` }));
            if (missing.length > 0) continue;
            const tree = structuredClone(pattern.tree) as Node;
            for (const [path, value] of Object.entries(writes)) writeAt(tree, path, structuredClone(value));
            for (const error of checkPatternTree({ ...pattern, tree }, library, file)) {
                errors.push(buildError('SUI-PATTERN-SHAPE', { file, path: at, reason: `with this option, ${error.message}` }));
            }
        }
    }
    if (errors.length > 0) return errors;
    for (const [name, arrangement] of Object.entries(pattern.arrangements ?? {})) {
        for (const path of Object.keys(arrangement.writes)) {
            const node = (ARRANGED_KEYS as readonly string[]).includes(path.split('.').at(-1) as string) ? path.split('.').slice(0, -1).join('.') : path;
            if (node !== '' && !exposedPathResolves(resolved, node, library)) {
                errors.push(buildError('SUI-PATTERN-SHAPE', { file, path: `$.arrangements.${name}.writes.${path}`, reason: `"${node}" is not a node of the tree` }));
            }
        }
        if (errors.length > 0) continue;
        const left = (path: string): boolean => !leftOut(path, arrangement);
        const params = Object.fromEntries(Object.entries(pattern.params).map(([key, param]) => [key, { ...param, paths: param.paths.filter(left), ...(param.rows !== undefined && { rows: param.rows.filter(left) }) }]));
        const slots = Object.fromEntries(Object.entries(pattern.slots).filter(([, slot]) => left(slot.path)));
        const arranged: PatternPart = { ...pattern, tree: arrangedTree(pattern.tree, arrangement), slots, params, fixed: (pattern.fixed ?? []).filter(left) };
        for (const error of checkPatternTree(arranged, library, file)) {
            errors.push(buildError('SUI-PATTERN-SHAPE', { file, path: `$.arrangements.${name}`, reason: `arranged, ${error.message}` }));
        }
    }
    return errors;
}

/** A copy of a tree with an arrangement's writes made: a layout, placement, orientation, collapseBelow or overflow replaced whole, a node at a null path left out */
export function arrangedTree(tree: Node, arrangement: PatternArrangement): Node {
    const copy = structuredClone(tree) as Node;
    for (const [path, write] of Object.entries(arrangement.writes)) {
        if (write === null) removeAt(copy, path);
        else writeAt(copy, path, structuredClone(write));
    }
    return copy;
}

/** True when a path is at or below a node an arrangement leaves out */
function leftOut(path: string, arrangement: PatternArrangement | undefined): boolean {
    if (arrangement === undefined) return false;
    return Object.entries(arrangement.writes).some(([at, write]) => write === null && (path === at || path.startsWith(`${at}.`)));
}

/** Leaves out the value at a dotted path of a tree copy, when it is there */
function removeAt(tree: JsonObject, path: string): void {
    const segments = path.split('.');
    let at: JsonValue | undefined = tree;
    for (const segment of segments.slice(0, -1)) at = isObject(at) ? at[segment] : undefined;
    if (isObject(at)) delete at[segments.at(-1) as string];
}

/** The checks of `checkPattern` on one tree: its nodes, and the slot, fixed and param paths in it */
function checkPatternTree(pattern: PatternPart, library: ComponentLibrary, file: string): BuildError[] {
    const errors: BuildError[] = [];
    const problem = (path: string, reason: string): void => {
        errors.push(buildError('SUI-PATTERN-SHAPE', { file, path, reason }));
    };
    let apps = 0;
    const visit = (node: Node, path: string, insideRow: boolean): void => {
        const component = node.component;
        if (component === APP) apps += 1;
        if (!Object.hasOwn(library, component)) {
            problem(path, `component "${component}" is not in the library`);
            return;
        }
        const shape = shapeOf(library, component);
        if (shape === undefined) return;
        for (const error of validateNode(shape, node, path, { insideRow })) problem(error.statePath ?? path, `${error.code}: ${error.message}`);
        for (const child of nodeChildren(node, path, shape)) {
            if (child.accepts !== undefined && !acceptsComponent(library, child.accepts, child.node.component)) {
                problem(child.path, `component "${child.node.component}" is not accepted here; this slot takes ${quoted([...child.accepts])}`);
            }
            visit(child.node as Node, child.path, insideRow || child.row);
        }
    };
    visit(pattern.tree, '$.tree', false);

    if (apps > 0) problem('$.tree', `a screen holds no "${APP}" node; only $.app is one`);

    const tree = resolveNode(pattern.tree, library, {}, { path: '$.tree' });
    const resolved = tree.node;
    // an `on` target that cannot resolve inside the pattern (`$parent` outside a form) fails every app it is copied into
    if (tree.errors.length === 0) {
        for (const error of validateOn(tree, library, { path: '$.tree' })) {
            if (error.code === 'SUI-ON-TARGET') problem(error.statePath ?? '$.tree', `${error.code}: ${error.message}`);
        }
    }
    for (const [name, slot] of Object.entries(pattern.slots)) {
        if (!exposedPathResolves(resolved, slot.path, library)) problem(`$.slots.${name}.path`, `"${slot.path}" does not resolve in the tree`);
    }
    for (const [index, path] of (pattern.fixed ?? []).entries()) {
        if (!exposedPathResolves(resolved, path, library)) problem(`$.${FIXED_KEY}.${index}`, `"${path}" does not resolve in the tree`);
    }
    for (const [name, param] of Object.entries(pattern.params)) {
        for (const [index, path] of param.paths.entries()) {
            if (!exposedPathResolves(resolved, path, library)) problem(`$.params.${name}.paths.${index}`, `"${path}" does not resolve in the tree`);
        }
        for (const [index, path] of (param.rows ?? []).entries()) {
            if (!exposedPathResolves(resolved, path, library)) problem(`$.params.${name}.rows.${index}`, `"${path}" does not resolve in the tree`);
        }
    }
    return errors;
}

/**
 * The names of the components a pattern's tree uses, sorted. A composed node counts as its own name and is not opened;
 * a node of a component the library does not hold counts too, and its children are not walked
 */
export function patternComponents(pattern: Pick<PatternPart, 'tree'>, library: ComponentLibrary): string[] {
    const names = new Set<string>();
    const visit = (node: Node, path: string): void => {
        names.add(node.component);
        const shape = shapeOf(library, node.component);
        if (shape === undefined) return;
        for (const child of nodeChildren(node, path, shape)) visit(child.node as Node, child.path);
    };
    visit(pattern.tree, '$.tree');
    return [...names].sort();
}

/**
 * `SUI-BUILD-PURPOSE-DUPLICATE` for each purpose that repeats one of an earlier pattern (in name order), compared
 * lowercased, trimmed and with inner spaces collapsed, as for components
 */
export function checkPatternPurposes(patterns: readonly PatternPurposes[]): BuildError[] {
    const owners = new Map<string, string>();
    const errors: BuildError[] = [];
    for (const pattern of [...patterns].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        for (const phrase of pattern.purposes) {
            const key = normalizePurpose(phrase);
            const owner = owners.get(key);
            if (owner === undefined) owners.set(key, pattern.name);
            else if (owner !== pattern.name) errors.push(buildError('SUI-BUILD-PURPOSE-DUPLICATE', { key: phrase, component: pattern.name, file: pattern.file, other: owner }));
        }
    }
    return errors;
}

/** Writes a value at a dotted path of a tree copy, making the objects on the way that are not there yet */
function writeAt(tree: JsonObject, path: string, value: JsonValue): void {
    const segments = path.split('.');
    let at: JsonValue = tree;
    for (const [index, segment] of segments.entries()) {
        const last = index === segments.length - 1;
        if (Array.isArray(at)) {
            const position = Number(segment);
            if (last) at[position] = value;
            else at = at[position] as JsonValue;
            continue;
        }
        const object = at as JsonObject;
        if (last) {
            object[segment] = value;
        } else {
            if (!isObject(object[segment]) && !Array.isArray(object[segment])) object[segment] = {};
            at = object[segment] as JsonValue;
        }
    }
}

/** The model a pattern reads for a bound dataset's path: the path a `path` param holds, or a record below it */
export type PatternModels = (path: string) => PatternModel | undefined;

/** A field a pick takes from a model, not one already taken */
function picked(model: PatternModel, pick: PatternFieldPick | undefined, taken: ReadonlySet<string>): string | undefined {
    const fields = Object.entries(model.fields).filter(([name]) => !taken.has(name));
    const named = (types: readonly string[]): string[] => fields.filter(([, field]) => types.includes(field.type)).map(([name]) => name);
    const texts = named(['string']);
    switch (pick) {
        case 'label':
        case undefined:
            return LABEL_NAMES.find((name) => texts.includes(name)) ?? texts.find((name) => model.fields[name]?.required === true) ?? texts[0];
        case 'text':
            return texts[0];
        case 'date':
            return named(['date', 'dateTime'])[0];
        case 'end':
            return named(['date', 'dateTime']).find((name) => /end|until|due|out/i.test(name)) ?? named(['date', 'dateTime'])[0];
        case 'parent':
            return fields.find(([name]) => name === 'parent')?.[0] ?? named(['reference'])[0];
        case 'code': {
            const codes = named(['code']);
            return codes.includes('status') ? 'status' : codes[0];
        }
        case 'number':
            return named(NUMBER_TYPES)[0];
    }
}

/** The number types a `number` pick takes */
const NUMBER_TYPES = ['integer', 'number', 'quantity', 'money', 'decimal'];

/** The first fields of a model a table or card shows, its label field first; with the `number` pick its number fields only */
function shownFields(model: PatternModel, count: number, pick?: PatternFieldPick, shown: ReadonlySet<string> = new Set()): string[] {
    if (pick === 'number') return Object.entries(model.fields).filter(([name, field]) => !shown.has(name) && NUMBER_TYPES.includes(field.type)).map(([name]) => name).slice(0, count);
    const label = picked(model, 'label', shown);
    const rest = Object.entries(model.fields).filter(([name, field]) => name !== label && !shown.has(name) && SHOWN_TYPES.has(field.type)).map(([name]) => name);
    return [...(label === undefined ? [] : [label]), ...rest].slice(0, count);
}

/** A copy of an entry with `{field}`, `{code}` and `{label}` replaced in its texts, and `"{options}"` by the options or left out */
function entryOf(each: JsonValue, words: Readonly<Record<string, string>>, options?: JsonObject): JsonValue | undefined {
    if (each === '{options}') return options;
    if (typeof each === 'string') return each.replace(/\{(field|code|label)\}/g, (all, word: string) => words[word] ?? all);
    if (Array.isArray(each)) return each.map((item) => entryOf(item, words, options)).filter((item) => item !== undefined) as JsonValue[];
    if (isObject(each)) {
        const entries = Object.entries(each).map(([key, item]) => [key, entryOf(item, words, options)] as const);
        return Object.fromEntries(entries.filter(([, item]) => item !== undefined)) as JsonObject;
    }
    return each;
}

/** A code field's codes as the options a table column or a term shows them by: `{ code: { _label } }` */
function optionsOf(model: PatternModel | undefined, field: string): JsonObject | undefined {
    const codes = model?.fields[field]?.codes;
    return codes === undefined ? undefined : Object.fromEntries(Object.entries(codes).map(([code, label]) => [code, { _label: label }]));
}

/** A field's words for an entry: its name and its label, or its name when the model has no label */
function labelOf(model: PatternModel | undefined, field: string): string {
    return model?.fields[field]?.label ?? field;
}

/** The order params are written in: a param after the one its `of` names */
const PARAM_ORDER: Readonly<Record<PatternParamType, number>> = { string: 0, number: 0, boolean: 0, path: 0, choice: 0, field: 1, fields: 1, codes: 2 };

/**
 * Copies a pattern with its params: each given value, or the param's default, is written at every path of its param
 * in a copy of the tree, arranged by the named arrangement or else the first (a path in a node it leaves out is
 * skipped; an arrangement the pattern does not have is a `SUI-PATTERN-PARAM` naming it), and the slots come back as `{ name, path, description }`, less those in a node the arrangement leaves out. With `models`, a `field`,
 * `fields` or `codes` param reads the model of the dataset its `path` param binds: a given field or code the model
 * does not have is refused, and one left out takes the model's (its `pick`, its first `count` shown fields, or the
 * codes of its code field) before the param's default; a `fields` param takes fields that an earlier `field` param, or
 * an earlier `fields` param written in the arrangement, of the same dataset does not show, while there are any. A `fields` or `codes` param with `each` is written as an
 * object keyed by name with each entry's `{field}`, `{code}` and `{label}` filled. An unknown param name, a
 * missing required param and a value that does not fit its param's type are each a `SUI-PATTERN-PARAM` naming the
 * param, and then no tree comes back. The pattern is not changed
 */
export function applyPattern(pattern: PatternPart, values: Readonly<JsonObject> = {}, models?: PatternModels, arrangement?: string): ApplyPatternResult {
    const errors: BuildError[] = [];
    const arrangements = pattern.arrangements ?? {};
    const names = Object.keys(arrangements);
    if (arrangement !== undefined && !Object.hasOwn(arrangements, arrangement)) {
        const reason = names.length === 0 ? `names "${arrangement}", but this pattern has no arrangements` : `names "${arrangement}", not an arrangement of this pattern (its arrangements are ${quoted(names)})`;
        errors.push(buildError('SUI-PATTERN-PARAM', { name: 'arrangement', reason }));
    }
    const chosenArrangement = arrangements[arrangement ?? names[0] ?? ''];
    const known = Object.keys(pattern.params);
    for (const name of Object.keys(values)) {
        if (!Object.hasOwn(pattern.params, name)) {
            const reason = known.length === 0 ? 'is not a param of this pattern, which takes none' : `is not a param of this pattern (its params are ${quoted(known)})`;
            errors.push(buildError('SUI-PATTERN-PARAM', { name, reason }));
        }
    }
    const tree = chosenArrangement === undefined ? structuredClone(pattern.tree) as Node : arrangedTree(pattern.tree, chosenArrangement);
    const chosen = new Map<string, JsonValue>();
    const modelOf = (name: string | undefined): PatternModel | undefined => {
        const param = name === undefined ? undefined : pattern.params[name];
        if (param === undefined || name === undefined) return undefined;
        if (param.type === 'field') return modelOf(param.of);
        const path = chosen.get(name);
        return typeof path === 'string' && models !== undefined ? models(path) : undefined;
    };
    const taken = new Map<string, Set<string>>();
    const order = Object.entries(pattern.params).sort(([, a], [, b]) => PARAM_ORDER[a.type] - PARAM_ORDER[b.type]);
    for (const [name, param] of order) {
        const given = Object.hasOwn(values, name);
        const model = param.type === 'codes' ? modelOf(param.of) : param.type === 'field' || param.type === 'fields' ? modelOf(param.of) : undefined;
        let value: JsonValue | undefined = given ? values[name] : undefined;
        if (!given && model !== undefined) {
            const used = taken.get(param.of ?? '') ?? new Set<string>();
            if (param.type === 'field') value = picked(model, param.pick, used);
            if (param.type === 'fields') {
                const shown = new Set([...(taken.get(`fields ${param.of ?? ''}`) ?? []), ...(taken.get(param.of ?? '') ?? [])]);
                const fresh = shownFields(model, param.count ?? 5, param.pick, shown);
                value = fresh.length > 0 ? fresh : shownFields(model, param.count ?? 5, param.pick);
            }
            if (param.type === 'codes') {
                const field = chosen.get(param.of ?? '');
                const codes = typeof field === 'string' ? model.fields[field]?.codes : undefined;
                value = codes === undefined ? undefined : Object.keys(codes);
            }
        }
        value ??= param.default;
        if (value === undefined) {
            errors.push(buildError('SUI-PATTERN-PARAM', { name, reason: `is required (type "${param.type}")` }));
            continue;
        }
        if (!fitsParamType(param.type, value)) {
            errors.push(buildError('SUI-PATTERN-PARAM', { name, reason: `must be of type "${param.type}"` }));
            continue;
        }
        if (given && model !== undefined && (param.type === 'field' || param.type === 'fields')) {
            const missing = (Array.isArray(value) ? value : [value]).filter((field) => !Object.hasOwn(model.fields, field as string));
            if (missing.length > 0) {
                errors.push(buildError('SUI-PATTERN-PARAM', { name, reason: `names ${quoted(missing as string[])}, not a field of the model of "${param.of}"` }));
                continue;
            }
        }
        if (param.type === 'fields' && Array.isArray(value) && param.paths.some((path) => !leftOut(path, chosenArrangement))) {
            const shown = taken.get(`fields ${param.of ?? ''}`) ?? new Set<string>();
            for (const field of value) shown.add(field as string);
            taken.set(`fields ${param.of ?? ''}`, shown);
        }
        if (param.type === 'field' && typeof value === 'string') {
            const used = taken.get(param.of ?? '') ?? new Set<string>();
            used.add(value);
            taken.set(param.of ?? '', used);
        }
        if (param.type === 'choice') {
            const writes = param.options?.[value as string];
            if (writes === undefined) {
                errors.push(buildError('SUI-PATTERN-PARAM', { name, reason: `must be one of ${quoted(Object.keys(param.options ?? {}))}` }));
                continue;
            }
            chosen.set(name, value);
            for (const [path, write] of Object.entries(writes)) if (!leftOut(path, chosenArrangement)) writeAt(tree, path, structuredClone(write));
            continue;
        }
        chosen.set(name, value);
        let written: JsonValue = value;
        if (param.each !== undefined && Array.isArray(value)) {
            const field = param.type === 'codes' ? chosen.get(param.of ?? '') : undefined;
            const codes = typeof field === 'string' ? model?.fields[field]?.codes : undefined;
            written = Object.fromEntries(value.map((item) => {
                const key = item as string;
                const words: Record<string, string> = param.type === 'codes'
                    ? { code: key, label: codes?.[key] ?? key }
                    : { field: key, label: labelOf(model, key) };
                return [key, entryOf(param.each as JsonObject, words, param.type === 'fields' ? optionsOf(model, key) : undefined) as JsonValue];
            }));
        }
        for (const path of param.paths) if (!leftOut(path, chosenArrangement)) writeAt(tree, path, structuredClone(written) as JsonValue);
        if (param.type === 'field') for (const path of param.rows ?? []) if (!leftOut(path, chosenArrangement)) writeAt(tree, path, `$row.${value as string}`);
    }
    const slots = Object.entries(pattern.slots)
        .filter(([, slot]) => !leftOut(slot.path, chosenArrangement))
        .map(([name, slot]) => ({ name, path: slot.path, description: slot.description }));
    if (errors.length > 0) return { slots, errors };
    return { tree, slots, errors };
}

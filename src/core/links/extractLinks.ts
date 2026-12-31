import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { namedNodes, parseTarget, resolveTarget } from '../on/index.js';
import type { Frame, TreeNode } from '../on/index.js';
import { peersPath } from '../meta/metadataPaths.js';
import { entryShape } from '../resolve/index.js';
import { isNodeValue, isObject } from '../resolve/merge.js';
import { nodeChildren } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import { PREFIXES, RESERVED_KEYS } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import { runtimePath } from './runtimePath.js';
import type { ExtractOptions, ExtractResult, Link, RowLinkOptions } from './types.js';

const ROOT_PATH = '$.app';
const SEGMENT = '[A-Za-z0-9_-]+';
const DATA_TARGET = new RegExp(`^\\$\\.data(\\.${SEGMENT})*$`);
/** The sync status the host writes (`$.runtime.sync`): an app links a badge to it */
const SYNC_TARGET = /^\$\.runtime\.sync(\.(mode|status|waiting))?$/;
/** The requests that wait for the owner, which the host writes (`$.runtime.requests`): an app lists them */
const REQUESTS_TARGET = /^\$\.runtime\.requests$/;
/** A record of an asset the app uses (`$.runtime.assets.<name>.file`, `.textures`, `.records.<key>`), which the runtime puts there at mount: a model or an image node links it */
const ASSETS_TARGET = new RegExp(`^\\$\\.runtime\\.assets(\\.${SEGMENT}){2,}$`);
/** The active theme and overlays (`$.theme.active.theme`, `mode`, `brand`, `motion`) and the language (`$.locale`): a picker links its value to one, which shows it and switches it */
const THEME_TARGET = /^\$\.theme\.active\.(theme|mode|brand|motion)$|^\$\.locale$/;
const ROW_TARGET = new RegExp(`^\\$row(\\.${SEGMENT})*$`);
const NODE_REFERENCE = new RegExp(`^(#${SEGMENT}|)(\\.${SEGMENT})+$`);
/** `$peers` and a node reference: what the peers of a shared branch have there (`$peers.mousePosition`) */
const PEERS_TARGET = new RegExp(`^\\$peers(#${SEGMENT}|)(\\.${SEGMENT})+$`);
const PEERS_ROOT = '$peers';
/** `$.server` and the paths below it: server-only, so never a link target */
const SERVER_TARGET = /^\$\.server(\.|$)/;

/** What a node reference reaches: its state path, and whether it is an exposed runtime property, a stored one or a setting */
interface Reached {
    target: string;
    exposed?: string;
    stored?: true;
    row?: true;
    /** The component whose setting (a stored property it never writes) the reference reaches */
    setting?: string;
}

/** True for a target a link may have: `$.data`, `$row`, `$.runtime.sync`, `$.runtime.requests`, an asset's record (`$.runtime.assets.<name>.<key>`), `$.theme.active.<kind>`, `$.locale`, a node reference (`#name.path`, `.path`) or `$peers` and one */
function isLinkTarget(target: string): boolean {
    return PEERS_TARGET.test(target) || DATA_TARGET.test(target) || ROW_TARGET.test(target) || SYNC_TARGET.test(target) || REQUESTS_TARGET.test(target) || ASSETS_TARGET.test(target) || THEME_TARGET.test(target) || NODE_REFERENCE.test(target);
}

/** The shape of a root component, if the library has one */
function shapeOf(options: ExtractOptions, component: string): Shape | undefined {
    const library = options.library;
    if (library === undefined || !Object.hasOwn(library, component)) return undefined;
    const entry = library[component];
    return entryShape(entry);
}

class Extractor {
    readonly links: Link[] = [];
    readonly errors: BuildError[] = [];
    /** The nodes from the root of the tree down to the one being walked */
    private readonly frames: Frame[] = [];
    /** The index in `frames` of the node that owns the row template being walked, when inside one */
    private rowOwner: number | undefined;
    /** The state paths of the row templates found so far */
    private readonly rowPaths = new Set<string>();
    /** The nodes of the walked tree by id, indexed once: the walk reads the tree and never changes it */
    private readonly named = namedNodes();

    constructor(private readonly options: ExtractOptions) {}

    /** Copies a value, removing every `<-` property and recording it. `on` entries are left as written */
    walk(value: JsonValue, path: string): JsonValue {
        if (Array.isArray(value)) return value.map((item, index) => this.walk(item, `${path}.${index}`));
        if (!isObject(value)) return value;

        const outerOwner = this.rowOwner;
        const isNode = isNodeValue(value);
        if (isNode) this.enter(value as TreeNode, path);
        const copy: JsonObject = {};
        for (const [key, item] of Object.entries(value)) {
            if (key.startsWith(PREFIXES.link) && this.options.keepRowTemplates && this.rowOwner !== undefined) {
                copy[key] = item;
            } else if (key.startsWith(PREFIXES.link)) {
                this.record(path, key.slice(PREFIXES.link.length), item);
            } else if (key === RESERVED_KEYS.on && isNode) {
                copy[key] = item;
            } else {
                copy[key] = this.walk(item, `${path}.${key}`);
            }
        }
        if (isNode) this.frames.pop();
        this.rowOwner = outerOwner;
        return copy;
    }

    /** Pushes the node's frame and notes which of its slots are row templates */
    enter(node: TreeNode, path: string): void {
        if (this.rowPaths.has(path)) this.rowOwner = this.frames.length - 1;
        const instances = this.options.instances;
        this.frames.push({
            path,
            key: path.slice(path.lastIndexOf('.') + 1),
            node,
            instances: instances !== undefined && Object.hasOwn(instances, path) ? (instances[path] as string[]) : []
        });
        for (const child of nodeChildren(node, path, shapeOf(this.options, node.component))) {
            if (child.row) this.rowPaths.add(child.path);
        }
    }

    /**
     * A node reference as a state path. An exposed runtime property gives its runtime path (`#orders.current.customer`
     * gives `$.runtime.nodes.app.…orders.current.customer`); a stored property its node's state path (`#notes.value`
     * gives `$.screens.home.…notes.value`). Relative references resolve against the owner of the row template they sit
     * in, not the slot. Undefined when the node does not exist or its shape has no such property, or the property is
     * content or a runtime property it does not expose. Without a library the reference stays as written
     */
    private reference(target: string): Reached | undefined {
        if (this.options.library === undefined) return { target };
        const parsed = parseTarget(target);
        // In a row template, a name of a node of the row itself is that node in each slot: the slot resolves it
        const row = this.options.owner === undefined && this.rowOwner !== undefined ? this.frames.slice(this.rowOwner + 1) : [];
        if (parsed?.form === 'named' && row[0] && this.property(resolveTarget(parsed, row, row[0].path)) !== undefined) {
            return { target, row: true };
        }
        const chain =
            this.options.owner ?? (this.rowOwner === undefined ? this.frames : this.frames.slice(0, this.rowOwner + 1));
        return this.property(parsed ? resolveTarget(parsed, chain, chain[0]?.path ?? ROOT_PATH, undefined, this.named) : undefined);
    }

    /**
     * A located property as a link target, as `reference` gives it; undefined when it is not one a link may reach. A
     * stored property the component never writes itself (a setting, such as `disabled` or `variant`) is marked
     * `setting`: a link may not read it, though a `$peers` link and a row's own names may
     */
    private property(located: ReturnType<typeof resolveTarget>): Reached | undefined {
        if (located?.kind !== 'property') return undefined;
        const property = shapeOf(this.options, located.node.component)?.properties[located.property];
        if (property === undefined || property.kind === 'content') return undefined;
        if (property.exposed) {
            const exposed = `${runtimePath(located.path)}.${located.property}`;
            return { target: [exposed, ...located.rest].join('.'), exposed };
        }
        // A stored property (a field's value, a screen's filter) links to the node's own state path
        if (property.runtime) return undefined;
        const written = (property.writtenOn ?? []).length > 0 || property.written === true;
        return { target: [`${located.path}.${located.property}`, ...located.rest].join('.'), stored: true, ...(!written && { setting: located.node.component }) };
    }

    /**
     * A `$peers` link: the reference after `$peers` must reach a stored property, and the link reads the map of what
     * its peers have there, `$.peers.<path>` (`peersPath`), which the host writes. Missing until it does
     */
    private peers(path: string, key: string, target: string): void {
        if (this.options.library === undefined) {
            this.links.push({ statePath: path, key, target });
            return;
        }
        const resolved = this.reference(target.slice(PEERS_ROOT.length));
        if (resolved?.stored !== true) {
            this.errors.push(buildError('SUI-LINK-MISSING', { target, path, statePath: path }));
            return;
        }
        this.links.push({ statePath: path, key, target: peersPath(resolved.target), allowMissing: true });
    }

    private record(path: string, key: string, target: JsonValue): void {
        if (key === '') {
            this.errors.push(buildError('SUI-NODE-NAME', { name: PREFIXES.link, path, statePath: path }));
            return;
        }
        if (typeof target === 'string' && SERVER_TARGET.test(target)) {
            this.errors.push(buildError('SUI-LINK-SERVER', { key, target, path, statePath: path }));
            return;
        }
        if (typeof target !== 'string' || !isLinkTarget(target)) {
            const shown = typeof target === 'string' ? target : `(${target === null ? 'null' : typeof target})`;
            this.errors.push(buildError('SUI-LINK-TARGET', { key, target: shown, path, statePath: path }));
            return;
        }
        if (DATA_TARGET.test(target) || ROW_TARGET.test(target) || SYNC_TARGET.test(target) || THEME_TARGET.test(target)) {
            this.links.push({ statePath: path, key, target });
            return;
        }
        if (ASSETS_TARGET.test(target)) {
            this.links.push({ statePath: path, key, target, allowMissing: true });
            return;
        }
        if (PEERS_TARGET.test(target)) {
            this.peers(path, key, target);
            return;
        }
        const resolved = this.reference(target);
        if (resolved?.row === true) {
            this.links.push({ statePath: path, key, target, row: true });
            return;
        }
        if (resolved === undefined) {
            this.errors.push(buildError('SUI-LINK-MISSING', { target, path, statePath: path }));
            return;
        }
        if (resolved.setting !== undefined) {
            this.errors.push(buildError('SUI-LINK-SETTING', { key, target, component: resolved.setting, path, statePath: path }));
            return;
        }
        // The component creates the exposed property after links are applied, and a stored property the definition
        // leaves unset has no value yet, so the target may not exist
        this.links.push({
            statePath: path,
            key,
            target: resolved.target,
            ...(resolved.exposed === undefined ? {} : { allowMissing: true, exposed: resolved.exposed }),
            ...(resolved.stored === true ? { allowMissing: true } : {})
        });
    }
}

/**
 * Collects every `<-key` property of a resolved tree and returns the tree without them. A target must start
 * with `$.data` or `$row`, be the sync status, the requests, an active theme name (`$.theme.active.<kind>`) or the language (`$.locale`), or be a node reference (`#name.path`, `.path`) to an exposed runtime property;
 * anything else (`..x`, `$.app…`) is `SUI-LINK-TARGET`.
 *
 * With `options.library` a node reference is resolved against the tree: an exposed runtime property to its runtime
 * path (`#orders.current` gives `$.runtime.nodes.app.…orders.current`), a stored property to the node's state path
 * (`#notes.value`); a node that does not exist, or whose shape has no such property (or it is content, or a runtime
 * property it does not expose), is `SUI-LINK-MISSING`. A resolved reference carries `allowMissing`, and an exposed one
 * `exposed`, since the component creates the property after links are applied (see `applyLinks`). Inside a row template relative references resolve
 * against the node that owns the template. Without a library node references are returned as written. `$row` targets are returned
 * as written: `resolveRowLinks` points them at the slot. Pure; never throws on a bad tree
 */
export function extractLinks(resolvedTree: Node, options: ExtractOptions = {}): ExtractResult {
    const extractor = new Extractor(options);
    for (const ancestor of options.ancestors ?? []) extractor.enter(ancestor.node as TreeNode, ancestor.path);
    const tree = extractor.walk(resolvedTree, options.path ?? ROOT_PATH) as Node;
    return {
        tree,
        links: extractor.links,
        linkedPaths: extractor.links.map((link) => `${link.statePath}.${link.key}`),
        errors: extractor.errors
    };
}

/**
 * The links of one record-view slot. `$row` targets are rewritten to the slot's `row` alias path, so with
 * `rowPath` `$.runtime.nodes.app.orders.slots.3.row` the target `$row.customer` becomes
 * `$.runtime.nodes.app.orders.slots.3.row.customer`. Those links are fixed aliases created once per slot with
 * `allowMissing`: a missing field reads as `undefined` and updates when it appears. Only `row` is ever
 * re-pointed. With `library` a node reference resolves against the slot's own nodes (the mount keeps in a template
 * only the references that name a node of the row), or against `owner` (the chain of the record view, the view last)
 * when given. The links inside the slot's own row templates (a drawRepeat's) stay in the tree as written. Other
 * targets are returned as written
 */
export function resolveRowLinks(rowNode: Node, rowPath: string, options: RowLinkOptions = {}): ExtractResult {
    const result = extractLinks(rowNode, { ...options, keepRowTemplates: true, path: options.path ?? rowPath.slice(0, rowPath.lastIndexOf('.')) });
    const links = result.links.map((link): Link => {
        if (!ROW_TARGET.test(link.target)) return link;
        return { ...link, target: `${rowPath}${link.target.slice('$row'.length)}`, allowMissing: true };
    });
    return { ...result, links };
}

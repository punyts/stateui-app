import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import { entryShape } from '../resolve/index.js';
import type { ComponentLibrary, ResolveResult } from '../resolve/index.js';
import { nodeChildren } from '../shape/index.js';
import type { CommandNeed, Shape } from '../shape/index.js';
import { chordProblem, keyEventPrefix } from '../keys/index.js';
import { PREFIXES, RESERVED_KEYS, isAppEvent } from '../types.js';
import type { JsonValue } from '../types.js';
import { parseTarget, readCommand, readEntry } from './parse.js';
import { findProvider, findRowProvider, resolveTarget, nodeId } from './resolveTarget.js';
import { HISTORY_COMMANDS, REQUEST_COMMANDS } from './types.js';
import type { Frame, Located, OnCommand, TreeNode } from './types.js';

const ROOT_PATH = '$.app';

export interface ValidateOnOptions {
    /** The state path of the node being validated; `$.app` when absent */
    path?: string;
    /** The resolved app node: a screen's commands aiming at `$.app…` (such as its toasts) are checked against it */
    app?: ResolvedTree;
}

/** The part of a `ResolveResult` the validator needs */
export type ResolvedTree = Pick<ResolveResult, 'node' | 'instances'>;

function shapeOf(library: ComponentLibrary, component: string): Shape | undefined {
    if (!Object.hasOwn(library, component)) return undefined;
    const entry = library[component];
    return entryShape(entry);
}

/** The chain of the node holding an `on` entry and, inside a row template, the index of the owning frame */
interface Scope {
    chain: readonly Frame[];
    owner: number | undefined;
}

/**
 * The events a component raises after it wrote its own value (a checkbox's `checked`, a field's `value`): a link on
 * that value has already saved the change when the `on` entry runs
 */
const VALUE_EVENTS: readonly string[] = ['change', 'input'];

/** The node's own links, `<-key` to its target, for the targets written as text */
function ownLinks(node: TreeNode): [key: string, target: string][] {
    return Object.entries(node).flatMap(([key, value]): [string, string][] =>
        key.startsWith(PREFIXES.link) && typeof value === 'string' ? [[key, value]] : []
    );
}

/** What stands for the slot's `row` alias while validating: the alias only exists at run time */
const ROW_MARKER = '$row';

/** The frames `#name.path` and `.path` resolve against: the whole chain, or only up to the owner inside a row template */
function relativeChain(scope: Scope): readonly Frame[] {
    return scope.owner === undefined ? scope.chain : scope.chain.slice(0, scope.owner + 1);
}

/** How `SUI-ON-NEED` says what a command needs */
const NEED_WORDS: Readonly<Record<CommandNeed, string>> = {
    value: 'a value: give it "value" or "from"',
    row: 'the row of a row template: aim it at "$row" from a node inside the row',
    box: 'a box: give it "value" or "from", or run it on an event whose payload carries a box',
    place: 'a place: give it "value" or "from", or run it on an event whose payload carries a place'
};

/** One check run over a tree whose nodes name root components */
class OnValidator {
    readonly errors: BuildError[] = [];

    constructor(
        private readonly library: ComponentLibrary,
        private readonly instances: Readonly<Record<string, string[]>>,
        private readonly rootPath: string,
        private readonly app?: ResolvedTree
    ) {}

    /** `owner` is the index in the chain of the node that owns the row template this node is inside, if any */
    visit(node: TreeNode, path: string, parents: readonly Frame[], owner?: number): void {
        const frame: Frame = {
            path,
            key: path.slice(path.lastIndexOf('.') + 1),
            node,
            instances: Object.hasOwn(this.instances, path) ? (this.instances[path] as string[]) : []
        };
        const chain = [...parents, frame];

        if (Object.hasOwn(node, RESERVED_KEYS.on)) this.checkOn(node[RESERVED_KEYS.on] as JsonValue, chain, owner);

        for (const child of nodeChildren(node, path, shapeOf(this.library, node.component))) {
            this.visit(child.node as TreeNode, child.path, chain, child.row ? chain.length - 1 : owner);
        }
    }

    /** An `on` map, entry or list item that is not a command object or a list of them */
    private malformed(statePath: string): void {
        this.errors.push(buildError('SUI-ON-SHAPE', { path: statePath, statePath }));
    }

    private badTarget(target: string, event: string, chain: readonly Frame[], statePath: string): void {
        const self = chain[chain.length - 1] as Frame;
        this.errors.push(buildError('SUI-ON-TARGET', { target, event, path: self.path, statePath, reason: this.namedReason(target, chain) }));
    }

    /**
     * Why a `#name` target found nothing: no node of the tree has that key or `@id` (the node is written in a later
     * call), more than one has it, or the one that has it does not declare the property
     */
    private namedReason(target: string, chain: readonly Frame[]): string {
        const parsed = parseTarget(target);
        if (parsed?.form !== 'named') return '';
        const root = chain[0] as Frame;
        const found: { node: TreeNode; path: string }[] = [];
        const walk = (node: TreeNode, path: string): void => {
            for (const child of nodeChildren(node, path, shapeOf(this.library, node.component))) {
                const key = child.path.slice(child.path.lastIndexOf('.') + 1);
                if (nodeId(child.node as TreeNode, key) === parsed.name) found.push({ node: child.node as TreeNode, path: child.path });
                walk(child.node as TreeNode, child.path);
            }
        };
        walk(root.node, root.path);
        if (found.length === 0) return `; no node of this tree has the key or @id "${parsed.name}": write that node first, or in the same call`;
        if (found.length > 1) return `; ${found.length} nodes have the key "${parsed.name}", such as ${found.map((entry) => entry.path).slice(0, 2).join(' and ')}: give the one you mean an @id`;
        const only = found[0] as { node: TreeNode; path: string };
        const property = parsed.segments[0];
        if (property !== undefined && !this.declares(only.node.component, property)) return `; ${only.path} is a ${only.node.component}, which has no property ${property}`;
        return '';
    }

    private checkOn(on: JsonValue, chain: readonly Frame[], owner: number | undefined): void {
        const self = chain[chain.length - 1] as Frame;
        const onPath = `${self.path}.${RESERVED_KEYS.on}`;
        if (!isObject(on)) {
            this.malformed(onPath);
            return;
        }

        const shape = shapeOf(this.library, self.node.component);
        for (const [event, entry] of Object.entries(on)) {
            const eventPath = `${onPath}.${event}`;
            const appEvent = self.path === '$.app' && isAppEvent(event);
            const keyPrefix = keyEventPrefix(event);
            const keyProblem = keyPrefix !== undefined ? chordProblem(event.slice(keyPrefix.length)) : undefined;
            if (keyProblem !== undefined) {
                this.errors.push(buildError('SUI-ON-KEY', { event, path: self.path, reason: keyProblem, statePath: eventPath }));
            } else if (shape && !appEvent && keyPrefix === undefined && !shape.events.includes(event)) {
                this.errors.push(
                    buildError('SUI-ON-EVENT', { component: self.node.component, path: self.path, event, statePath: eventPath })
                );
            }

            if (!readEntry(entry)) {
                this.reportMalformed(entry, eventPath);
                continue;
            }
            const list = Array.isArray(entry);
            const items: JsonValue[] = Array.isArray(entry) ? entry : [entry];
            items.forEach((item, index) => {
                const itemPath = list ? `${eventPath}.${index}` : eventPath;
                this.checkCommand(readCommand(item) as OnCommand, event, { chain, owner }, itemPath);
            });
        }
    }

    /** Points at each list item that is wrong, or at the entry itself */
    private reportMalformed(entry: JsonValue, eventPath: string): void {
        if (!Array.isArray(entry) || entry.length === 0) {
            this.malformed(eventPath);
            return;
        }
        entry.forEach((item, index) => {
            if (!readCommand(item)) this.malformed(`${eventPath}.${index}`);
        });
    }

    private checkCommand(command: OnCommand, event: string, scope: Scope, statePath: string): void {
        // An entry writes its value as given: a template in it would land as its text
        if (holdsTemplate(command.value)) this.errors.push(buildError('SUI-ON-TEMPLATE', { command: command.command, path: statePath, statePath }));
        if (command.from !== undefined) this.checkFrom(command.from, event, scope, statePath);
        if (command.command === 'navigate') {
            if (command.target === undefined) this.malformed(statePath);
            return;
        }
        if ((HISTORY_COMMANDS as readonly string[]).includes(command.command)) {
            // undo and redo take nothing
            if (command.target !== undefined || 'value' in command || command.from !== undefined) this.malformed(statePath);
            return;
        }
        if ((REQUEST_COMMANDS as readonly string[]).includes(command.command)) {
            // The request's id comes in value or from; a target has no meaning
            if (command.target !== undefined || (!('value' in command) && command.from === undefined)) this.malformed(statePath);
            return;
        }
        if (command.command === 'set' || command.command === 'toggle') {
            this.checkWrite(command, event, scope, statePath);
            this.checkLinked(command, event, scope, statePath);
            return;
        }
        this.checkComponentCommand(command, event, scope, statePath);
    }

    /** `set` and `toggle` write to a property: they need a target that names one, and `set` needs a value */
    private checkWrite(command: OnCommand, event: string, scope: Scope, statePath: string): void {
        const { chain } = scope;
        if (command.command === 'set' && !('value' in command) && command.from === undefined) this.malformed(statePath);
        if (command.target === undefined) {
            this.malformed(statePath);
            return;
        }

        const located = this.locate(command.target, scope);
        const ok =
            located !== undefined &&
            (located.kind === 'state' ||
                located.kind === 'outside' ||
                (located.kind === 'property' && this.declares(located.node.component, located.property)));
        if (!ok) this.badTarget(command.target, event, chain, statePath);
    }

    /**
     * A `set` or `toggle` on a value event that writes the target of one of the node's own links: the component wrote
     * its value and the link saved it, so a toggle flips it back and a set overwrites the person's choice
     * (`"<-checked": "$row.done"` with `toggle $row.done` on `change` never changes the record)
     */
    private checkLinked(command: OnCommand, event: string, scope: Scope, statePath: string): void {
        if (!VALUE_EVENTS.includes(event) || command.target === undefined) return;
        const self = scope.chain[scope.chain.length - 1] as Frame;
        const linked = ownLinks(self.node).find(([, target]) => target === command.target);
        if (linked === undefined) return;
        this.errors.push(
            buildError('SUI-ON-LINKED', {
                command: command.command,
                event,
                path: self.path,
                target: command.target,
                key: linked[0],
                statePath
            })
        );
    }

    /** `from` reads a value: a property a component declares, a path outside `$.app` or `$row.path`, never a node */
    private checkFrom(from: string, event: string, scope: Scope, statePath: string): void {
        const located = this.locate(from, scope);
        const ok =
            located !== undefined &&
            (located.kind === 'state' ||
                located.kind === 'outside' ||
                (located.kind === 'property' && this.declares(located.node.component, located.property)));
        if (!ok) this.badTarget(from, event, scope.chain, statePath);
    }

    private checkComponentCommand(command: OnCommand, event: string, scope: Scope, statePath: string): void {
        const { chain } = scope;
        const name = command.command;
        const self = chain[chain.length - 1] as Frame;
        const need = (component: string, inRow: boolean): boolean => this.checkNeed(command, component, inRow, event, self.node.component, statePath);
        if (command.target !== undefined && parseTarget(command.target)?.form === 'row') {
            const declares = (frame: Frame): boolean => this.commandsOf(frame.node.component)?.includes(name) === true;
            const provider = scope.owner === undefined ? undefined : findRowProvider(relativeChain(scope), declares);
            if (!provider || command.target !== '$row') this.badTarget(command.target, event, chain, statePath);
            else need(provider.node.component, true);
            return;
        }
        if (command.target === '$parent') {
            const provider = findProvider(chain, (frame) => this.commandsOf(frame.node.component)?.includes(name) === true);
            if (!provider) this.badTarget(command.target, event, chain, statePath);
            else need(provider.node.component, false);
            return;
        }

        let located: Located | undefined =
            command.target === undefined
                ? { kind: 'node', path: self.path, node: self.node }
                : this.locate(command.target, scope);
        if (!located || located.kind === 'state' || located.kind === 'property') {
            this.badTarget(command.target ?? '', event, chain, statePath);
            return;
        }
        if (located.kind === 'outside') {
            if (!this.reachesApp(located.path)) return;
            const inApp = this.locateInApp(located.path);
            if (inApp?.kind !== 'node') {
                this.badTarget(command.target ?? '', event, chain, statePath);
                return;
            }
            located = inApp;
        }

        const commands = this.commandsOf(located.node.component);
        if (commands && !commands.includes(name)) {
            this.errors.push(
                buildError('SUI-ON-COMMAND', { component: located.node.component, path: located.path, command: name, statePath })
            );
            return;
        }
        if (need(located.node.component, false)) this.checkValue(command, located.node, statePath);
    }

    /**
     * A command the component lists in `commandNeeds` must carry what it needs: `value` or `from` for `value`, and
     * `$row` as its target for `row` (`inRow`), and for a payload kind (`box`, `place`) `value` or `from` or an
     * `event` whose payload the `emitter`'s shape says carries that kind (`eventPayloads`). Reports `SUI-ON-NEED` and
     * returns false when it does not
     */
    private checkNeed(command: OnCommand, component: string, inRow: boolean, event: string, emitter: string, statePath: string): boolean {
        const need = shapeOf(this.library, component)?.commandNeeds?.[command.command];
        if (need === undefined) return true;
        const given = 'value' in command || command.from !== undefined;
        const met = need === 'row' ? inRow : need === 'value' ? given : given || shapeOf(this.library, emitter)?.eventPayloads?.[event] === need;
        if (met) return true;
        this.errors.push(buildError('SUI-ON-NEED', { command: command.command, path: statePath, name: NEED_WORDS[need], statePath }));
        return false;
    }

    /**
     * A literal `value` of a command the shape lists in `commandValues` must be a key of that map property, read from
     * the node or the shape default. A `$` path or a `{{ }}` expression is only known at run time and is not checked
     */
    private checkValue(command: OnCommand, node: TreeNode, statePath: string): void {
        const shape = shapeOf(this.library, node.component);
        const property = shape?.commandValues?.[command.command];
        const value = command.value;
        if (property === undefined || typeof value !== 'string' || value.startsWith('$')) return;

        const map = Object.hasOwn(node, property) ? node[property] : shape?.properties[property]?.default;
        if (isObject(map) && !Object.hasOwn(map, value)) {
            this.errors.push(buildError('SUI-ON-VALUE', { command: command.command, path: statePath, name: property, statePath }));
        }
    }

    /** Relative targets inside a row template resolve against the owner's chain; `$row` is legal there only */
    private locate(text: string, scope: Scope): Located | undefined {
        const parsed = parseTarget(text);
        return parsed
            ? resolveTarget(parsed, relativeChain(scope), this.rootPath, scope.owner === undefined ? undefined : ROW_MARKER)
            : undefined;
    }

    /** Whether a path outside the validated tree names the app node or below it, and the app node is known */
    private reachesApp(path: string): boolean {
        return this.app !== undefined && (path === ROOT_PATH || path.startsWith(`${ROOT_PATH}.`));
    }

    /** A `$.app…` path resolved against the app node */
    private locateInApp(path: string): Located | undefined {
        const parsed = parseTarget(path);
        if (!parsed || this.app === undefined) return undefined;
        const frame: Frame = { path: ROOT_PATH, key: 'app', node: this.app.node as TreeNode, instances: [] };
        return resolveTarget(parsed, [frame], ROOT_PATH);
    }

    private commandsOf(component: string): readonly string[] | undefined {
        return shapeOf(this.library, component)?.commands;
    }

    /** A component without a shape (unknown) cannot be checked, so every property is accepted */
    private declares(component: string, property: string): boolean {
        const shape = shapeOf(this.library, component);
        return shape === undefined || Object.hasOwn(shape.properties, property);
    }
}

/** Whether a value holds a `{{ }}` template, at any depth */
function holdsTemplate(value: JsonValue | undefined): boolean {
    if (typeof value === 'string') return value.includes('{{');
    if (Array.isArray(value)) return value.some(holdsTemplate);
    return isObject(value) && Object.values(value).some(holdsTemplate);
}

/**
 * Checks every `on` entry in a resolved tree and returns the errors, in tree order:
 * - a malformed `on` (reported as `SUI-DOC-SHAPE` with the state path until the catalog has a `SUI-ON` code for it):
 *   not a map of event to entry, an entry that is not one command object or a non-empty list of them, a command
 *   object with other keys or with both `value` and `from`, a `set`
 *   without a value or `from`, or a `set` or
 *   `toggle` without a target
 * - `SUI-ON-EVENT`: the node's component does not declare the event; the root node (`$.app`) may also use the app
 *   events (`APP_EVENTS`: `sync.rejected`, `logic.failed`, and `notify.<name>`) the host raises
 * - `SUI-ON-KEY`: a `key.<chord>` or `keyup.<chord>` event whose chord is not one (`chordProblem`); a valid one is allowed on any node
 * - `SUI-ON-COMMAND`: the target's component does not declare the command
 * - `SUI-ON-LINKED`: a `set` or `toggle` on `change` or `input` writes the target of one of the node's own `<-` links,
 *   which already saved the value the component wrote, so the two writes undo each other
 * - `SUI-ON-TEMPLATE`: a command's `value` holds a `{{ }}` template, which an `on` entry does not evaluate (a rule does)
 * - `SUI-ON-VALUE`: a literal `value` of a command the target's shape lists in `commandValues` is not a key of that map
 * - `SUI-ON-NEED`: a command the target's shape lists in `commandNeeds` lacks what it needs: `value` or `from` for
 *   `value`, `$row` as its target (from inside a row template) for `row`, and for a payload kind (`box`, `place`)
 *   `value` or `from` or an event the node's component lists in `eventPayloads` with that kind
 * - `SUI-ON-TARGET`: the target text is not a valid form (including dot climbing), the ancestor or a step does not
 *   exist, no ancestor provides the command for `$parent`, a component command targets a property or a path outside
 *   `$.app`, `set` and `toggle` do not target a property the component declares, or `from` names no such property,
 *   path or `$row.path`
 *
 * Target rules: a component command without a target acts on the node itself; `set` and `toggle` target a property
 * (`$.data.name`, `.value`, `#form.children.name.value`).
 * A node of an unknown component is skipped for event, command and property checks. Pure; never throws.
 * `tree` is the result of `resolveNode`
 */
export function validateOn(tree: ResolvedTree, library: ComponentLibrary, options: ValidateOnOptions = {}): BuildError[] {
    const rootPath = options.path ?? ROOT_PATH;
    const validator = new OnValidator(library, tree.instances, rootPath, options.app);
    validator.visit(tree.node, rootPath, []);
    return validator.errors;
}

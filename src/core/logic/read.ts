import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { noticeShapeProblem } from './notice.js';
import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { captureNames, compilePattern, fillCaptures, isStatePath, mayTouch } from '@punyts/state';
import { expressionPaths, writeSteps } from './writtenPaths.js';
import { IMPURE_FUNCTIONS, MAX_TABLE_VALUES, breakKindOf, breakNumber, buildTable, inputObject, lookupTable, valuePlan } from './table.js';
import type { BuiltTable } from './table.js';
import { routeProblem } from '../route/edge.js';
import { parseCron } from '../hardip/timer/cron.js';
import { MAX_DELAY, MAX_JOB_DELAY } from '../hardip/timer/due.js';
import { LOGIC_COMMAND_KEYS, LOGIC_COMMAND_SHAPES, LOGIC_COMMANDS, LOGIC_SIDES, MAX_EFFECT_CACHE, REQUEST_METHODS, BROWSER_EFFECTS } from './types.js';
import { isFunctionPath } from '../functions/table.js';
import { QUERY_AGGREGATES, queryReader } from './query.js';
import type { FunctionLookup, LogicSide, LogicCommand, LogicCompute, LogicDocument, LogicEffect, LogicMachine, LogicRule, LogicTable, LogicTableInput, LogicTableRow, LogicTransition, LogicTrigger } from './types.js';
import { LOGIC_FUNCTION_NAMES, LogicError, SCOPE_NAMES, calledNames, compileExpression, resolveValue, templateExpressions, withCaptures, withReferences } from './values.js';

/** What a unit's `run` must be */
const RUN_SHAPE = '"run" must be a function path: "$.functions.<group>.<name>", or "$.components.<component>.functions.<name>" for a component function';

/** The roots logic may watch and write; `$.server` is refused outside Full mode by the document check */
// `raised`: the events the nodes raised (dom/on/raised.ts), which logic triggers on and reads; `work`: the logic's
// working values (`logic.work`)
const LOGIC_ROOTS = ['app', 'data', 'server', 'screens', 'route', 'raised', 'external', 'work'];

/**
 * Whether the steps of a path (after `$.`) are under a root logic may watch and write: one of `LOGIC_ROOTS`, or the
 * app's look and language, `$.theme.active` (the overlays and theme in use, as a picker linked to them sets them) and
 * `$.locale`; never the theme's tokens
 */
function isLogicRoot(steps: readonly (string | undefined)[]): boolean {
    const [root, next] = steps;
    if (root === undefined) return false;
    if (LOGIC_ROOTS.includes(root)) return true;
    if (root === 'locale') return steps.length === 1;
    return root === 'theme' && next === 'active';
}
/**
 * Whether a trigger may watch the path's steps: a root logic writes (`isLogicRoot`), or `$.runtime.view`, the window the
 * mount follows (which breakpoints it is below). Logic reads that branch and never writes it, and only in the browser
 */
function isWatchRoot(steps: readonly (string | undefined)[]): boolean {
    return isLogicRoot(steps) || (steps[0] === 'runtime' && steps[1] === 'view');
}
/** A unit that names `$.runtime.view`, which only a browser has */
const VIEW_PATH = /\$\.runtime\.view(?![A-Za-z0-9_-])/;
/** The section of `logic` that names the working values and their starting values */
const WORK_KEY = 'work';
/** A working value's name: a letter, then letters, digits and `_` */
const WORK_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** What an app reads of other apps (`uses.external`): logic reads it and runs on it, but never writes it */
const READ_ONLY_ROOT = '$.external';

const MACHINE_KEYS = ['state', 'initial', 'transitions', 'runs'];
const TRANSITION_KEYS = ['from', 'when', 'do', 'to'];
/** The commands of a rule that may run on load (`onLoad`): they only derive values */
const ON_LOAD_COMMANDS: ReadonlySet<string> = new Set(['set', 'merge', 'copy', 'query', 'node-command']);
/** A component command's name, as a component's `commands` lists it */
const COMMAND_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
/** What `node-command` may name: a node reference without steps, or a node path of the app or a screen */
const NODE_TARGET = /^(#[^\s.{}*#$]+|\$\.(app|screens\.[^\s.{}*]+)(\.[^\s.{}*]+)*)$/;
const RULE_KEYS = ['when', 'do', 'runs', 'onLoad'];
const TABLE_KEYS = ['inputs', 'outputs', 'rows', 'generate', 'data', 'match', 'examples', 'runs'];
const INPUT_KEYS = ['path', 'value', 'lookup', 'values', 'breaks', 'at', 'interpolate'];
const COLLECTS = ['sum', 'min', 'max', 'count'];
const COMPUTE_KEYS = ['inputs', 'run', 'outputs', 'runs'];
const EFFECT_KEYS = ['request', 'run', 'method', 'route', 'browser', 'status', 'error', 'records', 'window', 'value', 'stream', 'cache', 'revision', 'runs'];
const UNIT_KEYS = ['machines', 'rules', 'tables', 'computes', 'effects'] as const;
const TRIGGER_KEYS = ['path', 'result', 'is', 'was', 'if', 'after', 'at', 'every', 'debounce'];
/** An ISO 8601 date-time with its offset, as an `at` trigger takes it */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A node reference a trigger may watch: `#name` and the steps below it, with no `*`, `{capture}` or `{{ }}` */
const TRIGGER_REFERENCE = /^#[^\s.{}*]+(\.[^\s.{}*]+)*$/;
/** A `$.server` path in a text: a path, a trigger or a `{{ }}` expression */
const SERVER_PATH = /(^|[^A-Za-z0-9_$.])\$\.server(?![A-Za-z0-9_])/;

/** The place of the first text in `value` that names a `$.server` path; `runs` itself is skipped */
function serverPathAt(value: JsonValue, path: string): string | undefined {
    if (typeof value === 'string') return SERVER_PATH.test(value) ? path : undefined;
    const entries: [string, JsonValue][] = Array.isArray(value) ? value.map((item, index) => [String(index), item]) : isObject(value) ? Object.entries(value) : [];
    for (const [key, item] of entries) {
        if (key === 'runs' && !Array.isArray(value)) continue;
        const found = serverPathAt(item, `${path}.${key}`);
        if (found !== undefined) return found;
    }
    return undefined;
}

/**
 * Where a trigger is: a machine transition (with the result names of its machine and whether it has `from`), or a rule
 * (with the result names of the rules)
 */
interface TriggerPlace {
    results: readonly string[];
    machine?: boolean;
    from?: boolean;
}

/** The keys whose text is a path */
const PATH_KEYS = ['target', 'from', 'into'] as const;

export interface ReadLogicOptions {
    /** Resolves a node reference (`#name.path`) to a state path; without it references are not checked */
    resolve?(reference: string): string | undefined;
    /** Why a reference does not resolve (no node or several have its name), for the error */
    explain?(reference: string): string | undefined;
    /** The link target of the property a reference names, when its node links that property; a trigger may not name one */
    linked?(reference: string): string | undefined;
    /** The path the units are reported under: `$.logic` (the default) for a document, `$` for a logic module */
    root?: string;
    /** The functions this side runs; with it a unit that runs another path is `SUI-LOGIC-FUNCTION` (a warning) */
    functions?: FunctionLookup;
    /** The commands the component of the node at a state path declares; undefined when no node is there. Without it `node-command` targets are not checked */
    commands?(path: string): readonly string[] | undefined;
}

export interface ReadLogicResult {
    /** The machines and rules that have no errors */
    logic: LogicDocument;
    errors: BuildError[];
}

class Reader {
    readonly errors: BuildError[] = [];
    /** Warnings: they never drop a machine, rule or table */
    readonly warnings: BuildError[] = [];
    /** The captures of the trigger whose expressions are being read */
    private captures: readonly string[] = [];
    /** The `as` names of the commands of rules, which a rule can wait for */
    sharedResults: readonly string[] = [];

    constructor(private readonly options: ReadLogicOptions) {}

    shape(path: string, name: string): void {
        this.errors.push(buildError('SUI-LOGIC-SHAPE', { path, name, statePath: path }));
    }

    unknownKeys(value: JsonObject, allowed: readonly string[], path: string): void {
        // The allowed keys go in the message: without them an agent probes with made-up keys and then guesses
        const known = allowed.map((key) => `"${key}"`).join(', ');
        for (const key of Object.keys(value)) if (!allowed.includes(key)) this.shape(`${path}.${key}`, `unknown key "${key}" (the keys here are ${known})`);
    }

    expression(text: string, path: string): void {
        const filled = withCaptures(text, Object.fromEntries(this.captures.map((name) => [name, name])));
        const unknown = /\$\.[^\s'"()\[\],]*?\{([A-Za-z_][A-Za-z0-9_]*)\}/.exec(filled);
        if (unknown) {
            const known = this.captures.length === 0 ? 'the trigger captures nothing' : `its captures are ${this.captures.map((name) => `{${name}}`).join(', ')}`;
            this.errors.push(buildError('SUI-LOGIC-EXPRESSION', { path, name: `{${unknown[1] as string}} in a path is not a capture of this trigger (${known})`, statePath: path }));
            return;
        }
        const named = withReferences(filled);
        // A node reference reads the node's state, so it names one node and a path below it, as a command's target does
        const resolve = this.options.resolve;
        const unresolved = resolve === undefined ? undefined : named.references.find((reference) => resolve(reference) === undefined);
        if (unresolved !== undefined) {
            const why = this.options.explain?.(unresolved);
            this.errors.push(buildError('SUI-LOGIC-PATH', { target: why === undefined ? unresolved : `${unresolved} (${why})`, path, statePath: path }));
            return;
        }
        let compiled: ReturnType<typeof compileExpression>;
        try {
            compiled = compileExpression(named.text);
        } catch (error) {
            this.errors.push(buildError('SUI-LOGIC-EXPRESSION', { path, name: (error as LogicError).message, statePath: path }));
            return;
        }
        // A call by a name the expression library lacks fails every time it runs: the names are a closed list
        const unknownCall = calledNames(filled).find((name) => !LOGIC_FUNCTION_NAMES.includes(name) && compiled.variables.includes(name));
        if (unknownCall !== undefined) {
            this.errors.push(buildError('SUI-LOGIC-EXPRESSION', { path, name: `it calls ${unknownCall}, which is no function of logic expressions (they are ${LOGIC_FUNCTION_NAMES.join(', ')})`, statePath: path }));
            return;
        }
        const functions = this.options.functions;
        if (functions === undefined) return;
        for (const callee of compiled.variables.filter(isFunctionPath)) {
            if (!functions.has(callee, 'expression')) this.warnings.push(buildError('SUI-LOGIC-FUNCTION', { path, name: callee, statePath: path }));
        }
    }

    /** A compute's inputs and outputs fit the object schemas of the function it runs: names it has, and every input it requires */
    fits(value: JsonObject, run: string, path: string): void {
        const entry = this.options.functions?.entry?.(run);
        if (entry === undefined) return;
        const misfit = (at: string, reason: string): void => {
            this.errors.push(buildError('SUI-LOGIC-FUNCTION-FIT', { path: at, name: run, reason, statePath: at }));
        };
        const inputs = isObject(value['inputs']) ? Object.keys(value['inputs']) : [];
        const outputs = isObject(value['outputs']) ? Object.keys(value['outputs']) : [];
        const accepts = schemaProperties(entry.inputs);
        if (accepts !== undefined) {
            for (const name of inputs) if (!accepts.names.includes(name)) misfit(`${path}.inputs.${name}`, `it takes no input "${name}" (its inputs are ${accepts.names.join(', ') || 'none'})`);
            for (const name of accepts.required) if (!inputs.includes(name)) misfit(`${path}.inputs`, `it requires the input "${name}"`);
        }
        const gives = schemaProperties(entry.outputs);
        if (gives !== undefined) {
            for (const name of outputs) if (!gives.names.includes(name)) misfit(`${path}.outputs.${name}`, `it gives no output "${name}" (its outputs are ${gives.names.join(', ') || 'none'})`);
        }
    }

    /** A value string that looks like a path with a template in it reads nothing: it is text */
    textPath(value: JsonValue | undefined, path: string): void {
        if (typeof value === 'string' && (value.startsWith('$.') || value.startsWith('#')) && value.includes('{{')) {
            this.warnings.push(buildError('SUI-LOGIC-TEXT-PATH', { target: value, path, statePath: path }));
        } else if (Array.isArray(value)) {
            value.forEach((item, index) => this.textPath(item, `${path}.${index}`));
        } else if (isObject(value) && !(Object.keys(value).length === 1 && ['record', 'form'].includes(Object.keys(value)[0] as string))) {
            for (const [key, item] of Object.entries(value)) this.textPath(item, `${path}.${key}`);
        }
    }

    /** Every `{{ … }}` of a value compiles */
    templates(value: JsonValue | undefined, path: string): void {
        if (typeof value === 'string') {
            for (const text of templateExpressions(value)) this.expression(text, path);
        } else if (Array.isArray(value)) {
            value.forEach((item, index) => this.templates(item, `${path}.${index}`));
        } else if (isObject(value)) {
            for (const [key, item] of Object.entries(value)) this.templates(item, `${path}.${key}`);
        }
    }

    /** A path of a trigger, a machine state or a command: under `$.app`, `$.data` or `$.server`, or a node reference that resolves */
    statePath(text: string, path: string, captures: readonly string[]): void {
        const bad = (): void => {
            this.errors.push(buildError('SUI-LOGIC-PATH', { target: text, path, statePath: path }));
        };
        if (text.startsWith('#')) {
            if (this.options.resolve && !text.includes('{') && this.options.resolve(text) === undefined) {
                const why = this.options.explain?.(text);
                this.errors.push(buildError('SUI-LOGIC-PATH', { target: why === undefined ? text : `${text} (${why})`, path, statePath: path }));
            }
            return;
        }
        const filled = fillCaptures(text, Object.fromEntries(captures.map((name) => [name, name])));
        const plain = filled.split('{{')[0] as string;
        const steps = plain.startsWith('$.') ? plain.slice(2).split('.') : [];
        if (!isLogicRoot(steps) || /\{[A-Za-z_]/.test(filled.replace(/\{\{[\s\S]*?\}\}/g, ''))) {
            bad();
            return;
        }
        if (!filled.includes('{{') && !isStatePath(filled)) bad();
        this.templates(text, path);
    }

    /**
     * The unit's `runs`: absent, `server` or `client`. A client unit may not be a guard, an effect other than a request effect or one whose function runs on the client, use `call` or name a
     * `$.server` path (`SUI-LOGIC-RUNS`, with the reason), and a request effect may not run on the server. A request
     * effect always runs in the browser, so its paths are checked for `$.server` with or without `runs`. Returns the
     * side when it is given and valid. A unit with a `node-command` must run in the browser and say so
     */
    runs(value: JsonValue, path: string, group: (typeof UNIT_KEYS)[number]): LogicSide | undefined {
        if (!isObject(value)) return undefined;
        if (!Object.hasOwn(value, 'runs')) {
            if (group === 'effects' && (Object.hasOwn(value, 'route') || Object.hasOwn(value, 'browser'))) {
                const server = serverPathAt(value, path);
                if (server !== undefined) {
                    const reason = 'a request or browser effect runs in the browser, and $.server never reaches a browser';
                    this.errors.push(buildError('SUI-LOGIC-RUNS', { path: server, reason, statePath: server }));
                }
            }
            // Absent is the server in a Full-mode app, where no node is shown: a node command says where it runs
            if (/"command":"node-command"/.test(JSON.stringify(value))) {
                const reason = 'a node command acts on the nodes a browser shows, so its unit says runs: "client"';
                this.errors.push(buildError('SUI-LOGIC-RUNS', { path, reason, statePath: path }));
            }
            if (VIEW_PATH.test(JSON.stringify(value))) {
                const reason = '$.runtime.view is the window a browser shows the app in, so its unit says runs: "client"';
                this.errors.push(buildError('SUI-LOGIC-RUNS', { path, reason, statePath: path }));
            }
            return undefined;
        }
        const side = value['runs'];
        if (typeof side !== 'string' || !(LOGIC_SIDES as readonly string[]).includes(side)) {
            this.shape(`${path}.runs`, '"runs" must be "server" or "client"');
            return undefined;
        }
        const refuse = (at: string, reason: string): void => {
            this.errors.push(buildError('SUI-LOGIC-RUNS', { path: at, reason, statePath: at }));
        };
        const edge = group === 'effects' && (Object.hasOwn(value, 'route') || Object.hasOwn(value, 'browser'));
        if (side === 'server') {
            if (edge) refuse(path, Object.hasOwn(value, 'browser') ? 'a browser effect asks the window, so it runs in the browser' : 'a request effect calls the browser edge as the person, so it runs in the browser');
            const nodeCommand = /"command":"node-command"/.test(JSON.stringify(value));
            if (nodeCommand) refuse(path, 'a node command acts on the nodes a browser shows, so it runs in the browser');
            if (VIEW_PATH.test(JSON.stringify(value))) refuse(path, '$.runtime.view is the window a browser shows the app in, so it runs in the browser');
            return edge ? undefined : 'server';
        }
        // A function effect runs in the browser only when its function does there (the browser's `http`, which relays)
        const run = value['run'];
        const clientFunction = typeof run === 'string' && (this.options.functions?.entry?.(run)?.runs.includes('client') ?? false);
        if (group === 'effects' && !edge && !clientFunction) refuse(path, "an effect's connection secrets are on the server");
        const list = value['do'];
        if (group === 'rules' && Array.isArray(list) && list.length === 1 && isObject(list[0]) && list[0]['command'] === 'reject') {
            refuse(path, 'a guard protects the data, and a browser can be bypassed');
        }
        const transitions = group === 'machines' && Array.isArray(value['transitions']) ? value['transitions'] : [];
        // A browser holds timers only while the page is open, so schedules and long waits are the server's
        const whens: [string, JsonValue | undefined][] = group === 'rules' ? [[`${path}.when`, value['when']]] : transitions.map((transition, index) => [`${path}.transitions.${index}.when`, isObject(transition) ? transition['when'] : undefined]);
        for (const [at, when] of whens) {
            if (!isObject(when)) continue;
            if (Object.hasOwn(when, 'at') || Object.hasOwn(when, 'every')) refuse(at, '"at" and "every" fire when nobody has the app open, so they run on the server');
            if (typeof when['after'] === 'number' && when['after'] > MAX_DELAY) refuse(`${at}.after`, `a browser holds a timer of at most ${MAX_DELAY} ms; a longer wait runs on the server`);
        }
        transitions.forEach((transition, index) => {
            const commands = isObject(transition) && Array.isArray(transition['do']) ? transition['do'] : [];
            commands.forEach((command, at) => {
                if (isObject(command) && command['command'] === 'call') refuse(`${path}.transitions.${index}.do.${at}`, '"call" is answered by the server');
            });
        });
        // A notice and a badge reach other people and the shell, so the server sends them
        const lists: [string, JsonValue | undefined][] = group === 'rules' ? [[`${path}.do`, list]] : transitions.map((transition, index) => [`${path}.transitions.${index}.do`, isObject(transition) ? transition['do'] : undefined]);
        for (const [at, commands] of lists) {
            if (!Array.isArray(commands)) continue;
            commands.forEach((command, index) => {
                if (isObject(command) && (command['command'] === 'notice' || command['command'] === 'badge')) refuse(`${at}.${index}`, `"${command['command']}" is sent by the server`);
            });
        }
        const server = serverPathAt(value, path);
        if (server !== undefined) refuse(server, 'it names a $.server path, and $.server never reaches a browser');
        return 'client';
    }

    delay(value: JsonValue | undefined, path: string, max = MAX_DELAY): number | undefined {
        if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max) return value;
        this.shape(path, `a delay must be a whole number of milliseconds from 1 to ${max}`);
        return undefined;
    }

    /** An `at` trigger: a date-time, a `{{ }}` expression of one, or a state path to a date-time field; returns its captures */
    private at(value: JsonValue | undefined, path: string): { at?: string; captures: string[] } {
        const time = (reason: string): { captures: string[] } => {
            this.errors.push(buildError('SUI-LOGIC-TIME', { path, reason, statePath: path }));
            return { captures: [] };
        };
        if (typeof value !== 'string' || value.trim() === '') return time('"at" is a date-time, a {{ }} expression of one, or a state path to a date-time field');
        const whole = /^\{\{([\s\S]+)\}\}$/.exec(value.trim());
        if (whole) {
            this.expression((whole[1] as string).trim(), path);
            return { at: value, captures: [] };
        }
        if (value.startsWith('$.')) {
            const pattern = compilePattern(value);
            if (!pattern || !isLogicRoot(pattern.steps.map((step) => (step.kind === 'literal' ? step.text : '*')))) {
                this.errors.push(buildError('SUI-LOGIC-PATH', { target: value, path, statePath: path }));
                return { captures: [] };
            }
            if (pattern.steps.some((step) => step.kind === 'any')) return time('a field path cannot have "*"; use "{name}" for one timer per record');
            return { at: pattern.source, captures: captureNames(pattern) };
        }
        if (!DATE_TIME.test(value) || !Number.isFinite(Date.parse(value))) return time('it is not an ISO 8601 date-time with its offset (2027-01-04T09:00:00Z)');
        return { at: value, captures: [] };
    }

    /**
     * A trigger path that is a node reference (`#addBook.pressed`): the state of one node, so it holds no `*`, capture
     * or template, it resolves to one node, and the node does not link the property (a link's changes are its
     * target's). Returns it as written, since the engine resolves it where it runs
     */
    private triggerReference(text: string, path: string): string | undefined {
        const bad = (target: string): undefined => {
            this.errors.push(buildError('SUI-LOGIC-PATH', { target, path, statePath: path }));
            return undefined;
        };
        if (!TRIGGER_REFERENCE.test(text)) return bad(text);
        if (this.options.resolve && this.options.resolve(text) === undefined) {
            const why = this.options.explain?.(text);
            return bad(why === undefined ? text : `${text} (${why})`);
        }
        // A write to a linked property is a change of the link's target, so a trigger at the node's own path never runs
        const target = this.options.linked?.(text);
        if (target !== undefined) return bad(`${text} (the node links this property to ${target}; a trigger names that path)`);
        return text;
    }

    trigger(value: JsonValue | undefined, path: string, place: TriggerPlace): { trigger?: LogicTrigger; captures: string[] } {
        const results = place.results;
        if (!isObject(value)) {
            this.shape(path, '"when" must be an object');
            return { captures: [] };
        }
        this.unknownKeys(value, TRIGGER_KEYS, path);
        const before = this.errors.length;
        const trigger: LogicTrigger = {};
        let captures: string[] = [];
        this.captures = captures;
        const hasPath = Object.hasOwn(value, 'path');
        const hasResult = Object.hasOwn(value, 'result');
        const hasAfter = Object.hasOwn(value, 'after');
        const hasAt = Object.hasOwn(value, 'at');
        const hasEvery = Object.hasOwn(value, 'every');
        if (Number(hasPath) + Number(hasResult) + Number(hasAfter) + Number(hasAt) + Number(hasEvery) !== 1) this.shape(path, '"when" needs exactly one of "path", "result", "after", "at" and "every"');
        if (hasAt) {
            const read = this.at(value['at'], `${path}.at`);
            if (read.at !== undefined) trigger.at = read.at;
            captures = read.captures;
            this.captures = captures;
        }
        if (hasEvery) {
            const text = value['every'];
            const cron = typeof text === 'string' ? parseCron(text) : '"every" is a cron expression';
            if (typeof cron === 'string') this.errors.push(buildError('SUI-LOGIC-CRON', { path: `${path}.every`, reason: cron, statePath: `${path}.every` }));
            else trigger.every = (text as string).trim();
        }
        if (Object.hasOwn(value, 'is') && !hasPath && !hasResult) this.shape(`${path}.is`, '"is" needs "path" or "result"');
        if (hasAfter) {
            if (!place.machine) this.shape(`${path}.after`, 'only a machine transition can wait for a time');
            else if (!place.from) this.shape(`${path}.after`, '"after" needs "from" on its transition');
            const after = value['after'];
            const whole = typeof after === 'string' ? /^\{\{([\s\S]+)\}\}$/.exec(after.trim()) : null;
            if (whole) {
                this.expression((whole[1] as string).trim(), `${path}.after`);
                trigger.after = after as string;
            } else {
                // a server keeps the timer as a durable job; a browser unit is held to MAX_DELAY (`side`)
                const ms = this.delay(after, `${path}.after`, MAX_JOB_DELAY);
                if (ms !== undefined) trigger.after = ms;
            }
        }
        if (Object.hasOwn(value, 'debounce')) {
            if (!hasPath) this.shape(`${path}.debounce`, '"debounce" needs "path"');
            const ms = this.delay(value['debounce'], `${path}.debounce`);
            if (ms !== undefined) trigger.debounce = ms;
        }
        if (hasPath) {
            const text = value['path'];
            const pattern = typeof text === 'string' && !text.startsWith('#') ? compilePattern(text) : undefined;
            const root = pattern?.steps[0];
            if (typeof text === 'string' && text.startsWith('#')) {
                const reference = this.triggerReference(text, `${path}.path`);
                if (reference !== undefined) trigger.path = reference;
            } else if (!pattern || !isWatchRoot(pattern.steps.map((step) => (step.kind === 'literal' ? step.text : '*')))) {
                this.errors.push(buildError('SUI-LOGIC-PATH', { target: String(text), path: `${path}.path`, statePath: `${path}.path` }));
            } else {
                trigger.path = pattern.source;
                captures = captureNames(pattern);
                this.captures = captures;
            }
        }
        if (hasResult) {
            const name = value['result'];
            if (typeof name !== 'string' || !results.includes(name)) {
                const owner = place.machine ? 'of the machine' : 'of a rule';
                this.shape(`${path}.result`, `no command ${owner} is named "${String(name)}" with "as"`);
            } else trigger.result = name;
        }
        if (Object.hasOwn(value, 'is')) trigger.is = value['is'] as JsonValue;
        if (Object.hasOwn(value, 'was')) {
            if (!hasPath) this.shape(`${path}.was`, '"was" needs "path"');
            trigger.was = value['was'] as JsonValue;
        }
        if (Object.hasOwn(value, 'if')) {
            const text = value['if'];
            if (typeof text !== 'string' || text.trim() === '') {
                this.shape(`${path}.if`, '"if" must be an expression');
            } else {
                const whole = /^\{\{([\s\S]+)\}\}$/.exec(text.trim());
                this.expression(whole ? (whole[1] as string).trim() : text, `${path}.if`);
                trigger.if = text;
            }
        }
        return this.errors.length === before ? { trigger, captures } : { captures };
    }

    command(value: JsonValue, path: string, captures: readonly string[], guard: boolean, machine = false): LogicCommand | undefined {
        if (!isObject(value)) {
            this.shape(path, 'a command must be an object');
            return undefined;
        }
        const before = this.errors.length;
        this.captures = captures;
        this.unknownKeys(value, LOGIC_COMMAND_KEYS, path);
        const name = value['command'];
        if (typeof name !== 'string' || !(LOGIC_COMMANDS as readonly string[]).includes(name)) {
            this.errors.push(buildError('SUI-LOGIC-COMMAND', { command: String(name), path, statePath: path }));
            return undefined;
        }
        const command = name as LogicCommand['command'];
        if (command === 'reject' && !guard) this.shape(path, '"reject" must be the only command of a rule');
        if (Object.hasOwn(value, 'await')) {
            if (value['await'] !== 'durable' && value['await'] !== 'applied') this.shape(`${path}.await`, '"await" must be "durable" or "applied"');
            else if (command !== 'save-data' && command !== 'delete-data') this.shape(`${path}.await`, '"await" is for save-data and delete-data, whose result waits until the write is durable');
            else if (!Object.hasOwn(value, 'as')) this.shape(`${path}.await`, '"await" needs "as": the result that waits');
        }
        const shape = LOGIC_COMMAND_SHAPES[command];
        for (const key of shape.needs) {
            if (!Object.hasOwn(value, key)) this.shape(path, `"${command}" needs "${key}"`);
        }
        for (const key of Object.keys(value)) {
            if (key !== 'command' && (LOGIC_COMMAND_KEYS as readonly string[]).includes(key) && !(shape.takes as readonly string[]).includes(key)) this.shape(`${path}.${key}`, `"${command}" does not take "${key}"`);
        }
        for (const key of PATH_KEYS) {
            if (!Object.hasOwn(value, key)) continue;
            const text = value[key];
            if (typeof text !== 'string' || text === '') {
                this.shape(`${path}.${key}`, `"${key}" must be a path`);
            } else if (!((command === 'notify' || command === 'call' || command === 'navigate') && key === 'target')) {
                this.statePath(text, `${path}.${key}`, captures);
                if (key !== 'from' && (text === READ_ONLY_ROOT || text.startsWith(`${READ_ONLY_ROOT}.`))) this.shape(`${path}.${key}`, `${READ_ONLY_ROOT} is read only: it shows what the app reads of other apps`);
            }
        }
        if (command === 'node-command') this.nodeCommand(value, path);
        if (command === 'notice' || command === 'badge') {
            const reason = noticeShapeProblem(command, value['value']);
            if (reason !== undefined) this.errors.push(buildError('SUI-LOGIC-NOTICE', { path: `${path}.value`, reason, statePath: `${path}.value` }));
        }
        for (const key of ['as', 'reason', 'key', 'filter', 'name'] as const) {
            if (Object.hasOwn(value, key) && (typeof value[key] !== 'string' || value[key] === '')) this.shape(`${path}.${key}`, `"${key}" must be a non-empty string`);
        }
        if (typeof value['filter'] === 'string') this.expression(value['filter'], `${path}.filter`);
        if (command === 'save-data' && Object.hasOwn(value, 'filter') && Object.hasOwn(value, 'key')) this.shape(`${path}.key`, '"save-data" with "filter" merges its value into every record the filter holds for, so it takes no "key"');
        if (command === 'query') this.queryGroups(value, path);
        for (const key of ['value', 'key', 'reason', 'sort', 'window'] as const) {
            if (Object.hasOwn(value, key)) this.templates(value[key], `${path}.${key}`);
        }
        if (Object.hasOwn(value, 'value')) this.textPath(value['value'], `${path}.value`);
        return this.errors.length === before ? (value as unknown as LogicCommand) : undefined;
    }

    /** A `query`'s `group` and `aggregate`: fields or expressions in `{{ }}` over `$record` and `$key` */
    queryGroups(value: JsonObject, path: string): void {
        const reader = (text: JsonValue | undefined, at: string): void => {
            const read = queryReader(text);
            if (read === undefined) this.shape(at, 'must be a field name or an expression in {{ }}');
            else if ('expression' in read) this.expression(read.expression, at);
        };
        const group = value['group'];
        if (typeof group === 'string') reader(group, `${path}.group`);
        else if (Array.isArray(group)) {
            if (group.length === 0) this.shape(`${path}.group`, 'a group list names at least one field');
            group.forEach((field, index) => {
                const read = queryReader(field);
                if (read === undefined || !('field' in read)) this.shape(`${path}.group.${index}`, 'must be a field name; name an expression in a map');
            });
        } else if (isObject(group)) {
            if (Object.keys(group).length === 0) this.shape(`${path}.group`, 'a group map names at least one field');
            for (const [name, text] of Object.entries(group)) reader(text, `${path}.group.${name}`);
        } else if (group !== undefined) this.shape(`${path}.group`, '"group" is a field name, a list of field names, or a map of names to fields or expressions');
        const aggregate = value['aggregate'];
        if (aggregate === undefined) return;
        if (!isObject(aggregate)) {
            this.shape(`${path}.aggregate`, '"aggregate" is a map of names to { sum | count | min | max | average }');
            return;
        }
        for (const [name, spec] of Object.entries(aggregate)) {
            const at = `${path}.aggregate.${name}`;
            const keys = isObject(spec) ? Object.keys(spec) : [];
            const kind = keys[0];
            if (!isObject(spec) || keys.length !== 1 || kind === undefined || !(QUERY_AGGREGATES as readonly string[]).includes(kind)) {
                this.shape(at, `must be one of { ${QUERY_AGGREGATES.join(' | ')}: field or expression }`);
            } else if (!(kind === 'count' && spec[kind] === true)) reader(spec[kind], `${at}.${kind}`);
        }
    }

    /** A `node-command`: its target names one node, and with `commands` the node's component declares the command */
    nodeCommand(value: JsonObject, path: string): void {
        const target = value['target'];
        const name = value['name'];
        if (typeof target !== 'string' || typeof name !== 'string') return;
        const refuse = (reason: string): void => {
            this.errors.push(buildError('SUI-LOGIC-NODE-COMMAND', { path, command: name, target, reason, statePath: path }));
        };
        if (!COMMAND_NAME.test(name)) refuse('is not a command name');
        else if (!NODE_TARGET.test(target)) refuse('is not a node: name one by #name or by its $.app or $.screens path');
        else if (this.options.commands !== undefined) {
            const at = target.startsWith('#') ? this.options.resolve?.(target) : target;
            if (at === undefined) return;
            const declared = this.options.commands(at);
            if (declared === undefined) refuse('is not a node');
            else if (!declared.includes(name)) refuse(`does not declare; its commands are ${declared.length === 0 ? 'none' : declared.join(', ')}`);
        }
    }

    commands(value: JsonValue | undefined, path: string, captures: readonly string[], options: { required: boolean; guard: boolean; machine?: boolean }): LogicCommand[] | undefined {
        if (value === undefined && !options.required) return [];
        if (!Array.isArray(value) || (options.required && value.length === 0)) {
            this.shape(path, '"do" must be a list of commands');
            return undefined;
        }
        const commands = value.map((item, index) => this.command(item, `${path}.${index}`, captures, options.guard, options.machine));
        return commands.every((command) => command !== undefined) ? (commands as LogicCommand[]) : undefined;
    }

    machine(value: JsonValue, path: string): LogicMachine | undefined {
        if (!isObject(value)) {
            this.shape(path, 'a machine must be an object');
            return undefined;
        }
        const before = this.errors.length;
        this.unknownKeys(value, MACHINE_KEYS, path);
        const { state, initial, transitions } = value;
        if (typeof state !== 'string' || !isStatePath(state)) this.errors.push(buildError('SUI-LOGIC-PATH', { target: String(state), path: `${path}.state`, statePath: `${path}.state` }));
        else this.statePath(state, `${path}.state`, []);
        if (typeof initial !== 'string' || initial === '') this.shape(`${path}.initial`, '"initial" must be a state name');
        if (!Array.isArray(transitions) || transitions.length === 0) {
            this.shape(`${path}.transitions`, '"transitions" must be a non-empty list');
            return undefined;
        }

        const states = new Set<string>([String(initial)]);
        const results: string[] = [];
        for (const transition of transitions) {
            if (!isObject(transition)) continue;
            if (typeof transition['to'] === 'string') states.add(transition['to']);
            if (Array.isArray(transition['do'])) {
                for (const command of transition['do']) if (isObject(command) && typeof command['as'] === 'string') results.push(command['as']);
            }
        }

        const read: LogicTransition[] = [];
        transitions.forEach((item, index) => {
            const at = `${path}.transitions.${index}`;
            if (!isObject(item)) {
                this.shape(at, 'a transition must be an object');
                return;
            }
            this.unknownKeys(item, TRANSITION_KEYS, at);
            const { trigger, captures } = this.trigger(item['when'], `${at}.when`, { results, machine: true, from: Object.hasOwn(item, 'from') });
            const commands = this.commands(item['do'], `${at}.do`, captures, { required: false, guard: false, machine: true });
            const transition: LogicTransition = { when: trigger ?? {}, do: commands ?? [] };
            for (const key of ['from', 'to'] as const) {
                if (!Object.hasOwn(item, key)) continue;
                const name = item[key];
                if (typeof name !== 'string' || name === '') this.shape(`${at}.${key}`, `"${key}" must be a state name`);
                else if (!states.has(name)) this.errors.push(buildError('SUI-LOGIC-STATE', { name, other: path.slice(path.lastIndexOf('.') + 1), path: `${at}.${key}`, statePath: `${at}.${key}` }));
                else transition[key] = name;
            }
            read.push(transition);
        });
        return this.errors.length === before ? { state: state as string, initial: initial as string, transitions: read } : undefined;
    }

    rule(value: JsonValue, path: string): LogicRule | undefined {
        if (!isObject(value)) {
            this.shape(path, 'a rule must be an object');
            return undefined;
        }
        const before = this.errors.length;
        this.unknownKeys(value, RULE_KEYS, path);
        const { trigger, captures } = this.trigger(value['when'], `${path}.when`, { results: this.sharedResults });
        const list = value['do'];
        const guard = Array.isArray(list) && list.length === 1 && isObject(list[0]) && list[0]['command'] === 'reject';
        const commands = this.commands(list, `${path}.do`, captures, { required: true, guard });
        if (guard && trigger !== undefined && trigger.path === undefined) this.shape(`${path}.when`, 'a guard answers a proposed change and needs "path"');
        if (guard && trigger?.debounce !== undefined) this.shape(`${path}.when.debounce`, 'a guard answers at once and cannot debounce');
        if (Object.hasOwn(value, 'onLoad')) {
            const derives = !guard && trigger?.path !== undefined && trigger.was === undefined && trigger.after === undefined && Array.isArray(list)
                && list.every((command) => isObject(command) && ON_LOAD_COMMANDS.has(String(command['command'])));
            if (typeof value['onLoad'] !== 'boolean') this.shape(`${path}.onLoad`, '"onLoad" must be true or false');
            else if (value['onLoad'] && !derives) this.shape(`${path}.onLoad`, 'only a rule that derives values (a path trigger without was or after; only set, merge, copy, query and node-command) runs on load');
        }
        return this.errors.length === before && trigger && commands ? { when: trigger, do: commands, ...(value['onLoad'] === true && { onLoad: true }) } : undefined;
    }

    /** A path a table reads or writes: a state path (with the table's captures) or a node reference */
    private tablePath(text: JsonValue | undefined, at: string, captures: readonly string[]): text is string {
        if (typeof text !== 'string' || text === '' || !(text.startsWith('$.') || text.startsWith('#'))) {
            this.shape(at, 'a path must be a state path ("$.data.x") or a node reference ("#name.x")');
            return false;
        }
        this.statePath(text, at, captures);
        return true;
    }

    /** True for a non-empty list of breaks (or points: `equal` lets two follow at one value) of one kind, in order */
    private ascending(list: JsonValue | undefined, kind: ReturnType<typeof breakKindOf>, equal: boolean): boolean {
        if (!Array.isArray(list) || list.length === 0 || kind === undefined) return false;
        const numbers = list.map((item) => (breakKindOf(item) === kind ? breakNumber(kind, item) : undefined));
        return numbers.every((item, index) => item !== undefined && (index === 0 || (equal ? item >= (numbers[index - 1] as number) : item > (numbers[index - 1] as number))));
    }

    /** One input of a table; returns its captures (undefined for an input that names no path) */
    private tableInput(name: string, raw: JsonValue | undefined, at: string): { captures?: string[]; key: boolean; keys: boolean } {
        const input = typeof raw === 'string' ? { path: raw } : raw;
        if (!isObject(input)) {
            this.shape(at, 'an input is a path, or { "path" or "value", "values" or "breaks" }');
            return { key: false, keys: false };
        }
        this.unknownKeys(input, INPUT_KEYS, at);
        const hasPath = Object.hasOwn(input, 'path');
        const sources = ['path', 'value', 'lookup'].filter((source) => Object.hasOwn(input, source)).length;
        if (sources !== 1) this.shape(at, `input "${name}" needs exactly one of "path", "value" and "lookup"`);
        if (Object.hasOwn(input, 'lookup')) {
            const lookup = input['lookup'];
            if (!isObject(lookup) || typeof lookup['table'] !== 'string' || typeof lookup['output'] !== 'string' || Object.keys(lookup).length !== 2) {
                this.shape(`${at}.lookup`, '"lookup" is { "table": "<table name>", "output": "<its output>" }');
            } else if (!Object.hasOwn(input, 'values') && !Object.hasOwn(input, 'breaks')) {
                this.shape(at, `input "${name}" reads a table, so it is a key input: give it "values" or "breaks"`);
            }
        }
        let captures: string[] | undefined;
        if (hasPath) {
            const text = input['path'];
            const pattern = typeof text === 'string' && text.startsWith('$.') ? compilePattern(text) : undefined;
            if (pattern?.steps.some((step) => step.kind === 'any')) this.shape(`${at}.path`, 'an input path cannot have "*"; use "{name}" to run the table per record');
            captures = pattern ? captureNames(pattern) : [];
            this.tablePath(text, `${at}.path`, captures);
        }
        const value = input['value'];
        if (Object.hasOwn(input, 'value') && (typeof value !== 'string' || !/^\{\{[\s\S]+\}\}$/.test(value.trim()))) {
            this.shape(`${at}.value`, '"value" must be one {{ … }} expression');
        }
        const hasValues = Object.hasOwn(input, 'values');
        const hasBreaks = Object.hasOwn(input, 'breaks');
        if (hasValues && hasBreaks) this.shape(at, `input "${name}" takes "values" or "breaks", not both`);
        let keys = false;
        if (hasValues) {
            const values = input['values'];
            if (isObject(values)) {
                this.unknownKeys(values, ['keys'], `${at}.values`);
                if (this.tablePath(values['keys'], `${at}.values.keys`, [])) keys = true;
            } else if (!Array.isArray(values) || values.length === 0) {
                this.shape(`${at}.values`, '"values" must be a non-empty list of values, or { "keys": "<data map path>" }');
            } else if (new Set(values.map((item) => JSON.stringify(item))).size !== values.length) {
                this.shape(`${at}.values`, '"values" lists a value twice');
            }
        }
        let kind: ReturnType<typeof breakKindOf>;
        if (hasBreaks) {
            const breaks = input['breaks'];
            kind = Array.isArray(breaks) ? breakKindOf(breaks[0]) : undefined;
            if (!this.ascending(breaks, kind, false)) {
                this.shape(`${at}.breaks`, '"breaks" must be a non-empty list of ascending numbers, ISO dates ("2026-01-01") or times of day ("09:30"), all of one kind');
                kind = undefined;
            }
        }
        if (Object.hasOwn(input, 'at')) {
            const points = input['at'];
            if (!hasBreaks) this.shape(`${at}.at`, '"at" gives the point of each bucket of "breaks"');
            else if (kind !== undefined && (!this.ascending(points, kind, true) || (points as JsonValue[]).length !== (input['breaks'] as JsonValue[]).length + 1)) {
                this.shape(`${at}.at`, `"at" must list one point per bucket (${(input['breaks'] as JsonValue[]).length + 1}), in order, of the same kind as the breaks`);
            }
        }
        if (Object.hasOwn(input, 'interpolate') && (input['interpolate'] !== 'linear' || !hasBreaks)) this.shape(`${at}.interpolate`, '"interpolate" is "linear", on an input with "breaks"');
        return { ...(captures === undefined ? {} : { captures }), key: hasValues || hasBreaks, keys };
    }

    /**
     * The inputs and outputs of a table or compute unit: names that are not scope names and not both an input and an
     * output, inputs read by `tableInput` (whose capturing paths must capture the same names), output paths with those
     * captures. Returns the captures and whether an input takes its values from data
     */
    private declaredInputsOutputs(inputs: JsonValue | undefined, outputs: JsonValue | undefined, path: string, compute: boolean): { captured: string[]; fromData: boolean } {
        const names: string[] = [];
        let captures: string[] | undefined;
        let fromData = false;
        const nameProblem = (name: string): string | undefined => {
            if (!INPUT_NAME.test(name) || (SCOPE_NAMES as readonly string[]).includes(name)) return `"${name}" cannot be a name of an input or output`;
            if (names.includes(name)) return `"${name}" is both an input and an output`;
            return undefined;
        };
        if (!isObject(inputs) || Object.keys(inputs).length === 0) {
            this.shape(`${path}.inputs`, '"inputs" must be a map of input names to inputs');
        } else {
            for (const [name, input] of Object.entries(inputs)) {
                const at = `${path}.inputs.${name}`;
                const problem = nameProblem(name);
                if (problem !== undefined) {
                    this.shape(at, problem);
                    continue;
                }
                names.push(name);
                const read = this.tableInput(name, input, at);
                if (compute && read.key) this.shape(at, `input "${name}" of a compute unit is a path or a value; "values" and "breaks" are for tables`);
                if (read.keys) fromData = true;
                if (read.captures !== undefined && read.captures.length > 0) {
                    if (captures !== undefined && captures.join(',') !== read.captures.join(',')) {
                        this.shape(`${at}.path`, `the input paths that capture must capture the same names (${captures.map((item) => `{${item}}`).join(', ')})`);
                    }
                    captures ??= read.captures;
                }
            }
        }
        const captured = captures ?? [];
        // the value expressions of inputs may use the captures of the input paths
        if (isObject(inputs)) {
            for (const [name, input] of Object.entries(inputs)) {
                if (isObject(input) && typeof input['value'] === 'string') {
                    this.captures = captured;
                    this.templates(input['value'], `${path}.inputs.${name}.value`);
                }
            }
        }
        if (!isObject(outputs) || Object.keys(outputs).length === 0) {
            this.shape(`${path}.outputs`, '"outputs" must be a map of output names to the state paths they write');
        } else {
            for (const [name, target] of Object.entries(outputs)) {
                const at = `${path}.outputs.${name}`;
                const problem = nameProblem(name);
                if (problem !== undefined) this.shape(at, problem);
                else this.tablePath(target, at, captured);
            }
        }
        return { captured, fromData };
    }

    compute(value: JsonValue, path: string): LogicCompute | undefined {
        if (!isObject(value)) {
            this.shape(path, 'a compute unit must be an object { "inputs", "run", "outputs" }');
            return undefined;
        }
        const before = this.errors.length;
        this.unknownKeys(value, COMPUTE_KEYS, path);
        this.declaredInputsOutputs(value['inputs'], value['outputs'], path, true);
        const run = value['run'];
        if (typeof run !== 'string' || !isFunctionPath(run)) this.shape(`${path}.run`, RUN_SHAPE);
        else if (this.options.functions && !this.options.functions.has(run, 'compute')) {
            this.warnings.push(buildError('SUI-LOGIC-FUNCTION', { path: `${path}.run`, name: run, statePath: `${path}.run` }));
        } else this.fits(value, run, path);
        return this.errors.length === before ? (value as unknown as LogicCompute) : undefined;
    }

    /** A path of an effect: a state path or node reference without captures or templates */
    private effectPath(text: JsonValue | undefined, at: string): void {
        if (typeof text === 'string' && text.includes('{')) {
            this.shape(at, 'an effect path has no captures ("{name}") or templates');
            return;
        }
        this.tablePath(text, at, []);
    }

    effect(value: JsonValue, path: string): LogicEffect | undefined {
        if (!isObject(value)) {
            this.shape(path, 'an effect must be an object { "request", "run", "method" and "route" or "browser", "status", "error", "records", "window", "value", "stream", "cache", "revision" }');
            return undefined;
        }
        const before = this.errors.length;
        this.unknownKeys(value, EFFECT_KEYS, path);
        this.effectPath(value['request'], `${path}.request`);
        this.effectPath(value['status'], `${path}.status`);
        const run = value['run'];
        if (Object.hasOwn(value, 'browser')) {
            // A browser effect: one of a closed list of what a window does, answering a value
            if (!(BROWSER_EFFECTS as readonly JsonValue[]).includes(value['browser'] as JsonValue) || ['run', 'route', 'method', 'records', 'window', 'cache'].some((key) => value[key] !== undefined))
                this.shape(`${path}.browser`, `"browser" is one of ${BROWSER_EFFECTS.join(', ')}, with no "run", "route", "method", "records", "window" or "cache"`);
        } else if (Object.hasOwn(value, 'route')) {
            // A request effect: a browser edge route and one of the closed list of methods, never a function
            if (run !== undefined) this.shape(`${path}.run`, 'an effect runs a function ("run") or calls a route ("route"), not both');
            const problem = routeProblem(value['route']);
            if (problem !== undefined) this.shape(`${path}.route`, problem);
            const method = value['method'];
            if (method !== undefined && !(REQUEST_METHODS as readonly JsonValue[]).includes(method)) this.shape(`${path}.method`, `"method" must be one of ${REQUEST_METHODS.join(', ')}`);
        } else if (value['method'] !== undefined) this.shape(`${path}.method`, '"method" belongs to a request effect, which names its "route"');
        else if (typeof run !== 'string' || !isFunctionPath(run)) this.shape(`${path}.run`, RUN_SHAPE);
        else if (this.options.functions && !this.options.functions.has(run, 'effect')) {
            this.warnings.push(buildError('SUI-LOGIC-FUNCTION', { path: `${path}.run`, name: run, statePath: `${path}.run` }));
        }
        if (value['error'] !== undefined) this.effectPath(value['error'], `${path}.error`);
        const records = value['records'];
        if (records !== undefined) {
            if (!isObject(records)) this.shape(`${path}.records`, '"records" must be { "into", "key" }: the data map the records merge into and their primary key field');
            else {
                this.unknownKeys(records, ['into', 'key'], `${path}.records`);
                this.effectPath(records['into'], `${path}.records.into`);
                if (typeof records['into'] === 'string' && records['into'].startsWith('$.') && !records['into'].startsWith('$.data.') && !records['into'].startsWith('$.server.')) {
                    this.shape(`${path}.records.into`, 'the records merge into a data map ("$.data.<name>", or "$.server.<name>" to keep them on the app server in Full mode)');
                }
                if (typeof records['key'] !== 'string' || !INPUT_NAME.test(records['key'])) this.shape(`${path}.records.key`, '"key" must be the name of the field that holds a record\'s primary key');
            }
        }
        if (value['window'] !== undefined) this.effectPath(value['window'], `${path}.window`);
        if (value['value'] !== undefined) this.effectPath(value['value'], `${path}.value`);
        if (value['stream'] !== undefined) {
            // A streaming read: a GET of a route whose events join the list at "value"
            const plain = ['records', 'window', 'cache', 'revision'].every((key) => value[key] === undefined);
            if (value['stream'] !== true || !Object.hasOwn(value, 'route') || (value['method'] ?? 'GET') !== 'GET' || value['value'] === undefined || !plain)
                this.shape(`${path}.stream`, '"stream" is true on a GET request effect with a "value", which holds the events heard; it takes no "records", "window", "cache" or "revision"');
        }
        const cache = value['cache'];
        if (cache !== undefined && (typeof cache !== 'number' || !Number.isInteger(cache) || cache < 0 || cache > MAX_EFFECT_CACHE)) {
            this.shape(`${path}.cache`, `"cache" must be a whole number of answers from 0 to ${MAX_EFFECT_CACHE}`);
        }
        if (cache !== undefined && cache !== 0 && records === undefined) this.shape(`${path}.cache`, 'a cache refills the window from the records map, so it needs "records"');
        const revision = value['revision'];
        if (revision !== undefined) {
            if (!Object.hasOwn(value, 'route')) this.shape(`${path}.revision`, 'a document write sends its revision to a route, so "revision" belongs to a request effect');
            if (!isObject(revision)) this.shape(`${path}.revision`, '"revision" must be { "at", "from" }: the state path that holds the revision and the field of an answer that carries the one it left');
            else {
                this.unknownKeys(revision, ['at', 'from', 'history', 'step'], `${path}.revision`);
                this.effectPath(revision['at'], `${path}.revision.at`);
                if (revision['history'] !== undefined) this.effectPath(revision['history'], `${path}.revision.history`);
                if (revision['step'] !== undefined && (typeof revision['step'] !== 'string' || !INPUT_NAME.test(revision['step']))) this.shape(`${path}.revision.step`, '"step" must be the name of the request field that carries a step');
                if ((revision['history'] === undefined) !== (revision['step'] === undefined)) this.shape(`${path}.revision`, 'a history needs both "history" (where it is kept) and "step" (the request field that carries a step)');
                if (typeof revision['from'] !== 'string' || !INPUT_NAME.test(revision['from'])) this.shape(`${path}.revision.from`, '"from" must be the name of the answer\'s field that carries the revision');
            }
            if (cache !== undefined && cache !== 0) this.shape(`${path}.cache`, 'a document write is sent each time, so it keeps no cache');
        }
        return this.errors.length === before ? (value as unknown as LogicEffect) : undefined;
    }

    table(value: JsonValue, path: string): LogicTable | undefined {
        if (!isObject(value)) {
            this.shape(path, 'a table must be an object { "inputs", "outputs", "rows" or "generate" }');
            return undefined;
        }
        const before = this.errors.length;
        this.unknownKeys(value, TABLE_KEYS, path);
        const inputs = value['inputs'];
        const outputs = value['outputs'];
        const rows = value['rows'];
        const read = this.declaredInputsOutputs(inputs, outputs, path, false);
        const captured = read.captured;
        let fromData = read.fromData;
        const keyNames = isObject(inputs) ? new Set(Object.entries(inputs).flatMap(([name, input]) => (isObject(input) && (Object.hasOwn(input, 'values') || Object.hasOwn(input, 'breaks')) ? [name] : []))) : new Set<string>();
        const match = value['match'];
        if (match !== undefined && match !== 'first' && match !== 'unique' && !(isObject(match) && Object.keys(match).length === 1 && COLLECTS.includes(match['collect'] as string))) {
            this.shape(`${path}.match`, '"match" is "first", "unique" or { "collect": "sum" | "min" | "max" | "count" }');
        }
        const data = value['data'];
        if (data !== undefined) {
            if (!Array.isArray(data) || data.length === 0) this.shape(`${path}.data`, '"data" must be a non-empty list of the state paths the generator reads');
            else {
                data.forEach((item, index) => {
                    if (typeof item === 'string' && item.includes('{')) this.shape(`${path}.data.${index}`, 'a data path has no captures or templates');
                    else this.tablePath(item, `${path}.data.${index}`, []);
                });
                fromData = true;
            }
            if (!Object.hasOwn(value, 'generate')) this.shape(`${path}.data`, '"data" lists what a generator reads; a table with rows takes { "from" } instead');
        }
        const generate = value['generate'];
        if (Object.hasOwn(value, 'generate') === Object.hasOwn(value, 'rows')) {
            this.shape(path, 'a table has "rows" or "generate", one of them');
        } else if (Object.hasOwn(value, 'generate')) {
            if (match !== undefined && match !== 'first') this.shape(`${path}.match`, 'a generated table has one value per cell, so it takes no "match"');
            this.generator(generate, isObject(outputs) ? Object.keys(outputs) : [], keyNames, Array.isArray(data) ? (data.filter((item) => typeof item === 'string') as string[]) : [], `${path}.generate`);
            if (isObject(generate) && Object.hasOwn(generate, 'run')) fromData = true;
        } else if (isObject(rows)) {
            this.unknownKeys(rows, ['from'], `${path}.rows`);
            if (this.tablePath(rows['from'], `${path}.rows.from`, [])) fromData = true;
        } else if (!Array.isArray(rows) || rows.length === 0) {
            this.shape(`${path}.rows`, '"rows" must be a non-empty list of rows, or { "from": "<data map path>" }');
        } else if (this.errors.length === before) {
            const table = { inputs: inputs as unknown as LogicTable['inputs'], outputs: outputs as unknown as LogicTable['outputs'] };
            // the output values are literals or templates over the inputs and captures
            rows.forEach((row, index) => {
                if (!isObject(row)) return;
                for (const name of Object.keys(table.outputs)) {
                    if (!Object.hasOwn(row, name)) continue;
                    this.captures = captured;
                    this.templates(row[name], `${path}.rows.${index}.${name}`);
                    this.textPath(row[name], `${path}.rows.${index}.${name}`);
                }
            });
            if (fromData) {
                // the values of a { keys } input are only known when the table runs: check the names of the row keys only
                rows.forEach((row, index) => {
                    if (!isObject(row)) {
                        this.shape(`${path}.rows.${index}`, 'a row must be an object of input conditions and output values');
                        return;
                    }
                    for (const name of Object.keys(row)) {
                        if (!Object.hasOwn(table.inputs, name) && !Object.hasOwn(table.outputs, name)) this.shape(`${path}.rows.${index}.${name}`, `"${name}" is neither a key input nor an output of the table`);
                    }
                });
            }
        }
        if (this.errors.length === before && !fromData) {
            const definition = value as unknown as LogicTable;
            const { table: built, problems } = buildTable(definition, definition.rows as LogicTableRow[] | undefined);
            for (const problem of problems) {
                const at = `${path}.${problem.at}`;
                if (problem.code === 'shape') this.shape(at, problem.message);
                else if (problem.code === 'gap') this.errors.push(buildError('SUI-LOGIC-GAP', { path: at, name: problem.message, statePath: at }));
                else if (problem.code === 'overlap') this.errors.push(buildError('SUI-LOGIC-OVERLAP', { path: at, name: problem.message, statePath: at }));
                else if (problem.code === 'unreachable') this.warnings.push(buildError('SUI-LOGIC-UNREACHABLE', { path: at, statePath: at }));
                else this.warnings.push(buildError('SUI-LOGIC-SIZE', { path: at, actual: problem.message, limit: String(MAX_TABLE_VALUES), statePath: at }));
            }
            if (built && this.errors.length === before) this.examples(value['examples'], built, `${path}.examples`);
        } else if (value['examples'] !== undefined) this.examples(value['examples'], undefined, `${path}.examples`);
        return this.errors.length === before ? (value as unknown as LogicTable) : undefined;
    }

    /** A table's `generate`: a pure value per output over the key inputs and `data`, or `{ run, pure: true }` */
    private generator(generate: JsonValue | undefined, outputs: readonly string[], keys: ReadonlySet<string>, data: readonly string[], at: string): void {
        if (!isObject(generate)) {
            this.shape(at, '"generate" is a value per output (a literal or {{ }} template over the key inputs), or { "run": "<compute function path>", "pure": true }');
            return;
        }
        if (Object.hasOwn(generate, 'run')) {
            this.unknownKeys(generate, ['run', 'pure'], at);
            const run = generate['run'];
            if (typeof run !== 'string' || !isFunctionPath(run)) this.shape(`${at}.run`, RUN_SHAPE);
            else if (this.options.functions && !this.options.functions.has(run, 'compute')) this.warnings.push(buildError('SUI-LOGIC-FUNCTION', { path: `${at}.run`, name: run, statePath: `${at}.run` }));
            if (generate['pure'] !== true) this.shape(`${at}.pure`, 'a generating function must be pure ("pure": true): its outputs depend only on the key inputs it is given');
            return;
        }
        for (const name of outputs) {
            if (!Object.hasOwn(generate, name)) this.shape(at, `"generate" gives no value for the output "${name}"`);
        }
        for (const [name, item] of Object.entries(generate)) {
            const where = `${at}.${name}`;
            if (!outputs.includes(name)) {
                this.shape(where, `"${name}" is not an output of the table`);
                continue;
            }
            const before = this.errors.length;
            this.captures = [];
            this.templates(item, where);
            if (this.errors.length !== before) continue;
            const plan = valuePlan(item, keys, data);
            if (plan.kind === 'template') this.shape(where, `a generator is pure: it reads only the key inputs, the paths in "data" and functions other than ${IMPURE_FUNCTIONS.join(', ')}; ${plan.reason}`);
        }
    }

    /** A table's examples: each looked up in the built table, when it could be built here */
    private examples(examples: JsonValue | undefined, built: BuiltTable | undefined, at: string): void {
        if (examples === undefined) return;
        if (!Array.isArray(examples) || examples.length === 0) {
            this.shape(at, '"examples" must be a non-empty list of { "inputs", "outputs" }');
            return;
        }
        examples.forEach((example, index) => {
            const where = `${at}.${index}`;
            if (!isObject(example) || !isObject(example['inputs']) || !isObject(example['outputs']) || Object.keys(example).length !== 2) {
                this.shape(where, 'an example is { "inputs": { name: value }, "outputs": { name: value } }');
                return;
            }
            if (!built) return;
            const inputs = example['inputs'] as JsonObject;
            const expected = example['outputs'] as JsonObject;
            const found = lookupTable(built, inputs);
            let outputs: Record<string, JsonValue> = {};
            if ('address' in found && found.covered) {
                try {
                    outputs = Object.fromEntries(
                        found.entries.flatMap((entry, output) => (entry === undefined ? [] : [[built.outputs[output] as string, 'value' in entry ? entry.value : resolveValue(entry.template, { read: () => undefined, captures: {}, inputs }, { get: () => undefined, commit: () => undefined })]]))
                    );
                } catch {
                    outputs = {};
                }
            }
            for (const [name, value] of Object.entries(expected)) {
                if (JSON.stringify(outputs[name] ?? null) !== JSON.stringify(value)) {
                    this.errors.push(buildError('SUI-LOGIC-EXAMPLE', { path: `${where}.outputs.${name}`, name, statePath: `${where}.outputs.${name}` }));
                }
            }
        });
    }
}

/** The state paths a table or compute unit reads: its input paths, the paths its value expressions read, and the data a table's rows and values come from */
export function tableReads(table: LogicTable | LogicCompute, tables: Readonly<Record<string, LogicTable>> = {}): string[] {
    const paths: string[] = [];
    for (const raw of Object.values(table.inputs)) {
        const input: LogicTableInput = typeof raw === 'string' ? { path: raw } : raw;
        // a key input that reads another table reads what that table reads
        const inner = input.lookup === undefined ? undefined : tables[input.lookup.table];
        if (inner) paths.push(...tableReads(inner));
        if (input.path !== undefined) paths.push(input.path);
        if (input.value !== undefined) paths.push(...expressionPaths(input.value));
        if (isObject(input.values as JsonValue) && typeof (input.values as { keys: string }).keys === 'string') paths.push((input.values as { keys: string }).keys);
    }
    if ('rows' in table && table.rows !== undefined && !Array.isArray(table.rows)) paths.push(table.rows.from);
    if ('data' in table && table.data !== undefined) paths.push(...table.data);
    return paths;
}

/**
 * Checks the key inputs that read another table (`lookup`): the table and its output exist, it reads no table itself,
 * and its input names are not this table's. A table that fails is dropped
 */
function lookupInputs(logic: LogicDocument, root: string, reader: Reader): void {
    for (const [name, table] of Object.entries(logic.tables ?? {})) {
        for (const [inputName, raw] of Object.entries(table.inputs)) {
            const lookup = inputObject(raw).lookup;
            if (lookup === undefined) continue;
            const at = `${root}.tables.${name}.inputs.${inputName}.lookup`;
            const inner = logic.tables?.[lookup.table];
            let problem: string | undefined;
            if (!inner || lookup.table === name) problem = `"${lookup.table}" is not another table of this logic`;
            else if (!Object.hasOwn(inner.outputs, lookup.output)) problem = `table "${lookup.table}" has no output "${lookup.output}"`;
            else if (Object.values(inner.inputs).some((item) => inputObject(item).lookup !== undefined)) problem = `table "${lookup.table}" reads another table itself; a lookup input reads a table that reads paths`;
            else {
                const shared = Object.keys(inner.inputs).find((item) => Object.hasOwn(table.inputs, item));
                if (shared !== undefined) problem = `table "${lookup.table}" has an input "${shared}" too; rename one`;
            }
            if (problem !== undefined) {
                reader.shape(at, problem);
                delete logic.tables?.[name];
                break;
            }
        }
    }
}

/** A unit that declares what it reads and writes (a table, a compute), for the cycle check */
interface DeclaredUnit {
    /** The unit's place under the logic root: `tables.shipping` */
    readonly key: string;
    readonly reads: readonly string[];
    readonly writes: readonly string[];
}

/**
 * Reports `SUI-LOGIC-CYCLE` at each declared unit that feeds itself, through its own outputs or those of other declared
 * units (a write that can touch a path another reads), since such units would never settle. Returns their keys
 */
function declaredCycles(units: readonly DeclaredUnit[], root: string, errors: BuildError[]): Set<string> {
    const reads = units.map((unit) => unit.reads.flatMap((path) => compilePattern(path) ?? []));
    const writes = units.map((unit) => unit.writes.filter((path) => path.startsWith('$.')).map(writeSteps));
    const feeds = units.map((_, from) => units.flatMap((__, to) => ((reads[to] ?? []).some((pattern) => (writes[from] ?? []).some((steps) => mayTouch(pattern, steps))) ? [to] : [])));
    const cyclic = new Set<string>();
    units.forEach((unit, start) => {
        // the shortest way back to the unit, breadth first
        const cameFrom = new Map<number, number>();
        const queue = [...(feeds[start] ?? [])];
        for (const next of queue) cameFrom.set(next, start);
        while (queue.length > 0 && !cameFrom.has(start)) {
            const at = queue.shift() as number;
            for (const next of feeds[at] ?? []) {
                if (cameFrom.has(next)) continue;
                cameFrom.set(next, at);
                queue.push(next);
            }
        }
        if (!cameFrom.has(start)) return;
        const trail = [unit.key];
        for (let at = cameFrom.get(start) as number; at !== start; at = cameFrom.get(at) as number) trail.unshift((units[at] as DeclaredUnit).key);
        trail.unshift(unit.key);
        const path = `${root}.${unit.key}`;
        errors.push(buildError('SUI-LOGIC-CYCLE', { path, name: trail.join(' → '), statePath: path }));
        cyclic.add(unit.key);
    });
    return cyclic;
}

/** The `as` names of the commands of the rules */
function sharedResultNames(root: JsonObject): string[] {
    const names: string[] = [];
    const collect = (list: JsonValue | undefined): void => {
        if (!Array.isArray(list)) return;
        for (const command of list) if (isObject(command) && typeof command['as'] === 'string') names.push(command['as']);
    };
    for (const rule of Object.values(isObject(root['rules']) ? root['rules'] : {})) if (isObject(rule)) collect(rule['do']);
    return names;
}

/** The property names of an object schema and those it requires; undefined when it names no properties (it takes any) */
function schemaProperties(schema: unknown): { names: string[]; required: string[] } | undefined {
    if (!isObject(schema as JsonValue)) return undefined;
    const properties = (schema as JsonObject)['properties'];
    if (!isObject(properties)) return undefined;
    const required = (schema as JsonObject)['required'];
    return { names: Object.keys(properties), required: Array.isArray(required) ? required.filter((name): name is string => typeof name === 'string') : [] };
}

/**
 * Reads the `logic` root of a document: the keyed maps `machines`, `rules`, `tables`, `computes` and `effects`, and
 * `work`, the working values (`$.work.<name>`) and the values they start with. Reports `SUI-LOGIC-SHAPE` (an unknown
 * key, a wrong type, a missing field), `SUI-LOGIC-COMMAND` (an unknown command), `SUI-LOGIC-PATH` (a path that is not
 * under `$.app`, `$.data`, `$.work` or `$.server`, a capture the trigger does not have, or a node reference that does not
 * resolve; a trigger path may be a node reference too, `#addBook.pressed`, with no `*`, capture or template), `SUI-LOGIC-STATE` (a `from` or `to` that is neither the machine's `initial` nor the `to` of a transition)
 * and `SUI-LOGIC-EXPRESSION` (an expression that does not compile), each with its state path. A table's rows are
 * compiled: `SUI-LOGIC-GAP` (a combination no row covers), `SUI-LOGIC-UNREACHABLE` and `SUI-LOGIC-SIZE` (warnings),
 * and `SUI-LOGIC-CYCLE` for tables and computes that feed each other; `SUI-LOGIC-FUNCTION` (a warning) for a compute
 * unit, effect or expression call whose function `options.functions` does not have; `SUI-LOGIC-FUNCTION-FIT` for a
 * compute whose inputs or outputs do not fit its function's schemas; `SUI-LOGIC-RUNS` for a unit with `runs: "client"` that
 * is a guard, an effect, uses `call` or names a `$.server` path. The result keeps only the units without errors, so an
 * engine never runs a broken one
 */
export function readLogic(value: unknown, options: ReadLogicOptions = {}): ReadLogicResult {
    const reader = new Reader(options);
    const root = options.root ?? '$.logic';
    const logic: LogicDocument = {};
    if (value === undefined) return { logic, errors: [] };
    if (!isObject(value as JsonValue)) {
        reader.shape(root, '"logic" must be an object');
        return { logic, errors: reader.errors };
    }
    const units = value as JsonObject;
    reader.unknownKeys(units, [...UNIT_KEYS, WORK_KEY], root);
    if (Object.hasOwn(units, WORK_KEY)) {
        const work = units[WORK_KEY];
        if (!isObject(work)) reader.shape(`${root}.${WORK_KEY}`, '"work" must be a map of working value names to the values they start with');
        else {
            const kept: Record<string, JsonValue> = {};
            for (const [name, start] of Object.entries(work)) {
                if (WORK_NAME.test(name)) kept[name] = start;
                else reader.shape(`${root}.${WORK_KEY}.${name}`, 'a working value\'s name is a letter, then letters, digits and "_"');
            }
            if (Object.keys(kept).length > 0) logic.work = kept;
        }
    }
    reader.sharedResults = sharedResultNames(units);
    for (const key of UNIT_KEYS) {
        if (!Object.hasOwn(units, key)) continue;
        const map = units[key];
        if (!isObject(map)) {
            reader.shape(`${root}.${key}`, `"${key}" must be a keyed map`);
            continue;
        }
        for (const [name, entry] of Object.entries(map)) {
            const path = `${root}.${key}.${name}`;
            const before = reader.errors.length;
            const runs = reader.runs(entry, path, key);
            const unit = key === 'machines' ? reader.machine(entry, path) : key === 'rules' ? reader.rule(entry, path) : key === 'tables' ? reader.table(entry, path) : key === 'computes' ? reader.compute(entry, path) : reader.effect(entry, path);
            if (unit === undefined || reader.errors.length !== before) continue;
            // the machine and rule readers build a new object: `runs` is carried over
            const kept = runs === undefined ? unit : { ...unit, runs };
            ((logic[key] ??= {}) as Record<string, typeof kept>)[name] = kept;
        }
    }
    lookupInputs(logic, root, reader);
    const declared: DeclaredUnit[] = (['tables', 'computes'] as const).flatMap((kind) =>
        Object.entries(logic[kind] ?? {}).map(([name, unit]) => ({ key: `${kind}.${name}`, reads: tableReads(unit, logic.tables), writes: Object.values(unit.outputs) }))
    );
    // a unit in a cycle never runs
    for (const key of declaredCycles(declared, root, reader.errors)) {
        const [kind, name] = key.split('.') as ['tables' | 'computes', string];
        delete logic[kind]?.[name];
    }
    return { logic, errors: [...reader.errors, ...reader.warnings] };
}

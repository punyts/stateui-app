import { resolveModel } from '../index.js';
import { screenInfoOf, unitsOf } from '../layout/screenInfo.js';
import type { Handler, UnitInfo } from '../layout/screenInfo.js';
import type { Shapes } from './editInfo.js';
import type { EditorSource } from './reads.js';

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The editor views' reads of an app that the browser computes from what it holds (docs/design/editor-all-stateui.md,
 * 6x): the Code pane's parts and one part's code, and the Logic view's units, from the live app's assembled document
 * and the app's source. The server answers only what the browser cannot know: a write's check, the test run's trace
 */

/** The kinds of part the Code pane shows: the app's screens, its app node and own logic, and the modules, themes and models it uses */
export type CodeKind = 'screen' | 'app' | 'appLogic' | 'module' | 'theme' | 'model';
export const CODE_KINDS: readonly CodeKind[] = ['screen', 'app', 'appLogic', 'module', 'theme', 'model'];

/**
 * The parts an app uses that the Code pane shows besides the app's own, by name, each its stored JSON (without `@part`
 * and `@version`) at its revision: its themes, its logic modules, and its models with each base along their `extends`
 * chains
 */
export interface EditorCode {
    readonly themes: Readonly<Record<string, StoredPart>>;
    readonly modules: Readonly<Record<string, StoredPart>>;
    readonly models: Readonly<Record<string, StoredPart>>;
}

/** A part's stored JSON and its revision */
export interface StoredPart {
    readonly revision: number;
    readonly body: JsonRecord;
}

/** The most bases a model's `extends` chain is followed through */
const MOST_BASES = 16;

/** A part's body without its `@part` and `@version` */
export function storedBody(body: unknown): JsonRecord {
    if (!isRecord(body)) return {};
    const { '@part': _part, '@version': _version, ...rest } = body;
    return rest;
}

/** A screen as the Code pane shows it: its title, params and root, without its translations (the Locale view's) */
export function screenCode(screen: unknown): JsonRecord {
    if (!isRecord(screen)) return {};
    const { locales: _locales, ...rest } = screen;
    return rest;
}

/** The models an app's data bindings use, by a model named or a dataset's, as `parts` names them */
function bindingModels(source: EditorSource): string[] {
    const names = new Set<string>();
    for (const use of Object.values(source.parts.uses)) {
        if (!isRecord(use)) continue;
        if (typeof use['model'] === 'string') names.add(use['model']);
        else if (typeof use['dataset'] === 'string') {
            const dataset = source.parts.datasets[use['dataset']];
            if (isRecord(dataset) && typeof dataset['model'] === 'string') names.add(dataset['model']);
        }
    }
    return [...names];
}

/** The names of the themes and logic modules an app part's `uses` names */
function usedNames(body: JsonRecord): { themes: string[]; modules: string[] } {
    const uses = isRecord(body['uses']) ? body['uses'] : {};
    const themes = Array.isArray(uses['themes']) ? uses['themes'].filter((name): name is string => typeof name === 'string') : [];
    const modules = isRecord(uses['logic']) ? Object.keys(uses['logic']) : [];
    return { themes, modules };
}

/**
 * The code an app's source carries (`/edit/<id>/source`): the stored JSON of the themes and logic modules it uses and
 * of the models its bindings name with their bases. `find` reads a part's body by kind and name, undefined when the
 * person holds none
 */
export async function editorCodeFor(body: JsonRecord, models: readonly string[], find: (kind: 'themes' | 'logic' | 'models', name: string) => Promise<{ revision: number; body: unknown } | undefined>): Promise<EditorCode> {
    const { themes, modules } = usedNames(body);
    const read = async (kind: 'themes' | 'logic', names: readonly string[]): Promise<Record<string, StoredPart>> => {
        const found = await Promise.all(names.map(async (name) => [name, await find(kind, name)] as const));
        return Object.fromEntries(found.flatMap(([name, part]) => (part === undefined ? [] : [[name, { revision: part.revision, body: storedBody(part.body) }]])));
    };
    const modelBodies: Record<string, StoredPart> = {};
    for (const first of models) {
        for (let current: string | undefined = first, steps = 0; current !== undefined && !Object.hasOwn(modelBodies, current) && steps < MOST_BASES; steps++) {
            const found = await find('models', current);
            if (found === undefined) break;
            const stored = storedBody(found.body);
            modelBodies[current] = { revision: found.revision, body: stored };
            current = typeof stored['extends'] === 'string' ? stored['extends'] : undefined;
        }
    }
    return { themes: await read('themes', themes), modules: await read('logic', modules), models: modelBodies };
}

/** The models an app's bindings use, for `editorCodeFor` */
export function codeModelsOf(source: EditorSource): string[] {
    return bindingModels(source);
}

/** One part the Code pane lists */
export interface CodeEntry {
    readonly kind: CodeKind;
    readonly name: string;
}

/** The parts the Code pane lists: the app's screens, its app node, its own logic, its modules, themes and models */
export function codeParts(source: EditorSource): CodeEntry[] {
    const body = source.body;
    const screens = isRecord(body['screens']) ? Object.keys(body['screens']) : [];
    const { themes, modules } = usedNames(body);
    return [
        ...screens.map((name) => ({ kind: 'screen' as const, name })),
        ...(isRecord(body['app']) ? [{ kind: 'app' as const, name: 'app' }] : []),
        { kind: 'appLogic', name: 'logic' },
        ...modules.map((name) => ({ kind: 'module' as const, name })),
        ...themes.map((name) => ({ kind: 'theme' as const, name })),
        ...bindingModels(source).map((name) => ({ kind: 'model' as const, name }))
    ];
}

/** Every component a tree names, however deep */
function componentsIn(tree: unknown, into = new Set<string>()): Set<string> {
    if (Array.isArray(tree)) for (const item of tree) componentsIn(item, into);
    else if (isRecord(tree)) {
        if (typeof tree['component'] === 'string') into.add(tree['component']);
        for (const value of Object.values(tree)) componentsIn(value, into);
    }
    return into;
}

/** What the app runs of a part, from the assembled document: the Code pane's read-only Expanded, or null when it has none */
function expandedOf(document: JsonRecord, source: EditorSource, kind: CodeKind, name: string): JsonRecord | null {
    const withComposed = (tree: unknown, shown: JsonRecord): JsonRecord => {
        const composed = isRecord(document['composed']) ? document['composed'] : {};
        const used = Object.fromEntries([...componentsIn(tree)].filter((component) => Object.hasOwn(composed, component)).map((component) => [component, composed[component]]));
        return Object.keys(used).length > 0 ? { ...shown, composed: used } : shown;
    };
    switch (kind) {
        case 'screen': {
            const screen = isRecord(document['screens']) ? document['screens'][name] : undefined;
            return isRecord(screen) ? withComposed(screen['root'], screenCode(screen)) : null;
        }
        case 'app':
            return isRecord(document['app']) ? withComposed(document['app'], document['app']) : null;
        case 'theme': {
            const theme = isRecord(document['appThemes']) ? document['appThemes'][name] : undefined;
            return isRecord(theme) ? storedBody(theme) : null;
        }
        case 'model': {
            const models = source.code?.models ?? {};
            const first = models[name];
            if (first === undefined) return null;
            const resolved = resolveModel(first.body as never, (target) => models[target]?.body as never);
            return resolved.model === undefined ? null : storedBody(resolved.model);
        }
        default:
            return isRecord(document['logic']) ? document['logic'] : {};
    }
}

/** One part's code as the Code pane shows it: its stored JSON at its revision and what the app runs of it */
export interface CodeRead {
    readonly kind: CodeKind;
    readonly name: string;
    readonly revision: number;
    readonly body: JsonRecord;
    readonly expanded: JsonRecord | null;
}

/**
 * One part's code: the app's own (a screen, the app node, its logic) at the app's revision, a module, theme or model at
 * its own, or undefined when the app has no such part
 */
export function codePart(document: JsonRecord, source: EditorSource, kind: CodeKind, name: string): CodeRead | undefined {
    const body = source.body;
    const answer = (revision: number, stored: JsonRecord): CodeRead => ({ kind, name, revision, body: stored, expanded: expandedOf(document, source, kind, name) });
    switch (kind) {
        case 'screen': {
            const screens = isRecord(body['screens']) ? body['screens'] : {};
            return Object.hasOwn(screens, name) ? answer(source.revision, screenCode(screens[name])) : undefined;
        }
        case 'app':
            return answer(source.revision, isRecord(body['app']) ? body['app'] : {});
        case 'appLogic':
            return answer(source.revision, isRecord(body['logic']) ? body['logic'] : {});
        default: {
            const held = kind === 'theme' ? source.code?.themes : kind === 'module' ? source.code?.modules : source.code?.models;
            const stored = held?.[name];
            return stored === undefined ? undefined : answer(stored.revision, stored.body);
        }
    }
}

/** A logic unit as the Logic view and the side panel read it: where it runs, its value, whether the app holds it and its last failure */
export interface LogicUnit extends UnitInfo {
    readonly value: unknown;
    readonly own: boolean;
    readonly failed?: string;
}

/** The Logic view's read of an app: its units, the screens' handlers and the screens */
export interface LogicInfo {
    readonly units: LogicUnit[];
    readonly handlers: (Handler & { readonly screen: string })[];
    readonly screens: string[];
}

/**
 * The Logic view's read from the assembled document and the app part's body: each unit in run order with its value,
 * whether the app holds it (not a module's) and its last failure of the test run (`failures`, by `<kind>:<name>`), the
 * units the run order leaves out that the app holds (an invalid one is not run), and each screen's handlers
 */
export function logicInfo(document: JsonRecord, body: JsonRecord, shapes: Shapes, failures: Readonly<Record<string, string>> = {}): LogicInfo {
    const own = isRecord(body['logic']) ? body['logic'] : {};
    const assembled = isRecord(document['logic']) ? document['logic'] : {};
    const units: LogicUnit[] = unitsOf(document).map((unit) => {
        const records = assembled[unit.group];
        const failed = failures[`${unit.kind}:${unit.name}`];
        return {
            ...unit,
            value: isRecord(records) ? (records[unit.name] ?? null) : null,
            own: isRecord(own[unit.group]) && unit.name in (own[unit.group] as JsonRecord),
            ...(failed !== undefined && { failed })
        };
    });
    for (const [group, records] of Object.entries(own)) {
        if (!isRecord(records)) continue;
        for (const [name, value] of Object.entries(records)) {
            if (units.some((unit) => unit.group === group && unit.name === name)) continue;
            units.push({ kind: group.replace(/s$/, ''), group, name, reads: [], writes: [], runs: isRecord(value) && value['runs'] === 'browser' ? 'browser' : 'server', value, own: true } as LogicUnit);
        }
    }
    const screens = isRecord(document['screens']) ? Object.keys(document['screens']) : [];
    const handlers = screens.flatMap((screen) => (screenInfoOf(document, screen, shapes)?.handlers ?? []).map((handler) => ({ screen, ...handler })));
    return { units, handlers, screens };
}

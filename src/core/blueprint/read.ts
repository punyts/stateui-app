import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import { ARCHETYPES, isArchetype } from '../archetype/archetypes.js';
import { ephemeralProblems } from '../ephemeral/ephemeral.js';
import { declarationProblems, isKeyName } from './declaration.js';
import { isPartName, isScreenName } from './names.js';
import { isLanguageCode } from '../locale/languageCode.js';
import type { AppBlueprint } from './types.js';
import { VERSION_KEY, versionProblems } from '../versions/hash.js';

/** Where a family binding reads the id of the member it opens (`uses.data.<binding>.each`): a path under $.app or $.data */
const EACH_PATH = /^\$\.(app|data)(\.[A-Za-z_][A-Za-z0-9_-]*)+$/;

/** Who reads a family's member (`uses.data.<binding>.readers`): `<binding>.<field>`, a field of the record with the member's id */
const READERS = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

const BLUEPRINT_KEYS = ['title', 'archetype', 'uses', 'start', 'app', 'screens', 'logic', 'locale', 'locales', 'ephemeral', VERSION_KEY];
const USES_KEYS = ['themes', 'data', 'logic', 'external'];

/** The state roots another app's path may be read under */
const EXTERNAL_PATH = /^\$\.(data|screens|app|route)(\.[^.\s]+)*$/;
const SCREEN_KEYS = ['title', 'params', 'root', 'locales'];
const MODULE_USE_KEYS = ['params'];
const LOGIC_KEYS = ['work', 'machines', 'rules', 'tables', 'computes', 'effects'];
const PERSON_SCOPE = 'person';
const COMPOSED_SCOPE = 'composed';

export interface ReadBlueprintResult {
    /** Absent when there are errors */
    blueprint?: AppBlueprint;
    errors: BuildError[];
}

class Reader {
    readonly errors: BuildError[] = [];

    shape(path: string, name: string): void {
        this.errors.push(buildError('SUI-BLUEPRINT-SHAPE', { path, name }));
    }

    /** Reports every key not in `allowed`; true when there was none */
    knownKeys(value: JsonObject, allowed: readonly string[], path: string): boolean {
        let known = true;
        for (const key of Object.keys(value)) {
            if (allowed.includes(key)) continue;
            this.shape(`${path}.${key}`, `unknown key "${key}"`);
            known = false;
        }
        return known;
    }

    object(value: JsonValue | undefined, path: string, what: string): value is JsonObject {
        if (isObject(value)) return true;
        this.shape(path, `${what} must be an object`);
        return false;
    }

    node(value: JsonValue | undefined, path: string): value is Node {
        if (isObject(value) && typeof value['component'] === 'string' && value['component'] !== '') return true;
        this.shape(path, 'a node must be an object with a "component" name');
        return false;
    }

    optionalText(value: JsonValue | undefined, path: string): void {
        if (value !== undefined && typeof value !== 'string') this.shape(path, 'must be text');
    }

    blueprint(json: JsonObject): void {
        this.knownKeys(json, BLUEPRINT_KEYS, '$');
        this.errors.push(...versionProblems(json, 'apps'));
        this.optionalText(json['title'], '$.title');
        if (json['archetype'] !== undefined && !isArchetype(json['archetype'])) this.shape('$.archetype', `must be one of ${ARCHETYPES.join(', ')}`);
        if (json['uses'] !== undefined) this.uses(json['uses'], '$.uses');
        this.node(json['app'], '$.app');
        const screens = this.screens(json['screens'], '$.screens');
        // An app with screens names the first; one with none names nothing
        const start = json['start'];
        const none = screens !== undefined && Object.keys(screens).length === 0;
        if (start === undefined) { if (!none) this.shape('$.start', 'must name the first screen'); }
        else if (typeof start !== 'string') this.shape('$.start', 'must name the first screen');
        else if (screens !== undefined && !Object.hasOwn(screens, start)) this.shape('$.start', `"${start}" names no screen`);
        if (json['logic'] !== undefined) this.logic(json['logic'], '$.logic');
        if (json['locale'] !== undefined && !isLanguageCode(json['locale'])) this.shape('$.locale', 'must be a language code such as "en" or "pt-BR"');
        if (json['locales'] !== undefined) this.locales(json['locales'], '$.locales');
        if (json['ephemeral'] !== undefined) for (const problem of ephemeralProblems(json['ephemeral'], '$.ephemeral')) this.shape(problem.path, problem.reason);
    }

    uses(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'uses')) return;
        this.knownKeys(value, USES_KEYS, path);
        if (value['themes'] !== undefined) this.themes(value['themes'], `${path}.themes`);
        if (value['data'] !== undefined) this.data(value['data'], `${path}.data`);
        if (value['logic'] !== undefined) this.moduleUses(value['logic'], `${path}.logic`);
        if (value['external'] !== undefined) this.external(value['external'], `${path}.external`);
    }

    /**
     * Each alias: a key name, to `{ app, path }` (the app an id and the path a state path under one of its roots) or to
     * `{ owner, dataset }` (another owner's shared dataset: the owner a workspace id and the dataset a part name)
     */
    external(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'uses.external')) return;
        for (const [alias, use] of Object.entries(value)) {
            const at = `${path}.${alias}`;
            if (!isKeyName(alias)) this.shape(at, `alias "${alias}" must be a key name`);
            if (!this.object(use, at, 'an external path or dataset')) continue;
            if ('owner' in use || 'dataset' in use) {
                if (!this.knownKeys(use, ['owner', 'dataset'], at)) continue;
                if (typeof use['owner'] !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(use['owner'])) this.shape(`${at}.owner`, 'must be the id of the workspace that shared the dataset');
                if (!isPartName(use['dataset'])) this.shape(`${at}.dataset`, 'must be the name of a dataset');
                continue;
            }
            if (!this.knownKeys(use, ['app', 'path'], at)) continue;
            if (typeof use['app'] !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(use['app'])) this.shape(`${at}.app`, 'must be the id of an app');
            if (typeof use['path'] !== 'string' || !EXTERNAL_PATH.test(use['path'])) this.shape(`${at}.path`, 'must be a state path under $.data, $.screens, $.app or $.route');
        }
    }

    themes(value: JsonValue, path: string): void {
        if (!Array.isArray(value)) {
            this.shape(path, 'must be a list of theme names');
            return;
        }
        const seen = new Set<string>();
        value.forEach((name, index) => {
            if (!isPartName(name)) this.shape(`${path}.${index}`, 'must be a theme part name');
            else if (seen.has(name)) this.shape(`${path}.${index}`, `theme "${name}" is listed twice`);
            else seen.add(name);
        });
    }

    data(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'uses.data')) return;
        for (const [name, binding] of Object.entries(value)) {
            const at = `${path}.${name}`;
            if (!isKeyName(name)) this.shape(at, `binding name "${name}" must be a key name`);
            this.binding(binding, at);
        }
        // a family's readers are listed by another shared dataset binding of the app: one missing admits nobody
        for (const [name, binding] of Object.entries(value)) {
            if (!isObject(binding) || typeof binding['dataset'] !== 'string') continue;
            if (binding['each'] === undefined && binding['dataset'].includes('--')) {
                this.shape(`${path}.${name}.dataset`, 'a double dash names a member of a dataset family, which only its family binding (each) opens');
            }
            const readers = binding['readers'];
            if (binding['each'] === undefined || typeof readers !== 'string' || !READERS.test(readers)) continue;
            const listing = value[readers.slice(0, readers.indexOf('.'))];
            if (!isObject(listing) || typeof listing['dataset'] !== 'string' || listing['each'] !== undefined) {
                this.shape(`${path}.${name}.readers`, `names "${readers.slice(0, readers.indexOf('.'))}", which is no dataset binding of this app without each`);
            }
        }
    }

    binding(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'a binding')) return;
        if (Object.hasOwn(value, 'dataset')) {
            if (!this.knownKeys(value, ['dataset', 'each', 'readers'], path)) return;
            if (!isPartName(value['dataset'])) this.shape(`${path}.dataset`, 'must be a dataset part name');
            const each = value['each'];
            const own = `$.data.${path.slice(path.lastIndexOf('.') + 1)}`;
            if (each !== undefined && (typeof each !== 'string' || !EACH_PATH.test(each) || each === own || each.startsWith(`${own}.`))) {
                this.shape(`${path}.each`, 'must be a state path under $.app or $.data (not this binding) holding the id of the member dataset to open');
            }
            const readers = value['readers'];
            if (readers !== undefined && (each === undefined || typeof readers !== 'string' || !READERS.test(readers))) {
                this.shape(`${path}.readers`, 'must be <binding>.<field> of a family binding: the field of the record with the member id that lists the parties who read the member');
            }
            return;
        }
        if (Object.hasOwn(value, 'model')) {
            if (!this.knownKeys(value, ['model', 'scope'], path)) return;
            if (!isPartName(value['model'])) this.shape(`${path}.model`, 'must be a model part name');
            if (value['scope'] !== PERSON_SCOPE && value['scope'] !== COMPOSED_SCOPE) this.shape(`${path}.scope`, `a model binding must have scope "${PERSON_SCOPE}" or "${COMPOSED_SCOPE}"`);
            return;
        }
        this.shape(path, `a binding is { "dataset" }, { "model", "scope": "${PERSON_SCOPE}" } or { "model", "scope": "${COMPOSED_SCOPE}" }`);
    }

    moduleUses(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'uses.logic')) return;
        for (const [name, use] of Object.entries(value)) {
            const at = `${path}.${name}`;
            if (!isPartName(name)) this.shape(at, `"${name}" must be a logic module part name`);
            if (!this.object(use, at, 'a module use')) continue;
            this.knownKeys(use, MODULE_USE_KEYS, at);
            if (use['params'] !== undefined) this.object(use['params'], `${at}.params`, 'params');
        }
    }

    screens(value: JsonValue | undefined, path: string): JsonObject | undefined {
        if (!this.object(value, path, 'screens')) return undefined;
        for (const [name, screen] of Object.entries(value)) {
            const at = `${path}.${name}`;
            if (!isScreenName(name)) this.shape(at, `screen name "${name}" must be lower-case letters, digits and -, starting with a letter`);
            if (!this.object(screen, at, 'a screen')) continue;
            this.knownKeys(screen, SCREEN_KEYS, at);
            this.optionalText(screen['title'], `${at}.title`);
            if (screen['params'] !== undefined) this.declarations(screen['params'], `${at}.params`);
            if (screen['root'] === undefined) this.shape(`${at}.root`, 'a screen needs a root node');
            else this.node(screen['root'], `${at}.root`);
            if (screen['locales'] !== undefined) this.locales(screen['locales'], `${at}.locales`);
        }
        return value;
    }

    /** Typed declarations by name, as screen params, module params and model fields are */
    declarations(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'params')) return;
        for (const [name, declaration] of Object.entries(value)) {
            const at = `${path}.${name}`;
            if (!isKeyName(name)) this.shape(at, `param name "${name}" must be a key name`);
            this.declaration(declaration, at);
        }
    }

    declaration(value: JsonValue, path: string): void {
        for (const problem of declarationProblems(value, path)) this.shape(problem.path, problem.reason);
    }

    logic(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'logic')) return;
        this.knownKeys(value, LOGIC_KEYS, path);
        for (const key of LOGIC_KEYS) {
            if (value[key] !== undefined) this.object(value[key], `${path}.${key}`, key);
        }
    }

    locales(value: JsonValue, path: string): void {
        if (!this.object(value, path, 'locales')) return;
        for (const [name, messages] of Object.entries(value)) {
            if (!isLanguageCode(name)) this.shape(`${path}.${name}`, `"${name}" must be a language code such as "en" or "pt-BR"`);
            this.object(messages, `${path}.${name}`, 'a locale');
        }
    }
}

/**
 * Reads an app blueprint: its keys, the shape of `uses`, the app and screen nodes, typed screen params, `start`, the
 * default language `locale` (`LANGUAGE_CODE`). An app's own icons are icon parts of its owner (`readIcon`).
 * The contents of `logic`, the parts `uses` names and the app node are checked when the app is assembled
 */
export function readBlueprint(json: JsonValue): ReadBlueprintResult {
    const reader = new Reader();
    if (!isObject(json)) {
        reader.shape('$', 'a blueprint must be an object');
        return { errors: reader.errors };
    }
    reader.blueprint(json);
    if (reader.errors.length > 0) return { errors: reader.errors };
    return { blueprint: json as unknown as AppBlueprint, errors: [] };
}


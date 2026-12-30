import { isReported, report } from '@punyts/core';
import type { AppBlueprint, AssetPart, DataBinding, IconAsset, ModelAsset, ModelPart, PartKind, PartRef, ThemePart } from '../blueprint/types.js';
import { facetError, isFacet, namedFacets, resolveTheme } from '../theme/facets.js';
import type { ResolvedTheme } from '../theme/facets.js';
import { presentationProblems } from '../theme/presentation.js';
import { FIXED_KEY } from '../theme/suggest.js';
import { REPORT, elapsed, reportClock } from '../report.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { cloneJson } from '../resolve/index.js';
import { isObject } from '../resolve/merge.js';
import { instantiateModule } from '../logic/modules.js';
import type { LogicDocument } from '../logic/types.js';
import { composeRecords } from '../models/composition.js';
import { resolveModel } from '../models/extension.js';
import { applyDefaults, sensitiveFields } from '../models/model.js';
import { localPartName } from '../versions/address.js';
import type { AppDocument, DocumentScreen, JsonObject, JsonValue, Node } from '../types.js';
import { nearestNames } from './nearest.js';
import { metadataPaths } from '../meta/metadataPaths.js';
import type { AssembleError, AssembleOptions, AssembleResult, PartSource } from './types.js';

/** How a missing part is named in its error */
const KIND_WORDS: Readonly<Record<PartKind, string>> = {
    apps: 'app',
    themes: 'theme',
    logic: 'logic module',
    models: 'model',
    references: 'reference set',
    lenses: 'lens',
    data: 'dataset',
    components: 'component',
    patterns: 'pattern',
    assets: 'asset',
    bundles: 'bundle',
    prompts: 'prompt'
};

/** The unit kinds of a logic document, in the order the assembled `logic` lists them */
const UNIT_KINDS = ['machines', 'rules', 'tables', 'computes', 'effects'] as const;

class Assembler {
    readonly errors: AssembleError[] = [];
    readonly uses: PartRef[] = [];
    readonly composed: Record<string, Node> = {};
    /** The model assets a node places, which expand to `model` nodes and go into the document's `assets` */
    readonly models = new Set<string>();
    private readonly seen = new Set<string>();
    /** Component names already looked up, so a missing one is reported once, at its first use */
    private readonly looked = new Set<string>();

    constructor(
        private readonly parts: PartSource,
        private readonly options: AssembleOptions
    ) {}

    use(kind: PartKind, name: string): void {
        const key = `${kind}/${name}`;
        if (this.seen.has(key)) return;
        this.seen.add(key);
        this.uses.push({ kind, name });
    }

    /** Records the use when the part exists, an error with the nearest names when it does not; true when it exists */
    require(kind: PartKind, name: string, path: string, available: Readonly<Record<string, unknown>> | undefined): boolean {
        if (available !== undefined && Object.hasOwn(available, name)) {
            this.use(kind, name);
            return true;
        }
        this.missing(kind, name, path, Object.keys(available ?? {}));
        return false;
    }

    missing(kind: PartKind, name: string, path: string, candidates: Iterable<string>): void {
        const near = nearestNames(name, candidates);
        const other = near.length > 0 ? near.join(', ') : '(none)';
        const error = buildError('SUI-USES-MISSING', { target: KIND_WORDS[kind], name, path, other, statePath: path });
        if (kind === 'components') error.component = name;
        this.errors.push(error);
    }

    /** Finds every node under `value` and brings in the owner components they name, with their own trees */
    components(value: JsonValue, path: string): void {
        if (Array.isArray(value)) {
            value.forEach((item, index) => this.components(item, `${path}.${index}`));
            return;
        }
        if (!isObject(value)) return;
        const name = value['component'];
        if (typeof name === 'string') this.component(name, path);
        for (const [key, child] of Object.entries(value)) {
            if (key !== 'component') this.components(child, `${path}.${key}`);
        }
    }

    component(name: string, path: string): void {
        if (this.looked.has(name)) return;
        this.looked.add(name);
        const owned = this.parts.components;
        const part = owned !== undefined && Object.hasOwn(owned, name) ? owned[name] : undefined;
        if (part !== undefined) {
            this.use('components', name);
            const tree = cloneJson(part.tree as unknown as JsonValue) as JsonObject;
            if (part.fixed !== undefined && part.fixed.length > 0) tree[FIXED_KEY] = [...part.fixed];
            this.composed[name] = tree as Node;
            this.components(part.tree as unknown as JsonValue, `$.composed.${name}`);
            return;
        }
        const asset = this.parts.assets !== undefined && Object.hasOwn(this.parts.assets, name) ? this.parts.assets[name] : undefined;
        if (asset !== undefined && (asset.type === 'shape' || asset.type === 'prop')) {
            // a shape or prop asset expands as a composed component does (docs/design/assets.md)
            this.use('assets', name);
            this.composed[name] = cloneJson(asset.tree as unknown as JsonValue) as JsonObject as Node;
            this.components(asset.tree as unknown as JsonValue, `$.composed.${name}`);
            return;
        }
        if (asset !== undefined && asset.type === 'model') {
            // a model asset expands to a `model` node that reads its file at `$.runtime.assets` (docs/design/magnetic-market.md)
            this.use('assets', name);
            this.models.add(name);
            return;
        }
        const library = this.options.library;
        if (asset !== undefined && asset.type !== 'shape' && asset.type !== 'prop') {
            // an asset that is not placed (an icon, an image, a texture) leaves a library component of its name alone
            if (library !== undefined && Object.hasOwn(library, name)) return;
            this.errors.push(buildError('SUI-USES-ASSET', { target: asset.type, name, path, statePath: path }));
            return;
        }
        if (library !== undefined && !Object.hasOwn(library, name)) {
            this.missing('components', name, path, [...Object.keys(owned ?? {}), ...Object.keys(library)]);
        }
    }
}

/** The owner's model a reference names, resolved along its `extends`; undefined when the owner has none or it does not resolve */
export function ownModel(parts: PartSource, target: string | undefined): ModelPart | undefined {
    const name = localPartName(target);
    const models = parts.models ?? {};
    const model = name !== undefined && Object.hasOwn(models, name) ? models[name] : undefined;
    return model === undefined ? undefined : resolveModel(model, (next) => ownModel(parts, next)).model;
}

/** Records with every value of the model's sensitive fields left out: the authority keeps those in `$.server`, never in the document */
function withoutSensitive(model: ModelPart | undefined, records: Readonly<Record<string, JsonValue>>): JsonObject {
    const hidden = model === undefined ? [] : sensitiveFields(model);
    const out: JsonObject = {};
    for (const [key, record] of Object.entries(records)) {
        if (!isObject(record) || hidden.length === 0) {
            out[key] = cloneJson(record);
            continue;
        }
        const kept: JsonObject = {};
        for (const [field, value] of Object.entries(record)) if (!hidden.includes(field)) kept[field] = cloneJson(value);
        out[key] = kept;
    }
    return out;
}

/**
 * The records of a composed binding: the model must be the owner's and composed, and every source's dataset the owner's
 * own (what the app may read); each source's records get their model's defaults and lose its sensitive values before
 * they are composed, and the composed model's own sensitive fields are left out too
 */
function composedData(name: string, at: string, parts: PartSource, assembler: Assembler): JsonObject {
    if (!assembler.require('models', name, `${at}.model`, parts.models)) return {};
    const model = parts.models?.[name] as ModelPart;
    if (model.composes === undefined) {
        assembler.errors.push(buildError('SUI-USES-MODEL', { name: at.split('.').at(-1) as string, path: `${at}.model`, reason: `names the model "${name}", which is not composed`, statePath: `${at}.model` }));
        return {};
    }
    const sources: Record<string, Record<string, JsonObject>> = {};
    for (const [source, { model: sourceModel, dataset }] of Object.entries(model.composes)) {
        if (!assembler.require('data', dataset, `${at}.model`, parts.datasets)) return {};
        const resolved = ownModel(parts, sourceModel);
        const records = (parts.datasets?.[dataset]?.records ?? {}) as Record<string, JsonValue>;
        const filled: Record<string, JsonValue> = {};
        for (const [key, record] of Object.entries(records)) filled[key] = isObject(record) && resolved !== undefined ? applyDefaults(resolved, record) : record;
        sources[source] = withoutSensitive(resolved, filled) as Record<string, JsonObject>;
    }
    return withoutSensitive(model, composeRecords(model, sources).records);
}

/**
 * True when the owner's model `name` reaches `base` along its `extends` chain: its records are records of the base
 * (with more fields), so a logic module that needs the base runs over them
 */
export function extendsModel(parts: PartSource, name: string, base: string): boolean {
    const models = parts.models ?? {};
    const seen = new Set<string>();
    let current = localPartName(name);
    while (current !== undefined && !seen.has(current) && Object.hasOwn(models, current)) {
        seen.add(current);
        const next = localPartName((models[current] as ModelPart).extends);
        if (next !== undefined && next === (localPartName(base) ?? base)) return true;
        current = next;
    }
    return false;
}

/** How a binding's records are described in a `SUI-USES-MODEL` error */
function modelWords(model: string | null): string {
    return model === null ? 'holds records of no model' : `holds records of the model "${model}"`;
}

/**
 * The app's own units followed by the units of each logic module it uses. Each module's needs must be bound under
 * their own names to data of the model they name, two modules that need one name must name one model, and the params
 * of `uses.logic` must fit their declarations. A module with errors adds no units
 */
function bindModules(blueprint: AppBlueprint, parts: PartSource, assembler: Assembler, bound: ReadonlyMap<string, string | null>): LogicDocument {
    const logic = (blueprint.logic === undefined ? {} : cloneJson(blueprint.logic as unknown as JsonValue)) as Record<string, Record<string, JsonValue>>;
    const bindings: Readonly<Record<string, DataBinding>> = blueprint.uses?.data ?? {};
    /** The first module that needs each name, with the model it names */
    const needed = new Map<string, { module: string; model: string }>();

    for (const [name, use] of Object.entries(blueprint.uses?.logic ?? {})) {
        const at = `$.uses.logic.${name}`;
        if (!assembler.require('logic', name, at, parts.modules)) continue;
        const module = parts.modules?.[name];
        if (module === undefined) continue;
        const part: PartRef = { kind: 'logic', name };
        const before = assembler.errors.length;

        for (const [need, { model }] of Object.entries(module.needs)) {
            if (Object.hasOwn(parts.models ?? {}, model)) assembler.use('models', model);
            const path = `$.uses.data.${need}`;
            const first = needed.get(need);
            if (first !== undefined) {
                if (first.model !== model) {
                    const reason = `is needed by the logic modules "${first.module}" (model "${first.model}") and "${name}" (model "${model}"), which must name one model`;
                    assembler.errors.push({ ...buildError('SUI-USES-MODEL', { name: need, path, reason, statePath: path }), part });
                }
                continue;
            }
            needed.set(need, { module: name, model });
            if (!Object.hasOwn(bindings, need)) {
                assembler.errors.push({ ...buildError('SUI-USES-NEEDS', { target: name, name: need, path, statePath: path }), part });
                continue;
            }
            const actual = bound.get(need);
            if (actual === undefined || actual === model || (actual !== null && extendsModel(parts, actual, model))) continue;
            const reason = `${modelWords(actual)}, and the logic module "${name}" needs the model "${model}"`;
            assembler.errors.push({ ...buildError('SUI-USES-MODEL', { name: need, path, reason, statePath: path }), part });
        }

        const instance = instantiateModule(module, use.params ?? {}, { name, paramsPath: `${at}.params` });
        for (const error of instance.errors) assembler.errors.push({ ...error, part });
        if (assembler.errors.length > before) continue;
        const units = instance.logic as unknown as Record<string, Record<string, JsonValue> | undefined>;
        for (const kind of UNIT_KINDS) {
            const own = units[kind];
            if (own === undefined) continue;
            logic[kind] = { ...(logic[kind] ?? {}), ...own };
        }
    }
    return logic as unknown as LogicDocument;
}

/** The document's `icons`: each icon asset's outline and filled paths, by its name */
function documentIcons(assets: PartSource['assets'], assembler: Assembler): NonNullable<AppDocument['icons']> {
    const out: NonNullable<AppDocument['icons']> = {};
    for (const [name, asset] of Object.entries(assets ?? {})) {
        if (asset.type !== 'icon') continue;
        assembler.use('assets', name);
        out[name] = { outline: cloneJson(asset.outline as unknown as JsonValue) as unknown as IconAsset['outline'], ...(asset.filled !== undefined && { filled: cloneJson(asset.filled as unknown as JsonValue) as unknown as IconAsset['outline'] }) };
    }
    return out;
}

/** The runtime path of a model's or a texture's file */
const assetFilePath = (name: string): string => `$.runtime.assets.${name}.file`;

/**
 * The document's `assets`, which the runtime puts at `$.runtime.assets`: each image and clip asset's model and records,
 * and each model asset a node places with the texture assets it names, by name. A model's or texture's file is copied as
 * stored (its segments byte references or text; assembly never inlines bytes) with the owner whose `/assets` serves its
 * bytes (`PartSource.assetOwners`; a texture is its model's owner's when unnamed), and a model's `textures` become the
 * runtime path of each texture's file. A texture the source lacks is `SUI-USES-MISSING` of the model
 */
function documentAssets(parts: PartSource, assembler: Assembler): NonNullable<AppDocument['assets']> {
    const assets = parts.assets ?? {};
    const out: NonNullable<AppDocument['assets']> = {};
    for (const [name, asset] of Object.entries(assets) as [string, AssetPart][]) {
        if (asset.type !== 'image' && asset.type !== 'clip') continue;
        assembler.use('assets', name);
        out[name] = { model: asset.model, records: cloneJson(asset.records as unknown as JsonValue) as JsonObject };
    }
    const textureNames = Object.entries(assets).filter(([, asset]) => asset.type === 'texture').map(([name]) => name);
    for (const name of assembler.models) {
        const model = assets[name] as ModelAsset;
        const owner = parts.assetOwners?.[name];
        const textures: Record<string, string> = {};
        for (const [image, texture] of Object.entries(model.textures ?? {})) {
            const found = Object.hasOwn(assets, texture) ? assets[texture] : undefined;
            if (found?.type !== 'texture') {
                assembler.missing('assets', texture, `$.textures.${image}`, textureNames);
                (assembler.errors[assembler.errors.length - 1] as AssembleError).part = { kind: 'assets', name };
                continue;
            }
            assembler.use('assets', texture);
            textures[image] = assetFilePath(texture);
            const textureOwner = parts.assetOwners?.[texture] ?? owner;
            out[texture] = { type: 'texture', ...(textureOwner !== undefined && { owner: textureOwner }), file: cloneJson(found.file) as JsonObject };
        }
        out[name] = {
            type: 'model',
            ...(owner !== undefined && { owner }),
            file: cloneJson(model.file) as JsonObject,
            ...(Object.keys(textures).length > 0 && { textures }),
            ...(model.bounds !== undefined && { bounds: [...model.bounds] as [number, number, number] }),
            ...(model.clips !== undefined && { clips: [...model.clips] }),
            ...(model.colliders !== undefined && { colliders: cloneJson(model.colliders as unknown as JsonValue) as JsonValue[] })
        };
    }
    return out;
}

/**
 * Expands each node under `value` that places a model asset (its `component` is the asset's name) in place to a
 * `model` node that links its file and textures at `$.runtime.assets.<name>`, keeping the node's own transform,
 * interaction and motion properties; a `src` or `textures` of its own gives way to the asset's
 */
function expandModelNodes(value: JsonValue | undefined, models: ReadonlySet<string>, assets: PartSource['assets']): void {
    if (Array.isArray(value)) {
        for (const item of value) expandModelNodes(item, models, assets);
        return;
    }
    if (!isObject(value)) return;
    const name = value['component'];
    if (typeof name === 'string' && models.has(name)) {
        const own = Object.entries(value).filter(([key]) => !['component', 'src', '<-src', 'textures', '<-textures'].includes(key));
        for (const key of Object.keys(value)) delete value[key];
        value['component'] = 'model';
        value['<-src'] = assetFilePath(name);
        const model = assets?.[name] as ModelAsset | undefined;
        if (model?.textures !== undefined && Object.keys(model.textures).length > 0) value['<-textures'] = `$.runtime.assets.${name}.textures`;
        for (const [key, child] of own) value[key] = child;
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'component') expandModelNodes(child, models, assets);
}

/**
 * Builds the document the runtime mounts from a blueprint and the owner's parts. The first theme of `uses.themes`
 * gives `theme.tokens` and `themes` (its overlays), and `appThemes` carries every listed theme by name (tokens and
 * overlays) for switching at run time; every listed theme must exist. Each theme is given with its facets applied
 * (`resolveTheme`), and its facets are used parts; a facet listed in `uses.themes` is `SUI-THEME-FACET`. Each `uses.data` binding becomes
 * `data.{binding}`: the dataset's records, an empty map for a person binding, or for a composed binding the records
 * computed from its sources' datasets (each the owner's own), listed in `ephemeral` so they are never stored. No value of
 * a model's `sensitive` field reaches the document: the authority keeps those in `$.server`. Owner components named by a node of
 * the app node, a screen or another used owner component go into `composed` as their bare trees, without their
 * `exposes` (checked when the part is written; the runtime never reads them) or search keys; an owner component wins over a library component of the same name, as `composed` does. `app` is the
 * app node. A person binding starts as the model's defaults over an empty map (`applyDefaults(model, {})`), so a model
 * without defaults gives `{}`. `logic` is the app's own units followed by each module of `uses.logic`, instantiated
 * with its params (`instantiateModule`, units named `{module}:{unit}`); `icons` holds the owner's icon assets of `parts.assets` (the ones the app names) and `assets` its image and clip assets, when there are any; a node whose component is a shape or prop asset expands as a composed component; a module whose needs are not bound under their
 * names to data of their models (`SUI-USES-NEEDS`, `SUI-USES-MODEL`) or whose params do not fit (`SUI-MODULE-PARAM`)
 * adds no units, and its errors carry the module as `part`.
 *
 * Pure: the blueprint and the parts are never changed and the document shares nothing with them
 */
export function assembleApp(blueprint: AppBlueprint, parts: PartSource, options: AssembleOptions = {}): AssembleResult {
    const started = isReported(REPORT.assemble) ? reportClock() : undefined;
    const assembler = new Assembler(parts, options);
    const document: AppDocument = { app: cloneJson(blueprint.app as unknown as JsonValue) as Node };

    const themes = blueprint.uses?.themes ?? [];
    const resolved = new Map<string, ResolvedTheme>();
    themes.forEach((name, index) => {
        const at = `$.uses.themes.${index}`;
        if (!assembler.require('themes', name, at, parts.themes)) return;
        const part = parts.themes?.[name] as ThemePart;
        if (isFacet(part)) {
            assembler.errors.push({ ...facetError('listed', name, at), part: { kind: 'themes', name } });
            return;
        }
        for (const [kind, facet] of Object.entries(namedFacets(part))) {
            // A missing facet is the theme's error, at the theme's own path
            if (!assembler.require('themes', facet, `$.facets.${kind}`, parts.themes)) (assembler.errors[assembler.errors.length - 1] as AssembleError).part = { kind: 'themes', name };
        }
        const resolution = resolveTheme(name, part, parts.themes ?? {}, '$');
        for (const facet of resolution.facets) assembler.use('themes', facet);
        // The presentation defaults are checked against the library in the part that holds them: the theme's own, its facet's
        for (const holder of [name, ...resolution.facets.filter((facet) => (parts.themes?.[facet] as ThemePart | undefined)?.facet === 'presentation')]) {
            const body = parts.themes?.[holder] as unknown as Record<string, unknown>;
            for (const error of presentationProblems(holder, body, options.library)) assembler.errors.push({ ...error, part: { kind: 'themes', name: holder } });
        }
        for (const { theme, ...error } of resolution.errors) assembler.errors.push({ ...error, part: { kind: 'themes', name: theme } });
        resolved.set(name, resolution.theme);
    });
    const first = themes[0] === undefined ? undefined : resolved.get(themes[0]);
    if (first !== undefined) {
        document.theme = { tokens: first.tokens, ...(first.presentation !== undefined && { presentation: first.presentation }) };
        if (first.overlays !== undefined) document.themes = cloneJson(first.overlays as unknown as JsonValue) as unknown as AppDocument['themes'];
    }
    const listed: NonNullable<AppDocument['appThemes']> = {};
    for (const [name, theme] of resolved) listed[name] = cloneJson(theme as unknown as JsonValue) as unknown as NonNullable<AppDocument['appThemes']>[string];
    if (Object.keys(listed).length > 0) document.appThemes = listed;

    const data: JsonObject = {};
    /** The model of each binding whose target exists; null for a dataset without a model */
    const bound = new Map<string, string | null>();
    /** Composed bindings: computed on every read, so never stored */
    const computed: string[] = [];
    for (const [binding, target] of Object.entries(blueprint.uses?.data ?? {})) {
        const at = `$.uses.data.${binding}`;
        if ('dataset' in target) {
            if (assembler.require('data', target.dataset, `${at}.dataset`, parts.datasets)) {
                const dataset = parts.datasets?.[target.dataset];
                data[binding] = withoutSensitive(ownModel(parts, dataset?.model), (dataset?.records ?? {}) as Record<string, JsonValue>);
                bound.set(binding, dataset?.model ?? null);
                if (dataset?.model !== undefined && Object.hasOwn(parts.models ?? {}, dataset.model)) assembler.use('models', dataset.model);
            }
        } else if (target.scope === 'composed') {
            data[binding] = composedData(target.model, at, parts, assembler);
            bound.set(binding, target.model);
            computed.push(`$.data.${binding}`);
        } else if (assembler.require('models', target.model, `${at}.model`, parts.models)) {
            const model = parts.models?.[target.model];
            data[binding] = model === undefined ? {} : applyDefaults(model, {});
            bound.set(binding, target.model);
        } else data[binding] = {};
    }
    if (Object.keys(data).length > 0) document.data = data;

    const logic = bindModules(blueprint, parts, assembler, bound);

    assembler.components(blueprint.app as unknown as JsonValue, '$.app');
    const screens: Record<string, DocumentScreen> = {};
    for (const [name, screen] of Object.entries(blueprint.screens)) {
        screens[name] = cloneJson(screen as unknown as JsonValue) as unknown as DocumentScreen;
        assembler.components(screen.root as unknown as JsonValue, `$.screens.${name}.root`);
    }
    // An app with no screens has neither: the document's own rules want a start for any screens there are
    if (Object.keys(screens).length > 0 && blueprint.start !== undefined) {
        document.screens = screens;
        document.start = blueprint.start;
    }
    if (assembler.models.size > 0) {
        expandModelNodes(document.app as unknown as JsonValue, assembler.models, parts.assets);
        for (const screen of Object.values(screens)) expandModelNodes(screen.root as unknown as JsonValue, assembler.models, parts.assets);
        for (const tree of Object.values(assembler.composed)) expandModelNodes(tree as unknown as JsonValue, assembler.models, parts.assets);
    }
    if (Object.keys(assembler.composed).length > 0) document.composed = assembler.composed;
    if (Object.keys(logic).length > 0) document.logic = logic as unknown as JsonObject;
    // The nodes' metadata compiles into the path lists the sync layer reads: @transient joins the ephemeral paths
    const marked = metadataPaths(document, options.library);
    // a shared branch's peers are written to `$.peers` by the host: what peers have now, never stored
    const ephemeral = [...new Set([...(blueprint.ephemeral ?? []), ...computed, ...marked.transient, ...(marked.share.length > 0 ? ['$.peers'] : [])])];
    if (ephemeral.length > 0) document.ephemeral = ephemeral;
    if (marked.local.length > 0) document.local = marked.local;
    if (marked.secret.length > 0) document.secret = marked.secret;
    if (marked.noHistory.length > 0) document.noHistory = marked.noHistory;
    if (marked.share.length > 0) document.share = marked.share;
    if (blueprint.uses?.external !== undefined && Object.keys(blueprint.uses.external).length > 0) document.external = cloneJson(blueprint.uses.external as unknown as JsonValue) as unknown as AppDocument['external'];
    const icons = documentIcons(parts.assets, assembler);
    if (Object.keys(icons).length > 0) document.icons = icons;
    const assets = documentAssets(parts, assembler);
    if (Object.keys(assets).length > 0) document.assets = assets;
    if (blueprint.locale !== undefined) document.locale = blueprint.locale;
    if (blueprint.locales !== undefined) document.locales = cloneJson(blueprint.locales as unknown as JsonValue) as AppDocument['locales'];

    if (started !== undefined) {
        const uses: Partial<Record<PartKind, number>> = {};
        for (const part of assembler.uses) uses[part.kind] = (uses[part.kind] ?? 0) + 1;
        const codes: Record<string, number> = {};
        for (const error of assembler.errors) codes[error.code] = (codes[error.code] ?? 0) + 1;
        report(REPORT.assemble, 'App assembled', { screens: Object.keys(screens).length, uses, errors: assembler.errors.length, codes, ms: elapsed(started) });
    }
    return { document, errors: assembler.errors, uses: assembler.uses };
}

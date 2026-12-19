import { buildAppOverlay, DEFAULT_LOCALE, extractBaseOverlay, extractLinks, libraryFromCatalog, resolveNode, screenPath, validateLocaleOverlay } from '../index.js';
import type { CatalogSource, ComponentLibrary, ComponentOverlays, DocumentComposed, JsonObject, Node } from '../index.js';
import { isTextName } from '../locale/languageCode.js';

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The tree of the app node in the Locale view's answers; a screen's tree is the screen's name */
export const APP_TREE = 'app';

/** An overlay path whose base text is gone */
const LOCALE_PATH = 'SUI-LOCALE-PATH';

/** What the Locale view reads of the component library: its components, the languages they ship and their overlays */
export interface LocaleLibrary {
    readonly library: ComponentLibrary;
    /** Every language some component ships an overlay in, sorted */
    readonly codes: readonly string[];
    /** The components' shipped overlays of one language, by component name */
    overlays(code: string): ComponentOverlays;
}

/** One component of the catalog as the Locale view reads it */
interface CatalogComponent {
    readonly name: string;
    readonly locales: readonly string[];
}

/**
 * The Locale view's library from the catalog: `load` reads one component's shipped overlay of one language (stateui-mcp's
 * `loadComponentOverlay`). The overlays of a language are read once, when first asked for
 */
export function localeLibrary(catalog: { readonly components: readonly CatalogComponent[] }, load: (name: string, code: string) => unknown): LocaleLibrary {
    const library = libraryFromCatalog(catalog as unknown as CatalogSource);
    const codes = [...new Set(catalog.components.flatMap((component) => component.locales))].sort();
    const cache = new Map<string, ComponentOverlays>();
    return {
        library,
        codes,
        overlays(code) {
            const cached = cache.get(code);
            if (cached !== undefined) return cached;
            const overlays: Record<string, Record<string, JsonObject>> = {};
            for (const component of catalog.components) {
                if (!component.locales.includes(code)) continue;
                const overlay = load(component.name, code);
                if (isRecord(overlay)) overlays[component.name] = { [code]: overlay as JsonObject };
            }
            cache.set(code, overlays);
            return overlays;
        }
    };
}

/** One text of the app: an unlinked string content property of a node */
export interface LocaleRow {
    readonly tree: string;
    /** Below the tree, from its root: `root.children.title._text` */
    readonly path: string;
    /** The state path of the node that holds it */
    readonly node: string;
    /** The node's `@id`, or its key (`root` for a tree's root) */
    readonly part: string;
    readonly component: string;
    /** Below the node: `_text`, `options.big._label` */
    readonly property: string;
    /** The text in the app's default language */
    readonly base: string;
    /** The app's translations of it, by language */
    readonly values: Readonly<Record<string, string>>;
    /** The component's own translation, by language, where the node's text is still the component's default */
    readonly library: Readonly<Record<string, string>>;
}

/** What `GET views/locale` answers, but for the revision */
export interface LocaleInfo {
    readonly locale: string;
    readonly localeSet: boolean;
    /** The languages the app holds translations in, sorted */
    readonly languages: readonly string[];
    /** The languages the components ship */
    readonly library: readonly string[];
    readonly trees: readonly { readonly tree: string; readonly title: string }[];
    readonly rows: readonly LocaleRow[];
    /** How many linked texts the trees hold: they follow their data and are not translated */
    readonly linked: number;
    /** The overlay paths whose base text is gone, by tree and language, each with how many translations it holds */
    readonly stale: readonly StalePath[];
}

/** An overlay path whose base text is gone: named at its first missing segment, so it may hold several translations */
export interface StalePath {
    readonly tree: string;
    readonly language: string;
    readonly path: string;
    /** The translations (string leaves) the overlay holds at the path */
    readonly count: number;
}

/** One tree of the app: the app node or a screen's root, with its overlays by language */
interface Tree {
    readonly tree: string;
    readonly title: string;
    /** Its state path: `$.app`, `$.screens.<name>` */
    readonly base: string;
    readonly root: JsonRecord;
    readonly overlays: Readonly<Record<string, JsonRecord>>;
}

function overlaysOf(holder: unknown): Record<string, JsonRecord> {
    const locales = isRecord(holder) && isRecord(holder['locales']) ? holder['locales'] : {};
    return Object.fromEntries(Object.entries(locales).filter((entry): entry is [string, JsonRecord] => isRecord(entry[1])));
}

/** The app node and each screen of the assembled document, with the overlays the app part's body holds for each */
function treesOf(document: JsonRecord, body: JsonRecord): Tree[] {
    const trees: Tree[] = [];
    if (isRecord(document['app']) && typeof document['app']['component'] === 'string') {
        trees.push({ tree: APP_TREE, title: '', base: '$.app', root: document['app'], overlays: overlaysOf(body) });
    }
    const screens = isRecord(document['screens']) ? document['screens'] : {};
    const bodyScreens = isRecord(body['screens']) ? body['screens'] : {};
    for (const [name, entry] of Object.entries(screens)) {
        if (!isRecord(entry) || !isRecord(entry['root']) || typeof entry['root']['component'] !== 'string') continue;
        trees.push({ tree: name, title: typeof entry['title'] === 'string' ? entry['title'] : name, base: screenPath(name), root: entry['root'], overlays: overlaysOf(bodyScreens[name]) });
    }
    return trees;
}

/** The value at a path of keys, or undefined */
function at(value: unknown, segments: readonly string[]): unknown {
    let found = value;
    for (const segment of segments) found = isRecord(found) ? found[segment] : undefined;
    return found;
}

/**
 * The linked content properties of a tree as it is written: each `<-_x` key, as the path of `_x` (what extractBaseOverlay
 * leaves out), handlers aside
 */
function linkedContent(value: unknown, path: string, into: string[]): void {
    if (!isRecord(value)) return;
    for (const [key, item] of Object.entries(value)) {
        if (key === 'on') continue;
        if (key.startsWith('<-_')) into.push(`${path}.${key.slice(2)}`);
        else linkedContent(item, `${path}.${key}`, into);
    }
}

/** How many strings a value holds, itself included */
function strings(value: unknown): number {
    if (typeof value === 'string') return 1;
    return isRecord(value) ? Object.values(value).reduce<number>((sum, item) => sum + strings(item), 0) : 0;
}

/** Every string leaf of an overlay, with its keys: each string content property, and each text of a content map (`_errors.required`) */
function leaves(overlay: JsonRecord, prefix: readonly string[], into: { segments: string[]; text: string }[], inContent = false): void {
    for (const [key, value] of Object.entries(overlay)) {
        const segments = [...prefix, key];
        const content = inContent || key.startsWith('_');
        if (content && typeof value === 'string') into.push({ segments, text: value });
        else if (isRecord(value)) leaves(value, segments, into, content);
    }
}

/**
 * The texts the nodes of a tree as written take from their component: each non-empty string content property, or text
 * of a content map, that the resolved tree holds on a written node and the written tree does not, linked ones aside
 */
function defaultTexts(root: JsonRecord, resolved: JsonRecord, written: ReadonlySet<string>, linked: ReadonlySet<string>, base: string): { found: { segments: string[]; text: string }[]; nodes: string[] } {
    const found: { segments: string[]; text: string }[] = [];
    const nodes: string[] = [];
    const visit = (node: JsonRecord, segments: string[]): void => {
        nodes.push(segments.join('.'));
        const resolvedNode = at(resolved, segments);
        if (isRecord(resolvedNode)) {
            const texts: { segments: string[]; text: string }[] = [];
            for (const [key, value] of Object.entries(resolvedNode)) {
                if (!key.startsWith('_')) continue;
                if (typeof value === 'string') texts.push({ segments: [...segments, key], text: value });
                else if (isRecord(value)) leaves(value, [...segments, key], texts, true);
            }
            for (const text of texts) {
                if (text.text === '' || written.has(text.segments.join('.')) || linked.has([base, ...text.segments].join('.'))) continue;
                found.push(text);
            }
        }
        // The nodes below: a key that holds a node (a slot) or a map of nodes (children)
        for (const [key, value] of Object.entries(node)) {
            if (key === 'on' || key.startsWith('_') || key.startsWith('<-') || !isRecord(value)) continue;
            if (typeof value['component'] === 'string') visit(value, [...segments, key]);
            else for (const [inner, item] of Object.entries(value)) if (isRecord(item) && typeof item['component'] === 'string') visit(item, [...segments, key, inner]);
        }
    };
    visit(root, []);
    return { found, nodes };
}

/**
 * The paths whose removal empties an overlay, below `prefix`: each content key (`_text`, or a content map such as
 * `_errors` whole), below every other key that holds an object with keys, and each other key itself (an empty object
 * or a value that is not an object), which holds no translation but keeps the overlay and its language in the app
 */
export function overlayPaths(overlay: JsonRecord, prefix: readonly string[]): string[] {
    const paths: string[] = [];
    for (const [key, value] of Object.entries(overlay)) {
        const segments = [...prefix, key];
        if (!key.startsWith('_') && isRecord(value) && Object.keys(value).length > 0) paths.push(...overlayPaths(value, segments));
        else paths.push(segments.join('.'));
    }
    return paths;
}

/** The node that holds the text at `segments` of the tree: the deepest object on the way with a component */
function holderOf(root: JsonRecord, segments: readonly string[]): { readonly node: JsonRecord; readonly depth: number } {
    let node = root;
    let depth = 0;
    let value: unknown = root;
    for (const [index, segment] of segments.slice(0, -1).entries()) {
        value = isRecord(value) ? value[segment] : undefined;
        if (isRecord(value) && typeof value['component'] === 'string') {
            node = value;
            depth = index + 1;
        }
    }
    return { node, depth };
}

/** The tree resolved against the library, without its linked properties, with what buildAppOverlay needs; undefined when it does not resolve */
function resolvedOf(tree: Tree, library: ComponentLibrary, composed: DocumentComposed): { tree: JsonObject; linkedPaths: readonly string[]; instances: Readonly<Record<string, readonly string[]>> } | undefined {
    const resolved = resolveNode(tree.root as unknown as Node, library, composed, { path: tree.base });
    if (resolved.errors.length > 0) return undefined;
    const extracted = extractLinks(resolved.node, { library, instances: resolved.instances, path: tree.base });
    const copy = structuredClone(extracted.tree) as unknown as JsonRecord;
    const depth = tree.base.split('.').length;
    for (const path of extracted.linkedPaths) {
        const segments = path.split('.').slice(depth);
        const last = segments.pop();
        const holder = at(copy, segments);
        if (last !== undefined && isRecord(holder)) delete holder[last];
    }
    return { tree: copy as unknown as JsonObject, linkedPaths: extracted.linkedPaths, instances: resolved.instances };
}

/** The components' own translations of a resolved tree's texts, by language: what buildAppOverlay applies under the app's */
function componentTextsOf(tree: Tree, resolved: ReturnType<typeof resolvedOf>, library: LocaleLibrary, composed: DocumentComposed): Record<string, JsonRecord> {
    if (resolved === undefined) return {};
    return Object.fromEntries(
        library.codes.map((code) => [code, buildAppOverlay(code, resolved.tree, library.overlays(code), {}, { library: library.library, composed, instances: resolved.instances, linkedPaths: resolved.linkedPaths, path: tree.base }) as unknown as JsonRecord])
    );
}

/** The string at a path of keys in each overlay, by language */
function textsAt(overlays: Readonly<Record<string, JsonRecord>>, segments: readonly string[]): Record<string, string> {
    const texts: Record<string, string> = {};
    for (const [code, overlay] of Object.entries(overlays)) {
        const value = at(overlay, segments);
        if (typeof value === 'string') texts[code] = value;
    }
    return texts;
}

/**
 * The Locale view's answer (docs/design/magnetic-editor-locale.md, Routes): every unlinked string text of the app node
 * and of each screen (content maps such as `_errors` text by text, and the texts left at their component's default), with its translations in the app body's overlays and the components' own, the count of linked
 * texts, and the overlay paths whose base text is gone. `document` is the assembled document (its `app`, `screens` and
 * `composed`), `body` the app part's body (its `locale` and the overlays). With `only`, a tree's name, the rows, the
 * linked count and the stale paths are of that tree alone; the languages are still the whole app's. Pure
 */
export function localeInfo(document: JsonRecord, body: JsonRecord, library: LocaleLibrary, only?: string): LocaleInfo {
    const localeSet = typeof body['locale'] === 'string';
    const locale = localeSet ? (body['locale'] as string) : DEFAULT_LOCALE;
    const composed = (isRecord(document['composed']) ? document['composed'] : {}) as unknown as DocumentComposed;
    const trees = treesOf(document, body);
    const languages = new Set<string>();
    const rows: LocaleRow[] = [];
    const stale: StalePath[] = [];
    let linked = 0;
    for (const tree of trees) {
        for (const code of Object.keys(tree.overlays)) languages.add(code);
        if (only !== undefined && tree.tree !== only) continue;
        const linkedPaths: string[] = [];
        linkedContent(tree.root, tree.base, linkedPaths);
        linked += linkedPaths.length;
        const resolved = resolvedOf(tree, library.library, composed);
        const componentTexts = componentTextsOf(tree, resolved, library, composed);
        const texts: { segments: string[]; text: string }[] = [];
        leaves(extractBaseOverlay(tree.root as unknown as JsonObject, linkedPaths, tree.base) as unknown as JsonRecord, [], texts);
        if (resolved !== undefined) {
            const written = new Set(texts.map((text) => text.segments.join('.')));
            const defaults = defaultTexts(tree.root, resolved.tree as unknown as JsonRecord, written, new Set([...linkedPaths, ...resolved.linkedPaths]), tree.base);
            texts.push(...defaults.found);
            // Each node's texts together, in tree order: its written ones, then its defaults
            const order = new Map(defaults.nodes.map((node, index) => [node, index]));
            const rank = (segments: readonly string[]): number => order.get(segments.slice(0, holderOf(tree.root, segments).depth).join('.')) ?? order.size;
            texts.sort((a, b) => rank(a.segments) - rank(b.segments));
        }
        for (const { segments, text } of texts) {
            const { node, depth } = holderOf(tree.root, segments);
            const nodeSegments = segments.slice(0, depth);
            const values = textsAt(tree.overlays, segments);
            // buildAppOverlay holds only the components' own words, so a word spelled as the default ('Menu' in French) counts too
            const own = textsAt(componentTexts, segments);
            rows.push({
                tree: tree.tree,
                path: ['root', ...segments].join('.'),
                node: [tree.base, ...nodeSegments].join('.'),
                part: typeof node['@id'] === 'string' ? node['@id'] : (nodeSegments[nodeSegments.length - 1] ?? 'root'),
                component: node['component'] as string,
                property: segments.slice(depth).join('.'),
                base: text,
                values,
                library: own
            });
        }
        if (resolved === undefined) continue;
        for (const [code, overlay] of Object.entries(tree.overlays)) {
            const errors = validateLocaleOverlay(code, overlay as unknown as JsonObject, resolved.tree, { linkedPaths: resolved.linkedPaths, library: library.library, path: tree.base });
            for (const error of errors) {
                if (error.code !== LOCALE_PATH || error.statePath === undefined) continue;
                const path = 'root' + error.statePath.slice(tree.base.length);
                stale.push({ tree: tree.tree, language: code, path, count: strings(at(overlay, path.split('.').slice(1))) });
            }
        }
    }
    return {
        locale,
        localeSet,
        languages: [...languages].filter((code) => code !== locale).sort(),
        library: library.codes,
        trees: trees.map(({ tree, title }) => ({ tree, title })),
        rows,
        linked,
        stale
    };
}

/** What the inspector's `/node` adds for one part: the app's languages and the part's own texts in each */
export interface NodeLocale {
    /** The app's default language first, then the languages the app holds translations in */
    readonly languages: readonly string[];
    /** The app's translations of each unlinked string content property of the part, by language: `{ _text: { de: '…' } }` */
    readonly translations: Readonly<Record<string, Readonly<Record<string, string>>>>;
    /** The component's own translation of each of those properties, by language, where the text is still its default */
    readonly library: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * The inspector's view of one part's translations (docs/design/magnetic-editor-locale.md, The inspector's
 * Translations): `tree` is the part's tree (`app` or a screen's name) and `path` its state path. Only the properties
 * directly on the part are listed (`_text`, not `options.big._label`): each text the Locale view lists, and each
 * non-empty text left at its component's default, which the language check counts too. A linked text and a content
 * map are not. Pure
 */
export function nodeLocale(document: JsonRecord, body: JsonRecord, library: LocaleLibrary, tree: string, path: string): NodeLocale {
    const info = localeInfo(document, body, library, tree);
    const translations: Record<string, Record<string, string>> = {};
    const words: Record<string, Record<string, string>> = {};
    for (const row of info.rows) {
        if (row.tree !== tree || row.node !== path || row.property.includes('.')) continue;
        translations[row.property] = { ...row.values };
        words[row.property] = { ...row.library };
    }
    // The texts the part takes from its component, read from its tree as it resolves
    const found = treesOf(document, body).find((entry) => entry.tree === tree);
    if (found !== undefined && (path === found.base || path.startsWith(found.base + '.'))) {
        const composed = (isRecord(document['composed']) ? document['composed'] : {}) as unknown as DocumentComposed;
        const resolved = resolvedOf(found, library.library, composed);
        const segments = path === found.base ? [] : path.slice(found.base.length + 1).split('.');
        const node = resolved === undefined ? undefined : at(resolved.tree, segments);
        if (resolved !== undefined && isRecord(node)) {
            const componentTexts = componentTextsOf(found, resolved, library, composed);
            for (const [key, value] of Object.entries(node)) {
                if (!isTextName(key) || typeof value !== 'string' || value === '' || key in translations) continue;
                if (resolved.linkedPaths.includes(`${path}.${key}`)) continue;
                translations[key] = textsAt(found.overlays, [...segments, key]);
                words[key] = textsAt(componentTexts, [...segments, key]);
            }
        }
    }
    return { languages: [info.locale, ...info.languages], translations, library: words };
}

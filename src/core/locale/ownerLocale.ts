import { extractLinks } from '../links/index.js';
import { cloneJson, resolveNode } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { isObject } from '../resolve/merge.js';
import { screenPath } from '../route/app.js';
import type { AppDocument, JsonObject, JsonValue, Node } from '../types.js';
import { extractBaseOverlay, isContentKey } from './extractBaseOverlay.js';
import { DEFAULT_LOCALE, isLanguageCode } from './languageCode.js';

/** One text of an owner's locale: the words in the owner's apps' language, and their translations by language code */
export interface OwnerText {
    readonly source: string;
    readonly values: Readonly<Record<string, string>>;
}

/**
 * The middle layer of an app's texts (docs/design/magnetic-boards.md, Decisions): the texts of the app's owner (an org,
 * or a person for their own apps) that several of its apps show, such as "Save". The owner's languages are every app's:
 * an app of the owner offers each of them, translated or not. A text is matched by its words, since content is unkeyed
 */
export interface OwnerLocale {
    readonly languages: readonly string[];
    readonly texts: readonly OwnerText[];
}

export interface OwnerLocaleOptions {
    /**
     * The components of the document. With it the texts a node takes from its component (a table's empty text) are
     * matched too, so an owner text overrides a component's own; without it only the texts the tree writes are
     */
    library?: ComponentLibrary;
}

/** The content of one tree as written, or as it resolves against the library, without its linked properties */
function contentOf(root: Node, path: string, document: AppDocument, library: ComponentLibrary | undefined): JsonObject {
    if (library === undefined) return extractBaseOverlay(root as unknown as JsonObject, [], path);
    const resolved = resolveNode(root, library, document.composed ?? {}, { path });
    if (resolved.errors.length > 0) return extractBaseOverlay(root as unknown as JsonObject, [], path);
    const extracted = extractLinks(resolved.node, { library, instances: resolved.instances, path });
    return extractBaseOverlay(extracted.tree as unknown as JsonObject, extracted.linkedPaths, path);
}

/** The owner's translation of each content string the tree holds in `code`, as a sparse overlay; `{}` for none */
function ownerOverlay(content: JsonObject, words: ReadonlyMap<string, string>, inContent = false): JsonObject {
    const found: JsonObject = {};
    for (const [key, value] of Object.entries(content)) {
        const isContent = inContent || isContentKey(key);
        if (typeof value === 'string') {
            const translated = isContent ? words.get(value) : undefined;
            if (translated !== undefined && translated !== '') found[key] = translated;
        } else if (isObject(value)) {
            const inner = ownerOverlay(value, words, isContent);
            if (Object.keys(inner).length > 0) found[key] = inner;
        }
    }
    return found;
}

/** `under` with `over` on top: a key `over` holds wins, so the app's own translation stays nearest */
function under(base: JsonObject, over: JsonObject): JsonObject {
    const merged: JsonObject = cloneJson(base);
    for (const [key, value] of Object.entries(over)) {
        const current = merged[key];
        merged[key] = isObject(value) && isObject(current) ? under(current, value) : (cloneJson(value as JsonValue) as JsonValue);
    }
    return merged;
}

/** The overlays of one tree with the owner's beneath them, and an overlay (possibly empty) for each of the owner's languages */
function layered(locales: Readonly<Record<string, JsonObject>> | undefined, content: JsonObject, owner: OwnerLocale, base: string, codes: readonly string[]): Record<string, JsonObject> | undefined {
    const result: Record<string, JsonObject> = locales === undefined ? {} : (cloneJson(locales as unknown as JsonValue) as Record<string, JsonObject>);
    for (const code of codes) {
        const words = new Map<string, string>();
        for (const text of owner.texts) {
            const value = Object.hasOwn(text.values, code) ? text.values[code] : undefined;
            if (typeof value === 'string' && value !== '' && text.source !== '') words.set(text.source, value);
        }
        const own = ownerOverlay(content, words);
        const app = Object.hasOwn(result, code) ? result[code] : undefined;
        if (code === base) continue;
        if (app === undefined) result[code] = own;
        else result[code] = under(own, app);
    }
    return Object.keys(result).length === 0 ? undefined : result;
}

/**
 * The document an app runs with its owner's locale laid in (docs/design/magnetic-boards.md, Locale in layers): for each
 * of the owner's languages and each language the document already has, every content string of the app node and of
 * each screen whose words are an owner text's source takes the owner's translation, unless the app's own overlay
 * already translates it there. The nearer layer wins: the app's text, then the owner's, then the component's (the
 * runtime puts a component's overlay under the document's `locales`, so the owner's overrides it). Each of the owner's
 * languages becomes a language of the app, with an empty overlay when nothing of the app is translated into it; the
 * document's own language (`locale`) never gets an overlay. Pure; nothing passed in is changed
 */
export function applyOwnerLocale(document: AppDocument, owner: OwnerLocale, options: OwnerLocaleOptions = {}): AppDocument {
    const base = typeof document.locale === 'string' ? document.locale : DEFAULT_LOCALE;
    const codes = [...new Set([...owner.languages.filter(isLanguageCode), ...Object.keys(document.locales ?? {})])].filter((code) => code !== base);
    if (codes.length === 0) return document;
    const result: AppDocument = { ...document };
    const appLocales = layered(document.locales, contentOf(document.app, '$.app', document, options.library), owner, base, codes);
    if (appLocales !== undefined) result.locales = appLocales;
    if (document.screens !== undefined) {
        const screens: NonNullable<AppDocument['screens']> = {};
        for (const [name, screen] of Object.entries(document.screens)) {
            // A screen's overlays hold what only the owner gives: the languages themselves are the app node's
            const screenLocales = layered(screen.locales, contentOf(screen.root, screenPath(name), document, options.library), { languages: [], texts: owner.texts }, base, codes);
            const kept = screenLocales === undefined ? undefined : Object.fromEntries(Object.entries(screenLocales).filter(([code, overlay]) => Object.hasOwn(screen.locales ?? {}, code) || Object.keys(overlay).length > 0));
            screens[name] = kept === undefined || Object.keys(kept).length === 0 ? screen : { ...screen, locales: kept };
        }
        result.screens = screens;
    }
    return result;
}

import type { BuildError } from '../errors/index.js';
import { extractLinks } from '../links/index.js';
import { isObject } from '../resolve/merge.js';
import { screenPath } from '../route/app.js';
import { registerDocumentValidator } from '../validate/registry.js';
import type { ResolvedTree } from '../on/index.js';
import type { DocumentValidator } from '../validate/types.js';
import type { JsonObject, Node } from '../types.js';
import { baseLanguageOverlay } from './errors.js';
import { DEFAULT_LOCALE } from './languageCode.js';
import { validateLocaleOverlay } from './validateLocaleOverlay.js';

const LOCALE_VALIDATOR = 'locale';

/** Removes the properties at the linked paths: a linked property is data, not content */
function withoutLinked(tree: Node, linkedPaths: readonly string[], root: string): JsonObject {
    const copy = structuredClone(tree) as JsonObject;
    const depth = root.split('.').length;
    for (const path of linkedPaths) {
        const segments = path.split('.').slice(depth);
        const last = segments.pop();
        let holder: unknown = copy;
        for (const segment of segments) holder = isObject(holder) ? (holder as JsonObject)[segment] : undefined;
        if (last !== undefined && isObject(holder)) delete (holder as JsonObject)[last];
    }
    return copy;
}

/** The errors of the overlays of one root (the app node or a screen) against its resolved tree */
function checkRoot(
    locales: Readonly<Record<string, JsonObject>>,
    tree: ResolvedTree,
    library: Parameters<DocumentValidator>[0]['library'],
    path: string,
    baseLocale: string
): BuildError[] {
    const extracted = extractLinks(tree.node, { library, instances: tree.instances, path });
    const content = withoutLinked(extracted.tree, extracted.linkedPaths, path);
    const errors: BuildError[] = [];
    for (const [code, overlay] of Object.entries(locales)) {
        errors.push(...validateLocaleOverlay(code, overlay, content, { linkedPaths: extracted.linkedPaths, library, path, baseLocale }));
    }
    return errors;
}

/** `SUI-LOCALE-BASE` for an overlay of `locales` (at `path`) in the default language: `locale`, or `DEFAULT_LOCALE` without one */
function checkBase(locales: Readonly<Record<string, JsonObject>>, locale: unknown, path: string): BuildError[] {
    const base = typeof locale === 'string' ? locale : DEFAULT_LOCALE;
    return Object.hasOwn(locales, base) ? [baseLanguageOverlay(base, `${path}.${base}`)] : [];
}

/**
 * The `locale` plug-in validator: checks every `locales.<code>` overlay of the document against the resolved
 * application, and every `screens.<name>.locales.<code>` against that screen's resolved root (content leaves only,
 * existing paths, no linked property, each `_` leaf a content property of its component), and refuses an overlay in the
 * document's default language (`locale`, or `DEFAULT_LOCALE` when the document names none) with `SUI-LOCALE-BASE`. It does not report untranslated content, because the component overlays are not part of a document: use
 * `validateAppLocale` for `SUI-LOCALE-MISSING`
 */
export const validateDocumentLocales: DocumentValidator = (context) => {
    const { locale, locales, screens } = context.document;
    const errors: BuildError[] = [];
    const baseLocale = typeof locale === 'string' ? locale : DEFAULT_LOCALE;
    if (isObject(locales)) errors.push(...checkBase(locales as Record<string, JsonObject>, locale, '$.locales'));
    for (const [name, screen] of Object.entries(isObject(screens) ? screens : {})) {
        if (isObject(screen?.locales)) errors.push(...checkBase(screen.locales as Record<string, JsonObject>, locale, `$.screens.${name}.locales`));
    }
    if (isObject(locales)) errors.push(...checkRoot(locales as Record<string, JsonObject>, context.tree, context.library, '$.app', baseLocale));
    for (const [name, tree] of Object.entries(context.screens ?? {})) {
        const screenLocales = isObject(screens) && Object.hasOwn(screens, name) ? screens[name]?.locales : undefined;
        if (isObject(screenLocales)) errors.push(...checkRoot(screenLocales as Record<string, JsonObject>, tree, context.library, screenPath(name), baseLocale));
    }
    return errors;
};

registerDocumentValidator(LOCALE_VALIDATOR, validateDocumentLocales);

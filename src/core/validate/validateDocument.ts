import { isReported, report } from '@punyts/core';
import { buildError, isValid } from '../errors/index.js';
import { REPORT, elapsed, reportClock } from '../report.js';
import type { BuildError } from '../errors/index.js';
import { appIconNames } from '../icons/appIcons.js';
import { checkLimits } from '../limits.js';
import { checkExposes, checkFixed, EXPOSES_KEY } from '../convention/composed.js';
import { FIXED_KEY } from '../theme/suggest.js';
import { resolveNode } from '../resolve/index.js';
import type { ComponentLibrary, LibraryEntry } from '../resolve/index.js';
import { isObject } from '../resolve/merge.js';
import type { AppDocument, JsonObject, JsonValue, Node } from '../types.js';
import { checkOrderedKeys, checkRoot, checkServerUse, screenRoots } from './document.js';
import type { ResolvedTree } from '../on/index.js';
import { documentValidators } from './registry.js';
import type { CatalogSource, DocumentValidation, DocumentValidationContext, ValidateDocumentOptions } from './types.js';
import { checkTree, childRefusal } from './tree.js';

const APP_PATH = '$.app';

function isCatalog(source: ComponentLibrary | CatalogSource): source is CatalogSource {
    return Array.isArray((source as { components?: unknown }).components);
}

/** One catalog entry as the resolver reads it */
function libraryEntry(component: CatalogSource['components'][number]): LibraryEntry {
    if (component.tier === 'shape') return { tier: 'shape', shape: component.shape };
    if (component.tier === 'composed') return { tier: 'composed', tree: component.tree };
    return {
        tier: 'root',
        tag: component.tag,
        shape: component.placement === undefined ? component.shape : { ...component.shape, placement: component.placement }
    };
}

/**
 * The library the resolver and validators read, from the entries of `catalog.json`, each with its tier. The catalog
 * keeps a declared `placement` beside `shape`; it goes back into the shape, where the layout validator reads it. A
 * shape component keeps its shape and has no tag
 */
export function libraryFromCatalog(catalog: CatalogSource): ComponentLibrary {
    const library: Record<string, LibraryEntry> = {};
    for (const component of catalog.components) library[component.name] = libraryEntry(component);
    return library;
}

/** Every error carries a state path; one without a location points at the document */
function located(errors: readonly BuildError[]): BuildError[] {
    return errors.map((error) => (error.statePath === undefined ? { ...error, statePath: '$' } : error));
}

/**
 * The root of the app or of a screen renders as an element, so it takes no shape component. A composed tree may have
 * a shape at its root: where it is used, its slot decides
 */
function rootRefusal(root: Node, path: string, library: ComponentLibrary): BuildError[] {
    const refused = typeof root.component === 'string' ? childRefusal(library, root.component, undefined) : undefined;
    return refused === undefined ? [] : [refused(path)];
}

function runChecks(
    document: Record<string, JsonValue>,
    library: ComponentLibrary,
    options: ValidateDocumentOptions
): BuildError[] {
    const errors: BuildError[] = [...checkRoot(document), ...checkOrderedKeys(document)];
    if (options.mode === 'standalone' || options.mode === 'persisted') errors.push(...checkServerUse(document, options.mode));
    const app = document['app'];
    if (!isObject(app) || typeof app['component'] !== 'string') return errors;

    const composed = (isObject(document['composed']) ? document['composed'] : {}) as Record<string, Node>;
    const data = document['data'];

    const resolved = resolveNode(app as Node, library, composed);
    errors.push(...rootRefusal(resolved.node, APP_PATH, library));
    errors.push(...resolved.errors, ...checkTree(resolved.node, resolved.instances, APP_PATH, library, data, options));

    const screens: Record<string, ResolvedTree> = {};
    for (const screen of screenRoots(document)) {
        const result = resolveNode(screen.root as Node, library, composed, { path: screen.path });
        errors.push(...rootRefusal(result.node, screen.path, library));
        errors.push(...result.errors, ...checkTree(result.node, result.instances, screen.path, library, data, options));
        screens[screen.name] = { node: result.node, instances: result.instances };
    }

    const composedTrees: Record<string, ResolvedTree> = {};
    for (const [name, tree] of Object.entries(composed)) {
        if (!isObject(tree) || typeof tree['component'] !== 'string') continue;
        const path = `$.composed.${name}`;
        const own: JsonObject = { ...tree };
        delete own[EXPOSES_KEY];
        delete own[FIXED_KEY];
        // The composed names were checked with the app node's resolution above
        const result = resolveNode(own as Node, library, composed, { path, checkNames: false });
        composedTrees[name] = { node: result.node, instances: result.instances };
        errors.push(
            ...result.errors,
            ...checkTree(result.node, result.instances, path, library, data, options)
        );
        if (tree[EXPOSES_KEY] !== undefined) {
            for (const issue of checkExposes(tree[EXPOSES_KEY], own as Node, library, composed)) {
                const where = issue.path === '' ? `${path}.${EXPOSES_KEY}` : `${path}.${EXPOSES_KEY}.${issue.path}`;
                errors.push(buildError('SUI-DOC-EXPOSES', { key: issue.path === '' ? EXPOSES_KEY : issue.path, name: issue.reason, statePath: where }));
            }
        }
        if (tree[FIXED_KEY] !== undefined) {
            for (const issue of checkFixed(tree[FIXED_KEY], own as Node, library, composed)) {
                errors.push(buildError('SUI-DOC-EXPOSES', { key: issue.path === '' ? FIXED_KEY : issue.path, name: issue.reason, statePath: `${path}.${FIXED_KEY}` }));
            }
        }
    }

    const context: DocumentValidationContext = {
        document: document as unknown as AppDocument,
        library,
        tree: { node: resolved.node, instances: resolved.instances },
        screens,
        composed: composedTrees,
        ...(options.hasToken !== undefined && { hasToken: options.hasToken }),
        ...(options.functions !== undefined && { functions: options.functions })
    };
    for (const [name, validator] of documentValidators()) {
        try {
            errors.push(...validator(context));
        } catch {
            errors.push(buildError('SUI-DOC-VALIDATOR', { name, statePath: '$' }));
        }
    }
    return errors;
}

/**
 * The options with the app's own icon names accepted before the caller's `isIconName`: a name the document's `icons`
 * defines is an icon whether or not the icon set has it. Without an `isIconName` no icon name is checked
 */
function withAppIcons(document: Record<string, JsonValue>, options: ValidateDocumentOptions): ValidateDocumentOptions {
    const own = appIconNames(document['icons']);
    const isIconName = options.isIconName;
    if (own.size === 0 || isIconName === undefined) return options;
    return { ...options, isIconName: (name) => own.has(name) || isIconName(name) };
}

/** Reports a validation: whether it passed, the counts of errors and warnings, the count of each code and the duration */
function reportValidated(errors: readonly BuildError[], valid: boolean, mode: string | undefined, started: number): void {
    const codes: Record<string, number> = {};
    for (const error of errors) codes[error.code] = (codes[error.code] ?? 0) + 1;
    const warnings = errors.filter((error) => error.severity === 'warning').length;
    report(REPORT.validate, 'Document validated', { valid, ...(mode === undefined ? {} : { mode }), errors: errors.length - warnings, warnings, codes, ms: elapsed(started) });
}

/**
 * Runs every structural check on a document without a DOM and returns all errors in one pass, each with a state
 * path. `catalog` is the component library (`ComponentLibrary`) or the content of `catalog.json`.
 *
 * Order: a value that is not an object is `SUI-DOC-SHAPE`; then the closed limits (`checkLimits`), and a breach
 * returns only the limit errors, so nothing is resolved or walked. Then the root keys and their types, integer-like
 * keys in ordered maps and under `data`, the `app` and `composed` trees (every component resolves, composed cycles,
 * reserved names, merged nodes fit their shapes, `_` properties belong to their component, `<-` targets exist and
 * do not loop), and finally the registered plug-in validators (`on`, and the layout, placement, theme and locale
 * validators of epic 3), whose errors are merged. `valid` ignores warnings. Never throws
 */
export function validateDocument(
    document: unknown,
    catalog: ComponentLibrary | CatalogSource,
    options: ValidateDocumentOptions = {}
): DocumentValidation {
    const started = isReported(REPORT.validate) ? reportClock() : undefined;
    let errors: BuildError[];
    try {
        if (!isObject(document as JsonValue)) {
            errors = [buildError('SUI-DOC-SHAPE', { statePath: '$' })];
        } else {
            const limits = checkLimits(document as unknown as AppDocument);
            errors =
                limits.length > 0
                    ? limits
                    : runChecks(
                          document as Record<string, JsonValue>,
                          isCatalog(catalog) ? libraryFromCatalog(catalog) : catalog,
                          withAppIcons(document as Record<string, JsonValue>, options)
                      );
        }
    } catch {
        errors = [buildError('SUI-DOC-SHAPE', { statePath: '$' })];
    }

    const all = located(errors);
    const valid = isValid(all);
    if (started !== undefined) reportValidated(all, valid, options.mode, started);
    return { valid, errors: all };
}

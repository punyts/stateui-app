import type { AppBlueprint, PartRef } from '../blueprint/types.js';
import { isValid } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import type { AppDocument, JsonValue } from '../types.js';
import { checkSharedData, libraryFromCatalog, validateDocument } from '../validate/index.js';
import type { CatalogSource, ValidateDocumentOptions } from '../validate/index.js';
import { assembleApp } from './assembleApp.js';
import { clipRigErrors, composedRigErrors } from './rigChecks.js';
import { declaredDataPaths } from './declaredData.js';
import type { AppValidation, AppValidationError, PartSource } from './types.js';

export interface ValidateAppOptions extends ValidateDocumentOptions {
    /** The app's part name, for the errors its own parts hold; `app` when absent */
    name?: string;
}

/** The part that holds a state path of the assembled document */
function partOf(path: string, document: AppDocument, blueprint: AppBlueprint, app: PartRef, parts: PartSource): PartRef {
    const [root, name] = path.split('.').slice(1);
    if (root === 'composed') {
        // a composed name may be dotted (`universal.bpmn.task`): the longest one the path starts with
        const steps = path.split('.').slice(2);
        for (let count = steps.length; count > 0; count--) {
            const composed = steps.slice(0, count).join('.');
            if (document.composed?.[composed] === undefined) continue;
            return { kind: parts.assets !== undefined && Object.hasOwn(parts.assets, composed) ? 'assets' : 'components', name: composed };
        }
    }
    if ((root === 'theme' || root === 'themes') && document.theme !== undefined) {
        const theme = blueprint.uses?.themes?.[0];
        if (theme !== undefined) return { kind: 'themes', name: theme };
    }
    // the theme validator reports a copied theme's errors once, under its own `$.appThemes.{name}`
    if (root === 'appThemes' && name !== undefined && blueprint.uses?.themes?.includes(name) === true) return { kind: 'themes', name };
    if (root === 'data' && name !== undefined) {
        const binding = blueprint.uses?.data?.[name];
        if (binding !== undefined && 'dataset' in binding) return { kind: 'data', name: binding.dataset };
    }
    return app;
}

/**
 * The rig checks of the parts an app uses (docs/design/scene-org.md): `SUI-RIG-BONES` for a composed component with a
 * `rig` whose skins break the family, at `$.composed.{name}`, and `SUI-RIG-CLIP` for a bound dataset's clips that key
 * bones the family lacks, at `$.data.{binding}`
 */
function rigErrors(blueprint: AppBlueprint, parts: PartSource, uses: readonly PartRef[]): BuildError[] {
    const errors: BuildError[] = [];
    for (const use of uses) {
        if (use.kind !== 'components' && use.kind !== 'assets') continue;
        const found = use.kind === 'components' ? parts.components?.[use.name] : parts.assets?.[use.name];
        const part = found !== undefined && 'tree' in found ? found : undefined;
        if (part?.rig !== undefined) errors.push(...composedRigErrors(part.rig, part.tree as unknown as JsonValue, `$.composed.${use.name}`));
    }
    for (const [binding, bound] of Object.entries(blueprint.uses?.data ?? {})) {
        if (!('dataset' in bound)) continue;
        const dataset = parts.datasets?.[bound.dataset];
        if (dataset !== undefined) errors.push(...clipRigErrors(dataset.records as unknown as JsonValue, `$.data.${binding}`));
    }
    return errors;
}

/**
 * Assembles an app and checks the result with `validateDocument`, which checks the app node at `$.app` and each screen's
 * root at `$.screens.{screen}`. Each error names the part that holds it: an owner component (`$.composed.{name}`), the
 * first theme (`$.theme`, `$.themes`), a dataset (`$.data.{binding}`), a logic module (its binding and param errors),
 * or the app itself. The errors of assembling come first, then a Persisted app's bindings to shared datasets
 * (`SUI-SYNC-SHARED`, `checkSharedData`). A `$.data` link to a field the bound model declares is accepted although the
 * sample records leave it out (`declaredDataPaths`)
 */
export function validateApp(
    blueprint: AppBlueprint,
    parts: PartSource,
    catalog: ComponentLibrary | CatalogSource,
    options: ValidateAppOptions = {}
): AppValidation {
    const { name = 'app', ...documentOptions } = options;
    const library = Array.isArray((catalog as { components?: unknown }).components)
        ? libraryFromCatalog(catalog as CatalogSource)
        : (catalog as ComponentLibrary);
    const app: PartRef = { kind: 'apps', name };
    const assembled = assembleApp(blueprint, parts, { library });

    // A component assembling already reported missing is not reported again at each node that names it
    const missing = new Set(assembled.errors.flatMap((error) => (error.component === undefined ? [] : [error.component])));
    const reported = (error: BuildError): boolean => !(error.code === 'SUI-NODE-UNKNOWN' && error.component !== undefined && missing.has(error.component));

    const found: BuildError[] = [
        ...assembled.errors,
        ...checkSharedData(blueprint, documentOptions.mode),
        ...validateDocument(assembled.document, library, {
            declaredData: declaredDataPaths(blueprint, parts, assembled.document.data as JsonValue | undefined),
            ...documentOptions
        }).errors.filter(reported),
        ...rigErrors(blueprint, parts, assembled.uses)
    ];

    const errors: AppValidationError[] = found.map((error) => {
        const part = (error as AppValidationError).part ?? partOf(error.statePath ?? '$', assembled.document, blueprint, app, parts);
        return { ...error, part };
    });
    return { valid: isValid(errors), errors, document: assembled.document, uses: assembled.uses };
}

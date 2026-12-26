import { validateLayouts, validatePlacements } from '../layout/index.js';
import { validateOn } from '../on/index.js';
import { validateAppRoot, validateRoutes } from './route.js';
import { validatePaints, validateShapeLabels } from './paint.js';
import { validateConnectors } from './connectors.js';
import { validateFunctions } from './functions.js';
import { validateSceneCount } from './scenes.js';
import { validateAlikeScreens } from './alike.js';
import { validateVectorImages } from './vector.js';
import { validateSteps } from './steps.js';
import type { DocumentValidator } from './types.js';

const validators = new Map<string, DocumentValidator>();

/**
 * Registers a plug-in validator that `validateDocument` runs after its own checks, in registration order, and whose
 * errors it merges. Registering a name again replaces the earlier validator and keeps its place in the order.
 * Returns a function that removes it. The `on` validator (E2.9) is registered here under the name `on`; epic 3
 * registers `layout`, `placement`, `theme` and `locale`
 */
export function registerDocumentValidator(name: string, validator: DocumentValidator): () => void {
    validators.set(name, validator);
    return () => {
        if (validators.get(name) === validator) validators.delete(name);
    };
}

/** The registered validators with their names, in the order they run */
export function documentValidators(): [string, DocumentValidator][] {
    return [...validators.entries()];
}

registerDocumentValidator('on', (context) => [
    ...validateOn(context.tree, context.library),
    ...Object.entries(context.screens ?? {}).flatMap(([name, tree]) => validateOn(tree, context.library, { path: `$.screens.${name}`, app: context.tree }))
]);
registerDocumentValidator('layout', validateLayouts);
registerDocumentValidator('placement', validatePlacements);
registerDocumentValidator('step', validateSteps);
registerDocumentValidator('paint', validatePaints);
registerDocumentValidator('label', validateShapeLabels);
registerDocumentValidator('connectors', validateConnectors);
registerDocumentValidator('scenes', validateSceneCount);
registerDocumentValidator('alike', validateAlikeScreens);
registerDocumentValidator('vector', validateVectorImages);
// Keeps the logic validator's place in the order: the logic code registers it (core/logic/validator.ts), which the
// `@punyts/stateui-app/core` barrel and the `logic` runtime package import; the browser runtime's `core` does not hold it
registerDocumentValidator('logic', () => []);
registerDocumentValidator('functions', validateFunctions);
registerDocumentValidator('route', validateRoutes);
registerDocumentValidator('app', validateAppRoot);

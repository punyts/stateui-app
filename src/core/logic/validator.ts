import { registerDocumentValidator } from '../validate/registry.js';
import { createLogicIndex } from './documentIndex.js';
import { readLogic } from './read.js';

/**
 * Registers the `logic` document validator in the place the registry keeps for it: the document's `logic` read against
 * its tree. A module of its own so the browser runtime's `core` package validates without the logic code, which the
 * `logic` package brings (docs/design/stateui-runtime-packages.md); importing the logic barrel registers it
 */
registerDocumentValidator('logic', (context) => {
    if (context.document.logic === undefined) return [];
    const index = createLogicIndex(context.tree, context.library, undefined, { trees: context.screens ?? {} });
    return readLogic(context.document.logic, { resolve: index.resolve, explain: index.explain, linked: index.linked, commands: index.commands, ...(context.functions !== undefined && { functions: context.functions }) }).errors;
});

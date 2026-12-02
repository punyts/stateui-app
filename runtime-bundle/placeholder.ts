import type { JsonObject, Node } from '@punyts/stateui-app/core';
import type { RuntimePackage } from '@punyts/stateui-app/runtime';

/**
 * The component a node is mounted as when its runtime package did not load: a composed muted line of `core`'s `text`,
 * so its locale overlays translate it as the app's language changes. Not in the catalog: only the runtime places it
 */
const PLACEHOLDER_COMPONENT = 'packagePlaceholder';

/** The placeholder's text in the languages of the library's overlays; English is its tree's */
const TEXTS: Readonly<Record<string, string>> = {
    de: 'Dieser Teil konnte nicht geladen werden.',
    es: 'No se pudo cargar esta parte.',
    fr: "Cette partie n'a pas pu être chargée."
};

/** What a node is mounted as when its runtime package did not load */
export const PLACEHOLDER: Node = { component: PLACEHOLDER_COMPONENT };

/** `core` with the placeholder component and its overlays */
export function withPlaceholder(core: RuntimePackage): RuntimePackage {
    const overlays: Record<string, JsonObject> = {};
    for (const [code, text] of Object.entries(TEXTS)) overlays[code] = { _text: text };
    return {
        ...core,
        components: { ...core.components, [PLACEHOLDER_COMPONENT]: { tier: 'composed', tree: { component: 'text', _text: 'This part could not be loaded.', muted: true } } },
        overlays: { ...core.overlays, [PLACEHOLDER_COMPONENT]: overlays }
    };
}

/**
 * The archetypes: what an app is built as (docs/design/build-archetypes.md). An app has one; it narrows what the agent
 * is shown first (searches rank what is outside it lower) and never refuses a node, component or part
 */
export const ARCHETYPES = Object.freeze(['app', 'deck', 'document', 'workbook', 'diagram', 'game2d', 'model3d', 'game3d'] as const);

export type Archetype = (typeof ARCHETYPES)[number];

/** The value a search takes to reach every archetype */
export const ANY_ARCHETYPE = 'any';

/** An archetype, or `any` */
export type ArchetypeScope = Archetype | typeof ANY_ARCHETYPE;

/** The archetype of an app that names none */
export const DEFAULT_ARCHETYPE: Archetype = 'app';

export function isArchetype(value: unknown): value is Archetype {
    return typeof value === 'string' && (ARCHETYPES as readonly string[]).includes(value);
}

export function isArchetypeScope(value: unknown): value is ArchetypeScope {
    return value === ANY_ARCHETYPE || isArchetype(value);
}

const SHAPES = ['rect', 'ellipse', 'circle', 'line', 'path', 'polygon', 'polyline', 'drawText', 'drawImage', 'drawGroup', 'drawRepeat'];
const SCENE = ['scene3d', 'mesh', 'model', 'light', 'camera', 'label3d', 'group3d', 'repeat3d'];
const NOTATIONS = ['flowchart', 'bpmn', 'uml', 'c4', 'er', 'dataflow', 'statechart', 'network', 'floorplan', 'seating', 'electrical', 'logic', 'pid', 'lean', 'org', 'genogram', 'thinking', 'safety'];
const KITS = ['arm', 'biped', 'bird', 'chain', 'furniture', 'hand', 'mechanisms', 'outdoor', 'quadruped', 'room', 'staging'];

/** What one archetype owns: the components made for it and the prefixes of the part names (patterns, library parts) that are its own */
export interface ArchetypeOwns {
    readonly components: readonly string[];
    readonly names: readonly string[];
}

/**
 * The components and part-name prefixes each archetype owns. A component or name no archetype owns fits every one; the
 * library's business parts and shell screens are the app's
 */
export const ARCHETYPE_OWNS: Readonly<Record<Archetype, ArchetypeOwns>> = Object.freeze({
    app: { components: [], names: ['business.', 'common.', 'industry.', 'science.', 'personal.', 'universal.composed.', 'universal.screen.'] },
    deck: { components: ['slideDeck', 'slide', 'slideView', 'deckClock', 'deckNotes'], names: ['universal.slides.'] },
    document: { components: ['document', 'page', 'figure'], names: ['universal.docs.'] },
    workbook: { components: ['sheet'], names: ['universal.sheets.'] },
    diagram: { components: ['drawing', 'treeDiagram', 'connector', ...SHAPES], names: NOTATIONS.map((notation) => `universal.${notation}.`) },
    game2d: { components: ['drawing', ...SHAPES], names: [] },
    model3d: { components: SCENE, names: KITS.map((kit) => `universal.${kit}.`) },
    game3d: { components: SCENE, names: [...KITS, 'play'].map((kit) => `universal.${kit}.`) }
});

const OWNED_COMPONENTS: ReadonlySet<string> = new Set(ARCHETYPES.flatMap((archetype) => ARCHETYPE_OWNS[archetype].components));
const OWNED_NAMES: readonly string[] = ARCHETYPES.flatMap((archetype) => ARCHETYPE_OWNS[archetype].names);

/** Whether a component fits an archetype: one made for it, or one no archetype owns. `any` fits everything */
export function componentFits(scope: ArchetypeScope, component: string): boolean {
    if (scope === ANY_ARCHETYPE) return true;
    return !OWNED_COMPONENTS.has(component) || ARCHETYPE_OWNS[scope].components.includes(component);
}

/** Whether a part name (a pattern, a library part) fits an archetype: one of its own, or one no archetype owns. `any` fits everything */
export function nameFits(scope: ArchetypeScope, name: string): boolean {
    if (scope === ANY_ARCHETYPE) return true;
    const owns = (prefix: string): boolean => name.startsWith(prefix);
    return ARCHETYPE_OWNS[scope].names.some(owns) || !OWNED_NAMES.some(owns);
}

/** The items that fit first, then the others, each group in its own order; nothing is left out */
export function rankByArchetype<T>(items: readonly T[], fits: (item: T) => boolean): T[] {
    const inside: T[] = [];
    const outside: T[] = [];
    for (const item of items) (fits(item) ? inside : outside).push(item);
    return [...inside, ...outside];
}

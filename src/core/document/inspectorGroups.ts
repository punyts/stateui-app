/** The groups of a property inspector, in the order drawn */
export const INSPECTOR_GROUPS = ['values', 'text', 'settings', 'options', 'look', 'motion', 'wording', 'style'] as const;
export type InspectorGroup = (typeof INSPECTOR_GROUPS)[number];

type Entry = Readonly<Record<string, unknown>>;

const typesOf = (shape: Entry): string[] => (Array.isArray(shape['type']) ? shape['type'].filter((each): each is string => typeof each === 'string') : typeof shape['type'] === 'string' ? [shape['type']] : []);

/**
 * The group a property inspector draws a property in: a value its events write (`writtenOn`) in Values, its own wording in Wording, a
 * text (`_` first, or content) in Text, a property the component places in Look or Motion there, a lone boolean in
 * Options and anything else in Settings
 */
export function inspectorGroup(name: string, shape: Entry, groups: Entry): InspectorGroup {
    if (Array.isArray(shape['writtenOn'])) return 'values';
    if (shape['wording'] === true) return 'wording';
    if (name.startsWith('_') || shape['kind'] === 'content') return 'text';
    if (groups[name] === 'look' || groups[name] === 'motion') return groups[name];
    const types = typesOf(shape);
    return types.length === 1 && types[0] === 'boolean' ? 'options' : 'settings';
}

/**
 * Where a property inspector draws a property's field, below the inspector node: `slots`, which links its drawn
 * nodes, then the group and the field's key. A line drawn in place of the field (`replace`) sits there too, so a
 * command of one of its nodes reads that node as `.<this path>.<the node's own path>`
 */
export function inspectorFieldAt(name: string, group: InspectorGroup): string {
    return `slots.${group}.children.${inspectorFieldKey(name)}`;
}

/** The key of a property's field in its group */
export function inspectorFieldKey(name: string): string {
    return `f_${name}`;
}

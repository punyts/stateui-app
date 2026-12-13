/**
 * The diagram slots: theme roles for kinds of shape (`diagram.<slot>.<leaf>`), each with the fill, stroke and text of a
 * shape's body and the fill and stroke of its second and third tones, the parts a duotone or tritone scheme colours apart
 */
export const DIAGRAM_SLOTS = ['step', 'decision', 'event', 'data', 'actor', 'system', 'group', 'note', 'fixture', 'line'] as const;

export type DiagramSlot = (typeof DIAGRAM_SLOTS)[number];

/** The leaves of every slot */
export const DIAGRAM_LEAVES = ['fill', 'stroke', 'text', 'fill2', 'stroke2', 'fill3', 'stroke3'] as const;

/** True for a slot name */
export function isDiagramSlot(value: unknown): value is DiagramSlot {
    return typeof value === 'string' && (DIAGRAM_SLOTS as readonly string[]).includes(value);
}

const COLOR_ROLE = /^\{color\.[a-z0-9]+(?:\.[a-z0-9]+)*\}$/;

/** True for a value a `diagram` facet may give a slot: one reference to a `color.*` role */
export function isColorRoleReference(value: unknown): boolean {
    return typeof value === 'string' && COLOR_ROLE.test(value.trim());
}

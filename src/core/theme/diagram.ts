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

/**
 * The depth leaves (`diagram.depth.<leaf>`): the light and shadow on a shape's body that the `diagramDepth` paint
 * draws (transparent, the default, draws shapes flat) and the colours of the shadow and glow effects
 */
export const DIAGRAM_DEPTH = ['gloss', 'shade', 'shadow', 'glow'] as const;

/** The effects a drawing's shape may take (its `effect`): a shadow below it, a lift (a wider, softer shadow) or a glow round it */
export const DRAW_EFFECTS = ['none', 'shadow', 'lift', 'glow'] as const;

export type DrawEffect = (typeof DRAW_EFFECTS)[number];

/**
 * The paints every drawing has beside its own `paints`: `diagramDepth`, light falling on the top of a shape and
 * shadow gathering at its bottom, coloured by the theme's `diagram.depth` gloss and shade. A shape's `shading: depth`
 * lays it over every filled area, so a scheme that sets gloss and shade gives shapes depth
 */
export const DIAGRAM_PAINTS = Object.freeze({
    diagramDepth: {
        kind: 'linear',
        angle: 90,
        stops: {
            light: { offset: 0, color: '{diagram.depth.gloss}' },
            clearLight: { offset: 0.45, color: 'rgba(255, 255, 255, 0)' },
            clearDark: { offset: 0.55, color: 'rgba(0, 0, 0, 0)' },
            dark: { offset: 1, color: '{diagram.depth.shade}' }
        }
    }
});

/** The shadings a drawing's shape may take (its `shading`): flat, or the `diagramDepth` light and shadow over its filled areas */
export const DRAW_SHADINGS = ['none', 'depth'] as const;

/** Which colours a drawing's shape paints with (its `colors`): its `fill` and `stroke`, or its own `ownFill` and `ownStroke` where it gives them */
export const DRAW_COLORS = ['theme', 'own'] as const;

/** The patterns a closed shape's fill may carry over it (its `pattern`), drawn in its `patternColor` every `patternSize` units */
export const DRAW_PATTERNS = ['none', 'dots', 'stripes', 'checks', 'grid'] as const;
export type DrawPattern = (typeof DRAW_PATTERNS)[number];

const COLOR_ROLE = /^\{color\.[a-z0-9]+(?:\.[a-z0-9]+)*\}$/;

/** True for a value a `diagram` facet may give a slot: one reference to a `color.*` role */
export function isColorRoleReference(value: unknown): boolean {
    return typeof value === 'string' && COLOR_ROLE.test(value.trim());
}

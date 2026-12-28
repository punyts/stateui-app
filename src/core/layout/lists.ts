import type { FieldSpec, LayoutDefinition } from './types.js';

/** The closed list of layout types */
export const LAYOUT_TYPES = ['column', 'row', 'grid', 'region', 'adhoc', 'flow'] as const;

export type LayoutType = (typeof LAYOUT_TYPES)[number];

/** The `space.gap` tokens a `gap` setting names */
export const GAPS = ['none', 'sm', 'md', 'lg'] as const;

export const ALIGNS = ['start', 'center', 'end', 'stretch'] as const;

/** Where a row puts its children along its line when they leave room over: `between` spreads them to both ends */
export const JUSTIFIES = ['start', 'center', 'end', 'between'] as const;

/** What a row or column does with children that need more room than it has: `scroll` keeps them and scrolls */
export const OVERFLOWS = ['visible', 'scroll'] as const;

/** The container widths a `collapseBelow` setting names */
export const COLLAPSE_BELOW = ['sm', 'md', 'lg', 'xl'] as const;

/** The sides a child of a `flow` keeps clear of floats on: it starts below a figure that floats there */
export const CLEARS = ['start', 'end', 'both'] as const;

/** The axes an `adhoc` child can be centred on */
export const CENTERS = ['x', 'y', 'both'] as const;

/** The areas of a `region` layout */
export const REGIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'center'] as const;

const GAP: FieldSpec = { type: 'enum', values: GAPS };
const ALIGN: FieldSpec = { type: 'enum', values: ALIGNS };
const WRAP: FieldSpec = { type: 'boolean' };
const COUNT: FieldSpec = { type: 'integer', min: 1, max: 12 };
const COLLAPSE: FieldSpec = { type: 'enum', values: COLLAPSE_BELOW };
const GROW: FieldSpec = { type: 'number', min: 0, max: 12 };
const JUSTIFY: FieldSpec = { type: 'enum', values: JUSTIFIES };
const OVERFLOW: FieldSpec = { type: 'enum', values: OVERFLOWS };
/** How much a child of a row or column gives up when room runs short, as `grow` is how much it takes; 0 keeps its size */
const SHRINK: FieldSpec = { type: 'number', min: 0, max: 12 };
/** Where a child of a row or column comes along its line: children with a lower order come first, equal ones keep their key order */
const ORDER: FieldSpec = { type: 'integer', min: 0, max: 12 };
/** The size along the line a child of a row or column starts from before it grows or shrinks, and its bounds; on a region child, the bounds of its width (a side region sizes to its content) */
const WIDTH: FieldSpec = { type: 'size' };
/** A length on an `adhoc` area: a dimension, or a math function of dimensions that may follow the viewport */
const LENGTH: FieldSpec = { type: 'size' };
/** The height of a child of a column, row or grid: what a record view or an `adhoc` area needs, since neither has one of its own */
const HEIGHT: FieldSpec = { type: 'size' };
/**
 * Below which container width a child of a row, column or grid is left out (a filter column on a phone), or with
 * `showBelow` the width from which it is left out (the button that opens those filters on a phone)
 */
const HIDE: FieldSpec = { type: 'enum', values: COLLAPSE_BELOW };
/** The stacking order of an `adhoc` child: a higher `z` is drawn over a lower one */
const STACK: FieldSpec = { type: 'integer', min: 0, max: 999 };

/** How many newspaper columns a `flow` runs its text in */
const COLUMNS: FieldSpec = { type: 'integer', min: 1, max: 3 };

/** Each layout type with its container settings and child placement fields */
export const LAYOUTS: Readonly<Record<LayoutType, LayoutDefinition>> = {
    column: {
        settings: { gap: GAP, align: ALIGN, overflow: OVERFLOW },
        placement: { grow: GROW, shrink: SHRINK, order: ORDER, basis: WIDTH, minWidth: WIDTH, maxWidth: WIDTH, height: HEIGHT, hideBelow: HIDE, showBelow: HIDE }
    },
    row: {
        settings: { gap: GAP, align: ALIGN, justify: JUSTIFY, wrap: WRAP, overflow: OVERFLOW, collapseBelow: COLLAPSE },
        placement: { grow: GROW, shrink: SHRINK, order: ORDER, basis: WIDTH, minWidth: WIDTH, maxWidth: WIDTH, height: HEIGHT, hideBelow: HIDE, showBelow: HIDE }
    },
    grid: {
        settings: { cols: COUNT, rows: COUNT, gap: GAP, collapseBelow: COLLAPSE },
        placement: { col: COUNT, row: COUNT, span: COUNT, rowSpan: COUNT, height: HEIGHT, hideBelow: HIDE, showBelow: HIDE }
    },
    region: { settings: { gap: GAP, collapseBelow: COLLAPSE }, placement: { region: { type: 'enum', values: REGIONS }, minWidth: WIDTH, maxWidth: WIDTH } },
    adhoc: {
        settings: { clip: WRAP },
        placement: { x: LENGTH, y: LENGTH, right: LENGTH, bottom: LENGTH, width: LENGTH, height: LENGTH, maxWidth: LENGTH, maxHeight: LENGTH, z: STACK, center: { type: 'enum', values: CENTERS } }
    },
    /** Block flow, as a page of a document runs: text wraps around a child that floats (a figure with a wrap), in 1 to 3 columns */
    flow: { settings: { gap: GAP, columns: COLUMNS }, placement: { clear: { type: 'enum', values: CLEARS }, height: HEIGHT } }
};

/** True when the name is one of the layout types */
export function isLayoutType(name: unknown): name is LayoutType {
    return typeof name === 'string' && (LAYOUT_TYPES as readonly string[]).includes(name);
}

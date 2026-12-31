import { BREAKPOINTS } from '../../core/layout/breakpoints.js';
import { ALIGNS, CLEARS, COLLAPSE_BELOW, GAPS, JUSTIFIES, LAYOUTS, LAYOUT_TYPES, REGIONS } from '../../core/layout/lists.js';
import type { LayoutType } from '../../core/layout/lists.js';

/** The flex keyword each `align` value stands for */
const ALIGN_ITEMS: Readonly<Record<(typeof ALIGNS)[number], string>> = {
    start: 'flex-start',
    center: 'center',
    end: 'flex-end',
    stretch: 'stretch'
};

/** The flex keyword each `justify` value stands for */
const JUSTIFY_CONTENT: Readonly<Record<(typeof JUSTIFIES)[number], string>> = {
    start: 'flex-start',
    center: 'center',
    end: 'flex-end',
    between: 'space-between'
};

/** The rows and columns of the `region` grid, as the names of its areas */
const REGION_ROWS = [
    ['nw', 'n', 'ne'],
    ['w', 'center', 'e'],
    ['sw', 's', 'se']
] as const;

/** The layout types that stack when their container is below a breakpoint: those whose settings list `collapseBelow` */
const COLLAPSING = LAYOUT_TYPES.filter((type) => 'collapseBelow' in LAYOUTS[type].settings);

/** The container selector of a layout type, optionally narrowed by one `layout-<setting>` attribute */
function container(type: LayoutType, setting?: string, value?: string): string {
    const narrow = setting === undefined ? '' : value === undefined ? `[layout-${setting}]` : `[layout-${setting}="${value}"]`;
    return `[layout-host][layout=${type}]${narrow}`;
}

/** The selector of the elements a layout lays out: `<sui-node>` is `display: contents`, so its child is the item */
function item(type: LayoutType, attribute?: string): string {
    return `[layout=${type}] > sui-node > ${attribute === undefined ? '*' : `[${attribute}]`}`;
}

function block(selector: string, declarations: readonly string[]): string {
    return `${selector} {\n${declarations.map((line) => `    ${line};`).join('\n')}\n}`;
}

function indent(text: string): string {
    return text
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n');
}

/** The gap of a container whose layout names none, and of a layout host with no layout: siblings never touch unless asked */
export const DEFAULT_GAP = 'var(--ui-space-gap-md)';

/** `gap` maps to the `space.gap` tokens; `none` is no gap */
function gapRules(type: LayoutType): string[] {
    return GAPS.map((gap) => block(container(type, 'gap', gap), [`gap: ${gap === 'none' ? '0' : `var(--ui-space-gap-${gap})`}`]));
}

/**
 * `align` places the items across the line. In a row that wraps it also places the lines: `start` packs them at the
 * top instead of spreading them over a row taller than they are (a grid of folders in a window), and `stretch` keeps
 * the default, so the one line of a row that wraps still fills its height
 */
function alignRules(type: LayoutType): string[] {
    return ALIGNS.map((align) =>
        block(container(type, 'align', align), [`align-items: ${ALIGN_ITEMS[align]}`, ...(type === 'row' && align !== 'stretch' ? [`align-content: ${ALIGN_ITEMS[align]}`] : [])])
    );
}

function justifyRules(type: LayoutType): string[] {
    return JUSTIFIES.map((justify) => block(container(type, 'justify', justify), [`justify-content: ${JUSTIFY_CONTENT[justify]}`]));
}

/** `shrink` is a number 0 to 12 like `grow`; the sheet styles its whole values */
function shrinkRules(type: LayoutType): string[] {
    return Array.from({ length: 13 }, (_, shrink) => block(item(type, `shrink="${shrink}"`), [`flex-shrink: ${shrink}`]));
}

/** `order` is a whole number 0 to 12: where a child of a row or column comes along its line */
function orderRules(type: LayoutType): string[] {
    return Array.from({ length: 13 }, (_, order) => block(item(type, `order="${order}"`), [`order: ${order}`]));
}

/**
 * `basis`, `minWidth` and `maxWidth` on a child of a row or column: the size it starts from along the line before it
 * grows or shrinks, and the least and most width it may have, read from the attributes. A region child takes
 * `minWidth` and `maxWidth`, which bound the content width its side track takes. `maxWidth` is never more than
 * the container, as no child of a row is
 */
function sizeRules(type: LayoutType): string[] {
    const length = (name: string): string => `attr(${name} type(<length-percentage>))`;
    const rules = [
        // A row stacked by collapseBelow sets --layout-stacked-basis: a basis is a width along the row, never a height
        ...('basis' in LAYOUTS[type].placement ? [block(item(type, 'basis'), [`flex-basis: var(--layout-stacked-basis, ${length('basis')})`])] : []),
        block(item(type, 'min-width'), [`min-width: ${length('min-width')}`]),
        block(item(type, 'max-width'), [`max-width: min(${length('max-width')}, 100%)`])
    ];
    return [`@supports (min-width: attr(min-width type(<length-percentage>))) {\n${rules.map(indent).join('\n')}\n}`];
}

/**
 * `overflow: scroll`: a row keeps its children on one line at their size and scrolls sideways (it does not wrap, even
 * on a phone); a column keeps its children at their height and scrolls down inside the height it is given. A child
 * that names `shrink` still shrinks
 */
function overflowRules(type: LayoutType): string[] {
    const scroll = container(type, 'overflow', 'scroll');
    const declarations = type === 'row'
        ? ['flex-wrap: nowrap', 'overflow-x: auto', 'overscroll-behavior-x: contain']
        : ['min-height: 0', 'overflow-y: auto', 'overscroll-behavior-y: contain'];
    return [block(scroll, declarations), block(`[layout=${type}][layout-overflow="scroll"] > sui-node > :not([shrink])`, ['flex-shrink: 0'])];
}

/** `grow` is a number 0 to 12; the sheet styles its whole values */
function growRules(type: LayoutType): string[] {
    const spec = LAYOUTS[type].placement.grow;
    const max = spec?.type === 'number' ? spec.max : 0;
    return Array.from({ length: max + 1 }, (_, grow) => block(item(type, `grow="${grow}"`), [`flex-grow: ${grow}`]));
}

/**
 * In a row with a growing item (`grow` 1 or more), the growing items take the squeeze when space runs short and the
 * others keep their content width, so a label or an amount beside a growing text is never cut. A row without a
 * growing item shrinks every item, as plain flex does
 */
function rowShrinkRules(): string[] {
    const growing = '[grow]:not([grow="0"])';
    const row = `[layout=row]:has(> sui-node > ${growing})`;
    return [
        block(`${row} > sui-node > :is(:not([grow]), [grow="0"]):not([shrink])`, ['flex-shrink: 0']),
        block(`[layout=row] > sui-node > ${growing}:not([min-width])`, ['min-width: 0']),
        // An item that neither grows nor names a basis is as wide as its content. A container's width never comes from
        // its content (see the base sheet), so a panel of texts there would be drawn 0 wide, its words one letter a line:
        // it and what it holds are no containers, so a container query inside it measures a container further out. An
        // item with a basis or a minWidth keeps its set width and stays a container
        block(`[layout=row] > sui-node > :is(:not([grow]), [grow="0"]):not([basis], [min-width])`, ['--layout-contain: normal'])
    ];
}

/**
 * `height` on a child of a column, row or grid: its block size, read from the attribute. In a column it does not
 * shrink, so the height asked for is the height drawn
 */
function heightRules(type: LayoutType): string[] {
    const rules = [block(item(type, 'height'), ['block-size: attr(height type(<length-percentage>))'])];
    //a column child with a height keeps it, unless its placement gives a shrink of its own
    if (type === 'column') rules.push(block(`${item(type, 'height')}:not([shrink])`, ['flex-shrink: 0']));
    return [`@supports (block-size: attr(height type(<length-percentage>))) {
${rules.map((rule) => indent(rule)).join('\n')}
}`];
}

/** `[col="1"]` through `[col="12"]` and the other integer fields of a grid */
function gridPlacementRules(): string[] {
    const rules: string[] = [];
    const fields: readonly [string, string, (n: number) => string][] = [
        ['col', 'grid-column-start', (n) => `${n}`],
        ['row', 'grid-row-start', (n) => `${n}`],
        ['span', 'grid-column-end', (n) => `span ${n}`],
        ['row-span', 'grid-row-end', (n) => `span ${n}`]
    ];
    for (const [attribute, property, value] of fields) {
        for (let n = 1; n <= 12; n++) rules.push(block(item('grid', `${attribute}="${n}"`), [`${property}: ${value(n)}`]));
    }
    return rules;
}

/**
 * Below the `sm` breakpoint a row wraps, whether or not it names `wrap`: a phone has no room for a header of a
 * brand, links and a cart on one line, and an item that keeps its width (beside a growing one) would be cut at the
 * edge, unless it says `wrap: false` (a chat bar keeps its box and its button side by side) or `overflow: scroll`. An item is never wider
 * than its row. A row that names `collapseBelow` stacks instead, and that rule wins
 */
function rowNarrowRules(): string {
    const rules = [block(`${container('row')}:not([layout-wrap="false"], [layout-overflow="scroll"])`, ['flex-wrap: wrap']), block(item('row'), ['max-inline-size: 100%'])];
    return `@container (width < ${BREAKPOINTS.sm}px) {\n${rules.map(indent).join('\n')}\n}`;
}

/**
 * `hideBelow` leaves a child of a row, column or grid out while its container is narrower than the breakpoint, and
 * `showBelow` leaves it out from the breakpoint up, so a phone can show a button where a wide screen shows a column.
 * The query asks the container the child is laid out in
 */
function visibilityRules(type: LayoutType): string[] {
    return COLLAPSE_BELOW.flatMap((name) => [
        `@container (width < ${BREAKPOINTS[name]}px) {\n${indent(block(item(type, `hide-below="${name}"`), ['display: none']))}\n}`,
        `@container (width >= ${BREAKPOINTS[name]}px) {\n${indent(block(item(type, `show-below="${name}"`), ['display: none']))}\n}`
    ]);
}

/**
 * The container query that stacks a container as one flex column below a breakpoint. Items keep their key order
 * and the grid placement on them stops applying, because flex items ignore it. A stacked row's items drop their
 * basis, the width they start from along the row, which would otherwise become their height. It restyles the layout
 * host, whose nearest ancestor container is the component host
 */
function collapseRules(type: LayoutType): string[] {
    return COLLAPSE_BELOW.map((name) => {
        const rule = block(container(type, 'collapse-below', name), [
            'display: flex',
            'flex-direction: column',
            'flex-wrap: nowrap',
            'align-items: stretch',
            ...(type === 'row' ? ['--layout-stacked-basis: auto'] : [])
        ]);
        return `@container (width < ${BREAKPOINTS[name]}px) {\n${indent(rule)}\n}`;
    });
}

/**
 * The stylesheet every layout-capable component carries first: the component host and the `layout-host` are both
 * inline-size containers, so a layout host can query its component host and nested hosts can query theirs. The host
 * is a block-level box, because inline-size containment does not apply to an inline box. A container's own width
 * never comes from its content, so a component that must be as wide as its content (a panel floating on an `adhoc`
 * area with no `width`) is given `--layout-contain: normal`: it and what it holds are then no containers
 */
export function generateLayoutBase(): string {
    return [
        block(':host', ['display: block', 'container-type: var(--layout-contain, inline-size)']),
        // --layout-stacked-basis reaches only the items of the stacked row: each layout host inside starts without it
        block('[layout-host]', ['display: block', 'container-type: var(--layout-contain, inline-size)', '--layout-stacked-basis: initial']),
        // A layout host whose node sets no layout stacks its children as a column with the default gap. :where keeps
        // the rule at the specificity of [layout-host], so a component's own rule (an empty body hidden) still wins
        block('[layout-host]:where(:not([layout]))', ['display: flex', 'flex-direction: column', `gap: ${DEFAULT_GAP}`])
    ].join('\n');
}

/**
 * The stylesheet of one layout type, built from the closed lists. It is driven by the `layout`, `layout-<setting>`
 * and placement attributes `<sui-node>` writes and by the `--layout-<setting>` custom properties
 */
export function generateLayoutSheet(type: LayoutType): string {
    const rules: string[] = [];
    switch (type) {
        case 'column':
            rules.push(
                block(container(type), ['display: flex', 'flex-direction: column', `gap: ${DEFAULT_GAP}`]),
                ...alignRules(type),
                ...gapRules(type),
                ...growRules(type),
                ...shrinkRules(type),
                ...orderRules(type),
                ...sizeRules(type),
                ...overflowRules(type),
                // A growing item may be shorter than its content, so in a column of fixed height it takes what is left
                // and scrolls (a list, a tab's panel) instead of pushing past the column's end
                block(`[layout=column] > sui-node > [grow]:not([grow="0"])`, ['min-height: 0']),
                ...heightRules(type)
            );
            break;
        case 'row':
            rules.push(
                block(container(type), ['display: flex', 'flex-direction: row', `gap: ${DEFAULT_GAP}`]),
                block(container(type, 'wrap', ''), ['flex-wrap: wrap']),
                ...alignRules(type),
                ...justifyRules(type),
                ...gapRules(type),
                ...growRules(type),
                ...heightRules(type),
                ...rowShrinkRules(),
                ...shrinkRules(type),
                ...orderRules(type),
                ...sizeRules(type),
                ...overflowRules(type),
                rowNarrowRules()
            );
            break;
        case 'grid':
            rules.push(
                block(container(type), [
                    'display: grid',
                    'grid-template-columns: repeat(var(--layout-cols, 1), minmax(0, 1fr))',
                    'grid-template-rows: repeat(var(--layout-rows), auto)',
                    `gap: ${DEFAULT_GAP}`
                ]),
                ...gapRules(type),
                ...gridPlacementRules(),
                ...heightRules(type)
            );
            break;
        case 'region':
            rules.push(
                block(container(type), [
                    'display: grid',
                    'grid-template-columns: auto minmax(0, 1fr) auto',
                    'grid-template-rows: auto minmax(0, 1fr) auto',
                    `grid-template-areas: ${REGION_ROWS.map((row) => `"${row.join(' ')}"`).join(' ')}`,
                    `gap: ${DEFAULT_GAP}`
                ]),
                ...gapRules(type),
                ...REGIONS.map((region) => block(item(type, `region=${region}`), [`grid-area: ${region}`])),
                // a side region is as wide as its content, between its minWidth and maxWidth
                ...sizeRules(type)
            );
            break;
        case 'adhoc': {
            const fields: readonly [string, string][] = [
                ['x', 'left'],
                ['y', 'top'],
                // `right` and `bottom` hold a child to the far edges, as a panel floating in a corner is
                ['right', 'right'],
                ['bottom', 'bottom'],
                ['width', 'width'],
                ['height', 'height'],
                ['max-height', 'max-height']
            ];
            const placed = fields.map(([attribute, property]) =>
                indent(block(item(type, attribute), [`${property}: attr(${attribute} type(<length-percentage>))`]))
            );
            // And not past the area's far edge: what is left beside its offsets, or less when `maxWidth` (a panel that
            // grows with its content up to a size, as a corner holding a long name does) asks for less
            const room = 'calc(100% - attr(x type(<length-percentage>), 0px) - attr(right type(<length-percentage>), 0px))';
            placed.push(
                indent(block(item(type), [`max-width: ${room}`])),
                indent(block(item(type, 'max-width'), [`max-width: min(attr(max-width type(<length-percentage>)), ${room})`])),
                indent(block(item(type, 'center'), ['max-width: 100%'])),
                indent(block(`${item(type, 'center')}[max-width]`, ['max-width: min(attr(max-width type(<length-percentage>)), 100%)'])),
                // In a `clip` area a child keeps its own `maxWidth` whatever room is left (see below)
                indent(block(`${container(type, 'clip', '')} > sui-node > [width][max-width]`, ['max-width: attr(max-width type(<length-percentage>))']))
            );
            // `z` is the stacking order: a window a person brings to the front gets the highest
            placed.push(indent(block(item(type, 'z'), ['z-index: attr(z type(<integer>))'])));
            rules.push(
                block(container(type), ['position: relative']),
                // `clip`: what reaches past the area (a window dragged low) is cut at its edge
                block(container(type, 'clip', ''), ['overflow: clip']),
                // and a child of its own width keeps it and its place: what reaches past is cut, as a window on a desktop
                block(`${container(type, 'clip', '')} > sui-node > [width]`, ['max-width: none']),
                // A child is never wider than the area: in a small window a wide panel narrows (the height is left free,
                // as an area often has none of its own)
                block(item(type), ['position: absolute', 'box-sizing: border-box', 'max-width: 100%']),
                // With no `width` a child is as wide as its content, which a container never is (see the base sheet)
                block(`[layout=${type}] > sui-node > :not([width])`, ['--layout-contain: normal']),
                `@supports (left: attr(x type(<length-percentage>))) {\n${placed.join('\n')}\n}`,
                // `center` holds a child in the middle of the area on an axis, whatever its size, over `x` and `y`
                block(item(type, 'center="x"'), ['left: 50%', 'translate: -50% 0']),
                block(item(type, 'center="y"'), ['top: 50%', 'translate: 0 -50%']),
                block(item(type, 'center="both"'), ['left: 50%', 'top: 50%', 'translate: -50% -50%'])
            );
            break;
        }
        case 'flow': {
            // Block flow: the children stack as blocks one under another, so a child that floats (a figure with a
            // wrap) has the text of the blocks after it run around it. `flow-root` keeps a float inside the container.
            // The gap is the space above every child but the first; `columns` runs the flow in newspaper columns
            const between = (gap: string): string => (gap === 'none' ? '0' : `var(--ui-space-gap-${gap})`);
            const sides: Readonly<Record<(typeof CLEARS)[number], string>> = { start: 'inline-start', end: 'inline-end', both: 'both' };
            rules.push(
                block(container(type), ['display: flow-root']),
                block(item(type), ['margin-block: 0']),
                block(`[layout=${type}] > sui-node ~ sui-node > *`, [`margin-block-start: ${DEFAULT_GAP}`]),
                ...GAPS.map((gap) => block(`${container(type, 'gap', gap)} > sui-node ~ sui-node > *`, [`margin-block-start: ${between(gap)}`])),
                ...[2, 3].map((count) =>
                    block(container(type, 'columns', String(count)), [
                        `column-count: ${count}`,
                        'column-gap: var(--ui-space-gap-lg)',
                        'column-rule: 1px solid color-mix(in srgb, currentColor 20%, transparent)'
                    ])
                ),
                ...CLEARS.map((side) => block(item(type, `clear="${side}"`), [`clear: ${sides[side]}`])),
                ...heightRules(type)
            );
            break;
        }
    }
    if (COLLAPSING.includes(type)) rules.push(...collapseRules(type));
    if ('hideBelow' in LAYOUTS[type].placement) rules.push(...visibilityRules(type));
    return rules.join('\n');
}

/** The base sheet followed by the sheet of every layout type; the build prepends this to a layout-capable component */
export function generateLayoutSheets(): string {
    return `${[generateLayoutBase(), ...LAYOUT_TYPES.map(generateLayoutSheet)].join('\n')}\n`;
}

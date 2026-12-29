import { describe, expect, it } from 'vitest';
import { BREAKPOINTS } from '../../core/layout/breakpoints.js';
import { COLLAPSE_BELOW, GAPS, LAYOUT_TYPES, REGIONS } from '../../core/layout/lists.js';
import { generateLayoutBase, generateLayoutSheet, generateLayoutSheets } from './layoutSheet.js';

describe('BREAKPOINTS', () => {
    it('should hold the four container widths', () => {
        // Arrange and Act
        const widths = { ...BREAKPOINTS };

        // Assert
        expect(widths).toEqual({ sm: 480, md: 768, lg: 1024, xl: 1280 });
        expect(Object.keys(widths)).toEqual([...COLLAPSE_BELOW]);
    });
});

describe('generateLayoutBase', () => {
    it('should make the component host and the layout host inline-size containers', () => {
        // Arrange and Act
        const base = generateLayoutBase();

        // Assert
        expect(base).toContain(':host {\n    display: block;\n    container-type: var(--layout-contain, inline-size);\n}');
        expect(base).toContain('[layout-host] {\n    display: block;\n    container-type: var(--layout-contain, inline-size);\n}');
    });

    it('should stack the children of a layout host without a layout as a column with the default gap, at low specificity', () => {
        // Arrange and Act
        const base = generateLayoutBase();

        // Assert
        expect(base).toContain('[layout-host]:where(:not([layout])) {\n    display: flex;\n    flex-direction: column;\n    gap: var(--ui-space-gap-md);\n}');
    });
});

describe('generateLayoutSheet', () => {
    it.each(GAPS.filter((gap) => gap !== 'none'))('should map layout-gap=%s to its space.gap token', (gap) => {
        // Arrange and Act
        const sheet = generateLayoutSheet('column');

        // Assert
        expect(sheet).toContain(`[layout-host][layout=column][layout-gap="${gap}"] {\n    gap: var(--ui-space-gap-${gap});\n}`);
    });

    it.each(['column', 'row', 'grid', 'region'] as const)('should give a %s container the md gap when its layout names no gap', (type) => {
        // Arrange and Act
        const sheet = generateLayoutSheet(type);

        // Assert
        expect(sheet).toMatch(new RegExp(`\\[layout-host\\]\\[layout=${type}\\] \\{[^}]*gap: var\\(--ui-space-gap-md\\);`));
    });

    it('should map layout-gap=none to no gap', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('grid');

        // Assert
        expect(sheet).toContain('[layout-gap="none"] {\n    gap: 0;\n}');
    });

    it('should keep the items that do not grow at their width in a row with a growing item', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('row');

        // Assert
        expect(sheet).toContain(
            '[layout=row]:has(> sui-node > [grow]:not([grow="0"])) > sui-node > :is(:not([grow]), [grow="0"]):not([shrink]) {\n    flex-shrink: 0;\n}'
        );
        expect(sheet).toContain('[layout=row] > sui-node > [grow]:not([grow="0"]):not([min-width]) {\n    min-width: 0;\n}');
        expect(generateLayoutSheet('column')).not.toContain(':is(:not([grow]), [grow="0"])');
    });

    it('should take the containment off a row item sized by its content, so a panel of texts there is never 0 wide', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('row');

        // Assert
        expect(sheet).toContain('[layout=row] > sui-node > :is(:not([grow]), [grow="0"]):not([basis], [min-width]) {\n    --layout-contain: normal;\n}');
    });

    it('should place the lines of a wrapping row by align, packing them at the start for align start', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('row');

        // Assert
        expect(sheet).toContain('[layout-host][layout=row][layout-align="start"] {\n    align-items: flex-start;\n    align-content: flex-start;\n}');
        expect(sheet).toContain('[layout-host][layout=row][layout-align="stretch"] {\n    align-items: stretch;\n}');
        expect(generateLayoutSheet('column')).not.toContain('align-content');
    });

    it('should wrap a row and cap its items at the row width below the sm breakpoint', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('row');

        // Assert
        expect(sheet).toContain(
            '@container (width < 480px) {\n    [layout-host][layout=row]:not([layout-wrap="false"], [layout-overflow="scroll"]) {\n        flex-wrap: wrap;\n    }\n    [layout=row] > sui-node > * {\n        max-inline-size: 100%;\n    }\n}'
        );
        expect(sheet.indexOf('flex-wrap: wrap;\n    }\n    [layout=row]')).toBeLessThan(sheet.indexOf('[layout-collapse-below="sm"]'));
        expect(generateLayoutSheet('column')).not.toContain('max-inline-size');
    });

    it('should spread a row by justify', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('row');

        // Assert
        expect(sheet).toContain('[layout-host][layout=row][layout-justify="between"] {\n    justify-content: space-between;\n}');
        expect(sheet).toContain('[layout-host][layout=row][layout-justify="end"] {\n    justify-content: flex-end;\n}');
        expect(generateLayoutSheet('column')).not.toContain('layout-justify');
    });

    it('should shrink a child of a row or column by shrink, over the row that keeps it at its width', () => {
        // Arrange and Act
        const row = generateLayoutSheet('row');
        const column = generateLayoutSheet('column');

        // Assert
        expect(row).toContain('[layout=row] > sui-node > [shrink="0"] {\n    flex-shrink: 0;\n}');
        expect(row).toContain('[layout=row] > sui-node > [shrink="12"] {\n    flex-shrink: 12;\n}');
        expect(column).toContain('[layout=column] > sui-node > [shrink="2"] {\n    flex-shrink: 2;\n}');
        expect(column).toContain('[layout=column] > sui-node > [height]:not([shrink]) {\n        flex-shrink: 0;\n    }');
    });

    it('should put a child of a row or column in its place along the line by order', () => {
        // Arrange and Act
        const row = generateLayoutSheet('row');
        const column = generateLayoutSheet('column');

        // Assert
        expect(row).toContain('[layout=row] > sui-node > [order="0"] {\n    order: 0;\n}');
        expect(row).toContain('[layout=row] > sui-node > [order="12"] {\n    order: 12;\n}');
        expect(column).toContain('[layout=column] > sui-node > [order="3"] {\n    order: 3;\n}');
        expect(generateLayoutSheet('grid')).not.toContain('\n    order: ');
    });

    it('should size a child of a row or column by basis, minWidth and maxWidth', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('row');

        // Assert
        expect(sheet).toContain('[layout=row] > sui-node > [basis] {\n        flex-basis: attr(basis type(<length-percentage>));\n    }');
        expect(sheet).toContain('[layout=row] > sui-node > [min-width] {\n        min-width: attr(min-width type(<length-percentage>));\n    }');
        expect(sheet).toContain('[layout=row] > sui-node > [max-width] {\n        max-width: min(attr(max-width type(<length-percentage>)), 100%);\n    }');
        expect(generateLayoutSheet('column')).toContain('[layout=column] > sui-node > [min-width]');
    });

    it('should scroll a row sideways and a column down for overflow scroll, keeping the children at their size', () => {
        // Arrange and Act
        const row = generateLayoutSheet('row');
        const column = generateLayoutSheet('column');

        // Assert
        expect(row).toContain('[layout-host][layout=row][layout-overflow="scroll"] {\n    flex-wrap: nowrap;\n    overflow-x: auto;');
        expect(row).toContain('[layout=row][layout-overflow="scroll"] > sui-node > :not([shrink]) {\n    flex-shrink: 0;\n}');
        expect(column).toContain('[layout-host][layout=column][layout-overflow="scroll"] {\n    min-height: 0;\n    overflow-y: auto;');
    });

    it('should draw grid columns from --layout-cols', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('grid');

        // Assert
        expect(sheet).toContain('grid-template-columns: repeat(var(--layout-cols, 1), minmax(0, 1fr));');
    });

    it('should have a rule for col, row, span and row-span 1 through 12', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('grid');

        // Assert
        for (let n = 1; n <= 12; n++) {
            expect(sheet).toContain(`[layout=grid] > sui-node > [col="${n}"] {\n    grid-column-start: ${n};\n}`);
            expect(sheet).toContain(`[layout=grid] > sui-node > [row="${n}"] {\n    grid-row-start: ${n};\n}`);
            expect(sheet).toContain(`[layout=grid] > sui-node > [span="${n}"] {\n    grid-column-end: span ${n};\n}`);
            expect(sheet).toContain(`[layout=grid] > sui-node > [row-span="${n}"] {\n    grid-row-end: span ${n};\n}`);
        }
    });

    it.each(REGIONS)('should put region=%s in its grid area through sui-node', (region) => {
        // Arrange and Act
        const sheet = generateLayoutSheet('region');

        // Assert
        expect(sheet).toContain(`[layout=region] > sui-node > [region=${region}] {\n    grid-area: ${region};\n}`);
    });

    it('should bound a region child by its minWidth and maxWidth and give it no basis', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('region');

        // Assert
        expect(sheet).toContain('[layout=region] > sui-node > [min-width] {');
        expect(sheet).toContain('[layout=region] > sui-node > [max-width]');
        expect(sheet).not.toContain('flex-basis');
    });

    it('should name the nine areas of a region', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('region');

        // Assert
        expect(sheet).toContain('grid-template-areas: "nw n ne" "w center e" "sw s se";');
    });

    it.each(['grid', 'row', 'region'] as const)('should collapse a %s below every breakpoint with a container query on the width', (type) => {
        // Arrange and Act
        const sheet = generateLayoutSheet(type);

        // Assert
        for (const name of COLLAPSE_BELOW) {
            expect(sheet).toContain(`@container (width < ${BREAKPOINTS[name]}px) {\n    [layout-host][layout=${type}][layout-collapse-below="${name}"] {`);
        }
    });

    it.each(['column', 'adhoc'] as const)('should not collapse a %s', (type) => {
        // Arrange and Act
        const sheet = generateLayoutSheet(type);

        // Assert
        expect(sheet).not.toContain('collapse-below');
    });

    it('should use no custom property in a query condition and only semantic tokens', () => {
        // Arrange and Act
        const sheet = generateLayoutSheets();
        const conditions = [...sheet.matchAll(/@container ([^{]*)\{/g)].map((match) => match[1] ?? '');
        const tokens = [...sheet.matchAll(/var\((--ui-[a-z0-9-]+)/g)].map((match) => match[1]);

        // Assert
        // Twelve collapse queries (three types, four breakpoints), the narrow row, and two visibility queries per breakpoint for row, column and grid
        expect(conditions.length).toBe(13 + 24);
        expect(conditions.some((condition) => condition.includes('var('))).toBe(false);
        expect(tokens.length).toBeGreaterThan(0);
        expect(tokens.every((token) => /^--ui-space-gap-(sm|md|lg)$/.test(token ?? ''))).toBe(true);
        expect(sheet).not.toMatch(/--ui-(palette|scale|font)-|#[0-9a-f]{3,8}\b|rgb\(/i);
    });

    it('should position adhoc children from their attributes', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('adhoc');

        // Assert
        expect(sheet).toContain('[layout=adhoc] > sui-node > * {\n    position: absolute;\n    box-sizing: border-box;\n    max-width: 100%;\n}');
        expect(sheet).toContain('max-width: calc(100% - attr(x type(<length-percentage>), 0px) - attr(right type(<length-percentage>), 0px));');
        expect(sheet).toContain('[layout=adhoc] > sui-node > [max-width] {\n        max-width: min(attr(max-width type(<length-percentage>)), calc(100%');
        expect(sheet).toContain('max-height: attr(max-height type(<length-percentage>));');
        expect(sheet).toContain('left: attr(x type(<length-percentage>));');
        expect(sheet).toContain('[layout=adhoc] > sui-node > [x][width]:not([right]):not([center]) {\n        left: max(0px, min(attr(x type(<length-percentage>)), 100% - attr(width type(<length-percentage>))));\n        max-width: 100%;');
        expect(sheet).toContain('height: attr(height type(<length-percentage>));');
        expect(sheet).toContain('[layout=adhoc] > sui-node > [z] {\n        z-index: attr(z type(<integer>));\n    }');
        expect(sheet).toContain('[layout-host][layout=adhoc][layout-clip=""] {\n    overflow: clip;\n}');
    });

    it.each(['column', 'row', 'grid'] as const)('should size a child of a %s by its height attribute', (type) => {
        // Arrange and Act
        const sheet = generateLayoutSheet(type);

        // Assert
        expect(sheet).toContain(`[layout=${type}] > sui-node > [height] {\n        block-size: attr(height type(<length-percentage>));`);
        expect(sheet.includes('flex-shrink: 0;\n    }\n}')).toBe(type === 'column');
    });
});

describe('generateLayoutSheet for hideBelow and showBelow', () => {
    it.each(['row', 'column', 'grid'] as const)('should leave a %s child out below its hideBelow width and from its showBelow width up', (type) => {
        // Arrange and Act
        const sheet = generateLayoutSheet(type);

        // Assert
        expect(sheet).toContain(`@container (width < ${BREAKPOINTS.md}px) {\n    [layout=${type}] > sui-node > [hide-below="md"] {\n        display: none;\n    }\n}`);
        expect(sheet).toContain(`@container (width >= ${BREAKPOINTS.md}px) {\n    [layout=${type}] > sui-node > [show-below="md"] {\n        display: none;\n    }\n}`);
        expect(generateLayoutSheet('adhoc')).not.toContain('hide-below');
    });
});

describe('generateLayoutSheet for flow', () => {
    it('should run its children as blocks with the gap above each but the first, clear floats and set columns', () => {
        // Arrange and Act
        const sheet = generateLayoutSheet('flow');

        // Assert
        expect(sheet).toContain('[layout-host][layout=flow] {\n    display: flow-root;\n}');
        expect(sheet).toContain('[layout-host][layout=flow][layout-gap="lg"] > sui-node ~ sui-node > * {\n    margin-block-start: var(--ui-space-gap-lg);\n}');
        expect(sheet).toContain('[layout=flow] > sui-node > [clear="both"] {\n    clear: both;\n}');
        expect(sheet).toContain('[layout=flow] > sui-node > [clear="start"] {\n    clear: inline-start;\n}');
        expect(sheet).toContain('[layout-host][layout=flow][layout-columns="2"] {\n    column-count: 2;');
        expect(sheet).not.toContain('@container');
    });
});

describe('generateLayoutSheets', () => {
    it('should hold the base sheet and every layout type', () => {
        // Arrange and Act
        const sheet = generateLayoutSheets();

        // Assert
        expect(sheet.startsWith(generateLayoutBase())).toBe(true);
        for (const type of LAYOUT_TYPES) expect(sheet).toContain(generateLayoutSheet(type));
        expect(sheet.endsWith('\n')).toBe(true);
    });
});

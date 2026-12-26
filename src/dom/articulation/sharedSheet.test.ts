import { describe, expect, it } from 'vitest';
import { ARTICULATION_LISTS, attributeName } from '../../core/articulation/index.js';
import type { SharedName } from '../../core/articulation/index.js';
import { DEFAULT_LEAVES, cssName, toCssValue } from '../../core/theme/index.js';
import type { TokenLeaf } from '../../core/theme/index.js';
import { densityDependentLeaves, generateSharedSheet } from './sharedSheet.js';

const sheet = generateSharedSheet();

describe('generateSharedSheet', () => {
    const rules: [SharedName, string][] = (['tone', 'size', 'elevation', 'textRole'] as const).flatMap((name) =>
        ARTICULATION_LISTS[name].map((value) => [name, value] as [SharedName, string])
    );

    it.each(rules)('should have a rule for %s=%s', (name, value) => {
        // Arrange
        const selector = `:host([${attributeName(name)}=${value}]) {`;

        // Act
        const found = sheet.includes(selector);

        // Assert
        expect(found).toBe(true);
    });

    it('should map a tone to its three colours', () => {
        // Arrange and Act
        const rule = sheet.slice(sheet.indexOf(':host([tone=danger])'));

        // Assert
        expect(rule).toContain('--tone: var(--ui-color-danger-base);');
        expect(rule).toContain('--tone-soft: var(--ui-color-danger-soft);');
        expect(rule).toContain('--tone-on: var(--ui-color-danger-on);');
    });

    it('should map a category to its three colours on the host and on a data-category item, after every tone', () => {
        // Arrange and Act
        const start = sheet.indexOf(':host([category="3"]),\n[data-category="3"] {');
        const rule = sheet.slice(start, sheet.indexOf('}', start));

        // Assert
        expect(start).toBeGreaterThan(sheet.indexOf(':host([tone=info])'));
        expect(rule).toContain('--tone: var(--ui-color-data-categorical-3-base);');
        expect(rule).toContain('--tone-soft: var(--ui-color-data-categorical-3-soft);');
        expect(rule).toContain('--tone-on: var(--ui-color-data-categorical-3-on);');
    });

    it('should map a size to the control height and icon size', () => {
        // Arrange and Act
        const rule = sheet.slice(sheet.indexOf(':host([size=lg])'));

        // Assert
        expect(rule).toContain('--control-height: var(--ui-size-control-lg);');
        expect(rule).toContain('--icon-size: var(--ui-size-icon-lg);');
    });

    it('should map an elevation to its surface and shadow and a text role to four text properties', () => {
        // Arrange and Act
        const elevation = sheet.slice(sheet.indexOf(':host([elevation=raised])'));
        const role = sheet.slice(sheet.indexOf(':host([text-role=code])'));

        // Assert
        expect(elevation).toContain('--surface: var(--ui-color-surface-raised);');
        expect(elevation).toContain('--shadow: var(--ui-elevation-raised-shadow);');
        for (const part of ['family', 'size', 'weight', 'leading']) {
            expect(role).toContain(`--text-${part}: var(--ui-text-code-${part});`);
        }
    });

    it('should scale the text of a control by its size: small 7/8, medium as the token, large 9/8', () => {
        // Arrange and Act
        const scale = (size: string) => sheet.slice(sheet.indexOf(`:host([size=${size}])`)).match(/--size-text-scale: ([\d.]+);/)?.[1];

        // Assert
        expect([scale('sm'), scale('md'), scale('lg')]).toEqual(['0.875', '1', '1.125']);
    });

    it('should give pill and square corners a radius the component uses before its own, and leave rounded to it', () => {
        // Arrange and Act
        const pill = sheet.slice(sheet.indexOf(':host([corners=pill])'));
        const square = sheet.slice(sheet.indexOf(':host([corners=square])'));

        // Assert
        expect(pill).toMatch(/^:host\(\[corners=pill\]\) \{\n {4}--corner-radius: var\(--ui-radius-full\);/);
        expect(square).toMatch(/^:host\(\[corners=square\]\) \{\n {4}--corner-radius: var\(--ui-radius-none\);/);
        expect(sheet).not.toContain(':host([corners=rounded])');
    });

    it('should give a box of several lines the large radius for pill corners, and no box radius otherwise', () => {
        // Arrange and Act
        const pill = sheet.slice(sheet.indexOf(':host([corners=pill])'));

        // Assert
        expect(pill).toMatch(/^:host\(\[corners=pill\]\) \{\n {4}--corner-radius: var\(--ui-radius-full\);\n {4}--corner-radius-box: var\(--ui-radius-lg\);\n\}/);
        expect(sheet).toContain(':host {\n    --corner-radius: initial;\n    --corner-radius-box: initial;\n}');
    });

    it('should remove a hidden host from layout, over a display rule of the component sheet', () => {
        // Assert
        expect(sheet).toContain(':host([hidden]) {\n    display: none !important;\n}');
    });

    it('should have no rule for variant', () => {
        // Assert
        expect(sheet).not.toContain('variant');
    });

    it.each(ARTICULATION_LISTS.density)('should set the factor and re-declare every density-dependent token for %s', (density) => {
        // Arrange
        const start = sheet.indexOf(`:host([density=${density}]) {`);
        const rule = sheet.slice(start, sheet.indexOf('\n}', start));
        const expected = DEFAULT_LEAVES.filter((leaf) => leaf.layer === 'semantic' && leaf.value.includes('{density.factor}'));

        // Act
        const redeclared = [...rule.matchAll(/^ {4}(--ui-space-[a-z0-9-]+):/gm)].map((match) => match[1]);

        // Assert
        expect(start).toBeGreaterThanOrEqual(0);
        expect(rule).toContain(`--ui-density-factor: var(--ui-density-${density});`);
        expect(expected.length).toBeGreaterThan(0);
        expect(redeclared).toEqual(expected.map((leaf) => leaf.cssName));
        for (const leaf of expected) expect(rule).toContain(`${leaf.cssName}: ${toCssValue(leaf.value)};`);
    });

    it('should re-declare the nine inset, gap and stack tokens of the default tree', () => {
        // Arrange and Act
        const paths = densityDependentLeaves().map((leaf) => leaf.path);

        // Assert
        expect(paths).toEqual(
            ['inset', 'gap', 'stack'].flatMap((group) => ['sm', 'md', 'lg'].map((step) => `space.${group}.${step}`))
        );
    });

    it('should add a re-declaration to every density rule for a density-dependent token added to the tree', () => {
        // Arrange
        const added: TokenLeaf = {
            path: 'space.page.md',
            cssName: '--ui-space-page-md',
            layer: 'semantic',
            type: 'dimension',
            value: 'calc({scale.space.6} * {density.factor})'
        };

        // Act
        const extended = generateSharedSheet([...DEFAULT_LEAVES, added]);

        // Assert
        expect(sheet).not.toContain('--ui-space-page-md');
        expect(extended.split('--ui-space-page-md: calc(var(--ui-scale-space-6) * var(--ui-density-factor));')).toHaveLength(4);
    });

    it('should name only semantic tokens of the default tree in its var() references outside the density rules', () => {
        // Arrange
        const known = new Set(DEFAULT_LEAVES.map((leaf) => cssName(leaf.path)));
        const articulation = sheet.replace(/:host\(\[density=[a-z]+\]\) \{[^}]*\}\n/g, '');

        // Act
        const used = [...articulation.matchAll(/var\((--ui-[a-z0-9-]+)\)/g)].map((match) => match[1] as string);

        // Assert
        expect(articulation).not.toContain('density');
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((name) => !known.has(name))).toEqual([]);
        expect(used.filter((name) => /^--ui-(palette|scale|font)-/.test(name))).toEqual([]);
    });

    it('should name only default-tree tokens in the density rules, with scale steps only from the default expressions', () => {
        // Arrange
        const known = new Set(DEFAULT_LEAVES.map((leaf) => cssName(leaf.path)));
        const rules = sheet.match(/:host\(\[density=[a-z]+\]\) \{[^}]*\}/g) ?? [];

        // Act
        const used = rules.flatMap((rule) => [...rule.matchAll(/var\((--ui-[a-z0-9-]+)\)/g)].map((match) => match[1] as string));

        // Assert
        expect(rules).toHaveLength(ARTICULATION_LISTS.density.length);
        expect(used.filter((name) => !known.has(name))).toEqual([]);
        expect(used.filter((name) => /^--ui-(palette|font)-/.test(name))).toEqual([]);
    });
});

describe('focus and forced colors', () => {
    const forced = sheet.slice(sheet.indexOf('@media (forced-colors: active)'));

    it('should draw :focus-visible on the host and inside the shadow root from the focus tokens', () => {
        // Arrange
        const start = sheet.indexOf(':host(:focus-visible),\n:focus-visible {');
        const rule = sheet.slice(start, sheet.indexOf('}', start));

        // Assert
        expect(start).toBeGreaterThanOrEqual(0);
        expect(rule).toContain('outline: var(--ui-focus-width) solid var(--ui-color-focus);');
        expect(rule).toContain('outline-offset: var(--ui-focus-offset);');
    });

    it.each([
        ['--tone', 'ButtonText'],
        ['--tone-soft', 'Canvas'],
        ['--tone-on', 'CanvasText'],
        ['--surface', 'Canvas'],
        ['--shadow', 'none']
    ])('should map %s to %s under forced-colors: active', (property, value) => {
        // Arrange
        const block = forced.slice(0, forced.indexOf(':host(:focus-visible)'));

        // Assert
        expect(forced.startsWith('@media (forced-colors: active) {')).toBe(true);
        expect(block).toContain(`${property}: ${value};`);
    });

    it('should map the focus outline colour to Highlight under forced-colors: active', () => {
        // Arrange
        const focus = forced.slice(forced.indexOf(':host(:focus-visible)'));

        // Assert
        expect(focus).toContain('outline-color: Highlight;');
    });

    it('should place the forced-colors block after every tone and elevation rule and repeat their selectors', () => {
        // Assert
        expect(sheet.lastIndexOf(':host([tone=')).toBeLessThan(sheet.indexOf('@media (forced-colors: active)'));
        expect(sheet.lastIndexOf(':host([elevation=')).toBeLessThan(sheet.indexOf('@media (forced-colors: active)'));
        expect(forced).toContain(':host([tone]),\n    :host([category]),\n    [data-category],\n    :host([elevation]) {');
    });
});

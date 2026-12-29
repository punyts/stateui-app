import { describe, expect, it } from 'vitest';
import type { ComponentLibrary } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { AppDocument, Node } from '../types.js';
import { validateDocument } from '../validate/index.js';
import './documentValidator.js';

function shapeOf(file: string, source: Record<string, unknown>) {
    const result = parseShape({ summary: 'Fixture', ...source }, file);
    if (!result.shape) throw new Error(JSON.stringify(result.errors));
    return result.shape;
}

const library: ComponentLibrary = {
    panel: { tier: 'root', tag: 'x-panel', shape: shapeOf('panel.state.json', { properties: { children: { type: 'map', items: 'string', default: {} } } }) },
    button: {
        tier: 'root',
        tag: 'x-button',
        shape: shapeOf('button.state.json', { tokens: { radius: '{radius.md}' } })
    }
};

const INHERITED = 'SUI-THEME-INHERITED';

/** The errors of a document other than `SUI-THEME-INHERITED`, which its own tests check */
function others(document: AppDocument) {
    return validateDocument(document, library).errors.filter((error) => error.code !== INHERITED);
}

function check(theme: unknown, nested = true, extra: Partial<AppDocument> = {}) {
    const inner = { component: 'button', theme } as unknown as Node;
    const app = nested ? { component: 'panel', children: { a: inner } } : inner;
    return others({ app, ...extra } as AppDocument).map((error) => [error.code, error.statePath]);
}

describe('node theme overrides', () => {
    it('should accept semantic, component and referencing overrides', () => {
        // Arrange
        const theme = { color: { accent: { base: '#00aa00', soft: '{color.success.base}' } }, button: { radius: '0' } };

        // Act / Assert
        expect(check(theme)).toEqual([]);
        expect(check({ radius: { md: '{radius.lg}' } })).toEqual([]);
    });

    it('should return SUI-THEME-LAYER for a primitive override in a nested node, naming the node', () => {
        // Arrange / Act
        const errors = validateDocument(
            {
                app: { component: 'panel', children: { a: { component: 'button', theme: { palette: { blue: { 600: '#fff' } } } } } }
            } as unknown as AppDocument,
            library
        ).errors;

        // Assert
        expect(errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-THEME-LAYER', '$.app.children.a.theme.palette.blue.600']
        ]);
        expect(errors[0]?.message).toContain('"button"');
        expect(errors[0]?.message).toContain('$.app.children.a');
        expect(check({ scale: { space: { 1: '1px' } } })[0]?.[0]).toBe('SUI-THEME-LAYER');
        expect(check({ font: { family: { sans: 'serif' } } })[0]?.[0]).toBe('SUI-THEME-LAYER');
    });

    it('should return SUI-THEME-TOKEN for an unknown path and a group', () => {
        // Arrange / Act / Assert
        expect(check({ nope: { x: '1px' } })).toEqual([['SUI-THEME-TOKEN', '$.app.children.a.theme.nope.x']]);
        expect(check({ color: 'red' })).toEqual([['SUI-THEME-TOKEN', '$.app.children.a.theme.color']]);
        expect(check({ 'color.accent': { base: '#fff' } })[0]?.[0]).toBe('SUI-THEME-TOKEN');
    });

    it('should tell a dotted token key to nest, and name the nearest token of a misspelt one', () => {
        // Arrange
        const messages = (theme: unknown): string[] =>
            validateDocument({ app: { component: 'button', theme } } as unknown as AppDocument, library).errors.map((error) => error.message);

        // Act
        const dotted = messages({ 'button.radius': '0' });
        const misspelt = messages({ button: { raduis: '0' } });

        // Assert
        expect(dotted).toEqual(['Token path button.radius is not in the default tree or the component tokens; a node theme nests the steps of a token path as keys: { "button": { "radius": … } }']);
        expect(misspelt[0]).toMatch(/; nearest: button\.radius/);
    });

    it('should return SUI-THEME-VALUE for a wrong type, a number and an injected value', () => {
        // Arrange / Act / Assert
        expect(check({ color: { accent: { base: 'url(x)' } } })).toEqual([
            ['SUI-THEME-VALUE', '$.app.children.a.theme.color.accent.base']
        ]);
        expect(check({ button: { radius: 'red' } })).toEqual([['SUI-THEME-VALUE', '$.app.children.a.theme.button.radius']]);
        expect(check({ button: { radius: 4 } })).toEqual([['SUI-THEME-VALUE', '$.app.children.a.theme.button.radius']]);
        expect(check({ color: { accent: { base: '{radius.md}' } } })[0]?.[0]).toBe('SUI-THEME-VALUE');
    });

    it('should return SUI-THEME-REF for an unknown target, a wrong direction and a cycle', () => {
        // Arrange / Act / Assert
        expect(check({ color: { accent: { base: '{color.nope.base}' } } })).toEqual([
            ['SUI-THEME-REF', '$.app.children.a.theme.color.accent.base']
        ]);
        expect(check({ color: { accent: { base: '{button.radius}' } } })[0]?.[0]).toBe('SUI-THEME-REF');
        expect(check({ button: { radius: '{palette.blue.600}' } })[0]?.[0]).toBe('SUI-THEME-REF');
        const cycle = check({ color: { accent: { base: '{color.success.base}' }, success: { base: '{color.accent.base}' } } });
        expect(cycle.map((entry) => entry[0])).toEqual(['SUI-THEME-REF']);
        expect(check({ color: { accent: { base: '{color.accent.base}' } } }).map((entry) => entry[0])).toEqual(['SUI-THEME-REF']);
    });

    it('should return SUI-DOC-TYPE when theme is not an object', () => {
        // Arrange / Act / Assert
        expect(check('red')).toEqual([['SUI-DOC-TYPE', '$.app.children.a.theme']]);
        expect(check(['x'])).toEqual([['SUI-DOC-TYPE', '$.app.children.a.theme']]);
    });

    it('should check the theme of the root node and of a composed tree', () => {
        // Arrange
        const composed = { card: { component: 'button', theme: { palette: { blue: { 600: '#fff' } } } } };

        // Act
        const root = check({ nope: { x: '1px' } }, false);
        const inComposed = check({}, true, { composed } as Partial<AppDocument>);

        // Assert
        expect(root).toEqual([['SUI-THEME-TOKEN', '$.app.theme.nope.x']]);
        expect(inComposed).toEqual([['SUI-THEME-LAYER', '$.composed.card.theme.palette.blue.600']]);
    });
    it('should warn SUI-THEME-FIXED when a node fixes a surface colour but leaves the text to the theme', () => {
        // Arrange
        const fixedSurface = { color: { surface: { base: '#F3F2F1' } } };
        const fixedText = { color: { text: { base: '#242424' } } };

        // Act
        const surfaceOnly = check(fixedSurface);
        const textOnly = check(fixedText);

        // Assert
        expect(surfaceOnly).toEqual([['SUI-THEME-FIXED', '$.app.children.a.theme.color.surface.base']]);
        expect(textOnly).toEqual([['SUI-THEME-FIXED', '$.app.children.a.theme.color.text.base']]);
        expect(validateDocument({ app: { component: 'button', theme: fixedSurface } } as unknown as AppDocument, library).errors[0]?.severity).toBe('warning');
    });

    it('should accept fixed surface and text colours set together, inherited, or both by reference', () => {
        // Arrange
        const pair = { color: { surface: { base: '#131921' }, text: { base: '#FFFFFF' } } };
        const referenced = { color: { surface: { base: '{color.surface.sunken}' } } };
        const inheriting = {
            component: 'panel',
            theme: { color: { surface: { base: '#0F6CBD' }, text: { base: '#FFFFFF' } } },
            children: {
                box: { component: 'button', theme: { color: { surface: { base: '#FFFFFF' }, text: { base: '#242424' } } } },
                well: { component: 'button', theme: { color: { surface: { sunken: '#1B1A19' } } } }
            }
        } as unknown as Node;

        // Act
        const errors = others({ app: inheriting } as AppDocument);

        // Assert
        expect(check(pair)).toEqual([]);
        expect(check(referenced)).toEqual([]);
        expect(errors).toEqual([]);
    });

    it('should return SUI-THEME-CONTRAST for a fixed pair below 4.5:1, naming the leaf that sets each colour', () => {
        // Arrange
        const app = {
            component: 'panel',
            theme: { color: { surface: { base: '#0F6CBD' }, text: { base: '#FFFFFF', muted: '#FFFFFF' } } },
            children: {
                well: { component: 'button', theme: { color: { surface: { sunken: '#F7F7F7' } } } },
                label: { component: 'button', theme: { color: { text: { base: '#1B4F8A' } } } }
            }
        } as unknown as Node;

        // Act
        const errors = others({ app } as AppDocument);

        // Assert
        expect(errors.map((error) => [error.code, error.statePath, error.severity])).toEqual([
            ['SUI-THEME-CONTRAST', '$.app.children.well.theme.color.surface.sunken', 'warning'],
            ['SUI-THEME-CONTRAST', '$.app.children.well.theme.color.surface.sunken', 'warning'],
            ['SUI-THEME-CONTRAST', '$.app.children.label.theme.color.text.base', 'warning']
        ]);
        expect(errors[0]?.message).toContain('$.app.theme.color.text.base');
        expect(errors[1]?.message).toContain('$.app.theme.color.text.muted');
        expect(errors[2]?.message).toContain('$.app.theme.color.surface.base');
    });

    it('should warn SUI-THEME-INHERITED once when a bar sets its text while menus, hovers and tooltips keep the page colours', () => {
        // Arrange
        const tokens = { color: { tertiary: { base: '#131921', on: '#FFFFFF' } } };
        const bar = { color: { surface: { base: '{color.tertiary.base}' }, text: { base: '{color.tertiary.on}' } } };

        // Act
        const errors = validateDocument({ app: { component: 'button', theme: bar }, theme: { tokens } } as unknown as AppDocument, library).errors;

        // Assert
        expect(errors.map((error) => [error.code, error.statePath, error.severity])).toEqual([[INHERITED, '$.app.theme.color.text.base', 'warning']]);
        expect(errors[0]?.message).toContain('color.surface.overlay, color.neutral.soft, color.text.inverse');
        expect(errors[0]?.message).toContain('"light" mode');
    });

    it('should accept a bar that sets the colours drawn inside it, on the node or an ancestor', () => {
        // Arrange
        const tokens = { color: { tertiary: { base: '#131921', on: '#FFFFFF', soft: '#FFFFFF' } } };
        const fills = { surface: { raised: '{color.tertiary.base}', sunken: '{color.tertiary.base}', overlay: '{color.tertiary.base}' } };
        const bar = { color: { ...fills, neutral: { soft: '#3A4553' }, text: { inverse: '{color.tertiary.base}' } } };
        const app = {
            component: 'panel',
            theme: bar,
            children: { label: { component: 'button', theme: { color: { text: { base: '{color.tertiary.on}' } } } } }
        } as unknown as Node;

        // Act
        const errors = validateDocument({ app, theme: { tokens } } as unknown as AppDocument, library).errors;

        // Assert
        expect(errors).toEqual([]);
    });

    it('should accept a node whose text reads on the page colours in every mode', () => {
        // Arrange / Act
        const errors = validateDocument({ app: { component: 'button', theme: { color: { text: { base: '{color.text.muted}' } } } } } as unknown as AppDocument, library).errors;

        // Assert
        expect(errors).toEqual([]);
    });
});

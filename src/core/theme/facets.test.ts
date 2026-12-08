import { describe, expect, it } from 'vitest';
import { assembleApp } from '../assemble/index.js';
import type { PartSource } from '../assemble/index.js';
import type { AppBlueprint, ThemePart } from '../blueprint/types.js';
import { DEFAULT_TOKENS } from './defaults.js';
import { FACET_GROUPS, FACET_KINDS, facetOfPath, facetProblems, resolveTheme } from './facets.js';

const NORD: ThemePart = {
    facet: 'palette',
    tokens: { color: { accent: { base: '#5e81ac' } } },
    overlays: { dark: { kind: 'mode', tokens: { color: { surface: { base: '#2e3440' } } } } }
};
const DEEP: ThemePart = {
    facet: 'elevation',
    tokens: { elevation: { raised: '0 2px 8px #0003' } },
    overlays: { dark: { kind: 'mode', tokens: { elevation: { raised: '0 2px 8px #000a' } } } }
};
const SOFT: ThemePart = { facet: 'shape', tokens: { radius: { md: '10px' }, button: { radius: '999px' } } };

function blueprint(themes: string[]): AppBlueprint {
    return { start: 'main', app: { component: 'app' }, screens: { main: { root: { component: 'panel' } } }, uses: { themes } } as AppBlueprint;
}

describe('theme facets', () => {
    it('should give every group of the default tree to exactly one kind of facet', () => {
        // Arrange
        const groups = Object.keys(DEFAULT_TOKENS);

        // Act
        const owners = groups.map((group) => FACET_KINDS.filter((kind) => FACET_GROUPS[kind].includes(group)).length);

        // Assert
        expect(owners.every((count) => count === 1)).toBe(true);
        expect(FACET_KINDS.flatMap((kind) => FACET_GROUPS[kind]).length).toBe(groups.length);
    });

    it('should put a component radius in the shape facet and leave other component tokens to none', () => {
        // Arrange, Act, Assert
        expect(facetOfPath(['button', 'radius'])).toBe('shape');
        expect(facetOfPath(['button', 'height'])).toBeUndefined();
        expect(facetOfPath(['color', 'accent', 'base'])).toBe('palette');
    });

    it('should refuse a facet token outside its groups and an overlay kind it may not carry', () => {
        // Arrange
        const bad = { facet: 'palette', tokens: { radius: { md: '4px' } }, overlays: { reduced: { kind: 'motion', tokens: {} } } };

        // Act
        const errors = facetProblems('nord', bad);

        // Assert
        expect(errors.map((error) => `${error.code} ${error.statePath}`)).toEqual(['SUI-THEME-FACET $.tokens.radius.md', 'SUI-THEME-FACET $.overlays.reduced']);
    });

    it('should apply facets under the theme\'s own tokens and merge overlays of the same name', () => {
        // Arrange
        const theme: ThemePart = { facets: { palette: 'nord', elevation: 'deep', shape: 'soft' }, tokens: { radius: { md: '2px' } } };

        // Act
        const resolution = resolveTheme('mine', theme, { nord: NORD, deep: DEEP, soft: SOFT }, '$');

        // Assert
        expect(resolution.errors).toEqual([]);
        expect(resolution.facets).toEqual(['nord', 'soft', 'deep']);
        expect(resolution.theme.tokens).toEqual({
            color: { accent: { base: '#5e81ac' } },
            radius: { md: '2px' },
            button: { radius: '999px' },
            elevation: { raised: '0 2px 8px #0003' }
        });
        expect(resolution.theme.overlays).toEqual({
            dark: { kind: 'mode', tokens: { color: { surface: { base: '#2e3440' } }, elevation: { raised: '0 2px 8px #000a' } } }
        });
    });

    it('should keep a token the theme sets itself in every mode, over a facet\'s overlay', () => {
        // Arrange
        const ownSurface: ThemePart = { facets: { palette: 'nord', elevation: 'deep' }, tokens: { color: { surface: { base: '#ffffff' } } } };
        const ownDark: ThemePart = {
            facets: { palette: 'nord' },
            tokens: { color: { surface: { base: '#ffffff' } } },
            overlays: { dark: { kind: 'mode', tokens: { color: { surface: { base: '#000000' } } } } }
        };

        // Act
        const plain = resolveTheme('mine', ownSurface, { nord: NORD, deep: DEEP }, '$');
        const moded = resolveTheme('mine', ownDark, { nord: NORD }, '$');

        // Assert
        expect(plain.theme.overlays).toEqual({ dark: { kind: 'mode', tokens: { elevation: { raised: '0 2px 8px #000a' } } } });
        expect(moded.theme.overlays).toEqual({ dark: { kind: 'mode', tokens: { color: { surface: { base: '#000000' } } } } });
    });

    it('should refuse a facet of another kind', () => {
        // Arrange
        const theme: ThemePart = { facets: { palette: 'soft' }, tokens: {} };

        // Act
        const resolution = resolveTheme('mine', theme, { soft: SOFT }, '$');

        // Assert
        expect(resolution.errors.map((error) => `${error.code} ${error.statePath}`)).toEqual(['SUI-THEME-FACET $.facets.palette']);
    });

    it('should assemble a composed theme, use its facets, and refuse a facet listed as an app theme', () => {
        // Arrange
        const parts: PartSource = { themes: { mine: { facets: { palette: 'nord' }, tokens: {} }, nord: NORD } };

        // Act
        const composed = assembleApp(blueprint(['mine']), parts);
        const listed = assembleApp(blueprint(['nord']), parts);

        // Assert
        expect(composed.errors).toEqual([]);
        expect(composed.document.theme?.tokens).toEqual({ color: { accent: { base: '#5e81ac' } } });
        expect(composed.uses.map((part) => part.name)).toEqual(['mine', 'nord']);
        expect(listed.errors.map((error) => `${error.code} ${error.statePath}`)).toEqual(['SUI-THEME-FACET $.uses.themes.0']);
    });
});

describe('theme facets in assembly', () => {
    it('should give a missing facet to the theme that names it', () => {
        // Arrange
        const parts: PartSource = { themes: { mine: { facets: { palette: 'nrod' }, tokens: {} }, nord: NORD } };

        // Act
        const { errors } = assembleApp(blueprint(['mine']), parts);

        // Assert
        expect(errors.map((error) => `${error.code} ${error.statePath} ${error.part?.name}`)).toEqual(['SUI-USES-MISSING $.facets.palette mine']);
    });
});

import { describe, expect, it } from 'vitest';
import { assembleApp } from '../assemble/index.js';
import type { PartSource } from '../assemble/index.js';
import type { AppBlueprint, ThemePart } from '../blueprint/types.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { resolveNode } from '../resolve/index.js';
import { buildDefaults, parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import { resolveTheme } from './facets.js';
import { chooseThemed, mergePresentation, nodePresentationProblems, nodeThemedChoices, nodeSuggestedProblems, presentationProblems } from './presentation.js';
import { suggestThemed } from './suggest.js';

function shapeOf(input: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', ...input }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const FIELD = shapeOf({
    shared: { variant: { default: 'outline', values: ['soft', 'outline', 'ghost'] }, tone: {} },
    properties: {
        titlePosition: { type: 'string', values: ['auto', 'top', 'left', 'inner', 'hidden'], default: 'auto', reflect: true, themed: true, nodeOnly: ['hidden'] },
        clearable: { type: 'boolean', default: false }
    }
});
const BUTTON = shapeOf({ shared: { variant: { default: 'solid' }, corners: {} } });
const FORM = shapeOf({
    properties: { titlePosition: { type: 'string', values: ['top', 'left', 'inner', 'hidden'], default: 'top', reflect: true, themed: true, subtree: true, nodeOnly: ['hidden'] } }
});

const LIBRARY: ComponentLibrary = {
    textField: { tier: 'root', tag: 'ui-text-field', shape: FIELD },
    button: { tier: 'root', tag: 'ui-button', shape: BUTTON },
    form: { tier: 'root', tag: 'ui-form', shape: FORM },
    panel: { tier: 'root', tag: 'ui-panel', shape: shapeOf({ layout: true }) }
};

const SIDE: ThemePart = {
    facet: 'presentation',
    tokens: {},
    shared: { variant: 'soft', corners: 'pill' },
    components: { textField: { titlePosition: 'left' } },
    narrow: { components: { textField: { titlePosition: 'top' } } }
};

function blueprint(themes: string[]): AppBlueprint {
    return { start: 'main', app: { component: 'app' }, screens: { main: { root: { component: 'panel' } } }, uses: { themes } } as AppBlueprint;
}

describe('theme presentation', () => {
    it('should move a part tree\'s look values into suggested, keeping fixed paths, node-only values and other properties', () => {
        // Arrange
        const tree = {
            component: 'panel',
            children: {
                name: { component: 'textField', titlePosition: 'left', variant: 'soft', clearable: true },
                secret: { component: 'textField', titlePosition: 'hidden' },
                delete: { component: 'button', variant: 'soft' }
            }
        };

        // Act
        const split = suggestThemed(tree, LIBRARY, ['children.delete.variant']);

        // Assert
        expect(split).toEqual({
            component: 'panel',
            children: {
                name: { component: 'textField', clearable: true, suggested: { titlePosition: 'left', variant: 'soft' } },
                secret: { component: 'textField', titlePosition: 'hidden' },
                delete: { component: 'button', variant: 'soft' }
            }
        });
        expect(tree.children.name.titlePosition).toBe('left');
    });

    it('should choose a node\'s suggestion below the theme and above the shape default', () => {
        // Arrange
        const theme = mergePresentation(SIDE);
        const suggested = { titlePosition: 'inner' };

        // Act
        const underTheme = chooseThemed(FIELD, 'textField', 'titlePosition', { ancestors: [], theme, narrow: false, suggested });
        const alone = chooseThemed(FIELD, 'textField', 'titlePosition', { ancestors: [], narrow: false, suggested });

        // Assert
        expect(underTheme).toBe('left');
        expect(alone).toBe('inner');
    });

    it('should split a composed component\'s tree when it is expanded, the node\'s own values winning', () => {
        // Arrange
        const composed = { signup: { component: 'form', titlePosition: 'left', children: { email: { component: 'textField', variant: 'ghost' } } } };

        // Act
        const { node } = resolveNode({ component: 'signup', children: { email: { variant: 'soft' } } } as never, LIBRARY, composed as never);

        // Assert
        expect(node).toMatchObject({ component: 'form', suggested: { titlePosition: 'left' }, children: { email: { variant: 'soft', suggested: { variant: 'ghost' } } } });
        expect((node as Record<string, unknown>)['titlePosition']).toBeUndefined();
    });

    it('should refuse a suggestion the node\'s component does not take from a theme', () => {
        // Act
        const errors = nodeSuggestedProblems('textField', { titlePosition: 'hidden', clearable: true }, '$.app.suggested', LIBRARY);

        // Assert
        expect(errors.map((error) => error.statePath)).toEqual(['$.app.suggested.titlePosition', '$.app.suggested.clearable']);
    });

    it('should mark every shared property themed but tone and category', () => {
        // Act
        const themed = Object.entries(FIELD.properties).flatMap(([name, property]) => (property.themed === true ? [name] : []));

        // Assert
        expect(themed.sort()).toEqual(['titlePosition', 'variant']);
    });

    it('should refuse a themed property that is not a reflected enum or boolean', () => {
        // Arrange
        const input = { summary: 'Test', properties: { label: { type: 'string', default: '', themed: true }, open: { type: 'boolean', default: false, runtime: true, reflect: true, themed: true } } };

        // Act
        const errors = parseShape(input, 'bad.state.json').errors;

        // Assert
        expect(errors.map((error) => error.code)).toEqual(['SUI-BUILD-SHAPE', 'SUI-BUILD-SHAPE']);
    });

    it('should leave the defaults of themed properties out of the default state', () => {
        // Act
        const defaults = buildDefaults(FIELD);

        // Assert
        expect(defaults).toEqual({ clearable: false });
    });

    it('should keep a themed property a node leaves unset out of its resolved state', () => {
        // Act
        const resolved = resolveNode({ component: 'textField' }, LIBRARY);

        // Assert
        expect(resolved.node).toEqual({ component: 'textField', clearable: false });
    });

    it('should merge a facet presentation under the theme own', () => {
        // Arrange
        const theme: ThemePart = { facets: { presentation: 'side' }, tokens: {}, shared: { corners: 'square' }, components: { textField: { variant: 'ghost' } } };

        // Act
        const { theme: resolved, facets } = resolveTheme('app', theme, { side: SIDE }, '$');

        // Assert
        expect(facets).toEqual(['side']);
        expect(resolved.presentation).toEqual({
            shared: { variant: 'soft', corners: 'square' },
            components: { textField: { titlePosition: 'left', variant: 'ghost' } },
            narrow: { components: { textField: { titlePosition: 'top' } } }
        });
    });

    it('should leave a theme with no presentation without one', () => {
        // Act
        const merged = mergePresentation({}, undefined);

        // Assert
        expect(merged).toBeUndefined();
    });

    it('should report names and values the library does not allow, by path and never by value', () => {
        // Arrange
        const bad = { facet: 'presentation', shared: { tone: 'danger', variant: 'bold' }, components: { nothing: {}, textField: { titlePosition: 'hidden', clearable: true } }, narrow: { narrow: {} } };

        // Act
        const errors = presentationProblems('bad', bad, LIBRARY);

        // Assert
        expect(errors.map((error) => [error.statePath, error.code])).toEqual([
            ['$.shared.tone', 'SUI-THEME-PRESENTATION'],
            ['$.shared.variant', 'SUI-THEME-PRESENTATION'],
            ['$.components.nothing', 'SUI-THEME-PRESENTATION'],
            ['$.components.textField.titlePosition', 'SUI-THEME-PRESENTATION'],
            ['$.components.textField.clearable', 'SUI-THEME-PRESENTATION'],
            ['$.narrow.narrow', 'SUI-THEME-PRESENTATION']
        ]);
        expect(errors.every((error) => !error.message.includes('hidden') && !error.message.includes('bold'))).toBe(true);
    });

    it('should refuse a shared elevation, in a theme and in a node presentation, which a component setting gives instead', () => {
        // Act
        const theme = presentationProblems('lifted', { facet: 'presentation', shared: { elevation: 'raised' }, components: { button: { corners: 'pill' } } }, LIBRARY);
        const node = nodePresentationProblems('panel', { shared: { elevation: 'flat' } }, '$.app.presentation', LIBRARY);

        // Assert
        expect(theme.map((error) => [error.statePath, error.message.includes('for each component')])).toEqual([['$.shared.elevation', true]]);
        expect(node.map((error) => error.statePath)).toEqual(['$.app.presentation.shared.elevation']);
    });

    it('should refuse presentation defaults on a facet of another kind', () => {
        // Act
        const errors = presentationProblems('nord', { facet: 'palette', shared: { variant: 'soft' } }, LIBRARY);

        // Assert
        expect(errors.map((error) => error.statePath)).toEqual(['$.shared']);
    });

    it('should check a node presentation against the library', () => {
        // Act
        const errors = nodePresentationProblems('panel', { shared: { corners: 'oval' } }, '$.app.presentation', LIBRARY);

        // Assert
        expect(errors.map((error) => error.statePath)).toEqual(['$.app.presentation.shared.corners']);
    });

    it('should put the presentation in the assembled document and report the facet part', () => {
        // Arrange
        const parts: PartSource = { themes: { app: { facets: { presentation: 'side' }, tokens: {} }, side: SIDE, wrong: { facet: 'presentation', tokens: {}, shared: { corners: 'oval' } }, other: { facets: { presentation: 'wrong' }, tokens: {} } } };

        // Act
        const good = assembleApp(blueprint(['app']), parts, { library: LIBRARY });
        const bad = assembleApp(blueprint(['other']), parts, { library: LIBRARY });

        // Assert
        expect(good.errors.filter((error) => error.code.startsWith('SUI-THEME'))).toEqual([]);
        expect(good.document.theme?.presentation?.shared).toEqual({ variant: 'soft', corners: 'pill' });
        expect(good.document.appThemes?.['app']?.presentation?.components).toEqual({ textField: { titlePosition: 'left' } });
        expect(bad.errors.filter((error) => error.code.startsWith('SUI-THEME')).map((error) => [error.code, error.part?.name])).toEqual([['SUI-THEME-PRESENTATION', 'wrong']]);
    });

    it('should choose from the nearest ancestor, then the narrow, component and shared defaults, then the shape', () => {
        // Arrange
        const theme = mergePresentation(SIDE);
        const chosen = (shape: Shape, component: string, name: string, ancestors: object[], narrow: boolean): unknown => chooseThemed(shape, component, name, { ancestors, ...(theme !== undefined && { theme }), narrow });

        // Act
        const results = [
            chosen(FIELD, 'textField', 'titlePosition', [{ shared: { titlePosition: 'inner' } }], false),
            chosen(FIELD, 'textField', 'titlePosition', [], true),
            chosen(FIELD, 'textField', 'titlePosition', [], false),
            chosen(FIELD, 'textField', 'variant', [], false),
            chosen(BUTTON, 'button', 'variant', [], false),
            chosen(FIELD, 'textField', 'titlePosition', [{ shared: { titlePosition: 'hidden' } }], false),
            chosen(FIELD, 'textField', 'tone', [], false),
            chooseThemed(FIELD, 'textField', 'titlePosition', { ancestors: [], narrow: false })
        ];

        // Assert
        expect(results).toEqual(['inner', 'top', 'left', 'soft', 'soft', 'left', undefined, 'auto']);
    });

    it('should read each themed value a node leaves unset with where it comes from', () => {
        // Arrange
        const theme = { shared: { variant: 'ghost' }, components: { textField: { titlePosition: 'inner' } } };
        const form = { component: 'form', titlePosition: 'left' };
        const field = { component: 'textField', suggested: { variant: 'soft' } };
        const button = { component: 'button', corners: 'pill' };

        // Act
        const inForm = nodeThemedChoices(LIBRARY, field, [form], theme);
        const alone = nodeThemedChoices(LIBRARY, field, [], undefined);
        const own = nodeThemedChoices(LIBRARY, button, [], theme);

        // Assert
        expect(inForm).toEqual([
            { name: 'titlePosition', value: 'left', from: 'ancestor' },
            { name: 'variant', value: 'ghost', from: 'theme' }
        ]);
        expect(alone).toEqual([
            { name: 'titlePosition', value: 'auto', from: 'default' },
            { name: 'variant', value: 'soft', from: 'suggested' }
        ]);
        expect(own.map(({ name }) => name)).not.toContain('corners');
    });

    it('should pass over a shared default the component does not take', () => {
        // Act
        const chosen = chooseThemed(FIELD, 'textField', 'variant', { ancestors: [], theme: { shared: { variant: 'solid' } }, narrow: false });

        // Assert
        expect(chosen).toBe('outline');
    });
});

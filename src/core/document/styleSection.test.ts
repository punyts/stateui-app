import { styleLines, styleValue, withStyle } from './styleSection.js';

describe('styleLines', () => {
    it('should give each token the node value and the theme tokens one step from its default', () => {
        // Arrange
        const tokens = [{ path: 'button.radius', type: 'dimension', default: '{radius.md}' }, { path: 'button.gap', type: 'dimension', default: '{space.gap.sm}' }];

        // Act
        const lines = styleLines(tokens, { button: { radius: '{radius.lg}' } });

        // Assert
        expect(lines[0]).toMatchObject({ path: 'button.radius', default: '{radius.md}', own: '{radius.lg}' });
        expect(lines[0]?.choices).toContain('{radius.lg}');
        expect(lines[0]?.choices.every((choice) => choice.startsWith('{radius.'))).toBe(true);
        expect(lines[1]?.own).toBeUndefined();
    });
});

describe('withStyle', () => {
    it('should set a token in a copy, and take out a step left empty when it is cleared', () => {
        // Arrange
        const theme = { button: { radius: '{radius.lg}' } };

        // Act
        const set = withStyle(theme, 'button.gap', '{space.gap.md}');
        const cleared = withStyle(theme, 'button.radius', undefined);

        // Assert
        expect(set).toEqual({ button: { radius: '{radius.lg}', gap: '{space.gap.md}' } });
        expect(cleared).toEqual({});
        expect(theme).toEqual({ button: { radius: '{radius.lg}' } });
        expect(styleValue(set, 'button.gap')).toBe('{space.gap.md}');
    });
});

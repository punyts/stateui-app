import { describe, expect, it } from 'vitest';
import { DEFAULT_TOKENS, tokenTypeOf } from './defaults.js';
import { DIAGRAM_DEPTH, DIAGRAM_LEAVES, DIAGRAM_SLOTS, isColorRoleReference } from './diagram.js';
import { facetOfPath, facetProblems } from './facets.js';
import type { TokenTree } from './types.js';

describe('diagram slots', () => {
    it('should give every slot a fill, a stroke and a text colour that reference color roles in the default tree', () => {
        // Arrange
        const diagram = DEFAULT_TOKENS.diagram as TokenTree;

        // Assert
        expect(Object.keys(diagram)).toEqual([...DIAGRAM_SLOTS, 'depth']);
        expect(Object.keys(diagram.depth as TokenTree)).toEqual([...DIAGRAM_DEPTH]);
        for (const slot of DIAGRAM_SLOTS) {
            const leaves = diagram[slot] as TokenTree;
            expect(Object.keys(leaves), slot).toEqual([...DIAGRAM_LEAVES]);
            for (const leaf of DIAGRAM_LEAVES) expect(isColorRoleReference(leaves[leaf]), `${slot}.${leaf}`).toBe(true);
        }
        expect(tokenTypeOf('diagram.step.fill')).toBe('color');
        expect(facetOfPath(['diagram', 'step', 'fill'])).toBe('diagram');
    });

    it('should accept a diagram facet of color roles and refuse a palette primitive or a literal', () => {
        // Arrange
        const scheme = { facet: 'diagram', tokens: { diagram: { step: { fill: '{color.accent.soft}', stroke: '{color.accent.base}' } } } };
        const primitive = { facet: 'diagram', tokens: { diagram: { step: { fill: '{palette.blue.100}' }, note: { text: '#000000' } } } };
        const outside = { facet: 'diagram', tokens: { color: { accent: { base: '#000000' } } } };

        // Act
        const errors = facetProblems('scheme', primitive);

        // Assert
        expect(facetProblems('scheme', scheme)).toEqual([]);
        expect(errors.map((error) => error.statePath)).toEqual(['$.tokens.diagram.step.fill', '$.tokens.diagram.note.text']);
        expect(errors.every((error) => error.code === 'SUI-THEME-FACET')).toBe(true);
        expect(facetProblems('scheme', outside).map((error) => error.statePath)).toEqual(['$.tokens.color.accent.base', '$.tokens.color.accent.base']);
    });

    it('should let a diagram facet give depth a literal colour or a color role, and nothing else', () => {
        // Arrange
        const vivid = { facet: 'diagram', tokens: { diagram: { depth: { gloss: 'rgba(255, 255, 255, 0.5)', shade: 'rgba(0, 0, 0, 0.2)', glow: '{color.accent.base}' } } } };
        const wrong = { facet: 'diagram', tokens: { diagram: { depth: { shadow: 'bright' } } } };

        // Act
        const errors = facetProblems('scheme', wrong);

        // Assert
        expect(facetProblems('scheme', vivid)).toEqual([]);
        expect(errors.map((error) => error.statePath)).toEqual(['$.tokens.diagram.depth.shadow']);
    });
});

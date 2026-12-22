import { readBlueprint } from '../blueprint/read.js';
import { ARCHETYPES, componentFits, isArchetypeScope, nameFits, rankByArchetype } from './archetypes.js';

describe('archetypes', () => {
    it('should fit a component made for the archetype and one no archetype owns', () => {
        // Arrange
        const deck = 'deck';

        // Act
        const fits = ['slideDeck', 'button', 'scene3d'].map((component) => componentFits(deck, component));

        // Assert
        expect(fits).toEqual([true, true, false]);
    });

    it('should fit a part name by the archetype prefixes, and an owner name no archetype owns', () => {
        // Arrange
        const names = ['universal.slides.deck', 'business.invoice.invoice', 'order-form', 'universal.biped.walker'];

        // Act
        const deck = names.map((name) => nameFits('deck', name));
        const app = names.map((name) => nameFits('app', name));
        const any = names.map((name) => nameFits('any', name));

        // Assert
        expect(deck).toEqual([true, false, true, false]);
        expect(app).toEqual([false, true, true, false]);
        expect(any).toEqual([true, true, true, true]);
    });

    it('should rank what fits first and leave nothing out', () => {
        // Arrange
        const names = ['business.order.order', 'universal.sheets.editor', 'mine'];

        // Act
        const ranked = rankByArchetype(names, (name) => nameFits('workbook', name));

        // Assert
        expect(ranked).toEqual(['universal.sheets.editor', 'mine', 'business.order.order']);
    });

    it('should take any as a scope and refuse an unknown archetype on a blueprint', () => {
        // Arrange
        const blueprint = { archetype: 'poster', app: { component: 'app' }, screens: {} };

        // Act
        const read = readBlueprint(blueprint);

        // Assert
        expect(isArchetypeScope('any')).toBe(true);
        expect(ARCHETYPES).toContain('game2d');
        expect(read.errors.map((error) => error.message)).toEqual([expect.stringContaining('$.archetype')]);
    });
});

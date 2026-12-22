import { describe, expect, it } from 'vitest';
import { assetPartProblems, assetSearchWords, isTaxonomyCode } from './assetParts.js';

describe('assetPartProblems', () => {
    it('should accept an icon, a shape and an image of the closed types', () => {
        // Arrange
        const icon = { type: 'icon', taxonomy: 'ui.arrows', tags: ['back'], outline: ['M5 12h14'] };
        const shape = { type: 'shape', taxonomy: 'diagrams.bpmn.activities', tree: { component: 'drawGroup' }, exposes: [] };
        const image = { type: 'image', taxonomy: 'textures.wood', model: 'universal.media.image', records: { image: { title: 'Oak' } } };

        // Act
        const problems = [...assetPartProblems('arrow-left', icon), ...assetPartProblems('universal.bpmn.task', shape), ...assetPartProblems('universal.texture.oak', image)];

        // Assert
        expect(problems).toEqual([]);
    });

    it('should refuse an unknown type, a taxonomy outside the roots, a key of another type and an image without its record', () => {
        // Act
        const unknown = assetPartProblems('a', { type: 'font', taxonomy: 'ui' });
        const wrong = assetPartProblems('arrow', { type: 'icon', taxonomy: 'widgets.arrows', outline: ['M5 12h14'], tree: {} });
        const image = assetPartProblems('universal.texture.oak', { type: 'image', taxonomy: 'textures', model: 'universal.media.image', records: {} });

        // Assert
        expect(unknown.map((problem) => problem.path)).toEqual(['$.type']);
        expect(wrong.map((problem) => problem.path)).toEqual(['$.tree', '$.taxonomy']);
        expect(image.map((problem) => problem.path)).toEqual(['$.records.image']);
    });

    it('should refuse a prop of an unknown rig family or with malformed sockets, and a shape with a rig', () => {
        // Arrange
        const prop = { type: 'prop', taxonomy: 'people.figures', tree: { component: 'group3d' }, exposes: [] };

        // Act
        const rigged = assetPartProblems('universal.biped.figure', { ...prop, rig: 'biped' });
        const dragon = assetPartProblems('universal.dragon', { ...prop, rig: 'dragon' });
        const sockets = assetPartProblems('universal.table', { ...prop, sockets: { top: 'up' } });
        const shape = assetPartProblems('universal.box', { type: 'shape', taxonomy: 'diagrams.basic', tree: { component: 'drawGroup' }, exposes: [], rig: 'biped' });

        // Assert
        expect(rigged).toEqual([]);
        expect(dragon.map((problem) => problem.path)).toEqual(['$.rig']);
        expect(sockets.map((problem) => problem.path)).toEqual(['$.sockets']);
        expect(shape.map((problem) => problem.path)).toEqual(['$.rig']);
    });
});

describe('isTaxonomyCode', () => {
    it('should accept a root and up to three steps, and refuse other roots and deeper codes', () => {
        // Assert
        expect(isTaxonomyCode('nature.animals.birds')).toBe(true);
        expect(isTaxonomyCode('ui')).toBe(true);
        expect(isTaxonomyCode('fonts.serif')).toBe(false);
        expect(isTaxonomyCode('ui.a.b.c.d')).toBe(false);
    });
});

describe('assetSearchWords', () => {
    it("should give the name's words, title, taxonomy, tags and purposes in lower case", () => {
        // Act
        const words = assetSearchWords('universal.bpmn.userTask', { type: 'shape', taxonomy: 'diagrams.bpmn', title: 'User task', tags: ['Person'], purposes: ['a step a person does'] });

        // Assert
        expect(words).toBe('universal bpmn user task user task diagrams bpmn person a step a person does');
    });
});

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

    it('should accept a model with its textures, bounds, clips and colliders, a texture and a source asset', () => {
        // Arrange
        const glb = { type: 'model/gltf-binary', codec: '', size: 12, segments: { s0: { at: 0, bytes: { '@bytes': 'ab12', size: 12 } } } };
        const colliders = [
            { shape: 'box', center: [0, 1, 0], size: [2, 2, 6], rotation: [0, 0, 0, 1] },
            { shape: 'sphere', center: [0, 0, 0], radius: 1, trigger: true },
            { shape: 'mesh', mesh: 'Wagon_Collider' }
        ];
        const model = { type: 'model', taxonomy: 'places.buildings', title: 'Wagon', tags: ['wagon'], purposes: ['a wagon'], file: glb, textures: { 'Atlas_01.png': 'synty.darkFantasy.atlas01' }, bounds: [2.69, 1.89, 6.38], clips: ['Take 001'], colliders, source: 'POLYGON Dark Fantasy 1.4.1' };
        const texture = { type: 'texture', taxonomy: 'textures.atlas', title: 'Atlas 01', file: { ...glb, type: 'image/png', width: 2048, height: 2048 } };
        const source = { type: 'source', taxonomy: 'scenes.demo', title: 'Crypt', file: { ...glb, type: 'application/octet-stream' }, path: 'Assets/Synty/PolygonDarkFantasy/Scenes/Demo_Crypt_01.unity', format: 'unity', source: 'POLYGON Dark Fantasy, Unity' };

        // Act
        const problems = [...assetPartProblems('synty.darkFantasy.wagon', model), ...assetPartProblems('synty.darkFantasy.atlas01', texture), ...assetPartProblems('synty.darkFantasy.crypt', source)];

        // Assert
        expect(problems).toEqual([]);
    });

    it('should refuse a model or texture without a media record of its type, textures that name no asset, bad colliders, and a source without its path and format', () => {
        // Arrange
        const glb = { type: 'model/gltf-binary', codec: '', size: 4, segments: { s0: { at: 0, bytes: 'Z2xURg' } } };

        // Act
        const noFile = assetPartProblems('a', { type: 'model', taxonomy: 'places', file: { type: 'model/gltf-binary' } });
        const wrongType = assetPartProblems('a', { type: 'model', taxonomy: 'places', file: { ...glb, type: 'image/png' } });
        const textures = assetPartProblems('a', { type: 'model', taxonomy: 'places', file: glb, textures: { 'a.png': 3 }, bounds: [1, 2], colliders: [{ shape: 'cone' }] });
        const unsized = assetPartProblems('a', { type: 'texture', taxonomy: 'textures', file: { ...glb, type: 'image/jpeg' } });
        const gif = assetPartProblems('a', { type: 'texture', taxonomy: 'textures', file: { ...glb, type: 'image/gif', width: 1, height: 1 } });
        const source = assetPartProblems('a', { type: 'source', taxonomy: 'scenes', file: 'bytes', path: '', format: 'FBX' });

        // Assert
        expect(noFile.map((problem) => problem.path)).toEqual(['$.file']);
        expect(wrongType.map((problem) => problem.path)).toEqual(['$.file.type']);
        expect(textures.map((problem) => problem.path)).toEqual(['$.textures.a.png', '$.bounds', '$.colliders.0']);
        expect(unsized.map((problem) => problem.path)).toEqual(['$.file']);
        expect(gif.map((problem) => problem.path)).toEqual(['$.file.type']);
        expect(source.map((problem) => problem.path)).toEqual(['$.file', '$.path', '$.format']);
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

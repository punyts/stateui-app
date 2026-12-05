import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../types.js';
import { bundlePartProblems, bundleParts, readBundle } from './bundle.js';

const BUNDLE: JsonObject = {
    title: 'Orders',
    summary: 'Customer orders with their items',
    sources: ['Silverston, The Data Model Resource Book'],
    fits: { form: ['enterprise'] },
    parts: { models: ['business.order.order', 'business.order.item'], data: ['business.order.orders'] }
};

describe('readBundle', () => {
    it('should read a bundle with its parts by kind', () => {
        // Act
        const result = readBundle(structuredClone(BUNDLE));

        // Assert
        expect(result.errors).toEqual([]);
        expect(bundleParts(result.bundle as never)).toEqual([
            { kind: 'models', name: 'business.order.order' },
            { kind: 'models', name: 'business.order.item' },
            { kind: 'data', name: 'business.order.orders' }
        ]);
    });

    it('should refuse an unknown kind, a nested bundle, bad fits and a missing title', () => {
        // Arrange
        const json: JsonObject = { ...BUNDLE, title: '', fits: { size: ['large'] }, parts: { models: ['business.order.order'], widgets: ['a'], bundles: ['business.party.bundle'] } };

        // Act
        const result = readBundle(json);

        // Assert
        expect(result.bundle).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-BUNDLE-SHAPE', 'SUI-BUNDLE-SHAPE', 'SUI-BUNDLE-SHAPE', 'SUI-BUNDLE-SHAPE']);
        expect(result.errors.map((error) => error.message)).toEqual([
            'Bundle at $.title is not valid: needs a non-empty string',
            'Bundle at $.fits.size is not valid: unknown key "size" (the keys are form, field, jurisdiction)',
            'Bundle at $.parts.widgets is not valid: unknown part kind "widgets" (the kinds are apps, themes, logic, models, references, lenses, data, components, patterns)',
            'Bundle at $.parts.bundles is not valid: a bundle never names a bundle'
        ]);
    });
});

describe('bundlePartProblems', () => {
    it('should report each named part the owner lacks', () => {
        // Arrange
        const bundle = readBundle(structuredClone(BUNDLE)).bundle as never;
        const owned = new Set(['models/business.order.order', 'data/business.order.orders']);

        // Act
        const problems = bundlePartProblems(bundle, (kind, name) => owned.has(`${kind}/${name}`));

        // Assert
        expect(problems.map((problem) => [problem.code, problem.message])).toEqual([
            ['SUI-BUNDLE-PART', 'Bundle at $.parts.models names "business.order.item", which the owner has no part of in models']
        ]);
    });
});

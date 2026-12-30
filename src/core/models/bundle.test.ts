import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../types.js';
import { bundlePartProblems, bundleParts, isTakeable, mayTake, readBundle } from './bundle.js';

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
            'Bundle at $.parts.widgets is not valid: unknown part kind "widgets" (the kinds are apps, themes, logic, models, references, lenses, data, components, patterns, assets, prompts)',
            'Bundle at $.parts.bundles is not valid: a bundle never names a bundle'
        ]);
    });
});

describe('bundle terms', () => {
    it('should read a free pack with its credit, and a lease and a sale with their prices', () => {
        // Arrange
        const free: JsonObject = { ...BUNDLE, terms: { licence: 'free', credit: 'Tabler Icons, MIT' } };
        const lease: JsonObject = { ...BUNDLE, parts: { models: ['business.order.order'] }, terms: { licence: 'lease', price: { amount: 500, currency: 'USD', period: 'month' } } };
        const sale: JsonObject = { ...BUNDLE, terms: { licence: 'sale', credit: 'Ours', price: { amount: 2000, currency: 'EUR' } } };

        // Act
        const results = [free, lease, sale].map((json) => readBundle(json));

        // Assert
        expect(results.map((result) => result.errors)).toEqual([[], [], []]);
        expect(results.map((result) => isTakeable(result.bundle as never))).toEqual([true, false, false]);
        expect(isTakeable({})).toBe(true);
    });

    it('should refuse an unknown licence, a price on a free pack, a lease with no period and an empty credit', () => {
        // Arrange
        const jsons: JsonObject[] = [
            { ...BUNDLE, terms: { licence: 'gift' } },
            { ...BUNDLE, terms: { licence: 'free', price: { amount: 1, currency: 'USD' } } },
            { ...BUNDLE, parts: { models: ['business.order.order'] }, terms: { licence: 'lease', credit: '', price: { amount: 1.5, currency: 'usd' } } }
        ];

        // Act
        const messages = jsons.map((json) => readBundle(json).errors.map((error) => error.message));

        // Assert
        expect(messages).toEqual([
            ['Bundle at $.terms.licence is not valid: must be one of free, sale, lease'],
            ['Bundle at $.terms.price is not valid: a free pack has no price'],
            [
                'Bundle at $.terms.credit is not valid: needs a non-empty string',
                "Bundle at $.terms.price.amount is not valid: must be a whole number above 0, in the currency's minor unit",
                'Bundle at $.terms.price.currency is not valid: must be an ISO 4217 code such as USD',
                'Bundle at $.terms.price.period is not valid: a lease needs a period: month or year'
            ]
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

describe('sold and leased packs', () => {
    it('should let an owner take a pack it bought, and link a pack it leases but never copy it', () => {
        // Arrange
        const sale = { licence: 'sale' as const, price: { amount: 900, currency: 'USD' } };
        const lease = { licence: 'lease' as const, price: { amount: 300, currency: 'USD', period: 'month' as const } };

        // Act
        const answers = [
            mayTake(undefined, 'copy', undefined),
            mayTake({ licence: 'free' }, 'copy', undefined),
            mayTake(sale, 'copy', undefined),
            mayTake(sale, 'copy', 'sale'),
            mayTake(sale, 'link', 'lease'),
            mayTake(lease, 'link', 'lease'),
            mayTake(lease, 'copy', 'lease'),
            mayTake(lease, 'link', 'sale')
        ];

        // Assert
        expect(answers).toEqual([true, true, false, true, false, true, false, false]);
    });

    it('should refuse a leased pack that holds datasets', () => {
        // Arrange
        const json: JsonObject = { ...BUNDLE, terms: { licence: 'lease', price: { amount: 300, currency: 'USD', period: 'month' } } };

        // Act
        const result = readBundle(json);

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual(['Bundle at $.parts.data is not valid: a leased pack holds no datasets: they are copied when taken, and a lease is linked']);
    });
});

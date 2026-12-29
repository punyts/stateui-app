import { describe, expect, it } from 'vitest';
import type { AppBlueprint } from '../blueprint/types.js';
import type { BuildError } from '../errors/index.js';
import { createLogicEngine } from '../logic/engine.js';
import type { LogicDocument, LogicHost, LogicWrite } from '../logic/types.js';
import { cloneJson, isObject } from '../resolve/merge.js';
import type { AppDocument, JsonObject, JsonValue, Node } from '../types.js';
import { validateDocument } from '../validate/index.js';
import { STORE_APP, STORE_LIBRARY, STORE_PARTS } from './fixtures/storeApp.js';
import { assembleApp, declaredDataPaths, nearestNames, validateApp } from './index.js';
import type { PartSource } from './index.js';

function copy<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function codesAndPaths(errors: readonly BuildError[]): string[] {
    return errors.map((error) => `${error.code} ${error.statePath ?? ''}`);
}

function walk(state: JsonValue, path: string): JsonValue | undefined {
    let current: JsonValue | undefined = state;
    for (const step of path.slice(2).split('.')) {
        if (!isObject(current)) return undefined;
        current = current[step];
    }
    return current;
}

/** Runs an assembled document's logic over its own state and writes the bag, as a person adding lines would */
function fillBag(document: AppDocument, bag: JsonObject): JsonObject {
    const state = cloneJson({ app: document.app, data: document.data ?? {} } as unknown as JsonValue) as JsonObject;
    const apply = (write: LogicWrite): void => {
        const steps = write.path.slice(2).split('.');
        let current = state;
        for (const step of steps.slice(0, -1)) {
            if (!isObject(current[step])) current[step] = {};
            current = current[step] as JsonObject;
        }
        current[steps[steps.length - 1] as string] = cloneJson(write.value as JsonValue);
    };
    const host: LogicHost = { get: (path) => walk(state, path), commit: (writes) => writes.forEach(apply), failed: () => undefined };
    const engine = createLogicEngine(document.logic as unknown as LogicDocument, host);
    apply({ path: '$.data.bag', value: bag });
    engine.changes([{ path: '$.data.bag', value: bag, previous: {} }]);
    return walk(state, '$.data.totals') as JsonObject;
}

const LINES = Object.freeze({ l1: Object.freeze({ product: 'p1', qty: 2, line: 60 }), l2: Object.freeze({ product: 'p2', qty: 1, line: 90 }) }) as unknown as JsonObject;

describe('assembleApp', () => {
    it('should build the store document from its parts with no errors', () => {
        const { document, errors } = assembleApp(STORE_APP, STORE_PARTS);

        expect(errors).toEqual([]);
        expect(document.app).toEqual(STORE_APP.app);
        expect(Object.keys(document.screens ?? {})).toEqual(['home', 'product']);
        expect(document.start).toBe('home');
        expect(document.screens?.['product']?.params).toEqual({ id: { type: 'string', required: true } });
        expect(document.theme).toEqual({ tokens: { color: { brand: '#204080' } } });
        expect(document.themes).toEqual({ dark: { kind: 'mode', tokens: { color: { brand: '#8090c0' } } } });
        expect(document.data).toEqual({
            products: { p1: { name: 'Lamp', price: 30 }, p2: { name: 'Chair', price: 90 } },
            bag: {},
            totals: { net: 0, gross: 0, currency: 'USD' }
        });
        expect(Object.keys(document.logic?.['rules'] as JsonObject)).toEqual(['opened', 'cart:totals']);
        expect((document.logic?.['rules'] as JsonObject)['opened']).toEqual(STORE_APP.logic?.rules?.['opened']);
        expect(document.locales).toEqual(STORE_APP.locales);
    });

    it('should copy the default language to the document and leave it out when the blueprint has none', () => {
        // Arrange
        const french = { ...copy(STORE_APP), locale: 'fr' };

        // Act
        const withLocale = assembleApp(french, STORE_PARTS);
        const without = assembleApp(STORE_APP, STORE_PARTS);

        // Assert
        expect(withLocale.errors).toEqual([]);
        expect(withLocale.document.locale).toBe('fr');
        expect(Object.hasOwn(without.document, 'locale')).toBe(false);
    });

    it('should leave screens and start out of the document of an app with no screens, which is then valid', () => {
        // Arrange
        const app = copy(STORE_APP);
        app.screens = {};
        delete app.start;

        // Act
        const { document, errors } = assembleApp(app, STORE_PARTS);

        // Assert
        expect(errors).toEqual([]);
        expect(Object.hasOwn(document, 'screens')).toBe(false);
        expect(Object.hasOwn(document, 'start')).toBe(false);
        expect(validateApp(app, STORE_PARTS, STORE_LIBRARY).errors).toEqual([]);
    });

    it('should compile the metadata of the nodes into the local, secret, ephemeral and share paths of the document', () => {
        // Arrange
        const app = copy(STORE_APP) as unknown as { screens: { home: { root: JsonObject } }; ephemeral?: string[] };
        app.ephemeral = ['$.data.cursor'];
        app.screens.home.root['@local'] = ['title'];
        const children = app.screens.home.root['children'] as JsonObject;
        (children['intro'] as JsonObject)['@transient'] = true;
        (children['header'] as JsonObject)['@secret'] = true;
        app.screens.home.root['@share'] = { title: 'peers of .board' };

        // Act
        const { document, errors } = assembleApp(app as unknown as AppBlueprint, STORE_PARTS);

        // Assert
        expect(errors).toEqual([]);
        expect(document.local).toEqual(['$.screens.home.title']);
        expect(document.secret).toEqual(['$.screens.home.children.header']);
        expect(document.ephemeral).toEqual(['$.data.cursor', '$.screens.home.children.intro', '$.peers']);
        expect(document.share).toEqual([{ path: '$.screens.home.title', by: '$.screens.home.board' }]);
        expect(validateApp(app as unknown as AppBlueprint, STORE_PARTS, STORE_LIBRARY).errors).toEqual([]);
    });

    it('should carry used owner components as bare trees without their exposes, and leave unused ones out', () => {
        const { document } = assembleApp(STORE_APP, STORE_PARTS);

        expect(Object.keys(document.composed ?? {}).sort()).toEqual(['brand-mark', 'product-card']);
        expect(document.composed?.['brand-mark']).toEqual({ component: 'text', _value: 'Store' });
        expect(document.composed?.['product-card']).not.toHaveProperty('exposes');
    });

    it('should list every part the app reads, once each', () => {
        const { uses } = assembleApp(STORE_APP, STORE_PARTS);

        expect(uses).toEqual([
            { kind: 'themes', name: 'store' },
            { kind: 'data', name: 'catalog' },
            { kind: 'models', name: 'product' },
            { kind: 'models', name: 'bag-line' },
            { kind: 'models', name: 'cart-totals' },
            { kind: 'logic', name: 'cart' },
            { kind: 'components', name: 'brand-mark' },
            { kind: 'components', name: 'product-card' }
        ]);
    });

    it('should start a person binding as an empty map plus the model defaults and list its model', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { ...blueprint.uses?.data, draft: { model: 'product', scope: 'person' } } };

        const { document, uses, errors } = assembleApp(blueprint, STORE_PARTS);

        expect(errors).toEqual([]);
        expect(document.data?.['bag']).toEqual({});
        expect(document.data?.['draft']).toEqual({ price: 0 });
        expect(uses).toContainEqual({ kind: 'models', name: 'product' });
        expect(uses).not.toContainEqual({ kind: 'models', name: 'unused' });
    });

    it('should give two apps that use cart with different tax rates different derived totals', () => {
        const other = copy(STORE_APP);
        other.uses = { ...other.uses, logic: { cart: { params: { taxRate: 0.05, currency: 'USD' } } } };

        const eu = assembleApp(STORE_APP, STORE_PARTS);
        const us = assembleApp(other, STORE_PARTS);

        expect([...eu.errors, ...us.errors]).toEqual([]);
        expect(fillBag(eu.document, LINES)).toEqual({ net: 150, gross: 180, currency: 'EUR' });
        expect(fillBag(us.document, LINES)).toEqual({ net: 150, gross: 157.5, currency: 'USD' });
    });

    it('should report a need the app does not bind and a binding of another model, naming the module', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { products: { dataset: 'catalog' }, bag: { dataset: 'catalog' } } };

        const { document, errors } = assembleApp(blueprint, STORE_PARTS);

        expect(codesAndPaths(errors)).toEqual(['SUI-USES-MODEL $.uses.data.bag', 'SUI-USES-NEEDS $.uses.data.totals']);
        expect(errors[0]?.message).toBe('The data binding "bag" at $.uses.data.bag holds records of the model "product", and the logic module "cart" needs the model "bag-line"');
        expect(errors[1]?.message).toBe('The logic module "cart" needs the data binding "totals", and the app binds none at $.uses.data.totals');
        expect(errors.map((error) => error.part)).toEqual([{ kind: 'logic', name: 'cart' }, { kind: 'logic', name: 'cart' }]);
        expect(Object.keys(document.logic?.['rules'] as JsonObject)).toEqual(['opened']);
    });

    it('should report a binding of a dataset with no model', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { ...blueprint.uses?.data, bag: { dataset: 'orders' } } };

        const { errors } = assembleApp(blueprint, STORE_PARTS);

        expect(errors.map((error) => error.message)).toEqual([
            'The data binding "bag" at $.uses.data.bag holds records of no model, and the logic module "cart" needs the model "bag-line"'
        ]);
    });

    it('should accept a binding of a model that extends the model a module needs', () => {
        // Arrange
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { ...blueprint.uses?.data, bag: { model: 'gift-line', scope: 'person' } } };
        const parts = copy(STORE_PARTS);
        (parts.models as Record<string, unknown>)['gift-line'] = { extends: 'bag-line', fields: { wrap: { type: 'boolean' } } };

        // Act
        const { errors } = assembleApp(blueprint, parts);

        // Assert
        expect(errors.filter((error) => error.code === 'SUI-USES-MODEL')).toEqual([]);
    });

    it('should report a param that fails its declaration with the module and param in its path', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, logic: { cart: { params: { taxRate: 2, currency: 'euro', tip: 1 } } } };

        const { document, errors } = assembleApp(blueprint, STORE_PARTS);

        expect(codesAndPaths(errors)).toEqual([
            'SUI-MODULE-PARAM $.uses.logic.cart.params.tip',
            'SUI-MODULE-PARAM $.uses.logic.cart.params.taxRate',
            'SUI-MODULE-PARAM $.uses.logic.cart.params.currency'
        ]);
        expect(errors[1]?.message).toBe('Param "taxRate" of the logic module at $.uses.logic.cart.params.taxRate: the value fails its validators');
        expect(document.logic?.['rules']).not.toHaveProperty('cart:totals');
    });

    it('should report two modules that need one name with different models, naming both', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { ...blueprint.uses?.data, wishes: { model: 'product', scope: 'person' } }, logic: { ...blueprint.uses?.logic, wishlist: {} } };
        const parts = copy(STORE_PARTS);
        (parts.modules as Record<string, unknown>)['wishlist'] = { needs: { bag: { model: 'product' } }, params: {} };

        const { errors } = assembleApp(blueprint, parts);

        expect(codesAndPaths(errors)).toEqual(['SUI-USES-MODEL $.uses.data.bag']);
        expect(errors[0]?.message).toBe(
            'The data binding "bag" at $.uses.data.bag is needed by the logic modules "cart" (model "bag-line") and "wishlist" (model "product"), which must name one model'
        );
        expect(errors[0]?.part).toEqual({ kind: 'logic', name: 'wishlist' });
    });

    it('should let two modules that need one name with one model share the binding', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, logic: { ...blueprint.uses?.logic, wishlist: {} } };
        const parts = copy(STORE_PARTS);
        (parts.modules as Record<string, unknown>)['wishlist'] = { needs: { bag: { model: 'bag-line' } }, params: {} };

        expect(assembleApp(blueprint, parts).errors).toEqual([]);
    });

    it('should carry every listed theme by name, and keep theme and themes the first one', () => {
        // Arrange
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, themes: ['plain', 'store'] };

        // Act
        const { document, uses } = assembleApp(blueprint, STORE_PARTS);

        // Assert
        expect(Object.keys(document.appThemes ?? {})).toEqual(['plain', 'store']);
        expect(document.appThemes?.['store']).toEqual(STORE_PARTS.themes?.['store']);
        expect(document.theme).toEqual({ tokens: {} });
        expect(document.themes).toBeUndefined();
        expect(uses.filter((part) => part.kind === 'themes').map((part) => part.name)).toEqual(['plain', 'store']);
    });

    it('should report a missing theme with the nearest names', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, themes: ['stor'] };

        const { document, errors } = assembleApp(blueprint, STORE_PARTS);

        expect(codesAndPaths(errors)).toEqual(['SUI-USES-MISSING $.uses.themes.0']);
        expect(errors[0]?.message).toContain('theme "stor"');
        expect(errors[0]?.message).toContain('nearest names: store');
        expect(document.theme).toBeUndefined();
    });

    it('should report a missing dataset and leave its binding out of data', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { ...blueprint.uses?.data, products: { dataset: 'catalogue' } } };

        const { document, errors } = assembleApp(blueprint, STORE_PARTS);

        expect(codesAndPaths(errors)).toEqual(['SUI-USES-MISSING $.uses.data.products.dataset']);
        expect(errors[0]?.message).toContain('nearest names: catalog');
        expect(Object.keys(document.data ?? {})).toEqual(['bag', 'totals']);
    });

    it('should report a component in no owner part and not in the library, once, at its first use', () => {
        const blueprint = copy(STORE_APP);
        (blueprint.screens['home']?.root.children as JsonObject)['a'] = { component: 'product-crad' };
        (blueprint.screens['product']?.root.children as JsonObject)['b'] = { component: 'product-crad' };

        const { errors } = assembleApp(blueprint, STORE_PARTS, { library: STORE_LIBRARY });

        expect(codesAndPaths(errors)).toEqual(['SUI-USES-MISSING $.screens.home.root.children.a']);
        expect(errors[0]?.message).toContain('nearest names: product-card');
    });

    it('should not check component names without a library', () => {
        const blueprint = copy(STORE_APP);
        (blueprint.screens['home']?.root.children as JsonObject)['a'] = { component: 'nowhere' };

        expect(assembleApp(blueprint, STORE_PARTS).errors).toEqual([]);
    });

    it('should report a missing module and a missing person model', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { ...blueprint.uses?.data, draft: { model: 'draft-line', scope: 'person' } }, logic: { coupons: {} } };

        const { errors } = assembleApp(blueprint, STORE_PARTS);

        expect(codesAndPaths(errors)).toEqual(['SUI-USES-MISSING $.uses.data.draft.model', 'SUI-USES-MISSING $.uses.logic.coupons']);
        expect(errors[1]?.message).toContain('nearest names: (none)');
    });

    it('should let an owner component win over a library component of the same name', () => {
        const blueprint = copy(STORE_APP);
        (blueprint.screens['home']?.root.children as JsonObject)['top'] = { component: 'banner' };
        const parts: PartSource = { ...STORE_PARTS, components: { ...STORE_PARTS.components, banner: { tree: { component: 'text', _value: 'Owner banner' }, exposes: [] } } };

        const { document, errors } = assembleApp(blueprint, parts, { library: STORE_LIBRARY });

        expect(errors).toEqual([]);
        expect(document.composed?.['banner']).toEqual({ component: 'text', _value: 'Owner banner' });
    });

    it('should show a changed theme token in every app that lists the theme', () => {
        const other: AppBlueprint = { start: 'only', app: { component: 'app' }, screens: { only: { root: { component: 'panel' } } }, uses: { themes: ['store'] } };
        const parts = copy(STORE_PARTS);
        ((parts.themes?.['store']?.tokens as JsonObject)['color'] as JsonObject)['brand'] = '#ff0000';

        const documents = [assembleApp(STORE_APP, parts).document, assembleApp(other, parts).document];

        expect(documents.map((document) => document.theme?.tokens)).toEqual([{ color: { brand: '#ff0000' } }, { color: { brand: '#ff0000' } }]);
    });

    it('should share nothing with its inputs', () => {
        const { document } = assembleApp(STORE_APP, STORE_PARTS);

        (document.app as JsonObject)['layout'] = { type: 'row' };
        (document.data?.['products'] as JsonObject)['p3'] = { name: 'Desk' };

        expect(STORE_APP.app['layout']).toEqual({ type: 'column' });
        expect(STORE_PARTS.datasets?.['catalog']?.records).not.toHaveProperty('p3');
    });
});

describe('validateApp', () => {
    it('should pass the store app', () => {
        const result = validateApp(STORE_APP, STORE_PARTS, STORE_LIBRARY, { name: 'store' });

        expect(result.errors).toEqual([]);
        expect(result.valid).toBe(true);
    });

    it('should pass and run the store app with dotted part names', () => {
        // Arrange
        const renames: Record<string, string> = {
            store: 'shop.store.theme',
            catalog: 'shop.catalog.products',
            'bag-line': 'shop.cart.bagLine',
            'cart-totals': 'shop.cart.totals',
            cart: 'shop.cart.logic',
            'brand-mark': 'shop.brand.mark',
            'product-card': 'shop.product.card'
        };
        const rename = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(/"([a-z-]+)"/g, (whole: string, name: string) => (Object.hasOwn(renames, name) ? `"${renames[name] as string}"` : whole))) as T;
        const blueprint = rename(STORE_APP);
        const parts = rename(STORE_PARTS);

        // Act
        const result = validateApp(blueprint, parts, STORE_LIBRARY, { name: 'store' });
        const { document } = assembleApp(blueprint, parts);

        // Assert
        expect(result.errors).toEqual([]);
        expect(Object.keys(document.logic?.['rules'] as JsonObject)).toEqual(['opened', 'shop.cart.logic:totals']);
        expect(Object.keys(document.composed ?? {})).toEqual(['shop.brand.mark', 'shop.product.card']);
        expect(fillBag(document, LINES)).toEqual({ net: 150, gross: 180, currency: 'EUR' });
    });

    it('should accept a link to a field the bound model declares that the sample records leave out, and no other', () => {
        // Arrange
        const parts = copy(STORE_PARTS) as unknown as { models: Record<string, { fields: JsonObject }> };
        parts.models['product']!.fields['note'] = { type: 'string' };
        parts.models['product']!.fields['specs'] = { type: 'object' };
        parts.models['cart-totals']!.fields['coupon'] = { type: 'string' };
        const linking = (targets: readonly string[]): AppBlueprint => {
            const app = copy(STORE_APP) as unknown as { screens: { home: { root: JsonObject } } };
            const children = app.screens.home.root['children'] as JsonObject;
            targets.forEach((target, index) => (children[`t${index}`] = { component: 'text', '<-_value': target }));
            return app as unknown as AppBlueprint;
        };

        // Act
        const declared = validateApp(linking(['$.data.products.p1.note', '$.data.products.p1.specs.colour', '$.data.totals.coupon']), parts as unknown as PartSource, STORE_LIBRARY);
        const undeclared = validateApp(linking(['$.data.products.p1.nope', '$.data.products.p9.note', '$.data.products.p1.name.x', '$.data.orders.x']), parts as unknown as PartSource, STORE_LIBRARY);

        // Assert
        expect(declared.errors).toEqual([]);
        expect(undeclared.errors.map((error) => error.code)).toEqual(['SUI-LINK-MISSING', 'SUI-LINK-MISSING', 'SUI-LINK-MISSING', 'SUI-LINK-MISSING']);
    });

    it('should check every step below an object field against its nested fields, and take the parts of a quantity', () => {
        // Arrange
        const parts = copy(STORE_PARTS) as unknown as { models: Record<string, { fields: JsonObject }>; datasets: JsonObject };
        parts.models['product']!.fields['size'] = {
            type: 'object',
            validators: { fields: { dims: { type: 'object', validators: { fields: { w: { type: 'number' } } } }, label: { type: 'string' } } }
        };
        parts.models['product']!.fields['weight'] = { type: 'quantity', units: 'mass' };
        const blueprint = copy(STORE_APP) as unknown as { uses: { data: JsonObject } };
        blueprint.uses.data['odd'] = { dataset: 'toString' };
        const app = assembleApp(blueprint as unknown as AppBlueprint, parts as unknown as PartSource).document;
        const declared = declaredDataPaths(blueprint as unknown as AppBlueprint, parts as unknown as PartSource, app.data as JsonValue);

        // Act
        const fit = ['$.data.products.p1.size.dims.w', '$.data.products.p1.size.label', '$.data.products.p1.weight.value', '$.data.products.p1.weight.unit'].map(declared);
        const unfit = ['$.data.products.p1.size.dims.h', '$.data.products.p1.size.label.x', '$.data.products.p1.weight.grams', '$.data.products.p1.weight.value.x', '$.data.odd.p1.name'].map(declared);

        // Assert
        expect(fit).toEqual([true, true, true, true]);
        expect(unfit).toEqual([false, false, false, false, false]);
    });

    it('should refuse a shared dataset binding of a Persisted app and allow person bindings', () => {
        // Act
        const persisted = validateApp(STORE_APP, STORE_PARTS, STORE_LIBRARY, { name: 'store', mode: 'persisted' });

        // Assert
        expect(persisted.valid).toBe(false);
        expect(persisted.errors.filter((error) => error.code === 'SUI-SYNC-SHARED')).toEqual([
            expect.objectContaining({ statePath: '$.uses.data.products', part: { kind: 'apps', name: 'store' }, message: expect.stringContaining('"catalog"') })
        ]);
        expect(persisted.errors.filter((error) => error.code !== 'SUI-SYNC-SHARED')).toEqual([]);
    });

    it('should allow a shared dataset binding in Full, Standalone and no mode', () => {
        // Act
        const results = (['full', 'standalone', undefined] as const).map((mode) =>
            validateApp(STORE_APP, STORE_PARTS, STORE_LIBRARY, { name: 'store', ...(mode !== undefined && { mode }) })
        );

        // Assert
        expect(results.map((result) => result.errors.map((error) => error.code))).toEqual([[], [], []]);
    });

    it('should give the same result as the single document for a blueprint with only the start screen and no uses', () => {
        const app = { component: 'app', wrong: 1 };
        const blueprint: AppBlueprint = { start: 'home', app, screens: { home: { root: { component: 'panel', children: { note: { component: 'text', wrong: 1 } } } } }, locales: { de: {} } };

        const result = validateApp(blueprint, {}, STORE_LIBRARY);
        const single = validateDocument(
            { app, screens: { home: { root: { component: 'panel', children: { note: { component: 'text', wrong: 1 } } } } }, start: 'home', locales: { de: {} } },
            STORE_LIBRARY
        );

        expect(single.errors.length).toBeGreaterThan(0);
        expect(result.errors.map(({ part: _part, ...error }) => error)).toEqual(single.errors);
        expect(result.valid).toBe(single.valid);
    });

    it('should report an error inside a screen at the screen path and name the app as its part', () => {
        const blueprint = copy(STORE_APP);
        (blueprint.screens['home']?.root.children as JsonObject)['bad'] = { component: 'text', wrong: 1 };

        const result = validateApp(blueprint, STORE_PARTS, STORE_LIBRARY, { name: 'store' });

        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errors.every((error) => error.statePath?.startsWith('$.screens.home.children.bad'))).toBe(true);
        expect(result.errors.every((error) => !error.message.includes('$.app'))).toBe(true);
        expect(result.errors[0]?.part).toEqual({ kind: 'apps', name: 'store' });
    });

    it('should name the owner component that holds an error, and the app for its instance', () => {
        const parts = copy(STORE_PARTS);
        (parts.components?.['product-card']?.tree.children as JsonObject)['name'] = { component: 'text', wrong: 1 };

        const result = validateApp(STORE_APP, parts, STORE_LIBRARY);

        // As for a single document, the error is reported in the component and again where an instance expands it
        const inComponent = result.errors.filter((error) => error.statePath?.startsWith('$.composed.product-card.'));
        const atInstance = result.errors.filter((error) => error.statePath?.startsWith('$.screens.product.children.card.'));

        expect(inComponent.length).toBeGreaterThan(0);
        expect(inComponent.every((error) => error.part.kind === 'components' && error.part.name === 'product-card')).toBe(true);
        expect(atInstance.every((error) => error.part.kind === 'apps')).toBe(true);
    });

    it('should name the logic module as the part of its binding and param errors', () => {
        const blueprint = copy(STORE_APP);
        blueprint.uses = { ...blueprint.uses, data: { products: { dataset: 'catalog' }, bag: { model: 'product', scope: 'person' } }, logic: { cart: { params: { taxRate: -1 } } } };

        const result = validateApp(blueprint, STORE_PARTS, STORE_LIBRARY, { name: 'store' });

        expect(codesAndPaths(result.errors)).toEqual(['SUI-USES-MODEL $.uses.data.bag', 'SUI-USES-NEEDS $.uses.data.totals', 'SUI-MODULE-PARAM $.uses.logic.cart.params.taxRate']);
        expect(result.errors.map((error) => error.part)).toEqual([
            { kind: 'logic', name: 'cart' },
            { kind: 'logic', name: 'cart' },
            { kind: 'logic', name: 'cart' }
        ]);
        expect(result.valid).toBe(false);
    });

    it('should report a missing component once, as SUI-USES-MISSING, not again for each node', () => {
        const blueprint = copy(STORE_APP);
        (blueprint.screens['home']?.root.children as JsonObject)['a'] = { component: 'nowhere' };
        (blueprint.screens['product']?.root.children as JsonObject)['b'] = { component: 'nowhere' };

        const result = validateApp(blueprint, STORE_PARTS, STORE_LIBRARY);

        expect(codesAndPaths(result.errors)).toEqual(['SUI-USES-MISSING $.screens.home.root.children.a']);
        expect(result.valid).toBe(false);
    });
});

describe('nearestNames', () => {
    it('should list up to three close names, nearest first, and none when nothing is close', () => {
        expect(nearestNames('stor', ['store', 'storm', 'plain', 'stork', 'stored'])).toEqual(['store', 'stork', 'storm']);
        expect(nearestNames('catalog', ['orders', 'plain'])).toEqual([]);
        expect(nearestNames('bag', ['shopping-bag'])).toEqual(['shopping-bag']);
    });
});

describe('assembleApp assets', () => {
    it("should carry the owner's icon assets it is given into the document's icons, without their taxonomy, tags or release", () => {
        // Arrange
        const assets = { chat: { type: 'icon', taxonomy: 'ui.shop', tags: ['talk'], outline: ['M4 5h16v11H9l-5 4z'], '@version': { version: '1.0.0', hash: 'sha256:0' } } } as unknown as PartSource['assets'];

        // Act
        const { document, errors, uses } = assembleApp(copy(STORE_APP), { ...STORE_PARTS, assets });

        // Assert
        expect(errors).toEqual([]);
        expect(document.icons).toEqual({ chat: { outline: ['M4 5h16v11H9l-5 4z'] } });
        expect(uses).toContainEqual({ kind: 'assets', name: 'chat' });
    });

    it("should expand a node whose component is a shape asset as a composed component, and carry image assets into the document's assets", () => {
        // Arrange
        const app = copy(STORE_APP);
        const screen = Object.values(app.screens ?? {})[0] as { root: Node };
        screen.root = { component: 'universal.flowchart.step' } as Node;
        const assets = {
            'universal.flowchart.step': { type: 'shape', taxonomy: 'diagrams.flowchart', tree: { component: 'drawGroup', children: {} }, exposes: [] },
            'universal.texture.oak': { type: 'image', taxonomy: 'textures.wood', model: 'universal.media.image', records: { image: { title: 'Oak', width: 4, height: 4 } } }
        } as unknown as PartSource['assets'];

        // Act
        const { document, errors, uses } = assembleApp(app, { ...STORE_PARTS, assets });

        // Assert
        expect(errors).toEqual([]);
        expect(document.composed?.['universal.flowchart.step']).toEqual({ component: 'drawGroup', children: {} });
        expect(document.assets).toEqual({ 'universal.texture.oak': { model: 'universal.media.image', records: { image: { title: 'Oak', width: 4, height: 4 } } } });
        expect(uses).toEqual(expect.arrayContaining([{ kind: 'assets', name: 'universal.flowchart.step' }, { kind: 'assets', name: 'universal.texture.oak' }]));
    });

    it("should expand a node that places a model asset to a model node and carry the model and its textures, with their owner, into the document's assets", () => {
        // Arrange
        const app = copy(STORE_APP);
        const screen = Object.values(app.screens ?? {})[0] as { root: Node };
        screen.root = { component: 'scene3d', children: { wagon: { component: 'synty.darkFantasy.wagon', position: [1, 0, 2], src: { type: 'x' } } } } as unknown as Node;
        const file = { type: 'model/gltf-binary', codec: '', size: 12, segments: { s0: { at: 0, bytes: { '@bytes': 'ab12', size: 12 } } } };
        const picture = { type: 'image/png', codec: '', size: 8, width: 2, height: 2, segments: { s0: { at: 0, bytes: 'iVBORw0KGgo' } } };
        const assets = {
            'synty.darkFantasy.wagon': { type: 'model', taxonomy: 'places.buildings', title: 'Wagon', file, textures: { 'Atlas_01.png': 'synty.darkFantasy.atlas01' }, bounds: [2, 1, 6], clips: ['Take 001'] },
            'synty.darkFantasy.atlas01': { type: 'texture', taxonomy: 'textures.atlas', title: 'Atlas 01', file: picture }
        } as unknown as PartSource['assets'];

        // Act
        const { document, errors, uses } = assembleApp(app, { ...STORE_PARTS, assets, assetOwners: { 'synty.darkFantasy.wagon': 'synty' } });

        // Assert
        expect(errors).toEqual([]);
        const root = Object.values(document.screens ?? {})[0]?.root as unknown as { children: Record<string, unknown> };
        expect(root.children['wagon']).toEqual({
            component: 'model',
            '<-src': '$.runtime.assets.synty.darkFantasy.wagon.file',
            '<-textures': '$.runtime.assets.synty.darkFantasy.wagon.textures',
            position: [1, 0, 2]
        });
        expect(document.assets).toEqual({
            'synty.darkFantasy.wagon': { type: 'model', owner: 'synty', file, textures: { 'Atlas_01.png': '$.runtime.assets.synty.darkFantasy.atlas01.file' }, bounds: [2, 1, 6], clips: ['Take 001'] },
            'synty.darkFantasy.atlas01': { type: 'texture', owner: 'synty', file: picture }
        });
        expect(uses).toEqual(expect.arrayContaining([{ kind: 'assets', name: 'synty.darkFantasy.wagon' }, { kind: 'assets', name: 'synty.darkFantasy.atlas01' }]));
    });

    it('should report a texture a model names that the source lacks, and a node that places a texture or a source asset', () => {
        // Arrange
        const app = copy(STORE_APP);
        const screen = Object.values(app.screens ?? {})[0] as { root: Node };
        screen.root = { component: 'scene3d', children: { a: { component: 'pack.wagon' }, b: { component: 'pack.atlas' }, c: { component: 'pack.crypt' } } } as unknown as Node;
        const file = { type: 'model/gltf-binary', codec: '', size: 4, segments: { s0: { at: 0, bytes: 'Z2xURg' } } };
        const assets = {
            'pack.wagon': { type: 'model', taxonomy: 'places.buildings', file, textures: { 'Atlas.png': 'pack.missing' } },
            'pack.atlas': { type: 'texture', taxonomy: 'textures.atlas', file: { ...file, type: 'image/png', width: 1, height: 1 } },
            'pack.crypt': { type: 'source', taxonomy: 'scenes.demo', file: { ...file, type: 'application/octet-stream' }, path: 'Assets/Scenes/Crypt.unity', format: 'unity' }
        } as unknown as PartSource['assets'];

        // Act
        const { errors } = assembleApp(app, { ...STORE_PARTS, assets });

        // Assert
        expect(errors.map((error) => [error.code, error.statePath, error.part?.name])).toEqual(
            expect.arrayContaining([
                ['SUI-USES-ASSET', expect.stringContaining('.children.b'), undefined],
                ['SUI-USES-ASSET', expect.stringContaining('.children.c'), undefined],
                ['SUI-USES-MISSING', '$.textures.Atlas.png', 'pack.wagon']
            ])
        );
    });

    it('should place a library component whose name an icon asset of the owner shares', () => {
        // Arrange: the owner has an icon named as the library's button
        const app = copy(STORE_APP);
        const screen = Object.values(app.screens ?? {})[0] as { root: Node };
        screen.root = { component: 'panel', children: { a: { component: 'button', _title: 'Go' } } } as unknown as Node;
        const assets = { button: { type: 'icon', taxonomy: 'actions', viewBox: '0 0 24 24', paths: ['M4 4h16v16H4z'] } } as unknown as PartSource['assets'];

        // Act
        const { errors } = assembleApp(app, { ...STORE_PARTS, assets }, { library: { panel: {}, button: {} } as never });

        // Assert
        expect(errors.filter((error) => error.code === 'SUI-USES-ASSET')).toEqual([]);
    });

    it('should leave icons out of the document of an app without any', () => {
        // Act
        const { document } = assembleApp(STORE_APP, STORE_PARTS);

        // Assert
        expect(Object.hasOwn(document, 'icons')).toBe(false);
    });
});

describe('assembleApp composed bindings and sensitive fields', () => {
    const PARTS: PartSource = {
        models: {
            customer: { fields: { name: { type: 'string' }, taxId: { type: 'string', sensitive: true }, tier: { type: 'string', default: 'basic' } } },
            order: { fields: { customer: { type: 'reference', model: 'customer' }, total: { type: 'number' } } },
            orderView: {
                composes: { order: { model: 'order', dataset: 'orders' }, customer: { model: 'customer', dataset: 'customers', join: 'order.customer' } },
                fields: { total: { type: 'number', from: 'order.total' }, tier: { type: 'string', from: 'customer.tier' }, taxId: { type: 'string', from: 'customer.taxId' } }
            }
        },
        datasets: {
            customers: { model: 'customer', records: { c1: { name: 'Ana', taxId: 'X-1' } } },
            orders: { model: 'order', records: { o1: { customer: 'c1', total: 10 } } }
        }
    };

    it('should compute a composed binding from its sources, never store it and leave sensitive values out', () => {
        // Arrange
        const blueprint: AppBlueprint = { ...copy(STORE_APP), uses: { data: { views: { model: 'orderView', scope: 'composed' }, people: { dataset: 'customers' } } }, logic: {} };

        // Act
        const { document, errors, uses } = assembleApp(blueprint, PARTS);

        // Assert
        expect(errors).toEqual([]);
        expect(document.data?.['views']).toEqual({ o1: { total: 10, tier: 'basic' } });
        expect(document.data?.['people']).toEqual({ c1: { name: 'Ana' } });
        expect(document.ephemeral).toContain('$.data.views');
        expect(uses).toContainEqual({ kind: 'data', name: 'orders' });
    });

    it('should refuse a composed binding to a model that is not composed and one whose source dataset the owner lacks', () => {
        // Arrange
        const plain: AppBlueprint = { ...copy(STORE_APP), uses: { data: { views: { model: 'order', scope: 'composed' } } }, logic: {} };
        const lacking: AppBlueprint = { ...copy(STORE_APP), uses: { data: { views: { model: 'orderView', scope: 'composed' } } }, logic: {} };
        const without: PartSource = { ...PARTS, datasets: { orders: PARTS.datasets?.['orders'] as never } };

        // Act
        const notComposed = assembleApp(plain, PARTS);
        const missing = assembleApp(lacking, without);

        // Assert
        expect(codesAndPaths(notComposed.errors)).toEqual(['SUI-USES-MODEL $.uses.data.views.model']);
        expect(codesAndPaths(missing.errors)).toEqual(['SUI-USES-MISSING $.uses.data.views.model']);
        expect(missing.document.data?.['views']).toEqual({});
    });
});

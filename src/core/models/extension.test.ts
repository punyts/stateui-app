import { describe, expect, it } from 'vitest';
import type { ModelPart } from '../blueprint/types.js';
import type { BuildError } from '../errors/index.js';
import { versionBump } from '../versions/bump.js';
import { planRelease } from '../versions/release.js';
import { composeRecords, composedSourceProblems } from './composition.js';
import { baseView, extendedModel, extensionOverrides, isSubstitute, resolveModel } from './extension.js';
import { applyDefaults, checkRecord, modelParams, modelTargets, readModel } from './model.js';

const reasons = (errors: BuildError[]): string[] => errors.map((error) => `${error.code} ${error.message}`);

const PARTY: ModelPart = {
    summary: 'A person or an organization',
    fields: { name: { type: 'string', required: true }, status: { type: 'string', default: 'active' } },
    subtypes: { person: { fields: { birthDate: { type: 'date' } } } }
};

describe('extends', () => {
    it('should read an extension and refuse a form on it', () => {
        // Arrange
        const extension = { extends: 'library.model.common.party.party@^1.0.0', fields: { name: { type: 'string', label: 'Full name' } } };
        const withForm = { extends: 'party', roleOf: 'party', fields: {} };

        // Act
        const read = readModel(extension);
        const refused = readModel(withForm);

        // Assert
        expect(read.errors).toEqual([]);
        expect(reasons(refused.errors)).toEqual(["SUI-MODEL-SHAPE Model at $.extends is not valid: an extension takes its base's form; it may not have roleOf"]);
    });

    it('should keep the base definition with the extension overriding fields in place and adding fields and subtypes', () => {
        // Arrange
        const extension: ModelPart = {
            extends: 'party',
            fields: { status: { type: 'integer', default: 1 }, vip: { type: 'boolean' } },
            subtypes: { person: { fields: { nickname: { type: 'string' } } }, robot: { fields: { model: { type: 'string' } } } }
        };

        // Act
        const model = extendedModel(PARTY, extension);

        // Assert
        expect(model).toEqual({
            summary: 'A person or an organization',
            fields: { name: { type: 'string', required: true }, status: { type: 'integer', default: 1 }, vip: { type: 'boolean' } },
            subtypes: { person: { fields: { birthDate: { type: 'date' }, nickname: { type: 'string' } } }, robot: { fields: { model: { type: 'string' } } } }
        });
        expect(checkRecord(model, { subtype: 'robot', name: 'R2', status: 2, model: 'astromech' })).toEqual([]);
    });

    it('should resolve a chain of bases and name a missing base and a cycle', () => {
        // Arrange
        const customer: ModelPart = { extends: 'party', fields: { creditLimit: { type: 'number' } } };
        const vip: ModelPart = { extends: 'customer', fields: { tier: { type: 'string' } } };
        const models: Record<string, ModelPart> = { party: PARTY, customer, vip, loopA: { extends: 'loopB', fields: {} }, loopB: { extends: 'loopA', fields: {} } };
        const lookup = (target: string): ModelPart | undefined => models[target];

        // Act
        const resolved = resolveModel(vip, lookup);
        const missing = resolveModel({ extends: 'nobody', fields: {} }, lookup);
        const cycle = resolveModel(models['loopA'] as ModelPart, lookup);

        // Assert
        expect(Object.keys(resolved.model?.fields ?? {})).toEqual(['name', 'status', 'creditLimit', 'tier']);
        expect(reasons([...missing.errors, ...cycle.errors])).toEqual([
            'SUI-MODEL-EXTENDS Model at $.extends cannot be extended from nobody: the owner has no such model',
            'SUI-MODEL-EXTENDS Model at $.extends cannot be extended from loopB: the chain of bases comes back to it'
        ]);
    });

    it('should make an extension that only adds a substitute, seen by base readers with the base fields', () => {
        // Arrange
        const adds: ModelPart = { extends: 'party', fields: { vip: { type: 'boolean' } }, subtypes: { robot: { fields: { model: { type: 'string' } } } } };
        const record = { subtype: 'robot', name: 'R2', status: 'active', vip: true, model: 'astromech' };

        // Act
        const view = baseView(PARTY, record);

        // Assert
        expect(isSubstitute(PARTY, adds)).toBe(true);
        expect(view).toEqual({ name: 'R2', status: 'active' });
        expect(checkRecord(PARTY, view)).toEqual([]);
    });

    it('should make an extension with any override not a substitute, naming each override', () => {
        // Arrange
        const relabels: ModelPart = { extends: 'party', fields: { name: { type: 'string', required: true, label: 'Full name' }, vip: { type: 'boolean' } }, subtypes: { person: { fields: { birthDate: { type: 'date', required: true } } } } };

        // Act
        const overrides = extensionOverrides(PARTY, relabels);

        // Assert
        expect(isSubstitute(PARTY, relabels)).toBe(false);
        expect(overrides).toEqual(['$.fields.name', '$.subtypes.person.fields.birthDate']);
    });

    it('should count as overrides the fields a form implies, subtype, and names shadowed across levels', () => {
        // Arrange
        const customer: ModelPart = { roleOf: 'party', fields: { since: { type: 'date' } }, subtypes: { business: { fields: { vatId: { type: 'string' } } } } };
        const extension: ModelPart = {
            extends: 'customer',
            fields: { player: { type: 'string' }, subtype: { type: 'string' }, vatId: { type: 'string' }, tier: { type: 'string' } },
            subtypes: { business: { fields: { since: { type: 'string' } } }, robot: { fields: { player: { type: 'string' }, serial: { type: 'string' } } } }
        };

        // Act
        const overrides = extensionOverrides(customer, extension);

        // Assert
        expect(overrides).toEqual(['$.fields.player', '$.fields.subtype', '$.fields.vatId', '$.subtypes.business.fields.since', '$.subtypes.robot.fields.player']);
        expect(isSubstitute(customer, { extends: 'customer', fields: { tier: { type: 'string' } } })).toBe(true);
    });

    it('should refuse a composed base and a base whose released version is not in the range, with a failure code', () => {
        // Arrange
        const released: ModelPart = { ...PARTY, '@version': planRelease('models', PARTY as never, { revision: 1 }).next };
        const models: Record<string, ModelPart> = { party: released, draft: PARTY, lines: LINES };
        const lookup = (target: string): ModelPart | undefined => models[target.split('@')[0] as string];

        // Act
        const inRange = resolveModel({ extends: 'party@^1.0.0', fields: {} }, lookup);
        const outOfRange = resolveModel({ extends: 'party@^2.0.0', fields: {} }, lookup);
        const unreleased = resolveModel({ extends: 'draft@^1.0.0', fields: {} }, lookup);
        const anyVersion = resolveModel({ extends: 'draft', fields: {} }, lookup);
        const composed = resolveModel({ extends: 'lines', fields: {} }, lookup);
        const missing = resolveModel({ extends: 'nobody', fields: {} }, lookup);

        // Assert
        expect([inRange.failure, anyVersion.failure]).toEqual([undefined, undefined]);
        expect([outOfRange.failure, unreleased.failure, composed.failure, missing.failure]).toEqual(['range', 'range', 'composed', 'missing']);
        expect(reasons([...outOfRange.errors, ...composed.errors])).toEqual([
            "SUI-MODEL-EXTENDS Model at $.extends cannot be extended from party@^2.0.0: the base's released version is not in the range",
            'SUI-MODEL-EXTENDS Model at $.extends cannot be extended from lines: a composed model has no stored records to extend'
        ]);
    });

    it('should refuse the names a prototype answers to as field and subtype names, and fill defaults as own keys', () => {
        // Arrange
        const record = JSON.parse('{"name":"Ana","__proto__":{"admin":true}}') as Record<string, never>;

        // Act
        const refused = readModel({ fields: { constructor: { type: 'string' } }, subtypes: { prototype: { fields: {} } } });
        const filled = applyDefaults(PARTY, record);

        // Assert
        expect(reasons(refused.errors)).toEqual([
            'SUI-MODEL-SHAPE Model at $.fields.constructor is not valid: field name "constructor" must be a key name',
            'SUI-MODEL-SHAPE Model at $.subtypes.prototype is not valid: subtype name "prototype" must be a key name'
        ]);
        expect(Object.keys(filled)).toEqual(['name', 'status', '__proto__']);
        expect(Object.getPrototypeOf(filled)).toBe(Object.prototype);
        expect((filled as Record<string, unknown>)['admin']).toBeUndefined();
    });

    it('should count the base among the targets and params and make a new base a major change', () => {
        // Arrange
        const extension: ModelPart = { extends: '{base}', fields: {} };

        // Act
        const params = modelParams(extension);
        const targets = modelTargets({ extends: 'party', fields: {} });
        const bump = versionBump('models', { extends: 'party', fields: {} }, { extends: 'customer', fields: {} });

        // Assert
        expect(params).toEqual(['base']);
        expect(targets.models).toEqual(['party']);
        expect(bump.bump).toBe('major');
    });
});

const LINES: ModelPart = {
    summary: 'Order lines with their customer',
    composes: {
        line: { model: 'order-line', dataset: 'order-lines' },
        order: { model: 'order', dataset: 'orders', join: 'line.order' },
        customer: { model: 'party', dataset: 'parties', join: 'order.customer' }
    },
    fields: {
        product: { type: 'string', from: 'line.product' },
        customerName: { type: 'string', from: 'customer.name' },
        total: { type: 'number', expression: '$.line.price * $.line.quantity' }
    }
};

describe('composes', () => {
    it('should read a composed model and refuse a field without a source, a bad join and a plain model with from', () => {
        // Arrange
        const bad = {
            composes: { line: { model: 'order-line', dataset: 'order-lines', join: 'x.y' }, order: { model: 'order', dataset: 'orders', join: 'customer.order' } },
            subtypes: { a: { fields: {} } },
            fields: { product: { type: 'string' }, other: { type: 'string', from: 'nowhere.name' }, sum: { type: 'number', expression: '$.line.price *' } }
        };
        const plain = { fields: { name: { type: 'string', from: 'line.name' } } };

        // Act
        const read = readModel(structuredClone(LINES) as never);
        const refused = readModel(bad);
        const plainRefused = readModel(plain);

        // Assert
        expect(read.errors).toEqual([]);
        expect(reasons(refused.errors)).toEqual([
            'SUI-MODEL-SHAPE Model at $.composes is not valid: a composed model has no subtypes',
            'SUI-MODEL-SHAPE Model at $.composes.line.join is not valid: the first source is the root and joins nothing',
            'SUI-MODEL-SHAPE Model at $.composes.order.join is not valid: must be <source>.<field> of an earlier source (line)',
            "SUI-MODEL-SHAPE Model at $.fields.product is not valid: a composed model's field has either from or expression",
            'SUI-MODEL-SHAPE Model at $.fields.other.from is not valid: must be <source>.<field> of a source (line, order)',
            'SUI-MODEL-SHAPE Model at $.fields.sum.expression is not valid: must be an expression that compiles'
        ]);
        expect(reasons(plainRefused.errors)).toEqual(["SUI-MODEL-SHAPE Model at $.fields.name.from is not valid: only a composed model's field has from"]);
    });

    it('should compute one record per root record, joining along reference fields and leaving out what a missing join lacks', () => {
        // Arrange
        const records = {
            line: { l1: { order: 'o1', product: 'Tea', price: 2, quantity: 3 }, l2: { order: 'o9', product: 'Cup', price: 5, quantity: 1 } },
            order: { o1: { customer: 'c1' } },
            customer: { c1: { name: 'Ana' } }
        };

        // Act
        const result = composeRecords(LINES, records);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.records).toEqual({ l1: { product: 'Tea', customerName: 'Ana', total: 6 }, l2: { product: 'Cup', total: 5 } });
        expect(checkRecord({ fields: LINES.fields }, result.records['l1'] ?? {})).toEqual([]);
    });

    it('should find nothing for a join value or a path that names an inherited property', () => {
        // Arrange
        const model: ModelPart = {
            composes: { order: { model: 'order', dataset: 'orders' }, customer: { model: 'party', dataset: 'parties', join: 'order.customer' } },
            fields: { name: { type: 'string', from: 'customer.name' }, method: { type: 'string', from: 'order.toString' } }
        };
        const records = { order: { o1: { customer: 'constructor' }, o2: { customer: '__proto__' } }, customer: { c1: { name: 'Ana' } } };

        // Act
        const result = composeRecords(model, records);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.records).toEqual({ o1: {}, o2: {} });
    });

    it('should round computed numbers to 15 significant digits and refuse a non-finite one at any depth', () => {
        // Arrange
        const model: ModelPart = {
            composes: { line: { model: 'order-line', dataset: 'order-lines' } },
            fields: { total: { type: 'number', expression: '$.line.price + $.line.tax' }, ratio: { type: 'object', expression: '{ value: $.line.price / 0 }' } }
        };

        // Act
        const result = composeRecords(model, { line: { l1: { price: 0.1, tax: 0.2 } } });

        // Assert
        expect(result.records).toEqual({ l1: { total: 0.3 } });
        expect(reasons(result.errors)).toEqual(['SUI-MODEL-COMPOSE Field "ratio" of composed record "l1" could not be computed: the expression gave a number that is not finite']);
    });

    it("should check each source's dataset, each join field and each from path against the source models", () => {
        // Arrange
        const models: Record<string, ModelPart> = {
            'order-line': { fields: { order: { type: 'reference', model: 'order' }, product: { type: 'string' }, price: { type: 'number' }, quantity: { type: 'number' } } },
            order: { fields: { customer: { type: 'string' } } },
            party: PARTY
        };
        const datasets: Record<string, string | null> = { 'order-lines': 'order-line', orders: 'party', parties: null };
        const lookup = {
            model: (target: string) => models[target],
            datasetModel: (dataset: string) => (Object.hasOwn(datasets, dataset) ? datasets[dataset] : undefined)
        };
        const typo: ModelPart = { ...LINES, fields: { ...LINES.fields, product: { type: 'string', from: 'line.productName' } } };

        // Act
        const fits = composedSourceProblems(LINES, { ...lookup, datasetModel: (dataset: string) => ({ 'order-lines': 'order-line', orders: 'order', parties: 'party' })[dataset] });
        const problems = composedSourceProblems(typo, lookup);

        // Assert
        expect(reasons(fits)).toEqual(['SUI-MODEL-SOURCE Composed model at $.composes.customer.join cannot use "order.customer": is not a reference field to party']);
        expect(reasons(problems)).toEqual([
            'SUI-MODEL-SOURCE Composed model at $.composes.order.dataset cannot use "orders": its records are not records of order',
            'SUI-MODEL-SOURCE Composed model at $.composes.customer.dataset cannot use "parties": its records are not records of party',
            'SUI-MODEL-SOURCE Composed model at $.composes.customer.join cannot use "order.customer": is not a reference field to party',
            'SUI-MODEL-SOURCE Composed model at $.fields.product.from cannot use "line.productName": line has no field productName'
        ]);
    });

    it('should list the sources as targets and make a changed source a major change', () => {
        // Arrange
        const changed: ModelPart = { ...LINES, composes: { line: { model: 'order-line', dataset: 'other-lines' } } };

        // Act
        const targets = modelTargets(LINES);
        const bump = versionBump('models', LINES as never, changed as never);

        // Assert
        expect(targets.models).toEqual(['order-line', 'order', 'party']);
        expect(bump.bump).toBe('major');
    });
});

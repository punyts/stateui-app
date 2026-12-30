import { describe, expect, it } from 'vitest';
import type { ModelPart } from '../blueprint/types.js';
import type { BuildError } from '../errors/index.js';
import type { JsonValue } from '../types.js';
import { applyDefaults, checkDataset, checkRecord, inferModel, localFields, readModel, stampedFields } from './model.js';

/** A product: a required name, a price in a range, a status from a list, a date as a patterned string and tags */
const PRODUCT = Object.freeze({
    fields: Object.freeze({
        name: Object.freeze({ type: 'string', required: true, validators: Object.freeze({ length: Object.freeze({ min: 1, max: 80 }) }) }),
        price: Object.freeze({ type: 'number', default: 0, validators: Object.freeze({ range: Object.freeze({ min: 0 }) }) }),
        status: Object.freeze({ type: 'string', default: 'draft', validators: Object.freeze({ oneOf: Object.freeze(['draft', 'live']) }) }),
        released: Object.freeze({ type: 'string', validators: Object.freeze({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }) }),
        tags: Object.freeze({ type: 'array', default: Object.freeze([]) }),
        sku: Object.freeze({ type: 'string', required: true, default: 'none' })
    })
}) as unknown as ModelPart;

const reasons = (errors: BuildError[]): string[] => errors.map((error) => `${error.code} ${error.message}`);

describe('readModel', () => {
    it('should read @local as a list of the fields that stay on the device, and refuse one the model does not have', () => {
        // Arrange
        const fields = { mode: { type: 'string' }, persona: { type: 'string' } };

        // Act
        const read = readModel({ fields, '@local': ['persona'] });
        const refused = readModel({ fields, '@local': ['nothing'] });

        // Assert
        expect(read.errors).toEqual([]);
        expect(localFields(read.model as ModelPart)).toEqual(['persona']);
        expect(refused.errors.map((error) => error.statePath ?? error.message)).toHaveLength(1);
    });

    it('should read fits as codes per form, field and jurisdiction, and refuse another key or an empty list', () => {
        // Arrange
        const fits = { form: ['enterprise', 'government'], jurisdiction: ['any'] };

        // Act
        const read = readModel({ fits, fields: { name: { type: 'string' } } });
        const refused = readModel({ fits: { form: [], region: ['eu'], field: ['a', 'a'] }, fields: {} });

        // Assert
        expect(read.errors).toEqual([]);
        expect(read.model?.fits).toEqual(fits);
        expect(refused.errors.map((error) => error.statePath ?? error.message)).toHaveLength(3);
    });

    it('should read a model whose fields are typed declarations', () => {
        // Act
        const result = readModel(JSON.parse(JSON.stringify(PRODUCT)) as JsonValue);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.model?.fields['price']).toEqual({ type: 'number', default: 0, validators: { range: { min: 0 } } });
    });

    it('should read an object field whose fields validator has an integer field, and check records by it', () => {
        // Arrange
        const json = { fields: { size: { type: 'object', validators: { fields: { rows: { type: 'integer', required: true } } } } } };

        // Act
        const result = readModel(json);
        const good = checkRecord(result.model as ModelPart, { size: { rows: 3 } }, 'a');
        const bad = checkRecord(result.model as ModelPart, { size: { rows: 2.5 } }, 'b');

        // Assert
        expect(result.errors).toEqual([]);
        expect(good).toEqual([]);
        expect(bad.map((error) => error.code)).toEqual(['SUI-MODEL-FIELD']);
    });

    it('should report an unknown type, a default that fails its own validators and a field name that is not a key name', () => {
        // Arrange
        const json = {
            fields: {
                due: { type: 'when' },
                status: { type: 'string', default: 'gone', validators: { oneOf: ['draft', 'live'] } },
                'unit-price': { type: 'number' }
            }
        };

        // Act
        const result = readModel(json);

        // Assert
        expect(result.model).toBeUndefined();
        expect(reasons(result.errors)).toEqual([
            'SUI-MODEL-SHAPE Model at $.fields.due.type is not valid: type must be one of string, number, integer, boolean, array, object, any, url, date, dateTime, reference, code, quantity',
            'SUI-MODEL-SHAPE Model at $.fields.status.default is not valid: the default fails its own validators',
            'SUI-MODEL-SHAPE Model at $.fields.unit-price is not valid: field name "unit-price" must be a key name'
        ]);
    });

    it('should report a default of the wrong type, unknown or malformed validators and one that does not fit the type', () => {
        // Arrange
        const json = {
            fields: {
                count: { type: 'integer', default: 1.5 },
                code: { type: 'string', validators: { enum: ['a'], pattern: '(' } },
                age: { type: 'number', validators: { pattern: '^\\d+$' } },
                note: { type: 'any', validators: { pattern: '^n' } }
            },
            title: 'Products'
        };

        // Act
        const paths = readModel(json).errors.map((error) => error.message);

        // Assert
        expect(paths).toEqual([
            'Model at $.title is not valid: unknown key "title"',
            'Model at $.fields.count.default is not valid: the default is not of type integer',
            'Model at $.fields.code.validators.enum is not valid: unknown validator "enum"',
            'Model at $.fields.code.validators.pattern is not valid: the options of validator "pattern" are not valid: it takes a regular expression as one string, such as "^[0-9]{4}-[0-9]{2}$"',
            'Model at $.fields.age.validators.pattern is not valid: validator "pattern" does not apply to type number'
        ]);
    });

    it('should let a string field be embedded, and no other field or value', () => {
        // Arrange
        const json = { fields: { notes: { type: 'string', embed: true }, plain: { type: 'string', embed: false }, price: { type: 'number', embed: true }, tag: { type: 'string', embed: 'yes' } } } as unknown as JsonValue;

        // Act
        const messages = readModel(json).errors.map((error) => error.message);

        // Assert
        expect(messages).toEqual(['Model at $.fields.price.embed is not valid: only a string field can be embedded', 'Model at $.fields.tag.embed is not valid: must be true or false']);
    });

    it('should take a stamp of the actor on a reference or string field and of the time on a dateTime, and refuse others', () => {
        // Arrange
        const json = {
            fields: {
                sender: { type: 'reference', model: 'common.party.party', stamp: 'actor', required: true },
                sentAt: { type: 'dateTime', stamp: 'now' },
                by: { type: 'string', stamp: 'actor' },
                count: { type: 'number', stamp: 'now' },
                kind: { type: 'string', stamp: 'later' },
                secret: { type: 'string', stamp: 'actor', sensitive: true },
                when: { type: 'dateTime', stamp: 'now', default: '2026-01-01T00:00Z' }
            }
        } as unknown as JsonValue;

        // Act
        const result = readModel(json);

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual([
            'Model at $.fields.count.stamp is not valid: a now stamp needs a dateTime or string field',
            'Model at $.fields.kind.stamp is not valid: must be one of actor, now',
            'Model at $.fields.secret.stamp is not valid: a stamped field is never sensitive',
            'Model at $.fields.when.default is not valid: a stamped field takes its value from the authority, not a default'
        ]);
    });

    it('should list the stamped fields and not require a stamped field in a record', () => {
        // Arrange
        const model = { fields: { body: { type: 'string', required: true }, sender: { type: 'string', stamp: 'actor', required: true }, sentAt: { type: 'dateTime', stamp: 'now' } } } as ModelPart;

        // Act
        const stamped = stampedFields(model);
        const errors = checkRecord(model, { body: 'Hello' }, 'm1');

        // Assert
        expect(stamped).toEqual({ sender: 'actor', sentAt: 'now' });
        expect(errors).toEqual([]);
    });

    it('should refuse a model that is not an object or has no fields', () => {
        // Act
        const messages = [readModel([]), readModel({}), readModel({ fields: [] })].map((result) => result.errors.map((error) => error.message));

        // Assert
        expect(messages).toEqual([
            ['Model at $ is not valid: a model must be an object { "fields" }'],
            ['Model at $.fields is not valid: a model needs fields, an object of typed declarations by field name'],
            ['Model at $.fields is not valid: a model needs fields, an object of typed declarations by field name']
        ]);
    });
});

describe('checkRecord', () => {
    it('should accept a record that fits, with absent and null optional fields', () => {
        // Act
        const errors = checkRecord(PRODUCT, { name: 'Lamp', price: 12.5, status: 'live', released: '2026-01-31', tags: ['home'], sku: null }, 'p1');

        // Assert
        expect(errors).toEqual([]);
    });

    it('should name the record and the field of each value that does not fit', () => {
        // Act
        const errors = checkRecord(PRODUCT, { price: -1, status: 'gone', released: '31.01.2026', tags: 'home', colour: 'red' }, 'p2');

        // Assert
        expect(errors.map((error) => error.message)).toEqual([
            'Field "name" of record "p2" does not fit its model: is required',
            'Field "price" of record "p2" does not fit its model: fails its validators',
            'Field "status" of record "p2" does not fit its model: fails its validators',
            'Field "released" of record "p2" does not fit its model: fails its validators',
            'Field "tags" of record "p2" does not fit its model: must be array',
            'Field "colour" of record "p2" does not fit its model: is not a field of the model'
        ]);
        expect(new Set(errors.map((error) => error.code))).toEqual(new Set(['SUI-MODEL-FIELD']));
    });

    it('should refuse a record that is not an object', () => {
        // Act
        const errors = checkRecord(PRODUCT, ['Lamp'], 'p3');

        // Assert
        expect(errors.map((error) => error.message)).toEqual(['Field "$" of record "p3" does not fit its model: a record must be an object']);
    });
});

describe('checkDataset', () => {
    it('should check every record by its key', () => {
        // Arrange
        const records = Object.freeze({ p1: Object.freeze({ name: 'Lamp' }), p2: Object.freeze({ name: '' }), p3: Object.freeze({ name: 'Desk', price: 'cheap' }) });

        // Act
        const errors = checkDataset(PRODUCT, records);

        // Assert
        expect(errors.map((error) => error.message)).toEqual([
            'Field "name" of record "p2" does not fit its model: fails its validators',
            'Field "price" of record "p3" does not fit its model: must be number'
        ]);
    });
});

describe('applyDefaults', () => {
    it('should fill the defaults of absent and null fields in field order, keep the other keys and leave the record alone', () => {
        // Arrange
        const record = Object.freeze({ extra: 1, name: 'Lamp', status: null, released: null });

        // Act
        const filled = applyDefaults(PRODUCT, record);
        (filled['tags'] as JsonValue[]).push('changed');

        // Assert
        expect(filled).toEqual({ name: 'Lamp', price: 0, status: 'draft', released: null, tags: ['changed'], sku: 'none', extra: 1 });
        expect(Object.keys(filled)).toEqual(['name', 'price', 'status', 'released', 'tags', 'sku', 'extra']);
        expect(PRODUCT.fields['tags']?.default).toEqual([]);
    });
});

describe('inferModel', () => {
    it('should type each field from the samples, all optional, in the order first seen', () => {
        // Arrange
        const records = [
            { name: 'Lamp', qty: 1, price: 10, live: true, tags: ['a'], size: { w: 1 }, note: null },
            { name: 'Desk', qty: 2, price: 12.5, live: false, extra: 'x', mixed: 1 },
            { name: 'Chair', mixed: 'one', note: null },
            'not a record'
        ];

        // Act
        const model = inferModel(records);

        // Assert
        expect(model).toEqual({
            fields: {
                name: { type: 'string' },
                qty: { type: 'integer' },
                price: { type: 'number' },
                live: { type: 'boolean' },
                tags: { type: 'array' },
                size: { type: 'object' },
                note: { type: 'any' },
                extra: { type: 'string' },
                mixed: { type: 'any' }
            }
        });
        expect(readModel(model as unknown as JsonValue).errors).toEqual([]);
        expect(checkDataset(model, { r1: records[0] as JsonValue, r2: records[1] as JsonValue })).toEqual([]);
    });

    it('should take records by key', () => {
        // Act
        const model = inferModel({ a: { id: 'a' }, b: { id: 'b' } });

        // Assert
        expect(model).toEqual({ fields: { id: { type: 'string' } } });
    });
});

import { describe, expect, it } from 'vitest';
import type { ModelPart, ReferencePart } from '../blueprint/types.js';
import type { BuildError } from '../errors/index.js';
import type { JsonValue } from '../types.js';
import { applyDefaults, checkRecord, fillModelParams, modelFields, modelParams, modelTargets, readModel, sensitiveFields } from './model.js';

const reasons = (errors: BuildError[]): string[] => errors.map((error) => `${error.code} ${error.message}`);

/** A party: a name, a subtype person or organization, a code from a party status set and a quantity of height */
const PARTY = {
    summary: 'A person or an organization',
    purposes: ['keep the people and organizations an owner deals with'],
    fields: {
        name: { type: 'string', label: 'Name', required: true },
        status: { type: 'code', reference: 'party-status', default: 'active' },
        since: { type: 'date' }
    },
    subtypes: {
        person: { summary: 'One human', fields: { birthDate: { type: 'date' }, height: { type: 'quantity', units: 'length-units' } } },
        organization: { fields: { taxId: { type: 'string' } } }
    }
} as const;

const STATUS: ReferencePart = { values: { active: { label: 'Active' }, closed: { label: 'Closed' } } };
const LENGTH: ReferencePart = { dimension: 'length', values: { m: { label: 'metre', factor: 1 }, cm: { label: 'centimetre', factor: 0.01 } } };
const CONTEXT = { references: { 'party-status': STATUS, 'length-units': LENGTH } };

describe('readModel with the library format', () => {
    it('should read an entity with words, subtypes, codes, quantities and dates', () => {
        // Act
        const result = readModel(structuredClone(PARTY) as unknown as JsonValue);

        // Assert
        expect(result.errors).toEqual([]);
        expect(Object.keys(result.model?.subtypes ?? {})).toEqual(['person', 'organization']);
    });

    it('should read a role, a relationship and a classification as records of their own', () => {
        // Arrange
        const role = { roleOf: 'party', fields: { creditLimit: { type: 'number' } } };
        const relationship = { relates: { from: 'employee', to: 'library.model.common.party.organization@^1.0.0' }, fields: { title: { type: 'string' } } };
        const classification = { classifies: { of: 'party', by: 'industry' }, fields: {} };

        // Act
        const results = [role, relationship, classification].map((json) => readModel(json));

        // Assert
        expect(results.map((result) => result.errors)).toEqual([[], [], []]);
        expect(Object.keys(modelFields(results[1]?.model as ModelPart))).toEqual(['from', 'to', 'fromDate', 'thruDate', 'title']);
    });

    it('should refuse two forms, a field the form implies, a type without its target and a target on the wrong type', () => {
        // Arrange
        const json = {
            roleOf: 'party',
            classifies: { of: 'party', by: 'Bad Name' },
            fields: {
                player: { type: 'string' },
                owner: { type: 'reference' },
                price: { type: 'number', units: 'currency' },
                when: { type: 'date', validators: { length: { min: 1 } } }
            }
        };

        // Act
        const result = readModel(json);

        // Assert
        expect(result.model).toBeUndefined();
        expect(reasons(result.errors)).toEqual([
            'SUI-MODEL-SHAPE Model at $ is not valid: a model is at most one of roleOf, relates and classifies; it has roleOf, classifies',
            'SUI-MODEL-SHAPE Model at $.classifies.by is not valid: classifies.by must be a part name, an address with an optional @range or a {param}',
            'SUI-MODEL-SHAPE Model at $.fields.player is not valid: "player" is a field the model already has',
            'SUI-MODEL-SHAPE Model at $.fields.owner.model is not valid: a reference field needs model, a part name, an address with an optional @range or a {param}',
            'SUI-MODEL-SHAPE Model at $.fields.price.units is not valid: only a quantity field has units',
            'SUI-MODEL-SHAPE Model at $.fields.when.validators is not valid: a date field has no validators'
        ]);
    });

    it('should refuse a subtype field that the model already has and a default of the wrong type', () => {
        // Arrange
        const json = { fields: { name: { type: 'string' } }, subtypes: { person: { fields: { name: { type: 'string' }, born: { type: 'date', default: '2026-02-30' } } } } };

        // Act
        const result = readModel(json);

        // Assert
        expect(reasons(result.errors)).toEqual([
            'SUI-MODEL-SHAPE Model at $.subtypes.person.fields.name is not valid: "name" is a field the model already has',
            'SUI-MODEL-SHAPE Model at $.subtypes.person.fields.born.default is not valid: the default is not of type date'
        ]);
    });

    it('should list the models and reference sets a model reaches, leaving addresses out', () => {
        // Arrange
        const model = readModel({ roleOf: 'party', fields: { currency: { type: 'code', reference: 'currency' }, team: { type: 'reference', model: 'library.model.common.party.team' } } }).model as ModelPart;

        // Act
        const targets = modelTargets(model);

        // Assert
        expect(targets).toEqual({ models: ['party'], references: ['currency'] });
    });
});

describe('template models and sensitive fields', () => {
    it('should read a template whose targets are params, list them and fill them when taken', () => {
        // Arrange
        const json = { roleOf: '{player}', fields: { about: { type: 'reference', model: '{subject}' }, kind: { type: 'code', reference: 'note-kind' } } };

        // Act
        const read = readModel(json);
        const filled = fillModelParams(read.model as ModelPart, { player: 'party', subject: 'library.model.common.place.place@^1.0.0' });

        // Assert
        expect(read.errors).toEqual([]);
        expect(modelParams(read.model as ModelPart)).toEqual(['player', 'subject']);
        expect([filled.roleOf, filled.fields['about']?.model]).toEqual(['party', 'library.model.common.place.place@^1.0.0']);
        expect(modelTargets(read.model as ModelPart)).toEqual({ models: [], references: ['note-kind'] });
        expect(() => fillModelParams(read.model as ModelPart, { player: 'party' })).toThrow(RangeError);
    });

    it('should mark sensitive fields, never embedded, and list them', () => {
        // Arrange
        const json = { fields: { taxId: { type: 'string', sensitive: true }, born: { type: 'date', sensitive: true }, notes: { type: 'string', sensitive: true, embed: true } } };

        // Act
        const refused = readModel(json);
        const read = readModel({ fields: { taxId: { type: 'string', sensitive: true }, born: { type: 'date', sensitive: true } } });

        // Assert
        expect(refused.errors.map((error) => error.message)).toEqual(['Model at $.fields.notes.embed is not valid: a sensitive field is never embedded']);
        expect(sensitiveFields(read.model as ModelPart)).toEqual(['taxId', 'born']);
    });
});

describe('checkRecord with the library format', () => {
    it('should accept a person with a code and a quantity from their sets', () => {
        // Arrange
        const record = { subtype: 'person', name: 'Ana', status: 'active', birthDate: '1990-04-01', height: { value: 1.7, unit: 'm', uncertainty: 0.01 } };

        // Act
        const errors = checkRecord(PARTY as unknown as ModelPart, record, 'p1', CONTEXT);

        // Assert
        expect(errors).toEqual([]);
    });

    it('should name a code outside its set, a unit outside its set, a field of another subtype and an unknown subtype', () => {
        // Arrange
        const person = { subtype: 'person', name: 'Ana', status: 'gone', height: { value: 1, unit: 'ft' }, taxId: 'x' };
        const unknown = { subtype: 'robot', name: 'R2' };

        // Act
        const errors = [...checkRecord(PARTY as unknown as ModelPart, person, 'p1', CONTEXT), ...checkRecord(PARTY as unknown as ModelPart, unknown, 'p2', CONTEXT)];

        // Assert
        expect(reasons(errors)).toEqual([
            'SUI-MODEL-FIELD Field "status" of record "p1" does not fit its model: is not a code of party-status',
            'SUI-MODEL-FIELD Field "height" of record "p1" does not fit its model: has a unit that is not in length-units',
            'SUI-MODEL-FIELD Field "taxId" of record "p1" does not fit its model: is not a field of the model',
            'SUI-MODEL-FIELD Field "subtype" of record "p2" does not fit its model: fails its validators'
        ]);
    });

    it('should need a role record\'s player and fromDate and keep thruDate after fromDate', () => {
        // Arrange
        const role = readModel({ roleOf: 'party', fields: {} }).model as ModelPart;

        // Act
        const missing = checkRecord(role, {}, 'r1');
        const backwards = checkRecord(role, { player: 'p1', fromDate: '2026-02-01', thruDate: '2026-01-01' }, 'r2');

        // Assert
        expect(reasons([...missing, ...backwards])).toEqual([
            'SUI-MODEL-FIELD Field "player" of record "r1" does not fit its model: is required',
            'SUI-MODEL-FIELD Field "fromDate" of record "r1" does not fit its model: is required',
            'SUI-MODEL-FIELD Field "thruDate" of record "r2" does not fit its model: is before fromDate'
        ]);
    });

    it('should check dates, times and quantities by their form without sets', () => {
        // Arrange
        const model = readModel({ fields: { on: { type: 'date' }, at: { type: 'dateTime' }, weight: { type: 'quantity', units: 'mass' } } }).model as ModelPart;

        // Act
        const good = checkRecord(model, { on: '2024-02-29', at: '2026-11-29T10:00:00+01:00', weight: { value: 2, unit: 'kg' } });
        const bad = checkRecord(model, { on: '2023-02-29', at: '2026-11-29 10:00', weight: { value: 2, unit: 'kg', uncertainty: -1 } }, 'b');

        // Assert
        expect(good).toEqual([]);
        expect(bad.map((error) => error.message)).toEqual([
            'Field "on" of record "b" does not fit its model: must be a date YYYY-MM-DD that exists',
            'Field "at" of record "b" does not fit its model: must be a dateTime YYYY-MM-DDThh:mm, with optional seconds, and a time zone: Z or +hh:mm (a local time has none)',
            'Field "weight" of record "b" does not fit its model: must be a quantity { value, unit, uncertainty? } with a finite value, a unit code and an uncertainty of at least 0'
        ]);
    });

    it('should say that a dateTime needs a time zone when a local time is given', () => {
        // Arrange
        const model = readModel({ fields: { at: { type: 'dateTime' } } }).model as ModelPart;

        // Act
        const errors = checkRecord(model, { at: '2026-12-01T09:00:00' }, 'b');

        // Assert
        expect(errors.map((error) => error.message)).toEqual([
            'Field "at" of record "b" does not fit its model: must be a dateTime YYYY-MM-DDThh:mm, with optional seconds, and a time zone: Z or +hh:mm (a local time has none)'
        ]);
    });

    it('should fill the defaults of the record\'s subtype in field order', () => {
        // Arrange
        const model = readModel({ fields: { name: { type: 'string' } }, subtypes: { person: { fields: { kind: { type: 'string', default: 'human' } } } } }).model as ModelPart;

        // Act
        const filled = applyDefaults(model, { name: 'Ana', subtype: 'person' });

        // Assert
        expect(filled).toEqual({ subtype: 'person', name: 'Ana', kind: 'human' });
        expect(Object.keys(filled)).toEqual(['subtype', 'name', 'kind']);
    });
});

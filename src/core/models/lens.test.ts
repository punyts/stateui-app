import { describe, expect, it } from 'vitest';
import type { LensPart, ReferencePart } from '../blueprint/types.js';
import { applyLens, applyLensToRecords, lensTargets, readLens } from './lens.js';

const MASS: ReferencePart = { dimension: 'mass', values: { kg: { label: 'kilogram', factor: 1 }, lb: { label: 'pound', factor: 0.45359237 } } };

/** A cash-book entry as a ledger line: renamed, wrapped, converted and computed */
const LENS: LensPart = {
    summary: 'A cash book entry as a ledger line',
    from: 'cash-entry',
    to: 'ledger-line@^1.0.0',
    operations: {
        renameAmount: { op: 'rename', field: 'amount', to: 'net' },
        addCurrency: { op: 'add', field: 'currency', default: 'EUR' },
        computeGross: { op: 'compute', field: 'gross', expression: '$.net * (1 + $.taxRate)' },
        removeTaxRate: { op: 'remove', field: 'taxRate' },
        wrapAddress: { op: 'wrap', fields: ['street', 'city'], into: 'address' },
        convertWeight: { op: 'convert', field: 'weight', units: 'mass-units', to: 'kg' },
        convertPounds: { op: 'convert', field: 'pounds', units: 'mass-units', from: 'lb', to: 'kg' },
        moveNote: { op: 'move', from: 'note', to: 'meta.note' }
    }
};

describe('readLens', () => {
    it('should read a lens of the closed operations', () => {
        // Act
        const result = readLens(structuredClone(LENS) as never);

        // Assert
        expect(result.errors).toEqual([]);
        expect(lensTargets(result.lens as LensPart)).toEqual({ models: ['cash-entry', 'ledger-line'], references: ['mass-units'] });
    });

    it('should refuse an unknown operation, a missing or extra key, a bad path and an expression that does not compile', () => {
        // Arrange
        const json = {
            from: 'a',
            to: 'b',
            operations: {
                run: { op: 'eval', field: 'x' },
                renameX: { op: 'rename', field: 'x' },
                removeX: { op: 'remove', field: 'x', to: 'y' },
                moveA: { op: 'move', from: 'a..b', to: 'c' },
                computeX: { op: 'compute', field: 'x', expression: '1 +' },
                '1': { op: 'remove', field: 'x' }
            }
        };

        // Act
        const result = readLens(json);

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual([
            'Lens at $.operations.1 is not valid: step name "1" must be a key name such as renameCity',
            'Lens at $.operations.run.op is not valid: must be one of rename, move, add, remove, wrap, unwrap, convert, compute',
            'Lens at $.operations.renameX.to is not valid: rename needs to',
            'Lens at $.operations.removeX.to is not valid: remove has no to',
            'Lens at $.operations.moveA.from is not valid: must be a field path, key names joined by dots',
            'Lens at $.operations.computeX.expression is not valid: does not compile'
        ]);
    });

    it('should refuse a list of steps, since steps are keyed by name', () => {
        // Act
        const result = readLens({ from: 'a', to: 'b', operations: [{ op: 'remove', field: 'x' }] });

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual(['Lens at $.operations is not valid: needs operations, an object of at least one step by step name']);
    });

    it('should refuse the names a prototype answers to in a path or a step name', () => {
        // Act
        const result = readLens({
            from: 'a',
            to: 'b',
            operations: { pollute: { op: 'add', field: '__proto__.admin', default: true }, ctor: { op: 'move', from: 'x', to: 'constructor.prototype.admin' }, renameX: { op: 'rename', field: 'x', to: 'prototype' } }
        });

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual([
            'Lens at $.operations.pollute.field is not valid: must be a field path, key names joined by dots',
            'Lens at $.operations.ctor.to is not valid: must be a field path, key names joined by dots',
            'Lens at $.operations.renameX.to is not valid: must be a key name'
        ]);
    });

    it('should refuse a wrap into a path under a wrapped field and wrapped fields that end in the same key', () => {
        // Act
        const result = readLens({
            from: 'a',
            to: 'b',
            operations: { under: { op: 'wrap', fields: ['address', 'city'], into: 'address.inner' }, twice: { op: 'wrap', fields: ['home.city', 'work.city'], into: 'cities' } }
        });

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual([
            'Lens at $.operations.under.into is not valid: is under a wrapped field',
            'Lens at $.operations.twice.fields is not valid: two fields end in the same key, so one would overwrite the other'
        ]);
    });
});

describe('applyLens', () => {
    it('should apply every operation in order, keeping key order where a step works in place', () => {
        // Arrange
        const record = { amount: 100, taxRate: 0.2, street: 'Main St 1', city: 'Lyon', weight: { value: 10, unit: 'lb', uncertainty: 1 }, pounds: 2, note: 'paid' };

        // Act
        const result = applyLens(LENS, record, 'e1', { references: { 'mass-units': MASS } });

        // Assert
        expect(result.errors).toEqual([]);
        const out = result.record as Record<string, unknown>;
        expect(Object.keys(out)).toEqual(['net', 'address', 'weight', 'pounds', 'currency', 'gross', 'meta']);
        expect(out['address']).toEqual({ street: 'Main St 1', city: 'Lyon' });
        expect(out['gross']).toBeCloseTo(120, 9);
        expect((out['weight'] as { value: number }).value).toBeCloseTo(4.5359237, 9);
        expect((out['weight'] as { uncertainty: number }).uncertainty).toBeCloseTo(0.45359237, 9);
        expect(out['pounds']).toBeCloseTo(0.90718474, 9);
        expect(out['meta']).toEqual({ note: 'paid' });
        expect(record.amount).toBe(100);
    });

    it('should call the pure logic functions in a compute, not the timed ones, and read a field named like a function', () => {
        // Arrange
        const lens: LensPart = {
            from: 'observation',
            to: 'vital',
            operations: {
                day: { op: 'compute', field: 'date', expression: 'dateOf($.takenAt)' },
                size: { op: 'compute', field: 'size', expression: 'abs(coalesce($.delta, 0))' },
                time: { op: 'compute', field: 'time', expression: "$.at + 'T00:00:00Z'" }
            }
        };
        const timed: LensPart = { from: 'a', to: 'b', operations: { stamp: { op: 'compute', field: 'at', expression: 'now()' } } };

        // Act
        const result = applyLens(lens, { takenAt: '2026-12-01T23:30:00-05:00', delta: -3, at: '2026-12-01' });
        const refused = applyLens(timed, {});

        // Assert
        expect(result.record).toEqual({ takenAt: '2026-12-01T23:30:00-05:00', delta: -3, at: '2026-12-01', date: '2026-12-01', size: 3, time: '2026-12-01T00:00:00Z' });
        expect(refused.record).toBeUndefined();
    });

    it('should lift an object\'s keys into its place and skip steps whose field is absent', () => {
        // Arrange
        const lens: LensPart = { from: 'a', to: 'b', operations: { unwrapAddress: { op: 'unwrap', field: 'address' }, renameMissing: { op: 'rename', field: 'missing', to: 'other' } } };

        // Act
        const result = applyLens(lens, { id: 'x', address: { street: 's', city: 'c' }, done: true });

        // Assert
        expect(Object.keys(result.record ?? {})).toEqual(['id', 'street', 'city', 'done']);
    });

    it('should stop a record at a step that cannot apply and name the step and the record, not the value', () => {
        // Arrange
        const lens: LensPart = { from: 'a', to: 'b', operations: { toKilograms: { op: 'convert', field: 'weight', units: 'mass-units', to: 'kg' } } };

        // Act
        const result = applyLensToRecords(lens, { r1: { weight: { value: 1, unit: 'stone' } }, r2: { weight: { value: 1, unit: 'kg' } } }, { references: { 'mass-units': MASS } });

        // Assert
        expect(Object.keys(result.records)).toEqual(['r2']);
        expect(result.errors.map((error) => `${error.code} ${error.message}`)).toEqual([
            'SUI-LENS-APPLY Lens step operations.toKilograms (convert) could not be applied to record "r1": the unit set has no unit "stone"'
        ]);
    });

    it('should step only through own keys, so a record cannot reach a prototype', () => {
        // Arrange
        const lens: LensPart = { from: 'a', to: 'b', operations: { moveName: { op: 'move', from: 'name', to: 'toString.name' }, addFlag: { op: 'add', field: 'valueOf', default: 1 } } };
        const record = JSON.parse('{"name":"n","__proto__":{"admin":true}}') as Record<string, never>;

        // Act
        const result = applyLens(lens, record);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.record).toEqual({ ['__proto__']: { admin: true }, toString: { name: 'n' }, valueOf: 1 });
        expect(Object.getPrototypeOf(result.record)).toBe(Object.prototype);
        expect(({} as Record<string, unknown>)['admin']).toBeUndefined();
    });

    it('should leave a record with none of the wrapped fields as it is', () => {
        // Arrange
        const lens: LensPart = { from: 'a', to: 'b', operations: { wrapAddress: { op: 'wrap', fields: ['street', 'city'], into: 'place.address' } } };

        // Act
        const result = applyLens(lens, { id: 'x' });

        // Assert
        expect(result.record).toEqual({ id: 'x' });
    });

    it('should refuse a quantity whose unit is not the from the step names', () => {
        // Arrange
        const lens: LensPart = { from: 'a', to: 'b', operations: { fromPounds: { op: 'convert', field: 'weight', units: 'mass-units', from: 'lb', to: 'kg' } } };

        // Act
        const result = applyLens(lens, { weight: { value: 1, unit: 'kg' } }, 'r1', { references: { 'mass-units': MASS } });

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual(['Lens step operations.fromPounds (convert) could not be applied to record "r1": weight is in another unit than from names']);
    });

    it('should round computed and converted numbers to 15 significant digits and refuse a non-finite number at any depth', () => {
        // Arrange
        const rounding: LensPart = { from: 'a', to: 'b', operations: { sum: { op: 'compute', field: 'sum', expression: '$.a + $.b' }, toKilograms: { op: 'convert', field: 'pounds', units: 'mass-units', from: 'lb', to: 'kg' } } };
        const deep: LensPart = { from: 'a', to: 'b', operations: { ratio: { op: 'compute', field: 'ratio', expression: '{ value: $.a / 0 }' } } };

        // Act
        const rounded = applyLens(rounding, { a: 0.1, b: 0.2, pounds: 3 }, 'r1', { references: { 'mass-units': MASS } });
        const refused = applyLens(deep, { a: 1 }, 'r2');

        // Assert
        expect(rounded.record).toEqual({ a: 0.1, b: 0.2, pounds: 1.36077711, sum: 0.3 });
        expect(refused.errors.map((error) => error.message)).toEqual(['Lens step operations.ratio (compute) could not be applied to record "r2": the expression gave a number that is not finite']);
    });
});

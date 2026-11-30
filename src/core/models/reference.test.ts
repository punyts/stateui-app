import { describe, expect, it } from 'vitest';
import type { ReferencePart } from '../blueprint/types.js';
import { convertUnit, readReference, referenceAncestors } from './reference.js';

const TEMPERATURE: ReferencePart = {
    dimension: 'temperature',
    values: {
        kelvin: { label: 'kelvin', symbol: 'K', factor: 1 },
        degC: { label: 'degree Celsius', symbol: '°C', factor: 1, offset: 273.15 },
        degF: { label: 'degree Fahrenheit', symbol: '°F', factor: 5 / 9, offset: 273.15 - (32 * 5) / 9 }
    }
};

describe('readReference', () => {
    it('should read a code list with a hierarchy and a unit set with factors', () => {
        // Arrange
        const taxa = { summary: 'Oaks', values: { quercus: { label: 'Quercus' }, quercusRobur: { label: 'English oak', parent: 'quercus' } } };

        // Act
        const results = [readReference(taxa), readReference(structuredClone(TEMPERATURE) as never)];

        // Assert
        expect(results.map((result) => result.errors)).toEqual([[], []]);
        expect(referenceAncestors(results[0]?.reference as ReferencePart, 'quercusRobur')).toEqual(['quercusRobur', 'quercus']);
    });

    it('should refuse codes that are not key names, missing labels, unknown parents, cycles and factors outside a unit set', () => {
        // Arrange
        const json = {
            values: {
                '1': { label: 'One' },
                a: { label: 'A', parent: 'b' },
                b: { label: 'B', parent: 'a' },
                c: { parent: 'zzz', factor: 2 }
            }
        };

        // Act
        const result = readReference(json);

        // Assert
        expect(result.reference).toBeUndefined();
        expect(result.errors.map((error) => error.message)).toEqual([
            'Reference set at $.values.1 is not valid: code "1" must be a key name',
            'Reference set at $.values.c.label is not valid: needs a label, a non-empty string',
            'Reference set at $.values.c.parent is not valid: must be another code of the set',
            'Reference set at $.values.c.factor is not valid: only a unit set (with a dimension) has factors',
            'Reference set at $.values.a.parent is not valid: the parents lead back to this value',
            'Reference set at $.values.b.parent is not valid: the parents lead back to this value'
        ]);
    });

    it('should need a positive factor on every unit of a unit set', () => {
        // Act
        const result = readReference({ dimension: 'mass', values: { kg: { label: 'kilogram' }, g: { label: 'gram', factor: 0 } } });

        // Assert
        expect(result.errors.map((error) => error.statePath ?? error.message)).toEqual([
            'Reference set at $.values.kg.factor is not valid: a unit needs a factor to the base unit, a positive number',
            'Reference set at $.values.g.factor is not valid: a unit needs a factor to the base unit, a positive number'
        ]);
    });
});

describe('convertUnit', () => {
    it('should convert through the base unit with offsets and scale the uncertainty by the factors only', () => {
        // Act
        const boiling = convertUnit(TEMPERATURE, 100, 'degC', 'degF', 0.5);

        // Assert
        expect(boiling.ok).toBe(true);
        if (!boiling.ok) return;
        expect(boiling.value).toBeCloseTo(212, 9);
        expect(boiling.uncertainty).toBeCloseTo(0.9, 9);
    });

    it('should say which unit the set does not have', () => {
        // Act
        const result = convertUnit(TEMPERATURE, 1, 'degC', 'rankine');

        // Assert
        expect(result).toEqual({ ok: false, reason: 'the unit set has no unit "rankine"' });
    });
});

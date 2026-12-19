import { LINKED, conditionHolds, filled, propertyApplies, readConditions, waitsFor } from './condition.js';

describe('readConditions', () => {
    it('should read one condition or a list, and refuse what is not of the grammar', () => {
        // Act and Assert
        expect(readConditions({ property: 'mode', equals: 'a' })).toEqual([{ property: 'mode', equals: 'a' }]);
        expect(readConditions([{ property: 'mode', oneOf: ['a', 'b'] }, { property: 'icon', set: true }])).toHaveLength(2);
        expect(readConditions({ property: 'mode', equals: 'a', notEquals: 'b' })).toBeUndefined();
        expect(readConditions({ property: 'mode', oneOf: [] })).toBeUndefined();
        expect(readConditions({ property: 'mode', set: false })).toBeUndefined();
        expect(readConditions([])).toBeUndefined();
    });
});

describe('conditionHolds', () => {
    it('should compare the value by each form and hold for a linked value', () => {
        // Act and Assert
        expect(conditionHolds({ property: 'p', equals: 'a' }, 'a')).toBe(true);
        expect(conditionHolds({ property: 'p', notEquals: 'none' }, 'none')).toBe(false);
        expect(conditionHolds({ property: 'p', oneOf: ['bar', 'area'] }, 'line')).toBe(false);
        expect(conditionHolds({ property: 'p', set: true }, '')).toBe(false);
        expect(conditionHolds({ property: 'p', equals: true }, LINKED)).toBe(true);
        expect(filled({})).toBe(false);
        expect(filled(['x'])).toBe(true);
    });
});

describe('propertyApplies', () => {
    it('should fail a condition on a property that does not itself apply, and name what it waits for', () => {
        // Arrange
        const shapes = {
            interactive: { type: 'boolean' },
            draggable: { type: 'boolean', appliesWhen: { property: 'interactive', equals: true } },
            step: { type: 'number', appliesWhen: { property: 'draggable', equals: true } }
        };
        const values: Record<string, unknown> = { interactive: false, draggable: true };

        // Act
        const applies = propertyApplies('step', shapes, (name) => values[name]);

        // Assert
        expect(applies).toBe(false);
        expect(propertyApplies('interactive', shapes, (name) => values[name])).toBe(true);
        expect(waitsFor('step', shapes, (name) => values[name])).toEqual(['draggable']);
    });
});

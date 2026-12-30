import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../types.js';
import { groupRecords, queryRecords } from './query.js';
import { readLogic } from './read.js';
import { LogicError } from './values.js';

function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null) {
        for (const child of Object.values(value)) deepFreeze(child);
        Object.freeze(value);
    }
    return value;
}

/** Twelve products, r1 to r12, priced 10 to 120 and in two colors */
const PRODUCTS = deepFreeze(
    Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`r${index + 1}`, { price: (index + 1) * 10, color: index % 2 === 0 ? 'red' : 'blue' }]))
) as JsonObject;

describe('queryRecords', () => {
    it('should return the window and the total before windowing', () => {
        // Act
        const found = queryRecords(PRODUCTS, { window: { first: 10, count: 5 } });

        // Assert
        expect(found.rows.map(([key]) => key)).toEqual(['r11', 'r12']);
        expect(found).toMatchObject({ first: 10, total: 12 });
    });

    it('should filter with $record and $key and sort descending by a field', () => {
        // Act
        const found = queryRecords(PRODUCTS, { filter: "$record.color == 'red' && $key != 'r1'", sort: '-price', window: { first: 0, count: 2 } });

        // Assert
        expect(found.rows).toEqual([
            ['r11', { price: 110, color: 'red' }],
            ['r9', { price: 90, color: 'red' }]
        ]);
        expect(found.total).toBe(5);
    });

    it('should sort by { by, direction }, keep equal records in map order and put missing values last', () => {
        // Arrange
        const records = deepFreeze({ a: { n: 2 }, b: { n: 1 }, c: {}, d: { n: 1 }, e: 'not a record' }) as JsonObject;

        // Act
        const found = queryRecords(records, { sort: { by: 'n', direction: 'asc' } });
        const ignored = queryRecords(records, { sort: { by: '' } });

        // Assert
        expect(found.rows.map(([key]) => key)).toEqual(['b', 'd', 'a', 'c', 'e']);
        expect(ignored.rows.map(([key]) => key)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('should compare text with numbers in it as numbers, and read the scope it is given', () => {
        // Arrange
        const records = deepFreeze({ x: { code: 'item10' }, y: { code: 'item9' } }) as JsonObject;
        const scope = { read: (path: string) => (path === '$.limit' ? 'item9' : undefined), captures: {} };

        // Act
        const sorted = queryRecords(records, { sort: 'code' });
        const filtered = queryRecords(records, { filter: '$record.code == $.limit' }, scope);

        // Assert
        expect(sorted.rows.map(([key]) => key)).toEqual(['y', 'x']);
        expect(filtered.rows.map(([key]) => key)).toEqual(['y']);
    });

    it('should throw a LogicError for a filter that does not evaluate', () => {
        // Act, Assert
        expect(() => queryRecords(PRODUCTS, { filter: '$record.price >' })).toThrow(LogicError);
    });
});

describe('grouping', () => {
    it('should tell groups apart by their values exactly, with a unique key for each', () => {
        // Arrange
        const records: JsonObject = {
            a: { v: 1, w: 'x' },
            b: { v: '1', w: 'x' },
            c: { v: null, w: 'x' },
            d: { v: '', w: 'x' },
            e: { v: 'p · q', w: 'r' },
            f: { v: 'p', w: 'q · r' }
        };

        // Act
        const rows = groupRecords(Object.entries(records), ['v', 'w'], { n: { count: true } });

        // Assert
        expect(rows.map(([key]) => key)).toEqual(['1 · x', '1 · x (2)', ' · x', ' · x (2)', 'p · q · r', 'p · q · r (2)']);
        expect(rows.map(([, row]) => (row as JsonObject)['n'])).toEqual([1, 1, 1, 1, 1, 1]);
    });

    /** Orders of three customers over two months */
    const ORDERS = deepFreeze({
        o1: { customer: 'ana', month: '2026-01', amount: 30 },
        o2: { customer: 'bo', month: '2026-01', amount: 10 },
        o3: { customer: 'ana', month: '2026-02', amount: 50 },
        o4: { customer: 'cy', month: '2026-02', amount: null },
        o5: { customer: 'ana', month: '2026-02', amount: 20 }
    }) as JsonObject;

    it('should give one row per group with its aggregates, sorted and windowed after grouping', () => {
        // Arrange
        const aggregate = { total: { sum: 'amount' }, orders: { count: true }, priced: { count: 'amount' }, low: { min: 'amount' }, high: { max: 'amount' }, mean: { average: 'amount' } };

        // Act
        const found = queryRecords(ORDERS, { group: 'customer', aggregate, sort: '-total', window: { first: 0, count: 2 } });

        // Assert
        expect(found.rows).toEqual([
            ['ana', { customer: 'ana', total: 100, orders: 3, priced: 3, low: 20, high: 50, mean: 100 / 3 }],
            ['bo', { customer: 'bo', total: 10, orders: 1, priced: 1, low: 10, high: 10, mean: 10 }]
        ]);
        expect(found.total).toBe(3);
    });

    it('should group by several fields and by an expression, keyed by the values joined', () => {
        // Act
        const byPair = groupRecords(Object.entries(ORDERS), ['month', 'customer'], { n: { count: true } });
        const byExpression = groupRecords(Object.entries(ORDERS), { big: '{{ $record.amount >= 30 }}' }, { n: { count: true } });

        // Assert
        expect(byPair.map(([key]) => key)).toEqual(['2026-01 · ana', '2026-01 · bo', '2026-02 · ana', '2026-02 · cy']);
        expect(byExpression).toEqual([
            ['true', { big: true, n: 2 }],
            ['false', { big: false, n: 3 }]
        ]);
    });

    it('should give the totals as one row keyed all when there is no group, even over no records', () => {
        // Act
        const totals = queryRecords(ORDERS, { filter: "$record.month == '2026-02'", aggregate: { total: { sum: 'amount' }, mean: { average: 'amount' } } });
        const none = queryRecords({}, { aggregate: { total: { sum: 'amount' }, mean: { average: 'amount' } } });

        // Assert
        expect(totals.rows).toEqual([['all', { total: 70, mean: 35 }]]);
        expect(none.rows).toEqual([['all', { total: 0, mean: null }]]);
    });

    it('should throw a LogicError for an aggregate it does not know', () => {
        // Act, Assert
        expect(() => queryRecords(ORDERS, { aggregate: { x: { median: 'amount' } } })).toThrow(LogicError);
    });

    it('should refuse a query command whose group or aggregate is malformed', () => {
        // Arrange
        const command = (extra: JsonObject) => ({ rules: { r: { when: { path: '$.data.go' }, do: [{ command: 'query', from: '$.data.orders', into: '$.data.out', ...extra }] } } });

        // Act
        const good = readLogic(command({ group: { month: 'month', big: '{{ $record.amount > 10 }}' }, aggregate: { total: { sum: 'amount' }, n: { count: true } } }));
        const bad = readLogic(command({ group: ['{{ $record.month }}'], aggregate: { total: { median: 'amount' }, n: { sum: 'not a field' } } }));

        // Assert
        expect(good.errors).toEqual([]);
        expect(bad.errors.map((error) => error.statePath)).toEqual([
            '$.logic.rules.r.do.0.group.0',
            '$.logic.rules.r.do.0.aggregate.total',
            '$.logic.rules.r.do.0.aggregate.n.sum'
        ]);
    });
});

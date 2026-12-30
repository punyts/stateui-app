import { describe, expect, it } from 'vitest';
import { buildTable, cellRow, clearBuiltTables, columnIndex, describeIndex, fuseTables, lookupTable, tableColumns, valuePlan } from './table.js';
import type { BuiltTable, CellEntry, TableHit } from './table.js';
import type { JsonObject, JsonValue } from '../types.js';
import type { LogicTable } from './types.js';

const INPUTS: LogicTable['inputs'] = {
    c: { path: '$.data.c', values: ['r', 'g', '*'] },
    n: { path: '$.data.n', breaks: [10, 20] },
    note: '$.data.note'
};

function hit(table: BuiltTable, values: Record<string, JsonValue>): TableHit {
    const found = lookupTable(table, values);
    if (!('address' in found)) throw new Error(`no address: ${JSON.stringify(found)}`);
    return found;
}

/** The outputs of a hit by name: values, or `{ template }` for one left for lookup */
function outputs(table: BuiltTable, values: Record<string, JsonValue>): Record<string, JsonValue | CellEntry> {
    const found = hit(table, values);
    return Object.fromEntries(found.entries.flatMap((entry, at) => (entry === undefined ? [] : [[table.outputs[at] as string, 'value' in entry ? entry.value : entry]])));
}

describe('table columns', () => {
    it('should index a listed value, any other value and number buckets', () => {
        // Arrange
        const [c, n] = tableColumns(INPUTS);

        // Act / Assert
        expect(c).toMatchObject({ name: 'c', count: 3, other: true });
        expect([columnIndex(c!, 'r'), columnIndex(c!, 'g'), columnIndex(c!, 'x'), columnIndex(c!, null)]).toEqual([0, 1, 2, 'missing']);
        expect([columnIndex(n!, 5), columnIndex(n!, 10), columnIndex(n!, 19.5), columnIndex(n!, 20), columnIndex(n!, 'x')]).toEqual([0, 1, 1, 2, 'outside']);
        expect([0, 1, 2].map((index) => describeIndex(n!, index))).toEqual(['below 10', '10 up to 20', '20 and above']);
        expect(describeIndex(c!, 2)).toBe('any other value');
    });

    it('should take the values of a { keys } input from the caller and tell values of other types apart', () => {
        // Act
        const [column] = tableColumns({ k: { path: '$.data.k', values: { keys: '$.data.map' } } }, () => ['a', 'b', '1', 1, { x: 1 }]);

        // Assert
        expect(column).toMatchObject({ count: 5, other: false });
        expect([columnIndex(column!, 'b'), columnIndex(column!, '1'), columnIndex(column!, 1), columnIndex(column!, { x: 1 }), columnIndex(column!, 'c')]).toEqual([1, 2, 3, 4, 'outside']);
    });

    it('should place dates and times of day among breaks of their kind', () => {
        // Arrange
        const [date, time] = tableColumns({ d: { path: '$.data.d', breaks: ['2026-01-01', '2026-07-01'] }, t: { path: '$.data.t', breaks: ['09:00', '17:30'] } });

        // Act / Assert
        expect([columnIndex(date!, '2025-12-31'), columnIndex(date!, '2026-01-01'), columnIndex(date!, '2026-03-15T10:00:00Z'), columnIndex(date!, '2026-07-02'), columnIndex(date!, 5)]).toEqual([0, 1, 1, 2, 'outside']);
        expect([columnIndex(time!, '08:59'), columnIndex(time!, '09:00'), columnIndex(time!, '17:29:59'), columnIndex(time!, '23:00')]).toEqual([0, 1, 1, 2]);
        expect(describeIndex(time!, 1)).toBe('09:00 up to 17:30');
    });
});

describe('buildTable', () => {
    it('should refuse a condition on a plain input and a value its column does not list', () => {
        // Act
        const { table, problems } = buildTable({ inputs: INPUTS, outputs: { out: '$.data.out' } }, [{ note: 1, out: 1 }, { c: 'b', out: 2 }, { n: '>=15', out: 3 }]);

        // Assert
        expect(table).toBeUndefined();
        expect(problems.map((problem) => problem.at)).toEqual(['rows.0.note', 'rows.1.c', 'rows.2.n']);
    });

    it('should name the combinations no row covers', () => {
        // Act
        const { problems } = buildTable({ inputs: INPUTS, outputs: { out: '$.data.out' } }, [{ c: 'r', out: 1 }]);

        // Assert
        expect(problems).toEqual([{ at: 'rows', code: 'gap', message: 'c "g", n below 10; c "g", n 10 up to 20; c "g", n 20 and above (and 3 more)' }]);
    });

    it('should leave in each cell the value of the first row that matches it, as matching the rows in order does', () => {
        // Arrange: random rows over two columns, looked up for every combination
        let seed = 7;
        const random = (n: number): number => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed % n;
        };
        const matches = (row: JsonObject, c: number, n: number): boolean => {
            const cs = row['c'] === undefined || row['c'] === '*' ? [0, 1, 2] : Array.isArray(row['c']) ? (row['c'] as string[]).map((item) => ['r', 'g'].indexOf(item)) : [['r', 'g'].indexOf(row['c'] as string)];
            const ns = { '>=10': [1, 2], '<20': [0, 1], '>=10 <20': [1], '<10': [0] }[row['n'] as string] ?? [0, 1, 2];
            return cs.includes(c) && ns.includes(n);
        };
        for (let round = 0; round < 200; round += 1) {
            const rows: JsonObject[] = [];
            const count = 1 + random(6);
            for (let index = 0; index < count; index += 1) {
                const row: JsonObject = { out: index };
                if (random(2) === 0) row['c'] = (['r', 'g', '*', ['r', 'g']] as const)[random(4)] as JsonObject[string];
                if (random(2) === 0) row['n'] = ['>=10', '<20', '>=10 <20', '<10'][random(4)] as string;
                rows.push(row);
            }
            const { table } = buildTable({ inputs: INPUTS, outputs: { out: '$.data.out' } }, rows);
            for (let c = 0; c < 3; c += 1) {
                for (let n = 0; n < 3; n += 1) {
                    // Act
                    const row = cellRow(table as BuiltTable, c * 3 + n);

                    // Assert
                    expect(row).toBe(rows.findIndex((item) => matches(item, c, n)));
                }
            }
        }
    });

    it('should store the values up front, fold templates over the inputs a cell fixes and leave the others for lookup', () => {
        // Act
        const { table } = buildTable(
            { inputs: INPUTS, outputs: { label: '$.data.label', fee: '$.data.fee' } },
            [{ c: 'r', label: "{{ 'red ' + upper($c) }}", fee: 3 }, { c: 'g', label: '$note', fee: '{{ $n * 2 }}' }, { label: "{{ 'other ' + $c }}", fee: 1.5 }]
        );

        // Assert
        expect(outputs(table as BuiltTable, { c: 'r', n: 5 })).toEqual({ label: 'red R', fee: 3 });
        expect(outputs(table as BuiltTable, { c: 'g', n: 5 })).toEqual({ label: { template: '$note' }, fee: { template: '{{ $n * 2 }}' } });
        expect(outputs(table as BuiltTable, { c: 'x', n: 25 })).toEqual({ label: { template: "{{ 'other ' + $c }}" }, fee: 1.5 });
    });

    it('should plan a value as constant, folded or left for lookup with the reason', () => {
        // Arrange
        const keys = new Set(['a']);

        // Act / Assert
        expect(valuePlan({ list: [1, 'x', '#fff'] }, keys)).toEqual({ kind: 'constant' });
        expect(valuePlan('{{ round($a * 2, 1) }}', keys)).toEqual({ kind: 'fold', reads: new Set(['a']) });
        expect(valuePlan('{{ $a + $.data.rate }}', keys, ['$.data'])).toEqual({ kind: 'fold', reads: new Set(['a']) });
        expect(valuePlan('{{ $a + $.data.rate }}', keys)).toEqual({ kind: 'template', reason: 'it reads $.data.rate' });
        expect(valuePlan('{{ now() }}', keys)).toEqual({ kind: 'template', reason: 'it calls now' });
        expect(valuePlan('$b', keys)).toEqual({ kind: 'template', reason: 'it reads $b' });
    });

    it('should generate every cell from the key inputs and declared data, buckets at their lower break', () => {
        // Arrange
        const data: JsonObject = { rate: 1.5 };

        // Act
        const { table, problems } = buildTable(
            { inputs: { size: { path: '$.data.size', values: ['s', 'm'] }, weight: { path: '$.data.weight', breaks: [10, 20] } }, outputs: { price: '$.data.price' }, generate: { price: "{{ ($size == 's' ? 1 : 2) * $weight * $.data.rate }}" }, data: ['$.data'] },
            undefined,
            { read: (path) => (path === '$.data.rate' ? (data['rate'] as JsonValue) : undefined) }
        );

        // Assert
        expect(problems).toEqual([]);
        expect([5, 10, 15, 25].map((weight) => outputs(table as BuiltTable, { size: 'm', weight }).price)).toEqual([30, 30, 30, 60]);
        expect(outputs(table as BuiltTable, { size: 's', weight: 12 }).price).toBe(15);
        expect(hit(table as BuiltTable, { size: 's', weight: 12 }).row).toBe(-1);
    });

    it('should generate cells with a compute function and at declared points', () => {
        // Act
        const { table } = buildTable(
            { inputs: { x: { path: '$.data.x', breaks: [0, 10], at: [-5, 5, 15] } }, outputs: { y: '$.data.y' }, generate: { run: '$.functions.math.square', pure: true } },
            undefined,
            { compute: () => (inputs) => ({ y: (inputs['x'] as number) ** 2 }) }
        );

        // Assert
        expect([-1, 3, 12].map((x) => outputs(table as BuiltTable, { x }).y)).toEqual([25, 25, 225]);
    });

    it('should refuse "*" in a generated table', () => {
        // Act
        const { problems } = buildTable({ inputs: { c: { path: '$.data.c', values: ['a', '*'] } }, outputs: { y: '$.data.y' }, generate: { y: 1 } }, undefined);

        // Assert
        expect(problems.map((problem) => [problem.at, problem.code])).toEqual([['inputs.c.values', 'shape']]);
    });

    it('should interpolate number outputs linearly between the points of an interpolated input', () => {
        // Arrange
        const { table } = buildTable(
            { inputs: { kind: { path: '$.data.k', values: ['a', 'b'] }, x: { path: '$.data.x', breaks: [0, 10, 20], interpolate: 'linear' } }, outputs: { y: '$.data.y', tag: '$.data.tag' }, generate: { y: "{{ $kind == 'a' ? $x * $x : 7 }}", tag: "{{ 'at ' + $x }}" } },
            undefined
        );

        // Act / Assert
        expect([-3, 0, 5, 10, 15, 20, 30].map((x) => outputs(table as BuiltTable, { kind: 'a', x }).y)).toEqual([0, 0, 50, 100, 250, 400, 400]);
        expect(outputs(table as BuiltTable, { kind: 'a', x: 5 }).tag).toBe('at 0');
        expect(outputs(table as BuiltTable, { kind: 'b', x: 5 }).y).toBe(7);
    });

    it('should refuse overlapping rows of a unique table', () => {
        // Act
        const { problems } = buildTable({ inputs: INPUTS, outputs: { out: '$.data.out' }, match: 'unique' }, [{ c: 'r', out: 1 }, { n: '>=20', out: 2 }, { c: 'g', n: '<20', out: 3 }, { c: '*', n: '<10', out: 4 }]);

        // Assert
        expect(problems.find((problem) => problem.code === 'overlap')).toEqual({ at: 'rows', code: 'overlap', message: 'c "r", n below 10; c "r", n 20 and above; c "g", n below 10' });
    });

    it('should collect the values of every matching row', () => {
        // Arrange
        const rows = [{ c: 'r', out: 4 }, { n: '>=10', out: 10 }, { c: ['r', 'g'], n: '<20', out: 1 }];
        const build = (collect: 'sum' | 'min' | 'max' | 'count'): BuiltTable => buildTable({ inputs: INPUTS, outputs: { out: '$.data.out' }, match: { collect } }, rows).table as BuiltTable;

        // Act
        const at = (table: BuiltTable, c: string, n: number): JsonValue | undefined => {
            const found = hit(table, { c, n });
            const entry = found.entries[0];
            return found.covered && entry !== undefined && 'value' in entry ? entry.value : undefined;
        };

        // Assert
        expect([at(build('sum'), 'r', 15), at(build('sum'), 'x', 5)]).toEqual([15, 0]);
        expect([at(build('min'), 'r', 15), at(build('max'), 'r', 15), at(build('count'), 'r', 15)]).toEqual([1, 10, 3]);
        expect(at(build('min'), 'x', 5)).toBeUndefined();
        expect(buildTable({ inputs: INPUTS, outputs: { out: '$.data.out' }, match: { collect: 'min' } }, rows).problems.map((problem) => problem.code)).toEqual(['gap']);
    });

    it('should work a cell out on first access above the cap, with the values of a table built up front', () => {
        // Arrange
        const definition: Pick<LogicTable, 'inputs' | 'outputs'> = { inputs: INPUTS, outputs: { out: '$.data.out', label: '$.data.label' } };
        const rows = [{ c: 'r', n: '>=10', out: 1, label: "{{ 'r' + $c }}" }, { c: 'g', out: 2, label: '$note' }, { out: 3, label: 'other' }];
        const eager = buildTable(definition, rows).table as BuiltTable;

        // Act
        const lazy = buildTable(definition, rows, { maxValues: 4 });

        // Assert
        expect(lazy.problems).toEqual([{ at: 'inputs', code: 'size', message: '18' }]);
        expect(lazy.table?.stores).toBeUndefined();
        for (const c of ['r', 'g', 'x']) {
            for (const n of [5, 15, 25]) expect(hit(lazy.table as BuiltTable, { c, n })).toEqual(hit(eager, { c, n }));
        }
    });

    it('should fuse a table whose key input is another table\'s output into one lookup', () => {
        // Arrange
        const zones = buildTable({ inputs: { country: { path: '$.data.country', values: ['NL', 'BE', 'DE', 'FR'] } }, outputs: { zone: '$.data.zone' } }, [{ country: ['NL', 'BE'], zone: 'near' }, { country: 'DE', zone: 'far' }, { zone: 'mars' }]).table as BuiltTable;
        const fees = buildTable(
            { inputs: { zone: { lookup: { table: 'zones', output: 'zone' }, values: ['near', 'far'] }, weight: { path: '$.data.weight', breaks: [10] } }, outputs: { fee: '$.data.fee' } },
            [{ zone: 'near', weight: '<10', fee: 3 }, { zone: 'near', fee: 6 }, { zone: 'far', fee: '{{ $weight }}' }]
        ).table as BuiltTable;

        // Act
        const fused = fuseTables(fees, 'zone', zones, 'zone', 'zones') as BuiltTable;

        // Assert
        expect(fused.columns.map((column) => column.name)).toEqual(['country', 'weight']);
        expect(fused.fused).toEqual({ input: 'zone', table: 'zones' });
        expect(outputs(fused, { country: 'BE', weight: 5 })).toEqual({ fee: 3 });
        expect(outputs(fused, { country: 'NL', weight: 12 })).toEqual({ fee: 6 });
        expect(outputs(fused, { country: 'DE', weight: 12 })).toEqual({ fee: { template: '{{ $weight }}' } });
        expect(hit(fused, { country: 'FR', weight: 1 }).covered).toBe(false);
    });

    it('should share one build of the same definition and rows', () => {
        // Arrange
        clearBuiltTables();
        const definition = { inputs: INPUTS, outputs: { out: '$.data.out' } };

        // Act
        const first = buildTable(definition, [{ out: 1 }]);
        const second = buildTable(JSON.parse(JSON.stringify(definition)) as typeof definition, [{ out: 1 }]);
        const other = buildTable(definition, [{ out: 2 }]);

        // Assert
        expect(second.table).toBe(first.table);
        expect(other.table).not.toBe(first.table);
    });
});

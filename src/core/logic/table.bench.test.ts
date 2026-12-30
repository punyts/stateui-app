import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';
import { buildTable, clearBuiltTables } from './table.js';
import { createLogicEngine } from './engine.js';
import type { LogicDocument, LogicHost, LogicTable, LogicTableRow, LogicWrite } from './types.js';

/**
 * The lookup table benchmark: build time and lookups per second through the engine, the numbers
 * `docs/design/stateui-lookup-tables.md` records. The floors are far below what a laptop reaches, so the test only
 * catches a large regression; the numbers are printed for the record
 */

const ZONES = Array.from({ length: 16 }, (_, index) => `z${index}`);
const WEIGHTS = Array.from({ length: 32 }, (_, index) => (index + 1) * 5);

function shippingTable(): LogicTable {
    const rows: LogicTableRow[] = [];
    ZONES.forEach((zone, z) => {
        rows.push({ zone, weight: `>=${WEIGHTS[20] as number}`, fee: 40 + z, label: "{{ 'heavy to ' + $zone }}", days: 5 });
        rows.push({ zone, weight: `<${WEIGHTS[4] as number}`, fee: 5 + z, label: "{{ 'light to ' + $zone }}", days: 2 });
    });
    rows.push({ fee: 20, label: "{{ 'standard to ' + $zone }}", days: 3 });
    return {
        inputs: { zone: { path: '$.data.parcels.{id}.zone', values: ZONES }, weight: { path: '$.data.parcels.{id}.weight', breaks: WEIGHTS } },
        outputs: { fee: '$.data.parcels.{id}.fee', label: '$.data.parcels.{id}.label', days: '$.data.parcels.{id}.days' },
        rows
    };
}

function walk(root: JsonValue, path: string): JsonValue | undefined {
    let current: JsonValue | undefined = root;
    for (const step of path.slice(2).split('.')) {
        if (!isObject(current as JsonValue)) return undefined;
        current = (current as JsonObject)[step];
    }
    return current;
}

function plainHost(root: JsonObject): LogicHost {
    const apply = (write: LogicWrite): void => {
        const steps = write.path.slice(2).split('.');
        let current = root;
        for (const step of steps.slice(0, -1)) {
            if (!isObject(current[step] as JsonValue)) current[step] = {};
            current = current[step] as JsonObject;
        }
        current[steps[steps.length - 1] as string] = write.value as JsonValue;
    };
    return { get: (path) => walk(root, path), commit: (writes) => writes.forEach(apply) };
}

function parcels(count: number): JsonObject {
    const records: JsonObject = {};
    for (let index = 0; index < count; index += 1) records[`p${index}`] = { zone: ZONES[index % ZONES.length] as string, weight: (index * 7) % 170 };
    return records;
}

function perSecond(count: number, ms: number): number {
    return Math.round((count / ms) * 1000);
}

describe('lookup table benchmark', () => {
    it('should record build time and lookups per second', () => {
        // Arrange
        const RECORDS = 5000;
        const CHANGES = 2000;
        const buildRows: LogicTableRow[] = [];
        for (let index = 0; index < 300; index += 1) buildRows.push({ a: [`a${index % 64}`, `a${(index * 7) % 64}`], b: `b${(index * 13) % 64}`, out: index });
        buildRows.push({ out: -1 });
        const wide = {
            inputs: { a: { path: '$.data.a', values: Array.from({ length: 64 }, (_, index) => `a${index}`) }, b: { path: '$.data.b', values: Array.from({ length: 64 }, (_, index) => `b${index}`) } },
            outputs: { out: '$.data.out' }
        };
        const logic: LogicDocument = { tables: { shipping: shippingTable() } };

        // Act
        let started = performance.now();
        for (let round = 0; round < 10; round += 1) {
            clearBuiltTables();
            buildTable(wide, buildRows);
        }
        const buildMs = (performance.now() - started) / 10;

        const root: JsonObject = { data: { parcels: parcels(RECORDS) } };
        const engine = createLogicEngine(logic, plainHost(root));
        started = performance.now();
        engine.start();
        const bulkMs = performance.now() - started;

        const parcel = ((root['data'] as JsonObject)['parcels'] as JsonObject)['p1'] as JsonObject;
        started = performance.now();
        for (let index = 0; index < CHANGES; index += 1) {
            const previous = parcel['weight'] as number;
            parcel['weight'] = (index * 3) % 170;
            engine.changes([{ path: '$.data.parcels.p1.weight', value: parcel['weight'], previous }]);
        }
        const singleMs = performance.now() - started;

        const result = {
            build4096CellsMs: Math.round(buildMs * 100) / 100,
            bulkRecordsPerSecond: perSecond(RECORDS, bulkMs),
            singleChangesPerSecond: perSecond(CHANGES, singleMs)
        };
        console.info(`lookup table benchmark ${JSON.stringify(result)}`);

        // Assert
        expect(walk(root, '$.data.parcels.p0.label')).toBe('light to z0');
        expect(walk(root, '$.data.parcels.p1.fee')).toBeTypeOf('number');
        expect(result.bulkRecordsPerSecond).toBeGreaterThan(2000);
        expect(result.singleChangesPerSecond).toBeGreaterThan(500);
    });
});

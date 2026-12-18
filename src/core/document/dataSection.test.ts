import { dataView, dataWrite } from './dataSection.js';
import type { Scope } from './editInfo.js';
import type { NodeRead } from './reads.js';

const TABLE_PROPERTIES = { items: { type: 'array' }, columns: { type: 'map' } };
const LIST_PROPERTIES = { items: { type: 'array' }, row: { type: 'node', row: true } };
const PATH = '$.screens.cart.children.table';

function scope(): Scope {
    return {
        datasets: [
            { binding: 'parts', name: 'parts', path: '$.data.parts', kind: 'dataset', owned: true, fields: [{ name: 'part', type: 'string' }, { name: 'price', type: 'number' }] },
            { binding: 'cart', name: 'cart', path: '$.data.cart', kind: 'dataset', owned: true, fields: [{ name: 'sku', type: 'string' }] }
        ]
    } as unknown as Scope;
}

function node(properties: Record<string, unknown>, settings: Record<string, unknown>, slots: unknown = {}): NodeRead {
    return { path: PATH, settings, slots, component: { properties } } as unknown as NodeRead;
}

describe('dataView', () => {
    it('should show nothing for a node that is not a list or a table', () => {
        // Arrange
        const info = node({ _text: { type: 'string' } }, {});

        // Act
        const view = dataView(info, scope());

        // Assert
        expect(view.hidden).toBe(true);
    });

    it('should offer the datasets with Nothing in the words given and choose the one linked', () => {
        // Arrange
        const info = node(TABLE_PROPERTIES, { '<-items': '$.data.parts', columns: { part: { _title: 'Part', field: 'part' } } });

        // Act
        const view = dataView(info, scope(), { nothing: 'Nothing' });

        // Assert
        expect(view.hidden).toBe(false);
        expect(view.showsOptions).toEqual({ none: { _label: 'Nothing' }, d0: { _label: 'parts' }, d1: { _label: 'cart' } });
        expect(view.showsValue).toBe('d0');
        expect(view.rowsHidden).toBe(true);
        expect(Object.values(view.columns).map((line) => [line.name, line.on, line.off, line.titleHidden])).toEqual([
            ['part', true, false, false],
            ['price', false, true, true]
        ]);
    });

    it('should say a list row made of parts', () => {
        // Arrange
        const info = node(LIST_PROPERTIES, { '<-items': '$.data.parts' }, { row: { component: 'card', text: null, fields: [] } });

        // Act
        const view = dataView(info, scope());

        // Assert
        expect([view.rowsHidden, view.rowPartsHidden, view.rowShowsHidden, view.rowEditHidden, view.columnsHidden]).toEqual([false, false, true, false, true]);
    });
});

describe('dataWrite', () => {
    it('should write a column switched on, with the way back', () => {
        // Arrange
        const info = node(TABLE_PROPERTIES, { '<-items': '$.data.parts', columns: { part: { _title: 'Part', field: 'part' } } });

        // Act
        const write = dataWrite(info, scope(), { column: 1, on: true });

        // Assert
        expect(write).toEqual({
            what: 'column',
            values: { field: 'price' },
            operations: [{ op: 'set', path: `${PATH}.columns.price`, value: { _title: 'Price', field: 'price', align: 'end' } }],
            back: [{ op: 'remove', path: `${PATH}.columns.price` }]
        });
    });

    it('should write a column title, and nothing for the title it has', () => {
        // Arrange
        const info = node(TABLE_PROPERTIES, { '<-items': '$.data.parts', columns: { part: { _title: 'Part', field: 'part' } } });

        // Act
        const titled = dataWrite(info, scope(), { title: 0, value: 'Name' });
        const same = dataWrite(info, scope(), { title: 0, value: 'Part' });

        // Assert
        expect(titled?.operations).toEqual([{ op: 'set', path: `${PATH}.columns.part._title`, value: 'Name' }]);
        expect(same).toBeNull();
    });

    it('should name the row to select and the view to show in place of a write', () => {
        // Arrange
        const info = node(LIST_PROPERTIES, { '<-items': '$.data.parts' }, { row: { component: 'card', text: null, fields: [] } });

        // Act
        const edit = dataWrite(info, scope(), { edit: 'row' });
        const open = dataWrite(info, scope(), { open: 'statenet' });

        // Assert
        expect(edit?.select).toBe(`${PATH}.row`);
        expect(open?.view).toBe('statenet');
    });

    it('should write nothing for the choice of a link the editor did not make', () => {
        // Arrange
        const info = node(TABLE_PROPERTIES, { '<-items': '$.data.parts.recent' });

        // Act and Assert
        expect(dataWrite(info, scope(), { shows: 'held' })).toBeNull();
    });
});

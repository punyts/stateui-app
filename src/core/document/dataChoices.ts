/**
 * The Data section of a list or a table in the inspector: the dataset it shows, what each row of a list shows, and the
 * columns of a table, with the writes of each choice and the writes that take it back. The choices come from what the
 * node may name (`GET /edit/<id>/scope` `datasets`) and the node's own settings and slots (`GET /edit/<id>/node`).
 * The editor never replaces a row or a column it did not make: a row made of parts is kept, and a column is only
 * turned on or off.
 */

/** An operation of a node write (`POST /edit/<id>/nodes`) */
export interface DataOperation {
    readonly op: 'set' | 'remove';
    readonly path: string;
    readonly value?: unknown;
    readonly [key: string]: unknown;
}

/** A node write and the write that takes it back */
export interface DataWrites {
    readonly operations: DataOperation[];
    readonly back: DataOperation[];
}

/** A field of a dataset's model, as `/scope` gives it */
export interface DataField {
    readonly name: string;
    readonly type: string;
}

/**
 * A dataset of the app as `/scope` gives it: its binding's path, its model's fields and whether the person holds its
 * body (`owned`; when not, its fields are unknown)
 */
export interface DataSet {
    readonly path: string;
    readonly name?: string;
    readonly owned?: boolean;
    readonly fields: readonly DataField[];
}

/**
 * A slot of a node as `/node` gives it: its component, the field a row that is one linked text shows (`text`, null for
 * any other row) and every `$row` field its links name (`fields`)
 */
export interface DataSlot {
    readonly component: string;
    readonly text: string | null;
    readonly fields: readonly string[];
}

/** The most columns a table linked with none is given at once */
export const FIRST_COLUMNS = 6;

/**
 * Whether a part gets a Data section, and which: `list` for a shape with `items` and a `row: true` slot, `table` for
 * one with `items` and a `columns` map; null for any other
 */
export function dataKind(properties: Record<string, unknown>): 'list' | 'table' | null {
    const property = (name: string): Record<string, unknown> => {
        const found = properties[name];
        return found !== null && typeof found === 'object' ? (found as Record<string, unknown>) : {};
    };
    const items = property('items')['type'];
    if (!(Array.isArray(items) ? items.includes('array') : items === 'array')) return null;
    if (property('row')['type'] === 'node' && property('row')['row'] === true) return 'list';
    if (property('columns')['type'] === 'map') return 'table';
    return null;
}

/** The fields a row's one text may show: those a text's content takes (a text, a url, a number), as the Link chooser offers `$row` */
export function rowFields(fields: readonly DataField[]): DataField[] {
    return fields.filter((field) => field.type === 'string' || field.type === 'url' || field.type === 'number' || field.type === 'integer');
}

/** A column's key for a field: the field's name, with `c_` before one that does not start with a letter or is a whole number */
export function columnKey(field: string): string {
    return /^[A-Za-z][A-Za-z0-9_-]*$/.test(field) ? field : 'c_' + field.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** A column's title for a field: its name in words, the first letter upper case ("pageCount" is "Page count") */
export function columnTitle(field: string): string {
    const words = field.replace(/^_+/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A table's column for a field as the editor makes it: its title and field, and numbers set to the end */
export function columnFor(field: DataField): Record<string, unknown> {
    return { _title: columnTitle(field.name), field: field.name, ...((field.type === 'number' || field.type === 'integer') && { align: 'end' }) };
}

/** Whether a field's name is one a column's `field` takes */
function columnField(field: DataField): boolean {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(field.name);
}

/** The binding path a node's items link to (`$.data.books`), or null when they link to none or to anything else */
export function itemsPath(settings: Record<string, unknown>): string | null {
    const target = settings['<-items'];
    return typeof target === 'string' && /^\$\.data\.[A-Za-z_][\w-]*$/.test(target) ? target : null;
}

/**
 * What Shows writes for a list or a table at `path`: the items linked to the dataset in place of any literal, with a
 * one-text row for a list that has no row (the first field a text shows) and up to six columns for a table that has
 * none; or, with no dataset, the link taken away and the row and columns kept. Empty when nothing would change
 */
export function showsWrites(path: string, kind: 'list' | 'table', settings: Record<string, unknown>, slots: Record<string, unknown>, dataset: DataSet | null): DataWrites {
    const operations: DataOperation[] = [];
    const back: DataOperation[] = [];
    const key = path + '.<-items';
    const before = settings['<-items'];
    if (dataset === null) {
        if (typeof before !== 'string') return { operations, back };
        return { operations: [{ op: 'remove', path: key }], back: [{ op: 'set', path: key, value: before }] };
    }
    if (before === dataset.path) return { operations, back };
    if ('items' in settings) {
        operations.push({ op: 'remove', path: path + '.items' });
        back.push({ op: 'set', path: path + '.items', value: settings['items'] });
    }
    operations.push({ op: 'set', path: key, value: dataset.path });
    back.unshift(typeof before === 'string' ? { op: 'set', path: key, value: before } : { op: 'remove', path: key });
    if (kind === 'list' && (slots['row'] === null || slots['row'] === undefined)) {
        const first = rowFields(dataset.fields)[0];
        if (first !== undefined) {
            operations.push({ op: 'set', path: path + '.row', value: { component: 'text', '<-_text': '$row.' + first.name } });
            back.push({ op: 'remove', path: path + '.row' });
        }
    }
    const columns = settings['columns'];
    const hasColumns = columns !== null && typeof columns === 'object' && Object.keys(columns).length > 0;
    if (kind === 'table' && !hasColumns) {
        const chosen = dataset.fields.filter(columnField).slice(0, FIRST_COLUMNS);
        if (chosen.length > 0) {
            operations.push({ op: 'set', path: path + '.columns', value: Object.fromEntries(chosen.map((field) => [columnKey(field.name), columnFor(field)])) });
            back.push('columns' in settings ? { op: 'set', path: path + '.columns', value: columns } : { op: 'remove', path: path + '.columns' });
        }
    }
    return { operations, back };
}

/**
 * What "Each row shows" writes: the field of a row that is one linked text changed in place, or a one-text row for a
 * list that has none. Null for a row made of parts, which the editor never replaces; empty when nothing changes
 */
export function rowWrites(path: string, slot: DataSlot | null, field: string): DataWrites | null {
    if (slot === null) {
        return { operations: [{ op: 'set', path: path + '.row', value: { component: 'text', '<-_text': '$row.' + field } }], back: [{ op: 'remove', path: path + '.row' }] };
    }
    if (slot.text === null) return null;
    if (slot.text === field) return { operations: [], back: [] };
    return { operations: [{ op: 'set', path: path + '.row.<-_text', value: '$row.' + field }], back: [{ op: 'set', path: path + '.row.<-_text', value: '$row.' + slot.text }] };
}

/**
 * The fields of a dataset's model as far as they are known: null when the person does not hold the dataset's body or
 * its model gives no field, so nothing is said to be missing from it
 */
export function knownFields(dataset: DataSet): readonly DataField[] | null {
    return dataset.owned === false || dataset.fields.length === 0 ? null : dataset.fields;
}

/**
 * The `$row` fields a row names that a dataset's model does not have: the row is kept, and the section says so. None
 * when the fields are unknown (null)
 */
export function rowMisfits(slot: DataSlot | null, fields: readonly DataField[] | null): string[] {
    if (slot === null || fields === null) return [];
    const names = fields.map((field) => field.name);
    return slot.fields.filter((field) => !names.includes(field));
}

/**
 * The column switches of a table: one per field of the model that a column's `field` takes, on when a column shows
 * it, then every other column, on, so it can be turned off: a second column of a field, a column of a dotted field, a
 * column with no field (one drawn by its cell alone) and a column whose field the model lacks (`misfit`: its field's
 * first segment is not a field of the model). `key` is the column's key while it is on. With the fields unknown
 * (null), every column is listed as it is and none is a misfit
 */
export function columnsOf(settings: Record<string, unknown>, fields: readonly DataField[] | null): { field: string; type: string; key: string | null; title: string; misfit: boolean }[] {
    const columns = settings['columns'] !== null && typeof settings['columns'] === 'object' ? (settings['columns'] as Record<string, unknown>) : {};
    const entries = Object.entries(columns).map(([key, column]) => ({ key, column: column !== null && typeof column === 'object' ? (column as Record<string, unknown>) : {} }));
    const titleOf = (column: Record<string, unknown>): string => (typeof column['_title'] === 'string' ? column['_title'] : '');
    const found: { field: string; type: string; key: string | null; title: string; misfit: boolean }[] = [];
    const matched: string[] = [];
    for (const field of (fields ?? []).filter(columnField)) {
        const on = entries.find((entry) => entry.column['field'] === field.name);
        if (on) matched.push(on.key);
        found.push({ field: field.name, type: field.type, key: on ? on.key : null, title: on ? titleOf(on.column) : '', misfit: false });
    }
    const names = (fields ?? []).map((field) => field.name);
    for (const entry of entries) {
        if (matched.includes(entry.key)) continue;
        const field = typeof entry.column['field'] === 'string' ? entry.column['field'] : '';
        const misfit = fields !== null && field !== '' && !names.includes(field.split('.')[0] ?? '');
        found.push({ field, type: 'any', key: entry.key, title: titleOf(entry.column), misfit });
    }
    return found;
}

/**
 * What a column switch writes: a column for the field added last (the columns keep the order they were turned on in),
 * or the column taken away with the whole map of columns kept for the way back, so the column returns where it was. A
 * key another column has gets a number
 */
export function columnWrites(path: string, settings: Record<string, unknown>, field: DataField, on: boolean, key: string | null): DataWrites {
    const columns = settings['columns'] !== null && typeof settings['columns'] === 'object' ? (settings['columns'] as Record<string, unknown>) : null;
    if (!on) {
        if (key === null || columns === null || !(key in columns)) return { operations: [], back: [] };
        return { operations: [{ op: 'remove', path: path + '.columns.' + key }], back: [{ op: 'set', path: path + '.columns', value: columns }] };
    }
    if (key !== null) return { operations: [], back: [] };
    const stem = columnKey(field.name);
    let made = stem;
    for (let index = 2; columns !== null && made in columns; index += 1) made = stem + index;
    if (columns === null) {
        return {
            operations: [{ op: 'set', path: path + '.columns', value: { [made]: columnFor(field) } }],
            back: ['columns' in settings ? { op: 'set', path: path + '.columns', value: settings['columns'] } : { op: 'remove', path: path + '.columns' }]
        };
    }
    return { operations: [{ op: 'set', path: path + '.columns.' + made, value: columnFor(field) }], back: [{ op: 'remove', path: path + '.columns.' + made }] };
}

/** What a column's title writes, and the way back; empty when the title is the one it has */
export function columnTitleWrites(path: string, settings: Record<string, unknown>, key: string, title: string): DataWrites {
    const columns = settings['columns'] !== null && typeof settings['columns'] === 'object' ? (settings['columns'] as Record<string, unknown>) : {};
    const column = columns[key] !== null && typeof columns[key] === 'object' ? (columns[key] as Record<string, unknown>) : null;
    if (column === null || column['_title'] === title) return { operations: [], back: [] };
    const at = path + '.columns.' + key + '._title';
    return { operations: [{ op: 'set', path: at, value: title }], back: [typeof column['_title'] === 'string' ? { op: 'set', path: at, value: column['_title'] } : { op: 'remove', path: at }] };
}

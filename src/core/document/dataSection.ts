import { columnTitleWrites, columnWrites, columnsOf, dataKind, itemsPath, knownFields, rowFields, rowMisfits, rowWrites, showsWrites } from './dataChoices.js';
import type { DataSet, DataSlot, DataWrites } from './dataChoices.js';
import type { Scope, ScopeDataset } from './editInfo.js';
import type { NodeRead } from './reads.js';
import type { SectionWrite } from './sections.js';

/**
 * The Data section of a list or a table (`dataKind`) as the inspector's section: what it shows, each field a node's
 * own state in its composition, and the node write of what the person chose. The choices are keys of the options it
 * gives: `none` for Nothing, `d<i>` for the app's datasets in the order of the scope, `held` for a link the editor did
 * not make (kept as a choice of its own, which writes nothing); `r<i>` for the fields a row's one text may show
 */

type JsonRecord = Record<string, unknown>;

/** The columns shown before the rest are folded away */
export const COLUMNS_SHOWN = 12;

/** The choice of Nothing */
const NONE = 'none';

/** One column of a table as the section shows it: a repeat's row */
export interface DataColumnLine {
    readonly index: number;
    /** Its field's name, or its key for a column with no field */
    readonly name: string;
    readonly on: boolean;
    /** The opposite of `on`: what turning its switch writes */
    readonly off: boolean;
    readonly title: string;
    readonly titleHidden: boolean;
    readonly misfitHidden: boolean;
    readonly values: Readonly<Record<string, string>>;
}

/** What the Data section shows of a node */
export interface DataView {
    readonly hidden: boolean;
    readonly noneHidden: boolean;
    readonly showsOptions: Readonly<Record<string, { readonly _label: string }>>;
    readonly showsValue: string;
    readonly rowsHidden: boolean;
    readonly rowPartsHidden: boolean;
    readonly rowShowsHidden: boolean;
    readonly rowOptions: Readonly<Record<string, { readonly _label: string }>>;
    readonly rowValue: string;
    readonly misfitHidden: boolean;
    readonly misfitValues: Readonly<Record<string, string>>;
    readonly rowEditHidden: boolean;
    readonly columnsHidden: boolean;
    readonly columns: Readonly<Record<string, DataColumnLine>>;
    readonly moreColumns: Readonly<Record<string, DataColumnLine>>;
    readonly moreHidden: boolean;
    readonly moreValues: Readonly<Record<string, number>>;
}

/** The Data section of a node that has none */
const DATA_VIEW_EMPTY: DataView = {
    hidden: true,
    noneHidden: true,
    showsOptions: {},
    showsValue: NONE,
    rowsHidden: true,
    rowPartsHidden: true,
    rowShowsHidden: true,
    rowOptions: {},
    rowValue: NONE,
    misfitHidden: true,
    misfitValues: {},
    rowEditHidden: true,
    columnsHidden: true,
    columns: {},
    moreColumns: {},
    moreHidden: true,
    moreValues: { count: 0 }
};

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a node's Data section reads: its kind, its settings, its row slot, the app's datasets and the one it shows */
function dataOf(info: NodeRead, scope: Scope) {
    const kind = dataKind((info.component?.properties ?? {}) as JsonRecord);
    const settings = info.settings ?? {};
    const sets: ScopeDataset[] = scope.datasets.filter((each) => each.kind === 'dataset');
    const path = itemsPath(settings);
    const shown = sets.find((each) => each.path === path);
    const slots = isRecord(info.slots) ? info.slots : {};
    const slot = isRecord(slots['row']) ? (slots['row'] as unknown as DataSlot) : null;
    return { kind, settings, sets, shown, slots, slot };
}

/** The index a choice key names (`d2` is 2), or -1 */
function indexOf(choice: unknown, letter: string): number {
    const found = typeof choice === 'string' ? new RegExp(`^${letter}(\\d+)$`).exec(choice) : null;
    return found ? Number(found[1]) : -1;
}

/** The Data section of a list or a table: empty for any other node, or with nothing selected; `words.nothing` labels the choice of Nothing */
export function dataView(info: NodeRead | null | undefined, scope: Scope | null | undefined, words: { readonly nothing?: string } = {}): DataView {
    if (!info || !scope) return DATA_VIEW_EMPTY;
    const { kind, settings, sets, shown, slot } = dataOf(info, scope);
    if (kind === null) return DATA_VIEW_EMPTY;
    const showsOptions: Record<string, { _label: string }> = { [NONE]: { _label: words.nothing ?? '' }, ...Object.fromEntries(sets.map((each, index) => [`d${index}`, { _label: each.name }])) };
    let showsValue = NONE;
    const held = settings['<-items'];
    if (shown) showsValue = `d${sets.indexOf(shown)}`;
    else if (typeof held === 'string') {
        showsOptions['held'] = { _label: held };
        showsValue = 'held';
    }
    // A list's row: one text that shows a field, or a row made of parts
    const fieldsShown = shown ? rowFields(shown.fields) : [];
    const rowOptions: Record<string, { _label: string }> = { [NONE]: { _label: '…' }, ...Object.fromEntries(fieldsShown.map((field, index) => [`r${index}`, { _label: field.name }])) };
    let rowValue = NONE;
    if (slot && slot.text !== null) {
        const at = fieldsShown.findIndex((field) => field.name === slot.text);
        if (at >= 0) rowValue = `r${at}`;
        else {
            rowOptions['held'] = { _label: slot.text };
            rowValue = 'held';
        }
    }
    const misfits = shown ? rowMisfits(slot, knownFields(shown as DataSet)) : [];
    const parts = slot !== null && slot.text === null;
    // A table's columns: each field of the model, and every other column the table has
    const lines: DataColumnLine[] = (kind === 'table' && shown ? columnsOf(settings, knownFields(shown as DataSet)) : []).map((column, index) => {
        const name = column.field || column.key || '';
        return {
            index,
            name,
            on: column.key !== null,
            off: column.key === null,
            title: column.title,
            titleHidden: column.key === null || column.misfit,
            misfitHidden: !column.misfit,
            values: { field: name, dataset: shown?.name ?? '' }
        };
    });
    const keyed = (from: DataColumnLine[]) => Object.fromEntries(from.map((line) => [`c${line.index}`, line]));
    return {
        hidden: false,
        noneHidden: sets.length > 0,
        showsOptions,
        showsValue,
        rowsHidden: kind !== 'list',
        rowPartsHidden: !parts,
        rowShowsHidden: parts || fieldsShown.length === 0,
        rowOptions,
        rowValue,
        misfitHidden: misfits.length === 0,
        misfitValues: { dataset: shown?.name ?? '' },
        rowEditHidden: !(slot && (parts || misfits.length > 0)),
        columnsHidden: kind !== 'table' || lines.length === 0,
        columns: keyed(lines.slice(0, COLUMNS_SHOWN)),
        moreColumns: keyed(lines.slice(COLUMNS_SHOWN)),
        moreHidden: lines.length <= COLUMNS_SHOWN,
        moreValues: { count: Math.max(0, lines.length - COLUMNS_SHOWN) }
    };
}

/** A section write of data writes, or null when they write nothing */
function written(writes: DataWrites | null, what: string, values: Readonly<Record<string, string>> = {}): SectionWrite | null {
    if (!writes || writes.operations.length === 0) return null;
    return { what, values, operations: writes.operations, back: writes.back };
}

/**
 * The write of what the person did in the Data section (`intent`): `{ shows }` a choice of Shows, `{ row }` a choice of
 * what each row shows, `{ column, on }` a column switched, `{ title, value }` a column's title typed, `{ edit: 'row' }`
 * the row to select, `{ open: 'statenet' }` the view to show. Null when it writes nothing
 */
export function dataWrite(info: NodeRead | null | undefined, scope: Scope | null | undefined, intent: unknown): SectionWrite | null {
    if (!info || !scope || !isRecord(intent)) return null;
    const { kind, settings, sets, shown, slots, slot } = dataOf(info, scope);
    if (kind === null) return null;
    if (intent['open'] === 'statenet') return { what: 'open', view: 'statenet', operations: [], back: [] };
    if (intent['edit'] === 'row') return { what: 'edit', select: `${info.path}.row`, operations: [], back: [] };
    if ('shows' in intent) {
        if (intent['shows'] === 'held') return null;
        const dataset = intent['shows'] === NONE ? null : (sets[indexOf(intent['shows'], 'd')] ?? undefined);
        if (dataset === undefined) return null;
        return written(showsWrites(info.path, kind, settings, slots, (dataset as DataSet | null)), 'shows');
    }
    if ('row' in intent) {
        const field = shown ? rowFields(shown.fields)[indexOf(intent['row'], 'r')] : undefined;
        return field ? written(rowWrites(info.path, slot, field.name), 'rowShows') : null;
    }
    const columns = kind === 'table' && shown ? columnsOf(settings, knownFields(shown as DataSet)) : [];
    if (typeof intent['column'] === 'number') {
        const column = columns[intent['column']];
        if (!column) return null;
        return written(columnWrites(info.path, settings, { name: column.field, type: column.type }, intent['on'] === true, column.key), 'column', { field: column.field || column.key || '' });
    }
    if (typeof intent['title'] === 'number' && typeof intent['value'] === 'string') {
        const column = columns[intent['title']];
        if (!column || column.key === null) return null;
        return written(columnTitleWrites(info.path, settings, column.key, intent['value']), 'columnTitle', { field: column.field || column.key });
    }
    return null;
}

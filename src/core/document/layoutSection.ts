import { LAYOUTS, isLayoutType } from '../layout/lists.js';
import type { FieldSpec } from '../layout/types.js';
import type { NodeOperation, SectionWrite } from './sections.js';
import type { NodeRead } from './reads.js';

/**
 * The Layout and Place sections of the inspector: the type a node lays its parts out with and that type's settings,
 * then the fields a child of its parent's layout places it by. Each field is a row of a repeat that draws it by the
 * kind of its spec (a choice, a switch, a number or a text); a change writes the whole layout or placement object,
 * with the one it replaces as the way back
 */

type JsonRecord = Record<string, unknown>;

/** The key of a choice's "not set" option */
export const UNSET = '_unset';

/** One field of the Layout or Place section: a repeat's row */
export interface LayoutFieldLine {
    readonly name: string;
    readonly label: string;
    readonly choiceHidden: boolean;
    readonly switchHidden: boolean;
    readonly numberHidden: boolean;
    readonly textHidden: boolean;
    readonly options: Readonly<Record<string, { readonly _label: string }>>;
    readonly choice: string;
    readonly checked: boolean;
    readonly number: number | '';
    readonly min: number | null;
    readonly max: number | null;
    readonly text: string;
}

/** What the Layout and Place sections show of a node */
export interface LayoutView {
    readonly layoutHidden: boolean;
    readonly typeOptions: Readonly<Record<string, { readonly _label: string }>>;
    readonly typeValue: string;
    readonly settings: Readonly<Record<string, LayoutFieldLine>>;
    readonly placeHidden: boolean;
    readonly places: Readonly<Record<string, LayoutFieldLine>>;
}

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A property's name in words, as the inspector labels it: `minWidth` → "Min width" */
export function labelOf(name: string): string {
    const words = name.replace(/^_/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The type a node lays its parts out with, or null when it lays none out */
function layoutTypeOf(info: NodeRead): string | null {
    const layout = info.settings['layout'];
    if (isRecord(layout) && typeof layout['type'] === 'string') return layout['type'];
    return info.component?.layout ? 'column' : null;
}

function fieldLine(name: string, spec: FieldSpec, value: unknown, notSet: string): LayoutFieldLine {
    const enumerated = spec.type === 'enum' && Array.isArray(spec.values);
    const values = enumerated ? (spec.values as readonly string[]) : [];
    const numeric = spec.type === 'integer' || spec.type === 'number';
    return {
        name,
        label: labelOf(name),
        choiceHidden: !enumerated,
        switchHidden: spec.type !== 'boolean',
        numberHidden: !numeric,
        textHidden: enumerated || numeric || spec.type === 'boolean',
        options: enumerated ? { [UNSET]: { _label: notSet }, ...Object.fromEntries(values.map((option) => [option, { _label: option }])) } : {},
        choice: typeof value === 'string' && values.includes(value) ? value : UNSET,
        checked: value === true,
        number: numeric && typeof value === 'number' ? value : '',
        min: 'min' in spec ? spec.min : null,
        max: 'max' in spec ? spec.max : null,
        text: !numeric && typeof value === 'string' ? value : ''
    };
}

function fieldLines(specs: Readonly<Record<string, FieldSpec>>, values: JsonRecord, notSet: string): Record<string, LayoutFieldLine> {
    return Object.fromEntries(Object.entries(specs).map(([name, spec]) => [`f_${name}`, fieldLine(name, spec, values[name], notSet)]));
}

/** What the Layout and Place sections show: `words.notSet` labels a choice's "not set" option */
export function layoutView(info: NodeRead | null | undefined, words: Readonly<Record<string, string>> = {}): LayoutView {
    const notSet = words['notSet'] ?? '';
    const type = isRecord(info) ? layoutTypeOf(info) : null;
    const laid = info !== null && info !== undefined && isLayoutType(type);
    const layout = laid && isRecord(info.settings['layout']) ? info.settings['layout'] : {};
    const parent = isRecord(info) && isLayoutType(info.parentLayout) ? LAYOUTS[info.parentLayout] : null;
    const placing = parent !== null && Object.keys(parent.placement).length > 0;
    const placement = placing && isRecord(info?.settings['placement']) ? info.settings['placement'] : {};
    return {
        layoutHidden: !laid,
        typeOptions: Object.fromEntries(Object.keys(LAYOUTS).map((name) => [name, { _label: name }])),
        typeValue: laid ? type : '',
        settings: laid ? fieldLines(LAYOUTS[type].settings, layout, notSet) : {},
        placeHidden: !placing,
        places: placing ? fieldLines(parent.placement, placement, notSet) : {}
    };
}

/** A field's value as the spec takes it, or undefined for one not set */
function valueFor(spec: FieldSpec, raw: unknown): unknown {
    if (raw === undefined || raw === null || raw === '' || raw === UNSET) return undefined;
    if (spec.type === 'boolean') return raw === true;
    if (spec.type === 'integer' || spec.type === 'number') {
        const number = typeof raw === 'number' ? raw : Number(raw);
        return Number.isFinite(number) ? number : undefined;
    }
    if (spec.type === 'enum') return Array.isArray(spec.values) && spec.values.includes(raw as string) ? raw : undefined;
    return typeof raw === 'string' ? raw : undefined;
}

/** The object with the one key set, or taken out when the value is not set */
function withValue(object: JsonRecord, name: string, value: unknown): JsonRecord {
    const next = { ...object };
    if (value === undefined) delete next[name];
    else next[name] = value;
    return next;
}

/** The write of an object at a path, with the way back to the one it replaces (or to none) */
function objectWrite(what: string, at: string, before: unknown, next: JsonRecord, more: readonly NodeOperation[] = [], moreBack: readonly NodeOperation[] = []): SectionWrite | null {
    if (JSON.stringify(before ?? {}) === JSON.stringify(next)) return null;
    return {
        what,
        operations: [{ op: 'set', path: at, value: next }, ...more],
        back: [...moreBack, before === undefined ? { op: 'remove', path: at } : { op: 'set', path: at, value: before }]
    };
}

/**
 * The node write of a change made in the Layout or Place section: `{ type }` lays the parts out another way, keeping
 * the settings the new type has and the children's placement fields it gives a child; `{ setting, value }` and
 * `{ place, value }` set one field, or take it out when it is no longer set
 */
export function layoutWrite(info: NodeRead | null | undefined, intent: unknown): SectionWrite | null {
    if (!isRecord(info) || !isRecord(intent)) return null;
    const settings = info.settings;
    const type = layoutTypeOf(info);
    const current = isRecord(settings['layout']) ? settings['layout'] : undefined;
    if (typeof intent['type'] === 'string') {
        const next = intent['type'];
        if (!isLayoutType(next) || next === type || type === null) return null;
        const kept: JsonRecord = { type: next };
        for (const [name, value] of Object.entries(current ?? {})) if (name !== 'type' && name in LAYOUTS[next].settings) kept[name] = value;
        const fields = LAYOUTS[next].placement;
        const more: NodeOperation[] = [];
        const moreBack: NodeOperation[] = [];
        const placements = isRecord(info.childPlacements) ? info.childPlacements : {};
        for (const [key, placement] of Object.entries(placements)) {
            if (!isRecord(placement)) continue;
            const left = Object.fromEntries(Object.entries(placement).filter(([name]) => name in fields));
            if (Object.keys(left).length === Object.keys(placement).length) continue;
            const at = `${info.path}.children.${key}.placement`;
            more.push({ op: 'set', path: at, value: left });
            moreBack.push({ op: 'set', path: at, value: placement });
        }
        return objectWrite('layoutChange', `${info.path}.layout`, current, kept, more, moreBack);
    }
    if (typeof intent['setting'] === 'string') {
        if (!isLayoutType(type)) return null;
        const spec = LAYOUTS[type].settings[intent['setting']];
        if (spec === undefined) return null;
        // A setting left as it is writes nothing, so a field drawn again for another part, which raises its change, does
        // not write the type the part only shows by default
        const value = valueFor(spec, intent['value']);
        if (JSON.stringify(value) === JSON.stringify(current?.[intent['setting']])) return null;
        return objectWrite('layoutChange', `${info.path}.layout`, current, withValue({ type, ...(current ?? {}) }, intent['setting'], value));
    }
    if (typeof intent['place'] === 'string') {
        if (!isLayoutType(info.parentLayout)) return null;
        const spec = LAYOUTS[info.parentLayout].placement[intent['place']];
        if (spec === undefined) return null;
        const placement = isRecord(settings['placement']) ? settings['placement'] : undefined;
        return objectWrite('placeChange', `${info.path}.placement`, placement, withValue(placement ?? {}, intent['place'], valueFor(spec, intent['value'])));
    }
    return null;
}

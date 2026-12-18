/**
 * Save a record in the inspector's "When pressed": which parts may give each field of a dataset's model, when the
 * form around the button may be the record, when the form is ready, the names of the rules it writes, and whether a
 * save read back still fits the model. The choices come from what the node may name (`GET /edit/<id>/scope`).
 *
 * A record is checked by the model (stateui-app's `checkRecord`) when it is saved: a value must fit its field's type,
 * and an absent or null value counts as none. An empty text field holds "", which fits a text field (required or
 * not); an empty number field holds "" too, which fits no number field. So a part is offered for a field only when
 * its value can hold the field's type, an optional number is not saved from a part at all, and a list or an object
 * never is.
 *
 * These functions are also the page script's own: `SAVE_RECORD_JS` is their text. So each must stay self-contained,
 * using only its arguments and the others of this file by name
 */

/** A field of a model, as `/scope` gives it */
export interface SaveField {
    readonly name: string;
    readonly type: string;
    readonly required: boolean;
}

/** A part of the scope, as much of it as a save reads */
export interface SavePart {
    readonly name: string;
    readonly path: string;
    readonly component?: string;
    readonly label?: string;
    readonly field?: boolean;
    readonly inRow?: boolean;
    readonly unique?: boolean;
    readonly properties?: readonly { readonly name: string; readonly type: unknown }[];
}

/** A binding of the app's data, as `/scope` gives it */
export interface SaveDataset {
    readonly path: string;
    readonly name?: string;
    readonly kind: string;
    readonly fields: readonly SaveField[];
}

/** What of `/scope` a save reads */
export interface SaveScope {
    readonly parts?: readonly SavePart[];
    readonly datasets?: readonly SaveDataset[];
    readonly parent?: { readonly path: string; readonly component: string; readonly fields: readonly string[] } | null;
    readonly unitNames?: readonly string[];
}

/** The open form, as much of it as these functions read: the binding saved into, each field's source part by path, the form as the record, the units it rewrites */
export interface SaveMade {
    dataset: string | null;
    sources: Record<string, string>;
    form: boolean;
    units: { readonly press: string; readonly result: string | null; readonly required: string | null } | null;
}

/** A save read back (`/scope` `units[].save`), as much of it as `staleSave` reads */
export interface SaveReadBack {
    readonly into: string;
    readonly fields: Readonly<Record<string, string>>;
}

export function partByPath(scope: SaveScope | null | undefined, path: string): SavePart | undefined {
    return ((scope && scope.parts) || []).find((part) => part.path === path);
}

/** A dataset of the app by the path it is bound at; undefined when the app binds none there */
export function savedDataset(scope: SaveScope | null | undefined, path: string | null): SaveDataset | undefined {
    return ((scope && scope.datasets) || []).find((each) => each.kind === 'dataset' && each.path === path);
}

/**
 * The parts a record's field may be saved from: field parts with a value, out of any row template, that their name
 * reaches alone from the button
 */
export function sourceParts(scope: SaveScope | null | undefined): SavePart[] {
    return ((scope && scope.parts) || []).filter((part) => part.field === true && !part.inRow && part.unique === true && (part.properties || []).some((property) => property.name === 'value'));
}

/**
 * Why a field of the model is not saved from a part, null when it is: `number` for an optional number (an empty number
 * field holds "", which the model refuses, and a template cannot name a part to turn it into null), `kind` for a list
 * or an object (no field holds one). A required number is saved: its field must then be filled
 */
export function leftOut(field: SaveField): 'number' | 'kind' | null {
    if (field.type === 'array' || field.type === 'object') return 'kind';
    if ((field.type === 'number' || field.type === 'integer') && field.required !== true) return 'number';
    return null;
}

/**
 * Whether a part's value can hold a field's type: a number field takes a part whose value may be a number (a number
 * field's is a number or ""), a text or url field one whose value may be text, a yes-or-no field one whose value may be
 * a yes or no, and a field of any type any part. A part whose value is of any type fits every field
 */
export function partFits(field: SaveField, part: SavePart): boolean {
    const value = (part.properties || []).find((property) => property.name === 'value');
    if (!value) return false;
    const types = (Array.isArray(value.type) ? value.type : [value.type]).filter((type): type is string => typeof type === 'string');
    if (field.type === 'any' || types.includes('any')) return true;
    if (field.type === 'number' || field.type === 'integer') return types.includes('number') || types.includes('integer');
    if (field.type === 'string' || field.type === 'url') return types.includes('string') || types.includes('url');
    if (field.type === 'boolean') return types.includes('boolean');
    return false;
}

/**
 * The form the button sits in when it can be the record as it is (`{ form }` takes every field child, empty or not):
 * every field child of it is a field of the dataset's model that a part saves, with a value that fits that field, and
 * every required field of the model has a field child. Null otherwise, and the record is then made field by field
 */
export function recordForm(scope: SaveScope | null | undefined, dataset: SaveDataset | undefined): SavePart | null {
    const parent = scope && scope.parent;
    if (!parent || parent.component !== 'form' || !dataset || parent.fields.length === 0) return null;
    for (const key of parent.fields) {
        const field = dataset.fields.find((each) => each.name === key);
        const part = partByPath(scope, parent.path + '.children.' + key);
        if (!field || !part || leftOut(field) !== null || !partFits(field, part)) return null;
    }
    if (dataset.fields.some((field) => field.required && !parent.fields.includes(field.name))) return null;
    const form = partByPath(scope, parent.path);
    return form && form.unique === true ? form : null;
}

/** Chooses a source for each field that has none: a part that fits it whose name or label is the field's name, without case */
export function preselect(made: SaveMade, scope: SaveScope | null | undefined): void {
    const dataset = savedDataset(scope, made.dataset);
    const parts = sourceParts(scope);
    for (const field of dataset ? dataset.fields : []) {
        if (leftOut(field) !== null || made.sources[field.name]) continue;
        const wanted = field.name.toLowerCase();
        const part = parts.find((each) => partFits(field, each) && (each.name.toLowerCase() === wanted || String(each.label || '').toLowerCase() === wanted));
        if (part) made.sources[field.name] = part.path;
    }
}

/** The sources the save writes, as [field, part path]: those of fields the model has and a part saves, from a part offered that fits the field */
export function chosenSources(scope: SaveScope | null | undefined, made: SaveMade): [string, string][] {
    const dataset = savedDataset(scope, made.dataset);
    if (!dataset) return [];
    const parts = sourceParts(scope);
    return Object.entries(made.sources).filter(([name, path]) => {
        const field = dataset.fields.find((each) => each.name === name);
        const part = path ? parts.find((each) => each.path === path) : undefined;
        return Boolean(field && part && leftOut(field) === null && partFits(field, part));
    });
}

/**
 * Whether Save this may be pressed: a dataset, and the form as the record, or one source with every required field
 * given one. A required field no part can give (a list or an object) leaves it disabled
 */
export function saveReady(scope: SaveScope | null | undefined, made: SaveMade): boolean {
    const dataset = savedDataset(scope, made.dataset);
    if (!dataset) return false;
    if (made.form && recordForm(scope, dataset)) return true;
    const chosen = chosenSources(scope, made).map((entry) => entry[0]);
    return chosen.length > 0 && dataset.fields.every((field) => !field.required || chosen.includes(field.name));
}

/** The first of `stem`, `stem2`, `stem3`… that is not taken */
export function freeUnit(taken: readonly string[], stem: string): string {
    if (!taken.includes(stem)) return stem;
    let index = 2;
    while (taken.includes(stem + index)) index += 1;
    return stem + index;
}

/**
 * The units a save writes, as `<group>.<name>`: the ones it rewrites when it was read back, else
 * `rules.<button>Pressed`, `rules.<button>Saved` and `rules.<button>Required`, each with a number added when the app's
 * logic already has a unit of that name (`/scope` `unitNames`), so no unit of the app is replaced
 */
export function saveUnits(scope: SaveScope | null | undefined, made: SaveMade, button: string): { press: string; result: string; required: string } {
    const own = made.units ? [made.units.press, made.units.result, made.units.required] : [];
    const taken = ((scope && scope.unitNames) || []).filter((name) => !own.includes(name));
    const press = made.units ? made.units.press : freeUnit(taken, 'rules.' + button + 'Pressed');
    const result = made.units && made.units.result ? made.units.result : freeUnit([...taken, press], 'rules.' + button + 'Saved');
    const required = made.units && made.units.required ? made.units.required : freeUnit([...taken, press, result], 'rules.' + button + 'Required');
    return { press, result, required };
}

/**
 * Whether a save read back no longer fits the app: it saves into a binding the app no longer has, or names a field its
 * model no longer has (which the model refuses on every press). A model whose fields are unknown (one the person does
 * not hold) is not judged
 */
export function staleSave(save: SaveReadBack, scope: SaveScope | null | undefined): boolean {
    const binding = ((scope && scope.datasets) || []).find((each) => each.path === save.into);
    if (!binding) return true;
    if (binding.fields.length === 0) return false;
    const names = binding.fields.map((field) => field.name);
    return Object.keys(save.fields).some((name) => !names.includes(name));
}

/** Whether a save refuses an empty source for a field: a required field that holds text or a number */
export function guardedField(field: SaveField | undefined): boolean {
    return Boolean(field && field.required && ['string', 'url', 'number', 'integer'].includes(field.type));
}

/**
 * The model fields whose empty source refuses the save, by name: guardedField's, of those the form's children or the
 * chosen sources give
 */
export function guardedFields(scope: SaveScope | null | undefined, made: SaveMade): string[] {
    const dataset = savedDataset(scope, made.dataset);
    if (!dataset) return [];
    const parent = scope && scope.parent;
    const given = made.form && recordForm(scope, dataset) && parent ? parent.fields : chosenSources(scope, made).map((entry) => entry[0]);
    return dataset.fields.filter((field) => guardedField(field) && given.includes(field.name)).map((field) => field.name);
}

/**
 * The parts a save must not save empty, as node references (`#title`, or `#entry.children.title` for a form's child):
 * the source of each required field of the model that holds text or a number. An emptied field holds "", which the
 * model would take as a text, so the press rule's guard refuses the save while one is empty. `nameOf` gives a part's
 * name by its path, the one the save writes. A form child whose key a reference cannot spell is not guarded
 */
export function guardedParts(scope: SaveScope | null | undefined, made: SaveMade, nameOf: (path: string) => string): string[] {
    const dataset = savedDataset(scope, made.dataset);
    if (!dataset) return [];
    const form = made.form ? recordForm(scope, dataset) : null;
    const found: string[] = [];
    if (form) {
        const parent = scope && scope.parent;
        for (const key of parent ? parent.fields : []) {
            if (guardedField(dataset.fields.find((field) => field.name === key)) && /^[A-Za-z_$][\w$]*$/.test(key)) found.push('#' + nameOf(form.path) + '.children.' + key);
        }
    } else {
        for (const [name, path] of chosenSources(scope, made)) {
            const reference = '#' + nameOf(path);
            if (guardedField(dataset.fields.find((field) => field.name === name)) && !found.includes(reference)) found.push(reference);
        }
    }
    return found;
}

/** The `if` of a press rule that saves only when none of the guarded parts is empty */
export function saveGuard(parts: readonly string[]): string {
    return parts.map((part) => '!empty(' + part + '.value)').join(' && ');
}

/** The commands of the browser rule that marks each guarded part required while it is empty, and clears the mark once it is not */
export function requiredMarks(parts: readonly string[]): { command: string; target: string; value: string }[] {
    return parts.map((part) => ({ command: 'set', target: part + '.error', value: '{{ empty(' + part + ".value) ? 'required' : '' }}" }));
}

/** The guarded parts a press rule's `if` names when it is the guard saveGuard writes; null for any other text */
export function guardParts(text: string): string[] | null {
    const parts: string[] = [];
    for (const term of text.split(' && ')) {
        const found = /^!empty\((#[A-Za-z_][\w-]*(?:\.children\.[A-Za-z_$][\w$]*)?)\.value\)$/.exec(term);
        if (!found || parts.includes(found[1] as string)) return null;
        parts.push(found[1] as string);
    }
    return parts;
}

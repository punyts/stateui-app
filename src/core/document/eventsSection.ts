import type { Scope, ScopeUnit } from './editInfo.js';
import { UNSET } from './layoutSection.js';
import { actionChoices, actionKind, actionWrites, actionsOf, commandsText, placeValue, screenFits, spelled, tellWords, withName } from './pressActions.js';
import type { ActionChoices, ActionKind, ActionName, TellTarget, WhereTarget } from './pressActions.js';
import type { NodeRead } from './reads.js';
import { chosenSources, guardedFields, guardedParts, leftOut, partByPath, partFits, preselect, recordForm, requiredMarks, saveGuard, saveReady, saveUnits, savedDataset, sourceParts, staleSave } from './saveRecord.js';
import type { SaveMade, SaveScope } from './saveRecord.js';
import type { NodeOperation, SectionProblem, SectionWrite, UnitWrite } from './sections.js';

/**
 * The inspector's events section: a "When …" part for press, where the component has it, and for every other event
 * that has an action or was opened; each lists the event's actions as sentences (Go to a screen, Set a value, Switch a
 * value on or off, Show or hide a part, Tell a part to…, Undo, Redo; one the sentences do not cover is a read-only
 * line), with Move up and Remove, and Add… last. Under the press come the logic units the part's state triggers and
 * Save a record, a form that writes the rules that save a dataset's record.
 *
 * What the section holds while the person works (the events opened, an action being made, the open form, a unit
 * being removed) is its `held` state, which a write hands back to be kept (`SectionWrite.held`) and the next view
 * reads. The words are its composition's, given by name (`EVENTS_WORDS`)
 */

type JsonRecord = Record<string, unknown>;
type Words = Readonly<Record<string, string>>;
type Options = Record<string, { readonly _label: string }>;

/** The words the section's composition gives it, by name */
export const EVENTS_WORDS = [
    'whenPressed', 'whenEvent', 'eventChange', 'eventInput', 'eventSelect', 'eventActivate', 'eventSubmit', 'eventInvalid',
    'goTo', 'actNavigate', 'actSet', 'actToggle', 'actShowHide', 'actTell', 'actUndo', 'actRedo', 'actOther', 'actSave', 'actAdd',
    'actNavigateAt', 'whereAt', 'setToAt', 'partAt', 'showHideAt', 'whatAt', 'valueAt', 'actUpAt', 'actRemoveAt',
    'where', 'part', 'what', 'show', 'hide', 'switchShown', 'setTo', 'beforeSave', 'thisPart', 'fromRow', 'fromSelected', 'around',
    'commandClear', 'commandClose', 'commandFocus', 'commandOpen', 'commandReset', 'commandSubmit', 'commandValidate',
    'actRuns', 'saveSentence', 'saveNoNumber', 'saveNoKindNeeded', 'saveNoKind', 'saveNothing', 'saveRequired', 'saveFrom',
    'saveGuard', 'stayHere', 'saveNames', 'rulesRemove', 'actRemove'
] as const;

/** An action being made: what its sentence still needs is chosen before it is written */
export interface ActionDraft {
    readonly event: string;
    readonly kind: 'navigate' | 'set' | 'toggle' | 'show' | 'tell';
    /** How many actions the event had when it was started: once it has more, the action was written */
    readonly n: number;
    readonly how?: 'show' | 'hide' | 'toggle';
    readonly told?: string | null;
}

/** The open Save a record form: the dataset, each field's source by path, the form as the record, what follows, the names typed */
export interface SaveForm extends SaveMade {
    clear: boolean;
    then: string | null;
    names: Record<string, string>;
}

/** What the section holds of the part at `path` while the person works */
export interface EventsHeld {
    readonly path: string;
    readonly opened: readonly string[];
    readonly draft: ActionDraft | null;
    readonly saving: SaveForm | null;
    /** A unit whose rules the person is asked to confirm removing */
    readonly removing: string | null;
}

/** One line of the section, drawn by a repeat's row: what of its fields shows, with their values and options */
export interface EventLine {
    readonly event: string;
    readonly n: number;
    readonly unit: string;
    readonly title: string;
    readonly titleHidden: boolean;
    readonly sentence: string;
    readonly sentenceHidden: boolean;
    readonly note: string;
    readonly noteHidden: boolean;
    readonly aLabel: string;
    readonly aOptions: Options;
    readonly aValue: string;
    readonly aHidden: boolean;
    readonly aDisabled: boolean;
    readonly bLabel: string;
    readonly bOptions: Options;
    readonly bValue: string;
    readonly bChoiceHidden: boolean;
    readonly bChecked: boolean;
    readonly bSwitchHidden: boolean;
    readonly bNumber: number | string;
    readonly bNumberHidden: boolean;
    readonly bText: string;
    readonly bTextHidden: boolean;
    readonly cLabel: string;
    readonly cOptions: Options;
    readonly cValue: string;
    readonly cHidden: boolean;
    readonly upTitle: string;
    readonly upHidden: boolean;
    readonly removeTitle: string;
    readonly removeHidden: boolean;
    readonly dropTitle: string;
    readonly dropHidden: boolean;
    readonly saveLine: string;
    readonly saveLineHidden: boolean;
    readonly staleHidden: boolean;
    readonly runs: string;
    readonly runsHidden: boolean;
    readonly confirm: string;
    readonly confirmHidden: boolean;
    readonly addOptions: Options;
    readonly addValue: string;
    readonly addHidden: boolean;
}

/** A field of the Save a record form: a source to choose for a field of the model, or why none is */
export interface SaveSourceLine {
    readonly field: string;
    readonly label: string;
    readonly options: Options;
    readonly value: string;
    readonly choiceHidden: boolean;
    readonly note: string;
    readonly noteHidden: boolean;
}

/** A name the Save a record form writes for a part that has none */
export interface SaveNameLine {
    readonly path: string;
    readonly label: string;
    readonly value: string;
}

/** What the events section shows */
export interface EventsView {
    readonly eventsHidden: boolean;
    readonly lines: Readonly<Record<string, EventLine>>;
    readonly moreHidden: boolean;
    readonly moreOptions: Options;
    readonly saveHidden: boolean;
    readonly noDataHidden: boolean;
    readonly intoHidden: boolean;
    readonly intoOptions: Options;
    readonly intoValue: string;
    readonly formHidden: boolean;
    readonly formChecked: boolean;
    readonly sources: Readonly<Record<string, SaveSourceLine>>;
    readonly guard: string;
    readonly guardHidden: boolean;
    readonly clearChecked: boolean;
    readonly thenOptions: Options;
    readonly thenValue: string;
    readonly names: Readonly<Record<string, SaveNameLine>>;
    readonly applyDisabled: boolean;
}

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);
const lastKey = (path: string): string => path.slice(path.lastIndexOf('.') + 1);
const fill = (text: string | undefined, values: Readonly<Record<string, string | number>>): string => String(text ?? '').replace(/\{(\w+)\}/g, (mark, name: string) => (values[name] === undefined ? mark : String(values[name])));
const labelFor = (name: string): string => name.replace(/^_/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
/** The letters of a part's name */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/** The words of each sentence, by its kind */
const SENTENCES: Readonly<Record<string, string>> = { navigate: 'actNavigate', set: 'actSet', toggle: 'actToggle', show: 'actShowHide', tell: 'actTell', undo: 'actUndo', redo: 'actRedo' };
/** The common events the words name, each by the event whose word it shares */
const EVENT_KEYS: Readonly<Record<string, string>> = { change: 'change', changed: 'change', input: 'input', select: 'select', activate: 'activate', submit: 'submit', submitted: 'submit', invalid: 'invalid' };
const DRAFTS = ['navigate', 'set', 'toggle', 'show', 'tell'] as const;

const EMPTY_LINE: EventLine = {
    event: '', n: 0, unit: '', title: '', titleHidden: true, sentence: '', sentenceHidden: true, note: '', noteHidden: true,
    aLabel: '', aOptions: {}, aValue: UNSET, aHidden: true, aDisabled: false,
    bLabel: '', bOptions: {}, bValue: UNSET, bChoiceHidden: true, bChecked: false, bSwitchHidden: true, bNumber: '', bNumberHidden: true, bText: '', bTextHidden: true,
    cLabel: '', cOptions: {}, cValue: UNSET, cHidden: true, upTitle: '', upHidden: true, removeTitle: '', removeHidden: true, dropTitle: '', dropHidden: true,
    saveLine: '', saveLineHidden: true, staleHidden: true, runs: '', runsHidden: true, confirm: '', confirmHidden: true,
    addOptions: {}, addValue: UNSET, addHidden: true
};

const EMPTY_VIEW: EventsView = {
    eventsHidden: true, lines: {}, moreHidden: true, moreOptions: {}, saveHidden: true, noDataHidden: true, intoHidden: true, intoOptions: {}, intoValue: UNSET,
    formHidden: true, formChecked: false, sources: {}, guard: '', guardHidden: true, clearChecked: true, thenOptions: {}, thenValue: UNSET, names: {}, applyDisabled: true
};

/** The events of the part's component */
export function eventsOf(info: NodeRead): string[] {
    const events = info.component && (info.component as { readonly events?: unknown }).events;
    return Array.isArray(events) ? events.filter((event): event is string => typeof event === 'string') : [];
}

/** What the section holds of the part `info` reads: `held` while it is of that part, else nothing yet; a draft written since is let go */
export function heldOf(info: NodeRead, held: unknown): EventsHeld {
    const start: EventsHeld = { path: info.path, opened: [], draft: null, saving: null, removing: null };
    if (!isRecord(held) || held['path'] !== info.path) return start;
    const opened = Array.isArray(held['opened']) ? held['opened'].filter((each): each is string => typeof each === 'string') : [];
    const draft = isRecord(held['draft']) ? (held['draft'] as unknown as ActionDraft) : null;
    const live = draft && actionsOf(info.settings['on'], draft.event).length === draft.n ? draft : null;
    return { path: info.path, opened, draft: live, saving: isRecord(held['saving']) ? (held['saving'] as unknown as SaveForm) : null, removing: typeof held['removing'] === 'string' ? held['removing'] : null };
}

/** An event in words: the common ones from the words, any other from its name ("column resize"); an alias that shares its word with another event of the component goes by its name */
function eventWords(event: string, events: readonly string[], words: Words): string {
    const key = EVENT_KEYS[event];
    const word = key === undefined || (key !== event && events.includes(key)) ? undefined : words[`event${key.charAt(0).toUpperCase()}${key.slice(1)}`];
    return word ?? labelFor(event).replace(/[-_]+/g, ' ').toLowerCase();
}

function eventTitle(event: string, events: readonly string[], words: Words): string {
    return event === 'press' ? (words['whenPressed'] ?? '') : fill(words['whenEvent'], { event: eventWords(event, events, words) });
}

/** A command in words: the common ones from the words, any other from its name ("focus first error") */
function commandWords(name: string, words: Words): string {
    const key = `command${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    return words[key] ?? labelFor(name).replace(/[-_.]+/g, ' ').toLowerCase();
}

/** The item of a list an option's key names (w3 is list[3] for the prefix w); undefined for any other key */
function pick<T>(list: readonly T[], raw: unknown, prefix: string): T | undefined {
    const key = String(raw);
    const index = key.slice(prefix.length);
    return key.startsWith(prefix) && /^[0-9]+$/.test(index) ? list[Number(index)] : undefined;
}

/** A choice of the app's screens that fit the route params given, with "not set" first when unset is its label */
function screenOptions(scope: Scope, unset: string | undefined, label: (title: string) => string = (title) => title): Options {
    const screens = scope.screens.filter((screen) => screenFits(screen, []));
    return { ...(unset !== undefined && { [UNSET]: { _label: unset } }), ...Object.fromEntries(screens.map((screen) => [screen.name, { _label: label(screen.title) }])) };
}

function goToOptions(scope: Scope, words: Words, unset?: string): Options {
    return screenOptions(scope, unset, (title) => fill(words['goTo'], { screen: title }));
}

/** A place a value is set or switched, in words: its group and the target in it ("Settings › seen") */
function whereWords(place: WhereTarget, words: Words): string {
    const target = place.target;
    const said = target.part !== undefined ? `${target.part} › ${labelFor(target.property ?? '')}` : (target.field ?? place.path);
    const group = place.group;
    const title = group.kind === 'row' ? words['fromRow'] : group.kind === 'selected' ? fill(words['fromSelected'], { part: group.title ?? '' }) : group.title;
    return group.kind === 'parts' ? said : `${title ?? ''} › ${said}`;
}

function whereOptions(choices: ActionChoices, kind: string, chosen: string | undefined, words: Words): { options: Options; value: string } {
    const options: Options = chosen === undefined ? { [UNSET]: { _label: `${words['where'] ?? ''}…` } } : {};
    choices.where.forEach((place, index) => {
        if (kind !== 'toggle' || place.type === 'boolean') options[`w${index}`] = { _label: whereWords(place, words) };
    });
    const at = choices.where.findIndex((place) => place.path === chosen);
    return { options, value: at < 0 ? UNSET : `w${at}` };
}

function partOptions(choices: ActionChoices, unset: string | undefined): Options {
    return { ...(unset !== undefined && { [UNSET]: { _label: unset } }), ...Object.fromEntries(choices.parts.map((part, index) => [`p${index}`, { _label: `${part.component} · ${part.label}` }])) };
}

function showOptions(words: Words): Options {
    return { show: { _label: words['show'] ?? 'show' }, hide: { _label: words['hide'] ?? 'hide' }, toggle: { _label: words['switchShown'] ?? 'toggle' } };
}

function showHow(action: JsonRecord): 'show' | 'hide' | 'toggle' {
    return action['command'] === 'toggle' ? 'toggle' : action['value'] === true ? 'hide' : 'show';
}

function tellOptions(choices: ActionChoices, chosen: string | null | undefined, words: Words): { options: Options; value: string } {
    const at = chosen === undefined ? -1 : choices.tell.findIndex((entry) => entry.target === chosen);
    const options: Options = at < 0 ? { [UNSET]: { _label: `${words['part'] ?? ''}…` } } : {};
    const texts = { 'inspect.thisPart': words['thisPart'] ?? '', 'inspect.fromRow': words['fromRow'] ?? '', 'inspect.around': words['around'] ?? '{component}' };
    choices.tell.forEach((entry, index) => { options[`t${index}`] = { _label: tellWords(entry, texts) }; });
    return { options, value: at < 0 ? UNSET : `t${at}` };
}

function whatOptions(entry: TellTarget | undefined, chosen: unknown, words: Words): { options: Options; value: string } {
    const commands = entry ? entry.commands : [];
    const at = commands.indexOf(String(chosen));
    const options: Options = at < 0 ? { [UNSET]: { _label: `${words['what'] ?? ''}…` } } : {};
    commands.forEach((command, index) => { options[`c${index}`] = { _label: commandWords(command, words) }; });
    return { options, value: at < 0 ? UNSET : `c${at}` };
}

/** Add…: the sentences, each offered only where it has something to act on; Save a record last, where save is true */
function addOptions(choices: ActionChoices, save: boolean, words: Words): Options {
    const options: Options = { [UNSET]: { _label: words['actAdd'] ?? '' }, navigate: { _label: words['actNavigate'] ?? '' } };
    if (choices.where.length > 0) options['set'] = { _label: words['actSet'] ?? '' };
    if (choices.where.some((place) => place.type === 'boolean')) options['toggle'] = { _label: words['actToggle'] ?? '' };
    if (choices.parts.length > 0) options['show'] = { _label: words['actShowHide'] ?? '' };
    if (choices.tell.length > 0) options['tell'] = { _label: words['actTell'] ?? '' };
    options['undo'] = { _label: words['actUndo'] ?? '' };
    options['redo'] = { _label: words['actRedo'] ?? '' };
    if (save) options['save'] = { _label: words['actSave'] ?? '' };
    return options;
}

/** Whether a component can be pressed: it has a pressed property, which a rule may listen to */
function pressable(info: NodeRead): boolean {
    const properties = (info.component && info.component.properties) || {};
    return Object.prototype.hasOwnProperty.call(properties, 'pressed');
}

/** The fields of a written action's line, by its sentence */
function actionLine(kind: ActionKind, action: JsonRecord, named: (key: string) => string, choices: ActionChoices, scope: Scope, words: Words): Partial<EventLine> {
    if (kind === 'navigate') return { aLabel: named('actNavigateAt'), aOptions: goToOptions(scope, words), aValue: String(action['target']), aHidden: false };
    if (kind === 'undo' || kind === 'redo') return { sentence: words[SENTENCES[kind] as string] ?? '', sentenceHidden: false };
    if (kind === 'other') return { sentence: fill(words['actOther'], { commands: commandsText(action) }), sentenceHidden: false };
    const line: Partial<EventLine> = { sentence: words[SENTENCES[kind] as string] ?? '', sentenceHidden: false };
    if (kind === 'set' || kind === 'toggle') {
        const where = whereOptions(choices, kind, String(action['target']), words);
        Object.assign(line, { aLabel: named('whereAt'), aOptions: where.options, aValue: where.value, aHidden: false });
        const place = choices.where.find((each) => each.path === action['target']);
        if (kind === 'set' && place) Object.assign(line, valueFields(place, action['value'], named('setToAt')));
    } else if (kind === 'show') {
        const at = choices.parts.findIndex((part) => part.path === action['target']);
        Object.assign(line, { aLabel: named('partAt'), aOptions: partOptions(choices, undefined), aValue: `p${at}`, aHidden: false });
        Object.assign(line, { bLabel: named('showHideAt'), bOptions: showOptions(words), bValue: showHow(action), bChoiceHidden: false });
    } else if (kind === 'tell') {
        const target = action['target'] === undefined ? null : String(action['target']);
        const entry = choices.tell.find((each) => each.target === target);
        const tell = tellOptions(choices, target, words);
        const what = whatOptions(entry, action['command'], words);
        Object.assign(line, { aLabel: named('partAt'), aOptions: tell.options, aValue: tell.value, aHidden: false });
        Object.assign(line, { bLabel: named('whatAt'), bOptions: what.options, bValue: what.value, bChoiceHidden: false, aDisabled: false });
        const keys = entry && entry.values[String(action['command'])];
        if (keys) {
            const chosen = keys.indexOf(String(action['value']));
            const options: Options = { ...(chosen < 0 && { [UNSET]: { _label: '…' } }), ...Object.fromEntries(keys.map((each, index) => [`k${index}`, { _label: each }])) };
            Object.assign(line, { cLabel: named('valueAt'), cOptions: options, cValue: chosen < 0 ? UNSET : `k${chosen}`, cHidden: false });
        }
    }
    return line;
}

/** The value a Set a value writes, by its place's kind: a choice of a text's closed values, a switch, a number or a text */
function valueFields(place: WhereTarget, value: unknown, label: string): Partial<EventLine> {
    if (place.values) return { bLabel: label, bOptions: Object.fromEntries(place.values.map((each, index) => [`v${index}`, { _label: each }])), bValue: `v${Math.max(0, place.values.indexOf(String(value)))}`, bChoiceHidden: false };
    if (place.type === 'boolean') return { bLabel: label, bChecked: value === true, bSwitchHidden: false };
    if (place.type === 'number') return { bLabel: label, bNumber: typeof value === 'number' ? value : '', bNumberHidden: false };
    return { bLabel: label, bText: typeof value === 'string' ? value : '', bTextHidden: false };
}

/** The fields of the action being made: nothing is written until what the sentence needs is chosen */
function draftLine(draft: ActionDraft, named: (key: string) => string, choices: ActionChoices, scope: Scope, words: Words): Partial<EventLine> {
    if (draft.kind === 'navigate') return { aLabel: named('actNavigateAt'), aOptions: goToOptions(scope, words, words['actNavigate']), aValue: UNSET, aHidden: false };
    const line: Partial<EventLine> = { sentence: words[SENTENCES[draft.kind] as string] ?? '', sentenceHidden: false };
    if (draft.kind === 'set' || draft.kind === 'toggle') {
        const where = whereOptions(choices, draft.kind, undefined, words);
        Object.assign(line, { aLabel: named('whereAt'), aOptions: where.options, aValue: where.value, aHidden: false });
    } else if (draft.kind === 'show') {
        Object.assign(line, { aLabel: named('partAt'), aOptions: partOptions(choices, `${words['part'] ?? ''}…`), aValue: UNSET, aHidden: false });
        Object.assign(line, { bLabel: named('showHideAt'), bOptions: showOptions(words), bValue: draft.how ?? 'toggle', bChoiceHidden: false });
    } else {
        const entry = draft.told === undefined ? undefined : choices.tell.find((each) => each.target === draft.told);
        const tell = tellOptions(choices, entry ? entry.target : undefined, words);
        const what = whatOptions(entry, undefined, words);
        Object.assign(line, { aLabel: named('partAt'), aOptions: tell.options, aValue: tell.value, aHidden: false });
        Object.assign(line, { bLabel: named('whatAt'), bOptions: what.options, bValue: what.value, bChoiceHidden: false });
    }
    return line;
}

/** A part the form names, in words: its component and its title or label, or its label in the scope */
function namedLabel(info: NodeRead, scope: Scope, path: string): string {
    if (path !== info.path) {
        const part = scope.parts.find((each) => each.path === path);
        if (!part) return lastKey(path);
        const label = (part as { readonly label?: unknown }).label;
        return `${part.component} · ${typeof label === 'string' && label !== '' ? label : part.name}`;
    }
    const settings = info.settings;
    const words = [settings['_title'], settings['_label'], settings['_text']].find((each) => typeof each === 'string' && each !== '');
    return `${String(settings['component'])} · ${typeof words === 'string' ? words : lastKey(path)}`;
}

/** The parts the save names that have no name yet: the button, then the form or each source chosen */
function namesNeeded(info: NodeRead, scope: Scope, made: SaveForm): string[] {
    const saveScope = scope as unknown as SaveScope;
    const dataset = savedDataset(saveScope, made.dataset);
    const form = made.form ? recordForm(saveScope, dataset) : null;
    const paths = [...new Set([info.path, ...(form ? [form.path] : chosenSources(saveScope, made).map((entry) => entry[1]))])];
    return paths.filter((path) => {
        if (path === info.path) return typeof info.id !== 'string';
        const part = scope.parts.find((each) => each.path === path) as { readonly named?: boolean } | undefined;
        return Boolean(part) && !part?.named;
    });
}

/** The name the form writes for a part that has none: what was typed, else the one the scope suggests */
function nameAt(info: NodeRead, scope: Scope, made: SaveForm, path: string): string {
    if (made.names[path] !== undefined) return made.names[path] as string;
    if (path === info.path) return scope.suggested || scope.name;
    const part = scope.parts.find((each) => each.path === path);
    return part ? part.suggested : lastKey(path);
}

/** A new form: the first dataset, its fields' sources preselected, the fields cleared after, staying on the screen */
function newSave(scope: Scope): SaveForm {
    const datasets = scope.datasets.filter((each) => each.kind === 'dataset');
    const made: SaveForm = { dataset: datasets.length > 0 ? (datasets[0] as { path: string }).path : null, sources: {}, form: true, clear: true, then: null, names: {}, units: null };
    preselect(made, scope as unknown as SaveScope);
    return made;
}

/** The form filled from a save read back, rewriting its units; a field added to the model since has no source */
function editSave(scope: Scope, unit: ScopeUnit): SaveForm | null {
    const save = unit.save;
    if (!save) return null;
    const sources: Record<string, string> = {};
    for (const [field, name] of Object.entries(save.fields)) {
        const part = scope.parts.find((each) => each.name === name);
        if (part) sources[field] = part.path;
    }
    return { dataset: save.into, sources, form: save.form !== null, clear: save.clear, then: save.then, names: {}, units: { press: unit.unit, result: save.result, required: save.required } };
}

/** The section's lines: each event's title, actions and Add…, with the units the press triggers under it */
function linesOf(info: NodeRead, scope: Scope, held: EventsHeld, words: Words): EventLine[] {
    const events = eventsOf(info);
    const on = info.settings['on'];
    const names = scope.screens.map((screen) => screen.name);
    const saves = scope.units.some((unit) => unit.save);
    const lines: EventLine[] = [];
    const push = (line: Partial<EventLine>): void => { lines.push({ ...EMPTY_LINE, ...line }); };
    const unitLines = (): void => {
        for (const unit of scope.units) {
            if (held.saving && held.saving.units && held.saving.units.press === unit.unit) continue;
            const base = { unit: unit.unit, dropTitle: `${words['actRemove'] ?? ''} ${lastKey(unit.unit)}`, dropHidden: false };
            if (unit.save) {
                const dataset = savedDataset(scope as unknown as SaveScope, unit.save.into);
                push({ ...base, saveLine: fill(words['saveSentence'], { dataset: dataset ? (dataset.name ?? dataset.path) : unit.save.into }), saveLineHidden: false, staleHidden: !staleSave(unit.save, scope as unknown as SaveScope) });
            } else {
                push({ ...base, runs: fill(words['actRuns'], { unit: lastKey(unit.unit) }), runsHidden: false });
            }
            if (held.removing === unit.unit) {
                const units = [...new Set([unit.unit, ...unit.results, ...(unit.save?.result ? [unit.save.result] : []), ...(unit.save?.required ? [unit.save.required] : [])])];
                push({ unit: unit.unit, confirm: fill(words['rulesRemove'], { units: units.map(lastKey).join(', ') }), confirmHidden: false });
            }
        }
    };
    for (const event of events) {
        const actions = actionsOf(on, event);
        const drafting = held.draft !== null && held.draft.event === event;
        if (event !== 'press' && actions.length === 0 && !held.opened.includes(event) && !drafting) continue;
        const choices = actionChoices(scope as unknown as JsonRecord, info.path, event);
        const title = eventTitle(event, events, words);
        push({ event, title, titleHidden: false });
        actions.map((action) => spelled(action, choices)).forEach((action, n) => {
            const named = (key: string): string => fill(words[key], { n: n + 1, event: title });
            const kind = actionKind(action, names, choices);
            push({
                event,
                n,
                ...actionLine(kind, isRecord(action) ? action : {}, named, choices, scope, words),
                ...(event === 'press' && (saves || held.saving !== null) && { note: words['beforeSave'] ?? '', noteHidden: false }),
                upTitle: named('actUpAt'),
                upHidden: n === 0,
                removeTitle: named('actRemoveAt'),
                removeHidden: false
            });
        });
        if (drafting && held.draft) {
            const n = actions.length;
            const named = (key: string): string => fill(words[key], { n: n + 1, event: title });
            push({ event, n, ...draftLine(held.draft, named, choices, scope, words), removeTitle: named('actRemoveAt'), removeHidden: false });
        }
        if (event === 'press') unitLines();
        const offerSave = event === 'press' && pressable(info) && !saves && held.saving === null;
        push({ event, n: actions.length, addOptions: addOptions(choices, offerSave, words), addValue: UNSET, addHidden: false });
    }
    if (!events.includes('press')) unitLines();
    return lines;
}

/** The Save a record form's fields, while it is open */
function saveView(info: NodeRead, scope: Scope, made: SaveForm, words: Words): Partial<EventsView> {
    const saveScope = scope as unknown as SaveScope;
    const datasets = scope.datasets.filter((each) => each.kind === 'dataset');
    const dataset = savedDataset(saveScope, made.dataset);
    const parts = sourceParts(saveScope);
    const form = dataset ? recordForm(saveScope, dataset) : null;
    const at = dataset ? datasets.findIndex((each) => each.path === dataset.path) : -1;
    const sources: Record<string, SaveSourceLine> = {};
    if (dataset && (!form || !made.form)) {
        dataset.fields.forEach((field, i) => {
            const out = leftOut(field);
            if (out !== null) {
                const key = out === 'number' ? 'saveNoNumber' : field.required ? 'saveNoKindNeeded' : 'saveNoKind';
                sources[`f${i}`] = { field: field.name, label: '', options: {}, value: UNSET, choiceHidden: true, note: fill(words[key], { field: field.name }), noteHidden: false };
                return;
            }
            const options: Options = { [UNSET]: { _label: words['saveNothing'] ?? '' } };
            parts.forEach((part, index) => { if (partFits(field, part)) options[`p${index}`] = { _label: `${part.component ?? ''} · ${part.label || part.name}` }; });
            const chosen = parts.findIndex((part) => part.path === made.sources[field.name] && partFits(field, part));
            sources[`f${i}`] = { field: field.name, label: fill(words[field.required ? 'saveRequired' : 'saveFrom'], { field: field.name }), options, value: chosen < 0 ? UNSET : `p${chosen}`, choiceHidden: false, note: '', noteHidden: true };
        });
    }
    const guarded = guardedFields(saveScope, made);
    const names: Record<string, SaveNameLine> = {};
    namesNeeded(info, scope, made).forEach((path, k) => {
        names[`n${k}`] = { path, label: fill(words['saveNames'], { part: namedLabel(info, scope, path) }), value: nameAt(info, scope, made, path) };
    });
    const then = made.then && scope.screens.some((screen) => screen.name === made.then) ? made.then : UNSET;
    return {
        saveHidden: false,
        noDataHidden: datasets.length > 0,
        intoHidden: datasets.length === 0,
        intoOptions: { ...(at < 0 && { [UNSET]: { _label: '…' } }), ...Object.fromEntries(datasets.map((each, index) => [`d${index}`, { _label: (each as { name?: string }).name ?? each.path }])) },
        intoValue: at < 0 ? UNSET : `d${at}`,
        formHidden: !form,
        formChecked: made.form,
        sources,
        guard: guarded.length > 0 ? fill(words['saveGuard'], { fields: guarded.join(', ') }) : '',
        guardHidden: guarded.length === 0,
        clearChecked: made.clear,
        thenOptions: screenOptions(scope, words['stayHere']),
        thenValue: then,
        names,
        applyDisabled: !saveReady(saveScope, made)
    };
}

/**
 * What the events section shows of the part `info` reads, with what it holds (`held`). A text or number typed in a
 * line (`intent` a pick of B) shows as typed while its write is made, so the line drawn again does not take it back
 */
export function eventsView(info: NodeRead | null | undefined, scope: Scope | null | undefined, held: unknown, words: Words, intent?: unknown): EventsView {
    if (!isRecord(info) || !isRecord(scope)) return EMPTY_VIEW;
    const kept = heldOf(info, held);
    const events = eventsOf(info);
    const lines = linesOf(info, scope, kept, words).map((line) => typedOn(line, intent));
    const on = info.settings['on'];
    const more = events.filter((event) => event !== 'press' && actionsOf(on, event).length === 0 && !kept.opened.includes(event) && kept.draft?.event !== event);
    return {
        ...EMPTY_VIEW,
        eventsHidden: lines.length === 0,
        lines: Object.fromEntries(lines.map((line, index) => [`l${index}`, line])),
        moreHidden: more.length === 0,
        moreOptions: { [UNSET]: { _label: '…' }, ...Object.fromEntries(more.map((event) => [event, { _label: eventWords(event, events, words) }])) },
        ...(kept.saving ? saveView(info, scope, kept.saving, words) : {})
    };
}

/** A line with the text or number a pick of B typed in it (`intent`), when the line shows that field */
function typedOn(line: EventLine, intent: unknown): EventLine {
    if (!isRecord(intent) || intent['pick'] !== 'B' || intent['event'] !== line.event || Number(intent['n']) !== line.n) return line;
    const value = intent['value'];
    if (!line.bTextHidden && typeof value === 'string') return { ...line, bText: value };
    if (!line.bNumberHidden && (typeof value === 'number' || value === '')) return { ...line, bNumber: value };
    return line;
}

/** The write of an event's actions as they are to be: one node write with the way back, and a name it gives a part */
function actionsWrite(info: NodeRead, event: string, next: readonly unknown[], what: string, name?: ActionName, held?: EventsHeld): SectionWrite | null {
    const writes = withName(actionWrites(info.path, info.settings['on'], event, next), name);
    if (writes.operations.length === 0) return held ? { what, operations: [], back: [], held } : null;
    return { what, operations: writes.operations as NodeOperation[], back: writes.back as NodeOperation[], ...(held && { held }) };
}

/** The value a command told takes: none for a command with no keys, else the one it held while that still fits, else the first key */
function keyFor(keys: readonly string[] | undefined, held: unknown): string | undefined {
    if (!keys) return undefined;
    return typeof held === 'string' && keys.includes(held) ? held : keys[0];
}

function showCommand(target: string, how: string): JsonRecord {
    return how === 'toggle' ? { command: 'toggle', target } : { command: 'set', target, value: how === 'hide' };
}

/** What the section keeps: `held` with some of it changed */
function keep(held: EventsHeld, change: Partial<EventsHeld>): SectionWrite {
    return { what: '', operations: [], back: [], held: { ...held, ...change } };
}

/** A choice or value of an action's line (A, B or C): written once what a new action needs is chosen, or with the change to one written */
function pickWrite(info: NodeRead, scope: Scope, held: EventsHeld, event: string, n: number, letter: string, raw: unknown): SectionWrite | null {
    if (raw === UNSET || raw === null || raw === undefined) return null;
    const choices = actionChoices(scope as unknown as JsonRecord, info.path, event);
    const actions = actionsOf(info.settings['on'], event).map((action) => spelled(action, choices));
    const names = scope.screens.map((screen) => screen.name);
    const making = n === actions.length && held.draft && held.draft.event === event ? held.draft : null;
    const action = making ? null : actions[n];
    if (!making && !isRecord(action)) return null;
    const heldAction = (action ?? {}) as JsonRecord;
    const kind = making ? making.kind : actionKind(action, names, choices);
    // A new action written lets go of its draft, so an Undo that takes the action back does not bring the draft back
    const write = (next: JsonRecord, name?: ActionName): SectionWrite | null =>
        actionsWrite(info, event, making ? [...actions, next] : actions.map((each, index) => (index === n ? next : each)), SENTENCES[kind] ?? 'actSet', name, making ? { ...held, draft: null } : undefined);
    if (kind === 'navigate') {
        const screen = String(raw);
        if (letter !== 'A' || !scope.screens.some((each) => each.name === screen && screenFits(each, [])) || heldAction['target'] === screen) return null;
        return write({ command: 'navigate', target: screen });
    }
    if (kind === 'set' || kind === 'toggle') {
        if (letter === 'A') {
            const place = pick(choices.where, raw, 'w');
            if (!place || (kind === 'toggle' && place.type !== 'boolean') || heldAction['target'] === place.path) return null;
            return write(kind === 'toggle' ? { command: 'toggle', target: place.path } : { command: 'set', target: place.path, value: placeValue(place, heldAction['value']) }, place.name);
        }
        if (letter !== 'B' || kind !== 'set' || making) return null;
        const place = choices.where.find((each) => each.path === heldAction['target']);
        if (!place) return null;
        // A value of another kind than the place takes writes nothing: a field of the place before raises its change late
        let value: unknown;
        if (place.values) value = pick(place.values, raw, 'v');
        else if (place.type === 'boolean') value = typeof raw === 'boolean' ? raw : undefined;
        else if (place.type === 'number') value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw !== '' ? Number(raw) : undefined;
        else value = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : undefined;
        if (value === undefined || (typeof value === 'number' && !Number.isFinite(value)) || value === heldAction['value']) return null;
        return write({ command: 'set', target: heldAction['target'], value });
    }
    if (kind === 'show') {
        if (letter === 'A') {
            const part = pick(choices.parts, raw, 'p');
            if (!part || heldAction['target'] === part.path) return null;
            return write(showCommand(part.path, making ? (making.how ?? 'toggle') : showHow(heldAction)), part.name);
        }
        const how = String(raw);
        if (letter !== 'B' || !['show', 'hide', 'toggle'].includes(how)) return null;
        if (making) return making.how === how ? null : keep(held, { draft: { ...making, how: how as ActionDraft['how'] } as ActionDraft });
        return how === showHow(heldAction) ? null : write(showCommand(String(heldAction['target']), how));
    }
    if (kind === 'tell') {
        const target = making ? making.told : heldAction['target'] === undefined ? null : String(heldAction['target']);
        const entry = target === undefined ? undefined : choices.tell.find((each) => each.target === target);
        const tellAction = (told: TellTarget, command: string, value: unknown): JsonRecord => ({ command, ...(told.target !== null && { target: told.target }), ...(value !== undefined && { value }) });
        if (letter === 'A') {
            const told = pick(choices.tell, raw, 't');
            if (!told || told === entry) return null;
            if (making) return keep(held, { draft: { ...making, told: told.target } });
            const command = told.commands.includes(String(heldAction['command'])) ? String(heldAction['command']) : (told.commands[0] as string);
            return write(tellAction(told, command, keyFor(told.values[command], heldAction['value'])), told.name);
        }
        if (!entry) return null;
        if (letter === 'B') {
            const command = pick(entry.commands, raw, 'c');
            if (!command || heldAction['command'] === command) return null;
            return write(tellAction(entry, command, keyFor(entry.values[command], heldAction['value'])), entry.name);
        }
        if (letter !== 'C' || making) return null;
        const value = pick(entry.values[String(heldAction['command'])] ?? [], raw, 'k');
        return value !== undefined && value !== heldAction['value'] ? write(tellAction(entry, String(heldAction['command']), value)) : null;
    }
    return null;
}

/** The value a cleared source takes: false for a yes-or-no value, else "", what an emptied field holds */
function clearedValue(scope: SaveScope, path: string): unknown {
    const part = partByPath(scope, path);
    const value = part && (part.properties || []).find((property) => property.name === 'value');
    return value && value.type === 'boolean' ? false : '';
}

/**
 * Save this: the names the save needs, checked here first, as one node write; then the units as one write of the
 * Logic view's route. The press rule saves (with `as` when something follows), the result rule clears the fields and
 * goes to a screen once the save is accepted; a guard refuses an empty required source, and a browser rule marks it
 */
function applySave(info: NodeRead, scope: Scope, held: EventsHeld, made: SaveForm): SectionWrite | SectionProblem | null {
    const saveScope = scope as unknown as SaveScope;
    if (!saveReady(saveScope, made)) return null;
    const dataset = savedDataset(saveScope, made.dataset);
    if (!dataset) return null;
    const form = made.form ? recordForm(saveScope, dataset) : null;
    const needed = namesNeeded(info, scope, made);
    const names = needed.map((path) => String(nameAt(info, scope, made, path) || '').trim());
    for (const [k, name] of names.entries()) {
        if (!NAME.test(name)) return { problem: 'nameShape', values: {} };
        const takenElsewhere = scope.takenNames.includes(name) && name !== lastKey(needed[k] as string);
        if (takenElsewhere || names.indexOf(name) !== k) return { problem: 'nameTaken', values: { name } };
    }
    const nameOf = (path: string): string => {
        const k = needed.indexOf(path);
        if (k >= 0) return names[k] as string;
        if (path === info.path) return info.id ?? lastKey(path);
        const part = partByPath(saveScope, path);
        return part ? part.name : lastKey(path);
    };
    const button = nameOf(info.path);
    const { press, result, required } = saveUnits(saveScope, made, button);
    const guarded = guardedParts(saveScope, made, nameOf);
    const sources = chosenSources(saveScope, made);
    const value = form ? { form: `#${nameOf(form.path)}` } : Object.fromEntries(sources.map(([field, path]) => [field, `#${nameOf(path)}.value`]));
    const after: JsonRecord[] = [];
    if (made.clear && form) after.push({ command: 'reset', target: `#${nameOf(form.path)}` });
    else if (made.clear) for (const path of [...new Set(sources.map((entry) => entry[1]))]) after.push({ command: 'set', target: `#${nameOf(path)}.value`, value: clearedValue(saveScope, path) });
    if (made.then) after.push({ command: 'navigate', target: made.then });
    const save = { command: 'save-data', into: dataset.path, value, ...(after.length > 0 && { as: lastKey(result), await: 'applied' }) };
    const when = { path: `#${button}.pressed`, ...(guarded.length > 0 && { if: saveGuard(guarded) }) };
    // In the browser: the fields it reads may show values only the page holds, and the server checks the record it saves
    const units: UnitWrite[] = [{ unit: press, value: { when, runs: 'browser', do: [save] } }];
    if (after.length > 0) units.push({ unit: result, value: { when: { result: lastKey(result), is: 'accepted' }, runs: 'browser', do: after } });
    else if (made.units && made.units.result) units.push({ unit: made.units.result, remove: true });
    if (guarded.length > 0) units.push({ unit: required, value: { when: { path: `#${button}.pressed` }, runs: 'browser', do: requiredMarks(guarded) } });
    else if (made.units && made.units.required) units.push({ unit: made.units.required, remove: true });
    return { what: 'actSave', operations: needed.map((path, k) => ({ op: 'set', path: `${path}.@id`, value: names[k] })), back: [], units, held: { ...held, saving: null } };
}

/** A change of the Save a record form: kept, and nothing written until Save this */
function saveChange(scope: Scope, held: EventsHeld, made: SaveForm, intent: JsonRecord): SectionWrite | null {
    const saveScope = scope as unknown as SaveScope;
    const next: SaveForm = { ...made, sources: { ...made.sources }, names: { ...made.names } };
    const raw = intent['value'];
    switch (intent['save']) {
        case 'into': {
            const dataset = pick(scope.datasets.filter((each) => each.kind === 'dataset'), raw, 'd');
            if (!dataset || dataset.path === made.dataset) return null;
            next.dataset = dataset.path;
            next.sources = {};
            preselect(next, saveScope);
            break;
        }
        case 'form': if ((raw === true) === made.form) return null; next.form = raw === true; break;
        case 'clear': if ((raw === true) === made.clear) return null; next.clear = raw === true; break;
        case 'then': {
            const then = raw === UNSET || raw === null || raw === undefined ? null : String(raw);
            if (then === made.then) return null;
            next.then = then;
            break;
        }
        case 'from': {
            const field = String(intent['field']);
            const part = raw === UNSET ? null : pick(sourceParts(saveScope), raw, 'p');
            if (raw !== UNSET && !part) return null;
            if ((made.sources[field] || undefined) === (part ? part.path : undefined)) return null;
            if (part) next.sources[field] = part.path;
            else delete next.sources[field];
            break;
        }
        case 'name': {
            const path = String(intent['path']);
            if (made.names[path] === String(raw ?? '')) return null;
            next.names[path] = String(raw ?? '');
            break;
        }
        default: return null;
    }
    return keep(held, { saving: next });
}

/**
 * The write of what the person did in the events section (`intent`):
 * - `{ pick: 'A' | 'B' | 'C', event, n, value }`: a choice or value of an action's line;
 * - `{ up, event, n }` and `{ remove, event, n }`: Move up and Remove;
 * - `{ add: event, kind }`: Add…, written at once for Undo and Redo, else kept as an action being made or the open form;
 * - `{ open: event }`: another event's section opened;
 * - `{ editSave: unit }`, `{ save: 'into' | 'form' | 'from' | 'clear' | 'then' | 'name', … }`, `{ save: 'apply' }`
 *   and `{ save: 'cancel' }`: the Save a record form;
 * - `{ openUnit: unit }`, `{ removeUnits: unit }` (asked first, then `{ removeUnits, sure: true }`) and `{ keepUnits: true }`.
 * Null for an intent that changes nothing (a choice reports its value again when it is drawn)
 */
export function eventsWrite(info: NodeRead | null | undefined, scope: Scope | null | undefined, intent: unknown, heldState: unknown): SectionWrite | SectionProblem | null {
    if (!isRecord(info) || !isRecord(scope) || !isRecord(intent)) return null;
    const held = heldOf(info, heldState);
    const events = eventsOf(info);
    const event = typeof intent['event'] === 'string' ? intent['event'] : '';
    const n = typeof intent['n'] === 'number' ? intent['n'] : Number(intent['n']);
    if (typeof intent['pick'] === 'string') return events.includes(event) && Number.isInteger(n) ? pickWrite(info, scope, held, event, n, intent['pick'], intent['value']) : null;
    if (intent['up'] === true || intent['remove'] === true) {
        if (!events.includes(event) || !Number.isInteger(n)) return null;
        const choices = actionChoices(scope as unknown as JsonRecord, info.path, event);
        const actions = actionsOf(info.settings['on'], event).map((action) => spelled(action, choices));
        if (intent['up'] === true) {
            if (n < 1 || n >= actions.length) return null;
            const next = actions.slice();
            next.splice(n - 1, 2, actions[n], actions[n - 1]);
            return actionsWrite(info, event, next, 'actUp');
        }
        if (n === actions.length && held.draft && held.draft.event === event) return keep(held, { draft: null });
        if (n >= actions.length) return null;
        // The section stays open when its last action goes, so another can be added where the person is
        const opened = event === 'press' || held.opened.includes(event) ? held.opened : [...held.opened, event];
        return actionsWrite(info, event, actions.filter((_each, index) => index !== n), 'actRemove', undefined, { ...held, opened });
    }
    if (typeof intent['add'] === 'string') {
        const added = intent['add'];
        const kind = String(intent['kind']);
        if (!events.includes(added)) return null;
        const actions = actionsOf(info.settings['on'], added);
        if (kind === 'undo' || kind === 'redo') return actionsWrite(info, added, [...actions, { command: kind }], SENTENCES[kind] as string);
        if (kind === 'save') return added === 'press' && pressable(info) && held.saving === null ? keep(held, { saving: newSave(scope) }) : null;
        if (!(DRAFTS as readonly string[]).includes(kind)) return null;
        if (held.draft && held.draft.event === added && held.draft.kind === kind) return null;
        return keep(held, { draft: { event: added, kind: kind as ActionDraft['kind'], n: actions.length, ...(kind === 'show' && { how: 'toggle' as const }) } });
    }
    if (typeof intent['open'] === 'string') {
        const opened = intent['open'];
        if (!events.includes(opened) || opened === 'press' || held.opened.includes(opened)) return null;
        return keep(held, { opened: [...held.opened, opened] });
    }
    if (typeof intent['editSave'] === 'string') {
        const unit = scope.units.find((each) => each.unit === intent['editSave']);
        const made = unit ? editSave(scope, unit) : null;
        return made ? keep(held, { saving: made }) : null;
    }
    if (typeof intent['save'] === 'string') {
        if (intent['save'] === 'open') return { what: '', operations: [], back: [], view: 'statenet' };
        if (!held.saving) return null;
        if (intent['save'] === 'cancel') return keep(held, { saving: null });
        if (intent['save'] === 'apply') return applySave(info, scope, held, held.saving);
        return saveChange(scope, held, held.saving, intent);
    }
    if (typeof intent['openUnit'] === 'string') return { what: '', operations: [], back: [], unit: intent['openUnit'] };
    if (typeof intent['removeUnits'] === 'string') {
        const unit = scope.units.find((each) => each.unit === intent['removeUnits']);
        if (!unit) return null;
        if (intent['sure'] !== true) return held.removing === unit.unit ? null : keep(held, { removing: unit.unit });
        const units = [...new Set([unit.unit, ...unit.results, ...(unit.save?.result ? [unit.save.result] : []), ...(unit.save?.required ? [unit.save.required] : [])])];
        return { what: 'actRemove', operations: [], back: [], units: units.map((each) => ({ unit: each, remove: true })), held: { ...held, removing: null } };
    }
    if (intent['keepUnits'] === true) return held.removing === null ? null : keep(held, { removing: null });
    return null;
}

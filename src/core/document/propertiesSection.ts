import { LOGIC_FUNCTION_NAMES, compileExpression } from '../logic/values.js';
import { computedChoices, computedRule, computedTakes, expressionCalls, expressionFieldMiss, expressionPaths, expressionProblem } from './computedValue.js';
import type { ComputedChoice } from './computedValue.js';
import { dataKind } from './dataChoices.js';
import type { Scope, ScopeComputed } from './editInfo.js';
import { UNSET } from './layoutSection.js';
import { TRANSLATION_LANGUAGES, isTextName } from '../locale/languageCode.js';
import { describeLink, linkDrawn, linkGroups, linkWrites, unlinkWrites } from './linkChoices.js';
import type { LinkGroup, LinkProperty, LinkTarget } from './linkChoices.js';
import { screenFits } from './pressActions.js';
import type { NodeRead } from './reads.js';
import { freeUnit } from './saveRecord.js';
import { inspectorFieldAt, inspectorGroup } from './inspectorGroups.js';
import type { NodeOperation, SectionWrite } from './sections.js';

/**
 * The inspector's properties section: a field per property of the node, which the property inspector draws by its
 * shape, and in place of a property's field what a field does not say: what a linked property reads, the rule that
 * computes it, the Link chooser while it is open, and a text's translations under its own field.
 *
 * The lines it draws in place of fields carry their own `on`: a field first copies what it holds into the section's
 * typed texts (`typedAt`, by the field's key), then sets the intent (`intentAt`) naming that key, so the intent,
 * which redraws the fields, is the last command and reads no field. A drawn line's `.path` is the inspector's (it is
 * drawn in the inspector's runtime branch), so a field reads its own value by its place below the inspector
 * (`inspectorFieldAt`). What the
 * section holds while the person works (the open chooser, a rule being removed, the literal a link replaced) is its
 * `held` state, which a write hands back to be kept. The words are its composition's, given by name
 * (`PROPERTIES_WORDS`); `languages` are the languages its translations are drawn in besides the app's: those the
 * Locale view holds unsaved (`held`) and the one the board shows (`shown`)
 */

type JsonRecord = Record<string, unknown>;
type Words = Readonly<Record<string, string>>;
type Node = Record<string, unknown>;

/** The words the section's composition gives it, by name; `intentAt` and `typedAt` are paths, `locale` the editor's language */
export const PROPERTIES_WORDS = [
    'intentAt', 'typedAt', 'locale',
    'showDataIn', 'linkedTo', 'linkChange', 'unlink', 'unlinkWhat', 'emptyUntilChosen', 'notTranslated', 'nothingFits', 'noData', 'openStatenet',
    'noList', 'linkFrom', 'linkField', 'expressionField', 'expressionHint', 'computedApply', 'cancel', 'fromRow', 'fromSelected',
    'allRecords', 'fromSync', 'syncStatus', 'syncMode', 'syncWaiting', 'fromParts', 'computed', 'countOf', 'sumOf', 'smallestOf',
    'largestOf', 'expressionOf', 'expression', 'setByRule', 'remove', 'openLogic', 'inDefault', 'translationOf',
    'expressionBraces', 'expressionBrackets', 'expressionUnreadable', 'expressionFunction', 'expressionData', 'expressionNoField', 'expressionReads',
    'ruleRemove', 'keep', 'notSet', 'showTranslations', 'addLanguage', 'noTranslations'
] as const;

/** The Link chooser open on a property: the group chosen in From, and an expression shown with what is wrong with it */
export interface Linking {
    readonly name: string;
    readonly group: string | null;
    readonly expression?: string;
    readonly problem?: string;
}

/** What the section holds while the person works, for the part at `path`; `kept` outlives the part */
export interface PropertiesHeld {
    readonly path: string;
    readonly linking: Linking | null;
    /** A rule being removed, by the property it computes, waiting for Remove or Keep */
    readonly removing: string | null;
    /** The text whose translations are open, by its property */
    readonly translating: string | null;
    /** The languages added to that text here, each drawn as an empty field until it is typed in */
    readonly adding: readonly string[];
    /** The literal each link replaced (`<path>.<name>`), which Unlink writes back */
    readonly kept: Readonly<Record<string, unknown>>;
}

/** The languages its translations are drawn in besides the app's */
export interface PropertiesLanguages {
    readonly held?: readonly string[];
    readonly shown?: string | null;
}

/** What the section shows: the property inspector's own state */
export interface PropertiesView {
    readonly hidden: boolean;
    readonly shapes: JsonRecord;
    readonly groups: JsonRecord;
    readonly values: JsonRecord;
    readonly hide: readonly string[];
    readonly choices: JsonRecord;
    readonly replace: JsonRecord;
    /** The Data tab's Show data: hidden with no part or nothing to show data in */
    readonly linksHidden: boolean;
    /** Each linked property: what it reads in words, and whether Unlink has a value to write back */
    readonly links: readonly ShownLink[];
    /** The properties that may show data and do not yet: "Show data in…", the first choosing none */
    readonly linkOptions: Readonly<Record<string, { readonly _label: string }>>;
    /** What "Show data in…" shows: always its first choice, so a choice made opens the chooser and the field reads none again */
    readonly linkChosen: string;
}

/** A linked property as the Data tab's Show data lists it */
export interface ShownLink {
    readonly name: string;
    readonly line: string;
    readonly unlinkHidden: boolean;
}

/** A translation written through the Locale view's route */
export interface LocaleWrite {
    readonly tree: string;
    readonly op: 'set' | 'remove';
    readonly path: string;
    readonly value?: string;
}

/** The section's write: a node write, logic units, or translations of one language (`locale`) */
export interface PropertiesWrite extends SectionWrite {
    /** The writes back when they are more than a node write (a link drops a text's translations) */
    readonly undo?: readonly unknown[];
    /** Translations of one language, with what the text held in it before (`held`, for Undo) */
    readonly locale?: { readonly language: string; readonly writes: readonly LocaleWrite[]; readonly held?: unknown };
}

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);
const fill = (text: string | undefined, values: Readonly<Record<string, string>>): string => (text ?? '').replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? (values[key] as string) : all));
const lastKey = (path: string): string => path.slice(path.lastIndexOf('.') + 1);
const clip = (text: string, size: number): string => (text.length > size ? text.slice(0, size - 1) + '…' : text);

/** A property's name in words: Font size for fontSize, Text for _text */
export function labelFor(name: string): string {
    const words = name.replace(/^_/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A language's name in the editor's language, or its code */
function languageName(code: string, locale: string | undefined): string {
    try {
        return new Intl.DisplayNames([locale || 'en'], { type: 'language' }).of(code) ?? code;
    } catch {
        return code;
    }
}

/** What the section holds for the part `info` reads: what it held for that part, else a fresh one keeping `kept` */
export function heldProperties(info: NodeRead | null | undefined, held: unknown): PropertiesHeld {
    const given = isRecord(held) ? held : {};
    const kept = isRecord(given['kept']) ? given['kept'] : {};
    const path = isRecord(info) ? info.path : '';
    if (given['path'] !== path) return { path, linking: null, removing: null, translating: null, adding: [], kept };
    const linking = isRecord(given['linking']) && typeof given['linking']['name'] === 'string' ? (given['linking'] as unknown as Linking) : null;
    const translating = typeof given['translating'] === 'string' ? given['translating'] : null;
    const adding = translating !== null && Array.isArray(given['adding']) ? given['adding'].filter((code): code is string => typeof code === 'string') : [];
    return { path, linking, removing: typeof given['removing'] === 'string' ? given['removing'] : null, translating, adding, kept };
}

/** The rule that sets a property of the node by its name (`scope.computed`), undefined when none does */
function computedAt(scope: Scope | null | undefined, name: string): ScopeComputed | undefined {
    return ((scope && scope.computed) || []).find((each) => each.property === name);
}

/** Whether a property is a text the app holds translations of: its name starts with exactly one `_` */
function translatable(info: NodeRead, name: string): boolean {
    return isTextName(name) && isRecord(info.translations) && Object.hasOwn(info.translations, name);
}

/** A text's plural forms (`{ one, other }`): the field cannot edit them, so they get no translations here */
function plural(value: unknown): boolean {
    if (!isRecord(value)) return false;
    const forms = Object.entries(value);
    const known = ['zero', 'one', 'two', 'few', 'many', 'other'];
    return forms.length > 0 && forms.every(([form, text]) => known.includes(form) && typeof text === 'string');
}

/**
 * The languages a part's translations are drawn in: the app's (its default first), those held unsaved and the one the
 * board shows, never the default; the one the board shows first, and `shown` names it while it is not the default
 */
export function languagesOf(info: NodeRead, given: unknown): { base: string; shown: string | null; languages: string[] } {
    const languages = Array.isArray(info.languages) ? info.languages : [];
    const base = typeof languages[0] === 'string' ? languages[0] : 'en';
    const extra: PropertiesLanguages = isRecord(given) ? (given as PropertiesLanguages) : {};
    const held = Array.isArray(extra.held) ? extra.held : [];
    const shown = typeof extra.shown === 'string' && extra.shown !== base ? extra.shown : null;
    const all = [...languages.slice(1), ...held, ...(shown ? [shown] : [])].filter((code, index, list): code is string => typeof code === 'string' && code !== base && list.indexOf(code) === index);
    return { base, shown, languages: shown ? [shown, ...all.filter((code) => code !== shown)] : all };
}

/** The path of a property as a locale's overlay names it in its tree: `root` for the tree's root */
export function overlayPath(path: string, tree: string): string {
    const base = tree === 'app' ? '$.app' : '$.screens.' + tree;
    return 'root' + path.slice(base.length);
}

/** A computed value in words: "Count of Books", "Sum of pages in Books", or the expression */
function computedWords(choice: ComputedChoice, expression: string | null, scope: Scope | null | undefined, words: Words): string {
    const found = choice.into && scope ? (scope.datasets || []).find((each) => each.path === choice.into) : undefined;
    const dataset = choice.dataset || (found ? found.name : choice.into || '');
    const field = choice.field ?? '';
    if (choice.kind === 'count') return fill(words['countOf'], { dataset });
    if (choice.kind === 'sum') return fill(words['sumOf'], { field, dataset });
    if (choice.kind === 'min') return fill(words['smallestOf'], { field, dataset });
    if (choice.kind === 'max') return fill(words['largestOf'], { field, dataset });
    return expression ? fill(words['expressionOf'], { expression: clip(expression, 60) }) : (words['expression'] ?? '');
}

const SYNC_WORDS: Readonly<Record<string, string>> = { status: 'syncStatus', mode: 'syncMode', waiting: 'syncWaiting' };

/** A link's target in words, as its linked line says it ("Selected in Books › title", "This row › title") */
function linkWords(target: string, scope: Scope | null | undefined, words: Words): string {
    const said = describeLink(target, (scope ?? {}) as unknown as JsonRecord);
    if (said['kind'] === 'row') return `${words['fromRow'] ?? ''} › ${said['field'] ?? ''}`;
    if (said['kind'] === 'selected') return `${fill(words['fromSelected'], { part: said['part'] ?? '' })} › ${said['field'] ?? ''}`;
    if (said['kind'] === 'records') return `${said['name'] ?? ''} › ${words['allRecords'] ?? ''}`;
    if (said['kind'] === 'field') return `${said['name'] ?? ''} › ${said['field'] ?? ''}`;
    if (said['kind'] === 'record') return `${said['name'] ?? ''} › ${said['key'] ?? ''} › ${said['field'] ?? ''}`;
    if (said['kind'] === 'part') return `${said['part'] ?? ''} › ${labelFor(said['property'] ?? '')}`;
    if (said['kind'] === 'sync') return `${words['fromSync'] ?? ''} › ${words[SYNC_WORDS[said['which'] ?? ''] ?? ''] ?? ''}`;
    return said['text'] ?? target;
}

/** A group of the chooser's From in words */
function groupWords(group: ChooserGroup, words: Words): string {
    if (group.kind === 'row') return words['fromRow'] ?? '';
    if (group.kind === 'selected') return fill(words['fromSelected'], { part: group.title ?? '' });
    if (group.kind === 'parts') return words['fromParts'] ?? '';
    if (group.kind === 'sync') return words['fromSync'] ?? '';
    if (group.kind === 'computed') return words['computed'] ?? '';
    return group.title ?? '';
}

/** A target of the chooser's Field in words */
function targetWords(target: ChooserTarget, words: Words): string {
    if (target.computed) return computedWords(target.computed, null, null, words);
    if (target.word) return words[target.word] ?? '';
    if (target.part) return `${target.part} › ${labelFor(target.property ?? '')}`;
    return target.field ?? '';
}

/** An example of what an expression reads, from the app's first dataset */
function expressionExample(scope: Scope | null | undefined): string {
    const dataset = ((scope && scope.datasets) || []).find((each) => each.kind === 'dataset');
    return `size(${dataset ? dataset.path : '$.data.books'})`;
}

/** Whether a typed expression compiles, as the rule written of it must */
function compiles(expression: string): boolean {
    try {
        compileExpression(expression.trim());
        return true;
    } catch {
        return false;
    }
}

/** What is wrong with a typed expression in words, null when a rule can be made of it */
export function expressionWords(expression: string, scope: Scope | null | undefined, words: Words): string | null {
    const datasets = (scope && scope.datasets) || [];
    const fields = Object.fromEntries(datasets.filter((each) => each.kind === 'dataset').map((each) => [each.path, each.fields.map((field) => field.name)]));
    const known = { functions: LOGIC_FUNCTION_NAMES, data: datasets.map((each) => each.path), fields };
    const problem = expressionProblem(expression, known);
    if (problem === null) return compiles(expression) ? null : words['expressionUnreadable'] ?? '';
    if (problem === 'braces') return words['expressionBraces'] ?? '';
    if (problem === 'brackets') return words['expressionBrackets'] ?? '';
    if (problem === 'function') return fill(words['expressionFunction'], { name: expressionCalls(expression).find((each) => !LOGIC_FUNCTION_NAMES.includes(each)) ?? '' });
    if (problem === 'data') return fill(words['expressionData'], { path: expressionPaths(expression).find((each) => each.startsWith('$.data.') && !known.data.some((bound) => each === bound || each.startsWith(bound + '.'))) ?? '' });
    if (problem === 'field') {
        const miss = expressionFieldMiss(expression, fields);
        const dataset = miss ? datasets.find((each) => each.path === miss.path) : undefined;
        return fill(words['expressionNoField'], { field: miss ? miss.field : '', dataset: dataset ? dataset.name || dataset.binding : '' });
    }
    return fill(words['expressionReads'], { example: expressionExample(scope) });
}

/** A target of the chooser: a link's place, or a computed value */
type ChooserTarget = LinkTarget & { readonly computed?: ComputedChoice };
/** A group of the chooser: the link groups, then "Shows a computed value" */
type ChooserGroup = Omit<LinkGroup, 'kind' | 'targets'> & { readonly kind: LinkGroup['kind'] | 'computed'; readonly targets: readonly ChooserTarget[] };

/**
 * The groups the Link chooser offers a property: the link groups, then "Shows a computed value" for a text that is not
 * linked while the app has a dataset. A property a rule computes is offered the computed values only
 */
function chooserGroups(scope: Scope | null | undefined, info: NodeRead, name: string, shape: LinkProperty): ChooserGroup[] {
    const settings = info.settings;
    const linked = typeof settings['<-' + name] === 'string';
    const offered = computedTakes(name, shape) && !linked ? computedChoices(scope) : [];
    const computed: ChooserGroup[] = offered.length > 0 ? [{ key: 'computed', kind: 'computed', targets: offered.map((choice) => ({ path: '', computed: choice })) }] : [];
    if (computedAt(scope, name) && !linked) return computed;
    return [...linkGroups((scope ?? {}) as unknown as JsonRecord, info.path, name, shape), ...computed];
}

/** The `on` commands of the section's lines */
class Commands {
    /** `at`: where the line drawn in place of a property's field sits below the inspector */
    constructor(private readonly words: Words, private readonly at = '') {}
    /** The same commands for the line drawn in place of the field at `at` */
    within(at: string): Commands {
        return new Commands(this.words, at);
    }
    /** Sets the intent */
    intent(value: JsonRecord): JsonRecord[] {
        return [{ command: 'set', target: this.words['intentAt'] ?? '', value }];
    }
    /** Keeps what the field at `field` in the line typed or chose under `key` of the typed texts, then sets the intent naming it */
    typed(value: JsonRecord, key: string, field: string): JsonRecord[] {
        return [this.keep(key, field), { command: 'set', target: this.words['intentAt'] ?? '', value: { ...value, typed: key } }];
    }
    /** Keeps the value of the field at `field` in the line (`children.<key>…`) under `key` of the typed texts */
    keep(key: string, field: string): JsonRecord {
        return { command: 'set', target: `${this.words['typedAt'] ?? ''}.${key}`, from: `.${this.at}.${field}.value` };
    }
}

const button = (title: string, on: JsonRecord[], more: Node = {}): Node => ({ component: 'button', variant: 'soft', size: 'sm', _title: title, ...more, on: { press: on } });
const row = (children: Node, layout: Node = {}): Node => ({ component: 'panel', padding: 'none', layout: { type: 'row', gap: 'sm', ...layout }, children });
const column = (children: Node, more: Node = {}): Node => ({ component: 'panel', padding: 'none', layout: { type: 'column', gap: 'sm' }, ...more, children });
const muted = (text: string): Node => ({ component: 'text', muted: true, _text: text });

/** A linked property: what it reads in words, then Change and, when there is a value to write back, Unlink */
function linkedLine(name: string, label: string, target: string, scope: Scope | null | undefined, unlinkable: boolean, words: Words, on: Commands): Node {
    const children: Node = {
        linkedTo: { component: 'text', _text: fill(words['linkedTo'], { label, target: linkWords(target, scope, words) }) },
        buttons: row({
            change: button(words['linkChange'] ?? '', on.intent({ link: name })),
            ...(unlinkable && { unlink: button(words['unlink'] ?? '', on.intent({ unlink: name }), { icon: 'x' }) })
        })
    };
    if (describeLink(target, (scope ?? {}) as unknown as JsonRecord)['kind'] === 'selected') children['empty'] = muted(words['emptyUntilChosen'] ?? '');
    if (isTextName(name)) children['notTranslated'] = muted(words['notTranslated'] ?? '');
    return column(children);
}

/**
 * A property a rule sets: what it shows in words, then Change and Remove when "Shows a computed value" wrote the rule
 * (Remove asks first), else the rule's name and Open in Logic
 */
function computedLine(name: string, label: string, computed: ScopeComputed, scope: Scope | null | undefined, removing: boolean, words: Words, on: Commands): Node {
    const said = computed.choice ? computedWords(computed.choice, computed.expression, scope, words) : fill(words['setByRule'], { unit: lastKey(computed.unit) });
    const buttons = removing
        ? { sure: button(words['remove'] ?? '', on.intent({ removeSure: name }), { tone: 'danger' }), keep: button(words['keep'] ?? '', on.intent({ keep: true })) }
        : computed.choice
          ? { change: button(words['linkChange'] ?? '', on.intent({ link: name })), remove: button(words['remove'] ?? '', on.intent({ remove: name }), { icon: 'trash' }) }
          : { open: button(words['openLogic'] ?? '', on.intent({ logic: name })) };
    return column({
        linkedTo: { component: 'text', _text: fill(words['linkedTo'], { label, target: said }) },
        ...(removing && { ask: { component: 'text', _text: fill(words['ruleRemove'], { unit: lastKey(computed.unit) }) } }),
        buttons: row(buttons),
        ...(isTextName(name) && { notTranslated: muted(words['notTranslated'] ?? '') })
    });
}

/**
 * The Link chooser in place of a property's field: From, Field (open once a group is chosen) and Cancel. With no group,
 * an app with no dataset is told it has no data yet, with Open Statenet, and, when the screen has no list or table, to
 * place one; an app that has data is told nothing in it fits the property
 */
function linkChooser(label: string, groups: readonly ChooserGroup[], scope: Scope | null | undefined, path: string, linking: Linking, words: Words, on: Commands): Node {
    const children: Node = { linkTitle: { component: 'text', textRole: 'label', _text: label } };
    if (groups.length === 0 && ((scope && scope.datasets) || []).length > 0) {
        children['noData'] = { component: 'text', _text: fill(words['nothingFits'], { label }) };
    } else if (groups.length === 0) {
        const tree = (at: string): string | undefined => (/^\$\.(app|screens\.[^.]+)/.exec(at) ?? [])[1];
        // A list or table whose chosen row a link reads: one that selects one row or none (linkChoices' selected group),
        // never a part that only exposes a record of its own, such as a panel's boxes
        const hasList = ((scope && scope.parts) || []).some(
            (part) => tree(part.path) === tree(path) && (part.selectable === 'single' || part.selectable === 'none') && Array.isArray(part.records) && part.records.length > 0
        );
        children['noData'] = { component: 'text', _text: words['noData'] ?? '' };
        children['dataOpen'] = { component: 'button', size: 'sm', _title: words['openStatenet'] ?? '', on: { press: on.intent({ openData: true }) } };
        if (!hasList) children['noList'] = muted(words['noList'] ?? '');
    } else {
        const at = groups.findIndex((group) => group.key === linking.group);
        children['linkFrom'] = {
            component: 'selectField',
            size: 'sm',
            _label: words['linkFrom'] ?? '',
            options: { [UNSET]: { _label: '…' }, ...Object.fromEntries(groups.map((group, index) => [`g${index}`, { _label: groupWords(group, words) }])) },
            value: at < 0 ? UNSET : `g${at}`,
            on: { change: on.typed({ from: true }, 'from', 'children.linkFrom') }
        };
        const targets = at >= 0 ? (groups[at] as ChooserGroup).targets : [];
        // An expression being typed keeps "An expression…" chosen, with its field and Show this under it
        const typing = linking.expression !== undefined && at >= 0 && (groups[at] as ChooserGroup).kind === 'computed';
        const typed = typing ? targets.findIndex((target) => target.computed?.kind === 'expression') : -1;
        children['linkField'] = {
            component: 'selectField',
            size: 'sm',
            _label: words['linkField'] ?? '',
            options: { [UNSET]: { _label: '…' }, ...Object.fromEntries(targets.map((target, index) => [`t${index}`, { _label: targetWords(target, words) }])) },
            value: typed >= 0 ? `t${typed}` : UNSET,
            disabled: at < 0,
            on: { change: on.typed({ field: true }, 'field', 'children.linkField') }
        };
        if (typed >= 0) {
            const problem = linking.problem ? { error: 'expression', _errors: { expression: linking.problem } } : {};
            children['computedExpr'] = { component: 'textField', size: 'sm', _label: words['expressionField'] ?? '', value: linking.expression ?? '', ...problem, on: { change: [on.keep('expression', 'children.computedExpr')] } };
            children['computedHint'] = muted(fill(words['expressionHint'], { example: expressionExample(scope) }));
            children['computedApply'] = { component: 'button', size: 'sm', _title: words['computedApply'] ?? '', on: { press: on.intent({ apply: true, typed: 'expression' }) } };
        }
    }
    children['linkCancel'] = button(words['cancel'] ?? '', on.intent({ cancel: true }));
    return { component: 'panel', padding: 'none', variant: 'outline', layout: { type: 'column', gap: 'sm' }, children };
}

/**
 * A text's own field (in the default language while the board shows another) with a button showing how many
 * translations it has; while that is open, a field per language and a choice that adds one
 */
function translatedText(name: string, label: string, value: unknown, info: NodeRead, translating: ReturnType<typeof languagesOf>, state: PropertiesHeld, words: Words, on: Commands): Node {
    const own = translating.shown ? fill(words['inDefault'], { label, language: languageName(translating.base, words['locale']) }) : label;
    const held = (isRecord(info.translations) && isRecord(info.translations[name]) ? info.translations[name] : {}) as JsonRecord;
    const library = (isRecord(info.library) && isRecord(info.library[name]) ? info.library[name] : {}) as JsonRecord;
    const open = state.translating === name;
    const languages = [...translating.languages, ...(open ? state.adding : [])].filter((code, index, list) => code !== translating.base && list.indexOf(code) === index);
    const count = languages.filter((code) => typeof held[code] === 'string' && held[code] !== '').length;
    const ownRow = row({
        // Its change is raised for any value, so the text typed is kept over a revision read while it has the focus (keepTyped):
        // the value read is not written back as typed, nor the typed text over it
        field: { component: 'textField', size: 'sm', _label: own, value: typeof value === 'string' ? value : '', keepTyped: true, placement: { grow: 1 }, on: { change: on.typed({ own: name }, `own_${name}`, 'children.own.children.field') } }
    }, { align: 'end' });
    const title = fill(words['showTranslations'], { count: String(count) });
    // The fields sit in a panel of their own ahead of the choice, so a language added draws above the choice
    const translations: Node = {};
    if (languages.length === 0) translations['none'] = muted(words['noTranslations'] ?? '');
    languages.forEach((code) => {
        const placeholder = library[code];
        const key = `l_${code.replace(/[^\w]/g, '_')}`;
        translations[key] = {
            component: 'textField',
            size: 'sm',
            _label: fill(words['translationOf'], { label, language: languageName(code, words['locale']) }),
            // No keepTyped: a translation a conflict refused shows what the app holds at once, the focus still in it
            value: typeof held[code] === 'string' ? held[code] : '',
            ...(typeof placeholder === 'string' && { _placeholder: placeholder }),
            on: { change: on.typed({ translate: name, code }, `tr_${name}_${key}`, `children.translate.children.pop.body.children.fields.children.${key}`) }
        };
    });
    const more = TRANSLATION_LANGUAGES.filter((code) => code !== translating.base && !languages.includes(code));
    const box: Node = { fields: column(translations) };
    if (more.length > 0) {
        box['add'] = {
            component: 'selectField',
            size: 'sm',
            _label: words['addLanguage'] ?? '',
            options: [{ value: UNSET, label: '…' }, ...more.map((code) => ({ value: code, label: languageName(code, words['locale']) }))],
            value: UNSET,
            on: { change: on.typed({ addLanguage: name }, `add_${name}`, 'children.translate.children.pop.body.children.add') }
        };
    }
    // A popover beside the button, out toward the board; its open and close name the text, so the held state follows it
    const pop = {
        component: 'popover', anchor: 'end', width: 'md', open, _label: title,
        trigger: { component: 'button', variant: open ? 'soft' : 'ghost', tone: 'neutral', size: 'sm', icon: 'chevron-right', iconPosition: 'end', _title: title },
        body: column(box),
        on: { open: on.intent({ translations: name, open: true }), close: on.intent({ translations: name, open: false }) }
    };
    return column({ own: ownRow, translate: row({ pop }) });
}

/** The names of the route params a link gives (its params), null when they are known only when it runs */
function linkParams(settings: JsonRecord): string[] | null {
    const params = settings['params'];
    if (typeof params === 'string') return null;
    return isRecord(params) ? Object.keys(params) : [];
}

/**
 * A look property the node leaves unset shows what it is given instead of its shape's default: the shape with that value
 * as its default and `chosenFrom` saying where it comes from (ancestor, narrow, theme or suggested), which the inspector
 * says under its field; clearing the node's value returns it to that
 */
function chosenShape(info: NodeRead, name: string, shape: JsonRecord): JsonRecord {
    const chosen = info.themed?.[name];
    if (chosen === undefined || chosen.from === 'default' || chosen.value === undefined || Object.hasOwn(info.settings, name)) return shape;
    return { ...shape, default: chosen.value, chosenFrom: chosen.from };
}

const VIEW_EMPTY: PropertiesView = { hidden: true, shapes: {}, groups: {}, values: {}, hide: [], choices: {}, replace: {}, linksHidden: true, links: [], linkOptions: {}, linkChosen: UNSET };

/** The properties section of the node `info` reads, with the scope, what it holds and the languages besides the app's */
export function propertiesView(info: NodeRead | null | undefined, scope: Scope | null | undefined, held: unknown, languages: unknown, words: Words): PropertiesView {
    if (!isRecord(info) || !isRecord(info.component)) return VIEW_EMPTY;
    const properties = (info.component.properties ?? {}) as Record<string, LinkProperty & JsonRecord>;
    const settings = info.settings;
    const state = heldProperties(info, held);
    const lines = new Commands(words);
    // A list's or a table's items are chosen in its Data section; what a component keeps while it runs is not drawn
    const data = dataKind(properties) !== null;
    const entries = Object.entries(properties).filter(([name, shape]) => isRecord(shape) && linkDrawn(shape) !== null && !(data && name === 'items'));
    const translating = languagesOf(info, languages);
    const values: JsonRecord = {};
    const choices: JsonRecord = {};
    const replace: JsonRecord = {};
    const groups = isRecord(info.component.groups) ? info.component.groups : {};
    // The Data tab's Show data: what is linked, and what else may show data (only a property something may be offered to)
    const links: ShownLink[] = [];
    // Keyed by the property: a select repeats its options by key, so an array would keep the labels of a part before
    const linkOptions: Record<string, { _label: string }> = {};
    for (const [name, shape] of entries) {
        const label = labelFor(name);
        const on = lines.within(inspectorFieldAt(name, inspectorGroup(name, shape, groups)));
        const linked = settings['<-' + name];
        const value = name in settings ? settings[name] : shape.default;
        if (name in settings) values[name] = settings[name];
        const computed = computedAt(scope, name);
        if (typeof linked === 'string') {
            const unlinkable = unlinkWrites(info.path, name, settings, properties, state.kept[`${info.path}.${name}`]) !== null;
            links.push({ name, line: fill(words['linkedTo'], { label, target: linkWords(linked, scope, words) }), unlinkHidden: !unlinkable });
        } else if (!computed && chooserGroups(scope, info, name, shape).length > 0) linkOptions[name] = { _label: label };
        if (state.linking?.name === name) replace[name] = linkChooser(label, chooserGroups(scope, info, name, shape), scope, info.path, state.linking, words, on);
        else if (computed && typeof linked !== 'string') replace[name] = computedLine(name, label, computed, scope, state.removing === name, words, on);
        else if (typeof linked === 'string') replace[name] = linkedLine(name, label, linked, scope, unlinkWrites(info.path, name, settings, properties, state.kept[`${info.path}.${name}`]) !== null, words, on);
        else if (name === 'screen' && settings['component'] === 'link' && isRecord(scope)) {
            // A link's screen is one of the app's: a choice, with a screen that is no longer there kept as it is named
            const given = linkParams(settings);
            choices[name] = { [UNSET]: { _label: words['notSet'] ?? '' }, ...Object.fromEntries((scope.screens || []).filter((screen) => screenFits(screen, given)).map((screen) => [screen.name, { _label: screen.title }])) };
        } else if (translatable(info, name) && !plural(value)) replace[name] = translatedText(name, label, value, info, translating, state, words, on);
    }
    return {
        hidden: false,
        shapes: Object.fromEntries(entries.map(([name, shape]) => [name, chosenShape(info, name, shape)])),
        groups,
        values,
        hide: [],
        choices,
        replace,
        linksHidden: links.length === 0 && Object.keys(linkOptions).length === 0,
        links,
        linkOptions: Object.keys(linkOptions).length === 0 ? {} : { [UNSET]: { _label: words['showDataIn'] ?? '' }, ...linkOptions },
        linkChosen: UNSET
    };
}

/** A write that changes only what the section holds */
const holding = (held: PropertiesHeld): PropertiesWrite => ({ what: '', operations: [], back: [], held });

/**
 * The write of what the person did in the properties section (intent): `{ link }` (or `{ link: true, typed }`) opens the chooser on a property,
 * `{ cancel }` closes it, `{ from, value }` chooses a group, `{ field, value }` a target (a link or a computed value
 * written, or an expression to type), `{ apply, value }` shows the expression typed; `{ unlink }` takes a link away,
 * `{ remove }` asks to remove a computed value's rule, `{ removeSure }` removes it and `{ keep }` keeps it;
 * `{ logic }` opens a rule in Logic and `{ openData }` Statenet; `{ own, value }` writes a translated text's own value
 * and `{ translate, code, value }` its translation. Null for an intent that changes nothing
 */
export function propertiesWrite(info: NodeRead | null | undefined, scope: Scope | null | undefined, given: unknown, held: unknown, words: Words, typed?: unknown): PropertiesWrite | null {
    if (!isRecord(info) || !isRecord(info.component) || !isRecord(given)) return null;
    // What a field typed is kept under the key the intent names, not in the intent
    const intent: JsonRecord = typeof given['typed'] === 'string' ? { ...given, value: isRecord(typed) ? typed[given['typed']] : undefined } : given;
    const properties = (info.component.properties ?? {}) as Record<string, LinkProperty>;
    const settings = info.settings;
    const state = heldProperties(info, held);
    const linking = state.linking;
    const name = (key: string): string | null => (typeof intent[key] === 'string' && Object.hasOwn(properties, intent[key]) ? intent[key] : null);
    // `{ link: true, typed }`: the property chosen in the Data tab's "Show data in…", read from what it typed
    const chosen = intent['link'] === true && typeof intent['value'] === 'string' && Object.hasOwn(properties, intent['value']) ? intent['value'] : null;
    if (name('link') !== null || chosen !== null) {
        const property = (chosen ?? name('link')) as string;
        const computed = computedAt(scope, property);
        const opened: Linking = computed?.choice ? { name: property, group: 'computed', ...(computed.choice.kind === 'expression' && { expression: computed.expression ?? '' }) } : { name: property, group: null };
        return holding({ ...state, linking: opened, removing: null });
    }
    if (intent['cancel'] === true) return holding({ ...state, linking: null });
    if (name('translations') !== null) {
        const property = name('translations') as string;
        if (intent['open'] === false) return state.translating === property ? holding({ ...state, translating: null, adding: [] }) : null;
        return state.translating === property ? null : holding({ ...state, translating: property, adding: [] });
    }
    if (name('addLanguage') !== null) {
        const code = intent['value'];
        if (typeof code !== 'string' || !TRANSLATION_LANGUAGES.includes(code)) return null;
        const property = name('addLanguage') as string;
        const adding = state.translating === property ? state.adding : [];
        return holding({ ...state, translating: property, adding: adding.includes(code) ? adding : [...adding, code] });
    }
    if (intent['keep'] === true) return holding({ ...state, removing: null });
    if (intent['openData'] === true) return { ...holding({ ...state, linking: null }), view: 'statenet' };
    if (name('logic') !== null) {
        const computed = computedAt(scope, name('logic') as string);
        return computed ? { what: '', operations: [], back: [], unit: computed.unit } : null;
    }
    if (name('remove') !== null) return holding({ ...state, removing: name('remove') });
    if (name('removeSure') !== null) {
        const computed = computedAt(scope, name('removeSure') as string);
        if (!computed?.choice) return null;
        return { what: 'link', values: { label: labelFor(computed.property) }, operations: [], back: [], units: [{ unit: computed.unit, remove: true }], held: { ...state, removing: null } };
    }
    if (name('unlink') !== null) {
        const property = name('unlink') as string;
        if (typeof settings['<-' + property] !== 'string') return null;
        const writes = unlinkWrites(info.path, property, settings, properties, state.kept[`${info.path}.${property}`]);
        if (!writes) return null;
        return { what: 'unlinkWhat', values: { label: labelFor(property) }, operations: writes.operations.map((each) => ({ ...each })), back: writes.back.map((each) => ({ ...each })) };
    }
    if (name('own') !== null) {
        const property = name('own') as string;
        const value = typeof intent['value'] === 'string' ? intent['value'] : '';
        if (settings[property] === value) return null;
        const at = `${info.path}.${property}`;
        return { what: labelFor(property), operations: [{ op: 'set', path: at, value }], back: [property in settings ? { op: 'set', path: at, value: settings[property] } : { op: 'remove', path: at }] };
    }
    if (name('translate') !== null && typeof intent['code'] === 'string') {
        const property = name('translate') as string;
        const code = intent['code'];
        if (!translatable(info, property)) return null;
        const text = typeof intent['value'] === 'string' && intent['value'].trim() !== '' ? intent['value'] : '';
        const translations = (info.translations as JsonRecord)[property];
        const before = isRecord(translations) ? translations[code] : undefined;
        if (text === (typeof before === 'string' ? before : '')) return null;
        const path = `${overlayPath(info.path, info.tree)}.${property}`;
        const write: LocaleWrite = text === '' ? { tree: info.tree, op: 'remove', path } : { tree: info.tree, op: 'set', path, value: text };
        return { what: 'translationOf', values: { label: labelFor(property), language: languageName(code, words['locale']) }, operations: [], back: [], locale: { language: code, writes: [write], held: before } };
    }
    if (!linking || !Object.hasOwn(properties, linking.name)) return null;
    const shape = properties[linking.name] as LinkProperty;
    const groups = chooserGroups(scope, info, linking.name, shape);
    if (intent['from'] === true) {
        const group = groups[Number(String(intent['value']).replace(/^g/, ''))];
        if (group === undefined || group.key === linking.group) return null;
        return holding({ ...state, linking: { name: linking.name, group: group.key } });
    }
    const group = groups.find((each) => each.key === linking.group);
    if (intent['field'] === true) {
        const target = group?.targets[Number(String(intent['value']).replace(/^t/, ''))];
        if (!group || !target) return null;
        if (target.computed?.kind === 'expression') return linking.expression !== undefined ? null : holding({ ...state, linking: { ...linking, expression: '' } });
        if (target.computed) return computedWrite(info, scope, state, target.computed);
        return linkWrite(info, state, group as LinkGroup, target);
    }
    if (intent['apply'] === true && linking.expression !== undefined) {
        const expression = typeof intent['value'] === 'string' ? intent['value'] : linking.expression;
        const problem = expressionWords(expression, scope, words);
        if (problem !== null) return holding({ ...state, linking: { ...linking, expression, problem } });
        return computedWrite(info, scope, state, { kind: 'expression' }, expression);
    }
    return null;
}

/**
 * The write of a link chosen: the link in place of the literal (kept for Unlink), with what a Selected group needs, as
 * one write that Undo takes back with the text's translations the link drops
 */
function linkWrite(info: NodeRead, state: PropertiesHeld, group: LinkGroup, target: LinkTarget): PropertiesWrite {
    const name = (state.linking as Linking).name;
    const settings = info.settings;
    const writes = linkWrites(info.path, name, settings, group, target);
    const key = `${info.path}.${name}`;
    const kept = { ...state.kept };
    if (name in settings) kept[key] = settings[name];
    else delete kept[key];
    const translations = isRecord(info.translations) && isRecord(info.translations[name]) ? info.translations[name] : {};
    const path = `${overlayPath(info.path, info.tree)}.${name}`;
    const restored = Object.entries(translations).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '');
    const undo = [{ operations: writes.back }, ...restored.map(([language, value]) => ({ language, writes: [{ tree: info.tree, op: 'set', path, value }] }))];
    return { what: 'link', values: { label: labelFor(name) }, operations: writes.operations as NodeOperation[], back: writes.back as NodeOperation[], undo, held: { ...state, linking: null, kept } };
}

/**
 * The write of a computed value: the part's name first when it has none (a node write of its own), then the rule that
 * sets the property, under its own unit name when one was shown before, else a free `<name><Property>`
 */
function computedWrite(info: NodeRead, scope: Scope | null | undefined, state: PropertiesHeld, choice: ComputedChoice, expression?: string): PropertiesWrite | null {
    const name = (state.linking as Linking).name;
    if (!isRecord(scope) || scope.row) return null;
    const own = typeof info.id === 'string' ? info.id : scope.suggested;
    const rule = computedRule(own, name, choice, expression);
    if (!rule || !own) return null;
    const bare = name.replace(/^_/, '');
    const held = computedAt(scope, name);
    const unit = held ? held.unit : freeUnit(scope.unitNames || [], `rules.${own}${bare.charAt(0).toUpperCase()}${bare.slice(1)}`);
    const naming: NodeOperation[] = typeof info.id === 'string' ? [] : [{ op: 'set', path: `${info.path}.@id`, value: own }];
    return { what: 'link', values: { label: labelFor(name) }, operations: naming, back: [], units: [{ unit, value: rule }], held: { ...state, linking: null } };
}

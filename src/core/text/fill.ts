/**
 * Templated texts (docs/design/stateui-page-gaps.md): a content text holds named placeholders, `{used} of {limit}` or
 * `{when:date}`, that the runtime fills from values in state. A placeholder is a name and, after a colon, a format from
 * the closed list `TEXT_FORMATS` or an ISO 4217 currency code in capitals (`{price:EUR}` writes a number as money); the text evaluates nothing and a value is written as text, never markup. A brace that
 * does not open a placeholder is kept as it is. DOM-free and pure: formats go through `Intl`.
 *
 * A text may instead be plural forms: an object of one text per form (`{ one: "{count} part", other: "{count} parts" }`),
 * forms from the closed list `PLURAL_FORMS` with `other` required. The value named `count` among the values chooses
 * the form by the rules of the language (`Intl.PluralRules`); a form the text lacks, or a count that is not a number,
 * falls back to `other`
 */

/** The formats a placeholder may name */
export const TEXT_FORMATS = ['text', 'number', 'integer', 'percent', 'date', 'dateTime', 'time', 'language'] as const;

export type TextFormat = (typeof TEXT_FORMATS)[number];

/** The most placeholders one text may hold */
export const MAX_TEXT_PLACEHOLDERS = 20;

/** `{name}` or `{name:format}`; a doubled brace (`{{`) is no placeholder */
const PLACEHOLDER = /(?<!\{)\{([A-Za-z][A-Za-z0-9_]{0,63})(?::([A-Za-z]{1,16}))?\}(?!\})/g;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** An ISO 4217 currency code as a placeholder format names it: three capitals */
const CURRENCY = /^[A-Z]{3}$/;

/** True when a placeholder format is allowed: one of `TEXT_FORMATS` or a currency code */
export function isTextFormat(format: string): boolean {
    return (TEXT_FORMATS as readonly string[]).includes(format) || CURRENCY.test(format);
}

/** The plural forms a text may hold: the categories of `Intl.PluralRules` */
export const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;

export type PluralForm = (typeof PLURAL_FORMS)[number];

/** A text in plural forms: one text per form, `other` always */
export type PluralForms = Partial<Record<PluralForm, string>> & { other: string };

/** A text as a document holds it: one text, or plural forms */
export type TemplatedText = string | PluralForms;

/** The value among the values that chooses a plural form */
export const PLURAL_COUNT = 'count';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** True for plural forms: an object whose keys are all forms of `PLURAL_FORMS`, `other` among them, each a text */
export function isPluralForms(value: unknown): value is PluralForms {
    if (!isRecord(value) || typeof value['other'] !== 'string') return false;
    return Object.entries(value).every(([key, form]) => (PLURAL_FORMS as readonly string[]).includes(key) && typeof form === 'string');
}

/** Why a value is not plural forms (a key outside `PLURAL_FORMS`, no `other`, a form that is not text, a bad placeholder), or undefined */
export function pluralFormsProblem(value: unknown): string | undefined {
    if (!isRecord(value)) return 'is not an object of plural forms';
    const bad = Object.keys(value).find((key) => !(PLURAL_FORMS as readonly string[]).includes(key));
    if (bad !== undefined) return `names the form "${bad}", not one of ${PLURAL_FORMS.join(', ')}`;
    if (!Object.hasOwn(value, 'other')) return 'has no "other" form, which every plural text needs';
    const notText = Object.keys(value).find((key) => typeof value[key] !== 'string');
    if (notText !== undefined) return `has a "${notText}" form that is not text`;
    return placeholderProblem(value as PluralForms);
}

/** The plural forms a language uses (`Intl.PluralRules`), in `PLURAL_FORMS` order, `other` always among them */
export function pluralCategories(locale: string | undefined): PluralForm[] {
    const categories = new Intl.PluralRules(usable(locale)).resolvedOptions().pluralCategories as string[];
    return PLURAL_FORMS.filter((form) => form === 'other' || categories.includes(form));
}

/**
 * Why plural forms do not fit a language, or undefined: they must give every form the language uses and no other, so a
 * translation carries the forms its language needs and no text of another language is left behind when the language
 * changes
 */
export function pluralLanguageProblem(forms: PluralForms, locale: string): string | undefined {
    const wanted: string[] = pluralCategories(locale);
    const extra = Object.keys(forms).filter((form) => !wanted.includes(form));
    if (extra.length > 0) return `gives the forms [${extra.join(', ')}], which "${locale}" does not use; it uses [${wanted.join(', ')}]`;
    const missing = wanted.filter((form) => !Object.hasOwn(forms, form));
    return missing.length > 0 ? `lacks the forms [${missing.join(', ')}], which "${locale}" uses` : undefined;
}

/** The form a count chooses in a language; `other` for a form the text lacks or a count that is not a number */
export function pluralForm(forms: PluralForms, count: unknown, locale?: string): string {
    if (typeof count !== 'number' || !Number.isFinite(count)) return forms.other;
    const form = new Intl.PluralRules(usable(locale)).select(count) as PluralForm;
    return forms[form] ?? forms.other;
}

export interface TextPlaceholder {
    name: string;
    format: string | undefined;
}

/** The placeholders of a text (of every form of plural forms), in order, each once by name (the first format wins) */
export function textPlaceholders(text: TemplatedText): TextPlaceholder[] {
    const found = new Map<string, TextPlaceholder>();
    const texts = typeof text === 'string' ? [text] : Object.values(text).filter((form): form is string => typeof form === 'string');
    for (const match of texts.flatMap((one) => [...one.matchAll(PLACEHOLDER)])) {
        const name = match[1] as string;
        if (!found.has(name)) found.set(name, { name, format: match[2] });
    }
    return [...found.values()];
}

/** Why a text's placeholders (across its plural forms) are not allowed (a format not in `TEXT_FORMATS`, too many), or undefined */
export function placeholderProblem(text: TemplatedText): string | undefined {
    const placeholders = textPlaceholders(text);
    if (placeholders.length > MAX_TEXT_PLACEHOLDERS) return `it holds ${placeholders.length} placeholders, more than ${MAX_TEXT_PLACEHOLDERS}`;
    const bad = placeholders.find((placeholder) => placeholder.format !== undefined && !isTextFormat(placeholder.format));
    return bad === undefined ? undefined : `{${bad.name}} names the format "${bad.format as string}", not one of ${TEXT_FORMATS.join(', ')} or a currency code such as USD`;
}

/** A locale `Intl` takes; an empty or unknown one falls back to `en` */
function usable(locale: string | undefined): string {
    if (locale === undefined || locale === '') return 'en';
    try {
        return Intl.getCanonicalLocales(locale)[0] ?? 'en';
    } catch {
        return 'en';
    }
}

function dateOf(value: unknown): Date | undefined {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    const date = new Date(typeof value === 'string' && ISO_DATE.test(value) ? `${value}T00:00:00Z` : value);
    return Number.isNaN(date.getTime()) ? undefined : date;
}

/** A number as money in a currency, in the currency's own digits; a code `Intl` does not take writes the plain number */
function money(value: number, currency: string, language: string): string {
    try {
        return new Intl.NumberFormat(language, { style: 'currency', currency }).format(value);
    } catch {
        return new Intl.NumberFormat(language).format(value);
    }
}

/** One value written in a format; an empty text for a missing value or one the format cannot write */
export function formatText(value: unknown, format: string | undefined, locale?: string): string {
    if (value === undefined || value === null) return '';
    const language = usable(locale);
    const number = typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    switch (format) {
        case 'number':
            return number === undefined ? '' : new Intl.NumberFormat(language).format(number);
        case 'integer':
            return number === undefined ? '' : new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format(number);
        case 'percent':
            return number === undefined ? '' : new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(number);
        case 'date': {
            const date = dateOf(value);
            // A plain date is a calendar day: written in UTC so no time zone moves it
            const zone = typeof value === 'string' && ISO_DATE.test(value) ? { timeZone: 'UTC' } : {};
            return date === undefined ? '' : new Intl.DateTimeFormat(language, { dateStyle: 'medium', ...zone }).format(date);
        }
        case 'dateTime': {
            const date = dateOf(value);
            return date === undefined ? '' : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
        }
        case 'time': {
            const date = dateOf(value);
            return date === undefined ? '' : new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(date);
        }
        case 'language': {
            if (typeof value !== 'string' || value === '') return '';
            try {
                return new Intl.DisplayNames([language], { type: 'language' }).of(value) ?? value;
            } catch {
                return value;
            }
        }
        default:
            if (format !== undefined && CURRENCY.test(format)) return number === undefined ? '' : money(number, format, language);
            if (number !== undefined && format === undefined) return new Intl.NumberFormat(language).format(number);
            return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
    }
}

/**
 * The text with each placeholder replaced by its value from `values` in its format, in the language `locale`: a number
 * without a format is written as a number, anything else as text. A placeholder without a value is left empty. A text
 * without placeholders comes back as it is. Plural forms are first narrowed to the form `values.count` chooses
 * (`pluralForm`)
 */
export function fillText(text: TemplatedText, values: unknown, locale?: string): string {
    const record = isRecord(values) ? values : {};
    const chosen = typeof text === 'string' ? text : pluralForm(text, record[PLURAL_COUNT], locale);
    return chosen.replace(PLACEHOLDER, (_match, name: string, format: string | undefined) =>
        formatText(Object.hasOwn(record, name) ? record[name] : undefined, format, locale)
    );
}

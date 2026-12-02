/**
 * Templated texts (docs/design/stateui-page-gaps.md): a content text holds named placeholders, `{used} of {limit}` or
 * `{when:date}`, that the runtime fills from values in state. A placeholder is a name and, after a colon, a format from
 * the closed list `TEXT_FORMATS`; the text evaluates nothing and a value is written as text, never markup. A brace that
 * does not open a placeholder is kept as it is. DOM-free and pure: formats go through `Intl`
 */

/** The formats a placeholder may name */
export const TEXT_FORMATS = ['text', 'number', 'integer', 'percent', 'date', 'dateTime', 'time', 'language'] as const;

export type TextFormat = (typeof TEXT_FORMATS)[number];

/** The most placeholders one text may hold */
export const MAX_TEXT_PLACEHOLDERS = 20;

/** `{name}` or `{name:format}`; a doubled brace (`{{`) is no placeholder */
const PLACEHOLDER = /(?<!\{)\{([A-Za-z][A-Za-z0-9_]{0,63})(?::([A-Za-z]{1,16}))?\}(?!\})/g;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TextPlaceholder {
    name: string;
    format: string | undefined;
}

/** The placeholders of a text, in order, each once by name (the first format wins) */
export function textPlaceholders(text: string): TextPlaceholder[] {
    const found = new Map<string, TextPlaceholder>();
    for (const match of text.matchAll(PLACEHOLDER)) {
        const name = match[1] as string;
        if (!found.has(name)) found.set(name, { name, format: match[2] });
    }
    return [...found.values()];
}

/** Why a text's placeholders are not allowed (a format not in `TEXT_FORMATS`, too many), or undefined */
export function placeholderProblem(text: string): string | undefined {
    const placeholders = textPlaceholders(text);
    if (placeholders.length > MAX_TEXT_PLACEHOLDERS) return `it holds ${placeholders.length} placeholders, more than ${MAX_TEXT_PLACEHOLDERS}`;
    const bad = placeholders.find((placeholder) => placeholder.format !== undefined && !(TEXT_FORMATS as readonly string[]).includes(placeholder.format));
    return bad === undefined ? undefined : `{${bad.name}} names the format "${bad.format as string}", not one of ${TEXT_FORMATS.join(', ')}`;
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
            if (number !== undefined && format === undefined) return new Intl.NumberFormat(language).format(number);
            return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
    }
}

/**
 * The text with each placeholder replaced by its value from `values` in its format, in the language `locale`: a number
 * without a format is written as a number, anything else as text. A placeholder without a value is left empty. A text
 * without placeholders comes back as it is
 */
export function fillText(text: string, values: unknown, locale?: string): string {
    const record = typeof values === 'object' && values !== null && !Array.isArray(values) ? (values as Record<string, unknown>) : {};
    return text.replace(PLACEHOLDER, (_match, name: string, format: string | undefined) =>
        formatText(Object.hasOwn(record, name) ? record[name] : undefined, format, locale)
    );
}

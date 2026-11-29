import { DEFAULT_LOCALE, isLanguageCode } from './languageCode.js';

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The languages an app body holds: its default (`locale`, `en` when it names none) first, then each language of its
 * overlays, on the app node (`locales`) or on a screen (`screens.<name>.locales`), in the order first met
 */
export function appLanguages(body: unknown): string[] {
    const codes = new Set<string>();
    const holder = isRecord(body) ? body : {};
    codes.add(isLanguageCode(holder['locale']) ? holder['locale'] : DEFAULT_LOCALE);
    const add = (locales: unknown): void => {
        if (isRecord(locales)) for (const code of Object.keys(locales)) if (isLanguageCode(code)) codes.add(code);
    };
    add(holder['locales']);
    if (isRecord(holder['screens'])) for (const screen of Object.values(holder['screens'])) if (isRecord(screen)) add(screen['locales']);
    return [...codes];
}

/**
 * The language of `codes` an `Accept-Language` header asks for first, or undefined when it asks for none of them. The
 * header's tags are taken by their weight (`q`), then in order; a tag matches a code that is the same tag (case aside),
 * else a code of the same primary language, the plain one first (`pt-PT` matches `pt`, then `pt-BR`). `*` matches
 * nothing. Pure
 */
export function matchLanguage(acceptLanguage: string | undefined, codes: readonly string[]): string | undefined {
    const ranked = (acceptLanguage ?? '')
        .split(',')
        .map((part, index) => {
            const [tag = '', ...params] = part.trim().split(';');
            const q = params.map((param) => /^\s*q=([0-9.]+)\s*$/.exec(param)?.[1]).find((value) => value !== undefined);
            return { tag: tag.trim().toLowerCase(), q: q === undefined ? 1 : Number(q), index };
        })
        .filter((entry) => entry.tag !== '' && entry.tag !== '*' && entry.q > 0)
        .sort((a, b) => b.q - a.q || a.index - b.index);
    const primary = (code: string): string => code.toLowerCase().split('-')[0] ?? '';
    for (const { tag } of ranked) {
        const exact = codes.find((code) => code.toLowerCase() === tag);
        if (exact !== undefined) return exact;
        const same = codes.filter((code) => primary(code) === primary(tag));
        const found = same.find((code) => !code.includes('-')) ?? same[0];
        if (found !== undefined) return found;
    }
    return undefined;
}

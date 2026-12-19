/**
 * A language code: a primary subtag of 2 or 3 lowercase letters, then up to four subtags of 2 to 8 letters or digits
 * (`de`, `pt-BR`, `zh-Hant-TW`), so a code is at most 39 characters. The one pattern the blueprint reader, the document
 * check (the default `locale` and the keys of `locales`), the runtime protocol, `scanLibrary` and the tools judge a
 * language by
 */
export const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,4}$/;

/** The language of an app's own texts when its document names no `locale` */
export const DEFAULT_LOCALE = 'en';

/** The languages the editor offers to translate an app into, by code */
export const TRANSLATION_LANGUAGES: readonly string[] = ['ar', 'bn', 'cs', 'da', 'de', 'el', 'en', 'es', 'fa', 'fi', 'fr', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'ko', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sv', 'th', 'tr', 'uk', 'vi', 'zh', 'zh-TW'];

/** Whether a property's name is a text's, which is translated: it starts with exactly one `_` (`_label`, not `__key`) */
export function isTextName(name: string): boolean {
    return name.length > 1 && name[0] === '_' && name[1] !== '_';
}

/** Whether `value` is text that matches `LANGUAGE_CODE` */
export function isLanguageCode(value: unknown): value is string {
    return typeof value === 'string' && LANGUAGE_CODE.test(value);
}

/**
 * Key bindings (docs/design/stateui-page-gaps.md): a node's `on` entry for the event `key.<chord>` runs when the person
 * presses the chord while focus is in that node, or, with nothing of the app focused, on the current screen's root or
 * the app node. Chords are a closed grammar: modifiers from `KEY_MODIFIERS` in that order, then one key of `KEY_NAMES`,
 * joined by `+` (`key.mod+shift+z`, `key.escape`, `key.mod+plus`). DOM-free: the runtime reads a `KeyboardEvent` into
 * a `KeyPress` and matches it here. A binding's `$event` is `{ key, typing }`: the chord and whether the press was
 * made in a text field. A press made in an app inside this one that the inner app ran no binding for comes to this one,
 * as a press with nothing of this app focused
 */

/** The start of a key binding's event name: it runs when the chord is pressed */
export const KEY_EVENT_PREFIX = 'key.';

/**
 * The start of a key release binding's event name (`keyup.space`): it runs when the chord's key is released, the
 * chord read from the modifiers still held then. Same chords, scope and typing rules as `key.`
 */
export const KEY_UP_EVENT_PREFIX = 'keyup.';

/** The prefix of a key or key release event name (`key.` or `keyup.`), or undefined for any other event */
export function keyEventPrefix(name: string): string | undefined {
    if (name.startsWith(KEY_EVENT_PREFIX)) return KEY_EVENT_PREFIX;
    if (name.startsWith(KEY_UP_EVENT_PREFIX)) return KEY_UP_EVENT_PREFIX;
    return undefined;
}

/**
 * The modifiers, in the order a chord writes them. `mod` is Ctrl, or Cmd on an Apple platform, so one binding serves
 * both; a chord with `mod` names neither `ctrl` nor `meta`
 */
export const KEY_MODIFIERS = ['mod', 'ctrl', 'meta', 'alt', 'shift'] as const;

export type KeyModifier = (typeof KEY_MODIFIERS)[number];

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
const DIGITS = '0123456789'.split('');
const FUNCTION_KEYS = Array.from({ length: 12 }, (_, index) => `f${index + 1}`);

/** The keys a chord ends with whose character already says whether Shift was held, so a chord with one names no `shift` */
export const CHARACTER_KEYS: Readonly<Record<string, string>> = Object.freeze({
    plus: '+',
    minus: '-',
    equal: '=',
    comma: ',',
    period: '.',
    slash: '/',
    backslash: '\\',
    semicolon: ';',
    quote: "'",
    backquote: '`',
    bracketleft: '[',
    bracketright: ']',
    question: '?',
    underscore: '_'
});

/** The named keys that are not characters, by the `KeyboardEvent.key` value that means each */
const NAMED_KEYS: Readonly<Record<string, string>> = Object.freeze({
    enter: 'Enter',
    escape: 'Escape',
    space: ' ',
    tab: 'Tab',
    backspace: 'Backspace',
    delete: 'Delete',
    insert: 'Insert',
    home: 'Home',
    end: 'End',
    pageup: 'PageUp',
    pagedown: 'PageDown',
    up: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight'
});

/** Every key a chord may end with */
export const KEY_NAMES: readonly string[] = Object.freeze([
    ...LETTERS,
    ...DIGITS,
    ...FUNCTION_KEYS,
    ...Object.keys(NAMED_KEYS),
    ...Object.keys(CHARACTER_KEYS)
]);

/** A chord read from its text */
export interface KeyChord {
    /** The modifiers in `KEY_MODIFIERS` order */
    modifiers: KeyModifier[];
    key: string;
}

/** What the runtime reads from a key press */
export interface KeyPress {
    /** `KeyboardEvent.key` */
    key: string;
    /** `KeyboardEvent.code`, used for a letter or digit when Alt changed its character */
    code?: string;
    ctrl: boolean;
    meta: boolean;
    alt: boolean;
    shift: boolean;
}

/** The chords a text field keeps for itself: they never fire a binding while the person types */
export const FIELD_CHORDS: readonly string[] = Object.freeze([
    'mod+a',
    'mod+c',
    'mod+v',
    'mod+x',
    'mod+z',
    'mod+y',
    'mod+shift+z',
    'mod+left',
    'mod+right',
    'mod+up',
    'mod+down',
    'mod+backspace',
    'mod+delete',
    'alt+left',
    'alt+right',
    'alt+up',
    'alt+down',
    'alt+backspace',
    'alt+delete'
]);

const isDigitOrLetter = (key: string): boolean => /^[a-z0-9]$/.test(key);

/** Why a chord text is not a chord, or undefined when it is one */
export function chordProblem(text: string): string | undefined {
    if (text === '') return 'it names no key';
    const parts = text.split('+');
    const key = parts[parts.length - 1] as string;
    const modifiers = parts.slice(0, -1);
    if (!KEY_NAMES.includes(key)) return `"${key}" is not a key name; keys are a to z, 0 to 9, f1 to f12, ${[...Object.keys(NAMED_KEYS), ...Object.keys(CHARACTER_KEYS)].join(', ')}`;
    let last = -1;
    for (const modifier of modifiers) {
        const at = (KEY_MODIFIERS as readonly string[]).indexOf(modifier);
        if (at < 0) return `"${modifier}" is not a modifier; modifiers are ${KEY_MODIFIERS.join(', ')}`;
        if (at <= last) return `the modifiers must be written once each, in the order ${KEY_MODIFIERS.join(', ')}`;
        last = at;
    }
    if (modifiers.includes('mod') && (modifiers.includes('ctrl') || modifiers.includes('meta'))) return '"mod" is Ctrl or Cmd already, so it goes without ctrl and meta';
    if (Object.hasOwn(CHARACTER_KEYS, key) && modifiers.includes('shift')) return `"${key}" is a character, which already says whether Shift is held, so the chord names no shift`;
    if (DIGITS.includes(key) && modifiers.includes('shift')) return 'Shift changes a digit into another character on most keyboards, so a digit chord names no shift';
    if (key === 'tab' && modifiers.every((modifier) => modifier === 'shift')) return 'Tab and Shift+Tab move the focus, which a binding may not take';
    return undefined;
}

/** Reads a chord text; undefined when it is not one */
export function parseChord(text: string): KeyChord | undefined {
    if (chordProblem(text) !== undefined) return undefined;
    const parts = text.split('+');
    return { modifiers: parts.slice(0, -1) as KeyModifier[], key: parts[parts.length - 1] as string };
}

/** True when an event name is a key binding: `key.` or `keyup.` and a valid chord */
export function isKeyEvent(name: string): boolean {
    const prefix = keyEventPrefix(name);
    return prefix !== undefined && chordProblem(name.slice(prefix.length)) === undefined;
}

/** The key name a press means: a letter or digit (from `code` when Alt made another character), a named key or a character key */
function keyNameOf(press: KeyPress): string | undefined {
    const lower = press.key.length === 1 ? press.key.toLowerCase() : press.key;
    if (lower.length === 1 && isDigitOrLetter(lower)) return lower;
    for (const [name, value] of Object.entries(NAMED_KEYS)) if (value === press.key) return name;
    for (const [name, value] of Object.entries(CHARACTER_KEYS)) if (value === press.key) return name;
    const code = press.code ?? '';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-2])$/.test(press.key)) return press.key.toLowerCase();
    return undefined;
}

/**
 * The chords a press matches on a platform: with `apple` Cmd is `mod`, else Ctrl is. A press on a character key
 * (`plus`, `question`) ignores Shift, since the character already says it. Gives the one chord written with `mod` and,
 * when Ctrl or Cmd is held, the one written with `ctrl` or `meta`; empty for a key that is not in `KEY_NAMES` or a
 * press of a modifier alone
 */
export function chordsOf(press: KeyPress, apple: boolean): string[] {
    const key = keyNameOf(press);
    if (key === undefined) return [];
    const character = Object.hasOwn(CHARACTER_KEYS, key) || DIGITS.includes(key);
    const tail = [...(press.alt ? ['alt'] : []), ...(press.shift && !character ? ['shift'] : []), key];
    const modKey = apple ? press.meta : press.ctrl;
    const other = apple ? (press.ctrl ? ['ctrl'] : []) : press.meta ? ['meta'] : [];
    const chords = [[...(modKey ? ['mod'] : []), ...other, ...tail].join('+')];
    const plain = [...(press.ctrl ? ['ctrl'] : []), ...(press.meta ? ['meta'] : []), ...tail].join('+');
    if (plain !== chords[0]) chords.push(plain);
    return chords;
}

/**
 * Whether a chord fires while the person types in a text field: Escape, a function key, or a chord holding `mod`,
 * `ctrl`, `meta` or `alt` that is not one of the field's own (`FIELD_CHORDS`)
 */
export function firesWhileTyping(chord: string): boolean {
    const parsed = parseChord(chord);
    if (parsed === undefined) return false;
    if (parsed.key === 'escape' || /^f([1-9]|1[0-2])$/.test(parsed.key)) return true;
    if (!parsed.modifiers.some((modifier) => modifier !== 'shift')) return false;
    return !FIELD_CHORDS.includes(chord);
}

const ARIA_KEYS: Readonly<Record<string, string>> = Object.freeze({
    plus: 'Plus',
    minus: 'Minus',
    equal: '=',
    space: 'Space',
    up: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    question: '?'
});

const LABEL_KEYS: Readonly<Record<string, string>> = Object.freeze({
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
    escape: 'Esc',
    pageup: 'Page Up',
    pagedown: 'Page Down'
});

function keyWord(key: string, words: Readonly<Record<string, string>>): string {
    if (Object.hasOwn(words, key)) return words[key] as string;
    if (Object.hasOwn(CHARACTER_KEYS, key)) return CHARACTER_KEYS[key] as string;
    if (Object.hasOwn(NAMED_KEYS, key)) return (NAMED_KEYS[key] as string).trim() === '' ? 'Space' : (NAMED_KEYS[key] as string);
    return key.toUpperCase();
}

/** The chord as `aria-keyshortcuts` writes it (`Control+Shift+Z`, `Meta+Plus` on an Apple platform) */
export function ariaShortcut(chord: string, apple: boolean): string {
    const parsed = parseChord(chord);
    if (parsed === undefined) return '';
    const names: Record<KeyModifier, string> = { mod: apple ? 'Meta' : 'Control', ctrl: 'Control', meta: 'Meta', alt: 'Alt', shift: 'Shift' };
    return [...parsed.modifiers.map((modifier) => names[modifier]), keyWord(parsed.key, ARIA_KEYS)].join('+');
}

/** The chord as a person reads it (`Ctrl+Shift+Z`, `⌘+` on an Apple platform) */
export function chordLabel(chord: string, apple: boolean): string {
    const parsed = parseChord(chord);
    if (parsed === undefined) return '';
    const names: Record<KeyModifier, string> = apple
        ? { mod: '⌘', ctrl: '⌃', meta: '⌘', alt: '⌥', shift: '⇧' }
        : { mod: 'Ctrl', ctrl: 'Ctrl', meta: 'Win', alt: 'Alt', shift: 'Shift' };
    const key = keyWord(parsed.key, LABEL_KEYS);
    return apple ? [...parsed.modifiers.map((modifier) => names[modifier]), key].join('') : [...parsed.modifiers.map((modifier) => names[modifier]), key].join('+');
}

/** True for a platform text (`navigator.platform`, `userAgentData.platform`) of an Apple system, where Cmd is `mod` */
export function isApplePlatform(platform: string | undefined): boolean {
    return /mac|iphone|ipad|ipod/i.test(platform ?? '');
}

/** The chord of a key or key release event name, or undefined when the name is not a key binding */
export function chordOfEvent(name: string): string | undefined {
    return isKeyEvent(name) ? name.slice((keyEventPrefix(name) as string).length) : undefined;
}

/** A key binding of a node: the node's state path, the chord, and `release` for a `keyup.` binding */
export interface KeyBinding {
    path: string;
    key: string;
    release?: true;
}

/**
 * The key bindings of a tree, in tree order: every `on` entry of a node at or below `node` whose event is a key or key
 * release binding.
 * `path` is the state path of `node`; a node is an object with a `component` name
 */
export function keyBindings(node: unknown, path: string, found: KeyBinding[] = []): KeyBinding[] {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return found;
    const record = node as Record<string, unknown>;
    if (typeof record['component'] === 'string') {
        const on = record['on'];
        if (typeof on === 'object' && on !== null && !Array.isArray(on)) {
            for (const event of Object.keys(on)) {
                const chord = chordOfEvent(event);
                if (chord !== undefined) found.push({ path, key: chord, ...(event.startsWith(KEY_UP_EVENT_PREFIX) ? { release: true as const } : {}) });
            }
        }
    }
    for (const [key, value] of Object.entries(record)) {
        if (key === 'on' || typeof value !== 'object' || value === null) continue;
        keyBindings(value, `${path}.${key}`, found);
    }
    return found;
}

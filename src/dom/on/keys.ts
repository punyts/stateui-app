import { chordsOf, firesWhileTyping, isApplePlatform, KEY_EVENT_PREFIX, KEY_UP_EVENT_PREFIX } from '../../core/keys/index.js';
import type { KeyPress } from '../../core/keys/index.js';

/** Key presses one app ran a binding for: another app on the page leaves them alone */
const handled = new WeakSet<Event>();

/** True when the press was made in a text field: an input that takes text, a textarea, a select or editable content */
export function isTyping(event: Event): boolean {
    const first = event.composedPath()[0];
    if (!(first instanceof HTMLElement)) return false;
    if (first.isContentEditable) return true;
    if (first instanceof HTMLTextAreaElement || first instanceof HTMLSelectElement) return true;
    if (!(first instanceof HTMLInputElement)) return false;
    return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image'].includes(first.type);
}

/** Whether the page runs on an Apple system, where Cmd is `mod` */
export function applePlatform(view: Window | null): boolean {
    const navigator = view?.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
    return isApplePlatform(navigator?.userAgentData?.platform ?? navigator?.platform);
}

/** What a key listener needs from the dispatcher */
export interface KeyTarget {
    /**
     * Runs the binding of the first node with an entry for one of `events`, from the node the press was made in (`path`,
     * undefined with nothing of the app focused, or made in an app inside this one) up through its root to the app node;
     * true when one ran
     */
    run(events: readonly string[], event: KeyboardEvent): boolean;
}

/**
 * Listens for key presses and releases: on `host` for those made in the app, and with `page` on its document for those
 * made with nothing focused (the body), which only an app that is not embedded hears. A press (`keydown`) tries the
 * `key.<chord>` events, a release (`keyup`) the `keyup.<chord>` events, the chord read from the modifiers held at that
 * moment. Either runs the binding of the nearest node that has one; while the person types in a field only the chords
 * `firesWhileTyping` allows are tried. An event a binding ran is not passed on (`preventDefault`), and no other app
 * runs one for it; a press made in an app inside this one that the inner app ran no binding for comes to this one, as
 * a press with nothing of it focused (the inner app's listener, nearer the press, hears it first). Returns the function
 * that stops listening
 */
export function listenForKeys(host: Element, target: KeyTarget, page: boolean): () => void {
    const document = host.ownerDocument;
    const apple = applePlatform(document.defaultView);
    const onKey = (event: Event): void => {
        if (!(event instanceof KeyboardEvent) || event.isComposing || handled.has(event)) return;
        const press: KeyPress = { key: event.key, code: event.code, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey };
        const typing = isTyping(event);
        const prefix = event.type === 'keyup' ? KEY_UP_EVENT_PREFIX : KEY_EVENT_PREFIX;
        const events = chordsOf(press, apple)
            .filter((chord) => !typing || firesWhileTyping(chord))
            .map((chord) => `${prefix}${chord}`);
        if (events.length === 0) return;
        if (target.run(events, event)) {
            handled.add(event);
            event.preventDefault();
        }
    };
    const onPage = (event: Event): void => {
        if (event.target === document.body || event.target === document.documentElement) onKey(event);
    };
    for (const type of ['keydown', 'keyup']) {
        host.addEventListener(type, onKey);
        if (page) document.addEventListener(type, onPage);
    }
    return () => {
        for (const type of ['keydown', 'keyup']) {
            host.removeEventListener(type, onKey);
            if (page) document.removeEventListener(type, onPage);
        }
    };
}

/** What `markKeyShortcuts` writes: the `aria-keyshortcuts` value of each binding and the node path that holds it */
export interface KeyShortcut {
    path: string;
    aria: string;
}

/**
 * Sets `aria-keyshortcuts` on the elements of the nodes that hold key bindings, joining a node's chords with spaces (a
 * chord bound on both press and release once), so a
 * screen reader names them. The app node and the screen roots are left out (`roots`): their bindings act on the whole app,
 * and `$.runtime.keys` lists them. Searches open shadow roots; safe to call again after a screen is shown
 */
export function markKeyShortcuts(host: ParentNode, shortcuts: readonly KeyShortcut[], roots: readonly string[]): void {
    const byPath = new Map<string, string[]>();
    for (const { path, aria } of shortcuts) {
        if (roots.includes(path)) continue;
        byPath.set(path, [...(byPath.get(path) ?? []), aria]);
    }
    if (byPath.size === 0) return;
    const visit = (root: ParentNode): void => {
        for (const element of Array.from(root.querySelectorAll('*'))) {
            const path = (element as { scope?: { basePath?: unknown } }).scope?.basePath;
            const arias = typeof path === 'string' ? byPath.get(path) : undefined;
            const value = arias === undefined ? undefined : [...new Set(arias)].join(' ');
            if (value !== undefined && element.getAttribute('aria-keyshortcuts') !== value) element.setAttribute('aria-keyshortcuts', value);
            if (element.shadowRoot) visit(element.shadowRoot);
        }
    };
    visit(host);
}

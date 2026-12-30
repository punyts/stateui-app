import { BREAKPOINTS } from '../../core/layout/breakpoints.js';
import type { Breakpoint } from '../../core/layout/breakpoints.js';
import { SYSTEM, SYSTEM_KINDS } from '../../core/theme/index.js';

/** The part of a `MediaQueryList` that following the system needs */
export interface MediaQueryLike {
    matches: boolean;
    addEventListener(type: 'change', listener: () => void): void;
    removeEventListener(type: 'change', listener: () => void): void;
}

/** The hook that reads the environment; tests inject their own so they can fire a change */
export interface SystemHooks {
    /** Defaults to `window.matchMedia`; without both, `system` means `light` and `full` and nothing is followed */
    matchMedia?(query: string): MediaQueryLike;
}

const DARK_QUERY = '(prefers-color-scheme: dark)';
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
const NARROW_QUERY = `(width < ${String(BREAKPOINTS.sm)}px)`;

function reader(hooks: SystemHooks): ((query: string) => MediaQueryLike) | undefined {
    if (hooks.matchMedia) return (query) => hooks.matchMedia!(query);
    if (typeof globalThis.matchMedia === 'function') return (query) => globalThis.matchMedia(query);
    return undefined;
}

/** The `mode` overlay the system asks for: `dark` when the user prefers a dark scheme, otherwise `light`. Never `contrast` */
export function systemMode(hooks: SystemHooks): 'light' | 'dark' {
    return reader(hooks)?.(DARK_QUERY).matches ? 'dark' : 'light';
}

/** The `motion` overlay the system asks for: `reduced` when the user asks for reduced motion, otherwise `full` */
export function systemMotion(hooks: SystemHooks): 'reduced' | 'full' {
    return reader(hooks)?.(REDUCED_QUERY).matches ? 'reduced' : 'full';
}

/** Replaces `system` in `mode` and `motion` with the overlay name the browser asks for; other names stay as they are */
export function resolveSystem(active: Readonly<Record<string, string>>, hooks: SystemHooks): Record<string, string> {
    const resolved = { ...active };
    if (resolved.mode === SYSTEM) resolved.mode = systemMode(hooks);
    if (resolved.motion === SYSTEM) resolved.motion = systemMotion(hooks);
    return resolved;
}

/**
 * Calls `changed` with `mode` or `motion` when the matching media query changes. Returns a function that removes
 * both listeners. Nothing is listened to when the environment has no `matchMedia`
 */
export function followSystem(hooks: SystemHooks, changed: (kind: string) => void): () => void {
    const read = reader(hooks);
    if (!read) return () => undefined;
    const queries: [MediaQueryLike, () => void][] = [];
    for (const [kind, query] of [
        ['mode', DARK_QUERY],
        ['motion', REDUCED_QUERY]
    ] as const) {
        if (!SYSTEM_KINDS.includes(kind)) continue;
        const list = read(query);
        const listener = (): void => changed(kind);
        list.addEventListener('change', listener);
        queries.push([list, listener]);
    }
    return () => {
        for (const [list, listener] of queries) list.removeEventListener('change', listener);
    };
}

/**
 * The query that is true while the app is narrower than the `sm` breakpoint, where a theme's `narrow` presentation
 * defaults apply; undefined where there is no `matchMedia`
 */
export function narrowQuery(hooks: SystemHooks): MediaQueryLike | undefined {
    return reader(hooks)?.(NARROW_QUERY);
}

/** The breakpoints `$.runtime.view.below` names, in the order of `BREAKPOINTS` */
const VIEW_BREAKPOINTS = Object.keys(BREAKPOINTS) as Breakpoint[];

/** The query that is true while the window is narrower than a breakpoint */
function belowQuery(name: Breakpoint): string {
    return `(width < ${String(BREAKPOINTS[name])}px)`;
}

/**
 * For each breakpoint, whether the window is narrower than it: the value of `$.runtime.view.below`, which logic reads
 * to act differently on a phone (`$.runtime.view.below.md`). The scale is the one `hideBelow` and `showBelow` use. Where
 * there is no `matchMedia` every value is false, as on a wide screen
 */
export function viewBelow(hooks: SystemHooks): Record<Breakpoint, boolean> {
    const read = reader(hooks);
    return Object.fromEntries(VIEW_BREAKPOINTS.map((name) => [name, read?.(belowQuery(name)).matches === true])) as Record<Breakpoint, boolean>;
}

/**
 * Calls `changed` with a breakpoint and its new value when the window crosses it. Media queries tell, so nothing reads
 * layout. Returns a function that removes the listeners; nothing is listened to without `matchMedia`
 */
export function followView(hooks: SystemHooks, changed: (name: Breakpoint, below: boolean) => void): () => void {
    const read = reader(hooks);
    if (!read) return () => undefined;
    const queries = VIEW_BREAKPOINTS.map((name): [MediaQueryLike, () => void] => {
        const list = read(belowQuery(name));
        const listener = (): void => changed(name, list.matches);
        list.addEventListener('change', listener);
        return [list, listener];
    });
    return () => {
        for (const [list, listener] of queries) list.removeEventListener('change', listener);
    };
}

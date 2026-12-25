import { isReported, report } from '@punyts/core';
import { buildError } from '../../core/errors/index.js';
import { REPORT } from '../../core/report.js';
import { cloneJson } from '../../core/resolve/index.js';
import {
    OVERLAY_KINDS,
    THEME_KEY,
    activeAfterSwitch,
    hasAppTheme,
    startTheme,
    themeOverlays,
    themeSource,
    themeTokens,
    themeWords,
    hasOverlay,
    overlayError
} from '../../core/theme/index.js';
import type { ThemeSource } from '../../core/theme/index.js';
import type { Presentation } from '../../core/theme/presentation.js';
import type { JsonObject } from '../../core/types.js';
import { registerMountStep } from '../mount/steps.js';
import type { MountContext, StartedContext } from '../mount/types.js';
import { followSystem, narrowQuery, resolveSystem } from './system.js';
import { NARROW_PATH, PRESENTATION_PATH, presentationDefaults } from './presentation.js';

/** The names `$.theme.active` holds unless the document gives others */
export const DEFAULT_ACTIVE: Readonly<Record<string, string>> = { mode: 'light', brand: 'default', motion: 'full' };

export const THEME_STEP = 'theme';

const TOKENS_PATH = '$.theme.tokens';
const ACTIVE_PATH = '$.theme.active';

/**
 * Creates the empty objects above a component token's path, so a write to `<group>.<token>` has a parent to land in.
 * The leaf itself stays absent: an unset component token renders no property and the CSS fallback applies
 */
function openGroups(tokens: JsonObject, path: string): void {
    let cursor = tokens;
    for (const segment of path.split('.').slice(0, -1)) {
        const next = cursor[segment];
        if (typeof next === 'object' && next !== null && !Array.isArray(next)) cursor = next;
        else {
            const created: JsonObject = {};
            cursor[segment] = created;
            cursor = created;
        }
    }
}

function readActive(context: StartedContext): Record<string, string> {
    const active: Record<string, string> = {};
    for (const kind of OVERLAY_KINDS) active[kind] = String(context.store.get(`${ACTIVE_PATH}.${kind}`));
    return active;
}

/**
 * The whole token tree of a theme as `themeTokens` layers it, with the overlays the active names pick (`system`
 * resolved from the browser), and the groups of the component tokens opened
 */
function mountTokens(source: ThemeSource, active: Readonly<Record<string, string>>, context: MountContext): JsonObject {
    const tokens = themeTokens(source, resolveSystem(active, context.hooks)) as JsonObject;
    for (const token of context.componentTokens) openGroups(tokens, token.path);
    return tokens;
}

/**
 * Keeps the tokens in step with `$.theme.active` once the store exists. A change to `active.<kind>` applies that
 * overlay as `themeOverlays` layers it (the browser's choice for `system`), so the tree is the one a mount in those
 * names starts with, and a change of a media query re-applies `mode` or `motion` while it is `system`. A name that is not an overlay is reported and changes nothing. In an app with `appThemes`, a change to
 * `active.theme` rebuilds the tokens from the new theme with the overlay names `activeAfterSwitch` keeps; a name the
 * app does not have is `SUI-STATE-INVALID` and the active theme is set back
 */
function follow(context: StartedContext): () => void {
    const { store, hooks, document } = context;
    let theme = context.state.theme.active[THEME_KEY];
    let source = themeSource(document, theme);
    let overlays = themeOverlays(source);
    const applied: Record<string, string> = resolveSystem(readActive(context), hooks);

    const sync = (kind: string): void => {
        const name = resolveSystem({ [kind]: String(store.get(`${ACTIVE_PATH}.${kind}`)) }, hooks)[kind] as string;
        if (applied[kind] === name) return;
        if (!hasOverlay(overlays, kind, name)) {
            const error = overlayError('unknown', name, kind, `${ACTIVE_PATH}.${kind}`, `${ACTIVE_PATH}.${kind}`);
            report.error('theme overlay not applied', { code: error.code, kind });
            hooks.onError?.(error);
            return;
        }
        store.apply(TOKENS_PATH, cloneJson((overlays[kind] as Record<string, { tokens: JsonObject }>)[name]!.tokens));
        applied[kind] = name;
        if (isReported(REPORT.mount)) report(REPORT.mount, 'Theme overlay applied', { kind, overlay: name });
    };

    const switchTheme = (): void => {
        const path = `${ACTIVE_PATH}.${THEME_KEY}`;
        const name: unknown = store.get(path);
        if (name === theme) return;
        if (!hasAppTheme(document, name)) {
            const error = buildError('SUI-STATE-INVALID', { name: THEME_KEY, path, component: themeWords(document), statePath: path });
            report.error('theme not switched', { code: error.code });
            hooks.onError?.(error);
            store.set(path, theme as never);
            return;
        }
        theme = name;
        source = themeSource(document, name);
        overlays = themeOverlays(source);
        const active = activeAfterSwitch(readActive(context), overlays, source.overlays);
        Object.assign(applied, resolveSystem(active, hooks));
        store.set(TOKENS_PATH, mountTokens(source, active, context) as never);
        // The nodes that leave a themed property unset redraw from the new theme's presentation; nothing is written into them
        store.set(PRESENTATION_PATH, cloneJson((source.presentation ?? {}) as unknown as JsonObject) as never);
        for (const kind of OVERLAY_KINDS) {
            if (store.get(`${ACTIVE_PATH}.${kind}`) !== active[kind]) store.set(`${ACTIVE_PATH}.${kind}`, active[kind] as never);
        }
        if (isReported(REPORT.mount)) report(REPORT.mount, 'Theme switched', { theme: name, active });
    };

    const listeners = OVERLAY_KINDS.map((kind): [string, () => void] => [`${ACTIVE_PATH}.${kind}`, () => sync(kind)]);
    if (theme !== undefined) listeners.push([`${ACTIVE_PATH}.${THEME_KEY}`, switchTheme]);
    for (const [path, listener] of listeners) store.on(path, listener);
    const stop = followSystem(hooks, sync);
    const narrow = narrowQuery(hooks);
    const onNarrow = (): void => {
        if (narrow !== undefined && store.get(NARROW_PATH) !== narrow.matches) store.set(NARROW_PATH, narrow.matches as never);
    };
    narrow?.addEventListener('change', onNarrow);
    return () => {
        stop();
        narrow?.removeEventListener('change', onNarrow);
        for (const [path, listener] of listeners) store.off(path, listener);
    };
}

/**
 * Fills `$.theme` before the store exists: the instance's active names (`MountOptions.instance`) over the document's over
 * `{ mode: "light", brand: "default", motion: "full" }` (`system` resolved from the browser), and the tokens
 * `themeTokens` layers for them: the defaults, the theme's tokens, then the overlays `themeOverlays` layers (a shipped
 * overlay the theme leaves alone, such as `contrast` or `reduced`, over the theme's tokens), so a token the theme sets
 * for one mode shows at once, as after a live switch. In an app with
 * `appThemes`, `active.theme` names the theme (the instance's, the document's, or the first), whose tokens and overlays
 * are used. Once the store exists it applies overlays when `$.theme.active` changes and follows the browser while
 * `mode` or `motion` is `system`. The document was validated by then
 */
registerMountStep(THEME_STEP, {
    prepare(context) {
        const document = context.document;
        const theme = startTheme(document, context.instanceActive[THEME_KEY]);
        const active: Record<string, string> = { ...DEFAULT_ACTIVE, ...(document.theme?.active ?? {}), ...context.instanceActive };
        if (theme === undefined) delete active[THEME_KEY];
        else active[THEME_KEY] = theme;
        const source = themeSource(document, theme);
        context.state.theme = {
            tokens: mountTokens(source, active, context),
            active,
            presentation: cloneJson((source.presentation ?? {}) as unknown as JsonObject) as Presentation,
            narrow: narrowQuery(context.hooks)?.matches === true
        };
        // A node that leaves a themed property unset shows the value its ancestors and the active theme choose
        context.options.defaults = presentationDefaults(context.library);
        if (isReported(REPORT.mount)) report(REPORT.mount, 'Theme applied', { active: { ...active } });
    },
    start: follow
});

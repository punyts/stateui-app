import { report } from '@punyts/core';
import type { Store } from '@punyts/state';
import { MESSAGE_PREFIX } from '../../core/types.js';
import type { AppDocument, AppEventName, JsonValue } from '../../core/types.js';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import type { DispatchHooks } from '../on/types.js';
import type { MountedApp, MountOptions } from '../mount/types.js';
import { setWithParents } from '../../core/state/setWithParents.js';
import { APP_OPEN_EVENT } from './types.js';
import type { AppHost, AppOpenRequest, AttachedApp, EmbeddedApp, EmbeddedState, OpenedApp } from './types.js';

type Mount = (host: Element, document: AppDocument, library: ComponentLibrary, hooks: DispatchHooks, options: MountOptions) => MountedApp;

const DATA_PATH = '$.data';
/** A navigation replaces `$.route` or writes below it */
const ROUTE_PATHS = ['$.route', '$.route.$all'];

function isOpenRequest(value: unknown): value is AppOpenRequest {
    if (typeof value !== 'object' || value === null) return false;
    const request = value as Partial<AppOpenRequest>;
    return (
        typeof request.app === 'string' &&
        typeof request.live === 'boolean' &&
        (request.by === undefined || request.by === 'name' || request.by === 'address') &&
        request.element instanceof Element &&
        typeof request.respond === 'function' &&
        typeof request.onRaised === 'function' &&
        typeof request.onNavigate === 'function'
    );
}

/** An app its host mounts itself, rather than a document to mount */
function isAttached(opened: OpenedApp | AttachedApp): opened is AttachedApp {
    return typeof (opened as Partial<AttachedApp>).attach === 'function';
}

/** A plain copy of a JSON value read from a store, which hands out live views */
function copy<T>(value: T): T {
    return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** The store of a mounted app as `EmbeddedState`: plain copies of what it holds, read only */
function stateOf(store: Store<unknown>): EmbeddedState {
    return {
        get: (path) => copy(store.get(path as never) as JsonValue | undefined),
        follow(root, changed) {
            const paths = [root, `${root}.$all`];
            const listener = (path: string, value: unknown, _old: unknown, action: string): void => {
                changed(path, action === 'delete' ? undefined : copy(value as JsonValue));
            };
            store.on(paths as never, listener as never);
            return () => store.off(paths as never, listener as never);
        }
    };
}

/**
 * Mounts what the host opened inside the request's element: embedded (no URL, no document title), on its screen, with
 * the followed store's data when it previews another app
 */
function embed(request: AppOpenRequest, opened: OpenedApp, mount: Mount): EmbeddedApp {
    const follows: Store<unknown> | undefined = opened.follows;
    const document: AppDocument = follows === undefined ? opened.document : { ...opened.document, data: copy(follows.get(DATA_PATH)) ?? {} };
    const hooks: DispatchHooks = {
        ...opened.hooks,
        onRaised: (report) => {
            opened.hooks?.onRaised?.(report);
            request.onRaised(report);
        }
    };
    const app = mount(request.element, document, opened.library, hooks, { ...opened.options, route: false, embedded: true });
    const store = app.store;
    if (store === undefined) {
        app.dispose();
        throw new Error(`The app did not mount: ${app.errors.map((error) => error.code).join(', ')}`);
    }
    if (request.screen !== undefined && request.screen !== app.visibleScreen()) app.navigate(request.screen);
    const follow = (path: string, value: unknown, _old: unknown, action: string): void => {
        if (action === 'delete') store.delete(path);
        else store.set(path, copy(value) as never);
    };
    if (follows !== undefined) follows.on(`${DATA_PATH}.$all`, follow as never);
    let shown = app.visibleScreen();
    const moved = (): void => {
        const screen = app.visibleScreen();
        if (screen === undefined || screen === shown) return;
        shown = screen;
        request.onNavigate(screen);
    };
    store.on(ROUTE_PATHS, moved);
    opened.mounted?.(app);
    let disposed = false;
    return {
        navigate: (screen) => {
            const why = app.navigate(screen);
            if (why === undefined) shown = app.visibleScreen();
            return why;
        },
        state: stateOf(store as Store<unknown>),
        ...(opened.grant === undefined ? {} : { grant: opened.grant }),
        write: (writes) => {
            if (disposed) return;
            // A working value may come before the logic that starts its branch
            for (const { path, value } of writes) setWithParents(store as never, path, copy(value));
        },
        message: (name: string, payload: JsonValue | undefined) => {
            if (!disposed) app.raise(`${MESSAGE_PREFIX}${name}` as AppEventName, payload);
        },
        dispose: () => {
            if (disposed) return;
            disposed = true;
            store.off(ROUTE_PATHS, moved);
            if (follows !== undefined) follows.off(`${DATA_PATH}.$all`, follow as never);
            app.dispose();
            opened.disposed?.(app);
        }
    };
}

/**
 * Answers the `ui-app-open` requests raised below `host` through the page's app host, mounting each app the host opens
 * with `mount` (`mountApp`, passed in so this module does not import it), or having the host attach one it mounts
 * itself (`AttachedApp`). An app mounted here gives the asking component its live state read only (`state`), the
 * host's `grant` when it has one, `write`, which writes values into its state as its logic hears a change, and `message`, which raises `message.<name>` in the app. Returns the listener's
 * disposer
 */
export function answerAppRequests(host: Element, apps: AppHost, mount: Mount): () => void {
    const answer = (event: Event): void => {
        const request: unknown = event instanceof CustomEvent ? event.detail : undefined;
        if (!isOpenRequest(request)) return;
        event.stopPropagation();
        const { app, live } = request;
        const ask = { app, live, ...(request.by === undefined ? {} : { by: request.by }), ...(request.screen === undefined ? {} : { screen: request.screen }) };
        const result = apps.open(ask).then((opened) => (isAttached(opened) ? opened.attach(request) : embed(request, opened, mount)));
        // An address names an owner, and an instance a person: it is never logged, a name the page knows is
        const named = request.by === 'address' ? { by: 'address' } : { app };
        result.catch((error: unknown) => report.warning('An embedded app was not opened', { ...named, reason: String(error) }));
        request.respond(result);
    };
    host.addEventListener(APP_OPEN_EVENT, answer);
    return () => host.removeEventListener(APP_OPEN_EVENT, answer);
}

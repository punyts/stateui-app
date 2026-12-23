import type { Store } from '@punyts/state';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import type { AppDocument, JsonValue } from '../../core/types.js';
import type { DispatchHooks, RaisedReport } from '../on/types.js';
import type { MountedApp, MountOptions } from '../mount/types.js';
import type { InspectedNode } from '../../runtime/messages.js';

/**
 * The event an `embeddedApp` raises on its own element to have an app mounted inside it. Bubbles and is composed; the
 * `mountApp` of the page it is in answers it through its `apps` host and stops it
 */
export const APP_OPEN_EVENT = 'ui-app-open';

/**
 * Which app a page asks its app host for: a name the host knows (`embeddedApp`), or a statenet address (`appFrame`),
 * never a URL
 */
export interface AppAsk {
    /** The app's name, as the page's host knows it, or its address when `by` is `address` */
    readonly app: string;
    /**
     * How `app` names the app: by its name (absent, `embeddedApp`) or by its statenet address (`address`, `appFrame`:
     * `<owner>/<key>/<name>`, an app or a person's instance of one). A host that does not resolve addresses refuses it
     */
    readonly by?: 'name' | 'address';
    /** The screen it opens on; its start screen when absent */
    readonly screen?: string;
    /** The app itself (synced, takes input) rather than a preview of it */
    readonly live: boolean;
}

/** The `detail` of `ui-app-open` */
export interface AppOpenRequest extends AppAsk {
    /** Where the app is mounted: an element inside the asking component */
    readonly element: Element;
    /** Called with each event a node with an `@id` raises in the app inside, after the host's own `onRaised` */
    readonly onRaised: (report: RaisedReport) => void;
    /** Called with the screen the app inside shows, when it moves to another screen itself */
    readonly onNavigate: (screen: string) => void;
    /**
     * Called once, synchronously, with the mounted app or the reason it was not mounted (the promise rejects). A
     * request nothing answers (no app host) is never responded to
     */
    readonly respond: (result: Promise<EmbeddedApp>) => void;
}

/**
 * The live state of an app mounted inside a component, read only: `appFrame` copies it into its own `state`. A path
 * is a state path of the app inside (`$.data.orders`)
 */
export interface EmbeddedState {
    get(path: string): JsonValue | undefined;
    /**
     * Calls `changed` with the path and the new value (undefined for a delete) of each change at or below `root`, a
     * branch of the app (`$.data`, `$.route`); returns the function that stops it
     */
    follow(root: string, changed: (path: string, value: JsonValue | undefined) => void): () => void;
}

/** An app mounted inside a component, as the component holds it */
export interface EmbeddedApp {
    /** Moves the app to another of its screens; returns why it cannot, undefined when it moved */
    navigate(screen: string): string | undefined;
    /** The app's live state, read only; absent when the host keeps it to itself (an app it runs in a frame) */
    readonly state?: EmbeddedState;
    /**
     * Hands the app a grant (the read grant of its files, `GrantMessage`); absent when the host gives the app its grants
     * itself
     */
    grant?(grant: string): void;
    /**
     * Writes values into the app's state, each at its path (`$.data.theme.app`), as a change the app's logic hears;
     * absent when the host takes no writes
     */
    write?(writes: readonly { readonly path: string; readonly value: JsonValue }[]): void;
    /** Raises the app event `message.<name>` in the app with the JSON payload; absent when the host takes no messages */
    message?(name: string, payload: JsonValue | undefined): void;
    /**
     * Calls `changed` with the app's assembled document now and with each new one the host gets; returns the function
     * that stops it. Absent when the host keeps the document to itself
     */
    document?(changed: (document: JsonValue) => void): () => void;
    /**
     * Follows where some nodes of the app are: `report` gets their descriptions now and each time they move or change
     * size, every rect in the app's own pixels; a node not on screen is left out. A new call replaces the last and an
     * empty list stops; returns the function that stops it. Absent when the host cannot measure the app
     */
    measure?(paths: readonly string[], report: (nodes: readonly InspectedNode[]) => void): () => void;
    /** Unmounts the app and stops following anything; safe to call more than once */
    dispose(): void;
}

/** What an app host gives for an app it opens */
export interface OpenedApp {
    readonly document: AppDocument;
    readonly library: ComponentLibrary;
    /**
     * How the app keeps its state, the layers over its definition, its function catalogs, its own app host and its request adapter.
     * Without `request` the app's request effects call no route: an app inside another never calls the browser edge as
     * the viewer unless its host says so
     */
    readonly options?: Pick<MountOptions, 'mode' | 'layers' | 'functions' | 'apps' | 'request'>;
    /** The app's own hooks: its files, its 3D chunk, its emits */
    readonly hooks?: DispatchHooks;
    /**
     * The store of the app this one previews: its `$.data` is copied in at mount and every change to it is written
     * after, so the preview shows the live app's data without messages. The preview never writes it back
     */
    readonly follows?: Store<unknown>;
    /** Called once the app is mounted, so the host can hand its store to the previews of it */
    readonly mounted?: (app: MountedApp) => void;
    /** Called when the app is disposed */
    readonly disposed?: (app: MountedApp) => void;
    /** Takes a grant an `appFrame` hands the app (`EmbeddedApp.grant`): the host renews the app's file grant with it */
    readonly grant?: (grant: string) => void;
}

/**
 * What an app host gives for an app it mounts itself: one whose runtime it runs, such as a live app whose sync client
 * writes its store. The host mounts it in the request's element, on its screen, calls `onRaised` and `onNavigate` as the
 * app's nodes raise events and it moves, and leaves the document title alone
 */
export interface AttachedApp {
    attach(request: Pick<AppOpenRequest, 'element' | 'screen' | 'onRaised' | 'onNavigate'>): EmbeddedApp;
}

/**
 * The page's adapter for the apps it shows inside components (`MountOptions.apps`). It resolves a name for whoever is
 * signed in, and rejects one they may not open. The page passes it, as it passes the function catalogs
 */
export interface AppHost {
    open(ask: AppAsk): Promise<OpenedApp | AttachedApp>;
}

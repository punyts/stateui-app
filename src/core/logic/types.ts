import type { RouteScreens } from '../route/index.js';
import type { FunctionEntry } from '../functions/types.js';
import type { JsonObject, JsonValue } from '../types.js';

export { LOGIC_ORIGIN } from '../types.js';

/**
 * The longest delay of a `debounce` trigger, and of an `after` timer held in memory (a host without durable jobs, such
 * as a browser): 24 hours
 */
export const MAX_DELAY = 24 * 60 * 60 * 1000;

/** The longest delay of an `after` transition on a host with durable jobs (`LogicHost.jobs`): 366 days */
export const MAX_JOB_DELAY = 366 * 24 * 60 * 60 * 1000;

/** The longest chain: writes of a transition that trigger more transitions, at most this many levels deep */
export const MAX_CHAIN_DEPTH = 8;

/** The app event raised when a transition fails or a guard refuses a change in the browser */
export const LOGIC_FAILED_EVENT = 'logic.failed';

/** `notify` raises the app event `notify.<name>` in the open views */
export const NOTIFY_PREFIX = 'notify.';

export { LOGIC_COMMANDS, LOGIC_COMMAND_KEYS, LOGIC_COMMAND_SHAPES } from '../logicVocabulary.js';
export type { LogicCommandKey, LogicCommandName, LogicCommandShape } from '../logicVocabulary.js';
import type { LogicCommandKey, LogicCommandName } from '../logicVocabulary.js';

/** What starts a transition: a change at a path, or a named result of an earlier command (of the same machine, or of a rule) */
export interface LogicTrigger {
    /**
     * A state path with `*` (one segment) and `{name}` (one segment, captured) steps, or a node reference
     * (`#addBook.pressed`): the state of the one node the name means, with no `*` or capture
     */
    path?: string;
    /** The `as` name of a `save-data` or `delete-data` command: of the same machine for a transition, of a rule for a rule */
    result?: string;
    /** The value at the path, or the result status (`accepted`, `rejected`), must equal this, or one of its items when it is a list */
    is?: JsonValue;
    /** The value at the path before the change (`$previous`) must equal this, or one of its items when it is a list */
    was?: JsonValue;
    /**
     * Milliseconds a machine stays in `from` before the transition fires, or an expression of them (`{{ }}`) read each time
     * the machine enters `from` (below 0 is 0; above the longest delay, or not a number, the timer is not armed); no
     * `path` or `result` with it
     */
    after?: number | string;
    /**
     * A date-time to fire at: an ISO 8601 date-time with its offset (`2027-01-04T09:00:00Z`), a `{{ }}` expression of
     * one, read again after every run, or a state path to a date-time field (`$.data.reminders.{id}.due`): one timer per
     * record, its `{name}` steps captured, moved when the field changes and dropped with the record. A time already
     * past fires once. No `path`, `result` or `after` with it
     */
    at?: string;
    /**
     * A cron expression (minute hour day month weekday, UTC: `0 9 * * 1-5`) to fire at each time it names. No `path`,
     * `result`, `after` or `at` with it
     */
    every?: string;
    /** Milliseconds without another matching change before a `path` trigger fires */
    debounce?: number;
    /** An expression that must be true */
    if?: string;
}

export interface LogicCommand {
    command: LogicCommandName;
    target?: string;
    value?: JsonValue;
    from?: string;
    into?: string;
    key?: string;
    as?: string;
    sort?: JsonValue;
    filter?: string;
    window?: JsonValue;
    /** `query`: a field name, a list of them, or a map of names to fields or expressions in `{{ }}`; one row per group */
    group?: JsonValue;
    /** `query`: a map of names to `{ sum | count | min | max | average: field or expression }`, per group */
    aggregate?: JsonValue;
    reason?: string;
    /** The component command `node-command` runs on its target node: one its component declares in `commands` */
    name?: string;
    /** `navigate` to a page of the origin opens it in a new tab */
    tab?: boolean;
    /**
     * When a `save-data` or `delete-data` with `as` gives its accepted result. `durable`, the default: once its write is
     * durable, on a host that says so (in the database, on a server), so a form shows Saved only when it is; at once on
     * a host that keeps nothing. `applied`: at once, as soon as the write is in the state. A rejection comes at once
     */
    await?: 'durable' | 'applied';
}

export interface LogicTransition {
    /** The state the machine must be in; absent matches any state */
    from?: string;
    when: LogicTrigger;
    do?: LogicCommand[];
    /** The state the machine moves to; absent keeps it */
    to?: string;
}

/**
 * Where a unit runs in a Full-mode app: `server` (the default) on the app server's authority, `browser` in the
 * person's page on their own changes. Outside Full mode every unit runs in the browser and `runs` is ignored
 */
export type LogicSide = 'server' | 'browser';

/** The sides a unit may name in `runs` */
export const LOGIC_SIDES: readonly LogicSide[] = ['server', 'browser'];

export interface LogicMachine {
    /** The state path that holds the machine's current state */
    state: string;
    /** The state written when the path has no value */
    initial: string;
    transitions: LogicTransition[];
    /** Where it runs in a Full-mode app; absent is `server` */
    runs?: LogicSide;
}

/** A machine with one state: when the trigger matches, run the commands */
export interface LogicRule {
    when: LogicTrigger;
    do: LogicCommand[];
    /**
     * True to derive at start too (`derive`), as if the data at its trigger had just arrived; a rule fires on change
     * only otherwise. Only a rule that derives values (path trigger without `was`, only `set`, `merge`, `copy` and
     * `query`) may take it
     */
    onLoad?: boolean;
    /** Where it runs in a Full-mode app; absent is `server` */
    runs?: LogicSide;
}

/**
 * An input of a lookup table: a state value read when the table runs. With `values` or `breaks` it is a key input, one
 * dimension of the table's cells, which rows match on; without them it is a plain input, which only the outputs read
 */
export interface LogicTableInput {
    /** A state path or node reference; `{name}` steps capture, so the table runs per record */
    path?: string;
    /** A `{{ … }}` expression instead of a path; it runs when a state path it reads changes */
    value?: string;
    /** The values it takes, `"*"` for any other; or `{ keys }`, the keys of a data map */
    values?: JsonValue[] | { keys: string };
    /**
     * Ascending breaks that split it into buckets: `[50, 100]` is below 50, 50 up to 100, and 100 and above. Numbers, ISO
     * dates (`"2026-01-01"`) or times of day (`"09:30"`), all of one kind
     */
    breaks?: (number | string)[];
    /**
     * The point each bucket of a breaks input is worked out at (one per bucket, of the breaks' kind); absent: a bucket's
     * lower break, the first bucket at the first break
     */
    at?: (number | string)[];
    /** `linear`: number outputs interpolate between the points of this breaks input */
    interpolate?: 'linear';
    /** Instead of a path or value: another table's output, which this key input takes as its value (the tables fuse) */
    lookup?: { table: string; output: string };
}

/** A row of a lookup table: key input names to conditions, and output names to values */
export type LogicTableRow = Record<string, JsonValue>;

/** How a table picks among the rows that match: the first, the only one (overlaps refused), or all of them collected */
export type LogicTableMatch = 'first' | 'unique' | { collect: 'sum' | 'min' | 'max' | 'count' };

/**
 * What generates a table's cells instead of rows: a literal or `{{ }}` template per output over the key inputs and the
 * table's `data`, or a pure compute function (`pure: true` states it) given the key inputs by name
 */
export type LogicTableGenerate = Record<string, JsonValue> | { run: string; pure: true };

/** An example of a table: key and plain input values, and the outputs a lookup of them gives; validation checks it */
export interface LogicTableExample {
    inputs: Record<string, JsonValue>;
    outputs: Record<string, JsonValue>;
}

/**
 * A lookup table: inputs (a path alone is a plain input), outputs (names to the state paths they write) and rows, or
 * `{ from }`, a data map whose records are the rows, or `generate`. A change to an input path runs it. It is built
 * into stored values, one per cell and output, worked out up front; a lookup addresses a cell and reads them
 */
export interface LogicTable {
    inputs: Record<string, LogicTableInput | string>;
    outputs: Record<string, string>;
    /** The rows; absent when the table is generated */
    rows?: LogicTableRow[] | { from: string };
    /** Generates every cell instead of rows */
    generate?: LogicTableGenerate;
    /** The state paths a generator reads; a change there builds the table again */
    data?: string[];
    /** How rows that match one cell combine; absent is `first` */
    match?: LogicTableMatch;
    /** Lookups validation checks */
    examples?: LogicTableExample[];
    /** Where it runs in a Full-mode app; absent is `server` */
    runs?: LogicSide;
}

/** An input of a compute unit: a state path or node reference (`{name}` steps capture), or one `{{ … }}` expression */
export type LogicComputeInput = Pick<LogicTableInput, 'path' | 'value'>;

/**
 * A compute unit: a compute function (`FunctionLookup.compute`), run like a table. A change to an input runs
 * it (per record when its input paths capture); it gets the input values by name and returns the output values by name,
 * and the outputs that differ from state are written
 */
export interface LogicCompute {
    inputs: Record<string, LogicComputeInput | string>;
    /** The function's path: `$.functions.<group>.<name>` or `$.components.<component>.functions.<name>` */
    run: string;
    outputs: Record<string, string>;
    /** Where it runs in a Full-mode app; absent is `server` */
    runs?: LogicSide;
}

/** A compute function: the input values by name (absent for an input with no value) to output values by name */
export type LogicComputeFunction = (inputs: Readonly<Record<string, JsonValue>>) => Readonly<Record<string, JsonValue>>;

/** A function expressions call by its path, next to the built-in ones (`LOGIC_FUNCTIONS`) by name */
export type LogicExpressionFunction = (...args: JsonValue[]) => JsonValue;

/** The most answers an effect keeps in its token cache */
export const MAX_EFFECT_CACHE = 200;

/** The most events a streaming read keeps at its `value` (`LogicEffect.stream`): the oldest goes when one more is heard */
export const MAX_STREAM_EVENTS = 100;

/** The methods a `request` effect may call a browser edge route with */
export const REQUEST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type RequestMethod = (typeof REQUEST_METHODS)[number];

/**
 * What a browser effect asks of the window (`LogicEffect.browser`): `clipboard` writes the request's `text` to the
 * clipboard and answers `true`; `kept` keeps a value in this browser by the request's `key`: a request with `value`
 * keeps it and answers it, one without answers the value kept (`null` when none); `address` reads the page's address
 * or moves it without leaving the page: a request with `go` (a page of the origin, `/…`, with its query and hash)
 * replaces the history's entry, or with `push: true` adds one that holds the request's `entry`; one with `back: true`
 * goes back an entry, and one with `reload: true` loads the page again. Each answers the address (`PageAddress`) as it is then. Back and Forward raise `address.moved`;
 * `live` asks the page's host about the live app the page runs beside the app (an editor's): the host answers it
 * (`LiveAdapter`), and an app with no such host fails it; `icons` adds the request's `icons` (path data, `d`, by
 * icon name) to the icons the app draws with (`$.runtime.icons`), all but the document's own, and answers `true`;
 * `push` subscribes this browser to Web Push: it registers the service worker at the request's `worker` (a path of
 * the origin), asks the person's permission and subscribes with the server's VAPID public `key`, answering the
 * subscription (`{ endpoint, keys: { p256dh, auth } }`) for the app to send to its server; with `off: true` it ends the
 * subscription and answers its `endpoint` (`null` when there was none). A refused permission fails it
 */
export const BROWSER_EFFECTS = ['clipboard', 'kept', 'address', 'live', 'icons', 'push'] as const;

/**
 * The page host's answer to a `live` browser effect: what the request asks of the live app the page runs (the host's
 * own vocabulary), answered as JSON; a refusal throws
 */
export type LiveAdapter = (request: Record<string, JsonValue>) => Promise<JsonValue>;

/**
 * The page's address as the `address` browser effect and the `address.moved` app event give it: the path, the query's
 * parameters (the first value of each), the hash without its `#`, and what the history's entry holds (`null` for none)
 */
export interface PageAddress {
    path: string;
    query: Record<string, string>;
    hash: string;
    entry: JsonValue;
}

export type BrowserEffect = (typeof BROWSER_EFFECTS)[number];

/**
 * The host's browser adapter: does what a browser effect asks of the window and answers with its value. It rejects when
 * the window refused (the clipboard denied, storage blocked or full)
 */
export type LogicBrowserAdapter = (kind: BrowserEffect, request: JsonValue, signal: AbortSignal) => Promise<LogicEffectAnswer>;

/**
 * An effect: async work that turns a request in state into a result in state. Writing a value at `request` starts
 * it; the request's canonical hash is its token, so equal requests share a token. `status` gets
 * `LogicEffectStatus`; the answer's records merge into `records.into` by their `records.key` field, and fill the record
 * view at `window` by position. Paths are state paths or node references.
 *
 * It runs one of three things: a function (`run`), a call of a route of the browser edge (`method` and `route`, a
 * request effect), which the host's request adapter makes (`LogicHost.request`), or what only a window does (`browser`,
 * a browser effect), which the host's browser adapter does (`LogicHost.browser`)
 */
export interface LogicEffect {
    request: string;
    /** The function's path: `$.functions.<group>.<name>` or `$.components.<component>.functions.<name>`; absent on a request effect */
    run?: string;
    /** The method of a request effect, one of `REQUEST_METHODS`; `GET` when absent */
    method?: RequestMethod;
    /**
     * The browser edge route a request effect calls: a path relative to the page's origin (`/apps/{app}/screens`).
     * A `{name}` step is the request's field of that name, as URL text, and that field is not sent again. `GET` and
     * `DELETE` send the request's other fields as the query, the other methods as the JSON body
     */
    route?: string;
    /** What a browser effect asks of the window, one of `BROWSER_EFFECTS` */
    browser?: BrowserEffect;
    status: string;
    /** Where the failure is written (`LogicEffectError`); removed when an answer comes */
    error?: string;
    /** The data map the answer's records merge into, and the field that holds each record's primary key */
    records?: { into: string; key: string };
    /** The record view whose records (by position from the answer's `first`) and `total` the answer writes */
    window?: string;
    /** Where the answer's `value` is written; for a stream, the events heard */
    value?: string;
    /**
     * Makes a `GET` request effect a streaming read: the route answers with a stream of events
     * (`text/event-stream`, one JSON value each), and each object heard joins the list at `value`, numbered from one in
     * the order heard (`seq`, which goes on rising over the effect's later calls) and with the time heard (`at`). The
     * list keeps the last `MAX_STREAM_EVENTS`; the status stays `loading` while the stream is open and is `ready`
     * once the route ends it
     */
    stream?: true;
    /** How many answers to keep in memory, by token; a request with a kept token refills the window with no call */
    cache?: number;
    /**
     * Makes a request effect a document write: `at` is the state path that holds the document's revision and `from` the
     * field of an answer that carries the revision the write left. The effects that name one `at` send one at a time
     * in the order requested and never abort one sent; each is sent with `revision` read from `at` as it leaves, and
     * an answer's `from` moves `at` on, never back
     */
    revision?: LogicRevision;
    /** Where it runs in a Full-mode app; absent is `server` */
    runs?: LogicSide;
}

/** The most steps a document write history keeps: the oldest goes when one more is written */
export const MAX_HISTORY_STEPS = 20;

/**
 * What makes a request effect a document write (`LogicEffect.revision`), and the history its writes keep for Undo.
 *
 * With `history` and `step`, the writes of the effects that name one `at` keep an Undo stack in state at `history`:
 * `{ undo, redo, replayed }`, each step `{ what, forward, back }` with `forward` and `back` lists of
 * `{ effect, request }` (an effect's name and the request it is sent). A request's `step` field, which is not sent,
 * makes it a step: `{ what, back }`, `what` anything a page shows for it and `back` the writes that take it back; its
 * own request is the way forward. A step answered is the next Undo (at most `MAX_HISTORY_STEPS`) and leaves nothing to
 * redo; a write answered without one, a write refused as a conflict (409) and a revision at `at` that no answer left
 * empty both stacks. Writing `undo` or `redo` at `<history>.run` sends the next step's writes back (or forward again)
 * in order, each at the revision held then, without touching the effects' own request, status or value; done, the step
 * moves to the other stack, a write refused empties both, and `replayed` counts up either way
 */
export interface LogicRevision {
    at: string;
    from: string;
    /** The state path of the history the writes keep */
    history?: string;
    /** The name of the request field that carries a step, which is not sent */
    step?: string;
}

/** What an effect function answers: records from `first` in the server's order, the total, or a value */
export interface LogicEffectAnswer {
    first?: number;
    records?: JsonValue[];
    total?: number;
    value?: JsonValue;
}

/**
 * What an effect writes at its `error` path when it fails: the reason, and for a request effect the HTTP status and the
 * route's answer to the refusal (which says what was refused)
 */
export interface LogicEffectError {
    reason: string;
    status?: number;
    value?: JsonValue;
}

/** A call of a browser edge route that a request effect asks the host's adapter to make */
export interface LogicEdgeCall {
    method: RequestMethod;
    /** The route with its steps filled in and the query, if any: a path relative to the page's origin */
    path: string;
    /** The JSON body; absent for `GET` and `DELETE` */
    body?: JsonValue;
    /** True for a streaming read (`LogicEffect.stream`): the adapter hands each event it hears to `heard` */
    stream?: true;
}

/** The adapter's answer: the HTTP status and the JSON of the response body, absent when it had none */
export interface LogicEdgeAnswer {
    status: number;
    value?: JsonValue;
}

/**
 * The host's request adapter: makes a call of the browser edge (`fetch` in a browser) and answers with the status and
 * the body's JSON. It rejects only when no answer came (offline, aborted). `signal` aborts when a newer request
 * replaces the call. For a streaming read (`call.stream`) it hands each event's JSON to `heard` as it comes, and
 * answers with the status once the stream ends
 */
export type LogicRequestAdapter = (call: LogicEdgeCall, signal: AbortSignal, heard?: (event: JsonValue) => void) => Promise<LogicEdgeAnswer>;

/** An effect function: gets a copy of the request and a signal that aborts when a newer request replaces it */
export type LogicEffectFunction = (request: JsonValue, options: { signal: AbortSignal }) => Promise<LogicEffectAnswer>;

/** An effect request the host answers when no function is installed at its `run` path (the MCP agent) */
export interface LogicEffectRequest {
    /** The effect's name in the document */
    name: string;
    run: string;
    token: string;
    request: JsonValue;
}

/** What an effect writes at its `status` path */
export interface LogicEffectStatus {
    /** The token of the request it is about; absent when idle with no request */
    token?: string;
    state: 'idle' | 'loading' | 'ready' | 'error';
    total?: number;
    reason?: string;
    /** ISO time */
    at: string;
}

/** An effect as `LogicEngine.effects` reports it */
export interface LogicEffectInfo {
    name: string;
    /** The token of the request it last acted on */
    token?: string;
    /** True while a call is running */
    running: boolean;
    /** How many answers its cache holds */
    cached: number;
}

/**
 * The functions logic runs, by path: documents never hold code, they name a function's path. A `FunctionTable` built
 * from the installed catalogs is one; it answers only for code it has loaded
 */
export interface FunctionLookup {
    /** True when this side runs a function of this kind at the path, loaded or not */
    has(path: string, kind: 'compute' | 'expression' | 'effect'): boolean;
    /** A synchronous, side-effect-free function that a `computes` unit runs */
    compute(path: string): LogicComputeFunction | undefined;
    /** A function expressions call */
    expression(path: string): LogicExpressionFunction | undefined;
    /** An async function that an effect runs */
    effect(path: string): LogicEffectFunction | undefined;
    /** The manifest entry at the path, whose schemas a unit that runs it must fit */
    entry?(path: string): FunctionEntry | undefined;
}

/** The `logic` root of a document */
export interface LogicDocument {
    /**
     * The logic's working values (`$.work.<name>`) and the value each starts with: what the logic keeps while it works
     * (a request it is about to send, an answer, a value it holds back) that is neither data nor a component's setting.
     * The engine writes each at start where `$.work` has none; no model or dataset describes them
     */
    work?: Record<string, JsonValue>;
    machines?: Record<string, LogicMachine>;
    rules?: Record<string, LogicRule>;
    tables?: Record<string, LogicTable>;
    computes?: Record<string, LogicCompute>;
    effects?: Record<string, LogicEffect>;
}

/** A change the engine looks up: a value written at a path, or a delete when `value` is absent */
export interface LogicChange {
    path: string;
    value?: JsonValue;
    /** The value at the path before the change, for `$previous`; absent when there was none */
    previous?: JsonValue;
    /**
     * Written from outside the logic (a person's change, a tool's write): it fires the units whose trigger is its own
     * path even when it set the value the path already held, as a person setting the same value again does.
     * The logic's own writes are never explicit, so a unit that writes the value its trigger holds does not run again
     */
    explicit?: boolean;
}

/** A write of a transition; a delete when `value` is absent */
export interface LogicWrite {
    path: string;
    value?: JsonValue;
}

/** What a failure, a trace event or a refusal names: a machine, a rule, a table, a guard rule, or a chain of them */
export type LogicUnitKind = 'machine' | 'rule' | 'table' | 'compute' | 'effect' | 'guard' | 'chain';

/** A transition that failed or a change a guard refused, for `logic.failed` and the reporter */
export interface LogicFailure {
    kind: LogicUnitKind;
    /** The machine, rule, table, compute or guard name; for a chain, the names that fired in it */
    name: string;
    /** The machine's state when the transition fired */
    from?: string;
    /** The index of the failing command */
    command?: number;
    reason: string;
}

/** The answer to a `call`: `accepted` with a value, or `rejected` with a reason */
export interface LogicAnswer {
    status: 'accepted' | 'rejected';
    value?: JsonValue;
    reason?: string;
}

/** What a `save-data` or `delete-data` command gives to the transitions that wait for it (`$result`) */
export interface LogicResult {
    status: 'accepted' | 'rejected';
    reason?: string;
    /** The key of the saved or deleted record */
    key?: string;
    /** How many records a `delete-data` with `filter` deleted */
    count?: number;
    /** The value a `call` was answered with */
    value?: JsonValue;
}

/** The most parties one `notice` addresses */
export const NOTICE_MAX_TO = 200;

/**
 * What a `notice` command gives its host, its value resolved: the parties of the workspace's members it is for (never
 * free addresses), a title, an optional body, and what the notice opens: a screen of the app and state written on open
 */
export interface LogicNotice {
    to: string[];
    title: string;
    body?: string;
    screen?: string;
    state?: JsonObject;
}

/** What a `badge` command gives its host: the count, and the party it is for (absent: the person the logic runs for) */
export interface LogicBadge {
    count: number;
    to?: string;
}

/**
 * What the engine needs from where it runs: a browser store or an app server's authority. Paths are absolute state
 * paths (`$.data.contacts`); node references are resolved by `resolve`
 */
export interface LogicHost {
    /**
     * Resolves once every write committed so far is durable; a command with `await: 'durable'` gives its result then.
     * Without it, such a result comes at once
     */
    durable?(): Promise<void>;
    /** The value at a path; the engine never changes what it returns */
    get(path: string): JsonValue | undefined;
    /** Applies the writes of one transition, all or none; throws when they cannot be applied */
    commit(writes: readonly LogicWrite[]): void;
    /** A node reference (`#addContact.body.saved`) as a state path; undefined when it does not resolve */
    resolve?(reference: string): string | undefined;
    /** The document's value at a path, shape defaults included, which `reset` writes back */
    initial?(path: string): JsonValue | undefined;
    /** The fields of the form at a path: child key to the state path of the field's value */
    fields?(path: string): Record<string, string> | undefined;
    /** The property the record view at a path takes its records in; `query` writes `records` when it is unknown */
    records?(path: string): string | undefined;
    /** Raises `notify.<name>` in the open views */
    notify?(name: string, payload: JsonValue): void;
    /**
     * Stores a notice for each member of the workspace named by party (`notice`, docs/design/stateui-hard-ip-gaps.md, G5),
     * after the transition commits; a host that sends none (a browser) gives none, and the command fails there
     */
    notice?(notice: LogicNotice): void;
    /** Sets the app's own count for a person, shown on the app in the shell (`badge`); without it the command fails */
    badge?(badge: LogicBadge): void;
    /** A failed transition or a refused change */
    failed?(failure: LogicFailure): void;
    /** A new record key; it must not be integer-like */
    newKey?(): string;
    /** Runs `run` after `ms` milliseconds; returns the function that cancels it. Without it timers never fire */
    schedule?(ms: number, run: () => void): () => void;
    /**
     * Durable timers: with it `after`, `at` and `every` are kept as jobs, which the host fires through
     * `LogicEngine.fire` (a server). Without it they run on `schedule` while within `MAX_DELAY`
     */
    jobs?: LogicJobs;
    /** The clock, epoch milliseconds; `Date.now` without it */
    now?(): number;
    /** The document's screens, which `navigate` moves `$.route` between; without it every `navigate` fails */
    screens?(): RouteScreens | undefined;
    /** Loads another page of the app's origin (`navigate` with a `/…` target); without it such a `navigate` fails */
    leave?(path: string): void;
    /** Opens a page of the app's origin in a new tab (`navigate` with `tab: true`); without it such a `navigate` fails */
    open?(path: string): void;
    /**
     * Runs a component command of the node at a state path (`node-command`) after the transition commits, through the
     * dispatch the `on` entries use. A host that shows no nodes (a server) gives none, and the command does nothing there
     */
    command?(path: string, name: string, value: JsonValue | undefined): void;
    /** The functions this side runs; without them a compute unit or a function call fails when it runs */
    functions?: FunctionLookup;
    /**
     * Answers an effect whose `run` is a function this side does not run (the MCP server queues it for the agent);
     * without it such an effect fails. `signal` aborts when a newer request replaces it
     */
    effect?(request: LogicEffectRequest, signal: AbortSignal): Promise<LogicEffectAnswer>;
    /** Makes the calls of request effects; without it every request effect fails */
    request?: LogicRequestAdapter;
    /** Does what browser effects ask of the window; without it every browser effect fails */
    browser?: LogicBrowserAdapter;
    /** Runs a named server procedure (Full mode); without it every `call` is rejected */
    call?(name: string, payload: JsonValue): Promise<LogicAnswer>;
    /**
     * The host's own refusal of a proposed change, asked after the guard rules (the server checks shared dataset
     * records against their model); `save-data` and `delete-data` give its reason as their `rejected` result
     */
    guard?(change: LogicChange): string | undefined;
}

/**
 * A durable timer of the logic (`LogicHost.jobs`): an `after` transition armed in its `from` state, an `at` time or
 * an `every` schedule. The host keeps it, fires it when it is due (`LogicEngine.fire`), at least once, and for
 * `every` keeps it for its next time
 */
export interface LogicJob {
    /** `<unit id>#<transition index>`, then `@<captured values as JSON>` for a record field's `at`: unique in the logic */
    id: string;
    kind: 'after' | 'at' | 'every';
    /** When it is due, epoch milliseconds */
    due: number;
    /** The cron expression of an `every` job, from which the host computes its next time (`nextCronText`) */
    every?: string;
    /**
     * What the due time was computed from: a stored job with the same id and spec keeps its own due time when the logic
     * starts again (an `after` keeps counting across a restart; a fired `at` stays done)
     */
    spec: string;
}

/** Where a host keeps the logic's durable timers; its calls may store asynchronously, in the order they were made */
export interface LogicJobs {
    /**
     * At start: the jobs the logic wants. The host keeps each it has with the same id and spec as it is (due, done or
     * not), adds or replaces the others, and drops the jobs not listed
     */
    sync(jobs: readonly LogicJob[]): void;
    /** Adds a job, or replaces the one with its id */
    set(job: LogicJob): void;
    /** Drops a job */
    drop(id: string): void;
}

/** What firing a durable job did (`LogicEngine.fire`) */
export type LogicFireOutcome =
    /** Its transition ran and committed */
    | 'fired'
    /** It is not armed now (the machine left `from`, `if` is false), so nothing ran: the run is complete */
    | 'skipped'
    /** A command or the commit failed: the host may retry the run */
    | 'failed'
    /** The logic has no such job (the document changed): the host drops it */
    | 'unknown';

/** Why a unit whose trigger path matched a change did not fire, or that it fired */
export type LogicTraceOutcome =
    /** Its commands ran and committed */
    | 'fired'
    /** It started its debounce timer */
    | 'debounced'
    /** A command or the commit failed; nothing was written */
    | 'failed'
    /** It already fired in this chain (a unit fires at most once per chain) */
    | 'already-fired'
    /** The value at its path is the value it had before the change */
    | 'unchanged'
    /** Its path went away with a parent (a record was removed); trigger on the record path to see removals */
    | 'parent-removed'
    /** The machine is not in the transition's `from` state */
    | 'other-state'
    /** `is`, `was` or `if` was false, or no table row matched */
    | 'condition'
    /** A guard refused the change */
    | 'refused';

/** One unit the trace looked at in one step of a chain */
export interface LogicTraceEvent {
    /** The chain step: 0 for the changes that started it */
    depth: number;
    kind: LogicUnitKind;
    name: string;
    outcome: LogicTraceOutcome;
    /** The concrete path that matched */
    path?: string;
    /** The machine's state, and the state it moved to */
    from?: string;
    to?: string;
    /** The index of the table row that ran */
    row?: number;
    /** The cell a table looked up, by key input: `{ "zone": "\"z1\"", "weight": "15 up to 20" }` */
    cell?: Record<string, string>;
    /** The paths a fired unit wrote */
    writes?: string[];
    reason?: string;
}

/** One run of the engine: what started it and what every matching unit did */
export interface LogicTraceRun {
    /** ISO time */
    at: string;
    cause: 'change' | 'result' | 'timer' | 'answer' | 'start' | 'guard' | 'effect';
    /** The paths of the changes (or the result name) that started it */
    changes: string[];
    events: LogicTraceEvent[];
}

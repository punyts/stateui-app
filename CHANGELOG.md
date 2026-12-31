# Changelog

## Unreleased

- **A load message carries `hardIp`.** Fix: the runtime's message check refused a load with `hardIp` (the app id and its direct connections), so an app shown in the page itself (`surface=page`) never loaded. The check now takes `{ appId, connections? }` and refuses other shapes. Covered by `src/runtime/validate.test.ts` and stateui-mcp's `test/browser.integration.test.ts` (B3a).

- **The core runtime package's gate is 297,600 bytes.** The hard IP catalog's refusal codes and relay paths grew `core` to 297,058 bytes gzipped; the error catalog ships in `core` because validation needs it. Covered by `npm run build:runtime-bundle`.
- **A request effect never calls an app's hard IP relay.** `isRelayPath` finds `/apps/<app>/hardip` and paths under it,
  however encoded or cased; `routeProblem` refuses such a route, `edgeCall` refuses a filled path of one, and
  `relayRequests` refuses one unless the call carries `hardIp: true`, which only `relayPrimitive` sets
  (`LogicEdgeCall.hardIp`). One app's logic can no longer post to another app's relay. Tests:
  `src/core/logic/request.test.ts`, `src/dom/hardip/relay.test.ts`.
- **The browser relay's refusals keep their code.** `relayPrimitive` fails with an `EdgeFailure` whose value is the edge's
  `{ code, message, status? }`, so a client-lane effect's `error` is `{ reason, value: { code, message, status? } }`, as a
  server-lane refusal's is. Tests: `src/dom/hardip/relay.test.ts`, `src/dom/mount/logic.hardip.test.ts`.
- **A client-lane effect may run a function that runs on the client.** `readLogic` refuses `runs: "client"` on a function
  effect only when its function's entry does not run on the client, so a browser `http` effect (relayed through the edge)
  is kept and `cryptoHmac` still refused. Test: `src/core/logic/runs.test.ts`.
- **`SUI-HTTP-UNBOUND`.** The catalog code of a relayed `http` call whose connection and endpoint the app's client-lane
  logic does not name.
- **Fix: a model asset can be placed.** A link may target an asset's record (`$.runtime.assets.<name>.file`, `.textures`, `.records.<key>`), which the model node a model asset expands into links; it was refused as `SUI-LINK-TARGET`, so no app could place a model asset. Covered by `src/core/links/links.test.ts` ("should accept the record of an asset as a target, and not $.runtime.assets itself").
- **`CallRefused` takes a catalog code.** Breaking. `new CallRefused(code, details)` builds its message with
  `buildError` from the catalog, so a refusal names paths, names and limits, never values (no answer status, provider
  text, URL or record key in the message). `code` and `status` (the API's answer status) are fields, and `shown()`
  gives `{ code, message, status? }` for a route; a failed effect's `error.value` is that. New codes: `SUI-HTTP-ADDRESS`,
  `-REDIRECT`, `-STATUS`, `-ANSWER`, `-ANSWER-LIST`, `-SIZE`, `-TIMEOUT`, `-FAILED`, `-REPLACED`, `-SCOPE`, `-PARAM`,
  `-REQUEST`, `-MAP`, `-FEED`, `-SIGN-IN`, `-SIGN-IN-REFUSED`, `-UNKNOWN`, `-MISSING`, `-MANAGE`, `-OFF`, `-NODE`,
  `-CONNECTION`, `-ENDPOINT`, `-HOOK`, `-COUNT`, `-LEAVE`, `-FORM`; `SUI-RUN-RATE`; `SUI-MAIL-REQUEST`, `-RECIPIENT`,
  `-SEND`; `SUI-ASK-REQUEST`, `-PROMPT`, `-MODEL`, `-BUDGET`, `-FAILED`, `-ANSWER`; `SUI-RENDER-REQUEST`, `-FAILED`,
  `-KEEP`; `SUI-MEDIA-FILE`; `SUI-HISTORY-REQUEST`, `-DATA` (new prefixes `SUI-MAIL`, `SUI-ASK`, `SUI-RENDER`,
  `SUI-HISTORY`). `directRefusal(connection)` gives the first `SUI-HTTP-DIRECT-SECRET` as a refusal, and
  `signInRefused(status, error)` a token endpoint's refusal naming only an RFC 6749 error code. `feedEveryProblem`,
  `readRenderRequest` and the media link reasons are phrases for a `{reason}`. Fix: `delivery.test.ts` typechecks.
  Tests: `src/core/hardip/http/address.test.ts`, `direct.test.ts`, `feed.test.ts`, `mapping.test.ts`,
  `src/core/errors/errors.test.ts`.
- **A stacked row's items drop their basis.** Fix: a row that `collapseBelow` stacks into a column gave each item
  its `basis` as a height, so a list beside a reader (`basis: 24rem`) became a 24rem-high box that scrolled on a phone
  with the screen empty below it. The stacked row sets `--layout-stacked-basis: auto` for its own items; each layout
  host inside starts without it. Test: `src/dom/layout/layout.browser.test.ts`.
- **The browser installs its hard IP primitives: `http` and `crypto` as client-lane host functions.** The logic package (`dom/mount/logic.ts`) gives a document's logic `$.functions.host.cryptoHash`, `cryptoRandom` and `cryptoVerify` over WebCrypto (`browserHostFunctions`, `withBrowserHostFunctions` in `dom/hardip/hostFunctions.ts`; the keyed ones run on the edge only, so the client side has none), and `$.functions.host.http` for an app the page names: `MountOptions.hardIp` and `LoadMessage.hardIp` (`BrowserHardIp`: `{ appId, connections? }`) carry the app id and its workspace's direct connections, `browserHttp` calls a `direct` endpoint with `fetchTransport` and relays every other call to `POST /apps/<app>/hardip` through the page's request adapter. A connection that signs in is relayed even when the page holds it. The page's own function catalogs follow the browser's. `browserHttp` and `fetchTransport` moved to `dom/hardip/http/`, import each http core module on its own instead of the barrel, and are exported as `@punyts/stateui-app/hardip/http`, outside the runtime's `core` script (295,339 to 295,432 bytes gzipped, under its 295,500 gate; the `logic` package 2,378 to 4,750). Client-lane timers wake on `browserClock()`. Test typecheck fixes in `core/logic/logic.test.ts` and `core/hardip/model/prompt.test.ts`. Tests: `dom/mount/logic.hardip.test.ts`, `dom/hardip/hostFunctions.test.ts`, `dom/hardip/http/browserHttp.test.ts`
- **A hook's check runs on the crypto primitive.** Breaking. The http core's own signature check (`passes`, `DEFAULT_WINDOW_SECONDS`) and the `Hmac` and `Sha256` types are gone: a hook is checked with crypto's `requestPasses`, and `deliveryKey(headers, body, crypto)` is async and hashes with a `CryptoCore`. The aliases `HookCheck`, `SignatureCheck` and `InboundRequest` are gone; use `RequestCheck`, `SignatureScheme` and `SignedRequest`. Tests: `src/core/hardip/crypto/crypto.test.ts`, `src/core/hardip/http/delivery.test.ts`.
- **One media interface, `MediaStore`.** Breaking. The http core's `MediaAccess` and the media core's `ObjectStore` (which clashed with state-sync's) are one interface in `core/hardip/media/`: `file(place)` gives a stored file's bytes and type, `keep(name, bytes)` a `KeptFile` (`kept` with its record, or `too-large`, `quota`, `unsupported-type`). `prepareCall`, `bodyOf` and `keptMedia` take it. Tests: `src/core/hardip/http/*.test.ts`.
- **The http primitive of the hard IP catalog.** `core/hardip/http/`: the request and answer (`HttpCall`, `HttpAnswer`), URL and address rules (`checkUrl`, `isBlockedAddress`, IPv4 and IPv6 ranges in plain code, `refuseRedirect`), a call prepared from a connection's endpoint with secrets by name (`prepareCall`, `CallSecrets`, `secretsUsed`), timeouts and size limits, retries on 429 and 5xx with `Retry-After` (`withRetry`), the four page kinds (`readPages`), answer mapping (`mapRecord`, `mapValue`, `answerOf`, `keptMedia`), feeds with cursors (`readFeed`, `feedEveryProblem`), hook checks and replies as data (`passes`, `renderReply`), a request sent again kept once (`deliveryKey`), the flood cap (`CallLimits`), and `followRedirects` for a caller that follows them hop by hop. The adapters are `HttpTransport.send(call)` and `HttpListener.listen(take)`; HMAC and SHA-256 are passed in. Moved here from statenet's `edge/connections`. An endpoint may be `direct: true` (off by default), which the browser calls itself; `directProblems` refuses one whose call reads a secret (`SUI-HTTP-DIRECT-SECRET`). The browser's adapters are `src/dom/hardip/`: `relayRequests` replaces `fetchRequests` (and `MAX_RELAY_ANSWER_BYTES` its `MAX_ANSWER_BYTES`), `relayPrimitive` posts `{ primitive, request }` to the edge's relay (`relayPath`), and `fetchTransport` and `browserHttp` (direct endpoints by `fetch`, the rest through the relay) are built but not yet exported or installed. Breaking. Tests: `src/core/hardip/http/address.test.ts`, `direct.test.ts`, `feed.test.ts`, `mapping.test.ts`, `hook.test.ts`, `reply.test.ts`, `delivery.test.ts`, `src/dom/hardip/relay.test.ts`, `http.test.ts`.
- **The timer primitive of the hard IP catalog.** `core/hardip/timer/` holds `at`, `every` (cron, UTC) and `after`: `atDue`, `everyDue`, `afterDue` with its caps (`MAX_JOB_DELAY`, 366 days, on a node with durable jobs; `MAX_DELAY`, 24 hours, in memory), `nextRun`, and cron (`parseCron`, `nextCronText`, moved from `core/logic`). The adapter interfaces are `Clock` (`now`, `wake(at, run)`) and `JobStore`; `MemoryJobStore`, `JobRunner` (fires due jobs through a `JobFirer`, retries with a doubling backoff, removes a finished one-off job, records `job.failed`) and `MemoryTimers` (in-memory jobs on a clock) moved here from statenet. `TimerJob` replaces `LogicJob`. `LogicHost.clock` replaces `schedule` and `now`. The browser's adapter is `browserClock()` (`src/dom/hardip/timer/`), which the mounted logic uses for client-lane timers. Breaking. Tests: `src/core/hardip/timer/jobRunner.test.ts`, `memoryTimers.test.ts`, `src/dom/hardip/timer/browserClock.test.ts`, `src/core/logic/jobs.test.ts`, `logic.test.ts`.
- **The mail, model, render and media primitives of the hard IP catalog.** Breaking. `core/hardip/mail/`: `mailBuild`, `mailRead` and the base64url functions moved from `core/logic/mail.ts` (still expression built-ins and host functions), the address checks `isMailAddress` and `normalMailAddress`, the outgoing `MailMessage` with `mailMessageProblem` (`SUI-LOGIC-MAIL-SEND`), the adapter `MailDelivery.send(message)` and `memoryDelivery()`. `core/hardip/model/`: `PromptPart`, `PROMPT_MODELS`, `readPrompt` and `answerSchema` moved from blueprint types and `core/models/prompt.ts`, `readAnswer` (an answer parsed and checked against its model), the adapter `ModelProvider.ask(prompt) → answer`, `ModelFailed` and `MockModelProvider`. `core/hardip/render/`: the papers, `pageSize`, `readRenderRequest` (a print request read: node under a screen, paper, orientation, file name), the adapter `Printer.pdf(page) → bytes`, `PrintFailed` and `MockPrinter`. `core/hardip/media/`: expiring link claims (`linkClaims`, `readLinkClaims`, `linkMinutes`, `mediaFileRefProblem`), `servedMediaType`, `mediaBodyFits` and the adapter `ObjectStore` (`file`, `keep`). Tests: `src/core/hardip/mail/delivery.test.ts`, `model/provider.test.ts`, `render/page.test.ts`, `media/links.test.ts`, and the moved `mail/message.test.ts` and `model/prompt.test.ts`.
- **The crypto primitive of the hard IP catalog.** `core/hardip/crypto/`: `createCrypto(adapter, side)` gives hash (sha1 to sha512), HMAC and its constant-time verify, ES256 and RS256 signing and verifying with JSON Web Keys, and random bytes, in hex, base64 or base64url, over the adapter interface `Crypto`. On the client every operation that needs a secret or private key is refused (`SUI-LOGIC-CRYPTO-SECRET`); algorithms, encodings and sizes are closed lists (`SUI-LOGIC-CRYPTO-ALGORITHM`, `-KEY`, `-INPUT`, `-SIZE`). The formats: `requestPasses` (a hook's token or HMAC scheme, Stripe-style pairs, timestamp headers, URL-and-form), `timestampedSignature`, `signJwtEs256`, `vapidAuthorization`, `generateVapidKeys`. `cryptoHostFunctions(crypto)` puts `cryptoHash`, `cryptoRandom` and `cryptoVerify` (both sides) and `cryptoHmac`, `cryptoHmacVerify` and `cryptoSign` (server) at `$.functions.host`. The one WebCrypto adapter, `webCrypto()` and `browserCrypto()`, is the export `./hardip/crypto`. Tests: `src/core/hardip/crypto/crypto.test.ts`.
- **`save-data` with `filter` updates every record it holds for.** `{ command: "save-data", into, filter, value }`
  merges the fields of `value` (an object) into each record of the map at `into` the filter holds for, such as
  marking every message of a folder read. Like `delete-data` with `filter`, a guard that refuses one record refuses
  them all, and `$result.count` says how many it changed. It takes no `key` (`SUI-LOGIC-SHAPE`). Tests:
  `src/core/logic/logic.test.ts`.
- **A theme's token errors are the theme part's again.** Fix: since the theme validator reports a copied app theme's errors under `$.appThemes.{name}`, `validateApp` credited them to the app, so a theme part with an unknown token was written. Errors under `$.appThemes.{name}` now belong to that theme. Covered by stateui-mcp's `test/themeTools.test.ts` and `src/config/partWrites.test.ts`.
- **The core runtime package's gate is 295,500 bytes gzipped.** The mail functions every expression may call (mailBuild, mailRead, base64url) took core to 294,772 bytes. Checked by `runtime-bundle/build.ts`.
- **The logic lane `browser` is now `client`.** A unit says `runs: "client"` to run where a person or device uses the app, a browser being one case; `LogicSide` is `'server' | 'client'`, a function lists `client` in its `runs`, `logicFor(logic, 'client')` takes those units, and `SUI-LOGIC-RUNS` says "not on the client". The `browser` effect kind keeps its name. Breaking. Covered by `src/core/logic/runs.test.ts`.
- **Logic can act by window width: `$.runtime.view.below`.** The mount writes `$.runtime.view.below.<sm | md | lg | xl>`,
  true while the window is narrower than that breakpoint (the scale of `hideBelow` and `showBelow`), and follows it
  with media queries, so nothing reads layout. Browser logic watches and reads it: a rule opens a phone-only sheet only
  `"if": "$.runtime.view.below.md"`. A unit that names it without `runs: "browser"` is `SUI-LOGIC-RUNS`; a write to it
  is `SUI-LOGIC-PATH`. It is not a link target. Tests: `src/core/logic/runs.test.ts`, `src/dom/theme/system.test.ts`,
  `src/dom/mount/logic.browser.test.ts`.
- **Family readers must name a shared dataset binding.** Fix: `readBlueprint` refuses a `readers` whose binding is
  missing, a person binding or another family, and a plain binding of a member name (`<family>--<id>`). Covered by
  `blueprint.test.ts`.
- **Lookup tables are built up front.** A table's cells are worked out when it is built (`buildTable`), once per
  version and shared by a hash: an index map per key input, rows painted last to first, numbers in a `Float64Array` and
  other values in a pool, `{{ }}` outputs over key inputs folded into the cells. A lookup is an address into stored
  values (docs/design/stateui-lookup-tables.md). New on a table: `generate` (an expression per output or
  `{ run, pure: true }`, with `data` paths that rebuild it), `match` (`unique`, `{ collect: sum | min | max | count }`),
  `examples`; on an input: `lookup: { table, output }` (fused into one lookup), `at`, `interpolate: "linear"`, and
  date and time breaks. Above `MAX_TABLE_VALUES` cells are worked out on first use. New codes `SUI-LOGIC-OVERLAP` and
  `SUI-LOGIC-EXAMPLE`; the table trace event carries `cell`. A bulk start of 5,000 records went from 321 to about
  29,500 records/s. Breaking: `lookup(name, { input: value })` takes named inputs, not positional arguments;
  `compileTable` is `buildTable` and `MAX_TABLE_CELLS` is `MAX_TABLE_VALUES`. Tests: `src/core/logic/table.test.ts`,
  `src/core/logic/table.bench.test.ts`, `src/core/logic/logic.test.ts` ("createLogicEngine: lookup tables").
- **Fix: logic runs over many records read in linear time.** `WorkingCopy.get` scanned every write of the run for
  each read, so a start over thousands of records was quadratic; it now keeps the written paths and their parents in
  sets. Test: `src/core/logic/table.bench.test.ts`.
- **`DatasetPart.audit`.** `true` keeps a change log of the dataset on the server (statenet's `DataChangeLog`). Test:
  statenet-server `src/server/dataChanges.test.ts`.
- **`notice` and `badge` logic commands.** Two server-lane commands (docs/design/stateui-hard-ip-gaps.md, G5): `notice`
  gives the host a `LogicNotice` (parties, title, body, the screen and `$.app` state it opens) through
  `LogicHost.notice`, and `badge` a `LogicBadge` (count, optional party) through `LogicHost.badge`, after the transition
  commits. An address in `to` fails the command; a host without them fails it. New code SUI-LOGIC-NOTICE for a value
  without its keys; the browser lane refuses both. Test: `src/core/logic/notice.test.ts`.
- **`push` browser effect.** Registers the service worker at `worker`, asks permission and subscribes to Web Push with
  the server's VAPID `key`, answering the subscription; `off: true` ends it. Not covered by a unit test (it needs a
  browser's push service).
- **Stamped model fields.** A model field takes `stamp: 'actor'` (a `reference` or `string` field: the party of the
  person who adds the record) or `stamp: 'now'` (`dateTime` or `string`: the time it was added). `FIELD_STAMPS` and
  `stampedFields(model)` are exported; a stamped field is never sensitive, has no default and is not required of a
  writer. Tests: `models/model.test.ts` (stamp tests).
- **Dataset families in `uses.data`.** A dataset binding takes `each` (a `$.app` or `$.data` path outside the binding)
  and `readers` (`<binding>.<field>`, only with `each`): the binding shows the member `<dataset>--<id>` whose id the
  path holds, made at run time with the family's model and read by the parties the readers field of record `<id>`
  lists. Tests: `blueprint/blueprint.test.ts` ("readBlueprint dataset families").
- **Durable timers in logic: `at`, `every` and a long `after`.** A trigger takes `at` (an ISO date-time, a `{{ }}`, or a record field path such as `$.data.reminders.{id}.due`, one job per record, moved or dropped when the field changes) or `every` (a five-field cron schedule in UTC: `parseCron`, `nextCron`, `nextCronText`); `after` on the server reaches `MAX_JOB_DELAY` (366 days). A host with `LogicHost.jobs` (`LogicJobs`: `sync`, `set`, `drop`) gets every timer as a `LogicJob` (id `<unit>#<transition>[@<captures>]`, a spec that tells a changed job) and fires it with `LogicEngine.fire(id, run)` (`fired`, `skipped`, `failed`, `unknown`); the run key is `$trigger.run`, its due time `$trigger.due`. Without jobs, `at` and `every` are held within a day. The browser lane refuses `at`, `every` and an `after` past a day (SUI-LOGIC-RUNS); new codes SUI-LOGIC-TIME and SUI-LOGIC-CRON. Test: `src/core/logic/jobs.test.ts`.

- **Prompt parts.** A new part kind `prompts` (`PromptPart`: `instructions`, the `answer` model's name and a `model` strength of `PROMPT_MODELS`: fast, balanced or strong), hashed and versioned like the other library parts. `readPrompt` checks one (`SUI-PROMPT-SHAPE`); `answerSchema(model, references)` gives the JSON schema of a record of the answer model for a model's structured output, a code field one of its set's codes and a quantity's unit one of its unit set's, and refuses object, any, sensitive and composed fields at `$.answer.<field>`. `SUI-PROMPT-REFERENCE` warns of an answer model the owner lacks. Test: `src/core/models/prompt.test.ts`.

- **An owner's icon no longer hides the library component of its name.** Fix: assembling an app refused a node such as `{ component: "select" }` with SUI-USES-ASSET when the owner had an icon, image or other unplaced asset named `select`, so every write to such an app failed. A library component of that name is now placed; a node naming an unplaced asset that is no library component is still refused. Test: `src/core/assemble/assemble.test.ts` ("should place a library component whose name an icon asset of the owner shares").
- **`contains(text, part)` in logic expressions.** True when the text holds the part, letter case aside, with the part taken as typed rather than as a pattern, so a search box filters records with `contains($record.title, #search.value)` and a `(` in the search cannot fail the rule. An empty part is held by every text; a text that is not a string holds nothing else. Test: `src/core/logic/hostFunctions.test.ts` ("should find a part in a text, letter case aside and with no pattern").
- **A child of a `clip` adhoc area keeps its width and place past the edge.** In an `adhoc` area with `clip`, a child with a `width` is no longer narrowed to what is left right of its `x`: it keeps its size and position, and what reaches past the edge is cut. A `maxWidth` still applies. Before, a 660px window at `x` 620px on a 645px desktop showed 25px wide, and a window dragged partly off the desktop was squeezed. An area without `clip` still narrows its children so they do not spill over the page. Tests: `src/dom/layout/layoutSheet.test.ts`, `src/dom/layout/layout.browser.test.ts`.
- **`delete-data` takes `filter` to delete every record of a data map it holds for.** With `filter`, an expression over `$record` and `$key` as in `query`, the `target` is a data map and the command deletes each record the filter holds for in one step. When a guard refuses any of them, it deletes none and its result is rejected with the guard's reason. An accepted result carries `count`, the number of records deleted. Without it, emptying a trash or clearing done items needed one command per record, which logic cannot loop over. Test: `src/core/logic/logic.test.ts`.
- **SUI-THEME-INHERITED warns of a node's text that the colours drawn inside it do not read against.** A node whose `theme` sets `color.text.base` still takes `color.surface.raised`, `sunken` and `overlay`, `color.neutral.soft` and `color.text.inverse` from the page theme unless it or an ancestor sets them. Each mode of each of the app's themes is measured, with the node's and its ancestors' themes laid over it, and a node with any of those colours below 4.5:1 against its text gets one warning. The warning names each such colour and gives the lowest ratio with its mode. A dark bar with white text otherwise draws its hover fills, soft avatars, menus and tooltips in the page's light colours under that white. `contrast.ts` now exports `valueAt` and `resolveLiteral`. Test: `src/core/theme/nodeOverrides.test.ts`.
- **SUI-THEME-FIXED warns of a fixed colour beside a themed one.** A node whose `theme` sets a surface colour (`color.surface.base`, `raised`, `sunken` or `overlay`) to a fixed value while `color.text.base` follows the theme, or fixes `color.text.base` while `color.surface.base` follows it, gets a warning naming both tokens. The nearest theme that sets a token, the node's or an ancestor's, decides, so a search box fixing its text inside a header fixing its background passes. One mode otherwise draws the text in the surface's colour: a fixed light panel under the dark mode's light text. Test: `src/core/theme/nodeOverrides.test.ts`.
- **A node's fixed colour pairs are measured for contrast.** When a node's `theme` fixes a surface colour and the text over it is fixed too (by the node or an ancestor), each pair of the surface with `color.text.base` and `color.text.muted` below 4.5:1 is a `SUI-THEME-CONTRAST` warning naming the leaf that sets each colour. So does a fixed text colour the node sets over an inherited fixed `color.surface.base`. Before, only themes and their overlays were measured. Test: `src/core/theme/nodeOverrides.test.ts`.
- **Fix: a theme's contrast warnings are reported once, at the overlay.** `validateTheme` no longer checks `theme.tokens` and `themes` when they are the copy of an `appThemes` theme the assembler made, so an assembled app lists each warning once instead of twice; `checkContrast` takes the state path to report under, and a mode overlay's warnings name it (`$.appThemes.{name}.overlays.dark.tokens.color.accent.base`) instead of `$.theme.tokens`. Test: `src/core/theme/appThemes.test.ts` "should report a contrast warning of the first theme once, at the overlay it comes from".
- **A content-sized row item is no container.** The layout sheet gives a row child with no `grow`, no `basis` and no `minWidth` `--layout-contain: normal`, so a column of texts beside a growing sibling is as wide as its words instead of 0 wide, one letter a line. Nothing inside it is a container either, so a container query there measures a container further out. Tests: `src/dom/layout/layoutSheet.test.ts`; stateui-components' panel-toolbar.browser.test.ts "should draw a column of texts beside a growing child of a row as wide as its words".
- **A wrapping row packs its lines to its align.** A row with `align` start, center or end also sets `align-content`, so the lines of a wrapping row (a grid of file icons) sit together instead of spreading over its height; stretch keeps lines filling the row. Test: `src/dom/layout/layoutSheet.test.ts`.
- **`hideBelow` and `showBelow` placements.** A child of a row, column or grid with `placement.hideBelow` (sm, md, lg, xl) is left out while its container is narrower than that breakpoint; `showBelow` shows it only below it (a filter column on a wide screen, a Filters button on a phone). Tests: `src/dom/layout/layoutSheet.test.ts` "should leave a … child out below its hideBelow width", `src/core/layout/layout.test.ts`.
- **Currency codes as placeholder formats.** `{price:USD}` writes a number as money in the language of `$.locale` (Intl currency style); any three upper-case letters are a format, and `isTextFormat` says whether a format is known. A lower-case code is still SUI-TEXT-PLACEHOLDER. Tests: `src/core/text/fill.test.ts`.
- **`shadowedTokens` names base writes a theme's own overlay hides.** Given a theme and the base token paths written, it returns each path the theme's own first-shipped overlay of a kind (light, default, full) also sets, with that overlay's name. Tests: `src/core/theme/appThemes.test.ts`.
- **SUI-STATE-PAINT names the transparent fill.** The message ends "a fill of nothing is transparent", for a drawing that wrote `fill: "none"`. Test: `src/core/validate/paint.test.ts`.
- **The core runtime gate is 292,500 bytes.** The changes above take `core` to 291,933 bytes gzipped (`runtime-bundle/build.ts`).
- **Model, texture and source assets.** `ASSET_TYPES` gains `model` (a `model/gltf-binary` media record `file`, `textures` from a GLB image uri to a texture asset, `bounds`, `clips`, `colliders` of shape box, sphere, capsule, convex or mesh, `source`), `texture` (an `image/png` or `image/jpeg` record with width and height) and `source` (a record of any type kept from an original package, with its `path` and lower-case `format`). Tests: `src/core/assets/assetParts.test.ts`.
- **A node naming a model asset is a model node.** Assembly expands `{ component: '<model asset>' }` to `{ component: 'model', '<-src': '$.runtime.assets.<name>.file', '<-textures': '$.runtime.assets.<name>.textures' }` with the node's own transform, and writes the model and its textures to `document.assets` (each with its `owner` from `PartSource.assetOwners`, the record without inlined bytes, a texture value the state path of its file). A node naming a texture, source, image, clip or icon asset is `SUI-USES-ASSET`; a missing texture `SUI-USES-MISSING`. Tests: `src/core/assemble/assemble.test.ts`.
- **Media windows over runtime assets.** The runtime protocol accepts a `mediaWindow` on `$.runtime.assets.<name>.<steps>.segments` and writes of its pieces (`assetMediaSteps`). Tests: `src/runtime/validate.test.ts`, `src/runtime/mediaUrl.test.ts`.
- **`decodePicture` and `pictureToImage` are removed.** Nothing called them. Breaking. Test: `src/dom/images/webp.browser.test.ts` now encodes canvas pixels with `encodeImage`.
- **The core runtime gate rises to 291,500 bytes**, for the core controls', fields' and overlays' new looks (290,501 bytes). Test: `runtime-bundle/build.test.ts`.
- **A refused `#name` target says why.** `SUI-ON-TARGET` adds whether no node has that key or `@id` (write it first, or in the same call), several do (give one an `@id`), or the one found has no such property. Test: `src/core/on/on.test.ts` ("should say which node a #name target found when it does not declare the property").
- **A refused choice value that names a switch says so, and an alias says what the component calls it.** `textRole: "muted"` on a text adds `"muted" is a property of its own: set muted: true`; `_label` on a button says `this button calls it _title` instead of "nearest". Test: `src/core/shape/shape.test.ts` ("should say a choice value that names a switch of the component is a property of its own").
- **Layout and link refusals say what to write instead.** `SUI-LAYOUT-FIELD` lists the fields the placement takes and the one a `colSpan`, `columnSpan`, `flexGrow` or `flexBasis` means; a refused `gap` says sm is the smallest and lg the largest (agents wrote xs and xl); a link to an item field that takes only a value (a toast message's `<-_text`) says so instead of naming `_text` as the nearest. Tests: `src/core/layout/layout.test.ts` ("should name the fields a placement takes and the one colSpan means, and the ends of a gap"), `src/core/shape/shape.test.ts` ("should say an item field takes a value, not a link, when a link names it").
- **Placeholders in a frame are not alike.** Fix: a screen whose root is only a component placed whole (a placeholder `ui_app_create` put in the frame) was read from the whole frame, so every placeholder after the first was warned `SUI-LAYOUT-ALIKE`. `validateAlikeScreens` passes over such a screen. Test: `src/core/validate/alike.test.ts` ("…and pass over placeholders in it").
- **An arrangement may set a menu's collapseBelow and overflow.** Beside `orientation`, an arrangement's write may name a node's `collapseBelow` or `overflow`, so a menu laid out as tabs can stay a row that scrolls on a phone instead of folding into a menu button. Test: `src/core/convention/patterns.test.ts` ("should write the orientation, collapseBelow and overflow an arrangement names, and refuse an orientation that is not a name").
- **A validator's refused options say the shape it takes.** `the options of validator "<name>" are not valid` now adds what each validator takes (`pattern` a regular expression as one string, `oneOf` a list of allowed values, `range` `{ min?, max? }`, …), since agents sent `pattern: { regex }` and a `oneOf` object. Test: `src/core/models/model.test.ts`.
- **Shells can frame screens, and a framed screen is told apart by its content.** A pattern may name `frame: { content, menu? }`, two of its slots (`readPattern` refuses a name that is no slot), and a composed part may hold `frame: { content, menu? }`, the paths in its tree where a screen's content and the menu's items go (`PatternFrame`, `ComposedFrame`, docs/design/framed-screens.md). `contentKeys` follows a screen root's overrides (children entries with no component) to its own content, and `SUI-LAYOUT-ALIKE` reads a framed screen's signature from there, so screens in one frame are not all alike. Tests: `patterns.test.ts` ("should read a frame naming the content and menu slots"), `alike.test.ts` ("should read a framed screen from its content").
- **A page's kept values are its own.** `pageBrowser` takes a `scope`, the page's name, and keeps each value under `stateui.kept.<scope>.<key>`, so one page of an origin reads none another kept; `createRuntime` passes its `kept` option. Breaking: values kept before are not read. Test: `src/dom/mount/requests.browser.test.ts` ("should keep a page's values under its scope, so another page of the origin reads none of them").
- **A pattern's field lists skip the fields already shown.** A `fields` param left out takes the model's fields that an earlier `field` param of the same dataset (a card's title or subtitle) or an earlier `fields` param written in the chosen arrangement (a band of key fields) does not show, and all of them when none are left. A card no longer lists its title's field among its terms. Covered by `src/core/convention/patterns.test.ts` ("should start a later fields param after the fields an earlier one shows, unless the arrangement leaves that one out", and the board and row-link tests).
- **The editor's views read the app's document from `/document`.** `viewReads.ts` holds `codeParts` and `codePart` (the Code pane's list and a part with its Expanded), `logicInfo` (the Logic view's units, handlers and screens) and `editorCodeFor`, which gathers the stored themes, modules and models (with their bases) an app uses, each at its revision, into `EditorSource.code`. Test: `src/core/document/viewReads.test.ts`.
- **An arrangement may set a node's orientation.** Beside a `layout` or `placement` object, an arrangement's write may be a node's `orientation` as a name, so a side menu can run as a row of tabs (`'children.body.children.menu.orientation': 'horizontal'`); an orientation that is not a name is refused. Covered by `src/core/convention/patterns.test.ts` ("should write an orientation an arrangement names, and refuse one that is not a name").
- **Screens laid out alike are warned about, and an arrangement may leave out a slot.** `screenSignature` reduces a screen to its components and layout types three levels deep. The `alike` document validator warns (`SUI-LAYOUT-ALIKE`, at the later screen) when two screens of one app share a signature of six nodes or more, so an agent asks whether they are meant to look alike. An arrangement that leaves out a node now leaves out the slots inside it too: `applyPattern` lists only the slots of the tree it lays out, and `checkPattern` no longer refuses it. The core runtime gate is 284,500 bytes. Tests: `validate/alike.test.ts`, `patterns.test.ts` ("should leave out the slots of a node an arrangement leaves out, and keep the others at their paths").
- **A pattern offers arrangements and choice params.** A pattern may hold `arrangements`, two or more named layouts of its tree, each `{ summary, purposes, writes }`: a write replaces a node's `layout` or `placement`, or leaves a node out with `null`. It never sets a placement's `order`, `col` or `row`, nor a `region` layout, so children are drawn in the order a keyboard reaches them, and every slot keeps its path. `applyPattern` takes the arrangement's name as its fourth argument and lays out the first when none is named; an unknown name is a `SUI-PATTERN-PARAM` naming the ones there are. A param of the new type `choice` names one of its `options`, each a set of values written at tree paths (a header drawn plain, as a band or in display type). `checkPattern` checks the tree under each arrangement and each option. Tests: `patterns.test.ts` ("pattern arrangements", "choice params").
- **Pill corners give a box of several lines the large radius.** The shared sheet's `corners` `pill` also sets `--corner-radius-box` to `--ui-radius-lg` (initial otherwise), which an alert, card, panel, menu or other tall box uses before `--corner-radius`, so a theme or presentation that sets pill corners no longer rounds those boxes into stadiums. Test: `sharedSheet.test.ts` ("should give a box of several lines the large radius for pill corners, and no box radius otherwise").
- **Each colour family has a text colour that reads on its soft fill and the page.** The tones and categorical colours gain `text` (`color.<tone>.text`, `--ui-color-<tone>-text`), drawn by the shared sheet as `--tone-text`. The defaults and the light, dark and contrast modes set it from the family's own hue, the nearest palette step that reaches 4.5:1. A theme that sets a family's `base` and not its `text` takes the base as its text (`mergeOverDefaults`). `checkContrast` warns when a family's text falls below 4.5:1 on its soft fill or the page. The core runtime gate is 283,500 bytes. Tests: `theme.test.ts` ("should take a tone's base as its text when a theme sets the base alone, and warn when that text does not read on its soft fill or the page", "should keep the text a theme sets beside its base"), `dataColors.test.ts`, `overlays.test.ts`, `build.test.ts` (golden).
- **A field may be underlined, and a shared elevation is refused.** `variant` gains `underline` (a rule under the field, for open forms where a ghost field shows nothing to say where it is). `NOT_SHARED` in `core/theme/presentation.ts` lists the presentation settings set for each component only: a shared `elevation`, in a theme or a node's presentation, is refused (`SUI-THEME-PRESENTATION`), as it would lift every layout panel and reach menus and modals; a card takes it instead. Breaking. Tests: `presentation.test.ts` ("should refuse a shared elevation, in a theme and in a node presentation, which a component setting gives instead"), `articulation.test.ts`.
- **Logic may watch and set the app's look and language.** A trigger or a command's target may be `$.theme.active`
  (the overlays and theme in use) or `$.locale`, as a picker linked to them sets them, and the browser's logic hears
  their changes (`dom/mount/logic.ts`); the theme's tokens stay out of reach (`SUI-LOGIC-PATH`). Tests:
  `core/logic/logic.test.ts`; e2e `home.spec.ts`, `profile.spec.ts`.
- **The `address` browser effect loads the page again.** A request with `reload: true` reloads the page
  (`dom/mount/requests.ts`), as a page whose texts the server writes needs for a new language. Covered by the e2e
  `profile.spec.ts`.

- **The core gate is 281,000 bytes.** The core components' themed presentation properties take the core package to
  280,139 bytes gzipped. Test: `runtime-bundle/build.ts` (the gate).
- **The inspector reads what a theme gives a node.** `nodeInfo` holds `themed`: each look property the node leaves
  unset, with its chosen value and where it comes from (`ancestor`, `narrow`, `theme`, `suggested`, `default`),
  under the app's start theme; `propertiesView` gives such a shape the chosen value as its default and `chosenFrom`.
  `chooseThemedFrom`, `nodeDefaults`, `nodeThemedChoices` and `startPresentation` are exported from `/core`. Test:
  `src/core/theme/presentation.test.ts` ("should read each themed value a node leaves unset with where it comes from").
- **A presentation's shared defaults reach any themed property.** `defaultsProblems` accepts in `shared` every
  property some component marks `themed`, not only the shared articulation names. Test:
  `src/core/theme/presentation.test.ts`.
- **A component's corners are its own.** Fix: a `pill` or `square` node passed `--corner-radius` to every component
  inside it; each host now starts it unset. Test: `src/build/build.test.ts` (golden).
- **`iconStyle` is a shared articulation property.** `outline|filled`; the shared sheet sets `--icon-style` and shows
  an icon's filled form under `filled`. Test: `src/core/articulation/articulation.test.ts`.
- **Text roles take a case and a tracking, and labels an emphasis weight.** `text.<role>.case` (the new token type
  `textCase`: none, uppercase, lowercase, capitalize), `text.<role>.tracking` (em), `text.label.emphasis` and
  `font.weight.emphasis` (600); the shared sheet passes case and tracking as `--text-case` and `--text-tracking`.
  Test: `src/core/theme/theme.test.ts` ("should give each text role family, size, weight, leading, case and
  tracking"), `src/build/build.test.ts` (golden).
- **An embedding app reaches the working values of the app inside.** A runtime's `write` and `change` messages take
  `$.work` paths (`runtime/validate.ts`), which a host never syncs. A value written below a branch the app holds none
  of yet is written with the objects that lead to it (`setWithParents`, `core/state/setWithParents.ts`), in the
  runtime's writes to `$.work` and in `answer.ts`'s `write`, since a store writes nothing below a missing parent. Tests:
  `core/state/setWithParents.test.ts`, `runtime/validate.test.ts`, `dom/embed/answer.browser.test.ts`.
- **The logic starts each working value an object lacks.** Where the state already holds part of an object of working
  values (an embedding app wrote one first), `start` writes each value it lacks, not none. Test:
  `core/logic/logic.test.ts`.
- **An unset themed property that applies only sometimes is no longer reported as unused.** Fix: a node holds no
  default for a themed property, so `SUI-STATE-UNUSED` took a button's unset or linked `iconPosition` for a value set
  while it has no `icon`. A missing value now counts as the default. Test: statenet's `src/edge/http/linkSweep.test.ts`.
- **The inspector's sections write only what changed and keep typed text only where it is the node's own.** Fix: a
  layout setting left as it is writes nothing (`layoutSection`); `keepTyped` is on the node's own Text field and not
  on its translations, so a refused translation shows the app's text again; a list needs `selectable` single or none
  to count as one (`propertiesSection`). Tests: `layoutSection.test.ts`, `propertiesSection.test.ts`.
- **A press another window made runs no browser rule here.** Fix: in a Full-mode app the browser logic looked up every
  synced change, so a value a node marks `@transient` (a button's `pressed`) ran the browser rules again when another
  window of the same person pressed, or when the page connected and the authority sent the press it still held: a
  page loaded again after a save saved a second, empty record. Synced writes at those paths are now skipped; the
  window that presses, and the server's units, still run on it. Test: `dom/mount/logic.browser.test.ts` ("should
  skip a synced change at a path a node marks transient in Full mode, and run one made here").
- **Logic follows a language switch.** Fix: the browser logic skipped the writes a language switch makes (origin
  `locale`), so a compute that reads its words from a text (`#frW_shownIn._text`) kept the base language's after the
  page switched, and Magnetic's German editor said "Shown in Deutsch". Those writes to a text (a content key, `_`) are
  now looked up as changes that are not explicit; they still never sync, and the other paths such a switch reports are
  not looked up. `LOCALE_ORIGIN` moved to `dom/locale/origin.ts`, which imports nothing. Test:
  `dom/mount/logic.browser.test.ts` ("should run a compute that reads a text when a language switch writes it").
- **An app event may be as large as a load.** Fix: an `event` message was capped at 64 KiB, so the runtime dropped
  the host's `message.live` for an app whose document is larger (the editor's is about 400 KiB), and an editor editing
  the editor never showed its screens. An `event` now takes `MAX_LOAD_BYTES`; `command`, `raised` and `error` keep
  64 KiB. Test: `runtime/validate.test.ts`.
- **Themes set how components are presented: the `presentation` facet.** A presentation facet, or a theme, holds
  `shared`, `components` and `narrow` defaults of the properties a shape marks `themed` (a reflected enum or boolean;
  every shared articulation property except `tone`, `category` and `textRole`). `nodeOnly` lists values only a node may
  choose, `subtree` passes a node's own value to its subtree (a form's `titlePosition`), and a node's `presentation`
  sets defaults for its subtree. A node that leaves a themed property unset shows the nearest ancestor's default, the
  theme's narrow default below the `sm` width (`$.theme.narrow`), its component and shared defaults, then the shape's;
  themed defaults are no longer written into node state. Problems are `SUI-THEME-PRESENTATION`. Breaking: a node's
  state holds no default for a themed property. Tests: `src/core/theme/presentation.test.ts`.
- **A library part's look values are suggestions below the theme.** A composed component's tree is split when it is
  expanded, and `suggestThemed` splits a pattern's tree: each themed value moves into its node's `suggested`, chosen
  after the theme and before the shape's default. A part keeps a value as the node's by listing its path in `fixed`
  (composed files, owner components and patterns). `presentation` and `suggested` are reserved node keys. Tests:
  `src/core/theme/presentation.test.ts`, `src/core/convention/patterns.test.ts`.
- **The logic's working values: `$.work`.** A logic document's `work` names the values the logic keeps while it
  works (a request about to be sent, an answer, a held value), each with the value it starts with; they live at
  `$.work.<name>`, beside `$.data`, which keeps only data. The engine writes each at start where the state has
  none, `logicFor` gives both sides the working values, `$.work` is a root logic may watch and write
  (`SUI-LOGIC-PATH`), and a mounted app's state starts with `work: {}`. A name that is not a word is refused.
  It never syncs: each side keeps its own. Tests: `logic.test.ts` (working values), `runs.test.ts`.
- **A mounted app's logic hears its working values.** Fix: the mount watched `$.app`, `$.data` and `$.raised` only,
  so a rule, machine or compute triggered by a `$.work` path never ran in the page. Covered by
  `src/dom/mount/logic.browser.test.ts` ("should run a compute and a rule on a change of a working value").
- **Browser effects run in the browser and need the window.** Fix: a browser effect without `runs` went to the server
  side of a Full-mode app; a runtime for an app that is not the page got the window's adapters in a frame; `icons`
  outside a runtime and any unknown kind fell into `kept`; `back: true` answered the address before it moved and now
  answers `null` (`address.moved` follows). Tests: `runs.test.ts`, `requests.browser.test.ts`.
- **An `icons` browser effect.** `BROWSER_EFFECTS` gains `icons`: the runtime's window adapter adds the request's
  `icons` (path data `d` by name) to `$.runtime.icons` and answers `true`; a map that is not one is refused. The
  editor's own icons arrive through it. Test: magnetic's `test/systemSeed.test.ts` (the seed's effect validates).

- **A `live` browser effect.** `BROWSER_EFFECTS` gains `live`: the engine hands the request to the page's
  `LiveAdapter` (`RuntimeOptions.live`, passed on by `pageBrowser(host, live)`) and answers what it answers; without
  an adapter it fails. An editor asks the live app it shows through it. Covered by `src/core/logic/browserEffect.test.ts`.
- **The core gate makes room for a panel's `measure` and the theme's presentation.** `CORE_GZIP_LIMIT` is 274,000
  bytes (core measured 273,410).
  Covered by the runtime bundle's build.

- **Logic reads and moves the page's address.** The browser effect `address` answers the page's address
  (`PageAddress`: path, query, hash and the value its history entry holds) after moving it as asked: `go` replaces it
  with a "/…" path of the page's own origin, with `push: true` adds an entry holding `entry`, and `back: true` goes
  back. A page-mounted app hears Back and Forward as the new app event `address.moved`. Covered by `requests.browser.test.ts`.
- **An outer app hears the presses an inner app does not bind.** A key press or release made in an app mounted inside
  another, which the inner app ran no binding for, now comes to the outer app as a press with nothing of it focused
  (its screen's root, then the app node); before, the outer app ignored it. A binding's `$event` is now
  `{ key, typing }`: `typing` is true when the press was made in a text field. Covered by `keys.browser.test.ts` and
  `dispatcher.browser.test.ts`.
- **A request effect may be a streaming read.** `stream: true` on a `GET` request effect with a `value` reads the
  route's `text/event-stream`: each JSON object heard joins the list at `value` with `seq` (rising over the effect's
  later calls) and `at`, the last `MAX_STREAM_EVENTS` (100) kept; the status stays `loading` while it is open and is
  `ready` once the route ends it, and the events of a replaced call are dropped. The request adapter takes a third
  argument, `heard`, and `fetchRequests` reads the stream (`readEvents`), answering a refusal as JSON. Covered by
  `src/core/logic/request.test.ts` and `src/dom/mount/requests.test.ts`.
- **Browser effects: the clipboard and values kept in this browser.** A logic effect with `browser: "clipboard"` writes
  its request's `text` to the clipboard; `browser: "kept"` keeps a value by key in the browser's storage or reads it
  back. The engine asks the host's new `browser` adapter; `mountApp` gives `pageBrowser` of the window by default, an
  embedded app none. They run in the browser only and take no route, function, records or cache. Tests:
  `src/core/logic/browserEffect.test.ts`.
- **`navigate` opens a page of the origin in a new tab with `tab: true`.** Through the host's new `open`
  (`MountOptions.open`, `pageOpen`). A `tab` on a screen target fails. Test: `src/core/logic/browserEffect.test.ts`.
- **`RuntimeOptions.window` replaces `leave`.** An in-page runtime for the app that is the page itself gets the
  window's `leave`, `open` and `browser` adapters; `StateuiPage.createRuntime` takes `window`. Breaking.
- **An `on` command's value may be the event's payload.** `'$event'` is the payload of the event the handler
  answers, `'$event.<path>'` a value inside it, also inside an object or list; a textarea's `send` hands its text and a
  chip list's `remove` the chip's key this way. Test in `src/dom/on/commands.test.ts`.
- **The logic's vocabulary is in the runtime's `core`.** `LOGIC_COMMANDS`, `LOGIC_COMMAND_KEYS`,
  `LOGIC_COMMAND_SHAPES` and `LOGIC_FUNCTION_NAMES` move to `src/core/logicVocabulary.ts`, which holds no engine
  code, so the runtime bundle builds again with the editor's logic forms in it.
  Fix: `build:runtime-bundle` failed since the editor's side panel imported them. Test in
  `src/core/logicVocabulary.test.ts`.
- **An `on` command whose value holds a template is refused (`SUI-ON-TEMPLATE`).** An `on` entry writes its value as
  given, so `{{ nowMs() }}` landed as its text; the check names the command and says to compute the value in a rule.
  Test in `src/core/on/on.test.ts`.
- **An embedded app takes writes.** `EmbeddedApp.write(writes)` writes `{ path, value }` values into the state of an
  app `answerAppRequests` mounted, as changes its logic hears; a host that attaches apps itself may give it too. Test:
  `src/dom/embed/answer.browser.test.ts` ("should write values into the mounted app's state").
- **Assets are a part kind.** Breaking. `assets` (tree key `asset`) replaces `icons`: a flat body `{ type, taxonomy,
  title?, summary?, tags?, purposes?, … }` whose `type` is one of `ASSET_TYPES` (icon, shape, prop, image, clip) and whose
  `taxonomy` is a code under one of `ASSET_TAXONOMY_ROOTS`, checked by `assetPartProblems` (a prop's `rig` and `sockets` as a
  composed component's; `IconPart` and
  `iconPartProblems` are gone). Assembly expands a shape or a prop a node names as its `component`, puts icons in the
  document's `icons` and images and clips in its new `assets`, which `mountApp` places at `$.runtime.assets.<name>`.
  Tests: `src/core/assets/assetParts.test.ts`, `src/core/assemble/assemble.test.ts`, `src/core/blueprint/blueprint.test.ts`,
  `src/core/models/bundle.test.ts`, `src/core/versions/versioned.test.ts`.
- **Archetypes.** `ARCHETYPES` (app, deck, document, workbook, diagram, game2d, model3d, game3d) is what an app is
  built as; an app blueprint takes `archetype` and refuses an unknown one. `ARCHETYPE_OWNS` names the components and
  part-name prefixes each archetype owns, and `componentFits`, `nameFits` and `rankByArchetype` rank what fits first
  without leaving anything out (`any` fits everything). Test: `src/core/archetype/archetypes.test.ts`.
- **Shape and layout errors name their fix.** An unknown property says the nearest names or, with none near, the
  properties the component takes; a value that does not fit says what the property takes (its values, type or range);
  a `$.`, `$row` or `$item` string in a property says to link it with `<-`. `SUI-LAYOUT-VALUE` and
  `SUI-LAYOUT-PLACEMENT` end "; it takes …". The aliases radius, rounded and borderRadius name `corners`, path, url and
  image name `src`, and alt, text, title, label, placeholder and caption name their `_` content property. Tests:
  `src/core/shape/shape.test.ts`, `src/core/layout/layout.test.ts`.
- **The events section shows a Set to typed on its line while its write is made.** Fix: the section drawn again (its intent let go of, a part read back) took a typed text or number back to the part's value, and the field then wrote that, so "Ada" typed was saved as "a". `eventsView` takes the intent and shows a pick of B on its line. A Set to value of another kind than its place takes writes nothing (text on a yes or no place was written as false). The core runtime package's gzip gate is 267,600 bytes, for `keepTyped`. `eventsSection.test.ts`.
- **The events section lets go of an action being made once it is written.** Fix: the draft was kept until the event
  had more actions than when it started, so an Undo of the write drew the empty line again. Test:
  `src/core/document/eventsSection.test.ts`.
- **An expression that does not compile is said under its field.** `expressionWords` compiles the expression as the
  rule would and gives `expressionUnreadable` (a new word of the properties section) when it does not, such as one
  ending in an operator; only the server refused it before. Test: `src/core/document/propertiesSection.test.ts`.
- **"Show data in…" options are keyed by property.** Breaking: `PropertiesView.linkOptions` is a map of `{ _label }`
  by property name, as the section's other choices are. Fix: an array of the same length kept the labels of the part
  selected before, since a select repeats its options by key. Test: `src/core/document/propertiesSection.test.ts`.
- **`SUI-LAYOUT-UNSUPPORTED` says what to do.** The message adds that the component arranges its own children: remove
  the layout, or put the children in a panel with that layout. Test: `src/core/layout/layout.test.ts`.
- **A composed part names the one app that may use it.** `ComposedPart.app` (docs/design/components-view.md).
- **`makeComponent` turns a part into an owner component and the node that uses it.** The tree keeps the part's
  content; its placement, name, links, events, inner names and `{{ }}` texts move to the node as overrides, and the
  overridden paths and texts are exposed. `makeable` refuses a root; `componentMakeRequest` builds the editor's
  request. Test: `src/core/document/makeComponent.test.ts`.
- **The conversion fixtures' panel has no header properties.** The fixture library's panel shape has no properties and
  its text shape shares `textRole`, as the catalog's do now. Test: `src/core/convert` tests.
- **A link may not read another node's settings: `SUI-LINK-SETTING`.** Breaking. A node reference that resolves to a
  stored property its component does not write (no `writtenOn`, not `written`) is refused; a link reads `$.data`,
  `$row`, the app's paths, or what a component writes as it is used (an exposed runtime property, a written stored one).
  Settings change through logic and events. The scope's part properties carry `written`, and the Link chooser's parts
  group offers only those. The properties section no longer draws a link button beside a text's field and gives the
  Data tab's Show data `links`, `linkOptions`, `linkChosen` and `linksHidden`; the word `showDataIn` replaces
  `link`. Tests: `links/references.test.ts`, `validate/validate.test.ts`, `document/propertiesSection.test.ts`.
- **A text's translations open from a button, which can add a language.** The properties section draws each text
  (a name starting with exactly one `_`, `isTextName`) with a "Translations ({count})" button that opens a popover beside it with a
  field per language and "Add a language", which draws an empty field for a language of `TRANSLATION_LANGUAGES`
  (`/core`). The held state gains `translating` and `adding`; the intents are `{ translations, open }` (the popover's open and close) and
  `{ addLanguage, value }`. Words `showTranslations`, `addLanguage`, `noTranslations` replace `translations`.
  Breaking. Test: `src/core/document/propertiesSection.test.ts`.
- **A property names the events that write it (`writtenOn`), and the Style tab reads a node's token overrides.**
  Breaking: `"state": true` is replaced by `"writtenOn": [events]`; the build refuses an event the component lacks,
  an empty list, or `writtenOn` with `runtime`, `written` or a nested property. The inspector groups are `values`
  (written-on properties), text, settings, options, look, motion, wording, `style`. `styleLines` and `withStyle`
  (`/document`) give each component token its own value and the theme's tokens one step from its default, and set or
  clear one in a node's theme; the editor library carries each component's `tokens`. Tests:
  `src/core/document/styleSection.test.ts`, `src/core/document/reads.test.ts`.
- **A document may be 16 MiB, its data 12 MiB and a `load` 24 MiB.** `MAX_DOCUMENT_BYTES` went from 4 MiB to
  16 MiB, `MAX_DATA_BYTES` from 3 MiB to 12 MiB and `MAX_LOAD_BYTES` from 3 MiB to 24 MiB, so an app over large shared
  datasets (the business catalog's diagram, 6 MB) loads. Test: `src/core/limits.test.ts`.
- **The logic engine reads each value once per turn, and the runtime observes each watched node once.** A mounted
  app's logic copies a read from the store's stored value where no alias lies below it (`peek`) and shares it until the
  logic writes, a change reaches it or the turn ends; the runtime observes only nodes not observed yet, so watching
  goes quiet. Selecting a node in the editor went from about 600 ms to about 150 ms. Test:
  `src/runtime/startRuntime.browser.test.ts`, "should go quiet once the watched nodes are observed, observing none
  again while nothing changes".
- **Property shapes say when they apply and what they are: `appliesWhen`, `state`, `part`, `wording`, `written`.**
  `appliesWhen` is one condition or a list on another property of the component (`equals`, `notEquals`, `oneOf`,
  `set`), read by `propertyApplies` and `waitsFor` (`core/shape/condition.ts`, exported from `/core` and `/document`);
  a linked property's condition holds, and a condition on a property that does not apply fails. The build checks each
  condition (the property exists, the value fits, no cycle) and the markers' combinations. `ui_validate` warns with
  `SUI-STATE-UNUSED` when a node sets a property to other than its default where it does not apply. The inspector
  groups start with State and end with Wording. The core runtime gate is 267 400 bytes. Test:
  `src/core/shape/condition.test.ts`.
- **Pattern params name fields of a model: `field`, `fields` and `codes`.** A param names with `of` the param it reads
  its model from; `pick` chooses the field a model gives (`label`, `text`, `date`, `end`, `code`, `number`, `parent`; on
  `fields` only `number`), `rows` the paths written as `$row.<field>`, `count` how many fields, and `each` the entry
  written per field or code with `{field}`, `{label}`, `{code}` and `"{options}"`. `applyPattern(pattern, values, models)`
  fills a param left out from the model and refuses a field the model does not have (`SUI-PATTERN-PARAM`). Test:
  `src/core/convention/patterns.test.ts`.
- **A theme message sets the active theme, a null request is none, and command values read rows at any depth.** A
  runtime message of the theme kind sets `$.theme.active.theme`. A request effect whose request is `null` makes no
  call, as an absent one; a request the route cannot take fails its effect and the queue goes on. A command's `value`
  that is an object or a list reads `$row` fields inside it. A page loads the packages of the component functions its
  logic runs (`functionComponents`), though it draws none of them. Tests: `request.test.ts`, `packages.test.ts`.
- **The write effects keep an Undo history.** A `LogicRevision` with `history` (a state path) and `step` (a request
  field) makes a write whose request carries the step a step of `{ undo, redo, replayed }` (at most
  `MAX_HISTORY_STEPS`, 20); the step field is not sent. Writing `undo` or `redo` at `<history>.run` replays the
  step's writes, each an effect and its request, and moves it to the other stack; a refused write, a write without a
  step or a revision the history did not make empties both. `read` refuses `history` without `step`. The core
  runtime package's gate is 265,600 bytes. Test: `request.test.ts` ("should … history …").
- **A shape can say it takes children it arranges itself.** `takesChildren: true` in a state file marks a component
  that draws the nodes of its `children` with no `layout` (a toolbar, tabs); the catalog entry's `takesChildren` is
  true for it and for one with `childComponents`, so an editor can offer to add to it. Test: `catalog.test.ts`
  ("should say a component takes children …").
- **The catalog lists the shared shape partials' properties.** `catalog.json`'s `partials` names each partial's
  properties, so a reader can tell the properties a component merged from `paint`, `transform` or `motion` from its
  own. Test: `build.test.ts` ("should merge the shared shape partials …").
- **The core runtime package's gate rises to 263,400 bytes.** The panel's `stow` brings `core` to 263,286 bytes
  gzipped (`runtime-bundle/build.ts`, `CORE_GZIP_LIMIT`). Covered by the bundle build.
- **`sum` multiplies two fields.** `sum(map, field, times)` adds each record's `field` times its `times` field, such as a
  cart's price times its quantity. Test: `src/core/logic/logic.test.ts`.
- **A document may hold 20000 nodes.** `MAX_NODES` in `src/core/limits.ts` rises from 10000, so the shapes
  showcase board, 1091 composed shape trees and its own drawing, validates. Test: `src/core/limits.test.ts`.
- **A large document validates and mounts in linear time.** `extractLinks` resolves every `#name` link against an
  index of the tree's ids built once per root (`namedNodes`, a new `named` argument of `resolveTarget`) instead of
  walking the whole tree for each link. Validation resolves each composed tree once and hands the results to the
  layout, theme and paint validators (`DocumentValidationContext.composed`); its composed loop skips the name check
  the app node already made (`ResolveOptions.checkNames`). `resolveNode` builds a shape's defaults once, and `setOwn`
  defines a property only for `__proto__`. The shape showcase (841 composed shapes, about 8,600 nodes) mounted in
  12.7 s in Chromium and now mounts in 1.2 s; its validation in Node fell from 4.6 s to 0.7 s. Fix. Tests:
  `src/core/on/ids.test.ts` ("should resolve many #name links in a large tree…", "should find the nodes of an id from
  its index…"), `src/core/resolve/resolveNode.test.ts` ("should give every node its own copy of its shape's
  defaults", "should leave the composed names unchecked when checkNames is false", "should copy a __proto__ key…").
- **A node written again takes the runtime properties it sets.** `writeNode` gives a node the runtime value its
  component held only where the new node does not set that property itself: a field written again with its `error` got
  back the empty one it held, so the inspector's expression check showed nothing. The core package's gzip gate is
  263,200 bytes. Fix. Test: stateui-components' `test/molecules/text-field.browser.test.ts`, "should take the error a
  host writes with the node again over the empty one the field held".
- **The host may write what the person may write.** `$.runtime.access` (`{ write: [pattern, ...] }`, path patterns
  in the app's names) joins `$.runtime.sync` and `$.runtime.requests` as a path a host `write` reaches; it never syncs.
  Covered by `src/runtime/validate.test.ts`.
- **A node written again keeps its components' runtime properties.** `writeNode` gives each node at the same path
  with the same component the runtime properties it held (`peek`, links left out) in place of their defaults. The
  elements and controllers of such a node live on and wrote those values once: a table edited in the editor, or linked
  to a dataset, lost its `body` (the record list and its row template) and showed no rows until the page loaded again.
  Fix. Test: stateui-components' `test/composites/table.browser.test.ts` "should keep its rows when a host writes its
  node again".
- **A link may target the active theme, its overlay names and the language.** `$.theme.active.theme`, `.mode`, `.brand`, `.motion` and `$.locale` are link targets, so a select or segmented linked to one (`"<-value": "$.theme.active.theme"`) shows the active theme from the start and a pick switches it, with no `on` entry. Any other path in `$.theme` is still `SUI-LINK-TARGET`. Test: `src/core/links/links.test.ts`, "should accept the active theme, its overlay names and the language as targets, and nothing else in $.theme".
- **An app document holds up to 10000 nodes, and an assembled document carries no `exposes`.** `MAX_NODES` is 10000 (was 2000), so one app can draw every shape of the shapes org. `assembleApp` puts an owner component's bare tree in `composed`, without its `exposes` descriptions, which are checked when the part is written and which nothing at run time reads; a board of 841 shapes went from 3.8 MB to 1.9 MB, under the runtime's 3 MiB `load` message. Breaking. Covered by `limits.test.ts` and `assemble.test.ts`.
- **The colour switch and pattern lists for drawings.** `DRAW_COLORS` (`theme`, `own`) and `DRAW_PATTERNS` (`none`, `dots`, `stripes`, `checks`, `grid`), with the `DrawPattern` type, from the core and runtime indexes. Covered by stateui-2d `effects.test.ts`.
- **Depth, effects and shading for drawings.** The theme's `diagram` group adds `depth` (`gloss`, `shade`, `shadow`, `glow`; gloss and shade transparent by default, so shapes stay flat), which a diagram facet may give literal colours. `DIAGRAM_PAINTS` holds the built-in `diagramDepth` paint every drawing has, which the paint check accepts; `DRAW_EFFECTS` (`none`, `shadow`, `lift`, `glow`) and `DRAW_SHADINGS` (`none`, `depth`) are the closed lists of the new shape properties. The runtime core's gzip gate rises to 263,000 bytes. Tests: `src/core/theme/diagram.test.ts`, `src/build/build.test.ts`.
- **A component names its icon.** A shape's `icon` is a name of the icon set (`^[a-z0-9][a-z0-9-]*$`); any other value reports SUI-BUILD-SHAPE. The catalog carries it in its entries and search keys, so the editor's Blocks modal shows each component's icon on its card. Test: `src/core/shape/shape.test.ts`.
- **Second and third tones in the diagram slots.** `DIAGRAM_LEAVES` adds `fill2`, `stroke2`, `fill3` and `stroke3`: a shape's other parts and its details paint from them, so a duotone or tritone scheme colours the parts of one shape. The default tree sets each to the body's `fill` and `stroke`. Breaking: a `diagram` facet's slots carry seven leaves. Test: `src/core/theme/diagram.test.ts`.
- **`BASIC_FUNCTIONS` in the runtime core.** The pure functions of logic expressions (`size`, `sum`, `round`, `lower`, `random`, `now` and the rest, without the host ones) moved from `core/logic/values.ts` to `core/functions/basic.ts`, exported from `@punyts/stateui-app/core` with `seededRandom`, so a component can run expressions with them without the logic engine. `LOGIC_FUNCTIONS` is `BASIC_FUNCTIONS` and `HOST_FUNCTIONS`. Test: `src/core/logic/logic.test.ts`, the runtime bundle build (`npm run build:runtime-bundle`).
- **Larger documents, data and `matches` patterns.** `MAX_DOCUMENT_BYTES` is 4 MiB (one sync message) and
  `MAX_DATA_BYTES` 3 MiB, up from 1 MiB and 512 KiB. `matches(text, pattern)` takes a pattern of up to
  `MAX_MATCHES_PATTERN` (4000) characters, so a pattern built from data fits, and tests texts of up to
  `MAX_MATCHES_INPUT` (10000) characters; the `pattern` validator keeps `MAX_PATTERN_LENGTH` (200).
  `compileSafePattern` takes a `maxLength`. Test: `src/core/limits.test.ts`, `src/core/validate/validate.test.ts`, `src/core/logic/hostFunctions.test.ts`.
- **Secondary and tertiary colours, and categorical colours with fills.** The default tree and the mode overlays add
  `color.secondary` (violet) and `color.tertiary` (teal), each `base`, `soft` and `on`, and every
  `color.data.categorical.<n>` is now `{ base, soft, on }`. Breaking: a categorical colour's CSS property is
  `--ui-color-data-categorical-<n>-base`, and a theme that set `color.data.categorical.<n>` to a colour must set its
  `base`. The contrast report checks `on` on `base` and `text.base` on `soft` for every ranked, meaning and
  categorical colour. Test: `src/core/theme/dataColors.test.ts`, `theme.test.ts`, `overlays.test.ts`.
- **`tone` takes secondary and tertiary, and a toned component takes `category`.** `ARTICULATION_LISTS.tone` adds the two
  ranked colours; the new shared property `category` ("1" to "8") sets `--tone`, `--tone-soft` and `--tone-on` from a
  categorical colour, on the host and on `[data-category]` inside it, and wins over `tone`. Every shape that declares
  `tone` declares `category`. Test: `src/dom/articulation/sharedSheet.test.ts`, `src/core/shape/shared.test.ts`.
- **Forced colours reset categories.** The forced-colors block repeats `:host([category])` and `[data-category]`.
  Test: `src/dom/articulation/sharedSheet.test.ts`.
- **The `diagram` token group and facet kind.** `diagram.<slot>.fill|stroke|text` for the ten slots of
  `DIAGRAM_SLOTS` (`core/theme/diagram.ts`), mono by default; a `diagram` facet may only reference `color.*` roles
  (`SUI-THEME-FACET`, reason `roleOnly`). Test: `src/core/theme/diagram.test.ts`, `facets.test.ts`.
- **The core runtime package's gate is 262,000 bytes gzipped.** The shared sheet's two tones and eight categories, which
  every component's sheet carries, bring core to 261,302. Test: `npm run build:runtime-bundle`.
- **The core runtime package's gate is 256,500 bytes gzipped.** It was 256,000; the `flow` layout and `clear` in each
  layout component's sheet and the text's placeholder reads bring core to 256,038. Test: `npm run build:runtime-bundle`.
- **Layout `flow` and placement `clear`, so text runs around a floated figure.** A `flow` container is a
  `flow-root` of blocks one under another, with `gap` and `columns` (1–3, newspaper columns with a rule between); a
  child's `clear` (`start`, `end`, `both`) starts it below the floats before it. Tests:
  `src/core/layout/layout.test.ts`, `src/dom/layout/layoutSheet.test.ts`.
- **`#name` also names the nearest ancestor that is a `name` component.** A footer in any page of a document reads its
  own page as `#page.position`. The order is: an ancestor or the node itself by id, then an ancestor (never the node
  itself, which would link to itself) by component, then the one node of the tree with that id. Test:
  `src/core/links/references.test.ts`.
- **Fix: a pattern's slot that names its components takes a composed component whose root is one of them.** A
  document's composed pages (`universal.docs.letterPage`) were refused by the pattern check though an app took them
  (`acceptsComponent` in `src/core/validate/tree.ts`). Test: `src/core/convention/patterns.test.ts`.
- **Anchors are a shape property, checked by the `anchors` validator.** `anchorsProblem` moved from
  `convention/anchors.ts` to `shape/anchors.ts` and takes `[x, y]` or `[x, y, angle]`; `ComposedAnchors` is
  `ShapeAnchors`. Breaking: `ComposedPart.anchors` is removed, since a shape's anchors are now the `anchors` of its
  body group. Test: `src/core/shape/anchors.test.ts`.
- **The validator checks connectors.** `validateConnectors` (`validate/connectors.ts`, registered as `connectors`)
  reports a connector end written as a key path that names no shape of its drawing, or an anchor the shape lacks, as
  `SUI-STATE-CONNECT`, and warns for a draggable shape in a group with `arrange` (`SUI-STATE-ARRANGE`). Test:
  `src/core/validate/connectors.test.ts`.
- **The core runtime package's gate is 256,000 bytes gzipped.** It was 254,500; the connector validation and catalog
  entries take about 330 bytes. Test: `npm run build:runtime-bundle`.
- **The stored-media helpers are in `core`.** `IMAGE_FILE_TYPES`, `MEDIA_ERROR_CODES`, `mediaErrorCode`,
  `mediaIdentity` and the `StoredMedia` and `ReadStoredMedia` types moved here from stateui-components'
  `field/files.ts`, beside the media record, so stateui-2d reads media without the component library. Test:
  `src/core/media/stored.test.ts`.
- **Licensed under Apache-2.0 instead of MIT.** Apache-2.0 is as permissive as MIT and adds a patent grant. Releases
  before this one remain under MIT.
- **A property description may be 400 characters.** `MAX_DESCRIPTION_LENGTH` doubled from 200 (owner, 2026-12-10). Test: `src/core/shape/description.test.ts`.
- **A component may be a layout and declare placement fields of its own.** A shape may now have both `layout` and
  `placement` (`finishShape` refused it). A child of such a node takes a placement field from the parent's shape
  first, then from its layout type's fields, so a `slide` child takes `build` beside `span` of its grid layout.
  `src/core/layout/layout.test.ts` ("should take a placement field from the parent shape or else from its layout").
- **Packs sold and leased can be taken.** `mayTake(terms, take, held)` answers whether an owner may take a pack: a
  free pack always, a pack sold once held `sale`, a pack leased by link only while held `lease`. `readBundle` refuses a
  leased pack that names datasets (`SUI-BUNDLE-SHAPE`), since a dataset is always copied. Covered by
  `src/core/models/bundle.test.ts` ("sold and leased packs").
- **An instance replaces a record whole.** Breaking. `layValues` and `diffInstance` treat a media record or
  raster image (`isRecordValue`: an object with `segments` or `pixels` objects, or an `init`) as one value, so an
  instance's record never merges its segments or blocks into the definition's. Covered by
  `src/core/snapshot/instance.test.ts` ("records in instances").
- **Media records replace stream records.** Breaking. A file in state is a media record `{ type, codec, size,
  duration?, width?, height?, name?, init?, segments: { s0: { at, bytes } … }, live? }` (`src/core/media`): its bytes
  are base64url text, or the node's byte reference `{ "@bytes", size, prefix? }`. The `stream` shape validator is
  `media`; `core/streams`, `runtime/streams.ts` and `runtime/streamUrl.ts` are gone. Tests:
  `src/core/media/*.test.ts`, `src/core/shape/validators.test.ts`.
- **Components read media through segment windows and upload to /paths.** Breaking. `ui-media-window` opens a window
  over `<record>.segments` (`hooks.openMediaWindow(path, from, count)` gives `{ ready, move, close }`); the runtime
  sends the union of a path's windows to the host as `mediaWindow` (`mediaWindowClose` when the last closes) and the host
  writes each segment's text into the store, answering `mediaWindowed`. `ui-media-upload` uploads to a path
  (`hooks.upload`), `ui-media-url` gives the record's `/paths` URL with the grant (`load.paths` replaces
  `load.streams`). `streamRead`/`streamData` are gone; one `write` may be 4 MiB. Tests: `src/runtime/media.test.ts`,
  `src/runtime/mediaUrl.test.ts`, `src/runtime/validate.test.ts`, `src/dom/on/dispatcher.browser.test.ts`.
- **publishLive records a MediaStream into state as it plays.** `publishLive(writer, path, stream, { name, signal })`
  writes a live media record (`live: true`), its `init` once and then `segments.s<n>` each second, and on stop the
  `duration` and `live: false`; `done` gives the record. `startLiveRecord` and `liveMimeType` are the pure parts. It
  puts the runtime's core chunk about 700 bytes over its gzip gate. Test: `src/dom/media/live.test.ts`.
- **Bundles carry pack terms.** A bundle's `terms` is `{ licence, credit?, price? }`: `licence` is `free`, `sale`
  or `lease` (`PACK_LICENCES`), `credit` the attribution its sources ask for, and `price` (`{ amount, currency,
  period? }`, the amount a positive integer in the minor unit, the currency ISO 4217) is required for a sale or a lease
  and refused for a free pack; only a lease takes a `month` or `year` period. `isTakeable` is true for a free pack
  or a bundle without terms. A licence or price change is a minor release, a credit change a patch. New catalog code
  `SUI-BUNDLE-TERMS`. Tests: `src/core/models/bundle.test.ts` ("bundle terms"), `src/core/versions/versions.test.ts`.
- **A composed instance answers to the last segment of its name.** `#confirmDialog` finds an instance of the library
  part `universal.composed.confirmDialog` as it found the code component `confirmDialog` (`instanceId`), in targets
  and in the logic document index. Test: `src/core/on/instanceId.test.ts`.
- **The build no longer reads screen patterns.** Breaking. `buildLibrary` loses the `patternsDir` option, the catalog its
  `patterns` section, `emitCatalog` its third parameter and the error catalog `SUI-PATTERN-FILE`; the patterns are
  library parts. Test: `src/build/build.test.ts`.
- **Rig families, sockets and the material facet.** `RIG_FAMILIES` names six skeletons (biped 21 bones, quadruped
  25, bird 20, chain 12, hand 16, arm 7) with each bone's parent and rest direction; `rigSkinIssues` reports a missing
  bone, a wrong parent, a bone more than 20 degrees from its rest direction or an extra bone without the `x` prefix, and
  `rigClipIssues` a posed bone the family lacks. A composed component's `rig` and `sockets` (`socketsProblem`: at
  most 32 named `{ at, facing? }`) are part of `ComposedPart`; `validateApp` gives `SUI-RIG-BONES` for a skin of a
  rigged component and `SUI-RIG-CLIP` for a clip record that keys a bone its family lacks. The theme gains the facet
  `material` with `material.<name>.color|roughness|metalness` for 15 materials. Test: `src/core/shape/rigs.test.ts`.
- **Photos as lossy raster blocks.** A block value may be `webp:<base64url>`, a WebP of that block alone, beside
  `deflate` and the one-colour value; an image is lossy when any block is (`isLossyImage`). `encodeImage` and
  `encodeBlocks` take `lossy`: a lossy image's default block is 256 (`LOSSY_BLOCK_SIZE`), its quality 0.85, and it may
  be up to 4096 on the longer side (`MAX_LOSSY_RASTER_SIDE`); past 2048 a `deflate` block is `SUI-IMAGE-SIZE`. A block
  that does not shrink as WebP, or a platform with no WebP encoder, is deflated. `BlockCompressor` gains an optional
  `lossy` codec (`LossyBlockCodec`); the browser's `streamCompressor` carries `webpCodec` (`convertToBlob` to encode,
  `createImageBitmap` to decode). `decodePicture` makes JPEGs and pictures larger than 2048 lossy. Tests:
  `src/core/images/lossy.test.ts`, `src/dom/images/webp.browser.test.ts`, `src/dom/images/decode.browser.test.ts`.
- **A raster image may carry metadata beside its blocks.** `readRasterImage` reads `width`, `height`, `block`,
  `pixel` and `pixels` and leaves any other key (`title`, `alt`, `source`), so an image record is itself an image.
  Breaking: another key is no longer `SUI-IMAGE-SHAPE`. Tests: `src/core/images/images.test.ts`.
- **Icons are a part kind.** `PART_KINDS` has `icons` (seed key `icon`, versioned): an `IconPart` body `{ category?, tags?, outline, filled? }`, checked by `iconPartProblems`. `PartSource.icons` carries the owner's icon parts an app names, and `assembleApp` puts them in the document's `icons` without category, tags or release. Breaking: an app blueprint has no `icons` any more (`readBlueprint` refuses the key). An icon may have up to 32 paths (Tabler's largest has 21), and an app document up to 256 icons, the most a runtime message carries. Tests: `assemble.test.ts`, `blueprint.test.ts`, `versioned.test.ts`, `bundle.test.ts`.
- **overlaps and hits check meshes against each other in logic.** `overlaps(a, b)` is true when two nodes share
  volume, as boxes along the axes of the space they share: a mesh from its geometry as the 3D library draws it (a custom
  one from its vertices), a group from the meshes in it, each turned, scaled and moved by its `rotation`, `scale` and
  `position`; a point `[x, y, z]` or a box `{ at, size }` may stand on either side, and touching faces do not
  overlap. `hits(a, nodes)` gives the keys of a keyed map (or the indexes of a list) of at most `MAX_HIT_NODES` (64)
  nodes that overlap `a`. Both read nodes as state holds them, not where an animation draws them. Tests:
  `src/core/logic/overlap.test.ts`.
- **Math and a millisecond clock in logic expressions.** `sin`, `cos` and `atan2` take and give degrees (as a
  node's `rotation` does), `sqrt` gives a root, and each gives null for what is not a number. `nowMs()` is the clock
  in whole milliseconds since the epoch, from the Performance API, so the core needs neither DOM nor Node; a model or
  lens compute may not call it, as it may not call `now`. Test:
  `src/core/logic/hostFunctions.test.ts` ("math and the clock").
- **route reads obstacles from the scene and marks its jumps.** An obstacle may be a mesh node, sized from its primitive
  `geometry`, `position` and `scale` (a missing or unknown kind is a box, as drawn, and a box's circle reaches its
  corners), or a group sized from the meshes in it; other nodes are left out, so the `children` of a group can be
  passed as they are. Jumps that overlap are one jump. The key a jump leaves the floor at carries `event: "takeoff"`
  and the one it lands at `event: "land"`, which a keyframes animation raises as markers. Tests:
  `src/core/logic/route.test.ts` ("route past mesh nodes", "route past groups of meshes", "route jumps that overlap", the jump test).
- **Composed shapes have anchors.** `ComposedPart.anchors` names the points a line attaches to, `[x, y]` in the
  unscaled outline's units; `anchorsProblem` checks a map (key names, finite pairs, at most 32). Covered by
  `src/core/convention/anchors.test.ts`.
- **Fix: the runtime core script is back under its size gate.** The browser logic mount imported `SYNC_ORIGIN` from
  `@punyts/state-sync`, which put the whole sync client (Client, Holding, WriteToken, the IndexedDB store) in the runtime
  bundle's `core` script: 264.4 KB gzipped against a 252.5 KB gate. `src/dom/mount/logic.ts` now holds a copy of the
  constant and core is 243.0 KB again. Test: `src/dom/mount/logic.test.ts` (the copy equals state-sync's); the gate in
  `runtime-bundle/build.ts`.
- **Browser units of a Full-mode app run on changes synced from the server.** `startBrowserLogic` with a `side` now
  looks up sync writes (origin `sync`) as well as the store's own, not explicit, so a `runs: "browser"` rule can play a
  sound when a server machine reaches a state. A sync write of a whole top-level branch (the load at connect) starts
  nothing. Without a `side` (Standalone, Persisted) sync writes are still skipped. Test:
  `src/dom/mount/logic.browser.test.ts` ("should run a browser rule on a synced change in Full mode…").
- **Themes are composed of facets.** A theme part with `facet` (palette, typography, spacing, shape, elevation or
  motion) sets only its kind's token groups (`FACET_GROUPS`, `FACET_OVERLAYS`); a theme names facets in
  `facets: { <kind>: <name> }`. `resolveTheme` applies them in `FACET_KINDS` order under the theme's own tokens, merges
  overlays of one name, and keeps a token the theme sets itself over a facet's overlay. `assembleApp` resolves each
  listed theme, records its facets as used parts, and reports a missing facet on the theme; a facet listed in
  `uses.themes`, a facet out of its groups, or one of the wrong kind is the new `SUI-THEME-FACET`
  (docs/design/theme-facets.md). Test: `src/core/theme/facets.test.ts`.
- **A machine's `after` may be an expression.** `"after": "{{ … }}"` is read each time the machine enters `from`:
  below 0 is 0, and a value that is not a number or is over 24 hours leaves the timer unarmed; a failing expression
  fails the unit. A fixed number works as before. Test: `src/core/logic/logic.test.ts` ("should read an after
  expression each time its machine enters from").
- **`route(from, to, obstacles, options)` runs past obstacles.** A logic built-in: the way between two floor points
  past obstacles `{ at: [x, y, z], radius, height }` (a list or a keyed map, at most 64). One taller than `jump` (0.4)
  is gone around `clearance` (0.35) from its edge; a lower one is jumped, the keys rising over it to its height and
  `lift` (0.25) more. A target inside an obstacle ends at its edge. Gives `{ length, keys, jumps }`: keyframes keys a
  `step` (0.12) apart, at most 160, each facing the way it goes within 180 degrees of the one before. Test:
  `src/core/logic/route.test.ts`.
- **`heading(from, to)` turns a character to where it goes.** A logic built-in: the turn about y in degrees (-180 to 180,
  2 decimals) that points +z from one floor point toward another, y left out; the same point gives 0, and a point that
  is not `[x, y, z]` fails the call. Test: `src/core/logic/meshes.test.ts` ("heading").
- **`blend` puts its vertices on the smooth surface.** Fix: each surface-nets vertex is moved onto the surface by a few gradient steps (at most half a cell each), so a blended body is smooth rather than rippled. Test: `src/core/logic/meshes.test.ts` ("should melt two spheres", now within 0.002).
- **Texture coordinates, sculpting, noise, the smooth merge and skeletons for meshes**
  (docs/design/stateui-mesh-editor.md, V7). A `custom` geometry takes optional `uvs`, one `[u, v]` per vertex;
  `isPolyMesh` checks the count. `loft`, `revolve` and `customOf` give them: a ring repeats its first vertex at its end
  with u 1 (the seam), so these meshes have one more vertex per ring. Breaking. `mirror` copies uvs to the mirrored
  vertices; `combine` keeps them only when every input has them. New core `sculptDab(geometry, dab)` with
  `SCULPT_BRUSHES` (`raise`, `lower`, `smooth`, `pinch`) and `vertexNormals`, shared at seams. New logic functions:
  `sculpt(geometry, dab | dabs)` (up to `MAX_SCULPT_DABS`, 256), `displace(geometry, amount, scale?, seed?)` (seeded
  value noise along the normals), `blend(pieces, { smooth?, cell? })` (spheres, boxes and capsules melted together by a
  smooth minimum and surface nets, up to `MAX_BLEND_PIECES`, 64, coarsened to fit the `polyMesh` limits),
  `posedBones(skin, pose)` and `reach(skin, pose, chain, target, iterations?)` (inverse kinematics by cyclic coordinate
  descent). New `skin` and `pose` validators with `isSkin`, `isPose`, `BONE_NAME` and `MAX_SKIN_BONES` (32). Tests:
  `src/core/logic/meshes.test.ts` ("texture coordinates", "sculpt", "displace", "blend", "skeletons"),
  `src/core/geometry/sculpt.test.ts`, `src/core/shape/validators.test.ts` ("polyMesh uvs", "skin and pose").
- **loft turns its rings, generators take pieces, and scatter places copies on a surface**
  (docs/design/stateui-mesh-editor.md, V6). `loft` takes `up` (one `[x, y, z]` or one per point) and `twist` (degrees,
  one or one per point), so an oval can lie flat at one end and stand at the other. `loft` and `revolve` take a list
  or keyed map of their inputs and make one mesh of them, each piece with an optional `mirror` axis. New
  `scatter(geometry, count, seed?)` gives up to `MAX_SCATTER_POINTS` (2,000) seeded points `{ at, rotation }` on a
  custom geometry's surface, the rotation standing a copy's +y on the face. Tests: `src/core/logic/meshes.test.ts`
  ("loft up and twist", "pieces", "scatter").
- **Mesh generators as logic functions.** `loft`, `revolve`, `customOf`, `mirror` and `combine` make a `mesh`'s
  `custom` geometry from a few numbers: a tube along a path with a radius or `[width, height]` per point, a profile
  turned about y, a primitive made editable, a half made whole across a plane, several geometries as one. Any logic
  expression calls them by name (`"{{ loft($.data.dog.body) }}"` in a rule's `set`), so an agent shapes a mesh from
  parameters through `ui_state_set` with no page. Results keep the `polyMesh` limits; a bad input fails the rule
  naming the input. They run in the runtime's `logic` package; only the bare `mirror` is in `core`. `isPolyMesh` is
  exported. Tests: `src/core/logic/meshes.test.ts`, `src/core/logic/logic.test.ts`
  ("should build a mesh geometry from parameters with the mesh generators").
- **Writing into a large node no longer copies the node for each value.** The node locale watcher works out the language overlay of a value written inside a node from the node's component and the keys down to the value, not from a copy of the whole node. Fix: each line a code editor wrote copied the editor with every line it had, so opening 1,700 lines of JSON froze the page for about a minute; 1,000 lines now load in 0.3 s. Tests: `src/dom/locale/nodeLocale.test.ts`, "should translate an option added one at a time to a select that holds thousands without copying the select each time".
- **The `bundles` part kind.** A bundle names one subject's parts by kind: `{ title, summary, sources, fits?, parts }`.
  `PART_KINDS`, `VERSIONED_KINDS` and `HASH_KINDS` take it, `ADDRESS_KINDS` takes `bundle`
  (`library.bundle.business.order.bundle`). `readBundle` checks the shape (`SUI-BUNDLE-SHAPE`: an unknown kind, a nested
  bundle, bad `fits`), `bundlePartProblems` the parts the owner lacks (`SUI-BUNDLE-PART`); `fitsProblems` is the
  `fits` check models and bundles share. A bundle's version bump: a part removed is major, one added minor. Tests:
  `src/core/models/bundle.test.ts`, `src/core/versions/versions.test.ts`.
- **`criticalPath(tasks, durationField, dependencies, where?)`.** A host function of logic expressions: the keys of the longest
  chain of tasks by summed duration, first to last, through finish-to-start dependencies (`from` waits for `to`); ties
  by key order, an empty list on a cycle, on arguments that are not maps or above 1000 tasks; `where` plans only the
  tasks that hold its fields (`{ project: key }`). Test:
  `src/core/logic/hostFunctions.test.ts` ("criticalPath").
- **A region child takes `minWidth` and `maxWidth`.** They bound the content width a side region's track takes, so
  "this sidebar never narrower than 16rem" can be said. The core gate rises to 252,500 bytes (251,890). Test:
  `src/dom/layout/layoutSheet.test.ts` ("should bound a region child…"), `src/core/layout/layout.test.ts`.
- **Named width tokens.** The default theme has `size.width.sm`, `md` and `lg` (22rem, 32rem, 48rem), the widths of
  dialogs and forms. The core runtime package's gate rises to 251,000 bytes for `overflow: collapse` on tabs, nav
  and toolbar (250,483). Tests: `src/build/build.test.ts` (the committed catalog).
- **Rows and columns size and scroll their children** (docs/design/component-behaviour-vocabulary.md). A `row` or
  `column` child's placement takes `shrink` (0 to 12; 0 keeps it at its width), `basis`, `minWidth` and `maxWidth`
  (sizes) beside `grow` and `height`. `row` takes `justify` (`start`, `center`, `end`, `between`), and `row` and
  `column` take `overflow: visible | scroll`: a scrolling row stays on one line and scrolls sideways, a scrolling column
  scrolls down, and children without `shrink` keep their size. Tests: `src/core/layout/layout.test.ts`,
  `src/dom/layout/layoutSheet.test.ts` (justify, shrink, sizing, overflow scroll).
- **A property shape carries a description.** `PropertyShape.description` is one sentence of at most 200 characters
  (`MAX_DESCRIPTION_LENGTH`); the parser refuses a blank or longer one. The shared settings (`tone`, `variant`, `size`,
  `density`, `elevation`, `corners`, `textRole`, `hidden`) take theirs from `ARTICULATION_DESCRIPTIONS`. Tests:
  `src/build/build.test.ts` (the catalog fixture with descriptions).
- **The build makes no theme presets.** Breaking: `presetsDir`, `buildPresets`, `readPreset`, the catalog's
  `themePresets` and the `SUI-PRESET` codes are removed; themes to start from are the theme org's (statenet's seed 5,
  docs/design/shared-themes.md). Covered by `src/build/build.test.ts` (the catalog fixture without `themePresets`).
- **Mounted branches are laid over the instance** (docs/design/instance-layers-and-history.md, "Mounts"). `load`
  takes `mounts`: a list of `{ path, value }` (a branch someone shared, at its path under `$.app` or `$.screens`)
  with `{ own: true }` where the instance goes, at most 16 (`MAX_MOUNTS`); the runtime lays the defaults, then the
  instance and the branches in that order. `core` and the runtime index export `MountLayer`, `OWN_MOUNT`,
  `isMountPath` (no integer-like or `__proto__` steps), `isUnder`, `mountedLayers` and `mountOf` (the layer that
  wins at a path). Tests: `src/core/snapshot/mounts.test.ts`, `src/runtime/validate.test.ts` ("mounts").
- **An instance is laid over a list of layers** (docs/design/instance-layers-and-history.md). Breaking: `layInstance(base,
  instance, document)` is replaced by `layInstances(base, layers, document)`, the layers lowest first (an org's team
  defaults, then the person's instance). Each is laid as an instance was; the route is the highest layer's that has
  one, and the active overlay names are merged, higher over lower. `MountOptions.instance` becomes `layers`, and the
  runtime's `load` message takes `defaults` beside `instance`. Tests: `src/core/snapshot/instance.test.ts`,
  `src/dom/mount/instance.browser.test.ts`.
- **`@history` keeps a node's values out of undo.** `"@history": "none"` (or a list of the node's declared properties)
  is a new key of the closed metadata list; assembly writes the paths to the document's `noHistory`, which the
  validator checks like `local` and `secret`. `true` is refused. Tests: `src/core/meta/metadataPaths.test.ts`,
  `src/core/on/ids.test.ts`, `src/core/limits.test.ts`.
- **`layValues` and a model's `@local` fields** (docs/design/person-settings.md). `layValues(base, overlay)` is the
  overlay an instance's data is laid with, exported: what a sparse overlay sets wins over a copy of the base, the rest
  stays. statenet lays a persona over a person's base settings with it. A model may name `@local`, a non-empty list of
  distinct fields of its own that stay on the device and are never stored in the shared state; `readModel` refuses
  any other shape with `SUI-MODEL-SHAPE` at `$.@local`, and `localFields(model)` reads it. Covered by
  `instance.test.ts` ("should lay what a sparse overlay sets…") and `model.test.ts` ("should read @local…").
- **Dotted part names.** `isPartName` accepts one to four segments joined by dots, each a lower-case letter followed by
  letters, digits and dashes, at most 127 characters (`order-form`, `common.party.person`), so a library part's name is
  its address without `library.<kind>.` (docs/design/statenet-library.md, "Part names"). A screen name stays one slug:
  the new `isScreenName` checks it in `readBlueprint` and `validateDocument`. A theme, dataset, model, logic module or
  composed component with a dotted name assembles and runs as before. Breaking: a screen name is no longer checked
  with `isPartName`. Tests: `src/core/blueprint/blueprint.test.ts`, `src/core/assemble/assemble.test.ts` ("dotted part
  names").
- **Fix: an app its host lets leave the page hears key bindings on the document.** `mountApp` sets `pageKeys` for an
  app mounted with `leave` even when `embedded`, as the edge mounts its seeded pages (`inPage`), so a board's
  `mod+plus` and `mod+underscore` zoom with nothing focused. Test: e2e `apps.spec.ts` (the zoom tests).
- **Key release bindings: `keyup.<chord>`.** An `on` entry `keyup.<chord>` runs when the chord's key is released,
  with the chords, scope, typing rules and `SUI-ON-KEY` check of `key.<chord>`; the chord is read from the
  modifiers held at the release. `listenForKeys` hears `keyup` too, `raisedKeyEvents` finds
  `$.raised.app.keyup.<chord>`, `keyBindings` and `$.runtime.keys` mark a release binding `release: true`, and
  `markKeyShortcuts` names a chord bound on both once. New `KEY_UP_EVENT_PREFIX` and `keyEventPrefix`;
  `isKeyEvent` and `chordOfEvent` take both prefixes. Tests: `src/core/keys/keys.test.ts`, `src/core/on/on.test.ts`,
  `src/dom/on/raised.test.ts`, and the first key cases of `src/dom/on/dispatcher.browser.test.ts` ("key bindings in
  Chromium": press and release, nearest node first, held modifiers, text fields, `$.raised`).
- **Plural forms in templated texts.** A text may be `{ one: "{count} part", other: "{count} parts" }`, forms from
  `PLURAL_FORMS` with `other` required; `values.count` chooses the form by `Intl.PluralRules` in the language, and
  `other` stands in for a missing form or count. `fillText`, logic's `fill`, `textPlaceholders` and
  `placeholderProblem` take forms; new `isPluralForms`, `pluralForm`, `pluralCategories`, `pluralFormsProblem`,
  `pluralLanguageProblem`, `PLURAL_COUNT`. The validator `pluralForms` (on a `map` type) checks a forms map, and a
  node that breaks it is the new `SUI-STATE-FORMS`. A translation of forms gives exactly the forms of its language,
  with the base text's placeholders across them, and the base text of a translated forms map those of the document's
  language (`baseLocale` in `LocaleOverlayOptions`), all as `SUI-LOCALE-FIELDS`; `validateAppLocale` does not
  warn about a form the language does not use. Tests: `src/core/text/fill.test.ts` ("plural forms"),
  `src/core/shape/validators.test.ts` ("pluralForms"), `src/core/locale/placeholders.test.ts` ("plural forms").
- **`SUI-VERSION-LINKED` in the error catalog.** The code of a write to a part that links a library release
  (statenet's part writes). The README's "Values" says how `coalesce` and `??` differ: `coalesce` passes over
  null, undefined and `''` and evaluates every argument; `??` passes over null and undefined only and evaluates its
  right side only when needed. Tests: `src/core/errors/errors.test.ts` (the catalog), stateui-mcp
  `test/libraryTake.test.ts`.
- **The logic engine leaves `core` for a `logic` runtime package.** Breaking. The build makes a sixth package,
  `logic` (85,686 bytes, 29,275 gzipped), with the logic engine and the browser logic; `core` loads it before it
  validates and mounts a document with `logic` (`LOGIC_PACKAGE`; `StateuiPage.loadPackages` does too), so the logic
  and its `onLoad` rules start with the mount. Loaded, it registers the `logic` document validator
  (`core/logic/validator.ts`; `validate/registry.ts` keeps its place with an empty one) and installs the browser
  logic (`installBrowserLogic`, `dom/mount/browserLogic.ts`) that `mountApp` now runs; the package barrels do both
  when imported. A document whose `logic` package failed mounts without its logic, with `SUI-PACKAGE-LOAD` at
  `$.logic`. The build reads `src/runtimeIndex.ts` and `src/core/runtimeIndex.ts` for the barrels (no logic,
  models, versions, blueprints, patterns, assembly or conversion) and refuses a `core` holding logic, model or
  version code. `routeProblem`, `edgeCall`, `EdgeFailure` and `routeFields` moved to `core/route/edge.ts` and
  `LOGIC_ORIGIN` to `core/types.ts` (same exports). Frame `core` went from 288,500 to 239,406 bytes gzipped;
  `CORE_GZIP_LIMIT` is 242,000. Tests: none of their own; `vitest.setup.ts` loads the logic for the existing
  suites, which pass.
- **A translated placeholder for a package that did not load.** `runtime-bundle/placeholder.ts` adds the composed
  `packagePlaceholder` (a muted `text`) to `core`'s components with `de`, `es` and `fr` overlays, so the line
  follows the app's language. Tests: none (the browser suites have not run on it).
- **Key `underscore`.** `_` joins the character keys, so `mod+underscore` (Ctrl+Shift+- on most layouts) binds
  zooming out beside `mod+plus`. Test: `src/core/keys/keys.test.ts`.
- **Fix: an `onLoad` rule that runs a `node-command` runs at start.** `node-command` is one of the commands that
  may run at start (`DERIVE_COMMANDS`): it changes no state and brings a node's view in line with the data, so a
  rule that centres a viewport on the selected card runs as the page opens. Before, such a rule never ran at start.
  Test: `src/core/logic/nodeCommand.test.ts` ("should run a node command of an onLoad rule at start, as its data
  stands").
- **Key bindings: `on` entries named `key.<chord>`.** A node, a screen root or the app node binds a chord of
  modifiers (`mod`, `ctrl`, `meta`, `alt`, `shift`, in that order; `mod` is Ctrl or Cmd) and one key from a closed
  list (`src/core/keys`). A press runs the binding of the focused node, then its ancestors, the screen root and the
  app node; while the person types only escape, the f-keys and held-modifier chords that are not field chords fire.
  A chord no node binds reaches logic at `$.raised.app.key.<chord>` when a trigger names it. `$.runtime.keys` lists
  the bindings with labels, and nodes that hold them carry `aria-keyshortcuts`. A bad chord is `SUI-ON-KEY`.
  Tests: `src/core/keys/keys.test.ts`, `src/core/on/on.test.ts` ("should accept a key chord on any node..."),
  `src/dom/on/raised.test.ts` (raisedKeyEvents); the dispatch is not covered in a browser yet.
- **Logic runs component commands: `node-command`.** `{ command: 'node-command', target, name, value? }` runs a
  command the target node's component declares, through the dispatcher's new `command()`, after the transition
  commits; it may be an `onLoad` command. It is checked against the declared commands (`SUI-LOGIC-NODE-COMMAND`), and
  its unit must say `runs: 'browser'` (`SUI-LOGIC-RUNS`). Tests: `src/core/logic/nodeCommand.test.ts`.
- **Templated texts: `fillText` and the logic function `fill`.** A content text holds `{name}` or `{name:format}`
  placeholders (formats: text, number, integer, percent, date, dateTime, time, language) filled from values with
  `Intl` in a language; nothing is evaluated and values are text. A translation must keep the base text's
  placeholder names (`SUI-LOCALE-FIELDS`). Tests: `src/core/text/fill.test.ts`, `src/core/locale/placeholders.test.ts`,
  `src/core/logic/nodeCommand.test.ts` ("should offer fill...").
- **`CORE_GZIP_LIMIT` is 291,000.** The key bindings, node commands and templated texts brought frame `core` to
  288,500 bytes gzipped. Tests: none (the build's checks).
- **A `standard` runtime package, and `core` holds what the sign-in and link pages use.** Breaking.
  `RUNTIME_PACKAGES` is `core`, `standard`, `extended`, `graphics`. A module belongs to `core` when `core`'s entries
  reach it, else to the first package in load order that reaches it; each package publishes the modules a later one
  reads on `__stateuiModules` under short ids (base-36 indexes of the sorted module paths). A package's `needs` are the
  packages whose modules it reads and those of its composed trees and default nodes; the runtime loads and installs
  a package's needs before its script, and a package whose need failed fails. A node that sets or links a
  `vectorImage` property loads the package of `drawing` (`VECTOR_COMPONENT`, `setsVectorImage`). Frame `core` went
  from 1,671,849 bytes (361,461 gzipped) to 1,219,033 (283,608); `standard` 592,500 (87,319), `extended` 708,295
  (141,766), `graphics` 363,620 (89,593). `CORE_GZIP_LIMIT` is 286,000. Tests: none (the build's checks).
- **Rules run on change; `onLoad: true` also runs a deriving rule at start.** Breaking. A rule no longer fires on the
  initial load, so derived values do not overwrite sample records. `"onLoad": true` on a rule of path triggers and
  `set`, `merge`, `copy` or `query` runs it at start for each record, in chain order; it is refused on a rule that
  acts. Tables and computes still derive at start. Tests: `src/core/logic/logic.test.ts` ("should run each rule marked
  onLoad...", "should not run a deriving rule at start unless it is marked onLoad...").
- **A rule may `call`.** Its answer reaches the rules whose `when.result` names the call's `as`, as a machine's does.
  Tests: `src/core/logic/logic.test.ts` ("should give the answer of a call in a rule...", "should refuse call without
  as...").
- **Logic functions `sumWhere`, `dateOf`, `addDays`, `daysBetween`.** `sumWhere(map, field, where)` sums a field over
  the records that hold every field of `where`; the date functions work on the calendar date as written (the offset
  is ignored). Tests: `src/core/logic/hostFunctions.test.ts`.
- **Lens computes call the pure logic functions.** Lens `compute` and composed fields call the logic functions that
  are not timed (`now` and `today` are not given); a record field hides a function of the same name. Tests:
  `src/core/models/lens.test.ts`.
- **A module binds a model that extends the model it needs.** Fix: `bindModules` follows the `extends` chain instead
  of refusing with SUI-USES-MODEL. Tests: `src/core/assemble/assemble.test.ts`.
- **A model's `fits`.** A header key `{ form?, field?, jurisdiction? }` of code-name lists; an extension copies it.
  Tests: `src/core/models/model.test.ts`.
- **`checkPattern` checks `on` targets.** Fix: an `on` target outside its scope (`$parent` outside a form) is
  SUI-PATTERN-SHAPE. Tests: `src/core/convention/patterns.test.ts`.
- **A link to a field an existing data record lacks links with `allowMissing`.** Fix: the field reads empty and a
  write creates it, so a screen no longer stays at "Loading"; a missing record is still SUI-LINK-MISSING. Tests:
  `src/core/links/links.test.ts`.
- **`hidden` is not own state.** Fix: a `$.data` value linked only from `hidden` is no longer warned of as
  SUI-LINK-OWN; `open` and the shared looks still are. Tests: `src/core/validate/validate.test.ts`.
- **Map items `scalar`.** A shape `map` with `items: "scalar"` takes a string, finite number or boolean each (a
  table's `where`). Tests: `src/core/shape/extensions.test.ts`.
- **A column keyed `on`.** Fix: link extraction reads `on` as the event map only on a node, so a table column keyed
  `on` renders. Tests: none.
- **Error code `SUI-LENS-SAMPLE`, and `SUI-PACKAGE` as a prefix.** A warning for a lens that turns a sample record
  into one its target refuses (raised by stateui-mcp). Tests: stateui-mcp `test/libraryTools.test.ts`.
- **The runtime bundle is runtime packages: `core`, `extended` and `graphics`.** Breaking. `build.ts` builds the
  frame's and the page's `core` (the runtime, StateUI, the `core` components and every module two packages share,
  published on `globalThis.__stateuiModules`) and an `extended` and a `graphics` script that set
  `globalThis.__stateuiPackages[<name>]` (`RuntimePackage`: library entries, `register`, functions, overlays) and read
  core's modules from that table. `manifest.json` is `{ hash, script, page, packages, components }`; `page` is always
  there. The full `catalog.json` is no longer in the browser. The build fails on a module bundled into two packages and
  on a frame `core` over `CORE_GZIP_LIMIT` (365,000 bytes gzipped; 361,461 built). One bundle of 2,880,088 bytes
  (563,539 gzipped) became core 1,671,849 (361,461), page core 1,672,100 (355,581), extended 958,705 (185,697) and
  graphics 242,857 (53,347). `runtime-bundle/build.test.ts` is removed; the checks are in the build (owner, 2026-11-30).
- **The runtime loads the packages a document uses before it validates and mounts it.** `createPackageSet`,
  `PackageSet`, `componentNames`, `PACKAGES_GLOBAL` and `MODULES_GLOBAL` are in `/runtime`; `RuntimeOptions.packages`
  makes a `load` or `write` wait for the packages its values name, loaded in parallel and once per page, with later
  messages queued behind it (`ping` is not). A package that fails stays failed, and each node of its components mounts
  as a placeholder with `SUI-PACKAGE-LOAD` at its path while the rest mounts. `StateuiPage.functions` is a function, and
  `StateuiPage.loadPackages(document)` loads a document's packages before `mountApp`. Tests: none (owner, 2026-11-30);
  the browser suites at the end.
- **Components name their runtime package.** `package` in a component or composed file is one of `RUNTIME_PACKAGES`
  (`/core`); another value is `SUI-BUILD-PACKAGE`. `Shape.package`, `ParsedComposed.package` and `SearchKeys.package`
  carry it into the catalog.
- **`load3d.ts` is `chunkLoader.ts`, a loader for any chunk.** Breaking. `createChunkLoader` has `load({ file, chunk, read })`
  kept by file, and `load3d` on top of it; `Load3dError` is `ChunkLoadError` and `Load3dErrorCode` `ChunkLoadErrorCode`;
  its reports name `file` and `chunk` in place of `hash`. `load3d.test.ts` and `load3d.browser.test.ts` take the new
  names but were not run, and may assert the old messages.
- **`navigate` leaves the app for a page of its origin.** A target that starts with `/` (a route such as `/auth/{id}`
  with its `{name}` steps filled from the value and the other fields as the query, or a state path holding a page path)
  loads that page through the host's `leave` adapter (`MountOptions.leave`, `RuntimeOptions.leave`, `LogicHost.leave`;
  `pageLeave` for a page's own window). A page path with `//`, a scheme, a backslash or a control character is refused,
  and without an adapter the transition fails with a reason. `pageHref`, `pagePathProblem` and `isPageTarget` are in
  `/core`. Tests: `src/core/route/navigate.test.ts` ("navigate to a page of the origin").
- **A host's write may run the app's logic.** `WriteMessage.logic: true` makes the writes the app's own changes, so rules
  and machines run on them, only for an app in the page (`inPage`), whose host is its only writer; a synced app's writes
  still skip the logic. Tests: `src/runtime/validate.test.ts`.
- **Stored media are streams, addressed by the state path of their record.** Breaking. A stored file is a stream
  record `{ type, size, source: 'sha256:<64 hex>', name?, duration?, width?, height? }` (`isStreamRecord`), and an
  imported text file a text record `{ type, size, name?, content }` (`isImportedTextRecord`), both from
  `@punyts/stateui-app/core`. The hooks `transferFile`, `readFile`, `releaseFile` and `fileUrl` are replaced by
  `upload(path, file, { onProgress, signal })` (resolves `{ path, record }`), `readStream(path, signal)` (resolves
  `{ record, data }`) and `streamUrl(path)`; there is no release, since the server removes a stream with its record.
  `StreamError` replaces `FileTransferError`, `STREAM_ERROR_CODES` (with `refused`) replaces `FILE_ERROR_CODES`, and
  `MAX_STREAM_BYTES` is 100 MiB. Tests: `src/runtime/streams.test.ts`, `src/core/streams/records.test.ts`,
  `src/dom/on/dispatcher.browser.test.ts` (not yet run).
- **Stream messages: `upload`, `uploadCancel`, `uploadProgress`, `uploaded`, `streamRead`, `streamData`.** Breaking.
  They replace `file`, `fileCancel`, `fileProgress`, `fileResult`, `fileRead`, `fileData`, `fileRelease` and
  `fileReleased`; `upload` and `streamRead` carry the resolved state path, `uploaded` the path the server wrote the
  record at. `load.streams` (`{ url, grant? }`, the instance namespace on `/paths`) replaces `load.files`, and
  `streamUrl` builds `<url>/<path steps>?g=<grant>`, refusing `$.runtime`, `$.server` and odd steps. Read bytes are
  cached by path and source. Tests: `src/runtime/validate.test.ts`, `src/runtime/streamUrl.test.ts`.
- **Events `ui-stream-upload`, `ui-stream-read` and `ui-stream-url`.** Breaking. They replace `ui-file-transfer`,
  `ui-file-read`, `ui-file-release` and `ui-file-url`; each detail names the record's path. Test:
  `src/dom/on/dispatcher.browser.test.ts` (not yet run).
- **The `stream` validator replaces `fileRef`.** Breaking. `{ "types"?: [media types] }`: an object value must be a
  stream record of one of the types; the `dataUrl` option is gone. Tests: `src/core/shape/validators.test.ts`,
  `src/core/shape/shape.test.ts`.
- **An unknown property names the nearest ones.** `SUI-STATE-UNKNOWN` (a property, a link or a map item field the shape
  lacks) ends with `; nearest: …`: first a closed alias list (`type` for `inputType`, `value` for `checked` or
  `selected`) where the shape has the alias, then `nearestNames` over the properties a node may set (`nearestProperties`).
  Test: `shape.test.ts`, "should name the nearest property of an unknown one, and the alias a writer meant".
- **An unknown layout type names the types.** `SUI-LAYOUT-TYPE` reads "…; the types are column, row, grid, region,
  adhoc", with the type a name of another system means (`stack`, `vstack`, `vertical` are "column"; `hstack`,
  `horizontal`, `flex`, `inline` are "row"). Test: `layout.test.ts`, "should name the layout types, and the one an alias
  means, when a type is unknown".
- **A dotted token key in a node theme is told to nest.** A node `theme` keeps token paths as nested keys, since a state
  key never holds a dot; `{ "recordgrid.itemmin": … }` stays `SUI-THEME-TOKEN`, and its message now shows the nested
  form. Any other unknown token path gets the nearest token paths. Test: `nodeOverrides.test.ts`, "should tell a dotted
  token key to nest, and name the nearest token of a misspelt one".
- **Logic host functions `matches`, `countWhere`, `at`, `ancestors`, `checkDigits`.** `matches(text, pattern)` is a
  boolean regular-expression test, the pattern held to the `pattern` validator's rules (`compileSafePattern`, below)
  and the text to `MAX_MATCHES_INPUT` (1000 characters); `countWhere(map, { field: value, … })` counts records whose
  own fields match every field; `at(value, key)` reads an object key or array index; `ancestors(map, key,
  parentField?)` walks a tree by parent key, at most `MAX_ANCESTORS` steps and stopping at a cycle; `checkDigits(code,
  scheme)` checks `gtin`, `isbn`, `iban` and `luhn` codes (`CHECK_DIGIT_SCHEMES`): an IBAN's check digits must be
  02 to 98, and a number code is taken only as a safe non-negative integer. Tests: `hostFunctions.test.ts`, "should
  refuse the backtracking pattern %s quickly", "should still run the ordinary pattern %s", "should count only the own
  fields of a record", "should check the %s check digits of %s as %s".
- **One safe-pattern check for `matches`, `pattern` and `regex`.** `isSafePattern` and `compileSafePattern` (new
  `src/core/shape/safePattern.ts`, exported from `core`) read a pattern into atoms and refuse what can backtrack
  without end: a group repeated more than once that holds alternatives or a quantifier (a group led by a fixed
  separator its repeated atoms never take, such as `(\.[a-z]+)*`, is allowed), more than `MAX_UNBOUNDED_QUANTIFIERS`
  (3) unbounded quantifiers, unbounded atoms side by side over shared characters (`\d+\d*`, `a*a*b`), a chain of three
  that each take the text between them (`.*-.*-.*x`), more than `MAX_BRANCH_POINTS` (8) alternations or optional
  atoms, and a pattern longer than `MAX_PATTERN_LENGTH`. A quantifier wider than 32 counts as unbounded. Compiled
  patterns are cached. Breaking: `(a|b)+c` and the like are refused; write `[ab]+c`. Every validator pattern in the
  components, library data, stateui-mcp and Magnetic passes. Tests: `safePattern.test.ts`, `shape.test.ts` ("should
  refuse the pattern %s, which backtracks without end, as matches does").
- **An array or object module param works inside an expression.** `$params.{name}` of an array or object becomes an
  array or object literal with quoted keys and spaced braces, so a status machine's transitions can be a param
  (`$trigger isin at($params.flow, $previous)`). It used to be `SUI-MODULE-PARAM`. Needs `@punyts/expression`'s empty
  array literal. A string in the literal writes quotes, backticks, backslashes, braces and control characters as
  `\uXXXX`, so it cannot close its quotes or a `{{ }}` template; an integer-like key, nesting deeper than
  `MAX_PARAM_LITERAL_DEPTH` (8) or a literal longer than `MAX_PARAM_LITERAL_LENGTH` (4000) is `SUI-MODULE-PARAM`.
  Tests: `modules.test.ts`, "should put an array or object param in as a whole value, and as a literal inside an
  expression", "should keep a string param from closing its quotes or a template, and refuse integer keys and deep
  nesting".
- **A link to a declared field the sample records leave out is accepted.** `validateApp` gives `validateDocument` the
  new option `declaredData` (`declaredDataPaths`): a `$.data` link whose field the bound model declares is no longer
  `SUI-LINK-MISSING` when the record exists but lacks the field, or a person binding lacks it. A step below an object
  field must be one of its nested `fields`, at every level, and a quantity field takes `value`, `unit` and
  `uncertainty`; only the own keys of `parts.datasets` count. Fix: sample records no longer need placeholder values.
  Tests: `assemble.test.ts`, "should accept a link to a field the bound model declares that the sample records leave
  out, and no other", "should check every step below an object field against its nested fields, and take the parts of
  a quantity".
- **`integer` fields in a `fields` validator.** `OBJECT_FIELD_TYPES` has `integer` (a whole number; `range` applies), so
  a model's object field can declare one. Tests: `validators.test.ts`, "should take an integer field: a whole number,
  within range when it has one"; `model.test.ts`, "should read an object field whose fields validator has an integer
  field, and check records by it".
- **Model type messages say the form.** A value that does not fit `date`, `dateTime`, `code` or `quantity` says what
  form is expected; a `dateTime` needs a time zone (`Z` or `+hh:mm`), which the message says. Tests: `format.test.ts`,
  "should check dates, times and quantities by their form without sets", "should say that a dateTime needs a time zone
  when a local time is given".
- **A release records its namespace revision.** `planRelease` takes the revision of the part's namespace that holds the
  released body and writes it as `@version.revision`; the previous body is read from the namespace's history at that
  revision, and a body that no longer matches its hash is released as a major version. `versionProblems` requires
  `revision` as a positive integer. Breaking. Covered by `src/core/versions/versions.test.ts`.
- **SVG becomes shapes.** `convertSvg(text, { path })` in `src/core/vector/` (exported from `/core`, DOM- and Node-free)
  reads SVG with its own strict XML reader and gives a vector image `{ viewBox, children }` of the drawing shape nodes
  (`path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `drawText`, `drawGroup`), with SVG inheritance
  resolved into explicit paints, transforms decomposed into `x`/`y`/`rotate`/`scale`/`origin` or baked into path data,
  `use` of a local id expanded, and keys from ids or the element name and a count. Scripts, `foreignObject`, images,
  links, unknown elements, `on*` attributes and external references are refused; gradients, filters, masks, clip paths,
  markers, patterns, style sheets, symbols and `fill-rule: evenodd` are dropped with a warning. Input is capped
  (`MAX_SVG_TEXT`, `MAX_SVG_ELEMENTS`, `MAX_SVG_DEPTH`, `MAX_SVG_ATTRIBUTES`, `MAX_SVG_PATH_DATA`, `MAX_SVG_POINTS`,
  `MAX_SVG_NAME` for element and attribute names), and so is the work nested `use` can multiply: `MAX_SVG_VISITS`
  (20,000 element visits, weighted by attribute size) and `MAX_SVG_OUTPUT` (2 MiB of path data in all); geometry is read
  once per element and a hidden shape is skipped before it is read. The root must be an unprefixed `svg`. Colours are
  hex, `rgb()`, `hsl()`, the 148 CSS names, `none` and `currentColor` in any case; another colour or a length in a unit
  other than px is dropped with a warning, once per element and attribute. `points`, `transform` and `viewBox` read
  numbers as path data does (`parseNumberList`, new in `/core/geometry`). A transform that gives non-finite numbers is
  refused on `transform`; text under a translate and a non-uniform scale keeps its place, and only text under a skew is
  dropped. `isVectorImage` checks the form, `drawingOfVector` makes a `drawing` node of it. New catalog codes
  `SUI-IMAGE-SVG-PARSE`, `-LIMIT`, `-ELEMENT`, `-ATTRIBUTE` and `-DROPPED` (a warning). Tests:
  `src/core/vector/svg.test.ts` ("convertSvg review fixes" among them).
- **A vector image in a document is checked against the catalog.** The shape validator `vectorImage` (`true`) checks
  the form of an object value, and the document validator `vector` (`validateVectorImages`, registered after `scenes`)
  checks every written property that declares it: each child is one of the nine vector shape kinds (in groups too),
  checked against its catalog shape, with no `interactive`, `draggable` or `animate`. New catalog code
  `SUI-IMAGE-VECTOR` ("Vector image at {path} is not valid: {reason}"). Tests: `src/core/shape/validators.test.ts`,
  `src/core/shape/shape.test.ts`, `src/core/validate/validate.test.ts`, and the component library's
  `test/graphics.test.ts`.
- **Path transforms.** `src/core/geometry/` adds `Matrix` with `multiplyMatrix`, `applyMatrix`, `isIdentityMatrix` and
  `IDENTITY_MATRIX`, `transformPath` (absolute `M L Q C Z` under a matrix, arcs as cubics of at most a quarter turn),
  and `formatPathData` / `formatPathNumber`. Tests: `src/core/vector/svg.test.ts`.
- **Raster images are state.** `src/core/images/` (exported from `/core`, DOM- and Node-free) holds stage 1 of
  statenet-media: the format `{ width, height, block, pixel, pixels }` with blocks at `pixels.r<row>.c<col>` (64-pixel
  default, 16..256), block values `#rrggbbaa` or `deflate:<base64url>`, pixel encodings `rgba8`, `rgb8` and `gray8`,
  and a 2048-pixel limit on a side. `readRasterImage` checks it, including that no compressed block is longer than its
  pixels can deflate to (`maxBlockText`). `encodeImage` and `decodeImage` convert RGBA buffers, eight blocks at a
  time; `decodeImage` reads the header first, and with `onBlockError` leaves a broken block clear and decodes the
  rest. A named `pixel` that would lose a pixel (alpha in `rgb8`, colour in `gray8`) is `SUI-IMAGE-BLOCK`;
  `encodingCovers` compares encodings. `diffPixels` and `encodeBlocks` give the changed blocks only, `copyBlock` and
  `placeBlock` move one, and `clearImage` makes an empty one (checking its size and block side). Deflate goes through a
  `BlockCompressor` passed in; `streamCompressor` (from the root entry) is the `CompressionStream` one. A block whose
  compressed bytes exceed `maxPackedBytes` is refused before it is inflated, inflate is fed 1 KiB at a time and capped
  at the block's size, and `fromBase64Url` refuses non-zero trailing bits. `readPictureSize` reads a PNG, JPEG, GIF or
  WebP's type and size from its header. New catalog codes `SUI-IMAGE-SHAPE`, `SUI-IMAGE-SIZE`, `SUI-IMAGE-BLOCK` and
  `SUI-IMAGE-DECODE`. Tests: `src/core/images/images.test.ts`, `src/dom/images/compression.test.ts`,
  `src/core/errors/errors.test.ts`.
- **An uploaded picture becomes a raster image.** `decodePicture(blob, path)` decodes a PNG, JPEG, GIF or WebP (by
  magic number) with `createImageBitmap` and reads its pixels through `OffscreenCanvas` (or a canvas); `pictureToImage`
  encodes them into blocks. The file is refused over `MAX_PICTURE_BYTES` (64 MiB) and the size is read from the header
  before anything decodes it. A picture of another type or one that does not decode is `SUI-IMAGE-DECODE`, one over
  2048 pixels `SUI-IMAGE-SIZE`. Test:
  `src/dom/images/decode.browser.test.ts`.
- **A screen can keep a person's view.** A screen takes `keep: true`: `routeTo` records its params in `$.route.kept`
  (the person's instance), and a `navigate` to it that names no params returns to them while they fit. `layInstance`
  keeps the kept params of screens that still keep them (`keptRoutes`), and `checkNavigate` asks no required params of
  such a navigate. `routeTo` and `parseFragment` take the current route. Tests: `src/core/route/navigate.test.ts`
  ("routeTo: kept views"), `src/core/snapshot/instance.test.ts` ("layInstance: kept views"),
  `src/core/validate/screens.test.ts`.
- **A request effect calls a browser edge route.** An effect with `route` and `method` (`REQUEST_METHODS`) instead of
  `run` calls a path relative to the page's origin through the host's `request` adapter (`LogicRequestAdapter`):
  `{name}` steps from the request, the other fields as the query or the JSON body (`edgeCall`), a 2xx answer as the
  value or records, any other status as a failure with its status (`edgeAnswer`); a filled step of `.` or `..` is
  refused. It runs only in the browser and names no `$.server` path, with or without `runs`. `mountApp` takes
  `MountOptions.request`, by default `fetchRequests` of the page's origin (no redirects, the answer capped at
  `MAX_ANSWER_BYTES` bytes while it is read, `boundedText`); an `embedded` app gets `EMBEDDED_REQUESTS`, which calls
  nothing, and a runtime in a frame `noRequests`, unless an adapter is passed. Tests: `src/core/logic/request.test.ts`,
  `src/dom/mount/requests.test.ts`.
- **An effect writes its failure at `error`.** Every effect takes an `error` path: `{ reason, status? }` when a call
  fails, removed when an answer comes. Test: `src/core/logic/request.test.ts`.
- **A host can send messages into an app.** `message.<name>` is an app event (`MESSAGE_PREFIX`, `isAppEvent`): the
  runtime's `event` message and `EmbeddedApp.message(name, payload)` raise it, and the root node's `on` entries take
  it. Test: `src/core/logic/request.test.ts` ("isAppEvent: messages").
- **An embedded app shows its state and takes grants.** `AppAsk.by` asks by `name` or `address` (`appFrame`);
  `EmbeddedApp` has `state` (`EmbeddedState`: `get`, `follow`), `message` and `grant` (when `OpenedApp.grant` takes
  them). `OpenedApp.options` may pass `request`. A refused app asked by address is reported without the address.
  Tests: `src/dom/embed/answer.test.ts`, `stateui-components/test/composites/app-frame.browser.test.ts`.
- **`applyOwnerLocale` lays an owner's texts under an app's own translations.** A new export of `/core` with
  `OwnerLocale`, `OwnerText` and `OwnerLocaleOptions`: the owner's languages become the app's, and a text whose
  words are an owner text takes the owner's translation wherever the app names none; with the component library it
  also overrides a component's own text. Test: `src/core/locale/ownerLocale.test.ts`.
- **`LOGIC_COMMAND_SHAPES` says what each logic command needs and takes.** A new export: per command, `needs` (the
  keys it cannot act without) and `takes` (every key it reads). `readLogic` reads it in place of its own table, and
  now refuses a key a command does not take (`SUI-LOGIC-SHAPE`, `"toggle" does not take "reason"`), which it used to
  pass and the engine ignored. Magnetic's logic forms read the same table for the keys a sentence holds. Breaking.
  Test: "should refuse a key a command does not take and one it needs missing, by LOGIC_COMMAND_SHAPES"
  (`src/core/logic/logic.test.ts`).
- **`appLanguages` and `matchLanguage` pick an app's language from a browser's.** `appLanguages(body)` lists
  the languages an app body holds, its default first, then those of its app and screen overlays; `matchLanguage(header,
  codes)` answers the code an `Accept-Language` header asks for first, by weight, matching a regional tag to its plain
  language (`pt-PT` to `pt`, then `pt-BR`), ignoring `*` and `q=0`. Tests: `src/core/locale/matchLanguage.test.ts`.
- **An expression reads a node's state by node reference.** `#title.value` in a `{{ }}` template or a trigger's
  `if` reads the state path the host resolves it to (`Scope.resolve`), as a command's target does, so a rule can test
  a field: `{ "when": { "path": "#addBook.pressed", "if": "!empty(#title.value)" } }`. It no longer fails to
  compile. `readLogic` refuses a reference that names no node (`SUI-LOGIC-PATH`); a `#` in a quoted text is text.
  `expressionReferences` (new export) lists them. Tests: "should read a node reference in an expression as the node's
  state", "should refuse a node reference in an expression that names no node, …" and "should not save while a
  required field is empty, …" in `src/core/logic/saveRecord.test.ts`.
- **`readLogic` refuses a call of a function expressions lack.** An expression that calls a name outside
  `LOGIC_FUNCTION_NAMES` (the fixed library and `lookup`, new export) is `SUI-LOGIC-EXPRESSION` ("it calls sizee,
  which is no function of logic expressions …") and its unit is dropped, as one that does not compile; it failed every
  time it ran. `calledNames` (new export) finds the calls outside quoted texts; a call at a function path is checked as
  before. Test: "should refuse an expression that calls a function by a name the expression library lacks, …" in
  `src/core/logic/logic.test.ts`.
- **The validator refuses a command written without what its component says it needs (`SUI-ON-NEED`).** Breaking.
  `commandNeeds` was read only by editors, so `{ "command": "select", "target": "#tabs" }` passed and did nothing when
  run. `validateOn` now refuses a `value` command with neither `value` nor `from` and a `row` command not aimed at
  `$row` from inside a row template; the message names the command and the path, never a value. Test:
  `src/core/on/needs.test.ts`.
- **A command can need a payload of a named kind, and a shape says which events carry one (`eventPayloads`).**
  Breaking. The need `payload` is replaced by the payload kinds `box` and `place` (`PAYLOAD_KINDS`): a viewport's
  `{ "lookAt": "box" }` takes a value or else a box from the event that runs it. A shape's `eventPayloads` names the
  events whose payload carries a kind (`{ "select": "box" }`), each a declared event. `validateOn` refuses a payload
  command with neither `value` nor `from` on an event whose component does not carry that kind (`SUI-ON-NEED`), so
  `lookAt` on a button's `press` no longer passes and does nothing. Tests: `src/core/on/needs.test.ts` ("should
  refuse a payload command without a value on a press, …"), `src/core/shape/shape.test.ts` (eventPayloads).
- **A theme's tokens are layered the same way at mount and on a live mode switch.** Fix: at mount the theme's base
  tokens were laid over the mode overlay, and on a live switch the overlay over them, so a token a theme set for one
  mode (its `dark` overlay) showed only after a switch, and a switch replaced a colour the theme set for every mode with
  the shipped one. The layers are now, last winning: the defaults, the shipped overlay, the theme's tokens where the
  theme takes the overlay, the theme's own overlay, both ways. A theme takes the first shipped overlay of each kind
  (`light`, `default`, `full`) and each overlay it writes itself; a shipped overlay it leaves alone (`dark` without the
  theme's `dark`, `contrast`, `reduced`) wins over its tokens, so high contrast and reduced motion apply to a theme that
  sets colours or durations (every preset does), at mount, on a live switch and from the system.
  `themeOverlays(source)` gives the catalog with each overlay so layered and `themeTokens(source, names)` the whole
  tree; the mount step, its live switch and the runtime's `theme` message use them. Tests:
  `src/core/theme/appThemes.test.ts` (themeOverlays and themeTokens), `src/dom/theme/overlays.browser.test.ts`
  ("should show a token set for the mode it mounts in at once, …", "should give no motion with reduced at mount, …",
  "should give the shipped contrast values over the theme tokens …").
- **The runtime's `theme` message layers the overlays of the active app theme.** Fix: it built them from the
  document's own `theme.tokens` and `themes`, so in an app with `appThemes` a `theme` message (sent again after every
  `load`) wrote the shipped overlay over the active theme's tokens and its own mode overlay. It now layers the theme
  `$.theme.active.theme` names at the time of the message. Test: `src/runtime/startRuntime.browser.test.ts` ("should
  layer a theme message's overlay from the app theme that is active, as the mount does").
- **Each runtime keeps the localizer of its own app when several runtimes share a page.** Fix: `createRuntime`
  registered its locale step under one page-wide name when it was made, so a runtime made later in the same page took
  the step over; the first runtime's next `load` then ran the other runtime's step and refused its own `locale`
  (`SUI-LOCALE-UNKNOWN`), and the app showed its default language (Magnetic's board lost its preview language after
  any write that reloaded it). The runtime now builds its step with `createLocaleStep` and registers it under
  `LOCALE_STEP_NAME` only while it mounts its own app, then gives back a step the page registered itself.
  `registerLocaleStep` is unchanged for code that mounts with `mountApp`. Test: `src/runtime/createRuntime.browser.test.ts`
  ("should show a load in the language it names after another runtime of the page was made and loaded").
- **`@punyts/stateui-app/protocol` exports `isLanguageCode`.** The check the protocol's validator gives a `load` or
  `locale` message's `locale`, so the preview host checks a language without importing `/core`. Covered by
  `src/runtime/languageCode.test.ts` (the pattern) and stateui-mcp's `test/browser.integration.test.ts`.
- **A component text the locale step writes into a new node is never sent as a change.** Fix: the node localizer wrote
  a created node's texts in the current language (since LC0 also in the base language, so in every app written in
  `de`, `es` or `fr`) with no origin, so `captureChanges` posted them back to the host and the logic engine ran on
  them; the write now carries `LOCALE_ORIGIN`. Test: `src/dom/locale/nodeLocale.test.ts` ("should tag the texts it
  writes into a node written while German is active …", "should tag the base language texts it writes into a node
  written in a German base …").
- **The keys of `locales` are language codes, and a code has at most four subtags.** Breaking: `readBlueprint`
  refuses a key of `locales` or of a screen's `locales` that fails `LANGUAGE_CODE` with `SUI-BLUEPRINT-SHAPE` at its
  path, and the document check with `SUI-DOC-TYPE` (`$.locales`) or `SUI-DOC-SCREEN` (a screen); `LANGUAGE_CODE` is
  `/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,4}$/`, at most 39 characters, so the runtime protocol judges a code by
  `isLanguageCode` alone and no longer accepts a default language it would refuse in a `locale` message. Test:
  `src/runtime/languageCode.test.ts`.
- **An overlay in `en` is refused when the document names no `locale`.** Breaking: the runtime takes such an app to
  be in `DEFAULT_LOCALE` (`en`, now exported from `/core`) and dropped its `en` overlay silently; `SUI-LOCALE-BASE`
  now refuses it at `$.locales.en` or `$.screens.<name>.locales.en`. Test: `src/core/locale/appOverlay.test.ts`
  ("should refuse an overlay in the default language, … and one in en when no default is named").
- **An app names the language it is written in** (docs/design/magnetic-editor-locale.md, stage LC0). A blueprint takes
  `locale`, which `assembleApp` copies to `document.locale` and `splitDocument` keeps from a document; one exported
  `LANGUAGE_CODE` (`/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/`, with `isLanguageCode`) judges every code: `readBlueprint`
  refuses another `locale` with `SUI-BLUEPRINT-SHAPE` at `$.locale`, the document check with `SUI-DOC-TYPE`, the
  runtime protocol drops a `load` or `locale` message with another code, and `scanLibrary`'s own `LOCALE_CODE` is gone.
  Breaking: a runtime `locale` with an uppercase primary subtag (`DE`) and a component locale file with a subtag of one
  or more than eight characters are refused. The new `SUI-LOCALE-BASE` refuses an overlay in the default language, of
  the app node or of a screen, at `$.locales.<code>` or `$.screens.<name>.locales.<code>`. Fix: an app whose default
  language is one the components translate (`de`) showed their English defaults; the locale step now applies the
  components' overlay of the base language on mount and to nodes created later, and every other language's overlay
  puts those texts back. Tests: `src/core/blueprint/blueprint.test.ts` ("should read the default language and refuse
  one that is not a language code"), `src/core/assemble/assemble.test.ts` ("should copy the default language to the
  document …"), `src/core/convert/splitDocument.test.ts` ("should keep the document's default language in the
  blueprint …"), `src/core/locale/appOverlay.test.ts` ("should refuse an overlay in the default language …", "should
  refuse a default language that is not a language code"), `src/core/errors/errors.test.ts`,
  `src/runtime/languageCode.test.ts`, `src/runtime/startRuntime.browser.test.ts` ("should mount an app written in German
  with the components' German texts …"), `src/dom/locale/localeStep.browser.test.ts` ("should give a node added to an
  app written in German …").
- **A written node's link waits for a target that is not there yet.** Fix: `MountedApp.writeNode` refused a `<-` link
  whose target was not in the store with `SUI-LINK-MISSING` and never tried it again, so a node a host wrote before
  the synced data it links to arrived (Magnetic's list given `<-items` right after the Screens view mounted the live
  app) kept reading `$.runtime.empty` until a reload. The link still returns `SUI-LINK-MISSING`, and now waits: the
  mount listens at its target and the branches above it, and applies it in a microtask once a write makes the target,
  also when a load replaces the whole `$.data`. Replacing or removing the node, or disposing the app, drops it. Tests: `src/dom/mount/mountApp.browser.test.ts` ("should apply a
  link refused for a missing target once the target is written", "… once the whole data branch that holds it is
  replaced", "should not apply a waiting link of a node removed before its target appears").
- **A rule sets a text's content: `#count._text`** (docs/design/magnetic-editor-links-and-presses.md, stage L7).
  Pinned, no code change: a rule triggered by `$.data.books` whose `set` writes `{{ string(size($.data.books)) }}`
  into `#count._text` is accepted by `readLogic` with no error or warning, runs once at start and again when a record
  is added, and `sum`, `min` and `max` over a field give their values as text. Test:
  `src/core/logic/computedText.test.ts`.
- **What Save a record writes runs as the editor expects** (docs/design/magnetic-editor-links-and-presses.md, stage L6).
  Pinned, no code change: `save-data` reads `#title.value` through the node's name, a rule on the accepted result of a save with `await: 'applied'` clears
  and navigates, `{ form: '#entry' }` saves a record keyed by the form's field keys, and a press that went to another
  screen first still saves what was typed. An expression cannot name a node (`{{ coalesce(#pages.value, null) }}` is
  `SUI-LOGIC-EXPRESSION`), so a number source is the plain reference, which gives "" while the field is empty. Test:
  `src/core/logic/saveRecord.test.ts`.
- **A shape says what a command needs: `commandNeeds`** (docs/design/magnetic-editor-links-and-presses.md, stage L5).
  `{ "scrollTo": "value" }` marks a command that does nothing or fails without a value, `{ "delete": "row" }` one that
  needs the row of a row template, sent through `$row`. The catalog keeps it in the entry's `shape`, so an editor
  such as Magnetic's When pressed leaves out a command it cannot give what it needs. A name that is not a declared
  command, or a need other than `value` and `row`, is `SUI-BUILD-SHAPE`. `CommandNeed` and `COMMAND_NEEDS` are
  exported from `/core`. Tests: `src/core/shape/shape.test.ts` ("commandNeeds"), `src/build/catalog.test.ts` ("should
  keep what a command needs in the shape of the entry").
- **`validateDocument` refuses a link that loops** (docs/design/magnetic-editor-links-and-presses.md, stage L3).
  Fix: only `applyLinks` raised `SUI-LINK-CYCLE`, when the app ran, so a node write that linked `b.value` to
  `#a.value` while `a.value` was linked to `#b.value` (or a property to itself) was accepted and the preview then
  refused the link. `checkTree` follows each link's chain of resolved targets as the store follows aliases and
  reports `SUI-LINK-CYCLE` on every link of a loop; a chain that ends is accepted. Test:
  `src/core/validate/validate.test.ts` ("should report SUI-LINK-CYCLE for links of stored properties …").
- **`ownState` is exported from `/core`** (docs/design/magnetic-editor-links-and-presses.md, stage L3): whether a
  property is a component's own state or look (`hidden`, `open`, a shared look), the rule `SUI-LINK-OWN` warns by, so
  an editor that offers link targets leaves out the ones the validator would warn of. Comments of `src/core/on/` no
  longer name the removed `emit` command. Test: `src/core/validate/validate.test.ts` ("ownState").
- **A rule triggered by a node reference never runs in the start pass, and a trigger may not name a linked property**
  (docs/design/magnetic-editor-links-and-presses.md, stage L0). Fix: a rule whose trigger is `#name.pressed` and whose
  commands are only `set`, `merge`, `copy` or `query` counted as a deriving rule, so `start` and `derive` ran it
  with no press (the button's `pressed` default `{}` read as a value that had just arrived), and the app server ran
  it again with every changed document. A rule with a reference trigger now answers changes only. A rule written
  with the absolute path of a node's state (`$.screens.home.children.button.pressed`) is unchanged and still derives.
  Fix: `readLogic` refuses, as `SUI-LOGIC-PATH`, a trigger reference to a property its node links (`#title.value`
  with `<-value`), naming the link's target: the browser reports a write to a linked property at the target, so the
  rule or guard never ran and nothing said so. `ReadLogicOptions.linked` and `LogicIndex.linked(reference)` answer
  the link target; the document validator passes it. Fix: `logicRunOrder` listed a guard's reference trigger as a
  read; it lists none, as for a rule. Tests: `src/core/logic/triggerReference.test.ts` ("should not run a press
  rule that only sets a value …", "should refuse a trigger on a property its node links …", "should list no read for
  a guard …"), `src/dom/mount/screens.browser.test.ts` ("should not run a press rule that only sets a value when
  the app is mounted …", "should refuse a rule whose trigger names a property its node links …").
- **A rule or a machine transition triggers on a node's state by its name** (docs/design/magnetic-editor-links-and-presses.md,
  stage L0). `when.path` may be a node reference, `#name.property` (`#addBook.pressed`), where it was
  `SUI-LOGIC-PATH` before; a guard's trigger too. `readLogic` resolves it through `options.resolve` and refuses,
  as `SUI-LOGIC-PATH`, one that names no node or several (with `explain`'s reason) and one that holds `*`, a
  capture or a template. `createLogicEngine` resolves it through `LogicHost.resolve` when it is made and again,
  before a change is looked up, whenever `$.route.screen` is another screen than the one it resolved for; a
  reference that then finds no node or several listens to nothing and is reported once through `LogicHost.failed`
  (`SUI-LOGIC-PATH: …`, the reference and the unit's path, no value). A debounce timer keeps the path that matched.
  A logic module that names a node in a trigger is `SUI-MODULE-NODE`. Tests: `src/core/logic/triggerReference.test.ts`,
  `src/dom/mount/screens.browser.test.ts` ("should run a rule whose trigger is #name.pressed …", "should resolve a
  press rule again when the screen changes …").
- **A host writes a node's state by its id** (docs/design/state-definitions-and-instances.md). A `write` path may be
  `#<id>.<path>` (`#save.hidden`): the runtime finds the one node of the app node or a screen whose id (its `@id`,
  otherwise its key) it is, looking as logic does (the screen that shows, the app node, then the other screens), and
  writes there; no node or two nodes with the id is `SUI-RUN-WRITE`, or nothing when the
  write is `optional: true` (a copy of a page that dropped the node). `pathsOfId`
  (`core/on`) lists the paths of an id. Test: `runtime/createRuntime.browser.test.ts` ("should write the state of a
  node by its id …").
- **Fix: logic finds a node of a screen that is not showing.** `#name` in logic looked in the current screen and the
  app node only, so a rule that writes a node of another screen (a figure on the home screen that follows the orders)
  validated and then failed while a different screen showed. It now looks in the other screens last. Test:
  `core/route/navigate.test.ts` ("should find a node of another screen …").
- **Fix: logic finds a node by its `@id`.** `#name` in a rule, table, compute or effect matched the node's key only,
  so a node whose `@id` differs from its key validated and then failed when the logic ran (`logic.failed`, "does not
  resolve"). The logic index names a node as links and `on` targets do: by its `@id`, otherwise its key. Test:
  `core/logic/logic.test.ts` ("should resolve a node by its @id …").
- **Declared child branches, and a warning for data that is a component's own state** (docs/design/state-definitions-and-instances.md). Breaking. A component whose shape declares `node` properties and neither lays out, places nor lists children refuses `children` with `SUI-NODE-BRANCH`. `SUI-LINK-OWN` (a warning) reports a `$.data` value bound only to `hidden`, `open` or a shared look of the nodes that read it. Tests: `src/core/validate/validate.test.ts` ("validateDocument: declared branches and own state").
- **The host reads an app by ids; `emit` is gone** (docs/design/state-definitions-and-instances.md). Breaking. The `on`
  command and the logic command `emit`, `DispatchHooks.onEmit`, `LogicHost.emit` and the runtime message `emit` are
  removed. Every event of a node that carries an `@id` (a shape and a row-template copy included) reaches
  `DispatchHooks.onRaised` as a `RaisedReport` `{ id, event, value?, row? }`; the runtime posts it as `raised`, and
  `AppOpenRequest.onRaised` replaces `onEmit` for an app inside an app. `$.raised` still records every event for logic.
  Tests: `src/dom/on/dispatcher.browser.test.ts` ("should tell onRaised the id, the event and the payload …", "should
  tell onRaised nothing about a node without an @id …", "should hand the detail to the shape's entry …"),
  `src/runtime/startRuntime.browser.test.ts` ("should post raised for an event of a node that carries an @id"),
  `src/runtime/validate.test.ts`.
- **`@share` and `$peers`: what the people on the same thing have** (docs/design/state-definitions-and-instances.md,
  "Seeing other people's app state"). A node's `@share` maps its declared properties to `"peers of .<path>"`
  (`SUI-NODE-META` otherwise); `metadataPaths` lists them as `share` (`{ path, by }`), and assembly writes the
  document's `share` (checked by document validation) and adds `$.peers` to `ephemeral`. A link target `$peers` with a
  node reference resolves to `$.peers.<path>` (`peersPath`) with `allowMissing`. Tests: `src/core/on/ids.test.ts`,
  `src/core/meta/metadataPaths.test.ts`, `src/core/links/references.test.ts` ("should read what the peers have …"),
  `src/core/assemble/assemble.test.ts`.
- **A component's definition marks its own properties** (docs/design/state-definitions-and-instances.md). A
  `state.json` may list `@local`, `@secret` or `@transient` properties it declares (`Shape.marks`, carried in the
  catalog); `metadataPaths(document, library)` adds them for every node of the component, and `assembleApp` passes
  its `library`. The assembled `ephemeral`, `local` and `secret` lists hold up to `MAX_MARKED_PATHS` (2000); an
  app's own `ephemeral` stays at 50. Tests: `src/core/shape/shape.test.ts`, `src/core/meta/metadataPaths.test.ts`.
- **`$.runtime.device`**. `MountOptions.device` names the device the app runs on, a random 16-digit hex id when
  absent; a button's press records it. Test: `src/dom/mount/mountApp.browser.test.ts`.
- **`undo` and `redo` commands** (docs/design/state-definitions-and-instances.md, instances). The system commands
  `undo` and `redo` take no target or value (`HISTORY_COMMANDS`; validation refuses one that carries any as
  `SUI-ON-SHAPE`) and call the new `DispatchHooks.travel`; the runtime posts them as the outbound message
  `history` `{ step }` for the host's sync client. Without a host that keeps a history they fail as `SUI-RUN`. Tests:
  `src/core/on/on.test.ts`, `src/runtime/validate.test.ts`, `src/runtime/startRuntime.browser.test.ts`.
- **A person may change a label, never add one** (instances). Laying an instance over its definition lays `_`
  content only where the definition has that key, so a person's label override shows and a label the definition
  lacks does not. Test: `src/core/snapshot/instance.test.ts`.
- **Translated labels never reach a person's instance.** `switchLocale` writes the language's labels with the
  origin `LOCALE_ORIGIN` (`locale`), which capture skips, so switching language writes nothing to the instance.
  Test: `src/dom/locale/switchLocale.test.ts`.
- **Node metadata compiles into the document's path lists** (docs/design/state-definitions-and-instances.md).
  `metadataPaths(document)` (`core/meta/metadataPaths.ts`) gives the paths the nodes of the app and screens mark with
  `@local`, `@secret` and `@transient`: the node's branch for `true`, the named properties for a list. Assembly
  merges the `@transient` paths into `ephemeral` and writes the new document keys `local` and `secret`, which the
  validator checks like `ephemeral` (`SUI-DOC-MARKED`). Tests: `core/meta/metadataPaths.test.ts`,
  `core/assemble/assemble.test.ts` ("should compile the metadata of the nodes into the local, secret and ephemeral
  paths of the document").
- **Node references are `#name`, and a node can carry an `@id`** (docs/design/state-definitions-and-instances.md).
  `#signIn.busy` replaces `^signIn.busy` in links, `on` targets and logic. A node's id is its `@id` when it has one,
  otherwise its key, so a node can move or be re-keyed and keep the name logic uses. Two nodes of one tree with the
  same `@id` are `SUI-NODE-ID-TWICE`. In a logic value, a hex colour (`#3366ff`) stays a literal. Breaking: `^name`
  no longer parses. Tests: `core/on/ids.test.ts`.
- **Nodes take metadata keys: `@id`, `@local`, `@secret`, `@transient`** (`META_KEYS`, `PREFIXES.meta`). A value that
  does not fit, or another `@` key, is `SUI-NODE-META` or `SUI-NODE-NAME`. Metadata is the definition's: an instance
  never lays it and a snapshot never saves it. Tests: `core/on/ids.test.ts`, `core/limits.test.ts`.
- **`is` and `was` match any item of a list.** `"was": ["paid", "packed"]` fires when the value before the change is
  either. Breaking: a list no longer matches a list value equal to it; compare whole lists in `if`. Test:
  `core/logic/logic.test.ts` ("match is and was against each item of a list").
- **A stamp no longer runs at start for every record.** Fix: a rule with a path trigger and only `set` commands
  derived at start even when it wrote `now()`, so every matching seed record was stamped with today; a rule whose
  conditions or values read `$previous`, `now()` or `today()` now waits for a change. Test:
  `core/logic/logic.test.ts` ("a rule that stamps the time or reads $previous").
- **A list keeps the rows a `query` wrote after a reload** (docs/design/magnetic-starter-apps.md). Fix: `layInstance`
  took only keys the definition has, so a list whose `items` the definition left unset or empty lost them on load.
  A node now also takes a property its component declares (`mountApp` passes the library's, `DeclaredProperties`),
  and inside a property's value new keys are laid. Test: `core/snapshot/instance.test.ts`.
- **A screen name with a dash reads whole in an expression.** Fix: `$.screens.new-order.total` was read as a
  subtraction; `compileExpression` now writes the name in bracket form (`withScreenNames`). Test:
  `core/logic/logic.test.ts` ("a screen whose name has a dash").
- **`query` into `$.data` writes a list.** Fix: its position keys were refused there (`SUI-DOC-ORDER`); into a
  `$.data` path the records are a list in result order, and elsewhere still keyed by position. Test:
  `core/logic/logic.test.ts` ("a query into $.data").
- **A link can reach another node's stored property.** `#notes.value` links to the node's state path, so a preview
  can follow a text area, or a node another screen's value; before, only exposed runtime properties could be reached
  (`SUI-LINK-MISSING`). Content and runtime properties a component does not expose stay refused. Tests:
  `core/links/references.test.ts`, `core/validate/validate.test.ts`.
- **A data binding's scope is `person`.** A binding that gives each person their own records of a model is
  `{ model, scope: "person" }`; `scope: "persona"` is refused with `SUI-BLUEPRINT-SHAPE` at `$.uses.data.{binding}.scope`.
  The type is `PersonBinding` (was `PersonaBinding`). Comments and the README speak of the person's instance. Breaking.
  Tests: `src/core/blueprint/blueprint.test.ts`, `src/core/assemble/assemble.test.ts`.
- **A host can take Ctrl+Shift+= and Ctrl+Shift+-.** With Shift held, the runtime names `+` as `shift+=` and `_` as
  `shift+-`, the keys they are on, and puts `shift+` before `=` and `-` as it does before a letter or a digit, so the
  chords `mod+shift+=` and `mod+shift+-` reach the host. Before, Shift made `+` and `_`, which no chord can name.
  Breaking for a host that named a bare `=` or `-` and expected it with Shift held. Test:
  `src/runtime/startRuntime.browser.test.ts`.
- **An app on the page's body fills the viewport, and apps there sit side by side.** `mountApp` marks its host
  `sui-app` and the document adopts one constructed sheet (`fillPage`, `src/dom/mount/pageFill.ts`): with an app on the
  body or on an element right below it, the body loses its margin and becomes a grid of one row of at least the
  viewport's height and an equal column per element; a host the page gives a size keeps it. The selectors are in
  `:where()`, so a page's own body layout wins. An app deeper in the page is left to the page. `dispose` takes the mark off once no other
  app is mounted on the host. Test: `src/dom/mount/pageFill.browser.test.ts`.
- **A `polyMesh` validator for custom mesh geometry** (docs/design/stateui-mesh-editor.md, V1). An object property
  with `"polyMesh": true` takes a geometry whose `kind` is `custom` only with `vertices` (at most `MAX_EDIT_VERTICES`,
  4000, `[x, y, z]` of finite numbers) and `faces` (at most `MAX_EDIT_FACES`, 4000, lists of 3 to `MAX_FACE_SIDES`, 32,
  distinct indices into `vertices`); anything else is `SUI-STATE-INVALID`. Other kinds pass. The three limits are
  exported from `/core`. Test: `src/core/shape/validators.test.ts` ("polyMesh").
- **Fix: browser logic hears the events nodes raise.** `startBrowserLogic` watched `$.app`, `$.data`, `$.screens` and
  `$.route` but not `$.raised`, so outside Full mode a rule or machine whose trigger was a `$.raised` path (a press, a
  contact) never ran. It now watches `$.raised` too. Test: `src/dom/mount/logic.browser.test.ts` ("should run a rule on
  an event a node raised").
- **Requests that wait for the owner reach the app: `$.runtime.requests`, `request.*` commands and `syncRequested`**
  (docs/design/statenet-requests.md, R2). A `write` may set `$.runtime.requests` and a link may target it; mounts start
  it empty. The app event `sync.requested` (`{ id, path }`) shows `SYNC_NOTICES.requested` on the toasts when the root
  has no entry for it. The system commands `request.approve`, `request.reject` and `request.withdraw`
  (`REQUEST_COMMANDS`) take the id in `value` or `from` (`request.reject` also `{ id, note }`, the note at most
  `MAX_REQUEST_NOTE` 500); `validateOn` reports one with a target or no id as `SUI-ON-SHAPE`. They hand a
  `RequestDecision` to the new `DispatchHooks.decide`, and the runtime posts the new outbound message `decide`. Tests:
  `src/core/on/on.test.ts`, `src/runtime/validate.test.ts`, `src/runtime/startRuntime.browser.test.ts`.
- **A seeded `random` among the logic functions** (docs/design/stateui-game-input.md). `random(seed)` is a number in [0, 1) and `random(seed, n)` a whole number from 0 to n - 1, depending only on the seed (its JSON text, through FNV-1a and mulberry32's mix), so replicas and the authority agree; a missing seed or an `n` that is not a whole number from 1 to 2^32 gives `null`. Tests: `src/core/logic/logic.test.ts` ("values: random").
- **A read grant may be up to 4096 characters** (`MAX_GRANT_LENGTH`; a `grant` message up to `MAX_GRANT_BYTES`, 8 KiB). The grant is now a signed grant token (docs/design/statenet-permissions.md, S14c), about 500 characters with today's owner numbers, which 512 nearly cut off. Test: `src/runtime/validate.test.ts`.
- **The path matcher moved to `@punyts/state`.** Breaking: `compilePattern`, `matchPattern`, `PathPattern` and `PatternMatch` are no longer exported from `@punyts/stateui-app/core`; import them from `@punyts/state`. The logic engine uses them from there; `writeSteps` and `expressionPaths` stay (`src/core/logic/writtenPaths.ts`). The pattern tests moved with it (state `src/Pattern.test.ts`).
- **The runtime gives stored files' `/paths` URLs: `fileUrl`** (docs/design/statenet-paths-route.md, "The frame's side"). `load` takes `files: { url, grant? }`, the new inbound message `grant` replaces the grant, and the hook `fileUrl(id)` gives `<url>/<id>?g=<grant>` for a UUID id, answering `ui-file-url` (`FILE_URL_EVENT`, `FileUrlRequest`). `isFilesSource`, `isGrant`, `MAX_GRANT_LENGTH` and the types `FileUrl` and `FilesSource` are exported. Tests: `src/runtime/validate.test.ts` ("should take the files of a load and a grant only of their shapes"), `src/runtime/fileUrl.browser.test.ts`.
- **A refused change shows a notice by itself.** When the root node has no `sync.rejected` entry, the dispatcher shows `SYNC_NOTICES.unsaved` (`syncUnsaved`) on the app's `toasts` for rejection code `unsaved` and `SYNC_NOTICES.rejected` (`syncRejected`) for any other, never the reason; a root with its own entry runs it instead, as before. `SYNC_NOTICES` is exported from `@punyts/stateui-app/core`. Tests: `stateui-components/test/composites/app-sync-rejected.browser.test.ts`.
- **Grids export their records as CSV through the host.** The runtime message pair `fileExport` (`source`, `name`, `request`: columns, filters and sort, never rows) and `fileExported` (`rows`, or a file error code), the dispatcher hook `exportFile` answering `ui-file-export` (`FILE_EXPORT_EVENT`, `FileExportRequest`) and `createFileExports` (`src/runtime/fileExport.ts`, `FILE_EXPORT_TIMEOUT_MS`). `@punyts/stateui-app/core` gains `src/core/records/`: the filter and sort a grid shows (`passesFilters`, `readFilters`, `foldText`, `optionLabels`, `cellText`, `fieldValue`, `compareSortValues`, `isSortNothing`, `FILTER_KINDS`, `SORT_DIRECTIONS`, `FIELD_PATTERN`) and the export (`readExportRequest`, `exportColumnsOf`, `exportRecords`, `toCsv`, `EXPORT_SOURCE_PATTERN`, `EXPORT_NAME_PATTERN`, `MAX_EXPORT_ROWS`), so the browser and the authority filter and sort the same way. Formula-like text is guarded with a leading `'`. Tests: `src/core/records/recordExport.test.ts`, `src/runtime/fileExport.browser.test.ts`, `src/runtime/validate.test.ts`.
- **stateui-app reports what it does under `stateui-app.*`.** `stateui-app.validate` (a validation: valid, error and warning counts, the count of each code, ms), `stateui-app.assemble` (an assembly: screens, parts used by kind, error codes, ms), `stateui-app.mount` (app mounted, not mounted, unmounted; screen shown and changed; theme applied, overlay applied, theme switched; the 3D chunk loading, loaded or failed with ms), `stateui-app.command` (an `on` entry's commands, a runtime `command` message), `stateui-app.logic.machine` (a transition: machine, from, to, trigger), `stateui-app.logic.rule` (a rule fired), `stateui-app.logic.table` (a table ran, a `lookup`), `stateui-app.logic.compute` (a compute ran, ms), `stateui-app.logic.effect` (an effect started, finished, failed, cancelled or answered from its cache, with ms) and `stateui-app.build` (a library scanned, each component built or not, the library built). Reports hold names, paths, counts and durations, never values; those on a per-event path check `isReported`. The first `mountApp` on a page turns on the categories `localStorage['punyts.report']` lists and logs them with `consoleLogger` (`startBrowserReporting`, `src/dom/mount/reporting.ts`). Fix: a table input outside its values and a `toggle` of a value that is not a boolean put the value in their failure, which `report.error` logged; they now name its kind. Tests: `src/core/report.test.ts`, `src/dom/mount/reporting.browser.test.ts` ("should turn on the categories localStorage lists at the first mount, log them to the console, and report the app by name only").
- **Inspect in a page finds an app's nodes by path only inside its element.** Fix: `inspect` with `paths` took the first element of each path in the whole document and then dropped it when it was another app's, so with another app before it in the page (a board's own page, or a preview of the same screen) the app's nodes were not found. `nodesOf` takes the root to walk, the app's element with `inPage`. Test: `src/runtime/createRuntime.browser.test.ts` ("should find its own nodes by path when an app before it in the page has the same paths").
- **Inspect in a page finds the app's node under the page's own layers.** With `inPage`, `inspect` at a point looks only at the elements on the way to the app's element or inside it (`nodesAt` with `within`, through `elementsFromPoint`), so an editor's layer laid over the app no longer hides its nodes. Test: `src/runtime/createRuntime.browser.test.ts` ("should find the node at a point under an element of the page laid over the app, as an editor lays its layer").
- **The runtime core takes an app host: `RuntimeCoreOptions.apps`.** `createRuntime` (and `stateuiPage.createRuntime`) passes it to the app it loads as `MountOptions.apps`, so an `embeddedApp` inside an app run by the runtime in a page reaches the page's app host. Test: `src/runtime/createRuntime.browser.test.ts` ("should answer an app asked for inside the loaded app through the app host it was given").
- **The runtime runs in a page as well as in a frame: `createRuntime`.** Breaking: `startRuntime` is now the frame shell around `createRuntime` (`src/runtime/createRuntime.ts`), the runtime apart from how its messages travel: the host hands it messages with `handle` and it sends its own through `post`. With `inPage: true` it mounts the app `embedded` on an element of a larger page, and `inspect` and `watch` find only that app's nodes and answer in its element's own pixels, dividing out a zoom around it. `RuntimeOptions.chunkBase` names where the 3D chunk is loaded from. Tests: `createRuntime.browser.test.ts`, `startRuntime.browser.test.ts`.
- **The page bundle: `window.stateuiPage`.** `npm run build:runtime-bundle` also bundles `runtime-bundle/page-entry.ts` beside the runtime and names it in the manifest (`page`). It registers the component library and sets `window.stateuiPage` (`StateuiPage`, `PAGE_GLOBAL`) with the library, functions, overlays, `mountApp` and `createRuntime` in the page, looking for the 3D chunk beside itself. Test: `runtime-bundle/build.test.ts` ("should write the page bundle beside the runtime, name it in the manifest and replace it on the next build").
- **An app host may attach an app it runs itself: `AttachedApp`.** `AppHost.open` may give `{ attach(request) }` instead of an `OpenedApp`: the host mounts the app in the request's element itself (a live app whose sync client it runs) and gives back the `EmbeddedApp`. Test: `src/dom/embed/answer.browser.test.ts`.
- **An app answers `ui-app-open` and mounts another app inside a node of its page.** `MountOptions.apps` (an `AppHost`) makes `mountApp` answer the bubbling, composed `ui-app-open` event (`APP_OPEN_EVENT`, an `AppOpenRequest`) raised below its host, through `answerAppRequests` (`src/dom/embed/`): the host's `open({ app, screen?, live })` gives an `OpenedApp` (document, library, options, hooks), which is mounted in the request's element with `route: false` and `embedded: true`, on the asked screen, with its own store, resolver and root. A preview gets `OpenedApp.follows`, a live app's store: its `$.data` is copied in at mount and each change after is followed. The request's `onEmit` hears the app's emits and `onNavigate` the screens it moves to itself; a refused or failed open is a warning naming the app. Tests: `stateui-components/test/composites/embedded-app.browser.test.ts`.
- **`MountOptions.embedded` marks an app mounted inside another.** It sets `$.runtime.embedded` to `true`, which the `app` root reads to leave the document title alone. Tests: `stateui-components/test/composites/embedded-app.browser.test.ts` ("should mount the app its host gives on its screen, follow screen, and leave the page title alone").
- **Fix: an app ignores the events of an app mounted inside it.** The dispatcher runs a node's `on` only when the first library element on the event's path belongs to its own store, so a press inside an embedded app no longer runs the page node around it; the `transferFile`, `readFile`, `releaseFile` and `load3d` requests are answered only by the app they are raised in, so an app around it never lends its hooks; one with no hook lets the request go on to the page. Tests: `src/dom/on/dispatcher.browser.test.ts` ("should not answer a request raised in another app’s store, and let it go on"), `stateui-components/test/composites/embedded-app.browser.test.ts` ("should raise emit and navigated from the live app, and not run the page node for the app’s own presses").
- **Apps on different libraries share a page.** `mountApp` passes its library's resolver and its node options to its own root through `mount`, instead of setting them for the whole module and handing them to the latest app. Fix: a node written into an app after another app mounted rendered with the other app's library, and disposing the latest app left the others with no resolver. Tests: `dom/mount/mountApp.browser.test.ts` ("should render two apps on different libraries side by side, and keep one working when the other is disposed").
- **Fix: an interactive card or image is named by its own property.** `SUI-STATE-LABEL` looked for `_label`, which `card` and `image` do not have, so an interactive card with a title (Magnetic's Your apps grids) was warned of. The check takes the shape's naming property, `_label`, else `_alt`, else `_title`, and the message names it. Test: `validate/paint.test.ts`, "should take the name a shape has when it has no _label, as a card is named by its _title".
- **`mountApp` loads the functions the templates of its components name.** Besides the document, it reads the templates of the components the app and its screens place, and of the components those templates place, and loads the function paths they name before the app shows. Fix: a lazily loaded function called only from a component's template was never loaded. Tests: `dom/mount/logic.browser.test.ts` ("should load a function that only a placed component's template names, and show the view once it has loaded").
- **Functions are named by state path, from catalogs the operator installs (hard IP, `docs/design/stateui-hard-ip.md`).** Breaking. A function is at `$.functions.<group>.<name>` (the host's group is `host`) or `$.components.<component>.functions.<name>`, and the value there is a pointer `{ fn: <GUID> }` the runtime provides, never stored or synced. New in `core`: `FunctionCatalog` (`{ name, entries, load(id) }`, the code at once or as a promise), `FunctionEntry` (`id`, `path`, `kind`, `runs`, `summary`, `inputs`, `outputs`), `FunctionTable`, `hostCatalog`, `catalogOf`, `functionPaths` and `isFunctionPath`. `MountOptions.logicFunctions` is replaced by `MountOptions.functions` (the catalogs); `mountApp` loads the functions the document names before its logic starts, effects included. Tests: `core/functions/table.test.ts`, `dom/mount/logic.browser.test.ts` ("should run the compute and expression functions of the catalogs it is given, by path", "should start logic once a lazy catalog has loaded the functions the app names, and load no others").
- **A compute's and an effect's `run` is a function path, and expressions call functions by path.** Breaking: `run: "orders.fetch"` becomes `run: "$.functions.host.ordersFetch"`. `{{ $.functions.host.ridgelineNew(seed) }}` calls through the expression library's `callable`, which `mountApp` and the logic engine pass. Tests: `core/logic/logic.test.ts` ("should let expressions call a function by its path, next to the built-in functions by name"), `core/logic/effects.test.ts`.
- **The validator checks functions.** `SUI-LOGIC-FUNCTION` (a warning) names a path the server does not run, in the logic and, through the new document validator `functions`, anywhere else in the document; `SUI-LOGIC-FUNCTION-FIT` refuses a compute whose inputs or outputs do not fit the function's schemas. Without `functions` in the validation context nothing is checked. Tests: `core/logic/runs.test.ts`, `core/validate/validate.test.ts` ("should warn of each function outside the logic that the server does not run, at its path").
- **`startRuntime` takes `functions`, and the runtime bundle installs the components' catalog.** `RuntimeOptions.functions` is passed to `mountApp`; `runtime-bundle/entry.ts` gives it `COMPONENT_FUNCTIONS` from `@punyts/stateui-components/functions`. Test: `runtime-bundle/build.test.ts`.
- **An app may have no screens.** The blueprint reader no longer refuses an app without screens: `screens: {}` with no `start` is accepted, and a `start` is required only while there are screens (a start with none is refused as before, naming a screen it does not have). `assembleApp` leaves `screens` and `start` out of the document of such an app, which validates. Breaking: `AppBlueprint.start` is optional. Tests: `blueprint.test.ts`, "should accept an app with no screens and no start, and refuse a start then"; `assemble.test.ts`, "should leave screens and start out of the document of an app with no screens, which is then valid".
- **A logic unit says where it runs: `runs: "server" | "browser"`.** Every machine, rule, table, compute unit and effect takes optional `runs` (`LogicSide`, `LOGIC_SIDES`); `readLogic` keeps it on the units it returns. A unit with `runs: "browser"` that is a guard (a rule whose only command is `reject`: it protects the data, and a browser can be bypassed), an effect (its secrets are on the server), has a `call` command (the server answers it) or names a `$.server` path anywhere (a trigger, a command path, an expression: it never reaches a browser) is refused with the new `SUI-LOGIC-RUNS`, at the unit or the command or text that breaks it, and dropped; any other `runs` value is `SUI-LOGIC-SHAPE`. The new `logicFor(logic, side)` gives the units of one side: `server` the units without `runs` and with `runs: "server"`, `browser` those with `runs: "browser"`. `mountApp` in Full mode now starts the browser logic with the browser units only (`startBrowserLogic`'s new `side`), and none when there are none; outside Full mode it runs every unit and ignores `runs`. Tests: `runs.test.ts`; `logic.browser.test.ts`, "should run a browser rule on a person change in Full mode, and not a server rule" and "should run every unit outside Full mode, whatever its runs says".
- **`watched` tells where open popovers are.** The runtime listens for stateui-components' `ui-popover-toggle` and, while a watch is set, adds the boxes of the open popovers (tips, menus, combo lists) as `floating` (at most `MAX_FLOATING`, 16), dropping each once it closes or leaves the page. A host that clips its frame to the watched nodes can then let a popover show past them. Tests: `startRuntime.browser.test.ts`, "should add the box of an open popover to what it tells of the watched nodes, and drop it once closed"; `validate.test.ts`.
- **A `load` names the mode, the language and the screen to open.** `LoadMessage` gains `active` (theme overlays by kind, as `theme` messages name them), `locale` and `open` (`{ screen, params? }`). The runtime applies the theme and the language in the same task as the mount and before it reports changes, so the first frame painted shows them and the host's view is not synced; it then navigates to `open` (a route change it reports) and posts `ready`. Fix: a host that sent the mode after `ready` showed the light theme first. Tests: `startRuntime.browser.test.ts`, `validate.test.ts`.
- **A screen switch takes focus only from inside the app.** Switching screens moves focus to the screen's root only while the app's document has focus. Fix: a host page that navigated its frame (Magnetic's editor selecting a screen) lost the keyboard to the frame, so Escape no longer reached the page. Test: `screens.browser.test.ts`.
- **Dynamic, small and large viewport units in sizes.** A `size` (a placement `height`, an `adhoc` length) and a dimension token's `calc()`, `clamp()`, `min()` or `max()` now take `dvh`, `svh`, `lvh`, `dvw`, `svw` and `lvw` as well as `vw` and `vh`, so a full-height area can use `calc(100dvh - 60px)` and follow a phone browser's toolbar. Fix: the Lumen desktop's surface height was refused with `SUI-LAYOUT-PLACEMENT`. Test: `layout.test.ts`.
- **Reading another app.** `uses.external` names, by alias, another app (its id) and a state path there; the assembled document carries it as `external`. Logic may read `$.external` and run on its changes, and a write there is refused as read only. Tests: `blueprint.test.ts`, `logic.test.ts`.
- **A save waits until it is durable.** A `save-data` or `delete-data` with `as` gives its accepted result once the host says its write is durable (`LogicHost.durable`), by default; `await: 'applied'` gives it at once, and a host without `durable` gives it at once. A failure of durability gives a rejection with its reason. `readLogic` allows `await` only on those two commands, with `as`.
- **Ephemeral paths.** An app and its document take `ephemeral`: state paths (`*` for one segment) whose changes are shared but never stored. `SUI-DOC-EPHEMERAL` reports one that is not a path under `$.app`, `$.screens`, `$.data` or `$.raised`, or a repeat. Tests: `logic.test.ts`, `validate.test.ts`.
- **A model's string field can say `embed: true`.** `FieldDeclaration` takes `embed`, which `readModel` accepts on a string field only (`only a string field can be embedded`) and as true or false; screen and module params still refuse it. A server with embeddings makes that field of each record searchable by meaning; other servers ignore it. Test: `model.test.ts`.
- **An app can carry its own icons.** A blueprint and an assembled document take `icons`: a map of name to `{ outline, filled? }`, each a list of paths in a 24×24 view box (SVG path data, or `{ d, fill?, stroke?, opacity? }`). `appIconProblems` checks them as content: at most 64 icons named in lower-case words, 1 to 16 paths a variant, each path data that parses within `MAX_PATH_DATA_LENGTH`, so no markup, `url(` or other attribute. The blueprint reader reports a problem as `SUI-BLUEPRINT-SHAPE`, the document check as the new `SUI-DOC-ICON`. `assembleApp` copies them into the document. A name of the app's own icons is an icon name before `isIconName` is asked, `mountApp` starts `$.runtime.icons` with them, and the runtime never writes a host icon over one, so an app icon wins over a set icon of the same name. An icon name that is neither now says so in its `SUI-STATE-INVALID` message. Tests: `appIcons.test.ts`, `blueprint.test.ts`, `validate.test.ts`, `assemble.test.ts`, `mountApp.browser.test.ts`, `startRuntime.browser.test.ts`.
- **`size` scales a control's text.** The shared sheet's `size` rules also set `--size-text-scale` (`sm` 0.875, `md` 1, `lg` 1.125), which a component multiplies its own text token by. Before, `size` changed only the height and the icon, so a small field kept body-sized text. Test: `sharedSheet.test.ts`.
- **A growing child of a column may be shorter than its content** (`min-height: 0`), as a growing child of a row may be narrower. In a column of fixed height it takes what is left and can scroll, instead of pushing past the column's end.
- **Panels that fit what they hold, and shape them.**
  - **Size by content.** An `adhoc` child with no `width` is now as wide as its content. Before, it was 0 px wide: every layout-capable component was an inline-size container (for `collapseBelow`), and a container never takes its width from its content. Containment is now `var(--layout-contain, inline-size)`, and an `adhoc` child without `width` sets `--layout-contain: normal` for itself and what it holds.
  - **Stay inside the area.** An `adhoc` child is never wider than its area less its `x` and `right`. It also takes `maxWidth` and `maxHeight`.
  - **Lengths can follow the window.** Every `adhoc` length is now a `size`: a dimension, or `calc()`, `min()`, `max()` or `clamp()` of dimensions, where viewport units may appear (`min(640px, calc(100% - 24px))`).
  - **New shared property `corners`** (`rounded`, `pill` or `square`). `pill` and `square` give `--corner-radius`, which a component's corners use before their own radius.
  - **A shape may narrow a shared property.** A `shared` entry takes `values`, a part of the closed list, which also bounds its `default`. A field, for example, declares only `outline`, `soft` and `ghost` variants.
  - **`wrap: false` keeps a row on one line below `sm`**, where every other row wraps.
  - Tests: `layout.browser.test.ts`, `layoutSheet.test.ts`, `layout.test.ts`, `shared.test.ts`, `sharedSheet.test.ts`, `articulation.test.ts` and the build golden files.
- **An inspected node tells its layout, not only its type.** A node that lays out children (it has a layout host) gives `area` (`InspectedArea`): the host's content box (`rect`), the layout settings as written (`settings`, such as `{ cols: "3", gap: "md" }`), how the children flow now (`flow`: `row`, `column`, `grid` or `free`, so a row collapsed below its breakpoint says `column`), the `gap` between them in pixels, and for a grid or region the sizes of its `columns` and `rows`. An editor can draw the layout itself: its cells, its gaps, its empty tracks. Tests for layout settings that had none: a column's four `align` values, `gap` `none` and `lg`, the default column of a host with no layout, `grow` sharing space 1:2, a grid `rowSpan`, the region areas `n`, `e`, `s`, `w` and `sw`, and a row wrapping below `sm` without `wrap`. Tests: `inspect.browser.test.ts`, `validate.test.ts`, `layout.browser.test.ts`.
- **Bare keys for the host, never while typing; and centring in adhoc.** `KEY_CHORD` takes a key without a modifier (`v`, `-`, `=`) and `escape`; a chord without `mod` goes to the host only while the person is not typing (the focus is not in a text field, a select or editable text, also inside a component), so a host can take single-key tools and a field still gets its letters. The `adhoc` layout has a `center` placement (`x`, `y` or `both`) that holds a child in the middle of the area on an axis whatever its size, over `x` and `y`. Tests: `startRuntime.browser.test.ts`, `validate.test.ts`, `layout.browser.test.ts`, `layout.test.ts`.
- **Watching where nodes are, and panels in corners.** A new pair of messages, `watch` (`{ paths }`) and `watched` (`{ nodes: [{ path, rect }] }`): the runtime tells a page where some nodes are, now and whenever they move or change size, on a timer so a frame its page has clipped still reports. The `adhoc` layout takes `right` and `bottom`, so a child holds to the far edges, as a panel floating in a corner does (with `y` and `bottom` it takes the height between them). Tests: `startRuntime.browser.test.ts`, `validate.test.ts`, `layout.test.ts`.
- **A view can follow the system again.** The `theme` message with `name: "system"` for `mode` (or `motion`) sets `$.theme.active.<kind>` to `system`, so the frame follows `prefers-color-scheme` again; before, `system` was refused as an unknown overlay.
- **Events are state: `$.raised.<node path>.<event>`.** Before it runs a node's `on` entry, the dispatcher writes the event into its own branch, `$.raised.<node path without $.>.<event>` (`$.raised.screens.home.children.save.press`), never into the node's state, so a component that watches its subtree is not disturbed; the app starts with an empty `$.raised`, the runtime protocol syncs the branch (`isWritablePath`), and a logic path may be under `$.raised` (a trigger, or a command that reads an event's data; `SUI-LOGIC-PATH` names it). It is written with the store's `always`: the payload when the event carries data (a row's key, a drawing's `{ key, x, y }`), else `true`. Logic on a server, which sees state and not events, triggers on that path on every occurrence. `change`, `input`, `valid`, `invalid`, `changed` and `query` are not written. `hover` is written only when the document names a `$.raised` path with a `hover` step or a pattern step that matches it (`usesRaisedHover`, the dispatcher's new `recordHover`), and at most every 250 ms per node with the last one landing (`HOVER_THROTTLE_MS`). Code in `src/dom/on/raised.ts`. Tests: `raised.test.ts`, `dispatcher.browser.test.ts`, `startRuntime.browser.test.ts` (a press posts its `$.raised` change before the change its command makes).
- **A press that sets a value it already holds is heard every time.** The `on` commands `set` and `toggle` write with the store's `always`, so a `set` of the value a path already holds still reaches state sync and the logic. `LogicChange` has `explicit`: a change written from outside the logic (the app's own write, a tool's write) fires the units whose trigger is its own path even when it left the value as it was. The logic's own writes are never explicit, so a unit that writes back the value its trigger holds still stops (`unchanged` in the trace). The page's logic (`dom/mount/logic.ts`) marks the app's own writes explicit. Tests: `logic.test.ts`.
- **Asking the frame about its nodes**: a new pair of messages for an editor laid over the frame. The host sends `inspect` (`{ id, at: { x, y } }` or `{ id, paths }`, at most `MAX_INSPECT_NODES`, 50) and the runtime answers `inspected` (`{ id, at?, nodes }`): for a point, the node under it (`at`, found through open shadow roots) and its ancestors, innermost first; for paths, those of them on screen. Each node (`InspectedNode`) has its `path`, `component`, the `layout` type its layout host carries, its `rect` in the frame's viewport and its children's paths and rects (at most `MAX_INSPECT_CHILDREN`, 100), so the host can outline a node and show where a new one would land. Code in `src/runtime/inspect.ts`. Tests: `validate.test.ts`, `startRuntime.browser.test.ts`.
- **Keys for the host**: `load` takes optional `keys`, up to 16 chords such as `mod+shift+e` (`mod` is Ctrl or Cmd; then `shift+`, `alt+` and one letter or digit, with at least one modifier; `KEY_CHORD`, `MAX_KEYS`). While focus is in the app, the runtime stops a keydown that matches one (in the capture phase, so the app never sees it) and posts the new message `key` (`{ key }`). The host can then answer a shortcut such as opening an editor, which it could not hear from inside a frame of another origin. Without `keys` every key reaches the app as before. Tests: `validate.test.ts`, `startRuntime.browser.test.ts` (Ctrl+Shift+E and Cmd+Shift+E are posted and stopped, Ctrl+E reaches the app).
- **`SUI-ON-LINKED`: a command that undoes a link** (fix): a list row checkbox with `"<-checked": "$row.done"` and `on: { change: { command: "toggle", target: "$row.done" } }` never changed the record. The cause was not the `$row` target, which already writes through the slot's `row` alias and the list's `items` link to `$.data.tasks.<key>.done`; it was the two writes: the checkbox wrote `checked`, the link saved `done = true`, then the toggle flipped it back. `validateOn` now reports `SUI-ON-LINKED` (error) for a `set` or `toggle` on `change` or `input` whose target is also the target of one of the node's own `<-` links, naming the command, the event, the target and the link. A toggle without the link, or on another event (a button's `press`), stays valid. Tests: `row.test.ts`, and `rowTargets.browser.test.ts` (a toggle on `$row.done` through the aliases a list makes changes the `$.data` record on every press).
- **The runtime bundle lists its components**: `manifest.json` of `npm run build:runtime-bundle` now holds `components`, the sorted names of the catalog the bundle was built with (`RuntimeBundleManifest.components`), so a server can tell a bundle older than the component library. Test: `runtime-bundle/build.test.ts`.
- **Heights in a layout and a clipped `adhoc` area**: a child of a `column`, `row` or `grid` may set `placement.height` (a new field spec type `size`: a dimension or a `calc()`, `min()`, `max()` or `clamp()` of them, where viewport lengths may appear, never a token reference), drawn as `block-size` from typed `attr()`; in a column it does not shrink. A record view or an `adhoc` area, which have no height of their own, can now be sized by the document instead of host code. `adhoc` takes the setting `clip` (boolean, `overflow: clip`), so a child that reaches past the area is cut at its edge.
- **A placement can be linked**: a node may set `"<-placement": "<path>"`, and the child is placed by the object at that path and moves when it changes. The `placement` validator checks only where a linked placement sits (`SUI-LAYOUT-PARENT`, `SUI-LAYOUT-ROOT`), and `validateNode` no longer reports `<-placement` as an unknown property. A link to one field (`<-x` inside `placement`) stays `SUI-LAYOUT-FIELD`. The Lumen desktop of the example links each window to its record and drops its host bridge. Tests: `layout.test.ts`, `layout.browser.test.ts`.
- **Stacking in an `adhoc` layout**: `adhoc` placement takes `z`, an integer 0 to 999, drawn as `z-index` (typed `attr()`, like `x` and `y`), so a child with a higher `z` is drawn over one with a lower; before, the last child always covered the others. The desktop example brings a window to the front with it. Tests: `layout.test.ts`, `layoutSheet.test.ts`.
- **A hidden host stays hidden** (fix): the shared sheet's `:host([hidden])` rule is now `display: none !important`. The component's own sheet comes after it, so a rule there of the same specificity (the `text` component's `:host([element=span]) { display: inline }`) showed a host with `hidden`, such as a `text` whose `<-hidden` link was true. Test: `sharedSheet.test.ts`; the build fixtures' expected output changed with it.
- **Effects and request tokens** (L3.5 of the logic epic 3): a new unit kind `effects` (`LogicEffect`: `request`, `run`, `status`, optional `records { into, key }`, `window`, `value`, `cache`) turns a request in state into a result in state. Writing a value at `request` starts it; its token is a hash of the request in canonical JSON (`requestToken`, `canonicalJson`), so equal requests share one. Effects settle after a run (a start, a change, a timer, an answer), never inside a chain: a new token aborts the running call (its `AbortSignal`) and an answer whose token is no longer current is dropped. `status` gets `{ token, state, total?, reason?, at }` (`LogicEffectStatus`; `loading`, `ready`, `error`, `idle` once the request is removed). The answer (`LogicEffectAnswer`: `{ first?, records?, total?, value? }`) commits in one go: records merged into the data map `records.into` by their `key` field, the record view `window` filled by position from `first` in the answer's order (the records property the host names, each row with its primary key in the view's `key` field) with `total`, the value, and the status; a thrown error or a refused commit is `state: error` with the reason. A change to a record of `records.into` rewrites the window rows that hold its key. The last `cache` answers (at most `MAX_EFFECT_CACHE`, 200) are kept in memory by token, and a request with a kept token refills the window from the records map with no call. An answer already in state at start (same token, `ready` or `error`) is kept. Functions come from `LogicFunctions.effects` (`LogicEffectFunction`, `(request, { signal }) => Promise<answer>`), else `LogicHost.effect` (`LogicEffectRequest`), else the effect fails (`logic.failed`, kind `effect`). `records.into` may be a `$.server` map, which keeps the records on the app server in Full mode. New: trace cause `effect`, unit kind `effect`, `LogicEngine.effects()` (`LogicEffectInfo`: token, running, cache size); `logicRunOrder` lists effects (no position), `readLogic` checks them (`SUI-LOGIC-FUNCTION` for an unregistered `run`), and logic modules, blueprints and `assembleApp` take `effects`. Tests: `effects.test.ts` (a fake effect with answers released by the test, for cancelling and stale answers), `logic.browser.test.ts`.
- **Compute functions** (L3.4 of the logic epic 3): a new unit kind `computes` (`LogicDocument.computes`, `LogicCompute`): `{ inputs, run, outputs }`, run like a table but by a function the host registers under the name `run`. Inputs are paths (`{name}` steps capture, so it runs per record) or `{ path | value }` (`LogicComputeInput`; `values` and `breaks` are for tables); the function gets a copy of the input values by name and returns output values by name, and only the declared outputs that differ from state are written, in one commit. A function that is not registered, throws or returns no object fails the unit (`logic.failed`, kind `compute`) and writes nothing. Hosts register code by name in `LogicFunctions` (`compute` and `expressions`; types `LogicComputeFunction`, `LogicExpressionFunction`): `LogicHost.functions` for the engine, the new `MountOptions.logicFunctions` for the browser. Expression functions are callable in every `{{ … }}` of the logic; one named like a built-in is not used and is reported as a `compute` failure. `readLogic` takes `functions` and warns `SUI-LOGIC-FUNCTION` for a `run` the host has not registered; `SUI-LOGIC-CYCLE` now covers tables and computes together, and `logicRunOrder` places computes after tables. Logic modules, blueprints and `assembleApp` take `computes` next to `tables`.
- **Compiled lookup tables, rows and values from data** (L3.2 and L3.3 of the logic epic 3, breaking): a table is now `{ inputs, outputs, rows }` and only writes values; the epic 2 form (`when`, row `match`/`if`/`do`) is gone, and its row commands belong in rules and machines that listen to the outputs. An input is a path (a plain input, read in output values as `$name`) or `{ path | value, values | breaks }` (a key input): `values` lists its values (`"*"` for any other) or takes the keys of a data map (`{ keys }`), `breaks` splits a number into buckets. A row gives conditions for key inputs (a value, a list of values, `"*"`, or `">=b"`/`"<b"` with a break) and values for outputs (literals or templates). Rows compile (`compileTable`, new `src/core/logic/table.ts`) into one cell per combination, up to `MAX_TABLE_CELLS` (4096), each holding its first-match row, so a lookup is one index per input and one array read. New codes: `SUI-LOGIC-GAP` (error, names up to three combinations no row covers), `SUI-LOGIC-UNREACHABLE` and `SUI-LOGIC-SIZE` (warnings; a larger table matches its rows in order at run time) and `SUI-LOGIC-CYCLE` (error: tables that feed each other; they are dropped). Inputs are the triggers and outputs the writes, so `logicRunOrder` and the chain order place a table after what feeds it. A table runs per record when its input paths capture (`{id}`), for the records whose inputs changed, writes only outputs that differ from state in one commit, runs in the derive pass at start, skips while a key input has no value and fails (`logic.failed`) on a value its input does not list. `rows: { from }` takes the rows from a data map (ordered by an `order` field, else by key); with it or a `{ keys }` input the table compiles again when that data changes, and a version that does not compile or has a gap fails and keeps the last good rows. Expressions get `lookup(name, ...inputs)`, the winning row's outputs without writing (new `Scope.functions`). The trace notes a table's row, and `unchanged` when its outputs already hold it. Exports: `LogicTableInput`, `LogicTableRow`, `MAX_TABLE_CELLS`, `compileTable` (and from `core/logic` also `OTHER_VALUE`, `tableColumns`, `tableReads`, `expressionPaths`); `LogicRow` is removed. Tests: `table.test.ts` (with a property test that compiled lookups equal first-match), the lookup tables block of `logic.test.ts`.
- **Path index for dispatch** (L3.1 of the logic epic 3): the engine keeps the trigger paths of every transition and guard in a tree keyed by path step (`PathIndex`), so a change is tried only against the transitions whose paths can match it, at, below or above the change, instead of against every unit. Behaviour, run order and the trace are unchanged; dispatching one change no longer grows with the number of rules.
- **An app is its screens** (breaking): there is no shell and no `outlet`. In an app with screens `$.app` is an `app` node (`APP_COMPONENT`): its `layout` places the screens, which mount as `<sui-node state="$.screens.{name}" data-sui-screen="{name}">` directly in the app element's `[layout-host]` (each screen root's `placement` is checked against the app layout), and it holds the app-wide things (title, `toasts`, app events) and no `children`. Switching screens moves focus to the new screen's root. The `outlet` document validator and `SUI-SHELL-OUTLET` (family `SUI-SHELL`) are replaced by the `app` validator (`validateAppRoot`) and `SUI-APP-ROOT` (family `SUI-APP`); `OUTLET_COMPONENT` and `findOutlet` by `APP_COMPONENT` and `findAppNodes`. `AppBlueprint.shell` is now `AppBlueprint.app`; `PATTERN_KINDS` is `['screen']`. `splitDocument` turns only a root hidden-strip `tabs` into screens and gives every converted app an `app` node. A document without screens may still have any single tree at `$.app`.
- **3D, release 3A: documentation, first pass** (G3.11 of the graphics epic 3): checked that the README documents what release 3A built here (the `load.chunks` field, the `load3d` hook, `ui-load-3d`, `Load3dError`, `SUI-RUN-3D` and `SUI-DOC-LIMIT-SCENES`); the `SUI-RUN-3D` paragraph names the reasons built since G3.3 (`no_webgl`, `context_lost` and the refused models) where it said "later", and the 3D chunk paragraph now points to the custom-host steps and the release checklist (publish order `@punyts/stateui-3d`, `@punyts/stateui-components`, this package, `@punyts/stateui-mcp`) in the `@punyts/stateui-3d` README. Documentation only; the version stays 0.1.0.
- **Loading the 3D chunk** (G3.3 of the graphics epic 3): `load` takes optional `chunks` (`{ "3d"?: hash }`, type `RuntimeChunks`; `CHUNK_NAMES` and `CHUNK_HASH_PATTERN` in `limits.ts` bound it, and a `load` with another name or a bad hash is dropped). With a `3d` hash `startRuntime` gives the dispatcher the hook `load3d` (`createChunkLoader` in `src/runtime/load3d.ts`): one `<script src="./<hash>.js">` for the life of the runtime, resolving with `globalThis.__stateui3d` and rejecting with a `Load3dError` (`load_failed`, `script_error`, `timeout` after `CHUNK_LOAD_TIMEOUT_MS`, 15 s); later calls return the same promise, and an error the chunk throws while it loads is not posted as `SUI-RUN-BINDING`. The dispatcher answers the bubbling, composed `ui-load-3d` event (`LOAD_3D_EVENT`, detail `Load3dRequest` `{ respond }`) with `hooks.load3d`; without the hook the event goes unanswered. New error `SUI-RUN-3D` ("The {component} at {path} cannot draw in 3D: {reason}") for the component library's `scene3d`, in `ERROR_CATALOG`, the code list test and the README. Tests: `validate.test.ts`, `load3d.test.ts`, `load3d.browser.test.ts` (fake chunk scripts in `src/runtime/fixtures/chunk3d`), `dispatcher.browser.test.ts`.
- **More than 16 scenes** (G3.4 of the graphics epic 3): new warning `SUI-DOC-LIMIT-SCENES` ("One page at {path} shows {actual} scene3d nodes; Chromium keeps at most {limit} WebGL contexts per page, so the oldest scenes show their _fallback text") and a document validator `scenes` (`validateSceneCount`, registered after `label`; `MAX_SCENES_PER_PAGE` = 16 and `SCENE3D_COMPONENT` exported from `core`). A page is the `app` tree with one screen: a shell over 16 `scene3d` nodes is warned once at `$.app`, otherwise each screen whose scenes and the shell's are over 16 is warned at `$.screens.{name}`. The document stays valid. The 3D components and their shapes are in the component library; the existing `vector`, `range`, `fields` and `fileRef` validators needed no change.
- **Graphics documentation, second pass** (G1.11 of the graphics epic 1, release 1B): the README's Graphics index says a `fields` field may take a list of types (`transition.duration`), names the shape events (`press`, `hover`, `dragEnd`) and that a drag writes the position itself before `dragEnd`, and names the file-read pieces (`readFile`, `ui-file-read`, `fileRead`, `fileData`). Documentation only.
- **`paintField` background files** (G2.9b of the graphics epic 2, release 2B): new error `SUI-RUN-FILE` ("The {component} at {path} cannot use its file: {reason}"), which the component library's `paintField` reports for a background file that is missing, cannot be read or does not decode (the reason is the read's code or `not_an_image`). In `ERROR_CATALOG`, the code list test and the README. The `fileRef` validator without `dataUrl` now leaves a string that is not a `data:` URL to the property's other validators (it refused every string before), so `color` and `fileRef` together on a `["string", "object"]` property take a colour or a file reference; a `data:` URL without `dataUrl` is still refused. Test in `src/core/shape/validators.test.ts`.
- **Validator `eachOf`** (G2.6b of the graphics epic 2): a new validator for array properties, `{ "eachOf": [values] }` (a non-empty list): every entry of the array is one of the values (an empty array passes). A value that fails it is `SUI-STATE-INVALID`; options that are not a non-empty list, or a property that is not an array, are `SUI-BUILD-SHAPE`. `paintField` uses it so a `tools` list naming a tool the painting engine lacks is refused.
- **Field of several types** (G1.8 of the graphics epic 1): a field of the `fields` validator may give `type` as a list of distinct types (`["number", "string"]`), so `transition.duration` takes a number of milliseconds or a `motion.duration.*` name. With a list, `values` restricts only a value of a type its entries have, each validator checks only a value of a type it applies to, and a validator must apply to at least one of the types (else `SUI-BUILD-SHAPE`, as an empty, repeated or unknown type is). `ObjectField.type` is `ObjectFieldType | ObjectFieldType[]`; the catalog samples such a field as its first type. A field of one type is checked as before.
- **`paintField` documentation** (G2.11 of the graphics epic 2, release 2B): the README's file release paragraph names `paintField` as the field that releases the painting it replaced and the `DELETE /apps/:appId/files/:fileId` route the stateui-mcp live view sends a `fileRelease` to. Documentation only.
- **Graphics documentation, first pass** (G1.11 of the graphics epic 1, release 1A): the README has a Graphics section that indexes what this package holds for drawings (the shape tier, the graphics validators, the paint and label checks, `SUI-RUN-DRAW` and `SUI-RUN-CAP`, shape events, path geometry, file reads) and points to the component library and the MCP server for the rest.
- **Shape events** (G1.7 of the graphics epic 1): the dispatcher now also hears the events shape components declare (`press`, `hover`, `dragEnd`). When an event's `detail` has a string `shape` below the state path of the element that raised it, the `on` entry of that shape node runs (frames from the root down to it); a `shape` outside that subtree runs nothing and is reported as `SUI-RUN-DRAW` with the element's path. For a `drawRepeat` copy (`<repeat>.rows.<key>`, or a shape inside one) the entry of the matching row template node runs, with `$row` at the copy's record and relative targets resolving against the frames down to the repeat. New `recordKeys(records)` and type `RecordKey` (from `core`, moved from the component library's row binder so both name copies the same way). Tests in `src/dom/on/dispatcher.browser.test.ts` and `src/core/on/recordKeys.test.ts`; README under Events.
- **File release** (G2.5 of the graphics epic 2): new messages `fileRelease` (runtime to host: `requestId`, `id`) and `fileReleased` (host to runtime: `requestId` and `ok: true`, or `ok: false` with a code of `FILE_ERROR_CODES` and a message; `fileResult` could not be reused, its `ok: true` form requires a file reference), in `OUTBOUND_TYPES` and `INBOUND_TYPES`, with the 2 KiB JSON limit (`MAX_FILE_JSON_BYTES`) in `MESSAGE_BYTE_LIMITS` and their field checks in `validateMessage`. `createFileTransfers` (`src/runtime/fileTransfer.ts`) gains `releaseFile(id)` and `released(message)`: a release resolves on an `ok` answer and rejects with a `FileTransferError` (the host's code, `offline` after `FILE_RELEASE_TIMEOUT_MS`, which is the transfer idle timeout `FILE_IDLE_TIMEOUT_MS`, `internal` when it could not be posted, `cancelled` on `cancelAll`); the port gains `sendRelease`. `startRuntime` gives the dispatcher the hook `releaseFile` (type `ReleaseFile`, exported from the runtime) and, after an `ok` answer, drops the read cache's bytes of that id (new `FileReads.forget(id)`). The dispatcher answers the bubbling, composed `ui-file-release` event (`FILE_RELEASE_EVENT`, detail `FileReleaseRequest` `{ id, respond }`, both exported from `./dom`) with `hooks.releaseFile`; an unanswered event means no host takes releases. No new error codes. Tests: `validate.test.ts`, `fileRead.test.ts`, `fileRelease.browser.test.ts` (the round trip with a fake host).
- **SVG renderer** (G1.5 of the graphics epic 1): new error `SUI-RUN-DRAW` ("Shape at {path} cannot be drawn as written: {reason}"), which the component library's `drawing` reports once per shape it leaves out (a resolved value it cannot draw, a node that is not a 2D shape) and per linked colour that is not a colour. In `ERROR_CATALOG`, the code list test and the README.
- **Row binder cap** (G1.4c of the graphics epic 1): new error `SUI-RUN-CAP` ("The {component} at {path} has {actual} records, more than the {limit} the {name} renderer draws; only the first {limit} are drawn"), for the component library's `drawRepeat` when its records are over the renderer's cap (2,000 in SVG, 20,000 on canvas). No other change.
- **File reads into the frame** (G1.9 of the graphics epic 1): new messages `fileRead` (runtime to host: `requestId`, `id`) and `fileData` (host to runtime: `requestId`, `ok`, the `FileReference` and `data`, an `ArrayBuffer` of `file.size` bytes in the transfer list, or a code of `FILE_ERROR_CODES` and a message), in `OUTBOUND_TYPES` and `INBOUND_TYPES`, with the 2 KiB JSON limit (`MAX_FILE_JSON_BYTES`) in `MESSAGE_BYTE_LIMITS` and a buffer of at most `MAX_FILE_BYTES` (10 MiB); `validateMessage` drops and counts a bigger buffer as `oversized` and a buffer that differs from `file.size` as `invalid`. `startRuntime` gives the dispatcher the hook `readFile(id, { signal? })` (new `src/runtime/fileRead.ts`, `createFileReads`; types `ReadFile`, `ReadFileOptions`, `FileData` exported from the runtime): reads of one id share one `fileRead`, a read rejects with a `FileTransferError` (`cancelled` on abort, `offline` after `FILE_READ_TIMEOUT_MS` = 30 s, the host's code otherwise), and the bytes are cached by id up to `FILE_CACHE_BYTES` (50 MiB, unused files first, then least recently read) and released a second after a change once no value of `$.app`, `$.screens` or `$.data` holds the id (the definition of stateui-mcp's `isFileReferenced`). The dispatcher answers the bubbling, composed `ui-file-read` event (`FILE_READ_EVENT`, detail `FileReadRequest` `{ id, signal?, respond }`, both exported from `./dom`) with `hooks.readFile`, as it answers `ui-file-transfer`; an unanswered event is the component's `offline` error. No new error codes. Tests: `validate.test.ts`, `fileRead.test.ts`, `fileRead.browser.test.ts`, `dispatcher.browser.test.ts`.
- **Paint and label checks** (G1.3 of the graphics epic 1): two document validators, registered after `step`. `paint` (`validatePaints`) reads every written value of a `color` property (also in map items, such as a gradient stop): a paint name the nearest ancestor's `paints` does not define is `SUI-STATE-PAINT`, a `{token}` the theme does not have is `SUI-STATE-TOKEN` (new codes, errors, at the property's path). The token check uses the new optional `hasToken(name)` of `ValidateDocumentOptions` and `DocumentValidationContext`; `themeTokenLookup(library)` (from `core`) builds it from the default tokens and the root components' tokens; without it tokens are checked by syntax only. Linked values (`<-fill`) are not read. `label` (`validateShapeLabels`) warns `SUI-STATE-LABEL` (new code) for an `interactive: true` node without a `_label`. `PAINTS_PROPERTY` is exported. Shape-tier components declare no component tokens (the design's "Theme and tokens" names only `drawing.background` among the 2D tokens), so token collection stays root-only. The catalog entry of a shape component now keeps its top-level `childComponents` (in `shape` and on the entry), so a group shape such as `drawGroup` takes the shapes it names in its `children` once built; only that entry of the built catalog changes.
- **Shared drawing model: paint** (G1.4b of the graphics epic 1): `colorForm(value)` (exported from `core`, with the type `ColorForm`) gives the form of a `color` value: `token`, `literal` (as the theme's colour check reads it) or `paint`, and undefined for anything else. A literal wins over a paint name, so `transparent` is a colour. The `color` validator uses it, and so do the `paint` document check and the component library's runtime paint resolution, so the three agree. Tests in `validators.test.ts`.
- **Shared shape partials** (G1.2c of the graphics epic 1): a `state.json` (root or shape tier) may list `includes`, names of partial files `<name>.json` (`properties`, `events` and `tokens` only) in the folder of the new `BuildOptions.sharedShapeDir`, merged under the file's own before the shape is read; an own property or token wins, the events are the own ones then the included ones not listed. `parseShape(json, file, options?)` takes `{ partials }` (`ParseShapeOptions`, `ShapePartials`), and `applyShapeIncludes`, `SHAPE_PARTIAL_NAME` and `SHAPE_PARTIAL_KEYS` are exported from the shape module. A bad `includes` list, an unknown partial, a partial with another key or not valid JSON, and a property or token two partials declare are `SUI-BUILD-SHAPE` (no new codes). The catalog shows the merged shape; builds without `includes` are unchanged.
- **Graphics validators** (G1.2b of the graphics epic 1): `VALIDATORS` gains `color` (hex, `rgb()`, `rgba()`, `hsl()`, `hsla()`, a token reference `{group.name}` by syntax only, or a paint name; at most `MAX_COLOR_LENGTH` = 100 characters), `pathData` (parses with `parsePathData`, at most `MAX_PATH_DATA_LENGTH` = 4000 characters and `MAX_PATH_COMMANDS` = 2000 commands; empty or blank data is refused, since a path with no commands draws nothing, although the parser itself reads it as no commands), `points` (at most `MAX_POINTS` = 10000 `[x, y]` pairs of finite numbers), `vector` (option `2` or `3`: exactly that many finite numbers), `fields` (an object of only the listed fields, each `{ type, values?, required?, validators? }` with `type` one of `OBJECT_FIELD_TYPES` and `validators` from `color`, `pathData`, `points`, `vector`, `fields`, `fileRef`, `range`, `oneOf`) and `fileRef` (`{ types, dataUrl? }`: a closed `{ id, name, size, type }` with a UUID id, a non-negative integer size and a listed type; with `dataUrl: true` also a `data:` URL of a listed image type). `color`, `pathData` and `points` take `true` as options. A graphics validator passes a value of a type it does not apply to, so a property of several types (`["string", "object"]`) is checked by type. A refused value is `SUI-STATE-INVALID` at the property's state path; no new error codes. The catalog keeps every option (the field list of `fields` included), and an entry's `example` now gives a value that passes these validators for a required property. New exports from `core`: `MAX_COLOR_LENGTH`, `MAX_PATH_DATA_LENGTH`, `MAX_PATH_COMMANDS`, `MAX_POINTS`, `OBJECT_FIELD_TYPES` and the types `ObjectField`, `ObjectFieldType`, `FieldValidators`, `FileRefOptions`; the theme's colour check `isColor` is exported from `core/theme/value.ts` (not from `core`). Libraries that use none of them build byte-identical.
- **Paths** (G1.2 of the graphics epic 1): new `src/core/geometry/` (no DOM), exported from `core`: `parsePathData(text)` parses SVG path data (`M L H V C S Q T A Z`, absolute and relative, implicit repeats, arc flags without separators) into typed `PathCommand`s, or gives `{ ok: false, index }` at the first bad character (a stray character, a missing argument or arc flag, a number that is not finite, data that does not start with a moveto); `flattenPath(commands, tolerance)` gives polylines per subpath (`FlatSubpath`) within the tolerance, at most `MAX_FLATTEN_SEGMENTS` segments per curve; `pathBounds(commands)` gives the exact bounds. Types `PathPoint`, `PathCommandType`, `PathDataResult`, `PathBounds`. No new error codes.
- **Shape components in the resolver, mount, dispatcher and validator** (G1.1b of the graphics epic 1): `LibraryEntry` gains `ShapeEntry` (`{ tier: 'shape', shape }`, no tag; exported type) and `libraryFromCatalog` and the build's library (pattern and composed checks) keep shape entries instead of leaving them out. `entryShape(entry)` (exported from `core`) gives the shape of a root or shape entry; the resolver merges a shape node over its shape's defaults, and the tree, link, `on`, layout, locale, node-theme, logic-index, command-target and runtime-property code reads a shape node's properties as a root one's. A shape is never an element: `componentTags` (`src/dom/on/dispatcher.ts`, the dispatcher's tags) lists none for it, and the validator reports a shape node in a slot whose `childComponents` does not name it, in a slot with no `childComponents` (the message ends "it takes no shapes") or at the root of the app or a screen as `SUI-NODE-CHILD` at its state path, so `mountApp` mounts nothing for it; `writeNode` refuses such a node with the same error (`refusedChildren`, `childRefusal`, `isShapeComponent` in `src/core/validate/tree.ts`). Component tokens of shapes are not collected yet.
- **Shape components** (G1.1 of the graphics epic 1): a component folder with only `<name>.state.json` (and locale overlays) is a shape component, `tier: "shape"` (`ComponentTier` gains `'shape'`; `ScannedComponent.tag` is absent for it). The build checks its state file, search keys and overlays as a root component's, writes its overlays, and gives it a `ShapeCatalogEntry` (`shapeEntry`, exported type from `./build`) with `summary`, the search keys, `shape`, `own`, `content`, `events`, `locales`, `example` and `tokens`; it writes no module, register entry or CSS for it, and `built` does not list it. A state file with a stylesheet or controller but no view is the new `SUI-BUILD-TIER-SHAPE`. Resolving, validating and mounting shape nodes come with G1.1b: until then `libraryFromCatalog` and the build's pattern check leave shape entries out. Libraries without shape folders build byte-identical. The build fixture library gained the shape `dotMarker`.
- **Layout tests after phone-width rows**: three row tests of `layout.browser.test.ts` used rows of 100–160px, which wrap since rows below the `sm` breakpoint always wrap; they now use 500px rows. Behavior is unchanged.
- **`https:` URLs** (owner decision after the field test of the search-first epic 2): the URL rule (`isSafeUrl`) accepts an `https:` URL with a host and no user info, so a `url` property can name a picture on the web; `http:`, `//host` and every other scheme are still refused. A component narrows it with its `pattern` (`image` and `avatar` take `data:` and `https:`, `link` stays in the app). The pattern input limit (10000 characters) still applies to every value, `data:` images included. Hosts that load apps must allow the images: `img-src data: https:` in the runtime page's policy (stateui-mcp does).
- **The pattern input limit is named** (field test): a `SUI-STATE-INVALID` for a pattern-checked value longer than `MAX_PATTERN_INPUT` (10000 characters; a large `data:` image on `image.src`) now ends with `: the value is N characters, over the 10000 a pattern-checked value may have`. The code and path are unchanged.
- **Deriving rules run at start** (field test of the search-first epic 2): `LogicEngine.start(options?)` runs, before arming timers, each rule or table that only derives values (no machine; every trigger a `path` without `was` or `after`; every command `set`, `merge`, `copy` or `query`), once for every concrete path its trigger matches, in chain order, traced with the cause `start`. A count or total bound to data that was already there used to stay at its default until the first change. Side-effect rules still wait for a change. `start({ derive: false })` skips the pass and the new `LogicEngine.derive()` runs it.
- **Fix: a screen's `on` command on a shell node** (field test): a command target under `$.app` (such as `$.app.children.toasts`) from a node of a screen was resolved against the screen and not found; it is now found from the shell's root, and a target under another screen from that screen's root.
- **Links and menu items are route-checked** (field test): the `route` validator checks a node whose component has a string `screen` property (`link`, `menuItem`) with `checkNavigate`, in the shell and each screen: `SUI-ROUTE-SCREEN` at `<node>.screen` for a screen that does not exist (naming the nearest), `SUI-ROUTE-PARAMS` at `<node>.params`. A misspelt screen used to pass and fail only on a click.
- **A theme's own light and dark** (S2.7b of the search-first epic 2): a `mode` overlay of `themes` (or of a theme of `appThemes`) named `light`, `dark` or `contrast` is no longer a `SUI-THEME-OVERLAY` clash. `buildOverlayCatalog` merges its tokens over the shipped mode of that name, checks the merged tree, and puts it in the shipped one's place, so `system` and an explicit `mode` pick the theme's own. A clash with a shipped `brand` or `motion` name is still an error. Base theme tokens still apply after the mode, so a colour that differs by mode belongs in the mode overlays.
- **Theme presets in the build** (S2.7a of the search-first epic 2): `BuildOptions.presetsDir`, a folder of `<name>.preset.json` theme parts with a one-line `summary`, is read after the components; each preset is checked with `readPreset` (shape, `validateTokens`, `validateThemeOverlay`) and goes into a new top-level `themePresets` section of `catalog.json` (`[]` without the option). New errors `SUI-PRESET-SHAPE` and `SUI-PRESET-FILE`, in a new `SUI-PRESET` family. `buildPresets` and `readPreset` are exported from `./build`. The committed `expected/catalog.json` gained `"themePresets": []`.
- **Pattern check fixes** (found with the first library patterns, S2.3 of the search-first epic 2): `checkPattern` now passes the row context to `validateNode`, so `$row` links inside a row template (a `row: true` slot) and its children are accepted, as `validateDocument` accepts them; and it reports a child that its slot's `childComponents` does not accept, naming the components the slot takes.
- **Patterns in the build** (S2.1b of the search-first epic 2): `BuildOptions.patternsDir`, a folder of `<kind>/<name>/<name>.pattern.json`, is read after the components are built; each pattern is read, checked against the built library and for repeated purposes, and the ones that pass go into the new top-level `patterns` of `catalog.json` (`Catalog.patterns`, entries `PatternCatalogEntry` with the sorted `components` the tree uses), which is `[]` without the option. A file in the wrong place is the new `SUI-PATTERN-FILE`. New exports: `buildPatterns` and `BuiltPatterns` from `./build`, `patternComponents` from `core`. `emitCatalog` takes the patterns as a third argument.
- **Patterns** (S2.1a of the search-first epic 2): `readPattern`, `checkPattern`, `checkPatternPurposes` and `applyPattern` in `src/core/convention/patterns.ts`, exported from `core`, read, check and apply a `*.pattern.json` of kind `shell` or `screen` (`PATTERN_KINDS`): a tree with `slots` and `params` (types `PATTERN_PARAM_TYPES`) mapping names to tree paths. New code family `SUI-PATTERN` with `SUI-PATTERN-SHAPE` (the file and tree) and `SUI-PATTERN-PARAM` (applying values). `PatternParam.type` is now a `PatternParamType` and `PatternPart.kind` a `PatternKind`. `SUI-BUILD-PATTERN` keeps its meaning, a bad regular expression in a shape.
- **Errors name the allowed keys** (from the measured builds, where most failed writes were guesses): `SUI-LAYOUT-SETTING` now ends with the settings of the layout type (`…: the column layout takes "type", "gap", "align"`; `the adhoc layout takes only "type"`), and a `SUI-LOGIC-SHAPE` for an unknown key lists the keys allowed at that place (`unknown key "zz" (the keys here are "when", "do")`). Codes and paths are unchanged.
- **Rows wrap on a phone** (phone-width fix from the measured builds): below the `sm` breakpoint (a container narrower than 480px) a `row` wraps whether or not it names `wrap`, and no row item is wider than its row (`max-inline-size: 100%`). A header of a brand, links and a cart, whose items keep their width beside a growing spacer, was cut off at the right edge. A row that names `collapseBelow` still stacks. Wider rows are unchanged.
- **Default gap** (spacing fix from the measured builds): a `column`, `row`, `grid` or `region` container whose layout names no `gap` now has the `md` gap (`DEFAULT_GAP`, `var(--ui-space-gap-md)`) instead of none; `gap: "none"` still gives 0. A layout host whose node sets no `layout` stacks its children as a column with the same gap (`[layout-host]:where(:not([layout]))` in the base sheet, at the specificity of `[layout-host]`, so a component's own rule such as a hidden empty body still wins). Agents rarely set `gap`, so siblings touched.
- **`logicRunOrder`** (O3.5 of the owner-tree epic 3): `logicRunOrder(logic)`, exported from `core`, lists the units of a logic document in the order the engine looks them up for a change (a unit after the units that write under its trigger path), each with its 1-based `position` and the `$.` paths it `reads` (triggers, table inputs, command `from`) and `writes` (command targets, a machine's state path), then the guards without a position (type `LogicUnitPlace`). The engine builds its units with the same code, so the order is the one it runs. Behavior is unchanged.
- **Shared datasets need Full mode** (O2.9 of the owner-tree epic 2): `validateApp` with `mode: "persisted"` reports each binding to a shared dataset as `SUI-SYNC-SHARED` (new family `SUI-SYNC`) at `$.uses.data.{binding}`; `checkSharedData(blueprint, mode)` is exported from `core`. `LogicHost.guard(change)` is a host's own refusal, asked after the guard rules; `save-data` and `delete-data` give its reason as their `rejected` result.
- **`queryRecords`** (O2.6 of the owner-tree epic 2): the filter, sort and window of the logic `query` command as an exported function of `core` (`core/logic/query.ts`, types `RecordQuery` and `RecordQueryResult`), which the `query` command now uses. Behavior is unchanged.
- **Instances in the runtime** (O2.11 of the owner-tree epic 2): the `load` message takes `instance` (an `AppInstance`), passed to `mountApp` as `MountOptions.instance`. A host `write` may reach `$.screens` (a whole node below `$.screens.{name}` is mounted as below `$.app`), and changes and writes of `$.screens` and `$.route` pass validation; a write of `$.route` is refused by the store, which protects it.
- **Converter** (O1.10): `splitDocument` turns a stored single document (and its state snapshot) into an app blueprint, a theme, datasets with inferred models and owner components, splitting a hidden-strip `tabs` into one screen per tab; `report` lists what it cannot convert, and such an app gets no parts.
- **Theme switching** (O1.13): a new document key `appThemes` (every theme of `uses.themes` by name, filled by `assembleApp`) and `$.theme.active.theme`, which picks one at run time; the theme step rebuilds the tokens on a switch and carries the overlay names over (`activeAfterSwitch`). An unlisted name is `SUI-STATE-INVALID` and set back. `buildOverlayCatalog` takes the base path of its errors. The persona instance keeps the choice and falls back with `SUI-INSTANCE-STALE`.
- **Persona instances** (O1.9): `MountOptions.instance` (an `AppInstance`: `app`, `screens`, `route`, `theme.active`, `data`) is laid over the definition at mount with the new `layInstance`; `diffInstance` gives the sparse difference of two states. A stale screen or overlay name falls back with the new warning `SUI-INSTANCE-STALE` (family `SUI-INSTANCE`). `MountContext` gains `instanceActive`, which the theme step lays over the document's active names.
- **Models and modules in `assembleApp`** (O1.12): `logic` is the app's units plus each module of `uses.logic`, instantiated with its params; a persona binding starts as its model's defaults over an empty map. New codes `SUI-USES-NEEDS` and `SUI-USES-MODEL`; param errors are `SUI-MODULE-PARAM` at `$.uses.logic.{module}.params.{name}`. Assemble errors are `AssembleError` (a `BuildError` with an optional `part`), which `validateApp` keeps. `uses` lists the models of the bindings and modules. `InstantiateModuleOptions.paramsPath` sets the path of param errors.
- **Logic modules** (O1.3): `readModule` and `instantiateModule` in `src/core/logic/modules.ts`, with `MODULE_UNIT_SEPARATOR` (`:`) and a new code family `SUI-MODULE` (`SUI-MODULE-NODE`, `SUI-MODULE-NEEDS`, `SUI-MODULE-PARAM`, and the warning `SUI-MODULE-ONCE`). `readLogic` takes `root`, the path its errors are reported under (`$.logic` by default).
- **Models** (O1.2): new `src/core/models/` with `readModel`, `checkRecord`, `checkDataset`, `applyDefaults` and `inferModel`, and a new code family `SUI-MODEL` (`SUI-MODEL-SHAPE`, `SUI-MODEL-FIELD`). Typed declarations are checked by the new shared `declarationProblems` (with `isKeyName` and `isFieldType`), so `readBlueprint` now also refuses screen params whose validator options are malformed or do not apply to the type, and defaults that do not fit their type or validators. `formatFragment`, `parseFragment`, `sameRoute` and `FRAGMENT_PREFIX` are now exported from `./core` as well. The README's list of code families gains `SUI-ROUTE` and `SUI-SHELL`, which it was missing.
- **Route in the URL** (O1.8): a new `route` mount step (`ROUTE_STEP`, `src/dom/route/`) keeps `$.route` in the URL fragment (`#/product?id=p42`): it reads the fragment on start, pushes a history entry per navigation, and follows `popstate` and `hashchange`; a fragment the app cannot show starts at `start` with a warning, and `dispose` removes the fragment it wrote. `MountOptions.route` (true by default) turns it off; `RuntimeOptions.route` is false by default. New `NAVIGATE_EVENT` (`sui-navigate`, detail `NavigateRequest`): the app navigates on it from any of its elements, with the route on or off. New `formatFragment`, `parseFragment`, `sameRoute` and `FRAGMENT_PREFIX` in `core/route/`. `MountContext.mountOptions` gives steps the options `mountApp` was called with.
- **`SUI-SHELL-OUTLET`**: a new `outlet` document validator (and the `SUI-SHELL` error family). In an app with screens the resolved shell must hold exactly one `outlet` node and no screen may hold one.
- **Screen locales**: a screen takes `locales` (`screens.{name}.locales.{code}`, relative to `$.screens.{name}`), in documents and blueprints. `switchLocale` takes the screens' overlays as a fourth argument (`ScreenOverlays`) and applies them to every screen, hidden or not yet mounted; `MountedApp.screenBaseOverlays` holds each screen's base content. The locale step builds and keeps overlays per screen (`LocaleStepHandle.screenOverlays`), translates nodes written later below a screen, and its `switchTo` (the runtime's `locale` message) switches the screens too. `createNodeLocale` takes a `root`. The `locale` validator checks each screen's `locales` at the screen's path.
- **Screens mount**: `mountApp` resolves and links every screen at `$.screens.{name}` and holds them in the store (`AppState.screens`) with `$.route` (`AppState.route`, from `initialRoute`), which is protected so only `navigate` writes it (`writeRoute` in `dom/mount/screens.ts`). `startScreens` mounts a screen on its first visit in the shell's `outlet` element (the host without one) and hides, not removes, the screen that is left, so its articulation survives going back. New `MountedApp.visibleScreen()` and `MountedApp.navigate(screen, params?)`; `writeNode` and `removeNode` take paths below a screen's root. `DispatcherOptions.roots` lets screen nodes raise events, and in a screen `$.screens.{name}…` targets name nodes. The browser logic watches `$.screens` and `$.route` in an app with screens. The runtime's `command` message runs `navigate` (target: a screen name) and component commands on screen nodes. New `OUTLET_COMPONENT`, `screenPath` and `findOutlet` in `core/route/`.
- **`navigate`**: a logic command and a system command of `on` (`LOGIC_COMMANDS`, `SYSTEM_COMMANDS`): `{ command: 'navigate', target: '<screen>', value: { …params } }` writes `$.route` (`{ screen, params }`) in one commit, the screen's param defaults with the given params over them. `routeTo` (new in `core/route/`, with `isRouteRefusal`, `checkNavigate`, `NAVIGATE_COMMAND` and `RouteScreens`) refuses an unknown screen, undeclared or misfitting params and a missing required param; logic fails the transition, `on` reports `SUI-RUN-ON-COMMAND`. In `on`, `$row` values inside the params are read from the slot's record. New `LogicHost.screens()` and `DispatcherOptions.navigate`, which `mountApp` and the browser logic set for a document with screens. New code family `SUI-ROUTE` with `SUI-ROUTE-SCREEN` and `SUI-ROUTE-PARAMS`, reported by the new `route` document validator for every `navigate` in the shell, the screens and the logic. Logic paths may be under `$.screens` and `$.route`.
- **`#key` with screens**: `createLogicIndex(tree, library, data?, { trees, current? })` (`LogicIndexScreens`) indexes the screens too and resolves a name in the current screen first, then in the shell; without a current screen, in the shell, then among the screens. The logic validator passes the screens.
- **Screens in the document**: `screens` and `start` are document keys (`DOCUMENT_KEYS`; `AppDocument.start?`). `validateDocument` checks each screen root like `app`, at `$.screens.{screen}`, and the layout, node override, ordered key, `on` and node limit checks cover screens. New code `SUI-DOC-SCREEN` for a screen entry that is not `{ title?, params?, root }`, a screen name that is not a part name, an untyped param, and a missing or unknown `start`. A `route` key is `SUI-DOC-KEY`. New `src/core/route/`: `ROUTE_PATH`, `RouteState`, `paramDefaults`, `initialRoute`. `assembleApp` sets `start`, and `validateApp` validates the assembled document directly (the temporary pass over each screen as `$.app` is gone, so screen errors are at `$.screens.{screen}…`, not `….root…`).
- **Docs fix**: the README held a second copy of most of its text, inserted by an edit script; removed.
- **Assembling an app** (`src/core/assemble/`): `assembleApp(blueprint, parts, { library? })` builds the document the runtime mounts from a blueprint and a `PartSource` and returns `{ document, errors, uses }`; `validateApp(blueprint, parts, catalog, options)` assembles and validates it, naming the part that holds each error. New code `SUI-USES-MISSING` (family `SUI-USES`) with the nearest names (`nearestNames`). `AppDocument` gains `screens?` (`DocumentScreen`; type only, not yet a document key).
- **App blueprints and owner parts** (`src/core/blueprint/`): the types `AppBlueprint`, `ThemePart`, `LogicModule`, `ModelPart`, `DatasetPart`, `ComposedPart`, `PatternPart` (types only), `PartKind`/`PART_KINDS`, `PartRef`, and the typed declaration `FieldDeclaration` with `FIELD_TYPES`; `isPartName` and `slugifyName(raw, taken)`; `readBlueprint(json)`, which reports each problem as the new code `SUI-BLUEPRINT-SHAPE` (new family `SUI-BLUEPRINT`) with its path.
- **Search keys** for components: the shape keys `category` (one of `COMPONENT_CATEGORIES`, nine names in index order) and `purposes` (three to eight one-line phrases of at most 60 characters, checked by the exported `checkPurposes`), and top-level `summary`, `category` and `purposes` in a `*.composed.json`, which `parseComposed` checks and strips from the tree. Catalog entries carry them at the top level (a composed entry gains `summary`). New build option `requireSearchKeys` (default `false`) makes a missing key an error. New codes `SUI-BUILD-CATEGORY`, `SUI-BUILD-PURPOSES` and `SUI-BUILD-PURPOSE-DUPLICATE` (a phrase two components share, case and spacing ignored, reported in both modes). Also exported: `isComponentCategory`, `normalizePurpose`, `MIN_PURPOSES`, `MAX_PURPOSES`, `MAX_PURPOSE_LENGTH`, `ComponentCategory`.
- **Search engine** in `@punyts/stateui-app/core` (`src/core/search/`): `tokenize` (camelCase and non-letter split, stop words, a light stemmer), `SYNONYM_GROUPS` and `synonymExpander`, and `createSearchIndex(entries)`, BM25 (k1 1.2, b 0.75) over weighted fields (purposes 3, name 2, summary 1, property and event names 0.5) with ties broken by distinct need words matched, then by id. Each hit lists the purpose phrases it matched. One engine for `ui_components_search` and AI Minion's `ui-builder`; it imports nothing outside its folder.
- **Theme values**: shadows take one optional `inset`, one colour first or last and 2 to 4 lengths (`0 1px 2px #0002`, `inset 0 0 0 1px {color.border.base}`), so a three-length shadow passes and `none` is still refused. Dimensions take `clamp()`, `min()` and `max()` of lengths, `calc()` and dimension references, with `vw`, `vh`, `vmin` and `vmax` inside them and a bare sum as an argument (no inner `calc()`), for fluid type (`clamp(28px, 4vw + 12px, 56px)`). A new token type `inset` holds 1 to 4 space-separated dimensions or dimension references (`{space.inset.md} {space.inset.lg}`); a component token default of two to four dimension references infers it.
- **Logic order**: within one step of a chain a unit runs after the other units whose commands write under its trigger paths, so a rule over `$.data.bag` that sums line totals sees the totals a table writes in the same step instead of the stale ones. Units that depend on each other in a cycle keep document order; a unit still fires at most once per chain.
- **Logic results**: a rule or table can wait for the result of a rule's or table's `save-data` or `delete-data` (`when: { result: name }`, narrowed by `is` and `if`, with `$result`); a machine still waits only for its own commands. A name no rule or table command has is `SUI-LOGIC-SHAPE`, and so is a guard without `path`.
- **`on` commands take `from`**: a path in any target form (`$.data.x`, `#name.path`, `.path`, `$row.path`) whose current value is the command's argument instead of `value`, so `{ command: 'set', target: '#detail.value', from: '$.data.picked' }` copies a value (a copy: later changes at `from` do not follow). `set` fails and writes nothing when `from` has no value; `emit` sends it as the payload. `validateOn` reports a `from` that names no value as `SUI-ON-TARGET` and a command with both `value` and `from` as malformed.
- **`SUI-RUN-CLIPPED`** (warning): a record list whose rows are shorter than their content, for `recordList` to report.
- **Live node mounts**: a node written after start is mounted as a load would mount it. `MountedApp.writeNode(path, node, options?)` resolves component defaults and composed components, applies the node's `<-` links (a `#name` reference resolves against the whole app) and removes the links of the node it replaces; `removeNode(path, options?)` removes a node with its links. A runtime `write` whose value is a whole node below `$.app` goes through `writeNode`, and removing a node through `removeNode`, so swapping a `stat` for a `panel`, adding a linked node or changing a link no longer leaves the node half-mounted ("Binding or controller of runtime failed", an unlinked `<-value` showing "—"). A node's `component` or `<-` key written on its own is still a plain store write: write the node whole. `extractLinks` takes `ancestors`, the nodes above a tree that is one node of a larger app.
- **Fix**: `SUI-DOC-ORDER` no longer flags the position keys of a paged record view. The `records` or `items` of a node with an integer `total` are read by position, so their integer-like keys (what `query` writes) carry no order; elsewhere the rule is unchanged. Arrays were never subject to it.
- **Fix**: the browser logic undoes a change a guard refuses again. The store already held the new value when the guard was asked, so the engine saw no change and never refused; the guard now sees the value the change replaced.
- **Logic functions**: `today()` gives the local date as `YYYY-MM-DD` (`now()` is UTC) and `slice(value, start, end?)` cuts a string or the items of an array or map.
- **Validator**: `SUI-STATE-STEP` (warning) when a number field's `min` is not a multiple of its `step` (step above 0), which makes whole numbers impossible; it suggests `min: 0` or a step that divides `min`.
- **Fix**: a `load` replaces `$.data` with the state's `data` instead of merging it in. A merge kept the tail of a longer seeded list and the keys the state no longer had, so after a filtering query shortened a list, a reloaded view (the server reloads a view when an array changes length) drew the old records below the new ones.
- **Logic fixes**: a write that does not change the value fires no trigger and asks no guard; removing a record does not fire the triggers of its fields or ask their guards (only the removed path itself); `{name}` captures work inside expressions (`{{ $.data.items.{id}.qty }}`); a `set`, `copy`, `toggle` or `increment` through a missing `$.data` parent fails with a message that names the parent (use `merge` or `save-data`); a `#name` that matches several nodes says which, and `SUI-LOGIC-TEXT-PATH` (warning) flags a value like `"$.data.x.{{ id }}"` that gives a path as text.
- **Logic trace**: the engine keeps its last 25 runs (`trace()`, `clearTrace()`): cause, changed paths and one event per unit whose trigger matched, with outcome `fired`, `failed`, `debounced`, `already-fired`, `unchanged`, `parent-removed`, `other-state`, `condition` or `refused`. `refusal(change)` names the guard. `LogicFailure` has `kind` and `name` (was `machine`), so a failed rule, table or guard is named as one.
- **Fixes**: `toggle` of a missing value sets `true`; a node named by `target` with no matching ancestor falls back to the one node in the tree with that key; `SUI-RUN-ON-COMMAND` gives the reason; a stored record collection (`records`, `items`) replaces the document's records instead of merging into them.
- **Logic epic 2**: decision tables (`logic.tables`: `when`, `inputs`, `rows` of `{ match?, if?, do }`, the first matching row runs, a default row last); `$previous` (the value a change replaced, `LogicChange.previous`) and the trigger key `was`; timers (`after` on a machine transition with `from`, repeating when it stays in its state, and `debounce` on a path trigger, up to `MAX_DELAY`, run by the new `LogicHost.schedule` and cancelled by `engine.stop()`); the command `call` (machines only) answered by the new `LogicHost.call` with a `LogicAnswer`, given to the machine as its `as` result with `$result.value` or `$result.reason`. `call` outside Full mode is `SUI-DOC-SERVER`, whose message now names the mode. `mountApp` gives the browser engine `previous` and `schedule` and stops it on unmount. New exports `MAX_DELAY`, `LogicAnswer`, `LogicRow` and `LogicTable`.
- **The query command groups records and aggregates each group.** `query` takes `group` (a field, a list of fields, or a map of names to fields or `{{ }}` expressions over `$record`) and `aggregate` (a map of names to `{ count }`, `{ sum: field }`, `{ min }`, `{ max }`, `{ average }`). Each group becomes one row keyed by its values joined with ` · ` (groups are told apart by their exact values, `1` and `"1"` apart, and a key that reads the same as another's gets ` (2)`), holding the group's values and the aggregates; with aggregates and no group there is one row keyed `all`. Grouping runs after the filter and before sort and window, in the browser and on the server alike; sum and average read numbers only, and an empty average, min or max is null. `readLogic` checks the shapes and expressions (`SUI-LOGIC-SHAPE`). Tests: `src/core/logic/query.test.ts` ("grouping"), `src/core/logic/logic.test.ts` ("should write grouped rows").
- **Recurrence rules in logic expressions.** `nextOccurrence(rule, start, after)`, `occurrences(rule, start, from, to, limit?)`, `recurrences(records, from, to, startField?, ruleField?, endField?)` and `recurrenceText(rule)` expand RFC 5545 RRULEs (DAILY, WEEKLY, MONTHLY, YEARLY with INTERVAL, COUNT, UNTIL, BYDAY with ordinals, BYMONTHDAY, BYMONTH, BYSETPOS, WKST) over floating ISO dates (a bound written with an offset or `Z` compares as an instant with a start written with one; occurrences keep the start's offset across daylight saving); `recurrences` turns a calendar's records into one record per occurrence in a range (keys `<key>~<date>`, `occurrenceOf` the source key, the end moved with the start), so a rule on a calendar's `range` event shows recurring records. Sub-daily frequencies and BYHOUR, BYMINUTE, BYSECOND, BYWEEKNO and BYYEARDAY are refused; at most 1,000 occurrences. The summary is English only. Test: `src/core/logic/recurrence.test.ts`.
- **Mail messages as logic functions.** `mailBuild(message)` writes an RFC 5322 message from `{ from, to, cc, bcc,
  replyTo, subject, text, html, date, messageId, inReplyTo, references, attachments: [{ name, type, base64 }] }`:
  encoded words (RFC 2047) for headers that are not ASCII, RFC 2231 file names, multipart/alternative for a text and
  an HTML body, multipart/mixed for attachments, quoted-printable text, folded CRLF lines. It answers
  `{ raw, base64url }`, the base64url being the `raw` Gmail's API takes. `mailRead(raw)` reads a message (its text, or
  base64url or base64) into `{ from, to, cc, replyTo, subject, date, messageId, inReplyTo, references, text, html,
  attachments: [{ name, type, size, base64 }] }`, decoding quoted-printable, base64, encoded words in any charset the
  platform knows and each text part's charset. Neither throws: bad input answers `{ code, reason }` with
  `SUI-LOGIC-MAIL-BUILD` or `SUI-LOGIC-MAIL-READ` and a reason that holds no value. Caps: `MAX_MAIL_BYTES` (25 MiB),
  `MAX_MAIL_PARTS` (100), `MAX_MAIL_DEPTH` (8), `MAX_MAIL_RECIPIENTS` (100). `base64urlEncode` and `base64urlDecode`
  convert text. All four are expression functions in both lanes; `MAIL_HOST_FUNCTIONS` holds `mailBuild` and
  `mailRead` as compute functions with their schemas for `hostCatalog`. Pure, DOM- and Node-free. Covered by
  `src/core/logic/mail.test.ts`.

## 0.1.0
- **Logic** (`logic` document root, `core/logic`): machines (a state path, an initial state and transitions `from` → `to` when a trigger matches) and rules (a trigger and commands) that act on state changes with built-in commands: `set`, `merge`, `copy`, `toggle`, `increment`, `reset`, `save-data`, `delete-data`, `pull-data`, `query`, `notify`, `emit` and `reject`. A trigger is a state path with `*` and `{name}` steps or the result of a `save-data` or `delete-data` command (`result`, its `as` name), narrowed by `is` and `if` (`@punyts/expression` with a function library). Values take `{{ }}` templates, `$.` and `#node` references, `$trigger`, `$result`, `$key`, `$record`, the captures, and the sources `{ form }`, `{ record }` and `{ pick }`. A transition's commands run on a working copy and commit together; a failure commits nothing and raises `logic.failed`. A rule whose only command is `reject` is a guard. A machine or rule fires at most once per chain, chains stop at depth 8. `createLogicEngine`, `createLogicIndex` (node references, form fields, `reset` values and the records property of a record view) and `readLogic` (errors `SUI-LOGIC-SHAPE`, `-COMMAND`, `-PATH`, `-STATE`, `-EXPRESSION`) are exported. `mountApp` runs the logic in the browser for Standalone and Persisted apps, for the store's untagged writes only; logic writes carry the origin `logic`, which the runtime's sync capture sends. A refused change is undone. App events: `logic.failed` and `notify.<name>` (`isAppEvent`). `query` writes the window's records by position and the `total` into a list (`items` of a `list` or `table`, `records` of a `recordList`).
- Depends on `@punyts/state-sync` ^0.8.0.
- Fix: the runtime no longer syncs the runtime properties of a node (`"runtime": true` in its shape, such as the `body`, `count` and `slots` a list computes). They reached the server, and a fresh view put the stored `count` of 0 over what the list computed, so the list drew at zero height and showed "No items". A change at or below a runtime property is not posted and is cut out of a change above it, and a snapshot or host write does not set one.
- Fix: a `load` snapshot sets a declared property that the document leaves unset, such as the `items` and `total` logic fills into a list. Before, only paths the document already held were written, so the list stayed empty until the next change. A child node that is gone from the document, and a slot property, are still skipped.
- Docs: a README section on sync modes, offline use, `$.runtime.sync` and `sync.rejected` (AMM-1822).
- Runtime sync messages (AMM-1817): the runtime posts one `change` (`{ id, path, op, value? }`) per captured change of the store (`captureChanges` of `@punyts/state-sync`, now a dependency) in place of the whole `snapshot`, which is removed with `MAX_SNAPSHOT_BYTES` (`MAX_CHANGE_BYTES` and `MAX_CHANGE_ID_LENGTH` are new). Host `write` messages are sync writes and post nothing back; they may also write `$.theme`, `$.locale` and the sync status `$.runtime.sync`. `load` takes `mode` (`RuntimeMode`), passed to `mountApp`'s new `options` (`MountOptions`), which validates the document for that mode and sets `$.runtime.sync` to `{ mode, status, waiting }`; a link may target `$.runtime.sync`. New host message `event` raises an app event (`APP_EVENTS`: `sync.rejected`) through `MountedApp.raise`, which runs the root node's `on` entry with the payload; `validateOn` accepts app events on the root. Password values are never posted.
- `$.server` in documents (AMM-1816): a link into `$.server` is `SUI-LINK-SERVER` in every mode, since the branch is server-only and never reaches the browser. `validateDocument` takes `mode` (`standalone`, `persisted` or `full`, the exported `AppMode`); in `standalone` and `persisted` mode, which have no app server, every string naming `$.server` or a path below it is `SUI-DOC-SERVER`.
- Fix: `null` removes an entry of a keyed `map` property (a table's `columns`) when an override is merged onto a composed tree, as it does in `children` and node slots; before, `children.table.columns.actions: null` of `crudTable` failed with `SUI-STATE-INVALID`. `mergeValues` takes an optional shape lookup (and the shape of the base) to tell a `map` property from a value; a `null` anywhere else, such as a nullable property or `$.data`, stays a value.
- Fix: a list, tree, record list, record grid or board whose row template has `$row` links no longer fails with `SUI-LINK-ROW` when it sits directly in a node slot (`splitPane.start`, `popover.body`, `modal.body`); the slot owner read the nested row template as if it were outside one. `$row` outside a row template is still reported, once.
- Fix: in a `row` layout with a growing item (`grow` 1 or more), the items that do not grow keep their content width (`flex-shrink: 0`) and the growing items take the squeeze (`min-width: 0`). Before, every item shrank, so text that can break anywhere, such as an order number beside a growing name, was cut to a few characters. A `row` with no growing item is unchanged.
- Fix (AMM-1808): the node localizer (`createNodeLocale`) ignores a node that a store link shows at a `$.app` path but that lives elsewhere, such as the pooled slots of a record view (shown at `<view>.slots.<n>`, held under `$.runtime`). It used to record them into every language overlay, so a later switch of language applied `slots.<n>` through the link and replaced the pooled slots with the overlay, which removed their `component` and made each report `SUI-NODE-MISSING`.
- Shape key `childComponents` (E8.37, AMM-1777) and the error `SUI-NODE-CHILD`: a shape lists the components its `children` slot accepts, and a `node` property lists the components that slot accepts; `validateDocument` reports a node of any other component in it with the state path and the accepted names. Composed components are checked by the root component they resolve to. The key is carried into the catalog: `shape.childComponents` and `childComponents` on the entry for `children`, and `childComponents` on a slot in `slots`.
- `ui-file-transfer` event (E8.22, AMM-1802): a controller cannot reach the `mountApp` hooks, so a component raises the bubbling, composed event `FILE_TRANSFER_EVENT` with a `FileTransferRequest` detail (`file`, `onProgress`, `signal`, `respond`) and the dispatcher answers it by calling `respond` with the promise of `hooks.transferFile`; with no hook, `respond` is never called.
- Runtime file messages and the `transferFile` hook (E8.39, AMM-1805): the closed message set gains `file` and `fileCancel` (runtime to host) and `fileProgress` and `fileResult` (host to runtime), with `MAX_FILE_BYTES` (10 MiB), a 2 KiB limit for their JSON fields (`MAX_FILE_JSON_BYTES`) and a validator that requires `data` to be an `ArrayBuffer` of exactly `size` bytes. `startRuntime` gives `mountApp` the hook `transferFile(file, { onProgress, signal })`, which posts the buffer in the transfer list, relays progress, resolves with the `FileReference`, rejects with `FileTransferError` (`code` from `FILE_ERROR_CODES`), posts `fileCancel` on abort and rejects with `offline` after `FILE_IDLE_TIMEOUT_MS`. The media type travels in `mediaType` because `type` is the message type.
- Data visualisation colour tokens (E8.10, AMM-1783): the semantic group `color.data` (`categorical.1`-`8`, `sequential.1`-`7`, `diverging.neg3`-`pos3`) references palette primitives and has `light`, `dark` and `contrast` values in the shipped mode overlays, with one-line descriptions in `tokens.descriptions.json` (so they appear in the catalog `theme` section). `checkContrast` also warns (`SUI-THEME-CONTRAST`) when a data colour is below 3:1 against `color.surface.base`; new export `MIN_DATA_CONTRAST`.
- Runtime bundle (E7.2, AMM-1755): `runtime-bundle/entry.ts` and `build.ts` bundle the runtime, `@punyts/stateui-components` and its locale overlays into one content-hashed classic script (`npm run build:runtime-bundle`, output `dist/runtime-bundle/` with `manifest.json`, export `./runtime-bundle/*`). The nonce comes from the URL fragment of the page.
- Runtime `command`, `locale` and `theme` messages (E7.13, AMM-1763): `startRuntime` runs a `command` through the dispatcher's command runner (an unknown target or command posts `SUI-RUN-ON-TARGET` or `SUI-RUN-ON-COMMAND` and changes nothing; `set`, `toggle` and `emit` are refused), applies a `locale` overlay with `switchLocale` (new option `componentOverlays`; `$.data` is unchanged) and a `theme` overlay of a kind and name with `applyOverlay` (an unknown kind or name posts `SUI-THEME-OVERLAY`). They no longer count as `unhandled` once an application is mounted.
- Runtime message protocol and in-iframe runtime (E7.1, AMM-1754): `src/runtime/` defines the closed, versioned message set (`load`, `write`, `command`, `locale`, `theme`, `ready`, `snapshot`, `emit`, `error`, `ping`, `pong`), `validateMessage` with size limits, `isIconsMap`, and `startRuntime(window, parent, nonce, library)`, which mounts on `load`, applies `write` messages, answers `ping`, and posts `ready`, `snapshot` (no password values or `$.runtime`), `emit` and `error`. New entry points `./protocol` (no DOM) and `./runtime`, also exported from the root. New error code `SUI-RUN-WRITE`.
- `catalog.json` has a top-level `theme` section (semantic tokens with type, default, group and description, and the shipped overlays by kind with the groups each kind may touch), built by `buildThemeSection` from `tokens.descriptions.json`; a semantic token without a one-line description is `SUI-BUILD-TOKENDESC`. `emitCatalog` takes the section as its second argument; `BuildOptions.tokenDescriptions` replaces the descriptions.
- Scaffold: package, build and test setup, and the `.` and `./core` entry points (AMM-1649).
- Build option `sharedCssDir`: a line `@include "<name>.css";` in a `view.css` is replaced with that file of the shared folder before the checks and transforms, so the token lint covers the partial. An unknown or non-plain file name, and an `@include` inside a partial, are `SUI-BUILD-IO` with the line.
- Fix: the catalog `example` of a component now includes each property a `requiredWhen` makes required (with its default or a sample value), so the example passes `validateNode`; before, it left them out.
- Fix: `buildAppOverlay` with the `library` option now translates the entries of a content map (`_errors.required`); before, only entries whose key started with `_` were picked.
- Validator `regex` (a maximum length, 1 to `MAX_PATTERN_LENGTH`): a string property whose value must be a regular expression of at most that length that compiles and has no nested quantifier such as `(a+)+`; for a field's `pattern`.
- `mountApp` no longer applies a `$row` link found in a row template (a `row: true` slot or map-item field): the `<-key` stays in the tree as written, so a component can pass the template to `resolveRowLinks`; before, such a document failed to mount with `SUI-LINK-MISSING`.
- Fix: `libraryFromCatalog` carries a catalog entry's declared `placement` into its library shape, so children of a component with a placement shape (tabs) validate.
- Shape key `commandValues` and the error `SUI-ON-VALUE`: a literal `value` of a listed command must be a key of the named `map` property.

# @punyts/stateui-app

Component system and app documents built on `@punyts/stateui`.

## Entry points
- `@punyts/stateui-app`: everything.
- `@punyts/stateui-app/core`: the DOM-free part; safe to import under plain Node.
- `@punyts/stateui-app/protocol`: the runtime message types, limits and structural validator (and `isLanguageCode`, the check of its `locale` fields); no DOM and no StateUI, so the preview host can import it.
- `@punyts/stateui-app/runtime`: `createRuntime`, `startRuntime` and the protocol (the runtime of a live app, in the preview iframe or in a page).
- `@punyts/stateui-app/live`: `publishLive`, which records a `MediaStream` into a live media record in state (see Live media under Preview runtime and message protocol).

## Error catalog, types and limits
All of it lives in `src/core/` and is exported from `@punyts/stateui-app/core`.

- **Error catalog.** `ERROR_CATALOG` owns every stable code (`SUI-DOC`, `SUI-NODE`, `SUI-STATE`, `SUI-LINK`, `SUI-ON`, `SUI-LAYOUT`, `SUI-THEME`, `SUI-LOCALE`, `SUI-LOGIC`, `SUI-BLUEPRINT`, `SUI-MODEL`, `SUI-PATTERN`, `SUI-MODULE`, `SUI-INSTANCE`, `SUI-USES`, `SUI-ROUTE`, `SUI-APP`, `SUI-BUILD`, `SUI-RUN`, `SUI-SYNC` families) and its message template. `buildError(code, details)` returns a plain, serialisable `{ code, message, severity?, statePath?, component?, file?, line?, column? }`. `severity` is `"error"` (the default when absent) or `"warning"`; `isValid(errors)` ignores warnings. Templates take paths and names only (see `TEMPLATE_PLACEHOLDERS`), never content or data values. `SUI-RUN-CAP` is for the component library's `drawRepeat`: its records are more than the renderer draws (`actual` records, `limit` the cap, `name` the renderer), so only the first are drawn. `SUI-RUN-FILE` ("The {component} at {path} cannot use its file: {reason}") is for a component of the library whose media record (read through a media window, `ui-media-window`) is missing, cannot be read or does not decode; the reason is the window's code (`not_found`, `offline`, ...) or `not_an_image`, never the file id or name; `paintField` reports it for a background file (G2.9b). `SUI-RUN-3D` ("The {component} at {path} cannot draw in 3D: {reason}") is for the component library's `scene3d`: its renderer chunk did not load (the reason is the `Load3dError` code, `load_failed`, `script_error` or `timeout`, or `no_chunk` for a host that serves none), a browser without WebGL (`no_webgl`) or a WebGL context not restored within 5 s (`context_lost`), in which cases the scene shows its `_fallback` text, and a `model` file it cannot draw (`not_glb`, `draco`, `meshopt`, `ktx2`, `external_uri` or `invalid_glb`; the other nodes still draw). `SUI-RUN-DRAW` ("Shape at {path} cannot be drawn as written: {reason}") is for the component library's `drawing`: a shape whose resolved value it cannot draw (a link that delivers text where a number belongs), a node that is not a 2D shape, or a linked colour that is not a colour; the reason names the property or component, never the value.
- **Types.** `AppDocument` (`theme`, `themes`, `appThemes`, `locale`, `data`, `app`, `screens`, `start`, `composed`, `locales`, `logic`; `DOCUMENT_KEYS`), `Node`, and the reserved vocabulary as constants: `RESERVED_KEYS` (`component`, `children`, `layout`, `placement`, `theme`, `on`) and `PREFIXES` (`_`, `<-`, `__`).
- **Limits.** `checkLimits(document)` returns `SUI-DOC` errors for a document over `MAX_NODES` (10000, across `app` and every composed tree), `MAX_DEPTH` (32 node levels), `MAX_DOCUMENT_BYTES` (4 MiB, one sync message) or `MAX_DATA_BYTES` (3 MiB, the `data` branch). The design names the limits without numbers; these values are the library's choice. A byte breach skips the node walk.

## Shape format
A component's `*.state.json` is its default state, its validation rules and its catalog entry. Code is in `src/core/shape/`, exported from `@punyts/stateui-app/core`.

```json
{
    "summary": "A text input with a label",
    "layout": false,
    "events": ["change", "invalid"],
    "commands": ["focus", "clear"],
    "shared": { "tone": { "default": "accent" }, "size": {} },
    "properties": {
        "_label": { "type": "string", "kind": "content", "default": "Label" },
        "width": { "type": "string", "values": ["narrow", "wide"], "default": "wide" },
        "value": { "type": "string", "required": true, "validators": { "length": { "max": 40 } } },
        "header": { "type": "node" },
        "src": { "type": "url" }
    }
}
```

- **Top-level keys.** `shared` (see below), `summary` (required; one line, at most `MAX_SUMMARY_LENGTH` = 120 characters; served by `ui_components_list`), `properties`, `events` and `commands` (lists of lower camel-case names), `layout` (true when the component lays out children, so a node may carry `layout`), `commandValues` (commands whose `value` must be a key of one of the component's `map` properties, such as `{ "show": "messages" }`; each name must be a declared command and each property a `map`, or `SUI-BUILD-SHAPE`), `commandNeeds` (commands that do nothing or fail without what they act on: `"value"` for one that needs a value, `"row"` for one sent through `$row` from a row template, a payload kind (`PAYLOAD_KINDS`: `"box"`, `"place"`) for one that takes a value or else that payload from the event that runs it, such as `{ "scrollTo": "value" }`, a table's `{ "delete": "row" }` or a viewport's `{ "lookAt": "box" }`; an editor leaves out a `value` or payload command it cannot give a value and a `row` command outside a row, and `validateOn` refuses a command written without what it needs with `SUI-ON-NEED`; each name must be a declared command, or `SUI-BUILD-SHAPE`; the catalog keeps it in the entry's `shape`), `eventPayloads` (events whose payload carries a payload kind, such as a tree diagram's `{ "select": "box" }`, so a command that needs that kind may run on the event without a value; each name must be a declared event and each kind one of `PAYLOAD_KINDS`, or `SUI-BUILD-SHAPE`; the catalog keeps it in the entry's `shape`). Keys are rows in the `SHAPE_KEYS` table (and `PROPERTY_KEYS` for a property): name, JSON type and rule. `category` (one of `COMPONENT_CATEGORIES`: `layout`, `navigation`, `forms`, `data`, `feedback`, `overlays`, `content`, `conversation`, `graphics`; anything else is `SUI-BUILD-CATEGORY`, whose message names the list) and `purposes` (three to eight phrases of what the component is for, each non-empty, on one line and at most 60 characters; `checkPurposes` holds the rule, a break is `SUI-BUILD-PURPOSES`) are what search reads; both are optional in the shape and `requireSearchKeys` (under Building a component library) makes them required. `tokens` and `tokenGroup` are described under Component tokens. `placement` is described under Layouts and placement. `childComponents` (a list of component names) limits the components the `children` slot accepts; on a `node` property it limits that slot. A node of another component is `SUI-NODE-CHILD`, reported by `validateDocument` with the state path and the accepted names (a composed component counts as the root component it resolves to). A shape component (`tier: "shape"`) is accepted only by a slot whose `childComponents` names it (a drawing's or a scene's, which draw it); in a slot with no `childComponents`, or at the root of the app or a screen, it is `SUI-NODE-CHILD` and the message says the slot takes no shapes. A composed tree may have a shape at its root.

A component with a fixed shape declares its child branches: its `node` properties (a dialog's `body` and `footer`, `declaredBranches` in `src/core/validate/tree.ts`). Such a component holds `children` only when it lays them out (`layout`), places them (`placement`) or names the ones it takes (`childComponents`, as `nav` and `menu` take `menuItem`); `children` on any other is `SUI-NODE-BRANCH` (docs/design/state-definitions-and-instances.md). `validateDocument` also warns (`SUI-LINK-OWN`) of a `$.data` value that only a component's own state reads in a tree, `open` or a shared look such as `tone` (`hidden` is not one: a node shown while the data holds a value links it): that is the component's state, which its instance keeps. `ownState(shape, name)` (exported from `/core`) is that rule, for an editor that offers link targets.
- **Property keys.** `type` (required: `string`, `number`, `integer`, `boolean`, `array`, `object`, `any`, `url`, `icon`, `node`, `map`, or a list of them when several are allowed, as in `["array", "map"]`), `default`, `required`, `kind` (`content` is the only extra kind), `values` (allowed values), `validators`, `items`, `requiredWhen`, `runtime`, `exposed`, `reflect`, `row`. A `node` property is a slot and must hold an object with a `component` name.
- **Maps (`type: "map"`, `items`).** `items` is `"string"` (every value is a string, e.g. a `_errors` content map) or a sub-shape: an object of properties each map value may hold (table `columns`, static `select` options). A map type needs `items` and no other type may have it. Nested `_` properties inside `items` must be kind `content` and every other nested property must not (`SUI-BUILD-KIND`). `validateNode` walks maps and reports each violation with the map key in the path, e.g. `$.app.children.t.columns.total._title`.
- **`requiredWhen`.** `{ "property": "decorative", "equals": false }` or `{ "property": "iconPosition", "notEquals": "start" }` makes the property required while a sibling property (same table, not itself) has, or does not have, that value. The sibling's value is the node's value or its default; if the sibling or the property is a `<-` link the check is skipped. A missing value is `SUI-STATE-CONDITION`, naming both properties.
- **`runtime: true`.** Only controllers write the property (`error`, `touched`, `status`). It needs a `default`, cannot be `required` and cannot sit inside map items. A node that sets it, by value or by `<-` link, is `SUI-STATE-RUNTIME`. The flag is on `PropertyShape.runtime` for the catalog.
- **`exposed: true`.** Valid only with `runtime: true` (otherwise `SUI-BUILD-SHAPE`). An exposed property lives at `runtimePath(nodePath).<name>` and other nodes may link to it by node reference (see Links). `PropertyShape.exposed` is in the `shape` of the catalog entry, so the minion sees which runtime properties it may link to.
- **`reflect: true`.** `<sui-node>` writes the property as a host attribute. Not allowed on `node`, `array`, `object`, `map` or `any`, or inside map items. `reflectedProperties(shape)` returns the names in shape order; it is the only source of the `reflect(componentName)` list the application gives `<sui-node>`.
- **`icon` type.** The value is an icon name: lower-case letters, digits and `-` (the empty string means no icon). `validateNode(shape, node, statePath, { isIconName })` also asks the caller's function (the server reads `icons.json`) and reports a rejected name as `SUI-STATE-INVALID`; without it the core knows no icon list.
- **`row: true`.** Marks a `node` property, or a `node` field of a map item (table column `cell`, `descriptionList` item `node`), as a row template where `$row` links and `$row` `on` targets are legal. `validateNode` reports `$row` in a `<-` link or `on` entry of the node, or inside a slot value that is not a row property, as `SUI-LINK-ROW`. The tree walker calls `validateNode` on a template node itself with `{ insideRow: true }`, which turns the check off.
- **Shared articulation (`shared`).** One vocabulary for all components, in `src/core/articulation/`: `tone` (neutral, accent, danger, warning, success, info), `variant` (solid, soft, outline, ghost, link), `size` (sm, md, lg), `density` (compact, comfortable, spacious), `elevation` (flat, raised, overlay), `textRole` (display, title, heading, body, label, caption, code). A shape lists the ones it supports in `shared`, each with an optional `default` from the list; `parseShape` expands each into a reflected string property with the list as its `values`. `hidden` (boolean, reflected) is added to every shape and is never declared. An unknown shared name or a `hidden` entry is `SUI-BUILD-SHAPE`, a default outside the list `SUI-BUILD-DEFAULT`. An own property may not use a shared name (a modal's width choice is `width`, a tab strip's look is `appearance`): `SUI-BUILD-SHAPE`. A node that sets a shared property the component does not support is `SUI-STATE-SHARED`, naming the supported ones; a value outside the list is `SUI-STATE-INVALID`. `attributeName(name)` gives the host attribute (`textRole` is `text-role`). `Shape.shared` lists the declared names; the catalog entry lists `shared` (with `hidden`) and `own` properties separately.
- **Names.** A `_` name must have kind `content` and the reverse (`SUI-BUILD-KIND`). Names starting with `<-`, `$` or `__`, names that are not letters and digits, and the keys `component`, `layout`, `placement`, `theme` and `on` are `SUI-BUILD-NAME`.
- **Validators** (a closed set, in `VALIDATORS`): `oneOf` (a list of values), `eachOf` (a non-empty list of values; array properties only: every entry of the array is one of them, an empty array passes; `paintField.tools` uses it), `pattern` (a regular expression of at most `MAX_PATTERN_LENGTH` = 200 characters; strings over `MAX_PATTERN_INPUT` = 10000 characters fail it), `regex` (a positive integer up to `MAX_PATTERN_LENGTH`: the value is itself a regular expression of at most that many characters that compiles and has no nested quantifier such as `(a+)+`; string properties only), `range` and `length` (`{ "min": n, "max": n }`, either bound optional; `length` takes non-negative integers). The graphics validators check the shape properties of a drawing or scene: `color` (`true`; a string: hex, `rgb()`, `rgba()`, `hsl()`, `hsla()`, a token reference `{group.name}` or a paint name `^[a-z][A-Za-z0-9_-]*$`, at most `MAX_COLOR_LENGTH` = 100 characters; only the syntax is checked here; `colorForm(value)` gives which of `literal`, `token` or `paint` a value is, a literal winning over a paint name so `transparent` is a colour, for the document check and the renderers' paint resolution), `pathData` (`true`; a string that `parsePathData` reads, not empty or blank, at most `MAX_PATH_DATA_LENGTH` = 4000 characters and `MAX_PATH_COMMANDS` = 2000 commands), `points` (`true`; an array of at most `MAX_POINTS` = 10000 `[x, y]` pairs of finite numbers; add `length` for an exact count), `vector` (`2` or `3`; an array of exactly that many finite numbers), `fields` (an object whose keys are only the listed fields, each `{ "type": "number" | "integer" | "string" | "boolean" | "array" | "object", "values"?, "required"?, "validators"? }`, where `validators` may hold `color`, `pathData`, `points`, `vector`, `fields`, `media`, `range` and `oneOf`, applying to the field type; `type` may also be a list of distinct types, such as `["number", "string"]` for `transition.duration`, and then `values` restricts only a value of a type its entries have and each validator checks only a value of a type it applies to) `polyMesh` (`true`; object properties: a `mesh` geometry whose `kind` is `custom` holds `vertices`, at most `MAX_EDIT_VERTICES` = 4000 `[x, y, z]` of finite numbers, and `faces`, at most `MAX_EDIT_FACES` = 4000 lists of 3 to `MAX_FACE_SIDES` = 32 distinct integer indices into `vertices`; a geometry of another kind passes) and `media` (`{ "types"?: [media types] }`; object properties: an object value must be a media record (`isMediaRecord`) whose `type` is in `types` when they are given; a string is left to the property's other validators, so `{ "color": true, "media": {...} }` on `["string", "object"]` takes a colour or a picture, as `paintField.background` does). Breaking: it replaces `fileRef` and its `dataUrl` option. A graphics validator passes a value of a type it does not apply to, for a property that lists several types (`["string", "object"]`). The catalog keeps every option, so `ui_component_get` shows the keys a `fields` object takes. An unknown validator is `SUI-BUILD-VALIDATOR`; options that are malformed or do not apply to the type are `SUI-BUILD-SHAPE`.
- **URL rule.** A `url` property accepts only `data:` images (`png`, `jpeg`, `gif`, `webp`, `avif`, `bmp`, `svg+xml`), `https:` URLs with a host (no user info), `#` targets and relative targets. Other schemes (`http:` among them), `//host`, backslashes, spaces and control characters are refused. A `pattern` validator also applies to a `url` and narrows it further (`"^(?:data:|https:|$)"` for images, `"^(?!data:|https:)"` for in-app links).
- **`parseShape(json, file)`** takes the file text or a parsed value and returns `{ shape, errors }`. It reports every problem (unknown keys are `SUI-BUILD-KEY`, a missing or bad summary is `SUI-BUILD-SUMMARY`, a default that does not fit is `SUI-BUILD-DEFAULT`, a bad pattern is `SUI-BUILD-PATTERN`) with the file; `shape` is set only when there are none.
- **`buildDefaults(shape)`** returns a fresh default state: every property that has a `default`.
- **`validateNode(shape, node, statePath)`** returns `SUI-STATE-*` violations with the state path: `SUI-STATE-UNKNOWN` (unknown property or a link to one; the message ends with the nearest properties of the shape, `nearestProperties`: a closed alias list first, so `type` names `inputType` and `value` names `checked` where the shape has them, then the nearest by edit distance), `SUI-STATE-SHARED` (an unsupported shared property), `SUI-STATE-REQUIRED`, `SUI-STATE-INVALID` (type, allowed values, validators, URL rule, icon name, slot not a node, map contents), `SUI-STATE-CONDITION`, `SUI-STATE-RUNTIME`, `SUI-LINK-ROW` and `SUI-NODE-NAME` (`$` or `__` keys). The optional fourth argument is `{ isIconName?, insideRow? }`. `<-name` links count as providing `name` and their value is not checked. `component`, `children`, `placement` (and its link `<-placement`), `theme` and `on` belong to the tree and are not checked here. Two codes exist for the icon component of `@punyts/stateui-components`, which raises them itself: `SUI-STATE-FILLED` (a warning: `filled` on an icon with no filled variant, so the outline is drawn) and `SUI-RUN-ICON` (an icon name found in neither the core set nor `$.runtime.icons`; reported through `@punyts/core`, nothing is drawn).

### Component tokens

A shape declares the knobs a minion may change as `tokens`: nested objects whose leaves are references to semantic tokens.

```json
{
    "summary": "A button",
    "tokens": {
        "radius": "{radius.md}",
        "padding": { "inline": "{space.inset.md}", "block": "{space.inset.sm}" },
        "row": "calc({size.control.md} * {density.factor})"
    }
}
```

- **Group.** The tokens live under `tokenGroup`, a lower-case word (`^[a-z][a-z0-9]*$`, not a default group such as `color`). It defaults to the component name, taken from the shape file name (`button.state.json` gives `button`). A camelCase name (`record-list.state.json` is `recordList`) without `tokenGroup` is `SUI-BUILD-TOKENGROUP` naming the file, as is an unusable `tokenGroup`. Shapes of one family share a group (`field`, `control`).
- **Defaults.** `inferComponentDefault(value)` checks each default with the value rules of Theme tokens: it must reference at least one semantic token (a literal, a primitive, a component token or an unknown path is `SUI-BUILD-TOKENDEF`), and the type is inferred from the referenced token (a `calc()` of dimensions and numbers with at least one dimension is a `dimension`). A token key that is not lower-case letters and digits is `SUI-BUILD-NAME`.
- **`Shape.tokens`** lists `{ path, group, type, default }` per leaf, the path starting with the group (`button.padding.inline`); absent when the shape declares none.
- **`collectComponentTokens(sources)`** takes `{ file, shape }` entries and returns `{ tokens, errors }`: the token set of the library sorted by path. Shapes that share a group must declare identical entries; otherwise each of them gets a `SUI-BUILD-TOKENCONFLICT` naming its file and the first file of the group, and its entries are left out.
- **Lookup.** The paths and types join `validateTokens` (`componentTokens` option); the `theme` document validator reads them from the library's shapes, so a document or overlay may set `button.radius` only when a shape declares it. The catalog entry carries `tokens` (and `shape.tokens`).

### Shared articulation stylesheet

`generateSharedSheet()` (`src/dom/articulation/`) returns the CSS that turns the reflected attributes into local custom properties: `tone` gives `--tone`, `--tone-soft`, `--tone-on` and `--tone-text` (the colour as text, from `color.<tone>.text`, which a theme that sets a tone's base alone takes from that base); `size` gives `--control-height` and `--icon-size`; `elevation` gives `--surface` and `--shadow`; `textRole` (attribute `text-role`) gives `--text-family`, `--text-size`, `--text-weight` and `--text-leading`; `hidden` removes the host from layout. The build prepends it to every root component's CSS (a component with no `view.css` gets it alone; style error lines still match the component's file), so component CSS says `background: var(--tone)` and never repeats the tone table. `variant` has no rule here: the component's CSS decides how each variant paints the tone properties. `mountApp` reflects the shared names and `hidden` onto each node's element through `<sui-node>`, so no component code is involved.

`density` on a container sets `--ui-density-factor` to the chosen multiplier (`density.compact`, `comfortable` or `spacious`) on that host and re-declares every semantic token whose default value uses `{density.factor}` (`space.inset`, `gap` and `stack`) from its default expression. A `var()` is resolved where the property is declared, so the re-declaration is what makes the `calc()` use the host's factor; everything below the container follows, so one `density` on a form changes every field. Limit: a node `theme` override of a `space` token is not carried into a nested density host, which re-declares `space.*` from the default expression.

The sheet also draws focus: `:host(:focus-visible)` and `:focus-visible` inside every shadow root get `outline: var(--ui-focus-width) solid var(--ui-color-focus)` and `outline-offset: var(--ui-focus-offset)`, so components do not style focus themselves. Under `@media (forced-colors: active)` the local colours map to system colours (`--tone: ButtonText`, `--tone-soft: Canvas`, `--tone-on: CanvasText`, `--surface: Canvas`), shadows are removed (`--shadow: none`) and the focus outline is `Highlight`; the block comes after the tone and elevation rules and repeats their attribute selectors so it wins.

### Layouts and placement

`src/core/layout/` holds the closed list of layout types: `column`, `row`, `grid`, `region`, `adhoc` and `flow`. A node sets `layout: { "type": "grid", "cols": 3 }`, and each child sets `placement`. Each type has its own settings and placement fields:

| Type | Container settings | Child placement |
|------|--------------------|-----------------|
| `column` | `gap`, `align`, `overflow` | `grow`, `shrink`, `basis`, `minWidth`, `maxWidth`, `height`, `hideBelow`, `showBelow` |
| `row` | `gap`, `align`, `justify`, `wrap`, `overflow`, `collapseBelow` | `grow`, `shrink`, `basis`, `minWidth`, `maxWidth`, `height`, `hideBelow`, `showBelow` |
| `grid` | `cols`, `rows`, `gap`, `collapseBelow` | `col`, `row`, `span`, `rowSpan`, `height`, `hideBelow`, `showBelow` |
| `region` | `gap`, `collapseBelow` | `region` (`n`, `ne`, `e`, `se`, `s`, `sw`, `w`, `nw`, `center`), `minWidth`, `maxWidth` |
| `adhoc` | `clip` | `x`, `y`, `right`, `bottom`, `width`, `height`, `z` (stacking order, 0 to 999), `center` (`x`, `y` or `both`) |
| `flow` | `gap`, `columns` (1 to 3) | `clear` (`start`, `end`, `both`), `height` |

Allowed values: `gap` is `none`, `sm`, `md` or `lg` (default `md`; a container with no `layout` stacks its children as a column with the `md` gap); `align` is `start`, `center`, `end` or `stretch`; `wrap` is boolean (below the `sm` breakpoint every row wraps, and no row item is wider than its row); `cols`, `rows`, `col`, `row`, `span` and `rowSpan` are integers 1 to 12; `grow` and `shrink` are numbers 0 to 12 (`shrink` 0 keeps the child at its width); `basis`, `minWidth` and `maxWidth` are sizes, as `height` is (a `maxWidth` never exceeds the container; on a `region` child they bound the content width its side track takes); `justify` is `start`, `center`, `end` or `between`; `overflow` is `visible` or `scroll` (a scrolling row stays on one line and scrolls sideways, a scrolling column scrolls down, and children without `shrink` keep their size); `collapseBelow` is `sm`, `md`, `lg` or `xl`, as are `hideBelow` (the child is left out while its container is narrower than that breakpoint) and `showBelow` (shown only below it); a row with `align` start, center or end also packs its wrapped lines there; a row child with no `grow`, no `basis` and no `minWidth` is no size container, so it is as wide as its content (nor is anything inside it, so a `collapseBelow`, `hideBelow` or `showBelow` inside it measures the nearest container further out); `x`, `y`, `width` and `height` of `adhoc` are literal dimensions (`4px`, `1.5rem`, `50%`, `0`), never `calc()` or a token reference; `clip` is boolean and cuts what reaches past the `adhoc` area (`overflow: clip`), so a window dragged low does not cover what follows. The `height` of a child of a `column`, `row` or `grid` is its block size: a dimension or a math function of dimensions (`calc(100vh - 60px)`, `min(480px, 60vh)`, `clamp(…)`), where viewport lengths may appear (`vw`, `vh`, their dynamic, small and large forms `dvh`, `svh`, `lvh`, `dvw`, `svw`, `lvw`, and `vmin`, `vmax`), never a token reference. It gives a height to what has none of its own: a record view (a list, a table, a tree), which takes its host's height, and an `adhoc` area, whose children are absolutely positioned. In a column it does not shrink.

A placement can be linked as a whole: `"<-placement": "$.data.desk.spot"` takes every field from the store, and a write to the linked object moves the child, so a window manager keeps placements in data and the document links each window to its record. Only where the linked placement sits is checked (`SUI-LAYOUT-PARENT`, `SUI-LAYOUT-ROOT`); its fields are not, since they come from the store. A link to one field (`placement: { "<-x": … }`) is `SUI-LAYOUT-FIELD`: the node reads its placement as one object, and a field link inside it is not followed.

A component that has no `layout` can declare the placement its children carry with a `placement` key in its `*.state.json`: a table of properties like `properties`, where `_` properties are content (tabs: `_tab`, `icon`, `badge`). A shape cannot have both `"layout": true` and `placement`.

`validateDocument` runs the `layout` and `placement` validators, which report `SUI-LAYOUT-TYPE`, `-SETTING`, `-VALUE`, `-FIELD`, `-PLACEMENT` and `-REQUIRED` for unknown or disallowed types, settings and fields, `SUI-LAYOUT-UNSUPPORTED` for a `layout` on a component whose shape does not support it, `SUI-LAYOUT-PARENT` for a `placement` under a parent that has neither a layout nor a placement shape (naming the parent), and `SUI-LAYOUT-ROOT` for a `placement` on the app root. An unknown type's message lists the types and, for a name other systems use (`stack`, `vstack`, `hstack`, `flex` and a few more), the type that does the same (`a stack is "column"`). An unknown setting's message names the settings of its layout type (`Unknown layout setting "wrap" at $.app.layout.wrap: the column layout takes "type", "gap", "align"`), and a `SUI-LOGIC-SHAPE` for an unknown key lists the keys allowed where it stands, so a writer picks the right key instead of guessing. Composed components are checked under `$.composed.<name>`. `validateNode` ignores `layout`; the layout validator reports it.

A component whose shape sets `"layout": true` marks the element that holds its children with `<div layout-host="" />` in its view; the build rejects a layout-capable component without a `layout-host`, and a `layout-host` in a component that does not support `layout`, as `SUI-BUILD-TEMPLATE` naming the view file. `<sui-node>` writes `layout`, `layout-<setting>` attributes and `--layout-<setting>` custom properties on the `layout-host`, and `placement` as attributes (`region="nw"`, `col="2"`, `row-span="2"`) on each child. The build prepends one stylesheet per layout type (`generateLayoutSheets`, `src/dom/layout/`), generated from the closed lists, to every layout-capable component, so changing `layout` or `placement` in state rearranges the children with no component code. The `layout-host` sets `container-type: inline-size`, so keep it a block-level box: a host that sizes to its content collapses to zero width.

**Flow.** A `flow` container is a `flow-root` whose children are blocks one under another, `gap` apart, so a floated child (a `figure` with a wrap) has the text after it run around it; `columns` 2 or 3 sets newspaper columns with a faint rule between, and a child's `clear` starts it below the floats on its side.

**Breakpoints.** `BREAKPOINTS` is `sm` 480, `md` 768, `lg` 1024 and `xl` 1280 px of container width. A `grid`, `row` or `region` with `collapseBelow` stacks its children as one column in key order when its container is narrower than that width; without `collapseBelow` it never collapses. A container query cannot restyle its own container, so the sheet makes the component host `display: block; container-type: inline-size` and the queries restyle the `layout-host` inside it. The width compared is the host's content box, so the host's own padding is not counted. A nested layout host responds to its own component host's width.

**Shrinking.** In a `row` with at least one growing item (`grow` 1 or more), the growing items take the squeeze when the row runs short of space and the other items keep their content width, so a label, a badge or an amount beside a growing text is never cut. A `row` with no growing item shrinks every item, as plain flex does. A child with `shrink` sets its own share in either case.

Limits: `grow` has rules for whole numbers 0 to 12 only; `adhoc` placement (`x`, `y`, `right`, `bottom`, `width`, `height`) uses typed `attr()`; `right` and `bottom` hold a child to the far edges (a panel floating in a corner), `center` holds it in the middle of the area on an axis whatever its size (over `x` and `y`), and with `y` and `bottom` both set the child takes the height between them. A child narrows to what is left beside its offsets, so it does not reach past the area. In a `clip` area a child with a `width` keeps it and its place, and what reaches past the edge is cut, as a window on a desktop is. A component host is a size container (`container-type: inline-size`), so a child with no `width` has no width of its own in an `adhoc` area. The placement needs a browser that supports typed `attr()` (Chromium 133 and later), and the `adhoc` container needs its own height because its children are absolutely positioned (give it a `height` in its parent's placement); empty tracks of a `region` layout still take the gap.

## Convention scan

`scanLibrary(fileMap)` turns a component library folder into a typed list of components by file convention alone. The
file map is a record of relative path (forward slashes) to content; only the paths are read, so it needs no file system
and no DOM.

    <group>/<name>/<name>.<role>.<ext>

| Role | File |
| --- | --- |
| view | `<name>.view.html` |
| css | `<name>.view.css` |
| controller | `<name>.controller.ts` |
| state | `<name>.state.json` |
| composed | `<name>.composed.json` |
| locale | `<name>.locale.<code>.json` |

- The folder name is the component name, camel-cased for state (`text-field` gives `textField`); the tag is `ui-` plus
  the folder name. Folder names are lower-case kebab. Parent folders are grouping only and become `group`.
- A folder is root (`view.html` and `state.json`), composed (`composed.json`) or shape (`state.json` and locale files
  only), never a mix. A shape component is a mark a graphics renderer draws (a chart bar, a diagram node): it has no
  tag, module or CSS, only a catalog entry with `tier: "shape"`. In a `ComponentLibrary` it is a `ShapeEntry` (`{ tier: 'shape', shape }`, no tag):
  its nodes resolve over their shape's defaults and are validated, linked and localised as a root component's
  (`entryShape(entry)` gives the shape of a root or shape entry), but `<sui-node>` never renders one, the dispatcher
  (`componentTags`) hears no tag for it, and `mountApp` and `writeNode` refuse one outside a slot that names it with
  `SUI-NODE-CHILD`.
- Result: `{ components, errors }`. Each component is `{ name, tier, tag, group, files, locales }` (a shape component
  has no `tag`), sorted by name. A
  component with any problem is left out and its errors are reported; the others are still returned.
- Errors: `SUI-BUILD-FILE` (a file outside a component folder), `SUI-BUILD-ROLE` (an unknown role or a file name
  different from its folder), `SUI-BUILD-NAME` (a folder name that is not lower-case kebab), `SUI-BUILD-DUPLICATE` (two
  components with the same name, including a root and a composed one; both files named), `SUI-BUILD-TIER` (root and
  composed files in one folder), `SUI-BUILD-TIER-SHAPE` (a state file with a stylesheet or controller but no view) and
  `SUI-BUILD-MISSING` (a root component without its view or state file).

## Exposed paths of a composed component

`exposes` in a `*.composed.json` (or in a document's `composed` entry) maps an override path to what it changes: `"footer.children.confirm.tone": "Confirm button tone"`. It is the interface the minion reads in `ui_component_get`.

- `parseComposed(json, file)` returns the default tree without `exposes`, the `exposes` list and `SUI-BUILD-SHAPE` or `SUI-BUILD-EXPOSES` errors (an `exposes` that is not an object, a path with an empty segment, a description that is empty or not a string). `checkComposedExposes(parsed, library, file)` then reports each path that resolves nowhere, with the file. `buildLibrary` runs both and a component with an error gets no catalog entry or module.
- A path resolves when every segment is a key of the resolved default tree (nested composed components are expanded), or when the last segment is a property, slot, `children` or `layout` the nested node's shape declares (`body.children` on a form that has no children yet), or `on` / `on.<event>` for an event the shape declares.
- A document's `composed` entries are checked the same way by `validateDocument`: `SUI-DOC-EXPOSES` at `$.composed.<name>.exposes.<path>` (or `$.composed.<name>.exposes` when the value is not an object).
- `checkExposes(exposes, tree, library, composed?)` and `exposedPathResolves(resolved, path, library)` are the shared checks.

## Patterns

A pattern is a ready tree for a screen, found by search and copied into an app. It is a `patterns` part, an owner's own or a release of the library owner's (docs/design/packs.md); its kind is `screen` (`PATTERN_KINDS`; an app is its screens, so there is nothing else to pattern). `src/core/convention/patterns.ts` reads, checks and applies one.

- **Keys.** `summary` (one line, at most 120 characters), `purposes` (the `checkPurposes` rule of components), `tree` (a node), and optional `kind` (it must match the folder), `slots` and `params`. Paths in `slots` and `params` use the syntax of `exposes`, relative to the tree (`children.grid.pageSize`); there is no templating in the tree.
- **Slots** map a name to `{ path, description }`: the node where the agent adds content after the pattern is applied.
- **Params** map a name to `{ type, default?, required?, paths, description }`. `type` is one of `PATTERN_PARAM_TYPES` (`string`, `number`, `boolean`, `path`, a state path such as `$.data.products`); `paths` lists every tree path the value is written to. A param needs a `default` that fits its type, or `required: true`.
- **`readPattern(json, file, kind)`** returns `{ pattern?, errors }`. Each problem is `SUI-PATTERN-SHAPE` with its path; an unknown key names the keys allowed there.
- **`checkPattern(pattern, library, file)`** reports, as `SUI-PATTERN-SHAPE`: a component not in the library; a node of a root component that fails `validateNode` (the node error's code leads the reason; `$row` is legal inside a row template; a composed node is not opened); a child its slot's `childComponents` does not accept; a slot or param path that does not resolve (`exposedPathResolves`); a screen that holds an `app` node. `checkPatternPurposes(patterns)` reports a purpose two patterns share as `SUI-BUILD-PURPOSE-DUPLICATE`.
- **`applyPattern(pattern, values?)`** returns `{ tree?, slots, errors }`: a copy of the tree with each value (or its default) written at each of its paths, and the slots as `{ name, path, description }`. An unknown param (the message lists the params), a missing required param or a value of the wrong type is `SUI-PATTERN-PARAM`, and no tree is returned. The pattern is not changed.

## Resolving a node

`resolveNode(node, library, composed?, { path? })` turns a node into one merged, fully resolved tree. It is pure and
never throws; problems come back in `errors`.

- A root component's node is merged over the shape's defaults. A composed component's node is merged over its default
  tree; its values address nested nodes by path, such as `footer.children.confirm._title`.
- Every nested node (`children` and node-typed slots) is resolved the same way, so a composed component can contain
  another one.
- Merging is deep and sparse. Arrays are replaced whole; `children`, slot maps and the entries of a keyed `map`
  property (a table's `columns`) merge by key; `null` removes a default child, slot node or `map` entry
  (`children.table.columns.actions: null`). Where the shape does not make the place a `map` property, `null` is a value
  and stays one: a nullable property, `$.data`, or a `map` property set to `null` as a whole. A node that names a
  different component replaces the node under it.
- A composed file's `exposes` key is metadata and never reaches a resolved node. A node may still override a path that is not exposed; `exposes` is guidance, not a lock.
- The document's `composed` entries win over the library; a name that is also a library name is `SUI-DOC-COMPOSED`
  (`checkComposedNames`).
- A composed component that contains itself through default trees is `SUI-NODE-CYCLE`, with the chain in the message;
  an unknown component is `SUI-NODE-UNKNOWN`. Both carry the state path.
- `instances` maps each state path where a composed component was expanded to the composed names, outermost first.

```ts
const { node, errors, instances } = resolveNode({ component: 'confirmDialog' }, library, document.composed);
```

## Links

Code is in `src/core/links/`, exported from `@punyts/stateui-app/core`. A `<-key` property makes the node's `key` a
store alias (`store.link`) of its target, so reads, writes and change events follow the data.

- **`extractLinks(resolvedTree, { path? })`** returns `{ tree, links, linkedPaths, errors }`. `links` holds
  `{ statePath, key, target }` for every `<-key` (in nodes and in nested objects such as map items; `on` entries are
  skipped), `tree` is a copy without them. A target must start with `$.data` or `$row`, be the sync status (`$.runtime.sync`, `.mode`,
  `.status` or `.waiting`), be the requests (`$.runtime.requests`), be an active theme name (`$.theme.active.theme`, `.mode`, `.brand` or `.motion`) or the
  language (`$.locale`): a picker linked to one shows it and switches it, or be a node reference (`#name.path`, `.path`) to a stored property (a field's `value`) or an exposed runtime property; `$.server` or a path below it is `SUI-LINK-SERVER`
  (server-only), anything else is `SUI-LINK-TARGET`, an empty key is `SUI-NODE-NAME`. `linkedPaths` lists every linked property path (`statePath.key`); locale overlays and state snapshots exclude
  them.
- **Node references.** `#name.path` (nearest ancestor, the node itself included, whose id is `name`, or an instance of
  composed component `name`; a node's id is its `@id`, otherwise its key) and `.path` (own subtree) may be a link target when the property they reach is `exposed` in that
  node's shape: `"<-value": "#orders.current.customer"`. With `options.library` (and `instances`, the `resolveNode`
  result) `extractLinks` resolves the reference to the runtime path, `#orders.current` giving
  `$.runtime.nodes.app.…orders.current`. A node that does not exist, or whose shape has no such exposed property (not
  exposed, or not there at all), is `SUI-LINK-MISSING` with the state path of the link. `..x`, absolute `$.app` targets
  and any other form are `SUI-LINK-TARGET`. Without a library references are returned as written. Inside a row
  template (a `row: true` slot or map-item field) relative references resolve against the node that owns the
  template; `resolveRowLinks` takes `owner` (the owner's chain) for the same rule, and `library`.
- **`applyLinks(store, links)`** calls `store.link(statePath.key, target)` and returns errors: `SUI-LINK-CYCLE` when the
  target is the property, inside it, above it or loops through other links, `SUI-LINK-MISSING` otherwise, each with the
  node path. `validateDocument` refuses the same loops before the app runs (`SUI-LINK-CYCLE` on each link of a
  loop, `#a.value` on `a`, or `a` and `b` linked to each other), so a writer that checks the document never stores one. It is idempotent per store (the same link twice does nothing; a new target re-points) and tries every link.
  `disposeLinks(store, links)` unlinks what `applyLinks` created; listeners stay registered.
- **`runtimePath(appPath)`** is the only place that builds a node's runtime path: `$.app.a.b` gives
  `$.runtime.nodes.app.a.b`. `RUNTIME_PATHS` names `nodes`, `icons` and `empty`, which are separate keys.
- **`resolveRowLinks(rowNode, rowPath, { path? })`** is `extractLinks` for one record-view slot: `$row.x` becomes
  `<rowPath>.x` (for example `$.runtime.nodes.app.orders.slots.3.row.customer`) with `allowMissing: true`, so a missing
  field reads as `undefined` and updates when it appears. Only `row` is re-pointed. `path` is the row node's state path
  and defaults to the parent of `rowPath`.

## `on` entries and targets

A node's `on` maps an event its component declares to one command object or an ordered list of them.

```json
"on": { "press": [ { "command": "set", "target": "$.data.name", "value": "x" }, { "command": "close", "target": "$parent" } ] }
```

A command object is `{ command, target?, value? }`. `value` is the command's argument: what `set` writes, the key
`select` takes.

The host reads an app by ids (docs/design/state-definitions-and-instances.md): every event of a node that carries an
`@id` reaches `hooks.onRaised` as a `RaisedReport` `{ id, event, value?, row? }`, with the event's payload as `value`
and, for a node in a row template, the row's record as `row`. Nodes without an id are never reported. There is no
command that sends an event to the host.

| Command | `target` | `value` |
| --- | --- | --- |
| `set` | a property to write (`$.data.name`, `.pressed`) | required |
| `toggle` | a boolean property | none |
| `navigate` | a screen name, such as `product` (not resolved) | the params, where `$row` and `$row.path` values are read at any depth |
| `request.approve`, `request.withdraw` | none | the request's id, such as `"$row.id"` in a row over `$.runtime.requests` |
| `request.reject` | none | the id, or `{ id, note }` |
| `undo`, `redo` | none | none: the host's sync client asks the authority to step the person's app instance back or forward through its history (the `history` runtime message) |
| a component command | a node; absent means the node itself | the argument |

Targets: `#name.path` (nearest node, starting with the node itself, whose id (`@id`, otherwise its key) is `name` or that is an instance of
composed component `name`, then the path below it), `.path` (own subtree), `$parent` (nearest ancestor whose component
declares the command), `$row` / `$row.path` (the record a row template's slot shows) and `$.app…` (absolute; in a
screen, `$.screens.{name}…` paths of that screen name nodes too, while in the app node's `on` they are plain state paths). Dot
climbing (`..x`) is rejected.

**`$event`.** A `value` of `$event` or `$event.path`, also inside an object or a list, is the payload the event was
raised with or a field of it (a chip list's key on `remove`, a text field's text on `send`): `{ "command": "set",
"target": "$.data.removed", "value": "$event" }`. A payload that has no such field, or is not JSON, gives no value.

**`$row`.** Legal as a `target` and as a `value` (`"value": "$row.id"`) only inside a row template (the value of a
`row: true` property or map-item field). It resolves through the slot's `row` alias, so `{ "command": "set", "target":
"$.data.selected", "value": "$row.id" }` writes the id of the record the slot shows and `{ "command": "delete", "target":
"$row" }` is a component command handled by the node that owns the template (the nearest node of its chain whose shape
declares the command). Outside a row template `$row` is `SUI-ON-TARGET` (and `SUI-LINK-ROW` from `validateNode`). Other
relative targets (`#name.path`, `.path`) inside a row template resolve against the owning node's `$.app` path, never
against the slot's runtime path. `resolveTarget(target, chain, rootPath, rowPath?)` takes the row alias path (any marker
when validating) and `findRowProvider` picks the owner for a command aimed at `$row`.

A write to `$row.field` lands on the record itself, through every alias between the slot and the data: in a list whose
`items` link to a `$.data` map, `{ "command": "toggle", "target": "$row.done" }` changes `$.data.tasks.<key>.done`. For a
control that shows the field, prefer the link alone (`"<-checked": "$row.done"`): it shows the record's value and saves
the change, and a slot that is recycled for another record shows that record's value. A control with the link and a
command on the same target is `SUI-ON-LINKED`.

`validateOn(resolveResult, library)` returns `SUI-ON-SHAPE` (an entry that is not a command object or a list of them),
`SUI-ON-EVENT`, `SUI-ON-COMMAND`, `SUI-ON-VALUE` (a literal `value` of a command the target lists in `commandValues` that is not a key of that map, read from the node or its default; a path or `{{ }}` value is not checked), `SUI-ON-NEED` (a command the target lists in `commandNeeds` without what it needs: `value` or `from` for a `value` command, `$row` as the target from inside a row template for a `row` command, and for a payload command (`box`, `place`) `value` or `from` or an event the node's component lists in `eventPayloads` with that kind; the message names the command and the path), `SUI-ON-LINKED` (a `set` or `toggle` on `change` or `input` whose target is also the target of one of the node's own `<-` links: the component wrote its value and the link saved it, so a toggle flips it back) and `SUI-ON-TARGET` errors with the state path. `parseTarget` and `resolveTarget` are
exported so the runtime dispatcher uses the same rules.

## Document validation

`validateDocument(document, catalog, options?)` runs every structural check without a DOM and returns
`{ valid, errors }`. `catalog` is a `ComponentLibrary` or the content of `catalog.json` (`libraryFromCatalog` converts
it). `valid` ignores warnings. The function never throws; every error carries a state path (`$` when it concerns the
whole document). `options.isIconName` checks icon names against the server's `icons.json`; a name the document's own
`icons` defines is accepted before it is asked (see App icons). `options.mode` (`standalone`,
`persisted` or `full`) says how the app keeps its state: in `standalone` and `persisted` mode there is no app server, so
every string of the document that names `$.server` or a path below it (an `on` target, a command value) is
`SUI-DOC-SERVER`; `full` or no mode allows it.

Order of checks:

1. A value that is not an object, or cannot be serialised, is `SUI-DOC-SHAPE`.
2. The closed limits (nodes, depth, bytes, data). A breach returns only the limit errors and nothing else runs, so an
   oversized document is never resolved.
3. Root keys and their types (`SUI-DOC-TYPE`; `runtime` and unknown keys are `SUI-DOC-KEY`), and a missing `app`
   (`SUI-NODE-MISSING`).
4. Integer-like keys in `children`, `options`, `columns`, `items`, `steps`, `messages` and every object under `data`
   (`SUI-DOC-ORDER`). The `records` or `items` of a node that has an integer `total` are exempt: a paged record view
   reads them by position, so the key is the position and key order carries nothing (`query` writes them this way).
   Screens (`screens`, `start`) are checked here too: a screen name is a screen name (`isScreenName`), an entry is `{ title?, params?,
   root }` with params as typed declarations (`FIELD_TYPES`), `start` is required with screens and names one, and has
   no meaning without them. Each problem is `SUI-DOC-SCREEN` at `$.screens.{screen}` or `$.start`. `route` is not a
   document key: `$.route` is the store branch of navigation (see below).
5. The `app` tree, each screen's `root` (at `$.screens.{screen}`, no `.root` segment) and each document `composed`
   tree: every component resolves, composed cycles, reserved names, each
   merged node against its shape (`validateNode`), and `<-` links. A `$.data` target must exist, a node reference must
   reach a property its component declares that is neither content nor a runtime property it does not expose
   (`SUI-LINK-MISSING`). A stored property links to the node's own state path (`#notes.value` to
   `$.screens.home.…notes.value`), an exposed one to its runtime branch; a loop of links is refused when they are applied.
6. The registered plug-in validators, whose errors are merged.

`registerDocumentValidator(name, (context) => BuildError[])` returns a function that removes it. `context` holds the
`document`, the `library` and the resolved `tree` (`node`, `instances`). Validators run in registration order; the `on`
validator (`validateOn`) is registered by default, then `layout`, `placement`, `step`, `paint`, `label`, `logic` and `route`; the theme and
locale validators of epic 3
register the same way. A validator that throws is reported as `SUI-DOC-VALIDATOR`. The `step` validator warns
(`SUI-STATE-STEP`) when a node whose component has the number properties `min` and `step` (the number field) writes both
as numbers with `step` above 0 and `min` not a multiple of `step`: the field counts its values from `min`, so `min: 0.01,
step: 1` refuses 1250. Use `min: 0` or a step that divides `min`. It is a document validator because `validateNode`
sees one property at a time and the rule relates two.

The `paint` validator (`validatePaints`, graphics G1.3) reads every written value of a property whose shape has the
`color` validator, also inside map items (a gradient stop's `color`): a paint name that the `paints` of the nearest
ancestor (or of the node itself) do not define is `SUI-STATE-PAINT`, and a token reference `{group.name}` that the theme
does not have is `SUI-STATE-TOKEN`, each at the property's state path. Tokens are looked up through the
`hasToken(name)` option of `validateDocument` (passed on as `context.hasToken`, as `isIconName` is passed);
`themeTokenLookup(library)` builds it from the default tokens and the component tokens of the library's root
components, and without it a token is checked by syntax only. A linked value (`<-fill`) is not read, nor a paint name
where `paints` is linked or where no ancestor has `paints` (a composed tree is checked where it is used). The `label`
validator (`validateShapeLabels`) warns (`SUI-STATE-LABEL`) for a node whose shape has an `interactive` property, which
it sets to `true`, without a name: its shape's naming property (`_label`, else `_alt` as an image's, else `_title` as a
card's), non-blank or linked.

The `scenes` validator (`validateSceneCount`, graphics G3.4) warns (`SUI-DOC-LIMIT-SCENES`) when one page would show more
than `MAX_SCENES_PER_PAGE` (16) `scene3d` nodes: each scene has its own WebGL context and Chromium keeps at most 16 per
page, so the oldest scenes would lose theirs and show `_fallback`. A page is the `app` node (or the one tree of an app
without screens) with one screen: `$.app` over the limit is warned once there, otherwise each screen whose scenes and
those of `$.app` are over it is warned at `$.screens.{name}`. The warning names the count; the document stays valid.

Node fields inside map items (a table column's `cell`, a `descriptionList` item `node`) are resolved, validated against
their component's shape and checked for `on` and links like any other node; those of a `row: true` field are row
templates. `nodeChildren(node, path, shape)` (from `@punyts/stateui-app/core`) lists the nodes below a node this way.

A runtime property that still has its default in a resolved node counts as not set; only a node that gives it another
value is `SUI-STATE-RUNTIME`.

Layouts, node overrides, ordered keys, `on` entries and the node limit cover the screens as they cover `app`.
`core/route/` holds the route: `ROUTE_PATH` (`$.route`), `APP_COMPONENT` (`app`), `screenPath(name)`
(`$.screens.{name}`), `findAppNodes(value, path)` (the paths of the `app` nodes in a tree), `RouteState` (`{ screen, params, kept? }`), `paramDefaults(declarations)`
and `initialRoute(document)`, the `start` screen with copies of its params' defaults (undefined without screens).

**Navigating.** `{ "command": "navigate", "target": "product", "value": { "id": "$row.id" } }` moves `$.route` to a
screen, in an `on` entry and in logic (browser and server alike). `routeTo(screens, screen, params)` gives the route it
writes in one commit (the defaults of the screen's params with the given ones over them) or the reason it refuses: no
such screen (with the nearest names), params that are not an object, a param the screen does not declare, a value
that does not fit its type or validators, or a required param left out. In logic a refusal fails the transition
(`logic.failed`); in `on` it is `SUI-RUN-ON-COMMAND`. The browser runs it through the dispatcher's `navigate` option,
which `mountApp` sets for a document with screens; logic hosts give `screens()`. The `route` document validator checks
every `navigate` of the app node, the screens and the logic with `checkNavigate`: `SUI-ROUTE-SCREEN` for a target that
names no screen, `SUI-ROUTE-PARAMS` for literal params that do not fit (a `$`, `^` or `{{ }}` value is checked by name
only; a command with `from` by screen only). A node whose component has a string `screen` property (`link`,
`menuItem`) is checked the same way, with its `params`: the errors are at the node's `.screen` or `.params`. A
component command named `navigate` is shadowed by the system command. An `on` command in a screen whose target is
under `$.app` (the app's `toasts`) is found from the root at `$.app`.

**Kept views.** A screen with `keep: true` keeps the params a person last had on it: `routeTo(screens, screen, params,
current)` records them in `$.route.kept` (`{ <screen>: params }`), and a `navigate` to that screen that names no params
(none, `null` or `{}`) returns to them while they still fit, else to the defaults. `$.route` is the person's instance
state, so the kept views go with them across sessions and devices; `layInstances` keeps those of screens that still keep
their params and still fit (`keptRoutes(screens, kept)`). `checkNavigate` does not ask a keeping screen's required
params of a navigate that names none. Node state a person changes (a viewport's pan and zoom) is kept in the instance
as before. Tests: `src/core/route/navigate.test.ts` ("routeTo: kept views"), `src/core/snapshot/instance.test.ts`.

**The app node.** An app is its screens. In an app with screens `$.app` is an `app` node: its `layout` (any layout
type) places the screens, which are its layout items, by each screen root's `placement`; it holds the app-wide things
(the document title, `toasts`, app events in `on`) and no `children`, so components go in the screens, and a header or
menu every screen shows is a composed component each screen places. The `app` validator (`validateAppRoot`,
`SUI-APP-ROOT`) reports a `$.app` that is not an `app` node, an app node with `children`, and an `app` node anywhere
else (below `$.app`, in a screen, brought by a composed component). The `placement` validator checks each screen
root's `placement` against the app node's `layout`. An app without screens is one tree at `$.app` (a test harness or an
embedded part) and is not checked.

## Dispatching `on` in the browser

`createDispatcher({ host, store, library, instances?, rootPath?, roots?, hooks?, navigate?, recordHover? })` listens on `host` (the
element the store is mounted on) and runs the `on` entry of the node that raised an event. It returns `{ dispose() }`.
`roots` are more roots whose nodes raise events (`mountApp` passes each screen's `$.screens.{name}`); a node's chain and
absolute targets start at the root that holds it, and app events still run on `rootPath`.

**Events are state.** Logic on a server sees state, not events, so before it runs a node's `on` entry the
dispatcher writes the event into state in a branch of its own: `$.raised.<node path without $.>.<event>`
(`src/dom/on/raised.ts`), never into the node's state, so a component that watches its subtree (an accordion, a tree)
is not disturbed. The app starts with an empty `$.raised`, and the runtime protocol syncs it like `$.data`. The value
is the payload when the event carries data (a row's key; a drawing's `{ key, x, y }`, without its `shape` path), else
`true`, and it is written with the store's `always`, so each occurrence is a change even when it repeats the last
(a second press, the same row activated again). A rule or machine triggers on that path (`$.raised.screens.home.children.save.press`)
and a link can read it. A shape inside a `drawRepeat` copy writes on the repeat, its payload naming the record. Not
written: `change`, `input`, `valid`, `invalid` and `changed`, whose result the component already writes, and
`query`, which comes as fast as typing. `hover` is written only with `recordHover`, which `mountApp` sets when the
document names a `$.raised` path with a `hover` step (or a pattern step that matches it, `*` or `{name}`;
`usesRaisedHover`), and at most once per `HOVER_THROTTLE_MS` (250 ms) per node, the last hover in a window landing
when it ends. A node in the runtime branch (a record view's row) writes under `$.raised.runtime…`.

**Events.** A root component raises an event on its own element, with `bubbles` and `composed` set; `detail` is the
payload:

    element.dispatchEvent(new CustomEvent('press', { detail, bubbles: true, composed: true }));

The node is the one at the element's state path. An event the node's `on` does not mention does nothing.

**Shape events.** A shape component (graphics) has no element, so its drawing raises the event for it, with a string
`detail.shape` naming the shape's state path (`detail` is `{ shape, key, x, y }`, the position in drawing units). The
dispatcher listens for the events of root and shape components alike. When `detail.shape` is below the state path of the
element that raised the event, the `on` entry of that shape node runs, with the frames from the root down to it, so
`#name` and `.path` resolve as for any node; a `shape` outside that subtree (or the element's own path) runs nothing and
is reported as `SUI-RUN-DRAW` with the element's path. A copy of a `drawRepeat` (`<repeat>.rows.<key>`, or a shape inside
one) is not a node: the entry of the matching node of the repeat's row template runs (`<repeat>.row…`), with `$row` at the
record (`<repeat>.records` resolved, plus the record's key in the set as `recordKeys` gives it) and relative targets
resolving against the frames down to the repeat, as the document check reads a row template. A copy whose record is gone
runs nothing. `recordKeys(records)` (from `core`) is the rule the component library's row binder names its copies by: an
array by distinct `id` (a path segment), else by index; a map by its keys.

**Slots in the runtime branch.** An event raised by a node under `$.runtime.nodes` (a record-view slot, a table cell) runs
the `on` entry of that runtime node. Its owner is the longest prefix of its app path that is a node of `$.app`; relative
targets resolve against the owner's chain, and `$row` against the `row` alias of the nearest slot at or above the node
(`<slot>.row`).

**Commands.** An entry is one command or an ordered list. A failing command stops the list and reports, through
`@punyts/core` and `hooks.onError`, with the node's state path: `SUI-RUN-ON-TARGET` (a target that does not resolve),
`SUI-RUN-ON-COMMAND` (the store refuses a write, `toggle` meets a value that is not a boolean, a component command is not
declared or not handled, a handler throws) or `SUI-RUN-ON-SHAPE` (a malformed entry).

- `set`: writes `value` to the target property or path.
- `toggle`: negates the boolean at the target.
- Any other command is a component command. The target defaults to the node itself; `$parent` is the nearest ancestor
  whose shape declares the command.

**Component command interface.** A root component lists its commands in the shape's `commands`. At run time its element
carries a `commands` object with one synchronous function per listed command:

```ts
controller: ({ element }) => {
    (element as CommandElement).commands = {
        close: (value, payload) => { /* value: the command's value; payload: the event's detail */ }
    };
    return { dispose: () => { delete (element as CommandElement).commands; } };
}
```

A command aimed at `$row` from a row template is also given the store path of the record as a third argument. The function
throws to fail. The dispatcher does not search closed shadow roots.

`dispatcher.command(target, name, value?)` runs a component command of the node `target` names (`#name` or a `$.app` or
`$.screens` node path), as an `on` entry of the app node would; logic's `node-command` uses it.

### Key bindings

An `on` entry named `key.<chord>` binds a key: `"on": { "key.mod+plus": { "command": "zoomIn", "target": "#board" } }`
(docs/design/stateui-page-gaps.md). A chord is modifiers in the order `mod`, `ctrl`, `meta`, `alt`, `shift` (`mod`
is Ctrl, or Cmd on Apple systems) and one key of `KEY_NAMES`; `chordProblem` says why a text is no chord, and
`validateOn` reports it as `SUI-ON-KEY`. A character key or a digit names no `shift`, and Tab and Shift+Tab cannot
be bound. The dispatcher listens for key presses on the host (and, unless the app is embedded, on the page body): a
press runs the binding of the focused node, then its ancestors up to its root, then the app node; with nothing
focused it starts at the current screen's root. While the person types in a field only the chords `firesWhileTyping`
allows fire, never one of `FIELD_CHORDS`. A binding that ran prevents the browser's default. A press made in an app mounted
inside this one, which the inner app ran no binding for, comes to this one as a press with nothing focused. The
binding's `$event` is `{ key, typing }`: the chord, and whether the press was made in a text field. A chord no node binds is
written to `$.raised.app.key.<chord>` when the document names that path (`raisedKeyEvents`). `mountApp` writes
`$.runtime.keys` (`{ key, label, aria, path }` per binding) and sets `aria-keyshortcuts` on the nodes that hold
bindings (`markKeyShortcuts`).

An `on` entry named `keyup.<chord>` runs when the chord's key is released (`"keyup.space"` ends a pan that
`"key.space"` started). It takes the same chords, scope, typing rules and `SUI-ON-KEY` check; the chord is read from
the modifiers still held at the release, so Z released after Ctrl is `keyup.z`. A release no node binds is
written to `$.raised.app.keyup.<chord>` when the document names that path. `$.runtime.keys` lists a release binding
with `release: true`, and a node bound on both press and release names the chord once in `aria-keyshortcuts`.
`keyEventPrefix` gives `key.` or `keyup.` of an event name, and `chordOfEvent` reads the chord of either.

## Logic

The `logic` root of a document holds **machines** and **rules** that act on state changes with built-in commands, lookup
**tables** and **computes** that derive values, and **effects** that do async work, so a Save button saves, a count follows
its records and a list pages through a server without an agent in the loop. Logic has three tiers: tables for quick
lookups, `{{ }}` expressions for small scripts, and functions the operator installs, named by path (`$.functions.<group>.<name>`,
see Functions below) for the rest. A cell sets a value in state; listeners (rules, tables, computes, effects) react.

`$.data` holds only data, and a component's settings are its node's own (`#id.prop`). What the logic keeps while it
works (a request about to be sent, an answer, a value it holds back) is a **working value**: `logic.work` names each with
the value it starts with (`"work": { "asked": "" }`), the engine writes it to `$.work.<name>` at start where the state has
none, and units read and write it there. No model describes `$.work`, and it never syncs: each side of an app (the
browser, the server) keeps its own, and a page starts again from the declared values.

```json
"logic": {
  "machines": {
    "addContact": {
      "state": "$.data.flags.phase", "initial": "editing",
      "transitions": [
        { "from": "editing", "when": { "path": "$.data.flags.saved", "is": true }, "to": "saving",
          "do": [ { "command": "set", "target": "$.data.flags.saved", "value": false },
                  { "command": "save-data", "into": "$.data.contacts", "value": { "form": "#entry" }, "as": "save" } ] },
        { "from": "saving", "when": { "result": "save", "is": "accepted" }, "to": "editing",
          "do": [ { "command": "reset", "target": "#entry" }, { "command": "notify", "target": "toast", "value": { "text": "Added" } } ] },
        { "from": "saving", "when": { "result": "save", "is": "rejected" }, "to": "editing" }
      ]
    }
  },
  "rules": {
    "count": { "when": { "path": "$.data.contacts" }, "do": [ { "command": "set", "target": "$.data.stats.count", "value": "{{ size($.data.contacts) }}" } ] },
    "noDrafts": { "when": { "path": "$.data.contacts.{id}", "if": "$trigger.name == 'draft'" }, "do": [ { "command": "reject", "reason": "Draft is not a name" } ] },
    "window": { "when": { "path": "$.screens.main.children.contacts.window" }, "do": [ { "command": "query", "from": "$.data.contacts", "sort": "name", "window": "$trigger", "into": "#contacts" } ] }
  }
}
```

- **Triggers.** `path` is a state path whose steps may be `*` (one segment) or `{name}` (one segment, captured); it
  matches a change at, below or above it. `result` is the `as` name of a `save-data` or `delete-data` command of the
  same machine (or a `call`). `is` compares the value (or the result status, `accepted` or `rejected`), `was` the value
  before the change (`$previous`); either takes a list, any item of which matches (`"was": ["paid", "packed"]`).
  `if` is an expression. `debounce` (milliseconds) fires a path trigger once the path
  has been quiet that long, with the last change. `after` (milliseconds, a machine transition with `from` only) fires
  that long after the machine entered the state; an `after` transition that stays in its state repeats. `after` may be an
  expression (`{{ }}`) of milliseconds, read each time the machine enters `from`: below 0 is 0, and a value that is not
  a number or is past `MAX_DELAY` leaves the timer unarmed.
- **Durable timers: `at`, `every` and a long `after`.** `at` fires at a time: an ISO date-time, a `{{ }}`, or a record
  field path (`"$.data.reminders.{id}.due"`), one job per record, moved when the field changes and dropped with the record.
  `every` is a five-field cron schedule in UTC (`"0 9 * * 1-5"`; `parseCron`, `nextCron`). On the server an `after` reaches
  `MAX_JOB_DELAY` (366 days). A host with `LogicHost.jobs` receives each timer as a `LogicJob` and fires it with
  `engine.fire(id, run)`; `$trigger.run` is the run's key, the same on a retry, and `$trigger.due` its time. A host
  without jobs holds `at` and `every` within a day. The browser lane refuses `at`, `every` and an `after` past a day.
- **Notices and badges (server lane).** `notice` stores a notice for members of the workspace, named by party, never
  by address: `{ "command": "notice", "value": { "to": "$trigger.to", "title": "From {{ $trigger.from }}", "body"?, "screen"?, "state"? } }`.
  `to` is a party or a list of at most `NOTICE_MAX_TO` (200); `screen` and `state` (paths under `$.app`) are what opening
  it opens. `badge` sets the app's own count for a person, shown on the app in the shell: `{ "command": "badge", "value":
  { "count": "$.work.unread", "to"? } }` (`to` absent: the person the logic runs for). The host sends them after the
  transition commits (`LogicHost.notice`, `LogicHost.badge`, given a `LogicNotice` or `LogicBadge`); a host without them
  fails the command. A value that lacks `to` or `title` (`count` for a badge) or holds another key is SUI-LOGIC-NOTICE;
  the browser lane refuses both (SUI-LOGIC-RUNS).
- **A trigger on a node's state.** `path` may be a node reference, `#name.property`: the state of the one node
  whose id (its `@id`, otherwise its key) is `name`, so a rule or a machine transition follows the node when it
  moves in the tree. `{ "when": { "path": "#addBook.pressed" }, "do": [ … ] }` runs on every press of that button, in
  the browser or on the app server, because a button writes `pressed` on each press. A rule with such a trigger answers a change and is never run by
  the start pass (see "Deriving at start"), whatever its commands: a button's `pressed` before any press is no press.
  The reference holds no `*`, `{name}` or `{{ }}` (a node inside a row template is not one node), and it names no
  property the node links (`<-value`): a write to a linked property is a change of the link's target, so the
  validator reports `SUI-LOGIC-PATH` with the target to name instead. The validator resolves it as it resolves a
  command's reference (the app node, then all screens) and reports `SUI-LOGIC-PATH` when no node or several have the
  name. The engine resolves it through `LogicHost.resolve`, in the order a command's reference is looked up (the
  screen shown, the app node, then the other screens): once when it is made, and again before it looks a change up
  whenever `$.route.screen` is another screen than the one it resolved for, so a trigger never listens to the node a
  name meant on the screen that was left. A name that one node of the app has means the same node on every screen;
  give a node that logic listens to such a name. The engine knows the nodes only through its host: a changed document
  gets a new engine (`mountApp` for a loaded document, the app server when it sets the document), which resolves
  again, while a node written into a mounted app with `writeNode` is not seen by that mount's logic, for a trigger as
  for a command. A reference that
  finds no node, or several, while the engine runs listens to nothing and is reported once through
  `LogicHost.failed` with the reason `SUI-LOGIC-PATH: …` (the reference and the unit's path, never a value), and
  again only after it had resolved in between. A guard's trigger may be a reference too. `logicRunOrder` lists no
  read for a reference, of a rule, a machine or a guard, which it cannot resolve without a document; its positions
  are those of the document without the references resolved.
- **Machines.** The current state is the value at `state` (`initial` is written when it has none). The first
  transition of the current state whose trigger matches fires; `from` absent matches any state, `to` absent keeps it.
- **Tables.** `tables.<name>` is a lookup table that only writes values: `inputs` (a path, or `{ path | value | lookup,
  values | breaks }`; `values` is a list with `"*"` for any other value, or `{ keys: <data map> }`; `breaks` are
  ascending numbers, ISO dates or times that split an input into buckets; `lookup: { table, output }` reads another
  table's output), `outputs` (names to the paths they write) and `rows` (conditions for inputs and values for outputs).
  `match` is `"first"` (the default: the first matching row wins), `"unique"` (overlapping rows are `SUI-LOGIC-OVERLAP`)
  or `{ collect: sum | min | max | count }`. A change to an input runs the table, per record when its paths capture
  `{id}`, and only outputs that change are written. A missing input skips the table; a value outside its domain fails.
  Every combination needs a row (`SUI-LOGIC-GAP`; a last row with no conditions is the default), a row that never wins
  is a warning (`SUI-LOGIC-UNREACHABLE`), and tables and computes that feed each other are `SUI-LOGIC-CYCLE`.
  `rows: { "from": "$.data.rates" }` reads the rows from a data map that users edit, ordered by their `order`.
- **Tables are built up front.** `buildTable` works out every cell when the table is built, once per version and shared
  by a hash of the table: one index map per key input, rows painted last to first so the first match wins, numbers in a
  `Float64Array` and other values as indexes into a pool. A lookup is an address into those values. A `{{ }}` output
  that reads only the key inputs is folded into each cell; one that reads other state stays a template evaluated on
  lookup. `generate` fills the cells instead of rows: `{ <output>: "{{ … }}" }` or `{ run, pure: true }` (a compute
  function), evaluated at each value and at each bucket's lower break or its `at` point; a generator reads only the key
  inputs and the paths in `data` (whose change builds the table again). `interpolate: "linear"` on an input with breaks
  gives values between the points. A table of more than `MAX_TABLE_VALUES` (1,048,576 cells × outputs) is worked out
  cell by cell on first use, a warning (`SUI-LOGIC-SIZE`). A table whose key input is another table's output is fused
  into one lookup. `examples: [{ inputs, outputs }]` are checked by `readLogic` (`SUI-LOGIC-EXAMPLE`). The trace of a
  table run carries its `cell` (each input's value or bucket) and winning `row`. `lookup('name', { input: value, … })`
  in an expression gives the outputs of that cell.
  ```json
  "shipping": { "inputs": { "country": { "path": "$.data.order.country", "values": ["NL", "*"] }, "total": { "path": "$.data.order.total", "breaks": [50] } },
    "outputs": { "fee": "$.data.order.shipping" },
    "rows": [ { "country": "NL", "total": ">=50", "fee": 0 }, { "fee": 5 } ] }
  ```
- **Computes.** `computes.<name>` (`{ inputs, run, outputs }`) runs the synchronous compute function at the path
  `run` on its inputs and writes the fields of its answer to the outputs, in the chain like a table. A
  `run` the server does not run is the warning `SUI-LOGIC-FUNCTION`; expression functions are callable by path from `{{ }}`.
- **Effects.** `effects.<name>` (`{ request, run, status, records?: { into, key }, window?, value?, cache? }`) runs the
  async effect function at the path `run` (`(request, { signal }) => Promise<{ first?, records?, total?, value? }>`)
  whenever the value at `request` changes. The request's token is a hash of its value (`requestToken`), so equal
  requests share it; a new token aborts the running call and drops its answer. `status` holds `{ token, state:
  loading | ready | error, total?, reason?, at }`. An answer commits at once: its records merge into the data map
  `records.into` (under `$.data` or `$.server`) by their `key`, the `window` (a list node or a data path) gets them keyed
  by position from `first` with its `total`, and `value` goes to `value`. A later change to a record rewrites the window
  rows that show it. `cache: n` keeps the last n answers by token, so going back to a page refills the window from the
  records map with no call. Removing the request makes the status `idle`. With no function at the path the host's
  `effect(request, signal)` answers (the MCP server asks its agent); with neither, the status is an error. Effects run
  after a chain settles, never inside one, and `engine.effects()` reports each one's token, running call and cache size.
  `error` (a path) gets `{ reason, status? }` when a call fails and is removed when an answer comes.
- **Request effects.** An effect with `route` (and `method`, one of `REQUEST_METHODS`: `GET`, the default, `POST`,
  `PUT`, `PATCH`, `DELETE`) instead of `run` calls a route of the browser edge: a path relative to the page's origin
  (`/apps/{app}/screens`; `routeProblem` refuses a host, a scheme, a query, `.`/`..` and partial `{name}` steps). Each
  `{name}` step is the request's field of that name, URL-encoded (`.` and `..` are refused); `GET` and `DELETE` send the other fields as the query,
  the other methods as the JSON body (`edgeCall`). A 2xx answer is the `value`, or records for an effect with `records`
  or `window` (`{ first?, records, total? }`); any other status fails with the body's `message` or `error` and the
  status (`edgeAnswer`). The engine calls the host's `request(call, signal)` adapter (`LogicRequestAdapter`); without
  one the effect fails. A request effect calls as the person, so it runs in the browser: its side defaults to
  `browser`, `runs: "server"` is `SUI-LOGIC-RUNS`, and so is a `$.server` path in any of its paths, with or without
  `runs`. `mountApp` passes `MountOptions.request`, by default `relayRequests(origin)` of the page (`src/dom/hardip/relay.ts`: same-origin
  cookies, JSON, `redirect: 'error'`, a path that leaves the origin refused, at most `MAX_RELAY_ANSWER_BYTES` bytes of answer
  read, by `Content-Length` and then counted on the stream: `boundedText`). An `embedded` app (one inside another)
  gets `EMBEDDED_REQUESTS`, which calls nothing, unless its host passes an adapter (`OpenedApp.options.request`). A
  runtime in a frame gets `noRequests(reason)` unless `RuntimeOptions.request` gives one; an in-page runtime uses the
  page's (`pageRequests`). Tests: `src/core/logic/request.test.ts`.
  ```json
  "fetchOrders": { "request": "$.data.orders.request", "run": "$.functions.host.ordersFetch", "status": "$.data.orders.status",
    "records": { "into": "$.data.orders.records", "key": "id" }, "window": "#orderList", "cache": 20 }
  ```
- **Browser effects.** An effect with `browser` (one of `BROWSER_EFFECTS`) instead of `run` or `route` asks the
  window for what only it does: `clipboard` writes the request's `text` to the clipboard and answers `true`; `kept`
  keeps a value in this browser by the request's `key`, at most `MAX_KEPT_KEY` characters: a request with `value` keeps
  it and answers it, one without answers the value kept, or `null`; `address` answers the page's address as a
  `PageAddress` (`{ path, query, hash, entry }`, `entry` being the value its history entry holds) after moving it as
  the request asks: `go` (a "/…" path of the page's own origin) replaces the address, or with `push: true` adds an
  entry holding `entry`; `back: true` goes back and answers `null`, since the window moves later. A page-mounted app (`window`) hears Back and Forward as the app
  event `address.moved` with the `PageAddress` it moved to; `live` hands the request to the page's `LiveAdapter`
  (`RuntimeOptions.live`, which a page that shows a live app passes, such as an editor's host) and answers what it
  answers, and fails without one; `icons` adds the request's `icons` (path data by name) to the page's icons
  (`$.runtime.icons`) and answers `true`. It takes no `run`, `route`, `method`, `records`,
  `window` or `cache` (`SUI-LOGIC-SHAPE`), and like a request effect it runs in the browser (`SUI-LOGIC-RUNS`). The
  engine calls the host's `browser(kind, request, signal)` adapter (`LogicBrowserAdapter`); without one it fails.
  `mountApp` passes `MountOptions.browser`, by default `pageBrowser` of the page's window (its clipboard, and its
  `localStorage` under `KEPT_PREFIX`, shared by every app of the origin that is its page); an `embedded` app gets none
  unless its host passes one, and a runtime gets `pageBrowser` only with `RuntimeOptions.window`: without it every
  browser effect fails, in a frame as in the page. A browser effect runs in the browser in a Full-mode app. Tests: `src/core/logic/browserEffect.test.ts`, `src/dom/mount/requests.browser.test.ts`.
- **Streaming reads.** A `GET` request effect with `stream: true` reads a route that answers with a stream of events
  (`text/event-stream`, one JSON value each): each object heard joins the list at `value` with `seq` (numbered from
  one in the order heard, rising over the effect's later calls) and `at` (when it was heard). The list keeps the last
  `MAX_STREAM_EVENTS`; the status stays `loading` while the stream is open and is `ready` once the route ends it. The
  request adapter's `heard` argument takes each event (`readEvents` reads them from a response). A newer call stops
  the stream of the one before. Tests: `src/core/logic/request.test.ts`, `src/dom/mount/requests.browser.test.ts`.
- **Leaving the page.** `navigate` to a `/…` target (literal, with `{name}` steps and the query from `value`, or an
  expression giving the path) leaves the app for that page of the origin once the transition commits, through the
  host's `leave` (`MountOptions.leave`, `pageLeave`); with `tab: true` it opens the page in a new tab instead, through
  `open` (`MountOptions.open`, `pageOpen`, same origin only, `noopener`). A host without them fails the transition.
  A runtime in the page is given all three (`leave`, `open`, `browser`) by `RuntimeOptions.window`, which a host sets
  only for the app that is the page itself. Tests: `src/core/logic/browserEffect.test.ts`.
- **Commands.** `set`, `merge`, `copy`, `toggle`, `increment`, `reset` (the document values with shape defaults),
  `save-data` (a record into a data map, with a new key or `key`), `delete-data` (a record, or with `filter` every record of a data map
  the filter holds for, none when a guard refuses one; its result has the `count`), `pull-data` (a record into a form),
  `query` (sort, filter and window a data map into a list's records, keyed by position (the key is the position in the sorted, filtered result, so a window
  starting at 20 has the keys `20`, `21`, ...; the record's own key goes in its key field), and its `total`; into a
  `$.data` path, which keeps no integer-like keys, the records are a list in result order), `notify` (app
  event `notify.<name>`), `call` (a server procedure `target` with `value`, from a machine or a rule;
  Full mode only, `SUI-DOC-SERVER` elsewhere; the answer comes back as the result `as`, with `$result.value` or
  `$result.reason`; a rule's answer reaches the rules whose `when.result` names it), `navigate` (moves `$.route` to the screen `target`, with `value` as the params; see the route
  below), `node-command` (runs the command `name` that the component of the node `target` declares, with `value`, through
  the dispatcher after the transition commits; its unit says `runs: 'client'`, and `SUI-LOGIC-NODE-COMMAND` names a
  command the component lacks; an `onLoad` rule may run one at start, since it changes no state) and `reject`. A rule whose only command is `reject` is a **guard**:
  it refuses the change. Trigger and command paths may be under `$.app`, `$.data`, `$.server`, `$.screens` and `$.route`.
  `LOGIC_COMMAND_SHAPES` says what each command needs and every key it takes; `readLogic` refuses a command that lacks
  one it needs or carries one it does not take (`"set" does not take "sort"`), and an editor reads the same table.
- **Values.** `{{ expression }}` templates; `$.path` (a screen name with a dash is read whole, so
  `$.screens.new-order.total` is that screen's, `withScreenNames`), `#node.path` (a node key or composed name, unique in the current
  screen, else in the app node; while validating, in the app node, else among the screens), `$trigger`,
  `$previous`, the table inputs, `$result`, `$key`, `$record` and the captures; the sources `{ "form": "#node" }`, `{ "record": "$.data…" }` and
  `{ "pick": … }`. Functions: `size`, `keys`, `values`, `sum`, `min`, `max`, `count`, `includes`, `first`,
  `last`, `empty`, `coalesce`, `lower`, `upper`, `trim`, `join`, `round`, `floor`, `ceil`, `abs`, `number`,
  `string`, `slice`, `overlaps`, `hits`, `sqrt`, `sin`, `cos`, `atan2`, `random`, `now`, `nowMs`, `today`, `matches`, `contains`, `countWhere`, `at`, `ancestors`, `criticalPath`, `checkDigits`. `matches(text, pattern)` is true when the text matches the regular expression (`u` flag; a backslash is doubled inside the quoted pattern of the expression, `matches($.data.doi, '^10\\.\\d+/')`): the pattern is held to the `pattern` validator's rules (`isSafePattern`, but at most `MAX_MATCHES_PATTERN` (4000) characters, so a pattern built from data fits; valid, and no shape that can backtrack without end, such as a repeated group with alternatives or a quantifier, or unbounded atoms side by side over the same characters) or the call fails, and a text that is not a string or is over `MAX_MATCHES_INPUT` (10000) characters is false. `contains(text, part)` is true when the text holds the part, letter case aside, with the part taken as it is (no pattern), so a search box filters with `contains($record.title, #search.value)`; an empty part is held by every text, and a text that is not a string or is over `MAX_MATCHES_INPUT` characters holds nothing else. `countWhere(map, { field: value, … })` counts the records whose own fields hold every field with an equal value. `at(value, key)` is the value at an object's own key or an array's index, else null, so an object param can be read by a value (`$trigger isin at($params.flow, $previous)`). `ancestors(map, key, parentField?)` lists the keys above a record of a tree kept by parent key (`parent` by default), nearest first, stopping at a cycle and after `MAX_ANCESTORS` = 1000 steps. `checkDigits(code, scheme)` checks the check digits of a `gtin` (GTIN-8, -12, -13, -14), `isbn` (10 or 13), `iban` or `luhn` code, spaces and hyphens left out (`CHECK_DIGIT_SCHEMES`); an unknown scheme fails the call. `sum(map, field, times?)` sums a field over the records; with `times` it sums each record's field times its `times` field (`sum($.data.cart, 'price', 'qty')`), leaving out a record without a number in both. `sumWhere(map, field, { field: value, … })` sums a field over the records `countWhere` would count. `criticalPath(tasks, durationField, dependencies, where?)` answers the keys of the longest chain of tasks by summed duration, first to last: `dependencies` is a map of `{ from, to }` records where `from` waits for `to` (one with a `kind` other than `finishToStart` is left out), a duration that is not a number counts as 0, ties go to key order, and a cycle, an argument that is not a map or more than `MAX_CRITICAL_PATH_TASKS` (1000) tasks give an empty list; with `where` it plans only the tasks that hold its fields, as `countWhere` counts them. `dateOf(value)` is the calendar date (`YYYY-MM-DD`) of a date or date-time as written, its offset ignored; `addDays(date, n)` adds days to it and `daysBetween(from, to)` counts the days from one to the other (negative when `to` is earlier); a value that is not a date gives null. A step into a call's result reads its field (`at($.data.prices, $.sku).cost`). The next number of a sequence is `coalesce(max($.data.orders, 'number'), 0) + 1`. `coalesce` and the expression operator `??` differ: `coalesce(a, b, …)` takes the first argument that is not null, undefined or `''` and evaluates every argument, while `a ?? b` passes over only null and undefined (it keeps `''`, `0` and `false`) and evaluates `b` only when it needs it; `??` is written with whitespace on both sides and is not mixed with `&&` or `||` without parentheses (`@punyts/expression`). `slice(value, start, end?)` cuts a string, or the items of an array or
  map, like JavaScript's `slice` (negative positions count from the end); `now()` is the UTC time as an ISO string and
  `today()` the local date as `YYYY-MM-DD`, for a "due today" comparison; `nowMs()` is the clock in whole milliseconds since the epoch (the Performance API: `timeOrigin + now()`). `sin(degrees)`, `cos(degrees)` and `atan2(y, x)` (giving degrees) work in degrees, as a node's `rotation` does, and `sqrt(n)` gives a root; each gives null for what is not a finite number. `route(from, to, obstacles, options?)` (`src/core/logic/route.ts`) gives the keys of a run on the floor around obstacles taller than `jump` and over lower ones, with its `length` and `jumps`; an obstacle is `{ at, radius, height }`, a mesh node sized from its primitive `geometry`, `position` and `scale`, or a group sized from the meshes in it, and other nodes are left out, so the `children` of a group can be passed as they are. Jumps that overlap are one. The key a jump leaves the floor at carries `event: "takeoff"` and the one it lands at `event: "land"`. `overlaps(a, b)` (`src/core/logic/overlap.ts`) is true when two nodes share volume, as boxes along the axes of the space they share: a mesh from its geometry (a custom one from its vertices), a group from the meshes in it, turned, scaled and moved by its `rotation`, `scale` and `position`; a point `[x, y, z]` or a box `{ at, size }` may stand on either side, and touching faces do not overlap. `hits(a, nodes)` gives the keys of a keyed map (the indexes of a list) of at most `MAX_HIT_NODES` (64) nodes that overlap `a`. Both read nodes as state holds them, not where an animation draws them. `random(seed)` is a number in [0, 1) and `random(seed, n)` a whole number from 0 to n - 1; the
  value depends only on the seed (read as its JSON text), so every replica and the authority compute the same one: seed it
  from state (`random($.data.game.id + ':' + $.data.game.turn, 6)`). A missing seed or a bad `n` gives `null`; it is not
  cryptographic. These and the engine's `lookup` are `LOGIC_FUNCTION_NAMES`; `readLogic` refuses an expression that
  calls any other name (`SUI-LOGIC-EXPRESSION`, `calledNames` finds the calls outside quoted texts), since it fails
  every time it runs. A call at a function path is checked against the functions loaded (`SUI-LOGIC-FUNCTION`).
  An expression reads a node's state by node reference too: `#title.value` inside `{{ }}` or an `if` is resolved as a
  command's target is and read when the expression runs (`"if": "!empty(#title.value)"`); a `#` inside a quoted text
  is text (`'#fff'`), and `expressionReferences` lists the references. A reference that names no node is
  `SUI-LOGIC-PATH`, and one that does not resolve when the expression runs fails the transition.
- **Deriving at start.** Rules fire on a change, not on load. `engine.start()` first runs, once, each table
  and compute, and each rule marked `"onLoad": true`; only a rule that derives may carry it: every trigger a `path`
  without `was` or `after`, every command `set`, `merge`, `copy` or `query`, and not a guard. Each fires for every concrete path its trigger matches that has a value (`$.data.products.{id}.price` fires for each
  product), in chain order, traced with the cause `start`, so a count or a total is right before the first change.
  An unmarked rule waits for a change, so a sample record keeps the values written into it; a marked rule whose
  conditions or values read `$previous`, `now()` or `today()`, or whose trigger is a node reference, still waits. `start({ derive: false })`
  skips the pass and `engine.derive()` runs it later (the app server does so once an instance is attached to its
  shared datasets, so the derived values are written through).
- **All or nothing.** A transition's commands run on a working copy and commit together. A failing command commits
  nothing and raises `logic.failed` (`{ machine, from?, command?, reason }`) on the root node. A machine or rule fires
  at most once per chain, a chain stops at depth 8, and command results start new chains after the current one.
- **Where it runs.** `mountApp` runs it in the browser for Standalone and Persisted apps, every unit, for the
  store's own (untagged) writes only, so writes that arrive through sync are not run again; logic writes carry the
  origin `logic` and are synced. A refused change is undone. Full apps run it on the app server's authority
  (`@punyts/stateui-mcp`), except the units with `runs: "client"`, which `mountApp` runs in the page on the person's
  own changes; their writes reach the server as the person's do, so its units and guards run on them. Every unit takes
  `runs` (`"server"`, the default, or `"browser"`); `logicFor(logic, side)` gives the units of one side. A browser unit
  may not be a guard (it protects the data, and a browser can be bypassed), an effect that runs a function (its secrets are on the server; a request effect runs only in the browser),
  use `call` (the server answers it) or name a `$.server` path (it never reaches a browser): `SUI-LOGIC-RUNS`, with
  the place and the reason. `logicRunOrder(logic)` lists the units in the order the engine runs them, with the paths
  each reads and writes, for build tools. The engine itself (`createLogicEngine`, `createLogicIndex`, `readLogic`) has no
  environment and runs on any `LogicHost`; the host's `schedule(ms, run)` (returning a cancel function) runs the timers
  and its `call(name, payload)` answers `call` (with none, a call is rejected). Its optional `guard(change)` is asked
  after the guard rules: its reason refuses the change, and `save-data` or `delete-data` gets it as the `rejected`
  result (the app server checks shared dataset records against their model this way). Timers live in memory: they are armed
  again when the engine starts and `engine.stop()` cancels them.

## App assets
An owner keeps assets (`assets`, `AssetPart`, docs/design/assets.md): content with no behaviour, each a flat body
`{ type, taxonomy, title?, summary?, tags?, purposes?, … }` whose `type` is one of `ASSET_TYPES` (`icon`, `shape`,
`prop`, `image`, `clip`) and whose `taxonomy` is a dotted code under one of `ASSET_TAXONOMY_ROOTS` (`ui`, `diagrams`,
`illustration`, `nature`, `people`, `objects`, `places`, `textures`, `scenes`). `assetPartProblems(name, value, path)`
(`src/core/assets/assetParts.ts`) checks one. An icon holds `outline` and `filled?`; a shape or a prop `tree` and
`exposes` (a prop also `rig?` and `sockets?`) and is a node's `component`, expanded as a composed component is; an image
or a clip holds `model` and `records` and rides in the document's `assets`, which `mountApp` puts at
`$.runtime.assets.<name>` (an image node links `$.runtime.assets.<name>.records.image`).

The assembled document carries the icons an app names in `icons`, a map of name to `{ outline, filled? }` (`AppIcon`). A path is the `d` of an SVG path in a 24×24 view box, or
`{ d, fill?: true, stroke?: false, opacity? }` for a part the icon fills, draws without a stroke or fades; the icon
component strokes an outline with the `icon.stroke` token, as it does the org's.

- **Checked as content.** `appIconProblems(value, path)` checks a document's `icons` (`src/core/icons/appIcons.ts`): at most `MAX_APP_ICONS` (256, the most a runtime message carries) icons named in lower-case words
  joined by hyphens, 1 to `MAX_APP_ICON_PATHS` (32) paths a variant, and each path SVG path data that parses (the
  `pathData` validator: at most `MAX_PATH_DATA_LENGTH` characters), so no markup, `url(` or other attribute can ride in
  one. The document check reports a problem as `SUI-DOC-ICON` at its path. A blueprint has no `icons`.
- **The owner's first.** A name of the document's icons is an icon name before the icons org is asked (`validateDocument`
  wraps `isIconName`), and the runtime draws it in place of an org icon of the same name: `mountApp` starts
  `$.runtime.icons` with the document's icons, and the runtime never writes a host icon over one of them. A name that is
  neither is `SUI-STATE-INVALID`, whose message says so.
- **Assembled from the parts.** `assembleApp` puts the icon assets of `PartSource.assets` (the ones the app names, loaded
  by the server) into the document's `icons` without taxonomy, tags or release, and the image and clip assets into its
  `assets`; with none it has no key.

## App blueprints and owner parts
The owner tree (`knowledge-base/design/stateui-owner-tree-and-tools.md` in the ai-minion repo) splits an app into a blueprint and
the owner's parts. `src/core/blueprint/` holds their types and the blueprint reader; `src/core/assemble/` assembles and validates an app.

- **Types.** `AppBlueprint` (`title`, `uses`, `start`, `app`, `screens`, `logic`, `locale`, `locales`), `ThemePart`
  (base `tokens`, `overlays` by name with a `kind` of `OVERLAY_KINDS`), `LogicModule` (`needs`, `params` and the logic
  units), `ModelPart` (`fields`), `DatasetPart` (`model?`, `records`), `ComposedPart` (a tree, `exposes` and the search
  keys) and `PatternPart` (read and checked under Patterns). `PART_KINDS` lists the owner roots and `PartRef` names a part by kind and name;
  the immutable `id` belongs to the storing adapter.
- **Prompts.** A `PromptPart` (kind `prompts`) is what the server's `$.functions.host.ask` effect sends a model:
  `instructions` (at most 20,000 characters), `answer` (the name of a model part, the shape of the answer) and
  `model` (`PROMPT_MODELS`: `fast`, `balanced`, `strong`; the server picks the provider's model).
  `readPrompt(json)` checks one (`SUI-PROMPT-SHAPE`). `answerSchema(model, references)` is the JSON schema of a
  record of the answer model for structured output: string, url and reference fields are strings, date and dateTime
  strings with a format, array a list of strings, code one of its set's codes, quantity `{ value, unit }`; object,
  any, sensitive and composed fields cannot be answered.
- **Stamped fields.** A model field may say `stamp: 'actor'` (a `reference` or `string` field) or `stamp: 'now'`
  (`dateTime` or `string`): the server sets it when a record is added, to the party of the writer or the time, and
  refuses any other value or a later change. `stampedFields(model)` lists them; `FIELD_STAMPS` is the closed list.
- **Dataset families.** A dataset binding with `each` (a `$.app` or `$.data` path) shows the member `<dataset>--<id>`
  whose id the path holds, made at run time with the family's model; `readers` (`<binding>.<field>`) names the
  record field of another binding that lists the parties who read member `<id>`.
- **Declarations.** Screen params, module params and model fields are `{ type, default?, required?, validators? }`, with
  `type` one of `FIELD_TYPES` (`string`, `number`, `integer`, `boolean`, `array`, `object`, `any`, `url`) and the
  library's closed validator names.
- **Names.** `isPartName(value)` accepts one to four segments joined by dots, each a lower-case letter followed by letters,
  digits and dashes, at most 127 characters: `order-form`, or `common.party.person`, a library part's address without
  `library.<kind>.` (docs/design/statenet-library.md, "Part names"). A name is never integer-like and never has the five
  or six segments of an address. `isScreenName(value)` accepts one slug, `^[a-z][a-z0-9-]{0,62}$`, since a screen name
  is a key of `$.screens`. `slugifyName(raw, taken)`
  lower-cases, turns other character runs into one `-`, prefixes a leading digit with `n`, keeps 63 characters and adds
  `-2`, `-3`, … while the name is taken.
- **Reader.** `readBlueprint(json)` returns `{ blueprint, errors }`, with `blueprint` only when there are no errors. Each
  problem is a `SUI-BLUEPRINT-SHAPE` naming its path: an unknown key, `uses` of the wrong shape (theme names that are not
  part names or listed twice, a binding that is neither `{ dataset }` nor `{ model, scope: "person" }`, a binding name that
  is not a key name, a module name that is not a part name), an app node or screen root that is not a node, a screen without
  `root`, no `screens` map, a screen name that is not a screen name, a `start` that names no screen or is missing while there are screens (an app with `screens: {}` has no `start`), and params that are not typed
  declarations. `declarationProblems(value, path)` checks one typed declaration for the blueprint, models and modules: its
  keys, a type of `FIELD_TYPES`, a boolean `required`, validators that are known, well formed (their own `parse`) and
  apply to the type (`pattern` on a `number` does not; `any` takes every validator), and a default that fits the type
  and its own validators. `isKeyName` is the rule for binding, param and field names (`^[A-Za-z_][A-Za-z0-9_]*$`). The contents of `logic`, the parts `uses` names and the app node (`SUI-APP-ROOT`) are checked when the app is
  assembled.
- **Assembling.** `assembleApp(blueprint, parts, { library? })` takes a `PartSource` (plain maps of `themes`, `modules`,
  `models`, `datasets` and `components` by name; no IO) and returns `{ document, errors, uses }`. The document is today's
  `AppDocument` plus `screens`: `app` is the app node, `theme.tokens` and `themes` (the overlays) come from the first of
  `uses.themes` (`appThemes` holds every listed theme by name), `data.{binding}` holds the bound dataset's records (for a person binding, the model's defaults over an
  empty map: `applyDefaults(model, {})`), `composed` holds
  the owner components that a node of the app node, a screen or another used component names (their trees with `exposes`,
  without the search keys; an owner component wins over a library component of the same name), and `locale` (the
  language the app's texts are written in; absent when the blueprint has none) and `locales` are the app's own. `logic` is the app's own units followed by each module of `uses.logic`, instantiated with its params
  (`instantiateModule`, units named `{module}:{unit}`). Each need of a module must be bound under its own name
  (`SUI-USES-NEEDS`) to data of the model it names: a dataset's `model` or a person binding's (`SUI-USES-MODEL`, also
  for a dataset with no model). Two modules that need one name must name one model (`SUI-USES-MODEL`, naming both) and
  then share the binding. A param that does not fit is `SUI-MODULE-PARAM` at `$.uses.logic.{module}.params.{name}`. A
  module with any of these errors adds no units, and its errors carry `part` (the module). A part named in `uses` that the owner does not have is `SUI-USES-MISSING` with up to
  three nearest names (`nearestNames`); with a `library`, so is a component name in neither. `uses` lists each part the
  app reads (`{ kind, name }`) once: themes, data with each binding's model, modules with the models they need, and
  components. Pure: the result shares nothing with the inputs, so changing one theme part shows
  in every app assembled from it.
- **Validating.** `validateApp(blueprint, parts, catalog, { name?, ...ValidateDocumentOptions })` assembles and runs
  `validateDocument` on the assembled document, which checks the app node at `$.app` and each screen at
  `$.screens.{screen}`. Each error gains `part`: the owner component (`$.composed.{name}`), the first theme
  (`$.theme`, `$.themes`), the dataset of a binding (`$.data.{binding}`), the logic module of a binding or param error
  (the `part` assembling gave it) or the app. A component already reported
  `SUI-USES-MISSING` is not reported again as `SUI-NODE-UNKNOWN`. A `$.data` link to a field the bound model declares is accepted although the sample records leave it out (`declaredDataPaths(blueprint, parts, data)`, given to `validateDocument` as `declaredData`): the record must exist for a dataset or composed binding, and a step below the field fits an object field. The assembled document carries `start`. With
  `mode: "persisted"` each binding to a shared dataset is `SUI-SYNC-SHARED` at `$.uses.data.{binding}`
  (`checkSharedData(blueprint, mode)`): only the app server keeps a shared dataset in step across apps, so it needs
  Full mode; person bindings are allowed in every mode.
- **Converting** (`src/core/convert/`). `splitDocument({ name, document, snapshot?, taken? })` turns one stored app of
  the old single-document form into owner parts: `{ app?: { name, blueprint }, themes, models, datasets, components,
  renamed, report }`. Pure, so each adapter runs it over its own storage.
  - Names become slugs (`slugifyName`); a name in `taken` (by part kind) or already given in the run gets `-2`, `-3`, …;
    the stored name stays as the blueprint's `title`. `renamed` lists each name that changed.
  - The app node is `{ "component": "app" }`. When the root is a hidden-strip `tabs` (`strip: "hidden"`), each tab is
    a screen titled by its `_tab`, and `start` the strip's `active` tab. An `on` command that sets the strip's `active`
    to a tab name becomes a `navigate` to that screen. Otherwise the app node takes the root's app-event `on` entries,
    and the whole tree is the screen `main` (a hidden-strip `tabs` deeper in it stays tabs).
  - State paths into moved nodes, whole values or inside `{{ }}`, follow them to `$.screens.{screen}` in nodes and
    logic. The document's locale overlays split the same way: a tab's part goes to its screen, the rest stays the app's.
  - `theme.tokens` and `themes` become a theme named after the app; `theme.active` is a choice, not a definition, and
    is dropped. The document's `locale` (its default language) stays the blueprint's `locale`.
  - Each key of `data` becomes a dataset `{app}-{key}` with a model of the same name (`inferModel`), bound back under
    the key. The snapshot's `data` wins over the document's; its articulation under `app` is dropped. A list becomes
    records keyed by their `id` (a slug when the id is integer-like or repeated, `r{n}` without one).
  - `composed` becomes owner components (`parseComposed`), and the nodes that name them follow the new names.
  - `report` lists `{ path, reason }` for what does not convert, and then no parts come back: a document that already
    has screens, a second hidden-strip `tabs`, a strip that logic or a node refers to other than through those `set`
    commands, a strip with its own `on` or a `<-` link, data that holds no records (a scalar, a list of scalars, an
    object of scalars) or integer-like record keys, and a composed tree or inferred model that does not read.
    The app's `id` and `sync` mode are the adapter's to keep.
- **Models** (`src/core/models/`). A model part is `{ fields }`, typed declarations by field name in order (`date` and
  `enum` are not types: a date is a `string` with a `pattern`, an enum a `oneOf`). `readModel(json)` returns
  `{ model, errors }`, each problem a `SUI-MODEL-SHAPE` at its path (`$` is the model): an unknown key, missing
  `fields`, a field name that is not a key name and every problem `declarationProblems` finds. `@local` names fields
  that stay on the device and are never stored in shared state (a person's persona in use): a non-empty list of distinct
  fields of the model, read back with `localFields(model)`.
  `queryRecords(records, { filter?, sort?, window? }, scope?)` is the evaluator of the `query` command on its own: it
  returns the window's `[key, record]` rows, the window's `first` and the `total` that matched, and throws a `LogicError`
  for a filter that does not evaluate (the server queries dataset parts with it). With `group` (a field, a list of
  fields, or a map of names to fields or `{{ }}` expressions) and `aggregate` (names to `{ count }`, `{ sum }`,
  `{ min }`, `{ max }`, `{ average }` of a field) it groups after the filter, one row per group keyed by its values
  joined with ` · ` (`all` with no group; groups differ by exact values, and a key that reads the same as another's
  gets ` (2)`), before sort and window (`groupRecords`, `QUERY_AGGREGATES`).
- Recurrence (`src/core/logic/recurrence.ts`): `nextOccurrence(rule, start, after)`, `occurrences(rule, start, from,
  to, limit?)`, `recurrences(records, from, to, startField?, ruleField?, endField?)` and `recurrenceText(rule)` are
  host functions over RFC 5545 RRULEs (DAILY to YEARLY, INTERVAL, COUNT, UNTIL, BYDAY with ordinals, BYMONTHDAY,
  BYMONTH, BYSETPOS, WKST) and floating ISO dates; a bound with an offset or `Z` compares as an instant with a start
  that has one, and occurrences keep the start's offset across daylight saving. `recurrences` lays one record per occurrence in a range, keyed
  `<key>~<date>` with `occurrenceOf`, for a calendar's `records` on its `range` event. Sub-daily rules and BYHOUR,
  BYMINUTE, BYSECOND, BYWEEKNO and BYYEARDAY are refused (`readRecurrence` throws); at most `MAX_OCCURRENCES` (1000).
  `checkRecord(model, record, key?)` and `checkDataset(model, records)` give `SUI-MODEL-FIELD` with the record key and
  the field for a value of the wrong type or failing its validators (the shapes' own `fitsType` and
  `passesValidators`), a required field without a default and no value, and a field the model does not declare; a
  field set to null counts as absent. `applyDefaults(model, record)` returns a copy with the defaults of absent and null
  fields, in field order, then the record's other keys. `inferModel(records)` (an array or records by key) types each
  field from the samples: an integer and a fraction make `number`, other mixes and only nulls make `any`, every field
  optional; names are kept as found, so one that is not a key name fails `readModel` until the caller renames it.
- **Logic modules** (`src/core/logic/modules.ts`). A module is `{ needs, params, machines?, rules?, tables? }`: logic
  over data, with the data it needs by binding name (`{ "bag": { "model": "bag-line" } }`) and typed params.
  `readModule(json)` reads the units as `readLogic` does (`ReadLogicOptions.root` `$`, so paths are the module's
  own) and the needs and param declarations as `SUI-LOGIC-SHAPE`. A module names no node: a `#name` reference, a
  `$.app` or `$.screens` path and `navigate` are `SUI-MODULE-NODE`. A `$.data` path whose first segment is not a
  need (or is a capture, `*` or missing) is `SUI-MODULE-NEEDS`; `$params.{name}` of an undeclared param is
  `SUI-MODULE-PARAM`. `increment` and `save-data` without `key` are `SUI-MODULE-ONCE` warnings, because a module
  runs once per open instance of an app and should write derived values only.
  `instantiateModule(module, params, { name })` gives one app's copy: each value is checked against its declaration (a
  missing required param, a misfit and an undeclared name are `SUI-MODULE-PARAM`), defaults fill the rest, and every
  `$params.{name}` is replaced by its value, so the engine needs no new variable and params are constant. A string that
  is exactly `$params.{name}` becomes the value (any type); inside `{{ … }}`, `if` and `filter` it becomes a JSON
  literal (strings JSON-escaped; an array or object as an array or object literal with quoted keys and spaced braces, `{ "open": ["review"] }`, so it never ends a `{{ }}` template). Unit names and `as` results (with the
  `result` triggers that wait for them) get the prefix `{name}:` (`MODULE_UNIT_SEPARATOR`; unit names have no rule
  of their own, and a dot would read as a path step in `$.logic.rules.cart:totals`). The units join the app's in one
  `LogicDocument` and take their place in the run order like any other.

### Functions (hard IP)
Code is named by a state path, as data is (`docs/design/stateui-hard-ip.md`). A function of the host or another catalog
is at `$.functions.<group>.<name>` (the host's group is `host`), and a component's at
`$.components.<component>.functions.<name>`. The value at the path is a pointer, `{ fn: <GUID> }`; it is provided by the
runtime from the catalogs the operator installed, never stored in an app's state and never synced.
- **Catalogs.** A `FunctionCatalog` is `{ name, entries, load(id) }`: each `FunctionEntry` has `id` (a GUID kept for
  the function's life), `path`, `kind` (`compute`, `expression` or `effect`), `runs` (`server`, `browser`), `summary`,
  `inputs` and `outputs` (JSON schemas), and `load` gives the code, at once or as a promise (a lazy chunk).
  `hostCatalog({ name: HostFunction })` makes the host's catalog; `catalogOf(name, functions)` makes one from loaded
  functions. Two catalogs that claim one path or one GUID are refused.
- **`FunctionTable(catalogs, side?)`** holds the entries of one side (all of them without a side, as the validator sees
  them): `entry(path)`, `has(path, kind)`, `prepare(paths)` (loads the code of the named functions; a promise when a
  catalog loads lazily), `compute`, `expression` and `effect` (the loaded code by path), `pointer(path)` and `entries()`.
  `functionPaths(value)` lists the function paths a document or unit names, `isFunctionPath(path)` tells one.
- **Naming one.** A compute's or effect's `run` is a path (`"run": "$.functions.host.moneyFormat"`), and an expression
  calls an expression function by path (`{{ $.functions.host.ridgelineNew(seed) }}`), through the expression library's
  `callable`. The validator warns `SUI-LOGIC-FUNCTION` for a path the server does not run, and `SUI-LOGIC-FUNCTION-FIT`
  refuses a unit whose inputs or outputs do not fit the function's schemas.
- **Loading.** `mountApp` (`MountOptions.functions`, the catalogs) loads the functions the document names that run in
  the browser before its logic starts, effects included, and those the templates of the components it places name
  (and of the components those templates place). A node written after the mount that names a new function does not
  load it; it calls nothing until the app mounts again.

## Starting an application: `mountApp`

`mountApp(host, document, library, hooks?)` is the single entry point (`src/dom/mount/`, exported from
`@punyts/stateui-app`, not from `./core`). `library` is a `ComponentLibrary` (`libraryFromCatalog(catalog)` builds one) and
its component modules must be registered already, for example with the build's `registerAll()`. `hooks` is the
dispatcher's `{ onRaised?, onError?, upload?, openMediaWindow?, mediaUrl?, exportFile?, load3d? }`; `startRuntime` sets `upload`, `openMediaWindow`, `mediaUrl` and `exportFile` (see Media below), and `load3d` when the host names a 3D chunk (see 3D chunk below).

```ts
const { store, errors, dispose } = mountApp(host, document, library, { onRaised });
```

1. `validateDocument` runs first. Any error (a warning does not count) stops the run: `store` is `undefined`, `errors`
   holds everything found with state paths, and nothing is added to `host`.
2. `composed` is resolved against the library and `app` and each screen's `root` are resolved node by node (a screen at
   `$.screens.{name}`, where a node reference resolves within that screen, as the validator checks it). `<-` properties are removed from the
   tree, node references are resolved to the state paths or exposed runtime properties they reach, and the links become store aliases
   (`applyLinks`) once the store exists. A link that cannot be resolved or applied stops the run.
   A `$row` link inside a row template is the exception: it has no target until a record view (or a component such as
   `descriptionList`) makes a runtime copy of the template, so it is not applied; the `<-key` stays in the tree as
   written and the component passes the template to `resolveRowLinks`.
3. The store holds `{ theme, data, locale, app, runtime }`, and for a document with screens `screens` and `route`:
   - `theme` is `{ tokens, active }`: the document's `theme.tokens` over the default tree (every token, so a write patches one custom property) and `active` as `{ mode: "light", brand: "default", motion: "full" }` unless the document gives other names. See Token emission below.
   - `data` is a copy of the document's `data`; the document itself is never changed.
   - `locale` is the document's, `"en"` by default.
   - `runtime` is never read from the document, except `icons`: `nodes` (`{}`), `icons` (the document's own `icons`, `{}` without any; the host's `load` message adds the icon set's, but never over a name the document defines) and
     `empty` (`{}`, the shared empty record). `$.runtime.empty` is protected, so nothing can write into it.
   - `screens` holds each screen's resolved root by name, without its `<-` links.
   - `route` starts as `initialRoute(document)` and is protected: only `navigate` (an `on` entry, the logic,
     `MountedApp.navigate` or the runtime's `command` message) writes it, through `writeRoute`.
4. The store is mounted on `host` with the app's own resolver (component name to the root component's tag) and node
   options (`reflect(name)` from the shapes' `reflect: true` properties), so several apps on different libraries share a
   page and disposing one leaves the others' untouched. The `on` dispatcher is attached and `<ui-app-root>`
   is appended; it holds `<sui-node state="$.app">`. If the library registers its own `ui-app-root` first, that one is used (it then carries no token properties).
   With screens, `startScreens` shows the screen `$.route.screen` names: on its first visit a
   `<sui-node state="$.screens.{name}" data-sui-screen="{name}">` is appended directly to the `[layout-host]` of the
   `app` element at `$.app` (the host when there is none), so the app's `layout` places it by the screen root's
   `placement`. A screen that is left gets `hidden` (and `display: none`), so its elements and articulation (typed
   values, open panels) are there on the way back; switching to a screen moves focus to its root while the app's document has focus (a switch the page
   around a frame asks for leaves focus on the page). The app node is never
   re-rendered by a screen change.
   `visibleScreen()` says which screen shows and `navigate(screen, params?)` moves the route (it returns why it cannot).
   `writeNode` and `removeNode` take paths below a screen's root as well as below `$.app`.
   The `route` step (`dom/route/`, `ROUTE_STEP`) keeps `$.route` in the window's URL fragment, as
   `#/product?id=p42` (`formatFragment` and `parseFragment` in `core/route/`: params equal to their default are left
   out, and each param is read back in its declared type). A fragment that names a screen the app can show is the
   first route; one that names an unknown screen or params that do not fit starts at `start` with a warning. The start
   route replaces the fragment, each navigation pushes a history entry, and the back and forward buttons (`popstate`)
   and a hash typed by hand (`hashchange`) navigate. `dispose` removes the fragment the step wrote.
   `MountOptions.route: false` leaves the URL and the history alone, for a host page whose URL the app must not touch.
   With it on or off, an element of the app raises `sui-navigate` (`NAVIGATE_EVENT`, bubbling and composed, detail
   `{ screen, params? }`, as `link` and `menuItem` do for a `screen`) to navigate; the app stops the event, and a
   refusal is a warning that changes nothing.
5. The host is marked `sui-app` (`fillPage`, `src/dom/mount/pageFill.ts`), and the document adopts a constructed
   sheet once: an app on the body, or on an element right below it, fills the viewport (the page scrolls when the app is
   taller), and two or more apps there sit side by side in equal columns. The body loses its margin and becomes a
   grid of one row of at least the viewport's height and a column per element. A grid stretches only an auto width and
   height, so a host the page gives a size keeps it. Every selector is in `:where()`, so a page that lays out its own
   body wins. An app deeper in the page is sized by the page.
6. `dispose()` removes the root element and the host's mark, unmounts, unlinks, removes the dispatcher's listeners and the root's resolver and
   options, and stops answering app requests. It is safe to call twice.

**Apps inside an app.** `MountOptions.apps` is the page's `AppHost` (`src/dom/embed/`): with it, `mountApp` answers the
`ui-app-open` event (`APP_OPEN_EVENT`, bubbling and composed) that a component such as `embeddedApp` raises below its
host. The detail is an `AppOpenRequest`: what is asked (`AppAsk`: `app`, the name the host knows it by, never a URL;
`screen?`; `live`; `by?`, `address` when `app` is a statenet address, as `appFrame` asks), the `element` to mount in, `onRaised`, `onNavigate` and `respond`. `answerAppRequests` stops the
event, calls `apps.open(ask)` and mounts the `OpenedApp` it gives (`document`, `library`, `options?`, `hooks?`) with
`mountApp` and `{ route: false, embedded: true }`, on the asked screen; `respond` gets an `EmbeddedApp`
(`navigate(screen)`, `dispose()`, `state` (`EmbeddedState`: `get(path)` and `follow(root, changed)`, the app's live state read only), `write(writes)`, which writes `{ path, value }` values into its state as changes its logic hears, `message(name, payload)`, which raises the app event `message.<name>` in it, and `grant(grant)` when `OpenedApp.grant` takes grants). The app inside has its own store, resolver and root, and the events of its nodes with an `@id` and the
screens it moves to itself reach `onRaised` and `onNavigate`. `OpenedApp.follows` is another app's store (a live one, for a preview):
its `$.data` is copied in at mount and each change after is followed. `mounted` and `disposed` tell the host when the
app comes and goes. A refused or failed open is a warning naming the app, and the request's promise rejects.
`MountOptions.embedded` sets `$.runtime.embedded`; the `app` root then leaves the document title alone. The dispatcher of
each app runs a node's `on` only for events raised inside its own store, and answers the file and 3D requests only when
they were not raised in another app's store, so an app never lends its hooks to the app inside it.

**Steps.** `registerMountStep(name, { prepare?, start? })` adds a step; it returns a function that removes it. `prepare`
runs before the store exists and may replace `context.state.theme` and `context.state.locale` or change
`context.options` (the `<sui-node>` options). `start` runs after links are applied and before the first render, gets
`context.store`, and may return a function that `dispose` calls. A step that throws stops the run with `SUI-RUN-BINDING`.
Registering a name again replaces the step and keeps its place; `mountSteps()` lists them in order.

### Locale overlays

Code is in `src/core/locale/` (exported from `./core`) and `src/dom/locale/`. `mountApp` keeps the content of the application as it was mounted: `app.baseOverlay` (every `_` property that is not linked, including keyed-map entries such as `columns.<key>._title`, `placement._tab` and content maps such as `_errors`) and `app.baseLocale`. `switchLocale(store, 'de', { [app.baseLocale]: app.baseOverlay, de: germanOverlay })` applies a copy of the overlay to `$.app` and sets `$.locale`; applying the base overlay switches back. A language without an overlay returns `SUI-LOCALE-UNKNOWN` and changes nothing. `$.data` and `$.theme` are never touched.

**Screens.** Each screen's text has its own overlays: a screen's `locales.<code>` (`screens.home.locales.de`) is relative to its root `$.screens.{name}`, as the document's `locales.<code>` is relative to `$.app`. `app.screenBaseOverlays` holds the base content of each screen by name. `switchLocale(store, code, overlays, screens)` takes the screens' overlays by screen name, then by language, as a fourth argument and applies each to its root, whether the screen is shown, hidden or not mounted yet, so a screen shown after a switch already has the language. A code that neither the app node nor any screen has is `SUI-LOCALE-UNKNOWN`. The `locale` validator checks every screen's `locales` against that screen at its own path, and `readBlueprint` accepts `locales` on a blueprint screen.

`extractBaseOverlay(tree, linkedPaths)` builds that overlay from a resolved tree (arrays are not searched; an overlay cannot address an array item). `validateLocaleOverlay(code, overlay, app, { linkedPaths, library })` rejects a leaf that is not a `_` text property or inside a `_` content map (`SUI-LOCALE-CONTENT`), a linked property (`SUI-LOCALE-LINKED`) and a path the application does not have (`SUI-LOCALE-PATH`); with `library`, each `_` leaf must be a `kind: content` property of its component.

**Templated texts.** A content text may hold placeholders, `{name}` or `{name:format}` with a format of
`TEXT_FORMATS` (text, number, integer, percent, date, dateTime, time, language). `fillText(text, values, locale)`
fills them with `Intl`, writing each value as text; a missing value is empty and other braces are kept. The `text`
component fills its `_text` from `values`, and logic calls `fill(text, values, locale)`. `validateLocaleOverlay`
reports a translation whose placeholder names differ from the base text's, or that names another format, as
`SUI-LOCALE-FIELDS`.

**Plural forms.** A text may be an object of one text per plural form:
`"_text": { "one": "{count} part", "other": "{count} parts" }`. Forms are `PLURAL_FORMS` (zero, one, two, few,
many, other), `other` required. The value named `count` among the values (`PLURAL_COUNT`) chooses the form by the
language's rules (`Intl.PluralRules`, `pluralForm`); a form the text lacks, or a count that is not a number, gives
`other`. Only the forms a language has are chosen: English never picks `zero` (0 is `other`), so "No parts" is
another node shown by `if`. `fillText`, `fill` and `textPlaceholders` take either shape. A property declares that
it takes forms with the validator `pluralForms: true` (type `["string", "map"]`, `items: "string"`); a forms map
with another key, no `other`, a form that is not text or a bad placeholder is `SUI-STATE-FORMS`
(`pluralFormsProblem`). A translation of forms gives exactly the forms its own language uses
(`pluralCategories`, `pluralLanguageProblem`): German `one`, `other`; French and Spanish `one`, `many`,
`other`; Polish `one`, `few`, `many`, `other`. Its placeholders, across all forms, match the base text's.
With `baseLocale` (the document's language, which the `locale` validator passes) the base text of a translated
forms map must give the forms of its own language too. Both rules keep a language switch, which merges overlays,
from leaving a form of another language behind. `validateAppLocale` does not count a form the translation's language
does not use as missing.

**Component overlays and the application overlay.** A component ships one overlay per language as `<name>.locale.<code>.json`, next to its other files. A root component's overlay holds `_` content properties of its shape, including map items (`options.<key>._label`, `columns.<key>._title`). A composed component's overlay is relative to its default tree and may reach any content path in it (`children.status.options.open._label`, `children.tabs.children.one.placement._tab`). `buildAppOverlay(code, resolvedApp, componentOverlays, appOverrides, { library, composed, instances, linkedPaths })` assembles the overlay for the whole application: each node gets its root component's overlay and the overlay of every composed component it was expanded from, so a composed component used three times is translated once. The document's `locales[code]` wins. With `library`, a component overlay replaces only content that still holds the component's default, so text the author wrote is never overwritten. Inside a content map such as `_errors` every text entry is content whatever its key is called, so `_errors.required` is translated while an entry the author changed is kept. Without `instances`, composed overlays are not applied.

`validateAppLocale(code, resolvedApp, componentOverlays, appOverrides, options)` returns the errors of the document's own overrides and a `SUI-LOCALE-MISSING` warning for each content path the language does not translate, in tree order, naming the language and state path. It lists at most `MAX_MISSING_PER_LANGUAGE` (50) and adds one `SUI-LOCALE-MORE` warning that counts the rest. Empty text is not counted, and a language with overlays for only some components is allowed. `validateDocument` runs the registered `locale` validator, which checks `document.locales` for `SUI-LOCALE-CONTENT`, `SUI-LOCALE-PATH` and `SUI-LOCALE-LINKED`; it cannot report missing content, because a document does not carry component overlays, so the server calls `validateAppLocale` for that.

**The default language.** `document.locale` (a blueprint's `locale`, copied by `assembleApp`) names the language the app's own texts are written in; `DEFAULT_LOCALE` (`en`) when absent. Every language code matches `LANGUAGE_CODE` (`/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,4}$/`, at most 39 characters, exported with `isLanguageCode`): `readBlueprint` refuses another `locale` with `SUI-BLUEPRINT-SHAPE` at `$.locale` and another key of `locales` or a screen's `locales` at its path, `validateDocument` refuses another `locale` or `locales` key with `SUI-DOC-TYPE` and another key of a screen's `locales` with `SUI-DOC-SCREEN`, the runtime protocol drops a `load` or `locale` message with another code, and `scanLibrary` refuses a component locale file named with another code (`SUI-BUILD-ROLE`). The `locale` validator refuses an overlay in the default language (`en` for a document with no `locale`), of the app node or of a screen, with `SUI-LOCALE-BASE` at `$.locales.<code>` or `$.screens.<name>.locales.<code>`: the nodes hold that language already. The locale step lays the components' overlay of the default language on the texts still at their component default, so an app with `locale: "de"` shows the components' German placeholders and empty states, and every other language puts those texts back.

**Nodes created later.** `registerLocaleStep(componentOverlays)` registers a mount step for every later `mountApp` (`createLocaleStep` makes the same step without registering it; the runtime registers it for its own loads). After `mountApp` it builds the overlay of each language (the base overlay for the mounted content with the components' overlay of the base language on top, which it applies at once; for the rest the base texts that overlay replaced, then `buildAppOverlay`) for the app node and for each screen, and watches `$.app` and every `$.screens.{name}` (`createNodeLocale`'s `root` option names the root one localizer keeps). `handle.screenOverlays` holds the screens' overlays. A node written later (a keyed entry added to `children`, a `children` map added to a node, a composed node, a keyed entry such as a static select option) gets its component's overlay for the current `$.locale` in the same write, before it renders. Each language's overlay learns the new content, so `handle.switchTo(code)` keeps it translated and switching back restores the original text; a delete removes the node from the overlays. Text the author wrote that differs from the component default is kept, and the document's `locales` overrides for the path apply. Code that creates nodes itself (list and table rows, modals) calls `handle.nodes.prepare(path, node, instances?)` immediately before writing and writes what it returns; a composed node needs its `ResolveResult.instances`. Writing over an existing node is an update, not a creation, so add nodes under new keys.

## State snapshot

Code is in `src/core/snapshot/`, exported from `@punyts/stateui-app/core`. A host calls it for the `state` of a `load`
message.

- **`snapshotState(store, { exclude? })`** returns `{ data, app }`. `data` is a copy of `$.data`. `app` is a copy of
  `$.app` reduced to its articulation values (an open modal, a typed field value) in the same `children` structure;
  `component`, `on`, `layout`, `placement`, `theme` and content (`_` keys) stay in the document, and nodes left with
  nothing are absent. It reads only `$.data` and `$.app`, so `$.runtime` (slots, `current`, icons) never appears.
  Linked properties and content are store aliases and computed values are not state, so `store.get` never returns them
  and they are not in the result. The `$.runtime` rule lives here; `@punyts/state` does not know the branch.
- **`exclude(path)`** is called with the state path of every value before it is copied (`$.data.user.password`,
  `$.app.children.name.value`); `true` leaves out that value and everything below it, and an excluded array item is
  removed. Password-type fields are the caller's to name (E7.1).
- The function returns what the store holds now; it does not know which values the user changed. The host loads the
  result over the document, so values equal to the document's are harmless.
- **Person instances** (`instance.ts`). An `AppInstance` is `{ app, screens, route?, theme?: { active }, data? }`:
  what one person did in an app, shaped like a `StateSnapshot` plus each screen's articulation by name.
  `MountOptions.layers` lays a list of them over the definition before the store exists (`layInstances`, lowest first:
  an org's team defaults, then the person's instance; the route is the highest layer's), and the document is never
  written. In `app` and `screens` a node takes only keys the definition has or its component declares (a list's
  `items` that a `query` filled), and inside a property's value new keys are laid too (an object recurses, any other
  value replaces); content, `<-` links and node structure never are, and values of nodes or screens the app no longer has
  are dropped silently. `data` is laid the same way but takes new keys (the person's records), with `layValues(base,
  overlay)`, which statenet also uses to lay a persona over a person's base settings. A route to a screen the
  app no longer has, or whose params no longer fit, opens the start screen, and an active overlay name or kind the app
  no longer has keeps the document's; each is a `SUI-INSTANCE-STALE` warning in `MountedApp.errors`. The theme step
  lays the kept names over the document's (`MountContext.instanceActive`).
- **Mounts** (`mounts.ts`, docs/design/instance-layers-and-history.md). A `MountLayer` is a branch someone shared,
  `{ path, value }` at its path under `$.app` or `$.screens` (`isMountPath`), or `{ own: true }` where the person's
  instance goes among them. `mountedLayers(instance, mounts)` turns the instance and its mounts into layers in order
  (the instance first when `own` is absent), each branch at its path, and `mountOf(path, mounts)` names the layer
  that wins at a path (`OWN_MOUNT` or a mount's index). The runtime's `load` takes `mounts` (at most `MAX_MOUNTS`,
  16) and lays them over the defaults.
- **`diffInstance(definition, current)`** returns only what differs, as a sparse object: objects recurse, other values
  (arrays whole) come from `current`, and a key `current` no longer has is `null`. Equal states give `{}`.

## Sync modes and offline use

An app is mounted in a mode (`MountOptions.mode`, the `load` message's `mode`): `standalone` (the browser store is the
authority), `persisted` (a statenet is) or `full` (an app server with server logic is). The runtime itself has no
network: the host runs the `@punyts/state-sync` client, writes the authority's changes in with `write` and sends the
runtime's `change` messages on. `$.runtime.sync` holds `{ mode, status, waiting }`, with `status` one of
`standalone`, `connecting`, `online` and `offline` and `waiting` the number of changes not yet acknowledged, so a
linked component can show "Offline – 3 changes waiting". A change the authority rejects comes back as the
`sync.rejected` app event with `{ path, reason, code }`, handled by an `on` entry of the root node. With no such entry
the app's `toasts` show a notice by itself (`SYNC_NOTICES`): `syncUnsaved` for code `unsaved` (the server holds too
many unsaved changes; the same edit may pass later), `syncRejected` for any other. The reason is never shown.

A person who may only request changes sends ordinary changes that wait for the owner
(docs/design/statenet-requests.md). The host writes its sync client's requests to `$.runtime.requests`, keyed by id
(`{ id, path, op, value?, at, until, status, mine, by, decidedAt?, code?, note? }`), and raises `sync.requested` with
`{ id, path }` for each of its own that is new; with no root entry for it the toasts show `syncRequested`
(`SYNC_NOTICES.requested`). The `on` commands `request.approve`, `request.reject` and `request.withdraw`
(`REQUEST_COMMANDS`) take the request's id in `value` or `from` (`request.reject` also `{ id, note }`, the note at most
`MAX_REQUEST_NOTE` characters) and hand the decision to `DispatchHooks.decide`; a mount without the hook fails them.
The runtime posts `decide`. `$.server` is
server-only: a link into it is `SUI-LINK-SERVER`, and outside `full` mode any mention of it is `SUI-DOC-SERVER`.

A node marks how its own state syncs with metadata keys (docs/design/state-definitions-and-instances.md):
`"@transient": true` is shared with everyone using the app and never stored, `"@local": ["collapsed"]` stays on the
device and is never sent, `"@secret": ["value"]` goes to server logic only while online and is never stored, logged or
relayed. `true` covers the node's whole branch, a list the named properties. A component's `state.json` marks its own
properties the same way (`"@transient": ["pressed"]` on the button), and every node of it marks them; the catalog
carries them as `shape.marks`. `metadataPaths(document, library?)` collects both, and assembly (given `library`)
writes them into the document: the `@transient` paths join `ephemeral`, and `local` and `secret` are document keys
the host hands to its sync client and authority. An app declares at most `MAX_EPHEMERAL_PATHS` (50) ephemeral paths;
the assembled lists hold at most `MAX_MARKED_PATHS` (2000).

A node shares a property with the people on the same thing with `@share`: `{ "mousePosition": "peers of .board" }` shares
it with every person whose instance holds the same value at the node's `board`. Assembly writes the document's
`share` list (`{ path, by }`, `PeerShare`) and lists `$.peers` as ephemeral. A link to `$peers` and a node
reference (`"<-cursors": "$peers.mousePosition"`, `$peers#name.property`) reads `$.peers.<path>` (`peersPath`: the
path's segments after `$` joined by `__`), the map `{ <person>: <their value> }` the host writes; the reference must
reach a stored property (`SUI-LINK-MISSING` otherwise).

`$.runtime.device` names the device the app runs on (`MountOptions.device`, a random id when the host names none). A
component that records an act writes it with the time, as a button's `pressed` does.

## Preview runtime and message protocol

Code is in `src/runtime/`. `protocol` holds the closed set of messages and the validator; `createRuntime` is the runtime apart from how its messages travel, and `startRuntime` runs it inside the preview iframe (E7.1).

**`createRuntime({ host, nonce, library, post, inPage?, chunkBase?, ...RuntimeOptions })`** mounts on `host` and returns a `RuntimeCore`: `handle(data)` takes one message of the host (dropped and counted when it is not valid or has another nonce), `post(message, transfer?)` sends the runtime's own, `app()` is the `MountedApp` mounted now, `key(event)` takes the host's chords, `failure(event)` reports an error of the page, `foreign()` counts a message from another source, and `stats()` and `dispose()`. With `inPage: true` the host element is part of a larger page rather than a frame's body: the app is mounted `embedded`, and `inspect` and `watch` find only the nodes inside `host` and answer in `host`'s own pixels, dividing out any zoom (a CSS transform) around it, as a frame's answers are. `chunkBase` is the URL the 3D chunk script is looked for under (`./` by default). Test: `createRuntime.browser.test.ts`. `apps` (an `AppHost`) is passed to the app it loads as `MountOptions.apps`, so an `embeddedApp` inside it reaches the page's app host. Each runtime has a locale step of its own (`createLocaleStep`), registered under `LOCALE_STEP_NAME` only while it mounts its app and then given back to a step the page registered, so several runtimes in one page each switch their own app's language, also after a new `load`.

**Messages.** Every message is `{ v: 1, nonce, type, ...fields }` (`PROTOCOL_VERSION`). Host to runtime: `load` (`document`, optional `state` = `{ data, app }`, `instance` (an `AppInstance`, laid over the definition as `MountOptions.instance`), `icons`, `mode`: `standalone`, `persisted` or `full`, `chunks`: `{ "3d"?: hash }`, see 3D chunk below, `keys`, the chords the host takes, and `paths`, see Media URLs below), `write` (`writes`: `{ path, value }` or `{ path, remove: true }` below `$.data`, `$.app`, `$.screens`, `$.theme`, `$.locale`, the sync status `$.runtime.sync` or the requests `$.runtime.requests`, and optional `icons`; a whole node below `$.app` or `$.screens.{name}` is mounted, and a write of the protected `$.route` is refused), `event` (`name` from `APP_EVENTS` or a `message.<name>`, `payload?`), `command` (`target`, `command`, `value?`), `locale` (`locale`), `theme` (`kind`, `name`), `grant` (`grant`, see Media URLs below), `ping` (`id`), `inspect` (`id` and `at` or `paths`), `uploadProgress`, `uploaded`, `mediaWindowed` and `fileExported` (see Media below). Runtime to host: `ready`, `change` (`change`: `{ id, path, op, value? }`, `op` one of `CHANGE_OPS`), `raised` (`id`, `event`, `value?`, `row?`), `error` (`errors`: `{ code, message, severity?, statePath?, component? }`) `pong` (`id`), `upload`, `uploadCancel`, `mediaWindow`, `mediaWindowClose`, `fileExport`, `key` (`key`), `decide` (`action`: `approve`, `reject` or `withdraw`, `id`, `note?` with `reject`) and `inspected` (`id`, `at?`, `nodes`).

**`validateMessage(value)`** returns `{ ok: true, message }` or `{ ok: false, reason }`. The reason is `invalid` (not an object of the protocol, wrong version, no nonce, a wrong or extra field, a write or change outside the paths above or through `__proto__`, a change to `$.runtime`, an `event` that is not an app event), `unknown` (a type outside the set) or `oversized` (over `MESSAGE_BYTE_LIMITS` for its type, or not serialisable). It does not compare the nonce. Limits (`limits.ts`): load 3 MiB, write and change 4 MiB (one media segment as text), event, raised, error and command 64 KiB, the small types 1 KiB; 500 writes per message; 50 errors per error message. The `icons` map (`isIconsMap`) has at most 256 icons named in lower-case words, each `{ outline, filled? }` with at most 32 paths of at most 8 KiB, only SVG path data characters, and at most 256 KiB in all.

**`startRuntime(window, parent, nonce, library, { host?, componentOverlays?, route?, functions? })`** listens for `message` events and acts only when `event.source === parent` (pass `window.parent`), the message validates and carries the nonce. Everything else is dropped and counted in `handle.stats().dropped` (`invalid`, `unknown`, `oversized`, `unhandled`, `foreign`). `host` defaults to `window.document.body`. `route` (false by default) is `MountOptions.route` for the apps it mounts: the runtime runs in a frame, where a history entry would also move the host page's back button, and the frame's fragment holds the nonce. `functions` are the catalogs it installs (`MountOptions.functions`).
- `load` calls `mountApp` in the message's `mode` (default `standalone`; a running app is disposed first), which sets `$.runtime.sync` to `{ mode, status, waiting: 0 }` (status `standalone`, or `connecting` until the host writes it). The `state` is applied (its `data` replaces `$.data` whole, as it is a copy of it; its `app` articulation is laid over the document) and `icons` written to `$.runtime.icons` before the first render; articulation values for nodes that no longer exist and for runtime properties are skipped, and a declared property the document leaves unset (the `items` and `total` logic fills into a list) is set. In the same task, before anything paints, it applies `active` (theme overlays by kind, as a `theme` message would, but not reported as changes) and `locale`, and then navigates to `open` (`{ screen, params? }`), a route change it reports. Then it posts `ready`. A document that does not mount posts `error` with the errors and no `ready`.
- `write` sets or removes the paths and merges `icons`. A path that starts with `#` names a node by its id (`#save.hidden`, its `@id`, otherwise its key): the runtime looks for the id as logic does (the screen that shows, then the app node, then the other screens, taking the first place that has it; a node of a row template counts, a composed component's name does not) and writes below that node, so a host keeps a node's own state on the node without knowing where the node is; no node with the id, or two in the place found, is `SUI-RUN-WRITE`, unless the write is `optional: true`, which is then left out. A value that is a whole node (an object with a `component`) below `$.app` is mounted as a load would mount it (`MountedApp.writeNode`): component defaults and composed components resolved, its `<-` links applied with `#name` references resolved against the whole app, and the links of the node it replaces removed; a link whose target is not in the store yet (synced data that has not arrived) posts `SUI-LINK-MISSING` and still waits, reading `$.runtime.empty` until a write makes the target or a branch above it, when it is applied; removing a node removes its links (`removeNode`), waiting ones too. To swap a component or change a link, write the node whole: a `component` or `<-` key written on its own is a plain store write. Writes are sync writes (`SYNC_ORIGIN` of `@punyts/state-sync`): they post no `change`. A write the store refuses posts `SUI-RUN-WRITE`. The host's sync client writes the server's changes and the sync status this way.
- `event` raises an app event (`sync.rejected`, from the sync client's `onRejected`, or `sync.requested`, from its `onRequests`) with `MountedApp.raise`: the root node's `on` entry for it runs with the payload `{ path, reason, code }` as `context.payload`; with no entry for `sync.rejected` the app's `toasts` show the `SYNC_NOTICES` message of its code. `validateOn` accepts the app events on the root node only.
- `ping` is answered with `pong`.
- `command` (`target`, `command`, `value?`) runs a component command with the command runner the dispatcher uses for `on`. `target` is the state path of a node (`$.app…`, or `$.screens.{name}…` for a node of a screen); its component must declare `command` and its element must handle it (`element.commands`). An unknown target posts `SUI-RUN-ON-TARGET`, an undeclared or unhandled command `SUI-RUN-ON-COMMAND`, and nothing changes. `navigate` takes a screen name as `target` and the params as `value` and runs `MountedApp.navigate`; a refusal posts `SUI-RUN-ON-COMMAND` with the reason. The other system commands (`set`, `toggle` and the `request.*` commands) are refused with `SUI-RUN-ON-COMMAND`: a write goes through `write`, and the minion does not decide requests. `$.route` and `$.screens` are not synced branches yet: their changes are posted but the host drops them, and `write` cannot reach them.
- `locale` (`locale`) applies the language overlay with `switchLocale`: the text content of `$.app` and of every screen changes and `$.data` does not. The overlays come from the document's `locales` and from `startRuntime`'s `componentOverlays` option (the library's `<name>.locale.<code>.json` files, as `ComponentOverlays`); a library overlay replaces only content that still holds the component's default. A language with no overlay posts `SUI-LOCALE-UNKNOWN`. The base language of the document is also a valid code.
- `theme` (`kind`, `name`) applies the overlay `name` of `kind` (`mode`, `brand` or `motion`) with `applyOverlay`: the overlays `themeOverlays` layers for the theme active at that moment (the `appThemes` entry `$.theme.active.theme` names, or else the document's `theme.tokens` and `themes`), so it gives the tree a mount in that name gives. An unknown kind or name posts `SUI-THEME-OVERLAY`. Going back is applying the other overlay of the kind (`light`).
- `command`, `locale`, `theme`, `write` and `event` need a mounted application; before `load` they are counted as `unhandled`. A `load` mounts again from the document, so the host sends `locale` and `theme` again after it.
- `change` is posted for every change of the store that is not a sync write: the user's typing, a controller, an `on` command (`captureChanges` of `@punyts/state-sync`, batched to a microtask and folded). Each carries an id and no base; the host's sync client gives it the base and queues it. `$.runtime`, `$.server`, link aliases and the runtime properties of a node (`runtime: true`, which its component computes on every mount) make no change, and neither the `load` state nor a `write` sets a runtime property. The `value` of an `inputType: "password"` node and the `$.data` path such a node's `<-value` is linked to are never posted: such a change is dropped, and it is cut out of the value of a change above it.
- `key`: the `keys` of `load` (at most `MAX_KEYS`, 16, each matching `KEY_CHORD`: `mod+`, `shift+`, `alt+` in that order, each optional, then one letter, digit, `-`, `=` or `escape`; `mod` is Ctrl or Cmd) are the keys the host takes. With Shift held, `+` is named `shift+=` and `_` `shift+-`, the keys they are on, so `mod+shift+=` is Ctrl+Shift+=. A keydown in the app that matches one is stopped in the capture phase, before the app sees it, and posted as `key` with the chord. A chord without `mod` (a bare key such as `v`, or Escape) is taken only while the person is not typing: when the focus is in a text field, a select or editable text (also inside a component), the app gets the key. A frame of another origin keeps its keys from the page, so this is how the page hears a shortcut while the app has focus.
- `watch` (`{ paths }`) asks where some nodes are, now and whenever they move or change size: the runtime answers `watched` (`{ nodes: [{ path, rect }] }`, the nodes on screen, a hidden one with a zero box) at once and again after a window resize, a `load`, a `write` or a size change of a watched node, and only when a box changed. While a popover is open (a tip, a menu, a combo list: anything stateui-components opens with `createPopover`, which announces it with `ui-popover-toggle`) its box is added as `floating` (`[rect]`, at most 16), and it is reported again when the popover moves, resizes or closes. A new `watch` replaces the paths; an empty list stops. It reports on a timer, not an animation frame, so a frame its page has clipped away (Chromium gives such a frame no animation frames) still tells where its nodes are. Magnetic clips its editor's frame to the editor's panels with it.
- A `theme` message of `name: "system"` for `mode` or `motion` sets `$.theme.active.<kind>` to `system`, so the frame follows the device again.
- `inspect` is for an editor laid over the frame, which cannot see into it. With `at` (a point in CSS pixels of the frame's viewport) the runtime finds the deepest element there through open shadow roots, walks up to the node elements (the child `<sui-node>` creates, whose `state` is the node's absolute path) and answers `inspected` with `at`, the innermost node's path, and `nodes`, it and its ancestors. With `paths` it answers with those nodes that are on screen. Each node gives `path`, `component`, `layout` (the type on its layout host, absent for none), `rect`, `children` (`{ path, rect }` of its laid-out items) and, when it has a layout host, `area`: the host's content box (`rect`), its layout settings as written (`settings`, from the `layout-<setting>` attributes, such as `cols` and `collapseBelow`), `flow` (`row`, `column`, `grid` or `free`: how the children flow now, so a row collapsed below its breakpoint is `column`), `gap` (`{ row, column }` in pixels) and, for a grid or region, the pixel sizes of its `columns` and `rows`, so an editor can draw the layout's cells and gaps. Limits: `MAX_INSPECT_NODES` (50) and `MAX_INSPECT_CHILDREN` (100).
- `raised` comes from the dispatcher's `onRaised` hook; `error` from `onError`, mount errors, uncaught errors and unhandled rejections (`SUI-RUN-BINDING`). At most 200 errors are posted per runtime.
- Media (docs/design/statenet-media.md in the workspace, "Every byte is state"): a stored file is a media record in state, `{ type, codec, size, name?, duration?, width?, height?, init?, segments: { s0: { at, bytes }, … }, live? }` (`MediaRecord`, `MediaRecordSegment`; `at` is seconds for audio and video and a byte offset for documents, models and pictures). `init` and each segment's `bytes` are base64url text, or the node's byte reference `{ "@bytes": <sha256 hex>, size, prefix? }` (`ByteReference`, `isByteReference`) for a value the store does not hold as text; `live` is true while a publisher still appends segments. An imported text file is a text record `{ type, size, name?, content }` (`text/plain`, `text/markdown`, `text/csv`, `application/json`). `@punyts/stateui-app/core` gives `isMediaRecord`, `mediaRecordOf`, `joinSegments`, `segmentKey`, `segmentIndex`, `segmentKeys`, `base64UrlEncode`, `base64UrlDecode`, `isImportedTextRecord` and `IMPORTED_TEXT_TYPES`, and the upload parsers the node runs (`src/core/media/`): `detectMedia` (by magic number), `mediaPartsOf(bytes, limit?)`, which remuxes MP4, MOV and M4A into fragmented MP4 (`remuxMp4`), splits WebM at clusters (`splitWebm`, `WebmSplitter`), MP3 at frames (`splitMp3`) and documents, GLB and pictures into 1 MiB order segments (`splitOrder`), without transcoding, and `toMediaRecord(bytes, limit?)`, the record with its bytes as text. No segment is over `MAX_SEGMENT_BYTES` (2 MiB) and no record over `MAX_MEDIA_BYTES` (100 MiB); a failure is a `MediaError` carrying `SUI-MEDIA-TYPE`, `-SIZE`, `-PARSE`, `-CODEC`, `-SEGMENT` or `-SHAPE`. The runtime's core package carries only the record helpers, not the parsers. A component names a record by the resolved state path that holds it, never by an id.
- Uploads: the runtime gives `mountApp` the hook `upload(path, file, { onProgress?, signal? }): Promise<UploadResult>` (`UploadResult` is `{ path, record }`; types `Upload`, `UploadOptions`, `UploadProgress`, `UploadResult`). It posts `upload` (`{ requestId, path, name, size, mediaType, data }`; `path` is where the record goes, and when it holds a list the server appends; `data` is an `ArrayBuffer` of `size` bytes in the transfer list, so the sender's buffer is detached; the media type is `mediaType` because `type` is the message type). The host answers `uploadProgress` (`{ requestId, loaded, total }`, passed to `onProgress`) and then `uploaded` (`{ requestId, ok: true, path, record }`, the path the server wrote the record at and the record, or `{ requestId, ok: false, code, message }` with a code of `TRANSFER_ERROR_CODES`: `too_large`, `unsupported_type`, `quota`, `not_found`, `unauthorized`, `refused`, `offline`, `cancelled`, `internal`). The promise rejects with a `TransferError` of that code. Aborting `signal` posts `uploadCancel` (`{ requestId }`) and rejects with `cancelled`; with no answer for `UPLOAD_IDLE_TIMEOUT_MS` (120 s from the last progress) it rejects with `offline`. A file over `MAX_UPLOAD_BYTES` (100 MiB) rejects with `too_large` without posting. A new `load` or `dispose` cancels waiting uploads. The host uploads to `POST /paths/<owner>/<path>`, and the server writes the record into the state itself, its bytes as references; a component writes the answered record only where the store does not hold it yet. The bytes reach the store through the sync, never through `uploaded`.
- Media windows: a segment the store holds as a byte reference is read by opening a window over the record's `segments`, which the host's sync client fills. The hook `openMediaWindow(segmentsPath, from, count): MediaWindow` (type `OpenMediaWindow`) takes the resolved state path of the `segments` map, the key of the first segment (`s0`, `s1`, …, `isSegmentKey`) and how many (at most `MAX_WINDOW_SEGMENTS`, 64); `MediaWindow` is `{ ready, move(from, count), close() }`, where `ready` and `move` resolve once the window's segments are text in the store. Windows over the same `segments` share one request, the union of their ranges (`unionWindow`; past 64 segments the window that moved last gets its own range): the runtime posts `mediaWindow` (`{ requestId, path, from, count }`) when the union changes and `mediaWindowClose` (`{ path }`) when the last window over it closes. The host writes each segment's text to the store in a `write` of its own, and the segments appended later while the window stays open (live media), then answers `mediaWindowed` (`{ requestId, ok: true }`, or a failure like `uploaded`'s). A window rejects with a `TransferError`; with no answer for `MEDIA_WINDOW_TIMEOUT_MS` (30 s) with `offline`; a closed window's waiting promises reject with `cancelled`. A new `load` or `dispose` closes every window (`createMediaWindows`, `src/runtime/media.ts`). Without the hook a component reads what the store holds: inline segments only.
- Media URLs (the `/paths` route): a `load` may carry `paths: { url, grant? }` (`PathsSource`), the absolute URL of the view's instance namespace on `/paths` (`https:` or `http:` with no credentials, query or fragment, at most `MAX_PATHS_URL_LENGTH`, 512 characters) and the read grant the frame appends (two base64url parts joined by a dot, at most `MAX_GRANT_LENGTH`, 4096); anything else fails the message (`isPathsSource`, `isPathsUrl`, `isGrant`). A `grant` message replaces the grant. The hook `mediaUrl(path)` (type `MediaUrl`) gives `<url>/<steps of the path>?g=<grant>`, where the edge serves the record's `init` and segments joined, for a path media may be read at (`isMediaPath`, `mediaSteps`: not `$` itself, not under `$.runtime` or `$.server`, steps of letters, digits, `_` and `-`, none naming a prototype), and undefined otherwise or when the load named no `paths` (`createMediaUrls`, `src/runtime/mediaUrl.ts`).
- Media events: a component controller has no access to the hooks, so it raises `MEDIA_UPLOAD_EVENT` (`ui-media-upload`, detail `MediaUploadRequest` `{ path, file, onProgress?, signal?, respond(promise) }`), `MEDIA_WINDOW_EVENT` (`ui-media-window`, `MediaWindowRequest` `{ path, from, count, respond(window) }`) or `MEDIA_URL_EVENT` (`ui-media-url`, `MediaUrlRequest` `{ path, respond(url) }`); all bubble and are composed. The dispatcher stops the event and calls `respond` once, synchronously, with `hooks.upload`, `hooks.openMediaWindow` or `hooks.mediaUrl`. With no hook `respond` is not called, and the component treats the event as unanswered: no upload, inline segments only, no URL. Tests: `src/runtime/media.test.ts`, `src/runtime/mediaUrl.test.ts`, `src/runtime/validate.test.ts`, `src/core/media/media.test.ts`, `src/dom/on/dispatcher.browser.test.ts`.
- Live media (`@punyts/stateui-app/live`, `src/dom/media/live.ts`): `publishLive(writer, path, stream, { name?, signal? })` records a `MediaStream` with `MediaRecorder` as WebM (`liveMimeType` picks the type) and writes it to a media record at the resolved state `path` through `writer.set(path, value)` (`LiveWriter`) as it is made: the record with `live: true` first (`startLiveRecord`), then `init` once and one `segments.s<n>` per cluster, about every `LIVE_TIMESLICE_MS` (1 s). Each write is posted as a change, and viewers with a window open over the segments receive the appends. `stop()` (or aborting `signal`) writes the last segment, the `duration` and `live: false`; the recording is the same record. `done` resolves with the record or rejects with a `LiveFailure` (`unsupported_type`, `too_large` for a cluster over a segment, `internal`). The tracks are left running. It is a separate entry so the runtime's core package stays under its size gate; `scene3d`'s recording uses it. Test: `src/dom/media/live.test.ts`.
- 3D chunk (G3.3 of the graphics epic 3): the 3D renderer of `@punyts/stateui-3d` is a second classic script beside the runtime page, loaded only by an app that mounts a `scene3d`. The host names it by its content hash in `load`'s `chunks` (`{ "3d": "<16 hex>" }`; `CHUNK_NAMES` is the closed set of names and `CHUNK_HASH_PATTERN` the hash, so another name or a hash that is not 16 lower-case hex characters drops the `load` as `invalid`). With a `3d` hash the runtime gives the dispatcher the hook `load3d(): Promise<Scene3dChunk>` (types `Load3d`, `Scene3dChunk`, exported with `createChunkLoader`, `Load3dError` and `SCENE3D_GLOBAL`): its first call adds one `<script src="./<hash>.js">` to the page's head (the frame's policy, `script-src 'self'`, allows it; the policy is unchanged), resolves with `globalThis.__stateui3d` (`{ version, createScene3d }`) once the script has run, and rejects with a `Load3dError` whose `code` is `load_failed` (the script element failed: a 404 or no network), `script_error` (the script threw, or ran without setting the global) or `timeout` (`CHUNK_LOAD_TIMEOUT_MS`, 15 s). Every later call, from another scene or after another `load` naming the same hash, returns the same promise, so the script is requested once. An error the chunk throws while it runs is its load's `script_error`, not a `SUI-RUN-BINDING`. Without `chunks` there is no hook. A `scene3d` raises `LOAD_3D_EVENT` (`ui-load-3d`, bubbles and composed) with a `Load3dRequest` detail `{ respond(promise) }`; the dispatcher stops the event and calls `respond` once, synchronously, with `hooks.load3d()`. With no hook `respond` is not called: the scene treats an unanswered event as no chunk, shows its `_fallback` and reports `SUI-RUN-3D`, as it does for a rejected load. The steps for a host other than the StateUI MCP server (serving the chunk, naming it in `load`) and the release checklist (publish order `@punyts/stateui-3d`, `@punyts/stateui-components`, `@punyts/stateui-app`, `@punyts/stateui-mcp`) are in the `@punyts/stateui-3d` README.
- File export (C1 of the component gaps): a grid asks for its records as a CSV file the user saves with the hook `exportFile({ source, name, request }): Promise<number>` (type `ExportFile`, exported; a component raises `ui-file-export`, `FILE_EXPORT_EVENT`, with a `FileExportRequest`). `source` is the resolved state path of the records (`EXPORT_SOURCE_PATTERN`: under `$.data` or `$.external`), `name` a file name ending in `.csv` (`EXPORT_NAME_PATTERN`) and `request` a `RecordExportRequest`: the visible columns (`key`, `field`, `title`, `filter`, option labels), the quick filter, the per-column filters and the sort; never rows. It posts `fileExport` and the host answers `fileExported` (`{ requestId, ok: true, rows }` once the file is handed to the browser, or a failure like `uploaded`'s). The promise resolves with the rows written and rejects with a `TransferError` of the host's code, `offline` after `FILE_EXPORT_TIMEOUT_MS` (120 s), `internal` when the message fails validation, and `cancelled` on `dispose`. The live view of `@punyts/stateui-mcp` has the authority build the file (`POST /apps/:appId/export`). The filter and sort the file is built with are `@punyts/stateui-app/core`'s `passesFilters`, `compareSortValues` and `exportRecords` (`src/core/records/`), the same functions the `table` component filters and sorts with, so the file holds the rows the grid shows; `toCsv` writes RFC 4180 with CRLF, and text a spreadsheet would read as a formula (`=`, `+`, `-`, `@`, tab, CR) gets a leading `'`. An export holds at most `MAX_EXPORT_ROWS` (100,000) rows. Validation: `fileExport` is limited to `MAX_EVENT_BYTES` (64 KiB), `fileExported` to `MAX_TRANSFER_JSON_BYTES`.
- Posting uses target origin `*`, because a frame sandboxed without `allow-same-origin` has an opaque origin; the nonce is the check.

### Runtime bundle

`runtime-bundle/` builds the runtime packages (docs/design/stateui-runtime-packages.md); they are not part of the `dist/` output of `tsc` and not exported as code. A package is one classic content-hashed script; the list is closed (`RUNTIME_PACKAGES` in `/core`, in load order: `core`, `standard`, `extended`, `graphics`; then `logic`, which holds no components), and each component of the library names its own in its `state.json` (`package`; any other value is `SUI-BUILD-PACKAGE`). The three.js renderer stays the `3d` chunk of `@punyts/stateui-3d`.
- `core` is the runtime, StateUI, state, expression, the `core` components and the modules those reach. Any other module is held by the first package in load order that reaches it. A package publishes the modules it holds that a later package reads on `globalThis.__stateuiModules` (`MODULES_GLOBAL`, keyed by a short id the build gives each module), and the later package reads them from there and names the holder in its `needs`, so no module is in two packages. `core` carries the manifest of the others (`virtual:runtime-core`).
- `logic` holds the logic engine and the browser logic (`src/dom/mount/logic.ts`), and no components. It loads before a document with `logic` is validated and mounted (`LOGIC_PACKAGE`), so the logic, `onLoad` rules and `node-command` included, starts with the mount. When it loads it registers the `logic` document validator (`src/core/logic/validator.ts`, in the place `validate/registry.ts` keeps for it) and installs the browser logic (`installBrowserLogic`, `src/dom/mount/browserLogic.ts`), which `mountApp` runs. The package barrels do both when imported (`@punyts/stateui-app/core` registers the validator, `@punyts/stateui-app` also installs the browser logic); `mountApp` with no browser logic installed reports an error and mounts the app without its logic. The build resolves `@punyts/stateui-app` and `/core` to `src/runtimeIndex.ts` and `src/core/runtimeIndex.ts`, the barrels without the logic engine, models, versions, blueprints, patterns, assembly and conversion; models, blueprints and assembly are in no package, since the browser does not use them.
- `standard`, `extended`, `graphics` and `logic` each set `globalThis.__stateuiPackages[<name>]` (`PACKAGES_GLOBAL`, a `RuntimePackage`): their components' library entries (the catalog entry without its summary, purposes, examples or tokens), `register(window)`, their functions (`componentFunctionCatalog`) and their locale overlays. The full `catalog.json` never ships to the browser.
- `entry.ts` is the frame's `core`: it reads the per-load nonce from the URL fragment (`page.html#<nonce>`, 16 to 128 of `A-Za-z0-9_-`), makes a `PackageSet` (`createPackageSet`) and calls `startRuntime` with its library, overlays and `packages`. Without a well-formed nonce nothing starts.
- `page-entry.ts` is the page's `core`, named in the manifest as `page`: it sets `window.stateuiPage` (`PAGE_GLOBAL`, a `StateuiPage`: `library`, `functions()`, `componentOverlays`, `loadPackages(document)`, `mountApp`, `createRuntime`), and finds the packages and the 3D chunk in the folder its own script was loaded from.
- Loading (`src/runtime/packages.ts`): before a `load` or `write` is validated and mounted, the runtime collects the component names its values use, loads the packages that hold them in parallel, each after the packages it `needs` (each once for the life of the page, by file, through `createChunkLoader`, which `load3d` uses too), adds their entries, elements, functions and overlays, then goes on. A node that sets or links a property with the `vectorImage` validator (an `image` or `avatar` drawn from shapes) also loads the package of `drawing` (`VECTOR_COMPONENT`), which holds the drawing code. Later messages queue behind it in order. A package that does not load is reported once and stays failed; each of its nodes mounts as `placeholder.ts` (`packagePlaceholder`, a composed muted `text` that only the runtime places, translated in `de`, `es` and `fr` by its component overlays as the app's language changes) with `SUI-PACKAGE-LOAD` at its path, and the rest of the document mounts. When `logic` does not load, the document mounts without its `logic`, with `SUI-PACKAGE-LOAD` at `$.logic`.
- `npm run build:runtime-bundle` type-checks the folder and runs `build.ts` (`buildRuntimeBundle({ entry, pageEntry, outDir, coreGzipLimit? })`): esbuild, minified `iife`, ES2022. It writes `dist/runtime-bundle/<hash>.js` for each script and `manifest.json` (`{ hash, script, page, packages: { <name>: { script, components, needs } }, components }`), removing the files of earlier builds, and prints each script's size. `<hash>` is the first 16 hex digits of the SHA-256 of the script. The build fails when a module is bundled into two packages (from esbuild's metafiles), when a `core` holds a module of `src/core/logic`, `models` or `versions` or the browser logic, or when the frame's `core` is over `CORE_GZIP_LIMIT` (247,000 bytes) gzipped. The package export `@punyts/stateui-app/runtime-bundle/*` maps to that folder. It needs `@punyts/stateui-components` built, so it is not part of this package's `npm run build`: the workspace root's `npm run build` (and `mcp:build`, `ui:build`, `magnetic:build`) runs it after building every library.

## Search

Code is in `src/core/search/`, exported from `@punyts/stateui-app/core`. It imports nothing outside that folder (no catalog types, no DOM), so every catalog that ranks entries by a need in plain words uses the same engine: `ui_components_search` in `@punyts/stateui-mcp` and AI Minion's `ui-builder`.

- **`tokenize(text)`** splits camelCase and every run of non-letters, lowercases, drops a short list of stop words (`STOP_WORDS`: a, the, of, to, ...) and stems each word (`dateRangeField` gives `date`, `range`, `field`). `words(text)` is the same without stop words or stems.
- **`stem(word)`** is a light stemmer, the same for documents and needs. The first rule whose suffix the word has decides: `ies` becomes `y`; otherwise `ing`, `ed`, `es` (only after `s`, `x`, `z`, `ch` or `sh`) or `s` (not after `ss`) is removed; nothing is removed when fewer than three letters would remain. So `dates`, `boxes`, `entries` and `selecting` meet `date`, `box`, `entry` and `select`, while `class` and `need` stay. It is deliberately simple: `dated` gives `dat`, not `date`.
- **`SYNONYM_GROUPS`** is the reviewed table (pick/choose/select, sum/total, show/display, remove/delete, change/edit/update, login/sign/signin, money/price/cost, picture/photo/image). A need word is expanded to its group, and a member found in an entry counts as a match of the need word. `synonymExpander(groups)` builds the expansion of another table.
- **`createSearchIndex(entries, { synonyms? })`** builds the index once from `{ id, fields }`, where `fields` has four lists of strings: `purposes` (weight 3), `name` (2), `summary` (1) and `properties` (property and event names, 0.5). `search(need, limit?)` ranks with BM25 over the weighted fields (k1 1.2, b 0.75: per term the field frequencies are length-normalised per field, weighted and summed, then saturated once and multiplied by the idf over whole entries). A need word scores through the best of its synonyms, never through two. Ties go to the entry that matched more distinct need words, then to the lower id. Each hit is `{ id, score, matched }`: `matched` lists the purpose phrases, verbatim, that hold a matched word, then the need words matched only in other fields. An empty need, a need of stop words only and a need with no match return `[]`; what to show then is the caller's choice.

## Graphics

What this package holds for drawings (graphics epic 1); the `drawing` component, the shapes and the renderers are in
`@punyts/stateui-components` (its README, "Graphics"), and the agent tools in `stateui-mcp`.

- **Shape components** (`tier: "shape"`): a `state.json` with no view, accepted only by a slot whose `childComponents`
  names it (see Shape format and Convention scan; `SUI-BUILD-TIER-SHAPE`). Shared property groups come from
  `includes` partials (see Building a component library).
- **Graphics validators** for shape properties: `color`, `pathData`, `points`, `vector`, `fields`, `media` and `polyMesh` (see
  Shape format; a `fields` field may take a list of types, so `transition.duration` is a number of milliseconds or a
  `motion.duration.*` name), and the document checks `validatePaints` (`SUI-STATE-PAINT`, `SUI-STATE-TOKEN`) and
  `validateShapeLabels` (warning `SUI-STATE-LABEL`), and for 3D scenes `validateSceneCount` (warning
  `SUI-DOC-LIMIT-SCENES` past 16 `scene3d` nodes on one page) (see Document validation).
- **Run-time reports**: `SUI-RUN-DRAW` (a shape or value that cannot be drawn, or a shape event outside the element's
  subtree),
  `SUI-RUN-CAP` (a `drawRepeat` cut at the renderer's cap) and `SUI-RUN-FILE` (a component's media record that is
  missing or cannot be read or decoded, such as a `paintField` background) (see Error catalog).
- **Shape events** (`press`, `hover`, `dragEnd`): the dispatcher runs a shape's `on` entry, or a `drawRepeat` row
  template's with `$row` at the record, from the `detail.shape` of the event (see Dispatching `on` in the browser);
  `recordKeys` names the copies. A drag writes the shape's position itself before it raises `dragEnd`; the dispatcher
  has no drag code.
- **Path geometry** (below), and **media windows** into the frame (`openMediaWindow`, `ui-media-window`, the
  `mediaWindow`, `mediaWindowClose` and `mediaWindowed` messages; see Preview runtime and message protocol).
- **The 3D chunk** (graphics epic 3): `load.chunks`, the `load3d` hook and `ui-load-3d`, which a `scene3d` uses to load
  the renderer of `@punyts/stateui-3d` on first mount, and `SUI-RUN-3D` when it cannot (see Preview runtime and
  message protocol, 3D chunk).

## Path geometry

Code is in `src/core/geometry/`, exported from `@punyts/stateui-app/core`. It touches no DOM, so the SVG and canvas renderers, hit testing and the `pathData` validator share it. Path data is only ever parsed, never inserted as markup.

- **`parsePathData(text)`** gives `{ ok: true, commands }` or `{ ok: false, index }`, the index of the first bad character. It takes `M L H V C S Q T A Z` in both cases; each `PathCommand` keeps its `type` (upper case), `relative` (true for a lower-case letter) and named arguments (`x1`, `y1`, `x2`, `y2`, `x`, `y`; an arc has `rx`, `ry`, `rotation`, `largeArc`, `sweep`). Implicit repeats give one command each, a repeated moveto a lineto of the same case. Arc flags are one `0` or `1` and need no separator (`a1 1 0 00.5.5`), and numbers may run together (`1-2`, `.5.5`). It refuses a stray character, an unknown letter (`NaN` included), a missing argument or arc flag, a number that is not finite (`1e999`, at its first character), a comma with no number after it, arguments after `Z` and data that does not start with a moveto. Empty or blank data is no commands.
- **`flattenPath(commands, tolerance)`** gives one `FlatSubpath` (`{ points, closed }`, points as `[x, y]`) per subpath, in absolute coordinates, with `S` and `T` reflected as SVG does. Lines are kept; quadratic and cubic curves and arcs are cut so that the outline is within `tolerance` of the polyline, in at most `MAX_FLATTEN_SEGMENTS` (1024) segments each. An arc with a zero radius is a line, radii too small for the end point are scaled up, and an arc to its own start point draws nothing. A tolerance that is not a positive finite number is a `RangeError`.
- **`transformPath(commands, matrix)`** gives the commands under a `Matrix` (`[a, b, c, d, e, f]`, `multiplyMatrix`, `applyMatrix`) as absolute `M L Q C Z`, each arc as cubics of at most a quarter turn; `formatPathData(commands, digits)` writes them back as text.
- **`pathBounds(commands)`** gives the exact axis-aligned bounds `{ x, y, width, height }` (curve extrema and the extreme points of each arc, not the control points; moveto points count), or undefined for no commands.

## Vector images

Code is in `src/core/vector/`, exported from `@punyts/stateui-app/core`; it touches no DOM and no Node. It is stage 3 of `docs/design/statenet-media.md`: SVG is never markup in a page, so an SVG becomes a vector image, `{ viewBox, children }` of the drawing's shape nodes, which `image.vector`, `avatar.vector` and a `drawing` show.

- **`convertSvg(text, { path })`** gives `{ image, errors }`; `errors` holds refusals (no `image` then) and `SUI-IMAGE-SVG-DROPPED` warnings. Its XML reader is strict: a DOCTYPE, an entity other than the five and character references, a processing instruction, malformed markup or text outside the root is `SUI-IMAGE-SVG-PARSE`. Caps (`SUI-IMAGE-SVG-LIMIT`): `MAX_SVG_TEXT` (1 MiB), `MAX_SVG_ELEMENTS` (5,000 elements and output shapes), `MAX_SVG_DEPTH` (32), `MAX_SVG_ATTRIBUTES` (64), `MAX_SVG_PATH_DATA` (64 KiB), `MAX_SVG_POINTS` (10,000), `MAX_SVG_NAME` (64 characters in an element or attribute name). Against nested `use`: `MAX_SVG_VISITS` (20,000 visits, an element costing 1 plus 1 per 256 attribute characters, each use counted again) and `MAX_SVG_OUTPUT` (2 MiB of path data in all, a point counting as 8). Geometry is read once per element, and a hidden shape is skipped before it is read. The root must be an unprefixed `svg`.
- **Elements.** `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text` and `use` of a local `#id` (expanded as a `drawGroup`, cycles refused) convert; `title`, `desc` and `metadata` are skipped. `script`, `foreignObject`, `image`, `a`, `iframe`, `video`, `audio`, `tspan`, `textPath`, `switch`, a nested `svg` and unknown elements are `SUI-IMAGE-SVG-ELEMENT`; an `on*` attribute or an `href` or `url()` that is not a local `#id` is `SUI-IMAGE-SVG-ATTRIBUTE`. Gradients, patterns, filters, masks, clip paths, markers, `style`, `symbol` and elements of another namespace are dropped with a warning.
- **Paint and transforms.** Presentation attributes and the `style` attribute are read and inherited; each shape gets an explicit `fill` (`none` as `transparent`, `currentColor` as `{color.text.base}`) and its stroke properties, with `fill-opacity` and `stroke-opacity` folded into `#rrggbbaa`; `opacity` goes on the node. Colours are hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`, the 148 CSS names, `none` and `currentColor`, keywords in any case; another colour is dropped with a warning and the inherited paint kept, and a length in a unit other than px is dropped and its default used. Each drop is reported once per element and attribute. `points`, `transform` and `viewBox` read numbers as path data does (`parseNumberList`: `0-1`, `.5.5`). A `url(#…)` paint, `fill-rule: evenodd`, `clip-path`, `mask`, `filter` and markers are dropped with a warning. A transform becomes `x`, `y`, `rotate`, `scale` and `origin` when it decomposes; otherwise it is baked into path data (`transformPath`) with the stroke width scaled. A rect with unequal radii is always path data. Text under a translate and a non-uniform scale keeps its place; text under a skew or a scale of 0 is dropped. A transform that gives non-finite numbers is `SUI-IMAGE-SVG-ATTRIBUTE` on `transform`.
- **Keys** are an element's `id` when it is a valid, unique key, else its name and a count (`rect2`); never integer-like. `drawingOfVector(image)` makes a `drawing` node of the image; `isVectorImage` checks the form.
- **In a document.** A property that declares the shape validator `vectorImage` (`image.vector` and `avatar.vector` in the component library) must have the form of a vector image, and the document validator `vector` (`validateVectorImages`) checks its shapes: only the nine shape kinds above, in groups too, each against its catalog shape, with no `interactive`, `draggable` or `animate`; anything else is `SUI-IMAGE-VECTOR`.

Tests: `src/core/vector/svg.test.ts`, `src/core/shape/validators.test.ts`, `src/core/validate/validate.test.ts`.

## Raster images

Code is in `src/core/images/` (exported from `@punyts/stateui-app/core`, DOM- and Node-free) and `src/dom/images/` (exported from `@punyts/stateui-app`). It is stage 1 of `docs/design/statenet-media.md`: a raster image is state, so it syncs, diffs and undoes as other state does. The address of the image namespace is not decided; every function takes a state path, used only in error messages.

- **The format.** `{ width, height, block, pixel, pixels }`: `width` and `height` are integers 1..2048 (`MAX_RASTER_SIDE`; a larger picture stays stored media), `block` the side of a block (16..256, default 64), `pixel` one of `rgba8`, `rgb8` and `gray8`, and `pixels` the grid, rows `r0..` holding columns `c0..` (never integer-like keys). A block at the right or bottom edge is cut to the image. A block value is `#rrggbbaa` (lower case: the whole block one colour) or `deflate:` and base64url without padding of the block's bytes in `pixel` order, compressed in the zlib format, and no longer than `maxBlockText(block, pixel)` (compressed text past the block's bytes is refused before anything inflates it). Every block of the grid must be present; `clearImage(width, height)` makes one of `#00000000` blocks.
- **Reading.** `readRasterImage(value, path)` gives `{ image }` or `{ errors }`: `SUI-IMAGE-SHAPE` (a missing or extra key, a bad size, block or pixel encoding, a missing row or column), `SUI-IMAGE-SIZE` (a side over 2048) and `SUI-IMAGE-BLOCK` (a block value of neither form). It checks forms only; `decodeBlock` finds a block whose bytes do not inflate to its size. `isRasterImage`, `isClearImage` and `isBlockValue` are its short forms.
- **Encoding.** `encodeImage(pixels, width, height, compressor, { block, pixel, path })` turns an RGBA `Uint8ClampedArray` into an image: one colour blocks become `#rrggbbaa`, the rest are deflated. Without `pixel` it picks the smallest encoding that loses nothing (`pickPixelEncoding`: `gray8` when every pixel is opaque grey, `rgb8` when every pixel is opaque, else `rgba8`). `decodeImage(image, compressor, path)` gives the RGBA pixels back; it throws a `RasterError` carrying the `BuildError`. `decodeBlock` and `placeBlock` work one block, which the `image` component uses to paint a row at a time.
- **Diffs.** `diffPixels(before, after, header)` gives the `BlockRef`s of the blocks whose pixels differ (all of them with no `before`), and `encodeBlocks(pixels, header, refs, compressor)` the `BlockChange`s to write, each with its `path` under the image (`pixels.r1.c2`) and its value. `paintField` writes only these.
- **Compression.** A `BlockCompressor` is `{ deflate(bytes), inflate(bytes, maxBytes) }`, passed in so the core needs neither DOM nor Node. `streamCompressor` is the one over `CompressionStream('deflate')` and `DecompressionStream`, which browsers and Node have; inflate stops past `maxBytes`, so a block cannot unpack to more than its size.

Tests: `src/core/images/images.test.ts`, `src/dom/images/compression.test.ts`, `src/dom/images/webp.browser.test.ts`.

## Building a component library

`@punyts/stateui-app/build` turns a component folder into registered StateUI components. A developer adds a component by
adding files; there is no manifest and no registration code.

    npx stateui-app-build <sourceDir> <outDir>

```ts
import { buildLibrary } from '@punyts/stateui-app/build';

const result = await buildLibrary('components', 'dist/components', { cssTransforms: [], cssChecks: [] });
// result.errors: SUI-BUILD errors with file, line and column; result.built: the components that built
```

The build scans the folder, compiles each root component's template and stylesheet with StateUI, and writes to `outDir`:

| File | Content |
| --- | --- |
| `<name>.js` | `name`, `tag`, `defaultState` (the shape's defaults), `options` (the `defineComponent` options) and `register()` |
| `<name>.controller.js` | The compiled `controller.ts`, when the component has one |
| `<name>.d.ts` | Types for the module |
| `catalog.json` | Every component that built, root, composed and shape, sorted by name: `name`, `tier`, `tag`, `size`, `summary`, `category`, `purposes`, `shape`, `content`, `slots`, `events`, `commands`, `layout`, `locales`, `example` (composed entries have `tree` instead of the shape fields; shape entries have no `tag`, `shared`, `slots`, `commands` or `layout`, and carry `own` and `tokens`) |
| `<name>.locale.<code>.json` | The validated overlay of a root or composed component, one file per language |
| `index.js` | `components` (every module in name order), `componentTokens` (the library's component tokens: `path`, `group`, `type`, `default`) and `registerAll()` |

Composed components have no module; `catalog.json` describes them with their default tree.

- **Controllers.** `<name>.controller.ts` must export one factory as its default export and nothing else. It is
  transpiled, never run, and must not import sibling files.
- **Errors.** `SUI-BUILD-TEMPLATE`, `SUI-BUILD-STYLE`, `SUI-BUILD-CONTROLLER` and `SUI-BUILD-IO`, plus the shape and scan
  codes. A component with an error gets no module and no catalog entry, and the others are still built, so one run reports every problem.
  The CLI prints `file:line:column severity CODE message` and exits 1 on any error.
- **Catalog.** `catalog.json` is the file the minion and the server read; it needs no DOM. `size` comes from the nearest
  `atoms`, `molecules`, `composites` or `composed` parent folder (a component elsewhere is `SUI-BUILD-GROUP`).
  `summary` is the shape's required `summary`. `shape` is what `validateNode` takes, `content` and `slots` list the `_`
  and `node` properties (`map.field` inside map items), and `example` is the component with its required properties and the ones a `requiredWhen` makes required.
  An entry also carries `shared`, `tokens`, `placement` and `exposes` when the shape declares them. A composed entry has `tree` (the default tree, never an `exposes` key) and `exposes`: a list of `{ path, description }` in file order, absent when the file lists none. `category` and `purposes` sit at the top of an entry (not in its `shape`) when the file declares them; a composed file declares `summary`, `category` and `purposes` as top-level keys beside `exposes`, which `parseComposed` checks with the shape rules and strips from the tree. `catalog.json` also
  has a top-level `locales`: every language a built component has an overlay for, sorted. The same result is
  `BuildResult.catalog`.
- **Theme section.** `catalog.json` has a top-level `theme`, built by `buildThemeSection` from the default token tree (`flattenTokens`), the one-line descriptions in `src/core/theme/tokens.descriptions.json` and the shipped overlays. `theme.tokens` lists every semantic token as `{ path, type, default, group, description }` in tree order (`default` is the `light` and `default` value, references kept as `{path}`); the primitive tokens (`palette`, `scale`, `font`) are left out, because a node override may set only semantic and component tokens, and component tokens stay on their component entry. `theme.overlays` lists the shipped overlays by kind (`mode`, `brand`, `motion`) as `{ name, groups }`, where `groups` are the token groups the kind may touch. A semantic token without a one-line description is `SUI-BUILD-TOKENDESC` and fails the build; the `tokenDescriptions` build option replaces the descriptions.
- **Locale overlays.** Each `<name>.locale.<code>.json` is checked while building. A root overlay may name only `_`
  content properties of its shape (and `_` properties inside map items); anything else is `SUI-LOCALE-CONTENT` or
  `SUI-LOCALE-PATH`. A composed overlay is checked against its resolved default tree. An error names the file; the
  component with the error gets no module or catalog entry, and a file that is not valid JSON or not an object is
  `SUI-BUILD-SHAPE`.
- **Extension points.** `cssTransforms` (CSS text to CSS text, run in order before StateUI compiles the CSS) and
  `cssChecks` (return `SUI-BUILD` errors; they see the CSS as written, so their lines match the file). With none
  registered the output is the same as without the points.
- **Search keys (`requireSearchKeys`).** Off by default: a component without `category` or `purposes` (and a composed file without `summary`) builds and its entry leaves the keys out. With `{ requireSearchKeys: true }` each missing key is an error (`SUI-BUILD-CATEGORY`, `SUI-BUILD-PURPOSES`, `SUI-BUILD-SUMMARY`) and the component gets no entry. In both modes a present value that breaks its rule is an error, and a purpose phrase that repeats another component's, compared lowercased, trimmed and with inner spaces collapsed (`normalizePurpose`), is `SUI-BUILD-PURPOSE-DUPLICATE` on the later component in name order, naming the earlier one.
- **Shared stylesheets (`sharedCssDir`).** With `buildLibrary(src, out, { sharedCssDir: 'src/shared/css' })`, a line that holds only `@include "<name>.css";` in a component's `view.css` is replaced with the text of `<name>.css` from that folder, before the `cssChecks`, the built-in checks and the transforms run. The token lint therefore checks the partial as part of every component that includes it, and the token fallbacks apply to it. The name must be a plain file name (`^[a-z0-9][a-z0-9-]*\.css$`); an unknown file, a name with a path, and an `@include` inside a partial are `SUI-BUILD-IO` errors at the include line and column, and the component gets no module. Lines reported after an include count the inlined text. Without the option no line is touched.
- **Shared shape partials (`sharedShapeDir`, `includes`).** With `buildLibrary(src, out, { sharedShapeDir: 'src/shared/shape' })`, a state file (of a root or a shape-tier component) may list `"includes": ["paint", "transform"]`: each name is a file `<name>.json` directly in that folder, an object of only `properties`, `events` and `tokens`, merged under the file's own before the shape is read (`parseShape(text, file, { partials })`, `applyShapeIncludes`). The merged shape lists the own properties and tokens first, in file order, then each included one the file does not declare, in the order of `includes`; the events are the own ones followed by each included event not already listed. An own property or token wins over an included one, and the included properties are checked as if written in the file, so the catalog entry (and `ui_component_get`) shows the merged result and equals the one of the file written out in full. `SUI-BUILD-SHAPE` on the state file: `includes` that is not a list of unique names (`^[a-z0-9][a-z0-9-]*$`, no `.json`), an unknown partial, a partial that is not valid JSON or holds another key (so a partial cannot include another), and a property or token two partials both declare. Without the option every included name is unknown. `shared` stays the closed list of articulation names; `includes` is how a property group is shared.
- **Component token fallbacks.** The build reads every root shape first, so a component's CSS is handled against the tokens of the whole library. The `applyTokenFallbacks` transform (always run, after the shared sheets) rewrites each bare `var(--ui-<group>-<token>)` of a declared component token to `var(--ui-<group>-<token>, <default as var() references>)`; comments and strings are left alone. The default is only a CSS fallback: nothing is written on `<ui-app-root>`, so a node `theme` override of the semantic token still reaches the component. `CssContext` has `tokens`, the library's component tokens.
- **Token lint (`SUI-BUILD-TOKEN`).** The `checkTokens` check always runs on every `view.css` as written, and the build runs `lintCss` on the generated shared sheet. Each error has the file and the 1-based line and column of the name or colour: `var(--ui-palette-*)`, `var(--ui-scale-*)` and any `var(--ui-font-*)` (primitives); a `var(--ui-*)` that is neither a default token nor a declared component token (a token of another group is fine); a literal colour (`#hex`, `rgb(`, `rgba(`, `hsl(`, `hsla(`) in a declaration value; and a hand-written fallback on a declared component token that differs from the shape default (whitespace ignored). Comments, strings, `url()` contents and id selectors are not checked. One declaration is exempt: a custom property that is a default semantic token written with that token's own default expression, which is how the shared sheet re-declares the density-dependent space tokens on a density host. A component with a violation gets no module and the others still build. `lintCss(css, { file, tokens })` is exported from `./build` for CSS the build does not own, such as a shared partial a later step inlines. The lint also rejects removing an outline (`outline: none`, `outline: 0`, `outline-width: 0`) and a literal `ms` or `s` duration in `transition` and `animation` declarations and their `-duration` and `-delay` properties: use the `--ui-motion-duration-*` tokens, which the `motion: "reduced"` overlay sets to `0ms`.
- **Deterministic.** The same input gives the same bytes: no timestamps, sorted output, LF newlines. Files left in
  `outDir` by earlier builds are not removed.
- **Node only.** The template check needs a DOM, so the build installs a happy-dom window when none exists; `happy-dom`
  and `typescript` must be installed. `./build` is not re-exported from `.`, so browser bundles never pull them in.

Register the modules directly: `import { registerAll } from './dist/components/index.js'; registerAll();`

## Theme tokens
The token tree, its types, references and value checks. Code is in `src/core/theme/`, exported from `@punyts/stateui-app/core`. The design is `knowledge-base/design/stateui-ui-builder-styles.md` in the ai-minion repo.

- **Default tree.** `src/core/theme/tokens.default.json` is the tree for the `light` mode and `default` brand: the primitive groups `palette`, `scale` and `font`, and the semantic groups `color`, `space`, `size`, `icon`, `radius`, `border`, `elevation`, `text`, `motion`, `density` and `focus`. It has no component group; component tokens come from shapes. `DEFAULT_TOKENS` is the parsed tree and the JSON is the `@punyts/stateui-app/tokens.json` export. The library chose the `scale.size` steps (`1` to `8`: 16, 20, 24, 28, 32, 36, 44, 56 px), the `size.control` and `size.icon` references and the `light` colours. The semantic `space` tokens are `calc(<scale.space step> * <density.factor>)`. Leaves are strings and keys are lower-case letters and digits, never dotted.
- **`flattenTokens(tree, componentTypes?)`** returns every leaf as `{ path, cssName, layer, type, value }`. The layer comes from the first path segment (`palette`, `scale`, `font`: primitive; the other default groups: semantic; anything else: component). The type comes from the path (`tokenTypeOf`), or from the optional `componentTypes` map for component leaves; a leaf with neither has no `type`. `TokenType` is `color`, `dimension`, `number`, `duration`, `easing`, `shadow`, `fontFamily` or `fontWeight`.
- **`cssName(path)`** joins the path with `-` and prefixes `--ui-` (`color.text.muted` gives `--ui-color-text-muted`). A segment that is not lower-case letters and digits throws a `TokenNameError` whose `error` is the `SUI-THEME-NAME` with the state path; `validateTokenNames(tree)` returns the same errors for a whole tree, a dotted key included.
- **References.** `parseValue(text)` splits a value into text and `{path}` parts; `toCssValue(text)` turns each reference into a live `var(--ui-<path joined by ->)` (`calc({scale.space.3} * {density.factor})` gives `calc(var(--ui-scale-space-3) * var(--ui-density-factor))`). Nothing is resolved in JavaScript at runtime. `validateReferences(leaves)` returns `SUI-THEME-REF` with the state path for an unknown reference (a group is not a token), a reference against the layer direction (a primitive that references anything; a semantic token that references a component token; a component token that references a primitive or another component token) and a cycle among semantic tokens, with the chain in the message.
- **Values.** `validateTokenValue(type, text, typeOf?)` returns true when the value fits the type: `color` (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()`, `transparent`), `dimension` (`0`, a number with `px`, `rem` or `%`, or a `calc()` of those and references), `number`, `duration` (`ms` or `s`, the unit is required), `easing` (keywords and `cubic-bezier()` with x values from 0 to 1), `shadow` (`none` or comma-separated `x y blur spread color` groups), `fontFamily`, `fontWeight` (100 to 900, `normal`, `bold`). A value that is one reference passes when the referenced token has the same type (`typeOf` defaults to the default tree); a reference inside a larger value is allowed only in a dimension `calc()`. A value with `url(`, `@`, `;`, `expression` or a brace that is not part of a reference never passes.
- **`validateTokens(tree, { componentTokens? })`** checks a whole or sparse tree: `SUI-THEME-NAME`, then `SUI-THEME-TOKEN` for a path that is not in the default tree or the component tokens, `SUI-THEME-VALUE` for a wrong or injected value (state path `$.theme.tokens.<path>`), then `SUI-THEME-REF` over the tree merged onto the default tree and the component token defaults. `mergeOverDefaults(tree)` returns that merged tree.
- **Contrast.** `checkContrast(effectiveTree)` resolves `color.<tone>.base` with `color.<tone>.on` for every tone, and `color.text.base` with `color.surface.base`, through references to opaque literal colours. A pair below 4.5:1 is a `SUI-THEME-CONTRAST` warning naming both state paths; a pair that does not resolve to opaque literals is skipped. Every `color.data.*` colour (E8.10) is checked against `color.surface.base` in the same way at `MIN_DATA_CONTRAST` (3:1). `contrastRatio(a, b)` is the WCAG ratio of two opaque colour literals.

### Token emission

`<ui-app-root>` is a generated component. Its static styles declare one custom property per leaf of the default tree
(`tokenSheet()`), each bound to the store: `--ui-color-text-muted: {{ cssValue($.theme.tokens.color.text.muted) }};`.
`cssValue` is a controller member that calls `toCssValue`, so a reference value (`{palette.blue.600}`) becomes
`var(--ui-palette-blue-600)` and the browser resolves the chain. The set is closed: a StateUI style binding needs a
static property name, so a token that is neither in the default tree nor declared by a shape is `SUI-THEME-TOKEN`.

Component tokens (E3.11) are added by `mountApp`: `componentLeaves(tokens)` gives the leaves and `ensureAppRoot(tokens)` defines a root whose sheet declares them too, bound the same way. A leaf that is not set renders no property (StateUI removes a custom property whose bound value is empty), so the CSS fallback written by the build applies; writing `$.theme.tokens.<group>.<token>` sets it and deleting the leaf restores the default. The tree starts with the empty group objects (`$.theme.tokens.button`) so a write has a parent. A sheet is fixed when a tag is defined, so `ensureAppRoot` returns the tag for the token set: the first set takes `ui-app-root`, a different set later takes `ui-app-root-2`, and so on.

A write to `$.theme.tokens.<path>` calls `setProperty` once on the host, synchronously, and reads no layout. Writing a
primitive changes one property in JavaScript; every role that references it follows in the browser.

The document's `theme.tokens` is checked by the `theme` document validator (`validateThemeTokens`, registered with
`validateDocument`): an invalid token stops `mountApp` with `SUI-THEME-NAME`, `-TOKEN`, `-VALUE` or `-REF` before render.
`DEFAULT_ACTIVE` holds the default `$.theme.active`.

### Overlays and `system`
An overlay is a sparse token tree of one kind; a kind may touch only some groups, so overlays cannot fight each other.
Code is in `src/core/theme/overlays/` (exported from `./core`) and `src/dom/theme/`.

| Kind | May touch | Shipped |
|---|---|---|
| `mode` | `color`, `elevation` | `light`, `dark`, `contrast` |
| `brand` | `palette`, `font.family`, `radius`, `icon` | `default` |
| `motion` | `motion` | `full`, `reduced` (every duration `0ms`) |

- **`SHIPPED_OVERLAYS`** holds them as JSON (`{ tokens }`). `light`, `default` and `full` carry the whole of their kind's groups, so
  applying one restores what another overlay of the kind changed. Every `mode` overlay merged over the default tree passes the
  reference and contrast checks.
- **`applyOverlay(store, kind, name, overlays)`** runs `store.apply('$.theme.tokens', overlay.tokens)` on a copy and sets
  `$.theme.active.<kind>` to `name`. Going back is applying the other overlay of the kind. An unknown kind or name, and `system`,
  return `SUI-THEME-OVERLAY` and change nothing. `buildOverlayCatalog(document.themes).overlays` is the shipped set plus the document's.
- **`validateThemeOverlay(kind, tree, { name?, statePath? })`** returns `SUI-THEME-OVERLAY` with the token path for a token outside the
  kind's groups, then the `validateTokens` checks on every value, then (for `mode`) `SUI-THEME-CONTRAST` warnings.
- **`themes`.** `"themes": { "acme": { "kind": "brand", "tokens": { } } }` adds overlays after the same validation. A `mode` overlay
  named `light`, `dark` or `contrast` refines that shipped mode: its tokens are merged over the shipped ones (and checked
  merged), and the result takes the shipped one's place, so `system` picks the theme's own light and dark. Any other name
  that is already a shipped overlay of the same kind (or `system` for `mode` and `motion`) is `SUI-THEME-OVERLAY`. The `theme` document
  validator (`validateTheme`) also checks that every name in `theme.active` is an overlay of its kind or `system`.
- **Layers** (`themeOverlays(source)`, `themeTokens(source, names)` in `core/theme/appThemes.ts`). A theme's tokens are
  layered the same way at start and on a live switch, last winning: the default tree, the shipped overlay, the theme's
  `tokens` where the theme takes the overlay, the theme's own overlay of that name. A theme takes the first shipped
  overlay of each kind (`light`, `default`, `full`) and every overlay it writes itself (its own `dark`, a name of its
  own). A shipped overlay it leaves alone (`dark` without the theme's `dark`, `contrast`, `reduced`) wins over its
  tokens, so high contrast and reduced motion always apply. `themeOverlays` is the catalog with each overlay so layered;
  `themeTokens` is the whole tree for the active names. So a token a theme sets for every mode survives a switch to
  each mode it writes, and a token it sets for one mode (its `dark` overlay) shows at once when the app mounts in that
  mode. stateui-mcp's contrast report and Magnetic's Theme view read the same tree.
- **At start.** `mountApp` puts `themeTokens` for the active names in `$.theme.tokens`. While mounted, a change to
  `$.theme.active.<kind>` (`store.set`, not only `applyOverlay`) applies that overlay from `themeOverlays`, so the tree is
  the one a mount in those names starts with. An unknown name is reported through `hooks.onError` and changes nothing.
- **`system`.** `$.theme.active.mode: "system"` applies `light` or `dark` from `prefers-color-scheme` at start and when the query
  changes; `motion: "system"` applies `reduced` or `full` from `prefers-reduced-motion`. `$.theme.active.<kind>` stays `system`.
  Setting an explicit name stops following; setting `system` again resumes. The system never selects `contrast`.
- **Several themes** (`core/theme/appThemes.ts`). An assembled app carries `appThemes`: every theme of `uses.themes` by
  name, each `{ tokens, overlays? }`; `theme` and `themes` stay the first's, so a one-theme document mounts as before.
  `$.theme.active.theme` names the active one (the instance's, then the document's `theme.active.theme`, then the first:
  `startTheme`), whose tokens and overlays are used at start. Setting it (`set` in `on` or logic, `ui_state_set`)
  rebuilds `$.theme.tokens` from the new theme with no reload. The overlay names carry over when the new theme has them
  (`system` too); otherwise they fall back to its own first overlay of the kind, then `system` for `mode` and
  `motion`, then the shipped `default` brand (`activeAfterSwitch`). A name the app does not list is
  `SUI-STATE-INVALID` (through `hooks.onError`, naming the app's themes) and the store is set back. The document
  validator checks each entry of `appThemes` at `$.appThemes.{name}` and `theme.active.theme` against the list. The
  person's choice is part of the instance (`MountOptions.instance.theme.active.theme`); a name no longer listed falls
  back to the first theme with `SUI-INSTANCE-STALE`. The preview runtime's `theme` message still applies overlays of
  the first theme.
- **Environment.** `src/dom/theme/system.ts` is the only module that reads `matchMedia` (a test scans the source). `mountApp`'s `hooks`
  accept `matchMedia` (default `window.matchMedia`) so tests can fire a change; `dispose` removes the listeners. Without
  `matchMedia`, `system` means `light` and `full`.

### Node overrides

A node can carry `theme`, a sparse token tree like `theme.tokens`, to override tokens for its own subtree: `{ "component": "card", "theme": { "color": { "accent": { "base": "{color.success.base}" } }, "button": { "radius": "0" } } }`. A node may override semantic and component tokens only. The `theme` document validator checks every node of `app` and of each composed tree: a path in `palette`, `scale` or `font` is `SUI-THEME-LAYER` (naming the component and the node), a path that is not a token is `SUI-THEME-TOKEN` (its message names the nearest token paths; a token path written as one dotted key, `"recordgrid.itemmin"`, is refused and told to nest its steps, since a state key never holds a dot), a value of the wrong type or with injection characters is `SUI-THEME-VALUE`, and a reference to an unknown token, against the layer direction or in a cycle among the node's own overrides is `SUI-THEME-REF`. A `theme` that is not an object is `SUI-DOC-TYPE`. Each error's state path is the leaf below the node's `theme` (`$.app.children.a.theme.color.accent.base`).

`mountApp` gives `<sui-node>` the mapper from `nodeThemeMapper(componentTokens)`: a path becomes its `--ui-` custom property name and a value goes through `toCssValue` (a reference stays a live `var()`). The properties are written on that node's element, so they apply to the whole subtree including nested shadow roots; removing a key restores the inherited value, and a referenced token that changes later is followed. At run time the mapper skips a path that is not a known semantic or component token and writes a value with injection characters empty, so a state write cannot do what validation refuses.

Limits: a `var()` is substituted where it is declared. A semantic token that references another semantic token is resolved on `ui-app-root`, so a node override of the target does not change the referencing token below it; only components that use the overridden token directly, and unset component tokens (which fall back to their semantic default), follow an override. A node `theme` override of a `space` token is not carried into a nested density host, which re-declares `space.*` from the default expression.

## Reporting
The library reports through `@punyts/core`'s `report` under the categories below, all off by default
(`stateui-app.*` turns them on). A report names paths, ids, names, kinds, counts and durations (`ms`, to a tenth),
never a value of state, a record, a request, an answer or an expression. The categories are listed in
`src/core/report.ts` (`REPORT`).

| Category | Reports |
|---|---|
| `stateui-app.validate` | "Document validated": `valid`, `mode`, `errors`, `warnings`, the count of each code (`codes`), `ms` |
| `stateui-app.assemble` | "App assembled": `screens`, the parts used by kind (`uses`), `errors`, `codes`, `ms` |
| `stateui-app.mount` | "App mounted" (`mode`, `screens`, `steps`, `links`, `warnings`, `functions`, `ms`), "App not mounted" (`codes`), "App rendered after its functions loaded", "App unmounted"; "Screen shown" and "Screen changed" (`screen`, `from`); "Theme applied" (the active names), "Theme overlay applied" (`kind`, `overlay`), "Theme switched" (`theme`); "Lazy chunk loading", "loaded" and "failed" (`chunk`, `hash`, `code`, `ms`) |
| `stateui-app.command` | "Commands ran" for an `on` entry (`event`, `path`, the command names), "Runtime command ran" for a `command` message (`target`, `command`) |
| `stateui-app.logic.machine` | "Machine moved": `machine`, `from`, `to`, `on` (the trigger path, `result <name>`, `after <ms>ms` or `start`), the count of `writes` |
| `stateui-app.logic.rule` | "Rule fired": `rule`, `on`, `writes` |
| `stateui-app.logic.table` | "Table ran" (`table`, `records`, `writes`, `ms`) and "Table looked up" by `lookup()` (`table`, `row`) |
| `stateui-app.logic.compute` | "Compute ran": `compute`, `records`, `writes`, `ms` |
| `stateui-app.logic.effect` | "Effect started", "finished" (`records`, `ms`), "failed" (`ms`, or the library's own `reason`), "cancelled" and "answered from its cache", each with `effect` and `run` |
| `stateui-app.build` | "Library scanned", "Component built" or "not built" per component (`component`, `errors`), "Library built" (`built`, `entries`, `patterns`, `presets`, `files`, `errors`, `warnings`, `ms`) |

Reports on a path that runs per event, firing or record check `isReported` first, so they cost nothing while off.
`/core` and the logic engine stay free of DOM and Node code. Failures stay `report.error` and `report.warning`.

**In the browser** the first `mountApp` on a page reads `localStorage['punyts.report']`, a comma-separated list of
categories (`localStorage.setItem('punyts.report', 'stateui-app.*,state.set')`, then reload). When it names any, they
are added to the reporter's categories and logged to the console with `consoleLogger`. Reading storage may throw (a
private window, the runtime's sandboxed frame of opaque origin); then nothing is turned on. The build CLI is a host of
its own and prints as before.

## Build and test
Build `@punyts/core`, `@punyts/expression`, `@punyts/state`, `@punyts/state-sync` and `@punyts/stateui` first. The runtime bundle reads `@punyts/stateui-components`, a dev dependency that is itself built against this package's `dist`: build this package, then stateui-components, then `build:runtime-bundle`. From the workspace root, `npm run build` does all of it in order.

```
npm run build
npm test
npm run test:browser
npm run build:runtime-bundle   # needs @punyts/stateui-components built
```

## License
Apache-2.0. See `LICENSE`.

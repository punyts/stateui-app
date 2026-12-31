import type { Severity } from './types.js';

/** The code families */
export const ERROR_PREFIXES = [
    'SUI-DOC',
    'SUI-NODE',
    'SUI-STATE',
    'SUI-LINK',
    'SUI-ON',
    'SUI-LAYOUT',
    'SUI-THEME',
    'SUI-LOCALE',
    'SUI-LOGIC',
    'SUI-BLUEPRINT',
    'SUI-MODEL',
    'SUI-REFERENCE',
    'SUI-LENS',
    'SUI-BUNDLE',
    'SUI-PROMPT',
    'SUI-VERSION',
    'SUI-PATTERN',
    'SUI-MODULE',
    'SUI-INSTANCE',
    'SUI-USES',
    'SUI-ROUTE',
    'SUI-APP',
    'SUI-BUILD',
    'SUI-RUN',
    'SUI-SYNC',
    'SUI-IMAGE',
    'SUI-MEDIA',
    'SUI-PACKAGE',
    'SUI-RIG',
    'SUI-HTTP',
    'SUI-MAIL',
    'SUI-ASK',
    'SUI-RENDER',
    'SUI-HISTORY'
] as const;

export interface CatalogEntry {
    /** Message text with `{placeholder}` markers, see TEMPLATE_PLACEHOLDERS */
    template: string;
    /** Absent means `"error"` */
    severity?: Severity;
}

/** Every stable code and the message template the catalog owns for it */
export const ERROR_CATALOG = {
    'SUI-DOC-SHAPE': { template: 'The document is not a valid application document' },
    'SUI-DOC-KEY': { template: 'Unknown or misplaced document key "{key}" at {path}' },
    'SUI-DOC-COMPOSED': { template: 'Composed component "{name}" at {path} uses a reserved library name' },
    'SUI-DOC-EXPOSES': { template: 'Exposed path "{key}" of a composed entry {name}' },
    'SUI-DOC-TYPE': { template: 'Document key "{key}" at {path} has the wrong type' },
    'SUI-DOC-SERVER': {
        template: 'The document uses {target} at {path}, which needs Full mode (an app server), and the app runs in {name} mode'
    },
    'SUI-DOC-VALIDATOR': { template: 'Validator "{name}" failed while checking the document' },
    'SUI-DOC-SCREEN': { template: 'Screen entry at {path} is not valid: {reason}' },
    'SUI-DOC-ICON': { template: 'App icon at {path} is not valid: {reason}' },
    'SUI-DOC-EPHEMERAL': { template: 'Ephemeral path at {path} is not valid: {reason}' },
    'SUI-DOC-MARKED': { template: 'Marked path at {path} is not valid: {reason}' },
    'SUI-DOC-ORDER': { template: 'Key "{key}" at {path} is integer-like and would be reordered; use a prefixed key' },
    'SUI-DOC-LIMIT-NODES': { template: 'The document has {actual} nodes; the limit is {limit}' },
    'SUI-DOC-LIMIT-DEPTH': { template: 'Nodes nest {actual} levels deep at {path}; the limit is {limit}' },
    'SUI-DOC-LIMIT-BYTES': { template: 'The document is {actual} bytes; the limit is {limit}' },
    'SUI-DOC-LIMIT-DATA': { template: 'The data branch is {actual} bytes; the limit is {limit}' },
    'SUI-DOC-LIMIT-SCENES': {
        template: 'One page at {path} shows {actual} scene3d nodes; Chromium keeps at most {limit} WebGL contexts per page, so the oldest scenes show their _fallback text',
        severity: 'warning'
    },
    'SUI-LAYOUT-ALIKE': {
        template: 'Screen "{name}" at {path} is laid out like screen "{other}" (the same components and layouts three levels deep): if they are not meant to look alike, give one of them another arrangement or pattern',
        severity: 'warning'
    },
    'SUI-NODE-UNKNOWN': { template: 'Unknown component "{component}" at {path}' },
    'SUI-NODE-CYCLE': { template: 'Composed component "{component}" contains itself at {path}' },
    'SUI-NODE-MISSING': { template: 'No node at {path}' },
    'SUI-NODE-CHILD': { template: 'Component "{component}" at {path} is not accepted by its parent slot; it takes {other}' },
    'SUI-NODE-NAME': { template: 'Property name "{name}" at {path} is not allowed' },
    'SUI-NODE-META': {
        template: 'Metadata "{name}" at {path} does not fit: @id is a name, @local, @secret and @transient are true or a list of the properties of "{component}", @history is "none" or such a list'
    },
    'SUI-NODE-BRANCH': {
        template: 'Component "{component}" at {path} declares its branches ({other}) and lays out no children; put the nodes in those branches'
    },
    'SUI-LINK-OWN': {
        template: 'Data {target} is bound only to "{name}" at {path}, which is the component\'s own state; keep it on the node instead of in $.data',
        severity: 'warning'
    },
    'SUI-NODE-ID-TWICE': { template: 'The id "{name}" at {path} is the @id of another node of the tree too, at {other}' },
    'SUI-STATE-INVALID': { template: 'Property "{name}" at {path} does not fit the shape of "{component}"' },
    'SUI-STATE-FORMS': { template: 'Plural text "{name}" at {path} {reason}' },
    'SUI-STATE-UNKNOWN': { template: 'Property "{name}" at {path} is not in the shape of "{component}"' },
    'SUI-STATE-SHARED': {
        template: 'Property "{name}" at {path} is a shared property "{component}" does not support; it supports {other}'
    },
    'SUI-STATE-REQUIRED': { template: 'Property "{name}" at {path} is required by "{component}"' },
    'SUI-STATE-CONDITION': {
        template: 'Property "{name}" at {path} is required by "{component}" under the value of "{other}"'
    },
    'SUI-STATE-RUNTIME': {
        template: 'Property "{name}" at {path} is written by the controller of "{component}"; a node cannot set it'
    },
    'SUI-STATE-UNUSED': {
        template: 'Property "{name}" at {path} is not read by "{component}" with the value of {other} the node has: set it only where it applies',
        severity: 'warning'
    },
    'SUI-STATE-FILLED': {
        template: 'Property "{name}" at {path} asks for a filled icon, but "{other}" has no filled variant; the outline is drawn',
        severity: 'warning'
    },
    'SUI-STATE-STEP': {
        template: 'Number field "{component}" at {path} has min {name} and step {other}: values count from min in steps, so whole numbers are not allowed; use min: 0 or a step that divides min',
        severity: 'warning'
    },
    'SUI-STATE-PAINT': {
        template: 'Property "{name}" at {path} names the paint "{key}", which the paints of its drawing do not define; a fill of nothing is transparent'
    },
    'SUI-STATE-TOKEN': { template: 'Property "{name}" at {path} names the token {token}, which is not in the theme' },
    'SUI-STATE-LABEL': {
        template: 'Interactive shape "{component}" at {path} has no {name}, so keyboard and screen reader users cannot name it',
        severity: 'warning'
    },
    'SUI-STATE-CONNECT': { template: 'Connector at {path} cannot join by {name}: {reason}' },
    'SUI-STATE-ARRANGE': {
        template: 'Shape at {path} is draggable, but its group arranges its children, so it stays where the arrangement puts it',
        severity: 'warning'
    },
    'SUI-LINK-ROW': { template: 'Reference {target} at {path} uses $row outside a row template' },
    'SUI-LINK-MISSING': {
        template: 'Link target {target} at {path} does not exist, or is content or a runtime property its component does not expose'
    },
    'SUI-LINK-TARGET': {
        template: 'Link "{key}" at {path} has target {target}; it must start with $.data or $row, be $.runtime.sync, $.runtime.requests, $.theme.active.theme, mode, brand or motion, or $.locale, or be a node reference (#name.path or .path)'
    },
    'SUI-LINK-SETTING': {
        template: 'Link "{key}" at {path} reads {target}, which "{component}" does not write: a link reaches $.data, or what a component writes as it is used (its value, selection, open state); set another node\'s settings with logic'
    },
    'SUI-LINK-SERVER': {
        template: 'Link "{key}" at {path} has target {target}; $.server is server-only and never reaches the browser'
    },
    'SUI-LINK-CYCLE': { template: 'Link at {path} loops back through {target}' },
    'SUI-ON-EVENT': { template: 'Component "{component}" at {path} has no event "{event}"' },
    'SUI-ON-COMMAND': { template: 'Component "{component}" at {path} has no command "{command}"' },
    'SUI-ON-KEY': { template: 'Key binding "{event}" at {path} is not a key chord: {reason}' },
    'SUI-ON-VALUE': { template: 'The value of command "{command}" at {path} is not a key of "{name}"' },
    'SUI-ON-TEMPLATE': { template: 'The value of command "{command}" at {path} holds a template, which an "on" entry writes as its text: compute the value in a rule' },
    'SUI-ON-NEED': { template: 'Command "{command}" at {path} needs {name}' },
    'SUI-ON-SHAPE':{ template: '"on" entry at {path} must be one command object or a list of them' },
    'SUI-ON-TARGET': { template: 'Target {target} of "{event}" at {path} does not resolve{reason}' },
    'SUI-ON-LINKED': {
        template: 'Command "{command}" of "{event}" at {path} writes {target}, which the link "{key}" of the same node already saves; remove the command, or the two writes undo each other'
    },
    'SUI-THEME-NAME': { template: 'Token name "{name}" at {path} must be lower-case letters and digits' },
    'SUI-THEME-REF': { template: 'Token at {path} has the reference {target}, which is not allowed: {name}' },
    'SUI-THEME-VALUE': { template: 'Token value at {path} is not a valid "{name}" value' },
    'SUI-THEME-TOKEN': { template: 'Token path {path} is not in the default tree or the component tokens' },
    'SUI-THEME-LAYER': {
        template: 'Token "{name}" at {path} is a primitive token; node "{component}" at {other} may override semantic and component tokens only'
    },
    'SUI-THEME-OVERLAY': { template: 'Theme overlay "{name}" of kind "{other}" at {path} is not allowed: {key}' },
    'SUI-THEME-FACET': { template: 'Theme "{name}" at {path} is not allowed: {reason}' },
    'SUI-THEME-PRESENTATION': { template: 'Presentation default of "{name}" at {path} is not allowed: {reason}' },
    'SUI-THEME-CONTRAST': {
        template: 'Contrast between {token} and {other} is {actual}:1, below {limit}:1',
        severity: 'warning'
    },
    'SUI-THEME-FIXED': {
        template: 'Node "{component}" at {path} sets {token} to a fixed colour while {other} follows the theme, so in the light or the dark mode one of them changes and the other does not; give {other} a fixed colour too, or reference tokens for both',
        severity: 'warning'
    },
    'SUI-THEME-INHERITED': {
        template: 'Node "{component}" at {path} sets {token} while the theme still gives {other}; the lowest contrast with the text is {actual}:1 in the "{name}" mode, below {limit}:1, where a soft fill, a hover, a menu or a tooltip inside the node draws one on the other. Set those colours on the node too',
        severity: 'warning'
    },
    'SUI-LOCALE-CONTENT': { template: 'Overlay "{locale}" sets non-content property "{name}" at {path}' },
    'SUI-LOCALE-PATH': { template: 'Overlay "{locale}" has a path that does not exist: {path}' },
    'SUI-LAYOUT-SHAPE': { template: 'The layout or placement at {path} is not an object' },
    'SUI-LAYOUT-TYPE': { template: 'The layout at {path} has an unknown or missing type; the types are {other}' },
    'SUI-LAYOUT-SETTING': { template: 'Unknown layout setting "{name}" at {path}: {reason}' },
    'SUI-LAYOUT-VALUE': { template: 'Layout setting "{name}" at {path} has a value that is not allowed; it takes {reason}' },
    'SUI-LAYOUT-UNSUPPORTED': {
        template: 'Component "{component}" at {path} does not support a layout; it arranges its own children. Remove the layout, or put the children in a panel with that layout'
    },
    'SUI-LAYOUT-FIELD': {
        template: 'Placement field "{name}" at {path} does not fit the layout or placement shape of the parent; {reason}'
    },
    'SUI-LAYOUT-PLACEMENT': { template: 'Placement field "{name}" at {path} has a value that is not allowed; it takes {reason}' },
    'SUI-LAYOUT-REQUIRED': { template: 'Placement field "{name}" is required at {path}' },
    'SUI-LAYOUT-PARENT': {
        template: 'Placement at {path} sits under "{name}" at {other}, which has neither a layout nor a placement shape'
    },
    'SUI-LAYOUT-ROOT': { template: 'The root node at {path} has a placement but no parent' },
    'SUI-LOCALE-MORE': {
        template: 'Language "{locale}" has {actual} more untranslated content paths; {limit} are listed',
        severity: 'warning'
    },
    'SUI-LOCALE-UNKNOWN': { template: 'No overlay for language "{locale}"' },
    'SUI-LOCALE-LINKED': { template: 'Overlay "{locale}" sets linked property "{name}" at {path}' },
    'SUI-LOCALE-MISSING': { template: 'Language "{locale}" does not translate {path}', severity: 'warning' },
    'SUI-LOCALE-FIELDS': { template: 'Overlay "{locale}" at {path} {reason}' },
    'SUI-LOCALE-BASE': { template: 'Overlay "{locale}" is in the app\'s default language at {path}' },
    'SUI-BUILD-SHAPE': { template: 'Invalid shape file {file}: {name}' },
    'SUI-BUILD-EXPOSES': { template: 'Exposed path "{key}" in {file} {name}' },
    'SUI-BUILD-NAME': { template: 'Name "{name}" in {file} is not allowed' },
    'SUI-BUILD-KEY': { template: 'Unknown key "{key}" at {path} in {file}' },
    'SUI-BUILD-VALIDATOR': { template: 'Unknown validator "{name}" on property "{key}" in {file}' },
    'SUI-BUILD-KIND': {
        template: 'Property "{name}" in {file} must have kind "content" exactly when its name starts with "_"'
    },
    'SUI-BUILD-DEFAULT': {
        template: 'Default of property "{name}" in {file} does not fit its type, allowed values or validators'
    },
    'SUI-BUILD-PATTERN': {
        template: 'Pattern of property "{name}" in {file} is not a valid expression or is over {limit} characters'
    },
    'SUI-BUILD-SUMMARY': { template: 'Shape {file} needs a one-line "summary" of at most {limit} characters' },
    'SUI-BUILD-CATEGORY': { template: 'Component file {file} needs a "category" from this list: {name}' },
    'SUI-BUILD-PACKAGE': { template: 'Component file {file} has a "package" that is not one of: {name}' },
    'SUI-BUILD-PURPOSES': { template: '"purposes" in {file} {name}: three to eight one-line phrases of at most {limit} characters' },
    'SUI-BUILD-PURPOSE-DUPLICATE': { template: 'Purpose "{key}" of {component} in {file} repeats a purpose of {other}' },
    'SUI-BUILD-FILE': { template: 'File {file} is not inside a component folder' },
    'SUI-BUILD-ROLE': { template: 'File {file} must be named "{name}.<role>" with a known role' },
    'SUI-BUILD-DUPLICATE': { template: 'Component "{component}" is defined by both {file} and {other}' },
    'SUI-BUILD-TIER': { template: 'Component "{component}" in {file} mixes root and composed files' },
    'SUI-BUILD-TIER-SHAPE': {
        template: 'Shape component "{component}" in {file} has a stylesheet or controller but no view; a shape component has only its state file and locale overlays'
    },
    'SUI-BUILD-MISSING': { template: 'Root component "{component}" in {file} needs {name}' },
    'SUI-BUILD-TEMPLATE': { template: 'Template {file} does not compile: {name}' },
    'SUI-BUILD-STYLE': { template: 'Styles in {file} do not compile: {name}' },
    'SUI-BUILD-CONTROLLER': { template: 'Controller {file} is not valid: {name}' },
    'SUI-BUILD-IO': { template: 'File {file} could not be read: {name}' },
    'SUI-BUILD-GROUP': {
        template: 'Component "{component}" in {file} must sit in an atoms, molecules or composites folder'
    },
    'SUI-BUILD-TOKEN': { template: 'CSS in {file} uses "{token}": {name}' },
    'SUI-BUILD-TOKENGROUP': {
        template:
            'Component "{component}" in {file} needs a "tokenGroup": a lower-case word that is not a default token group'
    },
    'SUI-BUILD-TOKENDEF': { template: 'Component token "{name}" in {file} is not allowed: {other}' },
    'SUI-BUILD-TOKENCONFLICT': {
        template: 'Component token group "{name}" in {file} does not match the same group in {other}'
    },
    'SUI-BUILD-TOKENDESC': { template: 'Semantic token "{name}" needs a one-line description in {file}' },
    'SUI-LOGIC-SHAPE': { template: 'Logic at {path} is not valid: {name}' },
    'SUI-LOGIC-MAIL-BUILD': { template: 'A mail message could not be built: {reason}' },
    'SUI-LOGIC-MAIL-READ': { template: 'A mail message could not be read: {reason}' },
    'SUI-LOGIC-MAIL-SEND': { template: 'A mail message could not be sent: {reason}' },
    'SUI-LOGIC-CRYPTO-SECRET': { template: 'Crypto {name} needs a private or secret key, which the browser is not given; it runs on the server' },
    'SUI-LOGIC-CRYPTO-KEY': { template: 'The {name} key is not valid: {reason}' },
    'SUI-LOGIC-CRYPTO-INPUT': { template: 'The crypto value {name} is not {target}' },
    'SUI-LOGIC-CRYPTO-SIZE': { template: 'The crypto value {name} is {actual} bytes; the limit is {limit}' },
    'SUI-LOGIC-CRYPTO-ALGORITHM': { template: 'Crypto has no {name}; it takes {other}' },
    'SUI-BLUEPRINT-SHAPE': { template: 'Blueprint at {path} is not valid: {name}' },
    'SUI-MODEL-SHAPE': { template: 'Model at {path} is not valid: {name}' },
    'SUI-PATTERN-SHAPE': { template: 'Pattern {file} is not valid at {path}: {reason}' },
    'SUI-PATTERN-PARAM': { template: 'Pattern param "{name}" {reason}' },
    'SUI-MODEL-FIELD': { template: 'Field "{name}" of record "{key}" does not fit its model: {reason}' },
    'SUI-MODEL-REFERENCE': { template: 'Model at {path} names {target}, which the owner has no {other} of', severity: 'warning' },
    'SUI-MODEL-EXTENDS': { template: 'Model at {path} cannot be extended from {target}: {reason}' },
    'SUI-MODEL-SUBSTITUTE': { template: 'Model at {path} overrides fields of its base {target}, so it is not a substitute; base readers see its records only through a lens, and the owner has none from it to its base', severity: 'warning' },
    'SUI-MODEL-SENSITIVE': { template: 'Record "{key}" at {path} holds a value of the sensitive field "{name}"; a dataset\'s records are synced to its readers, so the authority keeps sensitive values in $.server instead' },
    'SUI-MODEL-SOURCE': { template: 'Composed model at {path} cannot use {target}: {reason}' },
    'SUI-MODEL-COMPOSE': { template: 'Field "{name}" of composed record "{key}" could not be computed: {reason}' },
    'SUI-REFERENCE-SHAPE': { template: 'Reference set at {path} is not valid: {reason}' },
    'SUI-REFERENCE-UNIT': { template: 'Unit "{name}" at {path} is not a unit of the unit set {target}' },
    'SUI-LENS-SHAPE': { template: 'Lens at {path} is not valid: {reason}' },
    'SUI-LENS-APPLY': { template: 'Lens step {path} could not be applied to record "{key}": {reason}' },
    'SUI-LENS-SAMPLE': {
        template: 'Lens {name} turns record "{key}" of the dataset {target} into a record its target model refuses: {reason}',
        severity: 'warning'
    },
    'SUI-LENS-REFERENCE': { template: 'Lens at {path} names {target}, which the owner has no {other} of', severity: 'warning' },
    'SUI-PROMPT-SHAPE': { template: 'Prompt at {path} is not valid: {reason}' },
    'SUI-PROMPT-REFERENCE': { template: 'Prompt at {path} names {target}, which the owner has no model of', severity: 'warning' },
    'SUI-BUNDLE-SHAPE': { template: 'Bundle at {path} is not valid: {reason}' },
    'SUI-BUNDLE-PART': { template: 'Bundle at {path} names {target}, which the owner has no part of in {other}' },
    'SUI-BUNDLE-TERMS': { template: 'The pack {name} is offered for {other}; only a free pack can be taken until payments are built' },
    'SUI-VERSION-SHAPE': { template: 'Version at {path} is not valid: {reason}' },
    'SUI-VERSION-LINKED': { template: 'The part {name} links a library release and is read-only; take it again as a copy to edit it' },
    'SUI-VERSION-MERGE': { template: 'The edit and the upstream both changed {path}; the edit is kept', severity: 'warning' },
    'SUI-INSTANCE-STALE': { template: 'The instance holds {target} at {path}, which the app no longer has; {reason}', severity: 'warning' },
    'SUI-MODULE-NODE': { template: 'The logic module names a node or screen at {path} ({target}); a module works on the data it needs only' },
    'SUI-MODULE-NEEDS': { template: 'The logic module reaches {target} at {path}, which is not in its needs; declared: {other}' },
    'SUI-MODULE-PARAM': { template: 'Param "{name}" of the logic module at {path}: {reason}' },
    'SUI-MODULE-ONCE': {
        template: '{command} at {path} runs once per open instance of the app, so two open instances {reason}; a module should write derived values only',
        severity: 'warning'
    },
    'SUI-USES-MISSING': { template: 'The app uses the {target} "{name}" at {path}, and the owner has no such part; nearest names: {other}' },
    'SUI-USES-MODEL': { template: 'The data binding "{name}" at {path} {reason}' },
    'SUI-USES-ASSET': { template: 'The node at {path} places the {target} asset "{name}", which is never placed in an app; place a model asset, or read a texture through the model that names it' },
    'SUI-USES-NEEDS': { template: 'The logic module "{target}" needs the data binding "{name}", and the app binds none at {path}' },
    'SUI-ROUTE-SCREEN': { template: 'navigate at {path} names no screen: {reason}' },
    'SUI-SYNC-SHARED': {
        template: 'The data binding "{name}" at {path} shares the dataset "{target}", which needs Full mode (an app server) to stay in step across apps, and the app runs in {other} mode'
    },
    'SUI-ROUTE-PARAMS': { template: 'The params of navigate at {path} do not fit: {reason}' },
    'SUI-APP-ROOT': { template: 'The app node at {path} is not valid: {reason}' },
    'SUI-LOGIC-COMMAND': { template: 'Unknown logic command "{command}" at {path}' },
    'SUI-LOGIC-PATH': {
        template: 'Path {target} at {path} must be under $.app, $.data, $.work, $.server, $.screens, $.route, $.raised or $.external, be $.theme.active or $.locale (a trigger may also watch $.runtime.view), use only the captures of its trigger, or be a node reference that resolves to one node'
    },
    'SUI-LOGIC-STATE': { template: 'State "{name}" at {path} is not a state of machine "{other}"' },
    'SUI-LOGIC-EXPRESSION': { template: 'Expression at {path} does not compile: {name}' },
    'SUI-LOGIC-GAP': { template: 'Table at {path} has no row for {name}' },
    'SUI-LOGIC-UNREACHABLE': { template: 'Row {path} never wins: the rows above it cover every value it matches', severity: 'warning' },
    'SUI-LOGIC-OVERLAP': { template: 'Table at {path} matches "unique" but its rows overlap at {name}' },
    'SUI-LOGIC-EXAMPLE': { template: 'Example at {path}: the table gives another value for {name}' },
    'SUI-LOGIC-SIZE': {
        template: 'Table at {path} has {actual} values (cells × outputs), more than {limit}, so its cells are worked out on first use and gaps are not checked',
        severity: 'warning'
    },
    'SUI-LOGIC-FUNCTION': { template: 'The value at {path} names the function {name}, which this server does not run, so it fails when it runs', severity: 'warning' },
    'SUI-LOGIC-FUNCTION-FIT': { template: 'Logic at {path} does not fit the function {name}: {reason}' },
    'SUI-LOGIC-CYCLE': { template: 'Logic at {path} feeds itself ({name}), so it would never settle' },
    'SUI-LOGIC-NODE-COMMAND': { template: 'Logic at {path} runs "{command}" on {target}, which {reason}' },
    'SUI-LOGIC-RUNS': { template: 'Logic at {path} must run on the server, not on the client: {reason}' },
    'SUI-LOGIC-TIME': { template: 'Time at {path} is not valid: {reason}' },
    'SUI-LOGIC-CRON': { template: 'Schedule at {path} is not a cron expression: {reason}' },
    'SUI-LOGIC-NOTICE': { template: 'Notice at {path} is not valid: {reason}' },
    'SUI-LOGIC-TEXT-PATH': {
        template: 'Value {target} at {path} is a text template, so it gives the path as text; use a record source (the key record with the path) to read the value there',
        severity: 'warning'
    },
    'SUI-IMAGE-SHAPE': { template: 'Raster image at {path} is not valid: {reason}' },
    'SUI-IMAGE-SIZE': { template: 'Raster image at {path} is {actual} pixels on its longer side; the limit is {limit}, so keep it as stored media' },
    'SUI-IMAGE-BLOCK': { template: 'Block {key} of the raster image at {path} is not valid: {reason}' },
    'SUI-IMAGE-DECODE': { template: 'The picture for {path} could not be decoded: {reason}' },
    'SUI-IMAGE-SVG-PARSE': { template: 'The SVG at {path} is not markup the converter reads: {reason}' },
    'SUI-IMAGE-SVG-LIMIT': { template: 'The SVG at {path} has {actual} {name}; the limit is {limit}' },
    'SUI-IMAGE-SVG-ELEMENT': { template: 'Element {name} at {path} is refused: {reason}' },
    'SUI-IMAGE-SVG-ATTRIBUTE': { template: 'Attribute {name} at {path} is refused: {reason}' },
    'SUI-IMAGE-SVG-DROPPED': { template: '{name} at {path} is dropped: {reason}', severity: 'warning' },
    'SUI-IMAGE-VECTOR': { template: 'Vector image at {path} is not valid: {reason}' },
    'SUI-RIG-BONES': { template: 'Bone {name} of the skin at {path} does not keep to the {other} rig: {reason}' },
    'SUI-RIG-CLIP': { template: 'The clip at {path} keys the bone {name}, which is not a bone of the {other} rig' },
    'SUI-MEDIA-TYPE': { template: 'The upload is not a type that becomes media: {reason}' },
    'SUI-MEDIA-SIZE': { template: 'The upload is {actual} bytes; the limit is {limit}' },
    'SUI-MEDIA-PARSE': { template: 'The {name} container is not valid: {reason}' },
    'SUI-MEDIA-CODEC': { template: 'Track {name} uses the codec {target}, which is not taken without transcoding' },
    'SUI-HTTP-DIRECT-SECRET': {
        template: 'Endpoint "{name}" at {path} is direct, so the browser would call it, and its call reads the secret {key}; secrets stay on the edge: drop direct or the secret'
    },
    'SUI-HTTP-ADDRESS': { template: 'The address cannot be called: {reason}' },
    'SUI-HTTP-REDIRECT': { template: 'The redirect is not followed: {reason}' },
    'SUI-HTTP-STATUS': { template: 'The API answered a status that is not a success' },
    'SUI-HTTP-ANSWER': { template: 'The answer cannot be read: {reason}' },
    'SUI-HTTP-ANSWER-LIST': { template: 'The answer has no list at {path}' },
    'SUI-HTTP-SIZE': { template: 'The answer is larger than {limit} MB' },
    'SUI-HTTP-TIMEOUT': { template: 'The API did not answer within {limit} seconds' },
    'SUI-HTTP-FAILED': { template: 'The call failed: {reason}' },
    'SUI-HTTP-REPLACED': { template: 'The call was replaced by a newer one' },
    'SUI-HTTP-SCOPE': { template: 'The call leaves its connection: {reason}' },
    'SUI-HTTP-UNBOUND': { template: 'The app\'s browser logic does not call the endpoint "{name}" of "{target}", so the edge does not relay it' },
    'SUI-HTTP-PARAM': { template: 'The request has no param "{name}"' },
    'SUI-HTTP-REQUEST': { template: 'The request is not valid: {reason}' },
    'SUI-HTTP-MAP': { template: 'The map is not valid: {reason}' },
    'SUI-HTTP-FEED': { template: 'The feed cannot run: {reason}' },
    'SUI-HTTP-SIGN-IN': { template: 'The connection "{name}" cannot sign in: {reason}' },
    'SUI-HTTP-SIGN-IN-REFUSED': { template: 'The provider refused the sign-in: {reason}' },
    'SUI-HTTP-UNKNOWN': { template: 'There is no {target} "{name}"' },
    'SUI-HTTP-MISSING': { template: 'There is no such {target}' },
    'SUI-HTTP-MANAGE': { template: "Only the workspace's admins manage its connections: {reason}" },
    'SUI-HTTP-OFF': { template: 'This organisation has turned connections off' },
    'SUI-HTTP-NODE': { template: 'This node cannot {reason}' },
    'SUI-HTTP-CONNECTION': { template: 'The connection is not valid: {reason}' },
    'SUI-HTTP-ENDPOINT': { template: 'The endpoint is not valid: {reason}' },
    'SUI-HTTP-HOOK': { template: 'The hook is not valid: {reason}' },
    'SUI-HTTP-COUNT': { template: 'A connection has at most {limit} {name}' },
    'SUI-HTTP-LEAVE': { template: 'The answer of "{name}" cannot send the person on: {reason}' },
    'SUI-HTTP-FORM': { template: 'The form is not valid: {reason}' },
    'SUI-RUN-RATE': { template: 'The app reached its limit of {limit} {name} a minute; try again in a moment' },
    'SUI-MAIL-REQUEST': { template: 'The mail request is not valid: {reason}' },
    'SUI-MAIL-RECIPIENT': { template: "The edge mails only the verified addresses of the workspace's members" },
    'SUI-MAIL-SEND': { template: 'The message was not sent' },
    'SUI-ASK-REQUEST': { template: 'The ask request is not valid: {reason}' },
    'SUI-ASK-PROMPT': { template: 'The prompt "{name}" cannot be asked: {reason}' },
    'SUI-ASK-MODEL': { template: 'The model "{name}" cannot be the answer: {reason}' },
    'SUI-ASK-BUDGET': { template: 'The model budget of whoever pays for the app is spent' },
    'SUI-ASK-FAILED': { template: 'The model did not answer' },
    'SUI-ASK-ANSWER': { template: "The model's answer does not fit: {reason}" },
    'SUI-RENDER-REQUEST': { template: 'The pdf request is not valid: {reason}' },
    'SUI-RENDER-FAILED': { template: 'The PDF could not be printed: {reason}' },
    'SUI-RENDER-KEEP': { template: 'The PDF was not kept: {reason}' },
    'SUI-MEDIA-FILE': { template: 'The stored file cannot be used: {reason}' },
    'SUI-HISTORY-REQUEST': { template: 'The history request is not valid: {reason}' },
    'SUI-HISTORY-DATA': { template: 'The binding "{name}" has no history apps read: {reason}' },
    'SUI-MEDIA-SEGMENT': { template: 'A {name} segment is {actual} bytes; the limit is {limit}' },
    'SUI-MEDIA-SHAPE': { template: 'Media record at {path} is not valid: {reason}' },
    'SUI-RUN-UNRESPONSIVE': { template: 'The preview did not answer the heartbeat' },
    'SUI-RUN-ON-SHAPE': { template: 'The "{event}" entry at {path} is not a command or a list of commands' },
    'SUI-RUN-ON-COMMAND': { template: 'Command "{command}" for event "{event}" failed at {path}: {reason}' },
    'SUI-RUN-ON-TARGET': { template: 'Target "{target}" of event "{event}" does not resolve at {path}' },
    'SUI-RUN-ICON': { template: 'Icon "{name}" at {path} is in neither the core set nor the icons of the app' },
    'SUI-RUN-BINDING': { template: 'Binding or controller of "{component}" failed at {path}' },
    'SUI-RUN-WRITE': { template: 'The runtime did not apply the write to {path}' },
    'SUI-RUN-DRAW': { template: 'Shape at {path} cannot be drawn as written: {reason}' },
    'SUI-RUN-CAP': {
        template: 'The {component} at {path} has {actual} records, more than the {limit} the {name} renderer draws; only the first {limit} are drawn'
    },
    'SUI-RUN-FILE': { template: 'The {component} at {path} cannot use its file: {reason}' },
    'SUI-PACKAGE-LOAD': { template: 'The {component} at {path} is in the runtime package {name}, which did not load' },
    'SUI-RUN-3D': { template: 'The {component} at {path} cannot draw in 3D: {reason}' },
    'SUI-RUN-CLIPPED': {
        template: 'Rows of "{component}" at {path} are {limit}px tall but a row needs {actual}px, so its content is cut off; set rowHeight, or the recordlist.row token in the node theme',
        severity: 'warning'
    }
} as const satisfies Record<string, CatalogEntry>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

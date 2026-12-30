import type { PresentationDefaults } from '../theme/presentation.js';
import type { Archetype } from '../archetype/archetypes.js';
import type { RigFamilyName } from '../shape/rigs.js';
import type { ExposedPath } from '../convention/composed.js';
import type { AppIcon } from '../icons/appIcons.js';
import type { LogicDocument } from '../logic/types.js';
import type { ComponentCategory } from '../shape/categories.js';
import type { ValidatorOptions } from '../shape/types.js';
import type { OverlayKind } from '../theme/overlays/types.js';
import type { FacetKind } from '../theme/facets.js';
import type { JsonObject, JsonValue, Node } from '../types.js';

/** The roots of the owner tree that hold build-time parts and the owner's data, each keyed by part name */
export const PART_KINDS = ['apps', 'themes', 'logic', 'models', 'references', 'lenses', 'data', 'components', 'patterns', 'assets', 'bundles', 'prompts'] as const;

export type PartKind = (typeof PART_KINDS)[number];

/** A part of the owner named by its kind and name; the storing adapter adds the immutable `id` */
export interface PartRef {
    kind: PartKind;
    name: string;
}

/** The types a model field, a logic module param or a screen param can have: a subset of `PROPERTY_TYPES` */
export const FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'any', 'url'] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

/** A typed value declaration, as a component property is typed: a model field, a module param or a screen param */
export interface FieldDeclaration {
    type: FieldType;
    default?: JsonValue;
    /** Meaningful when there is no default */
    required?: boolean;
    /** The library's closed validator set */
    validators?: ValidatorOptions;
    /**
     * A model's string field only: a server with embeddings makes the field of each record searchable by meaning, which
     * the `similar` server call answers; other servers ignore it
     */
    embed?: boolean;
}

export type ParamDeclaration = FieldDeclaration;

/**
 * An app name binds an owner dataset. With `each`, the dataset is a family: the binding shows one member dataset
 * (`<dataset>--<id>`), the one whose id the state path `each` holds, opened at run time with the family's model and its
 * own readers (docs/design/stateui-hard-ip-gaps.md, G1); empty while the path holds no id
 */
export interface DatasetBinding {
    dataset: string;
    each?: string;
    /**
     * A family only: `<binding>.<field>`, the field of the record with the member's id in another bound dataset that lists
     * the parties who read the member. Fixed when the member is made; without it the member is read as the family is
     */
    readers?: string;
}

/** An app name holds each person's own records of a model */
export interface PersonBinding {
    model: string;
    scope: 'person';
}

/**
 * An app name holds the records of a composed model, computed when the app is read from the datasets of its sources
 * (each the owner's own), never stored and read only
 */
export interface ComposedBinding {
    model: string;
    scope: 'composed';
}

export type DataBinding = DatasetBinding | PersonBinding | ComposedBinding;

/** One owner logic module an app uses, with the values of its params */
export interface ModuleUse {
    params?: JsonObject;
}

/** The owner parts an app uses; owner paths appear only here */
export interface BlueprintUses {
    /** The themes the app offers; the first is the default */
    themes?: string[];
    /** Binding name (`$.data.{name}`) to dataset or person model */
    data?: Record<string, DataBinding>;
    /** Module name to its param values */
    logic?: Record<string, ModuleUse>;
    /** Alias (`$.external.{alias}`) to what this app's logic reads from outside it, read only: another app's state, or another owner's dataset */
    external?: Record<string, ExternalUse>;
}

/**
 * A path of another app's state an app reads: the person's own state of that app (`app` is its id), from `path`
 * down. It shows at `$.external.{alias}`, read only and never stored, and the app's logic runs on its changes
 */
export interface ExternalAppUse {
    app: string;
    path: string;
}

/**
 * A dataset another owner shared with this app's owner, read only: `owner` is the id of the workspace that has it,
 * `dataset` its name. Its records show at `$.external.{alias}` as a record map while the share holds
 */
export interface ExternalDataUse {
    owner: string;
    dataset: string;
}

/** What an app reads from outside it */
export type ExternalUse = ExternalAppUse | ExternalDataUse;

/** One screen: a root node the app node lays out (its `placement` places it in the app's `layout`) */
export interface BlueprintScreen {
    title?: string;
    params?: Record<string, ParamDeclaration>;
    root: Node;
    /** Overlays of the screen's content by language code, relative to the screen's root */
    locales?: Record<string, JsonObject>;
}

/** An app definition: its own nodes and logic plus references to the owner's parts */
export interface AppBlueprint {
    title?: string;
    /** What the app is built as (`ARCHETYPES`); `app` when absent */
    archetype?: Archetype;
    uses?: BlueprintUses;
    /** The screen shown first, a key of `screens`; absent exactly when the app has no screens */
    start?: string;
    /** The app node (`{ "component": "app" }`): the layout of the visible screens, the document title and the toasts */
    app: Node;
    /** The app's screens; none while the app is being made or after its last screen was deleted */
    screens: Record<string, BlueprintScreen>;
    /** The app's own units, which may touch its screens */
    logic?: LogicDocument;
    /** The language the app's own texts are written in (`LANGUAGE_CODE`); `en` at run time when absent */
    locale?: string;
    /** Overlays of the app node's content by language code, relative to the app node; never one in `locale` */
    locales?: Record<string, JsonObject>;
    /** State paths whose changes reach everyone using the app but are never stored (a pointer, presence); `*` matches one segment */
    ephemeral?: string[];
}

/** One named overlay of a theme part */
export interface ThemePartOverlay {
    kind: OverlayKind;
    /** Sparse tokens within the groups `KIND_GROUPS` allows for the kind */
    tokens: JsonObject;
}

/**
 * A named theme: base tokens and overlays by name. A facet (`facet` set) holds one group of tokens (`FACET_GROUPS`) and
 * is never listed in an app's themes; a theme may name one facet of each kind in `facets`, applied under its own tokens
 */
export interface ThemePart {
    facet?: FacetKind;
    facets?: Partial<Record<FacetKind, string>>;
    tokens: JsonObject;
    overlays?: Record<string, ThemePartOverlay>;
    /** The presentation defaults of a presentation facet or a theme (docs/design/theme-presentation.md) */
    shared?: PresentationDefaults['shared'];
    components?: PresentationDefaults['components'];
    narrow?: PresentationDefaults;
}

/** A dataset a module needs, by the model its records follow */
export interface ModuleNeed {
    model: string;
}

/** Reusable logic over data: it names no node, declares the data it needs and the params it takes */
export interface LogicModule extends LogicDocument {
    needs: Record<string, ModuleNeed>;
    params: Record<string, ParamDeclaration>;
}

/** The types a model field can have: `FIELD_TYPES` and the model's own (see `ModelField`) */
export const MODEL_FIELD_TYPES = [...FIELD_TYPES, 'date', 'dateTime', 'reference', 'code', 'quantity'] as const;

export type ModelFieldType = (typeof MODEL_FIELD_TYPES)[number];

/**
 * One field of a model. Besides the typed declaration of `FIELD_TYPES`: `date` (`YYYY-MM-DD`), `dateTime` (ISO 8601
 * with a time zone), `reference` (the key of a record of `model`), `code` (a code of the reference set `reference`)
 * and `quantity` (`{ value, unit, uncertainty? }`, the unit a code of the unit set `units`). A target (`model`,
 * `reference`, `units`, and a model's `roleOf`, `relates` and `classifies` ends) may be a template param `{name}`,
 * filled when a template model is taken (`fillModelParams`)
 */
export interface ModelField {
    type: ModelFieldType;
    label?: string;
    description?: string;
    default?: JsonValue;
    /** Meaningful when there is no default */
    required?: boolean;
    /** The library's closed validator set; only for `FIELD_TYPES` */
    validators?: ValidatorOptions;
    /** A string field only: searchable by meaning on a server with embeddings */
    embed?: boolean;
    /** `reference` only: the model whose records the value names, a part reference */
    model?: string;
    /** `code` only: the reference set whose codes the value takes, a part reference */
    reference?: string;
    /** `quantity` only: the unit set (a reference with a `dimension`) whose codes the unit takes */
    units?: string;
    /** The authority keeps the value in `$.server`: it never syncs to devices, is never logged and is never embedded */
    sensitive?: boolean;
    /**
     * The authority sets the value when a record is added and refuses any other: `actor` the party of the person who adds
     * it (a reference or string field), `now` the time (a dateTime or string field). A change never alters it
     */
    stamp?: 'actor' | 'now';
    /** A composed model's field only: the value picked from a source, `<source>.<field path>` */
    from?: string;
    /** A composed model's field only: an `@punyts/expression` over the sources (`$.order.price * $.order.quantity`) */
    expression?: string;
}

/** One subtype of a model: a record that names it in `subtype` also has its fields */
export interface ModelSubtype {
    summary?: string;
    fields: Record<string, ModelField>;
}

/** A relationship model's two ends, each a part reference to a model (often a role model) */
export interface ModelRelates {
    from: string;
    to: string;
}

/** A classification model: records that give a record of `of` a code of the reference set `by`, for a time */
export interface ModelClassifies {
    of: string;
    by: string;
}

/**
 * One source of a composed model: the records of `dataset`, which follow `model`. Every source but the first joins an
 * earlier one along a reference field (`join: "order.customer"`): the record whose key the field holds
 */
export interface ComposedSource {
    model: string;
    dataset: string;
    join?: string;
}

/**
 * The structure of records. A plain model is an entity; at most one of `roleOf`, `relates` and `classifies` makes it a
 * record of its own about other records, with implied fields (`modelFields`): a role (`player`, `fromDate`,
 * `thruDate`), a relationship (`from`, `to`, `fromDate`, `thruDate`) or a dated classification (`subject`, `code`,
 * `fromDate`, `thruDate`)
 */
export interface ModelPart {
    summary?: string;
    purposes?: string[];
    /** Where the model is meant to be used: codes of organisation forms, fields and jurisdictions (`any` for every one) */
    fits?: ModelFits;
    roleOf?: string;
    relates?: ModelRelates;
    classifies?: ModelClassifies;
    fields: Record<string, ModelField>;
    subtypes?: Record<string, ModelSubtype>;
    /**
     * The base model, a part reference with an optional range: the model is the base's definition with `fields` and
     * `subtypes` added or overriding the base's of the same name (`extendedModel`). It is a model of its own: its
     * records are not the base's
     */
    extends?: string;
    /**
     * A read-only model computed from its sources by name, in order (the first is the root, one record per root record);
     * each field has `from` or `expression`. Its records are computed on read, never stored (`composeRecords`)
     */
    composes?: Record<string, ComposedSource>;
    /** Fields whose values stay on the device: a server never stores or syncs them (a person's persona in use) */
    '@local'?: string[];
    '@version'?: PartVersion;
}

/** A model's `fits`: codes per dimension */
export interface ModelFits {
    form?: string[];
    field?: string[];
    jurisdiction?: string[];
}

/**
 * A bundle: a subject's parts named together, by kind (`{ models: ['business.order.order'], patterns: [...] }`). It holds
 * no part's content and never names a bundle; every name is a part of that kind the owner has
 */
export interface BundlePart {
    title: string;
    summary: string;
    sources: string[];
    fits?: ModelFits;
    parts: Partial<Record<Exclude<PartKind, 'bundles'>, string[]>>;
    /** The terms a taker gets the parts on: a bundle with terms is a pack (docs/design/packs.md) */
    terms?: BundleTerms;
    '@version'?: PartVersion;
}

/** How a pack is offered: only `free` can be taken until payments are built */
export const PACK_LICENCES = ['free', 'sale', 'lease'] as const;
export type PackLicence = (typeof PACK_LICENCES)[number];

/** A pack's price: an amount in the currency's minor unit (cents), and for a lease the period it pays for */
export interface PackPrice {
    amount: number;
    /** ISO 4217, such as `USD` */
    currency: string;
    /** A lease only */
    period?: 'month' | 'year';
}

/** A pack's terms: its licence, the attribution its sources ask for, and for a sale or a lease its price */
export interface BundleTerms {
    licence: PackLicence;
    credit?: string;
    price?: PackPrice;
}

/** The types of an asset: each is drawn or read differently, so the list is closed (docs/design/assets.md) */
export const ASSET_TYPES = ['icon', 'shape', 'prop', 'image', 'clip', 'model', 'texture', 'source'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

/** What every asset has: its type, where it sits in the taxonomy, and what a search finds it by */
interface AssetCommon {
    /** A dotted taxonomy code under one of `ASSET_TAXONOMY_ROOTS` (`diagrams.bpmn.activities`) */
    taxonomy: string;
    title?: string;
    summary?: string;
    tags?: string[];
    purposes?: string[];
    '@version'?: PartVersion;
}

/**
 * An icon asset: its outline paths in a 24×24 view box and a filled variant when it has one. A node names it by the
 * asset's name, as it names any icon; the owner's icon assets win over the icons org's
 */
export interface IconAsset extends AssetCommon {
    type: 'icon';
    outline: AppIcon['outline'];
    filled?: AppIcon['filled'];
}

/**
 * A drawn asset: a 2D shape (a `drawGroup` tree) or a 3D prop or figure (a `group3d` tree), placed as a node whose
 * `component` is the asset's name, which expands as a composed component does
 */
export interface DrawnAsset extends AssetCommon {
    type: 'shape' | 'prop';
    tree: Node;
    exposes: ExposedPath[];
    /** A figure's rig family, whose bones its skins keep to (docs/design/scene-org.md) */
    rig?: RigFamilyName;
    /** A prop's named points where a figure or another prop meets it, in metres (docs/design/scene-org.md) */
    sockets?: Record<string, { at: [number, number, number]; facing?: [number, number, number] }>;
}

/**
 * A recorded asset: an image (one record `image` of `universal.media.image`) or a family's animation clips, records of
 * a model. An app reads it at `$.runtime.assets.<name>`, as `"<-raster": "$.runtime.assets.<name>.records.image"`
 */
export interface RecordsAsset extends AssetCommon {
    type: 'image' | 'clip';
    model: string;
    records: Record<string, JsonObject>;
}

/**
 * A model asset: a GLB file kept as sent (a media record of `model/gltf-binary`) and the texture assets of the same
 * owner its images name (`images[i].uri` to a texture asset's name). A node places it by name; assembly expands it to a
 * `model` node that reads `$.runtime.assets.<name>.file` (docs/design/magnetic-market.md)
 */
export interface ModelAsset extends AssetCommon {
    type: 'model';
    file: JsonObject;
    textures?: Record<string, string>;
    /** The model's size along x, y and z, in metres */
    bounds?: [number, number, number];
    /** The names of the animation clips the GLB holds */
    clips?: string[];
    /**
     * The model's physics colliders (from Unity's), kept as data for games: in metres on glTF axes, relative to the
     * model's root. Nothing draws them
     */
    colliders?: ModelCollider[];
    /** Where the file came from (a pack and its version) */
    source?: string;
}

/** One collider of a model asset; `trigger` marks a collider that only reports contact */
export type ModelCollider =
    | { shape: 'box'; center: [number, number, number]; size: [number, number, number]; rotation: [number, number, number, number]; trigger?: true }
    | { shape: 'sphere'; center: [number, number, number]; radius: number; trigger?: true }
    | { shape: 'capsule'; center: [number, number, number]; radius: number; height: number; axis: 'x' | 'y' | 'z'; rotation: [number, number, number, number]; trigger?: true }
    | { shape: 'convex'; points: [number, number, number][]; triangles: number[]; rotation?: [number, number, number, number]; trigger?: true }
    | { shape: 'mesh'; mesh: string; trigger?: true };

/** A texture asset: a PNG or JPEG kept as sent (a media record with `width` and `height`), read by the models that name it */
export interface TextureAsset extends AssetCommon {
    type: 'texture';
    file: JsonObject;
}

/**
 * A source asset: an original file of a pack (an FBX, a material, a prefab, a scene, a script) kept byte for byte so the
 * pack can be converted again. It is never placed in an app: assembly leaves it out, and a node naming it is
 * `SUI-USES-ASSET`
 */
export interface SourceAsset extends AssetCommon {
    type: 'source';
    /** A media record of any type, `application/octet-stream` included */
    file: JsonObject;
    /** The file's path in the original package (`Assets/Synty/PolygonDarkFantasy/Scenes/Demo_Crypt_01.unity`) */
    path: string;
    /** The file's extension in lower case (`fbx`, `mat`, `prefab`, `unity`) */
    format: string;
    /** The pack and edition it came from */
    source?: string;
}

/** An asset part (`assets`): content an app draws or reads, with no behaviour of its own */
export type AssetPart = IconAsset | DrawnAsset | RecordsAsset | ModelAsset | TextureAsset | SourceAsset;

/** One value of a reference set, keyed by its code */
export interface ReferenceValue {
    label: string;
    description?: string;
    /** The code of the value above it in the set, for a hierarchy (taxa, account trees) */
    parent?: string;
    /** A unit's symbol, such as `kg` */
    symbol?: string;
    /** A unit only: the dimension's base unit is `value * factor + offset` */
    factor?: number;
    offset?: number;
}

/**
 * Classification and type values shared across apps: status types, currencies, taxa, or, with a `dimension`, the
 * units of one dimension (each with a `factor` to the base unit)
 */
export interface ReferencePart {
    summary?: string;
    purposes?: string[];
    dimension?: string;
    values: Record<string, ReferenceValue>;
    '@version'?: PartVersion;
}

/** How strong a model a prompt asks for; the host maps each to one of its models (no provider names in apps) */
export const PROMPT_MODELS = ['fast', 'balanced', 'strong'] as const;

export type PromptModel = (typeof PROMPT_MODELS)[number];

/**
 * A prompt the server-lane `ask` effect sends to a model: its instructions, the model of the answer (a model part whose
 * fields the answer must fit) and how strong a model it needs. The input comes from the effect's request
 */
export interface PromptPart {
    summary?: string;
    purposes?: string[];
    /** What the model is told to do with the input, in plain words */
    instructions: string;
    /** The model part the answer is a record of; a request may name another */
    answer?: string;
    /** Default `fast` */
    model?: PromptModel;
    '@version'?: PartVersion;
}

/** The closed operations of a lens */
export const LENS_OPERATIONS = ['rename', 'move', 'add', 'remove', 'wrap', 'unwrap', 'convert', 'compute'] as const;

export type LensOperationName = (typeof LENS_OPERATIONS)[number];

/**
 * One step of a lens over a record. Fields are dotted paths of key names (`address.city`). `rename` changes a key in its
 * place; `move` takes a value to another path; `add` sets a default where there is no value; `remove` drops a field;
 * `wrap` gathers keys of one object into an object at `into`; `unwrap` lifts an object's keys into its parent in its
 * place; `convert` changes the unit of a quantity (or a number given in `from`) with the unit set `units`; `compute`
 * writes the result of an `@punyts/expression` over the record (`$.price * $.quantity`)
 */
export type LensOperation =
    | { op: 'rename'; field: string; to: string }
    | { op: 'move'; from: string; to: string }
    | { op: 'add'; field: string; default: JsonValue }
    | { op: 'remove'; field: string }
    | { op: 'wrap'; fields: string[]; into: string }
    | { op: 'unwrap'; field: string }
    | { op: 'convert'; field: string; units: string; to: string; from?: string }
    | { op: 'compute'; field: string; expression: string };

/** A mapping of records of the model `from` to records of the model `to` */
export interface LensPart {
    summary?: string;
    purposes?: string[];
    from: string;
    to: string;
    /** The steps by step name (a key name such as `renameCity`), applied in the order written */
    operations: Record<string, LensOperation>;
    '@version'?: PartVersion;
}

/**
 * A part's last release, kept at `@version` of its body. `hash` names the released content (`partHash`), `revision` is
 * the revision of the part's namespace that held it, whose body (without `@version`) the next release diffs against;
 * `base` is what a derived part was taken from (`<reference>@<exact version>`) and is part of the identity
 */
export interface PartVersion {
    version: string;
    hash: string;
    base?: string;
    revision: number;
}

/** The owner's records, keyed by record key, optionally following a model */
export interface DatasetPart {
    model?: string;
    /**
     * Keeps a change log of the records: who added, changed or deleted which record and field, and when, never values
     * (docs/design/stateui-hard-ip-gaps.md, G8)
     */
    audit?: boolean;
    records: Record<string, JsonObject>;
}

/** An owner's composed component: a node tree, its exposed paths and the search keys */
export interface ComposedPart {
    tree: Node;
    exposes: ExposedPath[];
    /** Where a screen's content and the menu go, when the component frames screens (docs/design/framed-screens.md) */
    frame?: ComposedFrame;
    /** The paths of look values the tree means as node values; its other look values are suggestions below the theme (docs/design/theme-presentation.md) */
    fixed?: string[];
    summary?: string;
    category?: ComponentCategory;
    purposes?: string[];
    /** A figure's rig family, whose bones its skins keep to (docs/design/scene-org.md) */
    rig?: RigFamilyName;
    /** A 3D prop's named points where a figure or another prop meets it, in metres (docs/design/scene-org.md) */
    sockets?: Record<string, { at: [number, number, number]; facing?: [number, number, number] }>;
    /** The one app of the owner that may use it (docs/design/components-view.md); absent, every app of the owner may */
    app?: string;
}

/** A place in a pattern where content goes */
export interface PatternSlot {
    path: string;
    description: string;
}

/** The kinds of pattern: a screen (an app is its screens; there is no shell to pattern) */
export const PATTERN_KINDS = ['screen'] as const;

export type PatternKind = (typeof PATTERN_KINDS)[number];

/**
 * The types of a pattern param. `path` is a state path string, such as `$.data.products`. `field` is a field name of
 * the model of the dataset the `path` param its `of` names binds; `fields` an ordered list of them; `codes` an
 * ordered list of the codes of the code field the `field` param its `of` names. `choice` is the name of one of its
 * `options`, each a set of node values written at their paths (a header drawn plain, as a band or as a display title)
 */
export const PATTERN_PARAM_TYPES = ['string', 'number', 'boolean', 'path', 'field', 'fields', 'codes', 'choice'] as const;

export type PatternParamType = (typeof PATTERN_PARAM_TYPES)[number];

/**
 * What a `field` param left out takes from the model: its label field (`name`, `title`, `number` or the first
 * required text), a second text field, its first date, its second date, its status (the first code field) or its first
 * number
 */
export const PATTERN_FIELD_PICKS = ['label', 'text', 'date', 'end', 'code', 'number', 'parent'] as const;

export type PatternFieldPick = (typeof PATTERN_FIELD_PICKS)[number];

/** A value a pattern takes, written at its paths */
export interface PatternParam {
    type: PatternParamType;
    default?: JsonValue;
    required?: boolean;
    paths: string[];
    description: string;
    /** `field` and `fields`: the `path` param whose dataset's model holds the fields; `codes`: the `field` param of the code field */
    of?: string;
    /** `field`: what it takes from the model when it is left out */
    pick?: PatternFieldPick;
    /** `field`: more paths, where the value is written as the row link `$row.<field>` (a card's title in a repeated row) */
    rows?: string[];
    /** `fields`: how many fields it takes from the model when it is left out */
    count?: number;
    /**
     * `fields` and `codes`: the value is written as an object keyed by field name or code, each entry a copy of this
     * object with `{field}`, `{code}` and `{label}` in its texts replaced, and a value `"{options}"` replaced by a code
     * field's codes as `{ code: { _label } }` (left out for any other field); without it the names are written as a list
     */
    each?: JsonObject;
    /** `choice`: option name to the values it writes, tree path to value; its `paths` are empty */
    options?: Record<string, Record<string, JsonValue>>;
}

/** What a pattern reads of a bound dataset's model: its fields in order, each with its type, its label and, for a code field, its codes and their labels in order */
export interface PatternModel {
    fields: Record<string, { type: string; label?: string; required?: boolean; codes?: Record<string, string> }>;
}

/**
 * A named alternative layout of a pattern's tree (docs/design/varied-screens.md): each of its writes is a node's
 * `layout`, `placement` or `orientation` at a path in the tree, replaced whole, or `null` at a node's path, which leaves that node
 * out. It adds, renames and moves no node, so the slots keep their paths
 */
export interface PatternArrangement {
    summary: string;
    purposes: string[];
    writes: Record<string, JsonValue>;
}

/**
 * What makes a shell a frame (docs/design/framed-screens.md): the slot a screen's content goes in, and the slot of the
 * menu that reaches the screens
 */
export interface PatternFrame {
    content: string;
    menu?: string;
}

/**
 * A composed component that frames screens (docs/design/framed-screens.md): `content` is the path in its tree of the
 * children map a screen's content goes in, `menu` the path of the children map of the nav that reaches the screens
 */
export interface ComposedFrame {
    content: string;
    menu?: string;
}

/** A screen pattern (the `*.pattern.json` format); the kind stands in for a category */
export interface PatternPart {
    kind: PatternKind;
    summary: string;
    purposes: string[];
    tree: Node;
    slots: Record<string, PatternSlot>;
    params: Record<string, PatternParam>;
    /** The paths of look values the tree means as node values; its other look values are suggestions below the theme (docs/design/theme-presentation.md) */
    fixed?: string[];
    /** Named alternative layouts of the tree in order; the first is applied when none is named (docs/design/varied-screens.md) */
    arrangements?: Record<string, PatternArrangement>;
    /** A shell's content and menu slots, which make it a frame for every screen of an app (docs/design/framed-screens.md) */
    frame?: PatternFrame;
}

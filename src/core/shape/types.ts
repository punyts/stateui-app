import type { PropertyCondition } from './condition.js';
import type { ComponentCategory, RuntimePackageName } from './categories.js';
import type { ComponentToken } from '../theme/types.js';
import type { JsonValue } from '../types.js';

/**
 * The value types a property can have. `url` is checked by the URL rule, `icon` is an icon name, `node` is a slot
 * and `map` is a keyed map described by `items`
 */
export const PROPERTY_TYPES = [
    'string',
    'number',
    'integer',
    'boolean',
    'array',
    'object',
    'any',
    'url',
    'icon',
    'node',
    'map'
] as const;

export type PropertyType = (typeof PROPERTY_TYPES)[number];

/** Bounds for the `range` and `length` validators; at least one is set */
export interface Bounds {
    min?: number;
    max?: number;
}

/** The value types a field of the `fields` validator can have */
export const OBJECT_FIELD_TYPES = ['number', 'integer', 'string', 'boolean', 'array', 'object'] as const;

export type ObjectFieldType = (typeof OBJECT_FIELD_TYPES)[number];

/** The validators a field of the `fields` validator may carry */
export type FieldValidators = Pick<ValidatorOptions, 'color' | 'pathData' | 'points' | 'vector' | 'fields' | 'media' | 'range' | 'oneOf' | 'token'>;

/** One field of an object checked by the `fields` validator */
export interface ObjectField {
    /**
     * The type of the value, or a list of types it may have (`["number", "string"]`: `transition.duration` is a number
     * of milliseconds or a `motion.duration.*` name). With a list, `values` restricts only a value of a type its
     * entries have, and each validator checks only a value of a type it applies to
     */
    type: ObjectFieldType | ObjectFieldType[];
    /** The allowed values; absent means any value of the type */
    values?: JsonValue[];
    /** True when the object must hold the field; absent means optional */
    required?: boolean;
    /** The validators run on the field's value; absent means none */
    validators?: FieldValidators;
}

/** The options of the `media` validator */
export interface MediaOptions {
    /** The media types the record may have (`image/png`), at least one; any type when absent */
    types?: string[];
}

/** The options of each named validator. The set of names is closed */
export interface ValidatorOptions {
    oneOf?: JsonValue[];
    /** The value is a list whose every entry is one of these values (an empty list passes; add `length` for a minimum) */
    eachOf?: JsonValue[];
    pattern?: string;
    /** The value is itself a regular expression of at most this many characters (1 to `MAX_PATTERN_LENGTH`) that compiles and is safe to run (`isSafePattern`) */
    regex?: number;
    range?: Bounds;
    length?: Bounds;
    /** The value is a colour: hex, `rgb()`, `rgba()`, `hsl()`, `hsla()`, a token reference `{group.name}` or a paint name. The option is `true` */
    color?: true;
    /** The value is SVG path data that parses, with at most `MAX_PATH_DATA_LENGTH` characters and `MAX_PATH_COMMANDS` commands. The option is `true` */
    pathData?: true;
    /** The value, when it is a string, is a reference to a number token (`{material.wood.roughness}`): a number field a theme may set. The option is `true` */
    token?: true;
    /** The value is a list of at most `MAX_POINTS` `[x, y]` pairs of finite numbers. The option is `true` */
    points?: true;
    /** The value is a list of exactly this many (2 or 3) finite numbers */
    vector?: 2 | 3;
    /** The value is an object whose keys are only these fields, each checked by its type, values and validators */
    fields?: Record<string, ObjectField>;
    /**
     * The value is a media record `{ type, codec, size, init?, segments, … }` (docs/design/statenet-media.md, "Every byte
     * is state") whose `type` is one of `types` when they are given; a value that is not an object is left to the other
     * validators
     */
    media?: MediaOptions;
    /**
     * The value is a `mesh` geometry whose `custom` kind holds `vertices` (at most `MAX_EDIT_VERTICES` `[x, y, z]` of
     * finite numbers) and `faces` (at most `MAX_EDIT_FACES` lists of 3 to `MAX_FACE_SIDES` distinct indices into
     * `vertices`); any other kind passes. The option is `true`
     */
    polyMesh?: true;
    /** The value is a map of anchor names to `[x, y]` or `[x, y, angle]` (`anchorsProblem`). The option is `true` */
    anchors?: true;
    /**
     * The value is a vector image (`isVectorImage`): `children`, an object of shape nodes, and an optional `viewBox`.
     * The option is `true`; the `vector` document validator checks the shapes against the catalog
     */
    vectorImage?: true;
    /**
     * The value, when it is an object, is plural forms (`isPluralForms`): keys from `PLURAL_FORMS`, `other` among them,
     * each a text whose placeholders are allowed. The option is `true`; a property with it is a `map` of strings beside
     * `string` (the `text` component's `_text`), and a language overlay gives the forms its own language uses
     */
    pluralForms?: true;
    /**
     * The value, when it is an object, is a skeleton (`isSkin`): `bones`, at most `MAX_SKIN_BONES` by name, each
     * `{ parent?, head: [x, y, z], tail: [x, y, z] }`, every parent a bone of the skin and no cycles. The option is `true`
     */
    skin?: true;
    /**
     * The value, when it is an object, is a pose (`isPose`): at most `MAX_SKIN_BONES` bone names, each `[rx, ry, rz]`
     * in degrees. The option is `true`
     */
    pose?: true;
}

/** A property that is required only while a sibling property holds (or does not hold) a value */
export type RequiredWhen = { property: string; equals: JsonValue } | { property: string; notEquals: JsonValue };

/** One property of a shape */
export interface PropertyShape {
    /** One type, or a list when the property accepts several (`["array", "map"]`) */
    type: PropertyType | PropertyType[];
    /** One plain sentence on what the property changes, for the agents that choose properties by name. Optional here; the component library requires it on every property that is not content */
    description?: string;
    default?: JsonValue;
    required: boolean;
    /** `content` for the `_` properties an overlay may translate; absent otherwise */
    kind?: 'content';
    /** The allowed values; absent means any value of the type */
    values?: JsonValue[];
    validators: ValidatorOptions;
    /**
     * Set when a type is `map`: `"string"` for string values, `"scalar"` for a string, number or boolean each (a filter
     * such as a table's `where`), or the properties each map value (an object) may hold
     */
    items?: 'string' | 'scalar' | Record<string, PropertyShape>;
    /** The property is required only while a sibling property holds (or does not hold) a value */
    requiredWhen?: RequiredWhen;
    /** True when only controllers write the property: it has a default and a node may not set it */
    runtime: boolean;
    /** True when `<sui-node>` writes the property as a host attribute */
    reflect: boolean;
    /**
     * True when a theme's presentation may set the property's default (docs/design/theme-presentation.md): a reflected
     * enum or boolean that is not runtime. A node that leaves it unset shows the value chosen from its ancestors, the
     * theme and its default, and its state holds no default
     */
    themed?: true;
    /** The values of a themed property only a node may choose, never a theme (`titlePosition: hidden`) */
    nodeOnly?: JsonValue[];
    /** A themed property whose value a node sets is the default of the same property in the node's subtree (a form's `titlePosition`) */
    subtree?: true;
    /** True when a `node` property (or a node field of a map item) is a row template, where `$row` is legal */
    row: boolean;
    /** True when the property is a runtime property other nodes may link to by node reference (`#orders.current`) */
    exposed: boolean;
    /** The conditions on the component's other properties under which it reads this one; absent means always */
    appliesWhen?: PropertyCondition[];
    /** The events the component writes the property on as it is used (a drawer's `open` on open and close, a field's `value` on change): an action of the event reads it */
    writtenOn?: string[];
    /** A content property that adds a part of the component (a title, a caption) when it is filled in */
    part?: true;
    /** A content property that names one of the component's own controls or is one of its messages */
    wording?: true;
    /** The component or the page around it writes the property, and logic or a link reads it: it is linked, never typed */
    written?: true;
    /** Set on a `node` property: the components the slot accepts; a node of any other component in it is `SUI-NODE-CHILD`. Absent means any */
    childComponents?: string[];
}

/** A parsed `*.state.json`: defaults, validation rules and the catalog entry of one component */
/**
 * What an event's payload carries (`eventPayloads`), and so what a command may take from it: `box` a box of content
 * ({ x, y, width, height }, itself or as its `box`), `place` a place on a map ({ lat, lng })
 */
export type PayloadKind = 'box' | 'place';

/** The closed list of what an event's payload may carry */
export const PAYLOAD_KINDS: readonly PayloadKind[] = ['box', 'place'];

/**
 * What a command needs to act (`commandNeeds`): a value, the row of a row template, or a value or else the payload of
 * the event that runs it, of one of the `PAYLOAD_KINDS`
 */
export type CommandNeed = 'value' | 'row' | PayloadKind;

/** The closed list of what a command may need */
export const COMMAND_NEEDS: readonly CommandNeed[] = ['value', 'row', ...PAYLOAD_KINDS];

export interface Shape {
    /** One line, at most MAX_SUMMARY_LENGTH characters */
    summary: string;
    /** Own properties and the expanded shared ones (`shared` names, then `hidden`) */
    properties: Record<string, PropertyShape>;
    /** The shared properties the shape declares (`tone`, `size`, ...) in declaration order; `hidden` is always there and not listed */
    shared: string[];
    events: string[];
    commands: string[];
    /**
     * Commands whose `value` must be a key of one of the component's `map` properties (`toastRegion`: `{ show:
     * "messages" }`), so `validateOn` can check a literal value. Absent when the shape declares none
     */
    commandValues?: Record<string, string>;
    /**
     * Commands that do nothing or fail without what they act on: `value` for one that needs a value (a key, a place),
     * `row` for one that needs the row of a row template, sent through `$row` (`table`: `{ delete: "row" }`), and a
     * payload kind (`box`, `place`) for one that takes a value or else that payload from the event that runs it
     * (`viewport`: `{ lookAt: "box" }`). `validateOn` refuses a `value` command with neither `value` nor `from`,
     * a `row` command not aimed at `$row`, and a payload command with neither `value` nor `from` on an event whose
     * component does not say in `eventPayloads` that it carries that kind (`SUI-ON-NEED`). An editor leaves out a
     * `value` or payload command it cannot give a value, and a `row` command outside a row. Absent when the shape
     * declares none
     */
    commandNeeds?: Record<string, CommandNeed>;
    /**
     * Events whose payload carries one of the `PAYLOAD_KINDS` (`treeDiagram`: `{ select: "box" }`), so a command that
     * needs that kind may run on the event without a value. Absent when the shape declares none
     */
    eventPayloads?: Record<string, PayloadKind>;
    /** The components the `children` slot accepts (`accordion`: `disclosure`); a child of any other component is `SUI-NODE-CHILD`. Absent means any */
    childComponents?: string[];
    /** True when the component lays out children, so a node may carry `layout` */
    layout: boolean;
    /**
     * True when the component draws the nodes of its `children` itself, in an arrangement of its own and with no
     * `layout` (a toolbar's row, the panels of tabs). A component with `childComponents` takes children too. Absent
     * when the component takes none of its own
     */
    takesChildren?: boolean;
    /**
     * The placement fields a node under this component may carry, when the component has no `layout` (tabs: `_tab`,
     * `icon`, `badge`). Absent when the component declares none; a shape cannot have both `layout` and `placement`
     */
    placement?: Record<string, PropertyShape>;
    /**
     * The component tokens the shape declares, with the full dotted path (`button.radius`), the group, the type
     * inferred from the default and the default. Absent when the shape declares none
     */
    tokens?: ComponentToken[];
    /** The `tokenGroup` the shape sets; absent when the group is the component name */
    tokenGroup?: string;
    /** The component's category, for search and the category index; absent until the library curates it */
    category?: ComponentCategory;
    /** The runtime package the component's element is built into; absent until the library assigns one */
    package?: RuntimePackageName;
    /** Three to eight one-line phrases of what the component is for, searched first; absent until curated */
    purposes?: string[];
    /** The icon that stands for the component where it is offered, such as the editor's blocks: an icon set name */
    icon?: string;
    /**
     * The properties the component marks `@local`, `@secret` or `@transient` (docs/design/state-definitions-and-instances.md):
     * every node of the component marks them, as if the node listed them itself. Absent when it marks none
     */
    marks?: ShapeMarks;
}

/** The properties a component's definition marks, by mark */
export interface ShapeMarks {
    local?: string[];
    secret?: string[];
    transient?: string[];
}

/** Longest allowed summary, in characters */
export const MAX_SUMMARY_LENGTH = 120;

/** Longest allowed `pattern` validator expression, in characters */
export const MAX_PATTERN_LENGTH = 200;

/** Longest string a `pattern` validator will test; longer strings fail it */
export const MAX_PATTERN_INPUT = 10000;

/** Longest string the `color` validator accepts, in characters */
export const MAX_COLOR_LENGTH = 100;

/** Longest path data the `pathData` validator accepts, in characters */
export const MAX_PATH_DATA_LENGTH = 4000;

/** Most commands path data may hold for the `pathData` validator (an implicit repeat counts as a command) */
export const MAX_PATH_COMMANDS = 2000;

/** Most `[x, y]` pairs the `points` validator accepts */
export const MAX_POINTS = 10000;

/** Most vertices of a custom mesh geometry (the `polyMesh` validator) */
export const MAX_EDIT_VERTICES = 4000;

/** Most faces of a custom mesh geometry (the `polyMesh` validator) */
export const MAX_EDIT_FACES = 4000;

/** Most vertices of one face of a custom mesh geometry (the `polyMesh` validator); a face has at least 3 */
export const MAX_FACE_SIDES = 32;

/** Most bones of a skeleton (the `skin` and `pose` validators) */
export const MAX_SKIN_BONES = 32;

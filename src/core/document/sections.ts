import type { NamedBy, Scope } from './editInfo.js';
import type { NodeRead } from './reads.js';

/**
 * What the inspector's sections show of a node and the node writes they make, from what `nodeInfo` and `nodeScope`
 * read of it. A view is a record a composition binds to (values for its texts' placeholders, flags for what shows);
 * a write is one node write with the operations that take it back. Nothing here holds words: a section's texts are
 * its composition's own
 */

type JsonRecord = Record<string, unknown>;

/** One operation of a node write, as the node write route takes it */
export interface NodeOperation {
    readonly op: 'set' | 'merge' | 'remove' | 'add' | 'move';
    readonly path: string;
    readonly value?: unknown;
    readonly [key: string]: unknown;
}

/**
 * A section's node write: `what` names it for Undo (a text key of the editor's, `rename`), `operations` writes it and
 * `back` takes it back; or, with no operations, a part to select or a view to show
 */
export interface SectionWrite {
    readonly what: string;
    /** The values the text `what` names (`{field}`) */
    readonly values?: Readonly<Record<string, string>>;
    readonly operations: readonly NodeOperation[];
    readonly back: readonly NodeOperation[];
    /** A part to select instead of a write (a list's row), by its path */
    readonly select?: string;
    /** A view of the editor to show instead of a write (`statenet`) */
    readonly view?: string;
    /** A logic unit to open in the Logic view instead of a write (`rules.savePressed`) */
    readonly unit?: string;
    /** Logic units written after the node write, as one write of the Logic view's route */
    readonly units?: readonly UnitWrite[];
    /** What the section holds while the person works, kept once the write is made and read by its next view */
    readonly held?: unknown;
}

/** A logic unit a section writes (`<group>.<name>`): its value, or removed */
export interface UnitWrite {
    readonly unit: string;
    readonly value?: unknown;
    readonly remove?: true;
}

/** Why a section's write is not made: a text key of the editor's (`nameTaken`) and the values its text names */
export interface SectionProblem {
    readonly problem: string;
    readonly values: Readonly<Record<string, string | number>>;
}

/** The most operations one node write holds (the tool's limit): a write that needs more is not made */
export const MAX_SECTION_OPERATIONS = 50;

/** The letters of a part's name: a letter or `_`, then letters, digits, `_` and `-` */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One place that names the node: a part, pressed to select it, or a logic unit, which only says its name */
export interface NamePlace {
    readonly label: string;
    readonly path: string;
    readonly part: boolean;
    readonly unit: boolean;
}

/**
 * The name section of a node: its name and how many places name it (`values`, for "Named {name}, used in {count}
 * places"), each place by a key of its own (`p0`, …), and what shows: `named` (it has an `@id`), `unnamed`, `used` (a
 * place names it) and `notUsed`, `fixed` and `notFixed` (a logic unit names it, so it is not renamed here) and `renamable`
 */
export interface NameView {
    readonly values: { readonly name: string; readonly count: number };
    readonly places: Readonly<Record<string, NamePlace>>;
    readonly named: boolean;
    readonly unnamed: boolean;
    readonly used: boolean;
    readonly notUsed: boolean;
    readonly fixed: boolean;
    readonly notFixed: boolean;
    readonly renamable: boolean;
}

/** A part of the scope by its path, in words: its component and its label or name */
function partLabel(scope: Scope, path: string): string {
    const part = scope.parts.find((each) => each.path === path);
    if (part === undefined) return path.split('.').pop() ?? path;
    const label = (part as { readonly label?: unknown }).label;
    return `${part.component} · ${typeof label === 'string' && label !== '' ? label : part.name}`;
}

/** The name section with no part selected */
const NAME_VIEW_EMPTY: NameView = { values: { name: '', count: 0 }, places: {}, named: false, unnamed: true, used: false, notUsed: true, fixed: false, notFixed: true, renamable: false };

/** The name section of the node `info` reads, with what `scope` says names it; the empty one without both */
export function nameView(info: NodeRead | null | undefined, scope: Scope | null | undefined, words: { readonly thisPart?: string } = {}): NameView {
    if (!isRecord(info) || !isRecord(scope)) return NAME_VIEW_EMPTY;
    const namedBy = Array.isArray(scope.namedBy) ? scope.namedBy : [];
    const named = typeof info.id === 'string';
    const fixed = named && namedBy.some((entry) => entry.kind === 'logic');
    const places: Record<string, NamePlace> = {};
    if (named) {
        namedBy.forEach((entry, index) => {
            const unit = entry.kind === 'logic';
            const path = unit ? '' : String(entry.node ?? '');
            const label = unit ? String(entry.unit ?? '') : path === info.path && words.thisPart !== undefined ? words.thisPart : partLabel(scope, path);
            places[`p${index}`] = { label, path, part: !unit, unit };
        });
    }
    return {
        values: { name: named ? (info.id as string) : '', count: namedBy.length },
        places,
        named,
        unnamed: !named,
        used: named && namedBy.length > 0,
        notUsed: !(named && namedBy.length > 0),
        fixed,
        notFixed: !fixed,
        renamable: named && !fixed
    };
}

/** A reference that starts with #old (#old.hidden) with the name made next; what follows the name stays */
function renamedReference(text: unknown, old: string, next: string): string {
    return `#${next}${String(text).slice(old.length + 1)}`;
}

/**
 * What a rename writes for something that names the part: a link's target, or a node's `on` with only the places that
 * name the part changed (each a command's target or from). Every other text of the `on` stays as it is
 */
function renamedIn(entry: NamedBy, old: string, next: string): unknown {
    if (entry.kind !== 'on') return renamedReference(entry.value, old, next);
    const on = JSON.parse(JSON.stringify(entry.value)) as Record<string, JsonRecord | JsonRecord[]>;
    for (const [event, index, key] of entry.at ?? []) {
        const listed = on[event as string];
        const command = (index === null ? listed : (listed as JsonRecord[])[index as number]) as JsonRecord;
        command[key as string] = renamedReference(command[key as string], old, next);
    }
    return on;
}

/**
 * The node write of a name typed for the node: its `@id` with every link and `on` target that names it, in one write;
 * an emptied name takes the `@id` away while nothing names the part. The name is checked first: its letters, that no
 * other part has it, that no logic unit names the part and that the write fits one node write. Null for a name that
 * changes nothing
 */
export function nameWrite(info: NodeRead | null | undefined, scope: Scope | null | undefined, typed: unknown): SectionWrite | SectionProblem | null {
    if (!isRecord(info) || !isRecord(scope) || typeof typed !== 'string') return null;
    const old = typeof info.id === 'string' ? info.id : undefined;
    const next = typed.trim();
    const namedBy = Array.isArray(scope.namedBy) ? scope.namedBy : [];
    if (next === old || (old === undefined && next === '')) return null;
    const at = `${info.path}.@id`;
    if (next === '') {
        if (namedBy.length > 0) return { problem: 'nameInUse', values: { count: namedBy.length } };
        return { what: 'rename', operations: [{ op: 'remove', path: at }], back: [{ op: 'set', path: at, value: old }] };
    }
    if (!NAME.test(next)) return { problem: 'nameShape', values: {} };
    if ((scope.takenNames ?? []).includes(next)) return { problem: 'nameTaken', values: { name: next } };
    if (namedBy.some((entry) => entry.kind === 'logic')) return { problem: 'nameFixed', values: {} };
    if (1 + namedBy.length > MAX_SECTION_OPERATIONS) return { problem: 'nameTooMany', values: { count: namedBy.length } };
    // A part with no @id goes by its key: what names it names the key
    const goesBy = old ?? scope.name;
    const places = namedBy.filter((entry) => typeof entry.path === 'string');
    return {
        what: 'rename',
        operations: [{ op: 'set', path: at, value: next }, ...places.map((entry): NodeOperation => ({ op: 'set', path: entry.path as string, value: renamedIn(entry, goesBy, next) }))],
        back: [old === undefined ? { op: 'remove', path: at } : { op: 'set', path: at, value: old }, ...places.map((entry): NodeOperation => ({ op: 'set', path: entry.path as string, value: entry.value }))]
    };
}

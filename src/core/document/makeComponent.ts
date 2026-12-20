type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One path of a made component that a user of it may set or link, with what it is */
export interface MadeExposedPath {
    readonly path: string;
    readonly description: string;
}

/** A part made into a component: the component's tree and what it exposes, and the node that uses it in the part's place */
export interface MadeComponent {
    readonly tree: JsonRecord;
    readonly exposes: readonly MadeExposedPath[];
    readonly node: JsonRecord;
}

/** The most paths a component exposes (the composed write's limit); the paths the node overrides come first */
export const MAX_MADE_EXPOSES = 100;

/** True when a value reads or acts on the app: a text with `{{ }}`, or a list or record holding a link, an `on` or one */
function readsApp(value: unknown): boolean {
    if (typeof value === 'string') return value.includes('{{');
    if (Array.isArray(value)) return value.some(readsApp);
    if (!isRecord(value)) return false;
    return Object.entries(value).some(([key, item]) => key.startsWith('<-') || key === 'on' || key === '@id' || readsApp(item));
}

/** Sets a value at a path of segments, making the records on the way */
function setAt(target: JsonRecord, segments: readonly string[], value: unknown): void {
    let current = target;
    for (const segment of segments.slice(0, -1)) {
        if (!isRecord(current[segment])) current[segment] = {};
        current = current[segment] as JsonRecord;
    }
    current[segments[segments.length - 1] as string] = value;
}

/** A path in words for its description: its keys without `children`, a link's `<-` or a text's `_` (`title text`) */
function described(segments: readonly string[]): string {
    return segments
        .filter((segment) => segment !== 'children')
        .map((segment) => segment.replace(/^<-/, '').replace(/^_/, ''))
        .join(' ');
}

/**
 * Makes a part of an app into a component (docs/design/make-component.md): the component's tree is the part as stored
 * without its own placement and name and without what reads or acts on the app (links, `on`, names, texts with
 * `{{ }}`); the node that takes the part's place is `{ component: name }` with the placement, the name and those
 * values as overrides at the same paths, which merge over the tree, so the app draws and behaves as before. The
 * component exposes each path the node overrides (a link by its property) and each text the tree holds. Pure
 */
export function makeComponent(name: string, part: JsonRecord): MadeComponent {
    const { placement, ['@id']: id, ...rest } = part;
    const node: JsonRecord = { component: name, ...(placement !== undefined && { placement }), ...(id !== undefined && { '@id': id }) };
    const overridden: MadeExposedPath[] = [];
    const texts: MadeExposedPath[] = [];
    const override = (segments: readonly string[], value: unknown): void => setAt(node, segments, JSON.parse(JSON.stringify(value)) as unknown);

    /** The tree of a record at `segments`, with what reads the app moved to the node */
    const take = (record: JsonRecord, segments: readonly string[]): JsonRecord => {
        const kept: JsonRecord = {};
        for (const [key, value] of Object.entries(record)) {
            const at = [...segments, key];
            if (key.startsWith('<-')) {
                override(at, value);
                overridden.push({ path: [...segments, key.slice(2)].join('.'), description: described(at) });
            } else if (key === 'on' && isRecord(value)) {
                override(at, value);
                for (const event of Object.keys(value)) overridden.push({ path: [...at, event].join('.'), description: `${described(segments)} on ${event}`.trim() });
            } else if (key === '@id') {
                override(at, value);
            } else if (isRecord(value)) {
                kept[key] = take(value, at);
            } else if (readsApp(value)) {
                override(at, value);
                overridden.push({ path: at.join('.'), description: described(at) });
            } else {
                kept[key] = JSON.parse(JSON.stringify(value)) as unknown;
                if (key.startsWith('_') && typeof value === 'string') texts.push({ path: at.join('.'), description: described(at) });
            }
        }
        return kept;
    };

    const tree = take(rest, []);
    return { tree, exposes: [...overridden, ...texts].slice(0, MAX_MADE_EXPOSES), node };
}

/** True for a node path the inspector may make a component of: a part inside a screen or the app node, not the root itself */
export function makeable(path: unknown): boolean {
    return typeof path === 'string' && /^\$\.(app|screens\.[A-Za-z_][\w-]*)(\.[A-Za-z_][\w-]*)+$/.test(path);
}

/**
 * The request of the inspector's Make component (`POST /edit/{app}/components`): the app, the selected part's path and
 * the name given, trimmed; null while any is missing or the part is a root
 */
export function componentMakeRequest(app: unknown, info: unknown, name: unknown): { app: string; path: string; name: string } | null {
    if (typeof app !== 'string' || app === '' || !isRecord(info) || !makeable(info['path']) || typeof name !== 'string') return null;
    const trimmed = name.trim();
    return trimmed === '' ? null : { app, path: info['path'] as string, name: trimmed };
}

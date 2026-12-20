/**
 * What a property of a part may be linked to, as the inspector's Link chooser offers it, and the writes of a link and
 * an Unlink. The choices come from what the node may name (`GET /edit/<id>/scope`), so every choice is one the
 * validator takes with no error and no warning: a target of a type the property does not take is not offered, a
 * property `SUI-LINK-OWN` watches is offered the parts of the screen only, a part's property only when the part writes it
 * (`SUI-LINK-SETTING`), `$row` only inside a row template, and a
 * part's property whose links lead back to the property is not offered (`SUI-LINK-CYCLE`).
 *
 * These functions are also the page script's own (statenet's `LINK_CHOICES_JS` is their text). So each must stay self-contained,
 * using only its arguments, the language and the others of this file by name
 */

/** An operation of a node write (`POST /edit/<id>/nodes`) */
export interface LinkOperation {
    readonly op: 'set' | 'remove';
    readonly path: string;
    readonly value?: unknown;
}

/** A property of a component's shape, as the catalog holds it */
export interface LinkProperty {
    readonly type?: unknown;
    readonly kind?: string;
    readonly required?: boolean;
    /** Required while another property of the node has a value (`decorative` false, `format` `currency`) */
    readonly requiredWhen?: { readonly property: string; readonly equals?: unknown; readonly notEquals?: unknown };
    readonly default?: unknown;
    readonly runtime?: boolean;
}

/**
 * How the inspector draws a property of a component: `field` for a literal field with the Link button beside it (a
 * text, a text that may also take plural forms, a number, a text or a number, a whole number, a yes or no, an icon), `line` for a line "Not
 * linked" with the button (a union, an object, a list, a url), and null for one it does not draw (what the component
 * keeps while it runs, a node, a map)
 */
export function linkDrawn(property: LinkProperty): 'field' | 'line' | null {
    if (property.runtime === true) return null;
    const type = property.type;
    if (type === 'string' || type === 'number' || type === 'integer' || type === 'boolean' || type === 'icon') return 'field';
    // A text's plural forms are a map beside the string: the field edits the string
    if (Array.isArray(type) && type.includes('string') && type.every((each) => each === 'string' || each === 'map')) return 'field';
    // A text or a number (a stat's value): the field takes either, a number when what is typed is one
    if (Array.isArray(type) && type.includes('string') && type.every((each) => each === 'string' || each === 'number' || each === 'integer')) return 'field';
    if (Array.isArray(type)) return type.length > 0 && !type.some((each) => each === 'node' || each === 'map' || each === 'any') ? 'line' : null;
    return type === 'object' || type === 'array' || type === 'url' ? 'line' : null;
}

/**
 * One target of a group: the path a link writes, and what it is in words (the page says it): a model's `field`, a
 * part's `property`, or a `word` of the texts (`allRecords`, `syncStatus`, `syncMode`, `syncWaiting`)
 */
export interface LinkTarget {
    readonly path: string;
    readonly field?: string;
    readonly property?: string;
    readonly part?: string;
    readonly word?: 'allRecords' | 'syncStatus' | 'syncMode' | 'syncWaiting';
    /** The name a link to a part writes for it, when it has none yet: its `@id` path and the name */
    readonly name?: { readonly path: string; readonly value: string };
}

/**
 * A group of the chooser's From, in the order the chooser lists them. `key` stays the same while the scope does;
 * `title` is a dataset's or a part's name; `tip` a dataset's binding. A Selected group's link also makes its list
 * select one row (`single`, the path of its `selectable`, when it selects none)
 */
export interface LinkGroup {
    readonly key: string;
    readonly kind: 'row' | 'selected' | 'dataset' | 'parts' | 'sync';
    readonly title?: string;
    readonly tip?: string;
    readonly targets: readonly LinkTarget[];
    readonly single?: string;
}

/**
 * Whether a value of `type` fits a property: each type the value may have is one the property takes. A whole number
 * fits a number, a url a text, a dataset's records (`records`) a property that takes a list and a map, such as
 * `items`. A text the person reads (content: `_text`, `_label`) takes numbers too. An icon takes only an icon, and a
 * value of no known type (`any`) only a property that takes anything
 */
export function linkFits(name: string, property: LinkProperty, type: unknown): boolean {
    const takes: unknown[] = Array.isArray(property.type) ? property.type : [property.type];
    if (takes.includes('any')) return true;
    const content = name.startsWith('_') || property.kind === 'content';
    const given: unknown[] = Array.isArray(type) ? type : [type];
    if (given.length === 0) return false;
    return given.every((each) => {
        if (each === 'records') return takes.includes('array') && (takes.includes('object') || takes.includes('map'));
        if (content && (each === 'string' || each === 'url' || each === 'number' || each === 'integer')) return takes.includes('string');
        if (each === 'integer') return takes.includes('integer') || takes.includes('number');
        if (each === 'url') return takes.includes('url') || takes.includes('string');
        return typeof each === 'string' && each !== 'any' && each !== 'icon' ? takes.includes(each) : each === 'icon' && takes.includes('icon');
    });
}

/**
 * The chooser's groups for a property of the node at `path`, each with the targets that fit, in this order: This row
 * (inside a row template), Selected in each list or table of the tree that selects at most one row, each binding of
 * the app, Parts of this screen, The connection. A property `SUI-LINK-OWN` watches gets Parts of this screen only. A
 * part's property is left out when its links lead back to the property (a loop the store refuses), following each
 * part's `links` and the node's own (`scope.links`, `scope.name`). A group with no target is left out. A part in a row template is never offered from outside it, and a part of the
 * other tree (the app node, from a screen) only once it has a name, which a write of the same tree could not give it.
 * `settings` offers every property of the parts, for a place an event sets (pressActions); a link is offered only
 * what a part writes
 */
export function linkGroups(scope: Record<string, unknown>, path: string, name: string, property: LinkProperty, settings = false): LinkGroup[] {
    const treeOf = (at: string): string => {
        const found = /^\$\.(app|screens\.[^.]+)/.exec(at);
        return found ? (found[1] ?? '') : '';
    };
    const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((each) => each !== null && typeof each === 'object') : []);
    const datasets = list(scope['datasets']);
    const parts = list(scope['parts']).filter((part) => part['path'] !== path && part['inRow'] !== true && (treeOf(String(part['path'])) === treeOf(path) || part['named'] === true));
    const own = Array.isArray(scope['own']) && scope['own'].includes(name);
    const everyPart = list(scope['parts']);
    const linksOf = (holder: unknown): Record<string, unknown> => (holder !== null && typeof holder === 'object' ? (holder as Record<string, unknown>) : {});
    // Whether the links from a part's property lead back to the node's property: the store refuses such a loop
    const loops = (start: Record<string, unknown>, property: string): boolean => {
        let links = linksOf(start['links']);
        let at = property;
        for (let hops = 0; hops <= everyPart.length + 1; hops += 1) {
            const target = links[at];
            const step = typeof target === 'string' ? /^#([A-Za-z_][\w-]*)\.([^.]+)/.exec(target) : null;
            if (!step) return false;
            if (step[1] === scope['name']) {
                if (step[2] === name) return true;
                links = linksOf(scope['links']);
            } else {
                const next = everyPart.find((each) => each['name'] === step[1]);
                if (!next) return false;
                links = linksOf(next['links']);
            }
            at = step[2] as string;
        }
        return true;
    };
    const naming = (part: Record<string, unknown>): Partial<LinkTarget> => (part['named'] === true ? {} : { name: { path: String(part['path']) + '.@id', value: String(part['suggested']) } });
    const fieldsOf = (binding: unknown): Record<string, unknown>[] => {
        const dataset = datasets.find((each) => each['binding'] === binding && each['kind'] === 'dataset');
        return dataset ? list(dataset['fields']) : [];
    };
    const groups: LinkGroup[] = [];
    const add = (group: LinkGroup): void => {
        if (group.targets.length > 0) groups.push(group);
    };
    if (!own) {
        const row = scope['row'] !== null && typeof scope['row'] === 'object' ? (scope['row'] as Record<string, unknown>) : null;
        if (row) {
            add({
                key: 'row',
                kind: 'row',
                targets: fieldsOf(row['binding'])
                    .filter((field) => linkFits(name, property, field['type']))
                    .map((field) => ({ path: '$row.' + String(field['name']), field: String(field['name']) }))
            });
        }
        for (const part of parts) {
            if (treeOf(String(part['path'])) !== treeOf(path)) continue;
            const selectable = part['selectable'];
            if (selectable !== 'none' && selectable !== 'single') continue;
            const label = String(part['label'] || part['name']);
            for (const record of list(part['records'])) {
                const prefix = '#' + String(part['suggested']) + '.' + String(record['name']) + '.';
                add({
                    key: 'selected:' + String(part['path']) + ':' + String(record['name']),
                    kind: 'selected',
                    title: label,
                    targets: fieldsOf(record['binding'])
                        .filter((field) => linkFits(name, property, field['type']))
                        .map((field) => ({ path: prefix + String(field['name']), field: String(field['name']), ...naming(part) })),
                    ...(selectable === 'none' && { single: String(part['path']) + '.selectable' })
                });
            }
        }
        for (const dataset of datasets) {
            const targets: LinkTarget[] =
                dataset['kind'] === 'dataset'
                    ? linkFits(name, property, 'records')
                        ? [{ path: String(dataset['path']), word: 'allRecords' }]
                        : []
                    : list(dataset['fields'])
                          .filter((field) => linkFits(name, property, field['type']))
                          .map((field) => ({ path: String(dataset['path']) + '.' + String(field['name']), field: String(field['name']) }));
            add({ key: 'data:' + String(dataset['binding']), kind: 'dataset', title: String(dataset['name']), tip: String(dataset['binding']), targets });
        }
    }
    const shown: LinkTarget[] = [];
    for (const part of parts) {
        const records = list(part['records']).map((record) => record['name']);
        for (const each of list(part['properties'])) {
            // Only what the part writes as it is used (its value, selection, open state), never a setting (SUI-LINK-SETTING)
            if ((!settings && each['written'] !== true) || records.includes(each['name']) || !linkFits(name, property, each['type']) || loops(part, String(each['name']))) continue;
            shown.push({ path: '#' + String(part['suggested']) + '.' + String(each['name']), part: String(part['label'] || part['name']), property: String(each['name']), ...naming(part) });
        }
    }
    add({ key: 'parts', kind: 'parts', targets: shown });
    if (!own) {
        const sync: LinkTarget[] = [];
        if (linkFits(name, property, 'string')) sync.push({ path: '$.runtime.sync.status', word: 'syncStatus' }, { path: '$.runtime.sync.mode', word: 'syncMode' });
        if (linkFits(name, property, 'integer')) sync.push({ path: '$.runtime.sync.waiting', word: 'syncWaiting' });
        add({ key: 'sync', kind: 'sync', targets: sync });
    }
    return groups;
}

/**
 * What a link writes, and the writes that take it back: the name of a part it names that has none yet, a list's
 * `selectable` set to `single` (a Selected group's), the literal it replaces removed, and the link. `settings` are
 * the node's own
 */
export function linkWrites(path: string, name: string, settings: Record<string, unknown>, group: LinkGroup, target: LinkTarget): { operations: LinkOperation[]; back: LinkOperation[] } {
    const key = path + '.<-' + name;
    const before = settings['<-' + name];
    const operations: LinkOperation[] = [];
    const back: LinkOperation[] = [];
    if (target.name) {
        operations.push({ op: 'set', path: target.name.path, value: target.name.value });
    }
    if (group.single) {
        operations.push({ op: 'set', path: group.single, value: 'single' });
    }
    if (name in settings) {
        operations.push({ op: 'remove', path: path + '.' + name });
        back.push({ op: 'set', path: path + '.' + name, value: settings[name] });
    }
    operations.push({ op: 'set', path: key, value: target.path });
    back.unshift(typeof before === 'string' ? { op: 'set', path: key, value: before } : { op: 'remove', path: key });
    if (group.single) back.push({ op: 'set', path: group.single, value: 'none' });
    if (target.name) back.push({ op: 'remove', path: target.name.path });
    return { operations, back };
}

/**
 * What Unlink writes, and the writes that take it back: the link removed, and the literal it replaced written again
 * (`kept`, which the inspector holds for the session). Without one, a property that must have a value gets one: a
 * required property, or one whose `requiredWhen` holds for the node's settings (or the shape's defaults) while the
 * property it names is not linked. That value is the shape's default, else an empty text for a content text. A
 * property whose `requiredWhen` names the one unlinked is given one the same way when the unlink makes it required
 * (an image's `_alt` once `decorative` falls back to false). Null when a value is needed and there is none (a
 * currency with no default): Unlink is not offered, only Change. `properties` are the shape's
 */
export function unlinkWrites(
    path: string,
    name: string,
    settings: Record<string, unknown>,
    properties: Record<string, LinkProperty>,
    kept: unknown
): { operations: LinkOperation[]; back: LinkOperation[] } | null {
    const key = path + '.<-' + name;
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const after: Record<string, unknown> = { ...settings };
    delete after['<-' + name];
    // Whether a property must have a value on the node once the link is gone, and has none
    const lacks = (each: string): boolean => {
        const property = properties[each] || {};
        if (each in after || typeof after['<-' + each] === 'string') return false;
        if (property.required === true) return true;
        const condition = property.requiredWhen;
        if (condition === undefined || typeof after['<-' + condition.property] === 'string') return false;
        const actual = condition.property in after ? after[condition.property] : (properties[condition.property] || {}).default;
        return 'equals' in condition ? same(actual, condition.equals) : !same(actual, condition.notEquals);
    };
    // The value a property that lacks one gets: the shape's default, else an empty text for a content text
    const fill = (each: string): unknown => {
        const property = properties[each] || {};
        if (property.default !== undefined) return property.default;
        return each.startsWith('_') || property.kind === 'content' ? '' : undefined;
    };
    const operations: LinkOperation[] = [{ op: 'remove', path: key }];
    const back: LinkOperation[] = [];
    if (kept !== undefined) after[name] = kept;
    // The property itself, then the ones its value makes required (an image's _alt once decorative is unlinked)
    const filled = [name, ...Object.keys(properties).filter((each) => each !== name && (properties[each] || {}).requiredWhen?.property === name)];
    for (const each of filled) {
        if (!lacks(each)) continue;
        const value = fill(each);
        if (value === undefined) return null;
        after[each] = value;
    }
    for (const each of filled) {
        if (!(each in after) || each in settings) continue;
        operations.push({ op: 'set', path: path + '.' + each, value: after[each] });
        back.push({ op: 'remove', path: path + '.' + each });
    }
    back.push({ op: 'set', path: key, value: settings['<-' + name] });
    return { operations, back };
}

/**
 * A link's target as the linked line says it: the kind of place and its parts, which the page puts in words. One
 * record of a dataset (`$.data.books.r1.title`) is shown, never offered
 */
export function describeLink(target: string, scope: Record<string, unknown>): Record<string, string> {
    const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((each) => each !== null && typeof each === 'object') : []);
    const row = /^\$row\.(.+)$/.exec(target);
    if (row) return { kind: 'row', field: row[1] as string };
    const sync = /^\$\.runtime\.sync\.(status|mode|waiting)$/.exec(target);
    if (sync) return { kind: 'sync', which: sync[1] as string };
    const data = /^\$\.data\.([^.]+)(?:\.(.+))?$/.exec(target);
    if (data) {
        const dataset = list(scope['datasets']).find((each) => each['binding'] === data[1]);
        const shown = dataset ? String(dataset['name']) : String(data[1]);
        if (data[2] === undefined) return { kind: 'records', name: shown };
        if (dataset && dataset['kind'] === 'model') return { kind: 'field', name: shown, field: data[2] };
        const steps = data[2].split('.');
        return steps.length > 1 ? { kind: 'record', name: shown, key: steps[0] as string, field: steps.slice(1).join('.') } : { kind: 'field', name: shown, field: data[2] };
    }
    const reference = /^#([A-Za-z_][\w-]*)\.([^.]+)(?:\.(.+))?$/.exec(target);
    if (reference) {
        const part = list(scope['parts']).find((each) => each['name'] === reference[1] || each['suggested'] === reference[1]);
        const label = part ? String(part['label'] || part['name']) : String(reference[1]);
        const records = part ? list(part['records']).map((record) => record['name']) : [];
        if (reference[3] !== undefined && records.includes(reference[2])) return { kind: 'selected', part: label, field: reference[3] };
        if (reference[3] === undefined) return { kind: 'part', part: label, property: reference[2] as string };
    }
    return { kind: 'other', text: target };
}


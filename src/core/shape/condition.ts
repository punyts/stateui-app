/**
 * A property's `appliesWhen`: the conditions under which a component reads it, each naming another property of the
 * same component and what it must hold. A closed grammar of four forms; a list holds when every one holds.
 * Data only, never an expression (docs/design/inspector-applies-when.md)
 */

/** One condition on another property's value */
export type PropertyCondition =
    | { readonly property: string; readonly equals: unknown }
    | { readonly property: string; readonly notEquals: unknown }
    | { readonly property: string; readonly oneOf: readonly unknown[] }
    | { readonly property: string; readonly set: true };

/** What a condition reads for a property: its value, or LINKED for one a link sets, whose value is not known here */
export const LINKED: unique symbol = Symbol('linked');

const FORMS = ['equals', 'notEquals', 'oneOf', 'set'] as const;

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

/** True for a value that fills a property: not absent, not `""`, `[]`, `{}`, `0` or `false` */
export function filled(value: unknown): boolean {
    if (value === undefined || value === null || value === '' || value === 0 || value === false) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
}

/** The conditions `appliesWhen` holds, one or a list, or undefined when it is not a condition of the grammar */
export function readConditions(input: unknown): PropertyCondition[] | undefined {
    const list = Array.isArray(input) ? input : [input];
    if (list.length === 0) return undefined;
    const conditions: PropertyCondition[] = [];
    for (const each of list) {
        if (each === null || typeof each !== 'object' || Array.isArray(each)) return undefined;
        const entry = each as Record<string, unknown>;
        const keys = Object.keys(entry);
        const form = FORMS.find((name) => name in entry);
        if (typeof entry['property'] !== 'string' || entry['property'] === '' || keys.length !== 2 || form === undefined) return undefined;
        if (form === 'oneOf' && (!Array.isArray(entry['oneOf']) || entry['oneOf'].length === 0)) return undefined;
        if (form === 'set' && entry['set'] !== true) return undefined;
        conditions.push(entry as unknown as PropertyCondition);
    }
    return conditions;
}

/** Whether one condition holds for the value it reads; a linked property's holds, since its value is not known */
export function conditionHolds(condition: PropertyCondition, value: unknown): boolean {
    if (value === LINKED) return true;
    if ('equals' in condition) return same(value, condition.equals);
    if ('notEquals' in condition) return !same(value, condition.notEquals);
    if ('oneOf' in condition) return condition.oneOf.some((each) => same(value, each));
    return filled(value);
}

type Entry = Readonly<Record<string, unknown>>;
const isEntry = (value: unknown): value is Entry => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether a component reads the property `name` of a node: true without `appliesWhen`, else when every condition holds
 * for the node's value of the property it names (`valueOf`: the node's setting, its default, or LINKED). A condition
 * on a property that itself does not apply fails
 */
export function propertyApplies(name: string, shapes: Entry, valueOf: (name: string) => unknown, seen: ReadonlySet<string> = new Set()): boolean {
    const shape = shapes[name];
    if (!isEntry(shape) || shape['appliesWhen'] === undefined) return true;
    const conditions = readConditions(shape['appliesWhen']);
    if (conditions === undefined) return true;
    const next = new Set([...seen, name]);
    return conditions.every((condition) => !next.has(condition.property) && propertyApplies(condition.property, shapes, valueOf, next) && conditionHolds(condition, valueOf(condition.property)));
}

/** The properties a failing condition of `name` names, for a note that says what it waits for */
export function waitsFor(name: string, shapes: Entry, valueOf: (name: string) => unknown): string[] {
    const shape = shapes[name];
    const conditions = isEntry(shape) ? readConditions(shape['appliesWhen']) : undefined;
    return (conditions ?? []).filter((condition) => !conditionHolds(condition, valueOf(condition.property)) || !propertyApplies(condition.property, shapes, valueOf, new Set([name]))).map((condition) => condition.property);
}

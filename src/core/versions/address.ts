import { isPartName } from '../blueprint/names.js';
import { isVersionRange } from './semver.js';

/** The first-layer keys of an owner's tree that hold parts, singular as the statenet addresses them */
export const ADDRESS_KINDS = ['component', 'model', 'logic', 'reference', 'lens', 'theme', 'locale', 'asset', 'bundle'] as const;

export type AddressKind = (typeof ADDRESS_KINDS)[number];

/** The scopes of the library; a vertical is `industry.<name>` or `science.<field>` */
export const LIBRARY_SCOPES = ['universal', 'common', 'business', 'science', 'personal'] as const;

/** A library address `<owner>.<kind>.<scope>.<subject>.<name>`, such as `library.model.science.observation.measurement` */
export interface PartAddress {
    owner: string;
    kind: AddressKind;
    /** One scope of `LIBRARY_SCOPES`, or a vertical `industry.<name>` / `science.<field>` */
    scope: string;
    subject: string;
    name: string;
}

/** An address segment below the owner: camelCase, since segments are path keys and appear in expressions */
const SEGMENT = /^[a-z][A-Za-z0-9]*$/;
/** An owner: a name (the seed owner `library`) or a number */
const OWNER = /^(?:[a-z][A-Za-z0-9]*|\d+)$/;

/** The address a text names, or undefined. A five-segment address has a scope of `LIBRARY_SCOPES`; six segments a vertical */
export function parseAddress(text: unknown): PartAddress | undefined {
    if (typeof text !== 'string') return undefined;
    const segments = text.split('.');
    if (segments.length !== 5 && segments.length !== 6) return undefined;
    const [owner, kind, ...rest] = segments as [string, string, ...string[]];
    if (!OWNER.test(owner) || !(ADDRESS_KINDS as readonly string[]).includes(kind)) return undefined;
    if (!rest.every((segment) => SEGMENT.test(segment))) return undefined;
    const name = rest.pop() as string;
    const subject = rest.pop() as string;
    const scope = rest.join('.');
    if (rest.length === 1 && !(LIBRARY_SCOPES as readonly string[]).includes(scope)) return undefined;
    if (rest.length === 2 && rest[0] !== 'industry' && rest[0] !== 'science') return undefined;
    return { owner, kind: kind as AddressKind, scope, subject, name };
}

/** The text of an address */
export function formatAddress(address: PartAddress): string {
    return `${address.owner}.${address.kind}.${address.scope}.${address.subject}.${address.name}`;
}

/**
 * What a part names another part by: the target, the owner's own part name (`party`) or an address, and an optional
 * version range after `@` (`library.model.common.party.party@^1.0.0`)
 */
export interface PartReference {
    target: string;
    /** Set when the target is an address rather than one of the owner's part names */
    address?: PartAddress;
    range?: string;
}

/** The reference a text is, or undefined when the target is neither a part name nor an address, or the range is not one */
export function parsePartReference(text: unknown): PartReference | undefined {
    if (typeof text !== 'string') return undefined;
    const at = text.indexOf('@');
    const target = at === -1 ? text : text.slice(0, at);
    const range = at === -1 ? undefined : text.slice(at + 1);
    if (range !== undefined && !isVersionRange(range)) return undefined;
    const address = parseAddress(target);
    if (address === undefined && !isPartName(target)) return undefined;
    return { target, ...(address !== undefined && { address }), ...(range !== undefined && { range }) };
}

/** The owner's part name a reference names, or undefined when it names an address (another owner's part) or is not one */
export function localPartName(text: unknown): string | undefined {
    const reference = parsePartReference(text);
    return reference === undefined || reference.address !== undefined ? undefined : reference.target;
}

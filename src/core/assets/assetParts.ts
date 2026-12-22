import { ASSET_TYPES } from '../blueprint/types.js';
import type { AssetType } from '../blueprint/types.js';
import { socketsProblem } from '../convention/sockets.js';
import { isAppIconName, MAX_APP_ICON_NAME_LENGTH, pathListProblems } from '../icons/appIcons.js';
import { isRigFamily, RIG_FAMILY_NAMES } from '../shape/rigs.js';
import type { JsonObject, JsonValue } from '../types.js';

/**
 * The first level of the asset taxonomy, the same in every org (docs/design/assets.md); the codes below a root are the
 * publisher's
 */
export const ASSET_TAXONOMY_ROOTS = ['ui', 'diagrams', 'illustration', 'nature', 'people', 'objects', 'places', 'textures', 'scenes'] as const;
export type AssetTaxonomyRoot = (typeof ASSET_TAXONOMY_ROOTS)[number];

/** A taxonomy code: a root and up to three more steps, each a lower-case letter followed by letters, digits and dashes */
const TAXONOMY_CODE = /^[a-z]+(?:\.[a-z][a-zA-Z0-9-]{0,63}){0,3}$/;

/** True for a taxonomy code under one of `ASSET_TAXONOMY_ROOTS` (`diagrams.bpmn.activities`) */
export function isTaxonomyCode(value: unknown): value is string {
    if (typeof value !== 'string' || !TAXONOMY_CODE.test(value)) return false;
    const root = value.split('.')[0] as string;
    return (ASSET_TAXONOMY_ROOTS as readonly string[]).includes(root);
}

/** True for one of `ASSET_TYPES` */
export function isAssetType(value: unknown): value is AssetType {
    return (ASSET_TYPES as readonly unknown[]).includes(value);
}

/** One thing wrong with an asset: where, and why */
export interface AssetProblem {
    path: string;
    reason: string;
}

const COMMON_KEYS = ['type', 'taxonomy', 'title', 'summary', 'tags', 'purposes', '@version'];

/** The keys each type adds to the common ones */
const TYPE_KEYS: Readonly<Record<AssetType, readonly string[]>> = {
    icon: ['outline', 'filled'],
    shape: ['tree', 'exposes'],
    prop: ['tree', 'exposes', 'rig', 'sockets'],
    image: ['model', 'records'],
    clip: ['model', 'records']
};

function isRecord(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: JsonValue | undefined): boolean {
    return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '');
}

/**
 * What is wrong with an asset's shape: a type of `ASSET_TYPES`, a taxonomy code (`isTaxonomyCode`), optional words
 * (`title`, `summary`, `tags`, `purposes`) and the keys of its type. An icon's paths are checked as an app icon's, and
 * an icon is named as icons are (lower-case words joined by hyphens); a prop's `rig` is a rig family and its `sockets`
 * are checked as a composed component's. A shape's or prop's tree and a recorded asset's
 * records are checked by the caller, as a composed component's and a dataset's are. Empty when the shape is valid
 */
export function assetPartProblems(name: string, value: JsonValue | undefined, path = '$'): AssetProblem[] {
    if (!isRecord(value)) return [{ path, reason: 'an asset is { "type", "taxonomy", … }' }];
    const type = value['type'];
    if (!isAssetType(type)) return [{ path: `${path}.type`, reason: `must be one of ${ASSET_TYPES.join(', ')}` }];
    const problems: AssetProblem[] = [];
    const allowed = [...COMMON_KEYS, ...TYPE_KEYS[type]];
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) problems.push({ path: `${path}.${key}`, reason: `unknown key "${key}" for a ${type}` });
    }
    if (!isTaxonomyCode(value['taxonomy'])) problems.push({ path: `${path}.taxonomy`, reason: `must be a taxonomy code under one of ${ASSET_TAXONOMY_ROOTS.join(', ')}, such as "ui.arrows"` });
    for (const key of ['title', 'summary']) {
        const text = value[key];
        if (text !== undefined && (typeof text !== 'string' || text.trim() === '')) problems.push({ path: `${path}.${key}`, reason: 'must be a non-empty string' });
    }
    for (const key of ['tags', 'purposes']) {
        if (value[key] !== undefined && !stringList(value[key])) problems.push({ path: `${path}.${key}`, reason: 'must be a list of non-empty strings' });
    }
    if (type === 'icon') {
        if (!isAppIconName(name)) problems.push({ path, reason: `an icon's name "${name}" must be lower-case letters, digits and hyphens, at most ${MAX_APP_ICON_NAME_LENGTH} characters` });
        problems.push(...pathListProblems(value['outline'], `${path}.outline`));
        if (value['filled'] !== undefined) problems.push(...pathListProblems(value['filled'], `${path}.filled`));
    } else if (type === 'shape' || type === 'prop') {
        const tree = value['tree'];
        if (!isRecord(tree) || typeof tree['component'] !== 'string') problems.push({ path: `${path}.tree`, reason: 'must be a node with a "component" name' });
        if (!Array.isArray(value['exposes'])) problems.push({ path: `${path}.exposes`, reason: 'must be a list of { path, description }' });
        // A prop's rig family and sockets, checked as a composed component's are
        if (value['rig'] !== undefined && !isRigFamily(value['rig'])) problems.push({ path: `${path}.rig`, reason: `must be one of ${RIG_FAMILY_NAMES.join(', ')}` });
        const sockets = value['sockets'] === undefined ? undefined : socketsProblem(value['sockets']);
        if (sockets !== undefined) problems.push({ path: `${path}.sockets`, reason: sockets });
    } else {
        if (typeof value['model'] !== 'string') problems.push({ path: `${path}.model`, reason: 'must be the name of a model' });
        const records = value['records'];
        if (!isRecord(records)) problems.push({ path: `${path}.records`, reason: 'must be an object of records by key' });
        else for (const [key, record] of Object.entries(records)) if (!isRecord(record)) problems.push({ path: `${path}.records.${key}`, reason: 'a record must be an object' });
        if (type === 'image' && isRecord(records) && !isRecord(records['image'])) problems.push({ path: `${path}.records.image`, reason: 'an image holds its one record under "image"' });
    }
    return problems;
}

/** The words an asset is searched by: its name's words, title, summary, taxonomy, tags and purposes */
export function assetSearchWords(name: string, value: unknown): string {
    if (!isRecord(value)) return name;
    const words = [name.replace(/[.-]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'), value['title'], value['summary'], typeof value['taxonomy'] === 'string' ? value['taxonomy'].replace(/\./g, ' ') : undefined];
    for (const key of ['tags', 'purposes']) if (Array.isArray(value[key])) words.push(...(value[key] as JsonValue[]));
    return words.filter((word): word is string => typeof word === 'string' && word !== '').join(' ').toLowerCase();
}

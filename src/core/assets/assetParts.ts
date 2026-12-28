import { ASSET_TYPES } from '../blueprint/types.js';
import type { AssetType } from '../blueprint/types.js';
import { socketsProblem } from '../convention/sockets.js';
import { isAppIconName, MAX_APP_ICON_NAME_LENGTH, pathListProblems } from '../icons/appIcons.js';
import { isMediaRecord } from '../media/record.js';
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
    clip: ['model', 'records'],
    model: ['file', 'textures', 'bounds', 'clips', 'colliders', 'source'],
    texture: ['file'],
    source: ['file', 'path', 'format', 'source']
};

/** The shapes of a model asset's colliders, kept as data for games */
export const COLLIDER_SHAPES = ['box', 'sphere', 'capsule', 'convex', 'mesh'] as const;

/** The file type of a model asset */
export const MODEL_ASSET_FILE_TYPE = 'model/gltf-binary';
/** The file types of a texture asset: the PNG or JPEG a pack shipped */
export const TEXTURE_ASSET_FILE_TYPES: readonly string[] = ['image/png', 'image/jpeg'];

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
 * records are checked by the caller, as a composed component's and a dataset's are. A model's and a texture's `file` is a media
 * record of their types (`MODEL_ASSET_FILE_TYPE`, `TEXTURE_ASSET_FILE_TYPES` with width and height), a model's `textures`
 * name texture assets; a source's `file` is a media record of any type with its `path` and `format`. Empty when the
 * shape is valid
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
    } else if (type === 'model' || type === 'texture') {
        problems.push(...fileAssetProblems(type, value, path));
    } else if (type === 'source') {
        problems.push(...sourceAssetProblems(value, path));
    } else {
        if (typeof value['model'] !== 'string') problems.push({ path: `${path}.model`, reason: 'must be the name of a model' });
        const records = value['records'];
        if (!isRecord(records)) problems.push({ path: `${path}.records`, reason: 'must be an object of records by key' });
        else for (const [key, record] of Object.entries(records)) if (!isRecord(record)) problems.push({ path: `${path}.records.${key}`, reason: 'a record must be an object' });
        if (type === 'image' && isRecord(records) && !isRecord(records['image'])) problems.push({ path: `${path}.records.image`, reason: 'an image holds its one record under "image"' });
    }
    return problems;
}

/** A model's or texture's file (a media record of its type) and a model's textures, bounds, clips and source */
function fileAssetProblems(type: 'model' | 'texture', value: JsonObject, path: string): AssetProblem[] {
    const problems: AssetProblem[] = [];
    const file = value['file'];
    const types = type === 'model' ? [MODEL_ASSET_FILE_TYPE] : TEXTURE_ASSET_FILE_TYPES;
    if (!isMediaRecord(file)) problems.push({ path: `${path}.file`, reason: 'must be a media record { type, codec, size, segments }' });
    else if (!types.includes(file.type)) problems.push({ path: `${path}.file.type`, reason: `must be ${types.join(' or ')}` });
    else if (type === 'texture' && (typeof file.width !== 'number' || typeof file.height !== 'number')) problems.push({ path: `${path}.file`, reason: 'a texture records its width and height' });
    if (type === 'texture') return problems;
    const textures = value['textures'];
    if (textures !== undefined) {
        if (!isRecord(textures)) problems.push({ path: `${path}.textures`, reason: 'must be an object from the GLB\'s image names to texture asset names' });
        else for (const [image, texture] of Object.entries(textures)) {
            if (typeof texture !== 'string' || texture.trim() === '') problems.push({ path: `${path}.textures.${image}`, reason: 'must name a texture asset of the same owner' });
        }
    }
    const bounds = value['bounds'];
    if (bounds !== undefined && !(Array.isArray(bounds) && bounds.length === 3 && bounds.every((size) => typeof size === 'number' && Number.isFinite(size) && size >= 0))) {
        problems.push({ path: `${path}.bounds`, reason: 'must be [x, y, z] sizes in metres' });
    }
    if (value['clips'] !== undefined && !stringList(value['clips'])) problems.push({ path: `${path}.clips`, reason: 'must be a list of clip names' });
    const colliders = value['colliders'];
    if (colliders !== undefined) {
        if (!Array.isArray(colliders)) problems.push({ path: `${path}.colliders`, reason: 'must be a list of colliders' });
        else colliders.forEach((collider, index) => {
            if (!isRecord(collider) || !(COLLIDER_SHAPES as readonly unknown[]).includes(collider['shape'])) problems.push({ path: `${path}.colliders.${index}`, reason: `must be a collider whose shape is one of ${COLLIDER_SHAPES.join(', ')}` });
        });
    }
    const source = value['source'];
    if (source !== undefined && (typeof source !== 'string' || source.trim() === '')) problems.push({ path: `${path}.source`, reason: 'must be a non-empty string' });
    return problems;
}

/** A source asset's file (a media record of any type), its path in the original package, its format and source */
function sourceAssetProblems(value: JsonObject, path: string): AssetProblem[] {
    const problems: AssetProblem[] = [];
    if (!isMediaRecord(value['file'])) problems.push({ path: `${path}.file`, reason: 'must be a media record { type, codec, size, segments }' });
    const at = value['path'];
    if (typeof at !== 'string' || at.trim() === '') problems.push({ path: `${path}.path`, reason: 'must be the file\'s path in the original package' });
    const format = value['format'];
    if (typeof format !== 'string' || !/^[a-z0-9]+$/.test(format)) problems.push({ path: `${path}.format`, reason: 'must be the file\'s extension in lower case, such as "fbx"' });
    const source = value['source'];
    if (source !== undefined && (typeof source !== 'string' || source.trim() === '')) problems.push({ path: `${path}.source`, reason: 'must be a non-empty string' });
    return problems;
}

/** The texture asset names a model asset's `textures` map names, in order; none for any other asset */
export function modelTextureNames(value: unknown): string[] {
    if (!isRecord(value) || value['type'] !== 'model' || !isRecord(value['textures'])) return [];
    return [...new Set(Object.values(value['textures']).filter((name): name is string => typeof name === 'string' && name !== ''))];
}

/** The words an asset is searched by: its name's words, title, summary, taxonomy, tags and purposes */
export function assetSearchWords(name: string, value: unknown): string {
    if (!isRecord(value)) return name;
    const words = [name.replace(/[.-]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'), value['title'], value['summary'], typeof value['taxonomy'] === 'string' ? value['taxonomy'].replace(/\./g, ' ') : undefined];
    for (const key of ['tags', 'purposes']) if (Array.isArray(value[key])) words.push(...(value[key] as JsonValue[]));
    return words.filter((word): word is string => typeof word === 'string' && word !== '').join(' ').toLowerCase();
}

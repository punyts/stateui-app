import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { isRigFamily, rigClipIssues, rigSkinIssues } from '../shape/rigs.js';
import type { JsonValue } from '../types.js';

const isObject = (value: JsonValue | undefined): value is { [key: string]: JsonValue } =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Each `mesh` with a `skin` object in a node tree, with its path under `path` */
function skinnedMeshes(node: JsonValue | undefined, path: string, found: { path: string; skin: JsonValue }[] = []): { path: string; skin: JsonValue }[] {
    if (!isObject(node)) return found;
    if (node['component'] === 'mesh' && isObject(node['skin'])) found.push({ path, skin: node['skin'] });
    const children = node['children'];
    if (isObject(children)) for (const [key, child] of Object.entries(children)) skinnedMeshes(child, `${path}.children.${key}`, found);
    return found;
}

/**
 * `SUI-RIG-BONES` for each way a skin of a composed component's tree breaks the component's rig family
 * (docs/design/scene-org.md); none when `rig` is not a family. `path` is where the tree is (`$.composed.walker`)
 */
export function composedRigErrors(rig: unknown, tree: JsonValue | undefined, path: string): BuildError[] {
    if (!isRigFamily(rig)) return [];
    return skinnedMeshes(tree, path).flatMap((mesh) =>
        rigSkinIssues(rig, mesh.skin).map((issue) => {
            const at = `${mesh.path}.skin.${issue.path}`;
            return buildError('SUI-RIG-BONES', { name: issue.bone, path: at, other: rig, reason: issue.reason, statePath: at });
        })
    );
}

/**
 * `SUI-RIG-CLIP` for each bone a clip record keys that its family lacks: a record with a `rig` that names a family
 * and `keys` (the `universal.model.clip` model). `path` is where the records are, keyed by record key (`$.data.clips`)
 */
export function clipRigErrors(records: JsonValue | undefined, path: string): BuildError[] {
    if (!isObject(records)) return [];
    return Object.entries(records).flatMap(([key, record]) => {
        if (!isObject(record) || !isRigFamily(record['rig'])) return [];
        const family = record['rig'];
        return rigClipIssues(family, record['keys']).map((issue) => {
            const at = `${path}.${key}.keys.${issue.path}`;
            return buildError('SUI-RIG-CLIP', { name: issue.bone, path: `${path}.${key}`, other: family, statePath: at });
        });
    });
}

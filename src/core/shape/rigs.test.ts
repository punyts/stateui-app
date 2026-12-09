import { describe, expect, it } from 'vitest';
import { clipRigErrors, composedRigErrors } from '../assemble/rigChecks.js';
import { socketsProblem } from '../convention/sockets.js';
import type { JsonValue } from '../types.js';
import { MAX_REST_ANGLE, RIG_FAMILIES, RIG_FAMILY_NAMES, isRigFamily, rigClipIssues, rigSkinIssues } from './rigs.js';
import type { RigFamilyName } from './rigs.js';

/** A skeleton of the family: each bone from the end of its parent along its rest direction */
function skeletonOf(family: RigFamilyName): { bones: Record<string, { parent?: string; head: number[]; tail: number[] }> } {
    const bones: Record<string, { parent?: string; head: number[]; tail: number[] }> = {};
    const place = (name: string): number[] => {
        const existing = bones[name];
        if (existing !== undefined) return existing.tail;
        const rest = RIG_FAMILIES[family][name];
        if (rest === undefined) throw new Error(name);
        const head = rest.parent === undefined ? [0, 1, 0] : place(rest.parent);
        const tail = head.map((value, index) => value + 0.1 * (rest.direction[index] ?? 0));
        bones[name] = { ...(rest.parent !== undefined && { parent: rest.parent }), head, tail };
        return tail;
    };
    for (const name of Object.keys(RIG_FAMILIES[family])) place(name);
    return { bones };
}

describe('the rig families', () => {
    it('should name six families with their bone counts', () => {
        // Act
        const counts = RIG_FAMILY_NAMES.map((family) => Object.keys(RIG_FAMILIES[family]).length);

        // Assert
        expect(RIG_FAMILY_NAMES).toEqual(['biped', 'quadruped', 'bird', 'chain', 'hand', 'arm']);
        expect(counts).toEqual([21, 25, 20, 12, 16, 7]);
        expect(isRigFamily('biped')).toBe(true);
        expect(isRigFamily('octopus')).toBe(false);
    });

    it('should find no issue in a skeleton built along each family\'s rest directions, with an x-prefixed extra bone', () => {
        // Arrange
        const skins = RIG_FAMILY_NAMES.map((family) => {
            const skin = skeletonOf(family);
            const root = Object.keys(skin.bones)[0] ?? '';
            skin.bones['xExtra'] = { parent: root, head: [0, 1, 0], tail: [0, 2, 0] };
            return [family, skin] as const;
        });

        // Act
        const issues = skins.map(([family, skin]) => rigSkinIssues(family, skin as unknown as JsonValue));

        // Assert
        expect(issues).toEqual(RIG_FAMILY_NAMES.map(() => []));
    });

    it('should report a missing bone, a wrong parent, a turned bone and an unprefixed extra bone', () => {
        // Arrange
        const skin = skeletonOf('biped');
        const turned = Object.entries(RIG_FAMILIES.biped).find(([, rest]) => rest.parent !== undefined)?.[0] ?? '';
        const reparented = Object.entries(RIG_FAMILIES.biped).filter(([, rest]) => rest.parent !== undefined)[1]?.[0] ?? '';
        const missing = Object.keys(RIG_FAMILIES.biped).at(-1) ?? '';
        const bone = skin.bones[turned];
        if (bone === undefined) throw new Error(turned);
        const [dx, dy, dz] = RIG_FAMILIES.biped[turned]?.direction ?? [0, 1, 0];
        const angle = ((MAX_REST_ANGLE + 30) * Math.PI) / 180;
        const side = Math.abs(dy) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        bone.tail = bone.head.map((value, index) => value + Math.cos(angle) * [dx, dy, dz][index]! + Math.sin(angle) * side[index]!);
        skin.bones[reparented] = { ...skin.bones[reparented]!, parent: missing === reparented ? turned : missing };
        delete skin.bones[missing];
        skin.bones['tailBone'] = { parent: turned, head: [0, 0, 0], tail: [0, 1, 0] };

        // Act
        const issues = rigSkinIssues('biped', skin as unknown as JsonValue);

        // Assert
        expect(issues.map((issue) => issue.bone).sort()).toEqual([missing, reparented, turned, 'tailBone'].sort());
    });

    it('should report each posed bone of a clip that its family lacks, x-prefixed ones included', () => {
        // Arrange
        const bone = Object.keys(RIG_FAMILIES.hand)[1] ?? '';
        const keys = [{ at: 0, pose: { [bone]: [10, 0, 0] } }, { at: 1, pose: { wingL: [0, 0, 20], xHair: [5, 0, 0] } }];

        // Act
        const issues = rigClipIssues('hand', keys);

        // Assert
        expect(issues).toEqual([
            { path: '1.pose.wingL', bone: 'wingL', reason: 'is not a hand bone' },
            { path: '1.pose.xHair', bone: 'xHair', reason: 'is not a hand bone' }
        ]);
    });

    it('should give SUI-RIG-BONES for a skinned mesh of a rigged composed tree and SUI-RIG-CLIP for a clip record', () => {
        // Arrange
        const skin = skeletonOf('arm');
        skin.bones['claw'] = { parent: Object.keys(skin.bones)[0] ?? '', head: [0, 0, 0], tail: [0, 1, 0] };
        const tree = { component: 'group3d', children: { body: { component: 'mesh', skin } } } as unknown as JsonValue;
        const records = { pick: { rig: 'arm', duration: 1000, keys: [{ at: 0, pose: { spine: [0, 0, 0] } }] }, door: { duration: 500, keys: [{ at: 0, rotation: [0, 90, 0] }] } };

        // Act
        const bones = composedRigErrors('arm', tree, '$.composed.robot');
        const unrigged = composedRigErrors(undefined, tree, '$.composed.robot');
        const clips = clipRigErrors(records, '$.data.clips');

        // Assert
        expect(bones.map((error) => [error.code, error.statePath])).toEqual([['SUI-RIG-BONES', '$.composed.robot.children.body.skin.bones.claw']]);
        expect(unrigged).toEqual([]);
        expect(clips.map((error) => [error.code, error.statePath])).toEqual([['SUI-RIG-CLIP', '$.data.clips.pick.keys.0.pose.spine']]);
    });

    it('should accept named sockets with an optional facing and refuse a bad name, point or facing', () => {
        // Act
        const problems = [
            socketsProblem({ seat: { at: [0, 0.45, 0], facing: [0, 0, 1] }, top: { at: [0, 0.9, 0] } }),
            socketsProblem({ '1seat': { at: [0, 0, 0] } }),
            socketsProblem({ seat: { at: [0, 2000, 0] } }),
            socketsProblem({ seat: { at: [0, 0, 0], facing: [0, 0, 0] } }),
            socketsProblem({ seat: { at: [0, 0, 0], up: [0, 1, 0] } }),
            socketsProblem([])
        ];

        // Assert
        expect(problems[0]).toBeUndefined();
        expect(problems.slice(1).every((problem) => typeof problem === 'string')).toBe(true);
    });
});

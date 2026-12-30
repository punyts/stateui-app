import { describe, expect, it } from 'vitest';
import { isKeyName } from '../blueprint/declaration.js';
import { readBlueprint } from '../blueprint/read.js';
import type { PartKind } from '../blueprint/types.js';
import { readPattern } from '../convention/patterns.js';
import type { BuildError } from '../errors/index.js';
import { readModule } from '../logic/modules.js';
import { readReference } from '../models/reference.js';
import type { JsonObject } from '../types.js';
import { VERSIONED_KINDS } from './hash.js';
import { planRelease } from './release.js';

const versionMessages = (errors: readonly BuildError[]): string[] => errors.map((error) => error.message).filter((message) => message.includes('@version'));

/** A body with a released `@version` of its own content */
function released(kind: PartKind, body: JsonObject): JsonObject {
    return { ...body, '@version': planRelease(kind, body, { revision: 1 }).next as unknown as JsonObject };
}

describe('@version on every kind', () => {
    it('should version every part kind', () => {
        // Assert
        expect([...VERSIONED_KINDS]).toEqual(['apps', 'themes', 'logic', 'models', 'references', 'lenses', 'data', 'components', 'patterns', 'assets', 'bundles', 'prompts']);
    });

    it('should let an app, a logic module and a pattern carry @version and check it', () => {
        // Arrange
        const app: JsonObject = { start: 'main', app: { component: 'app' }, screens: { main: { root: { component: 'panel' } } } };
        const module: JsonObject = { needs: {}, rules: {} };
        const pattern: JsonObject = { kind: 'screen', summary: 'A plain screen', purposes: ['plain screen'], tree: { component: 'panel' }, slots: {} };
        const broken = { version: '1', hash: 'x', revision: 1 };

        // Act
        const kept = [
            versionMessages(readBlueprint(released('apps', app)).errors),
            versionMessages(readModule(released('logic', module)).errors),
            versionMessages(readPattern(released('patterns', pattern), 'plain.json', 'screen').errors)
        ];
        const refused = [
            versionMessages(readBlueprint({ ...app, '@version': broken }).errors),
            versionMessages(readModule({ ...module, '@version': broken }).errors),
            versionMessages(readPattern({ ...pattern, '@version': broken }, 'plain.json', 'screen').errors)
        ];

        // Assert
        expect(kept).toEqual([[], [], []]);
        expect(refused.map((messages) => messages[0])).toEqual([
            'Version at $.@version.version is not valid: must be a semantic version such as 1.2.0',
            'Version at $.@version.version is not valid: must be a semantic version such as 1.2.0',
            'Version at $.@version.version is not valid: must be a semantic version such as 1.2.0'
        ]);
    });
});

describe('key names', () => {
    it('should refuse the names a prototype answers to, as key names and as reference codes', () => {
        // Act
        const names = ['__proto__', 'constructor', 'prototype', 'name'].map((name) => isKeyName(name));
        const codes = readReference(JSON.parse('{"values":{"constructor":{"label":"C"},"__proto__":{"label":"P"}}}'));

        // Assert
        expect(names).toEqual([false, false, false, true]);
        expect(codes.errors.map((error) => error.message)).toEqual([
            'Reference set at $.values.constructor is not valid: code "constructor" must be a key name',
            'Reference set at $.values.__proto__ is not valid: code "__proto__" must be a key name'
        ]);
    });
});

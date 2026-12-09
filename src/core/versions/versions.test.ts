import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../types.js';
import { formatAddress, parseAddress, parsePartReference } from './address.js';
import { versionBump } from './bump.js';
import { canonicalJson } from './canonical.js';
import { partHash, versionProblems } from './hash.js';
import { mergeDerived, planRelease } from './release.js';
import { compareVersions, derivedVersion, formatVersion, maxSatisfying, parseVersion, pinnedVersion, satisfies } from './semver.js';
import { sha256Text } from './sha256.js';

const v = (text: string) => {
    const version = parseVersion(text);
    if (version === undefined) throw new Error(`not a version: ${text}`);
    return version;
};

describe('sha256Text', () => {
    it('should give the FIPS 180-4 digests of the empty string, "abc" and a two-block message', () => {
        // Act
        const digests = ['', 'abc', 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'].map(sha256Text);

        // Assert
        expect(digests).toEqual([
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
            '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
        ]);
    });
});

describe('canonicalJson', () => {
    it('should print numbers, strings and nesting as JCS does but keep key order', () => {
        // Act
        const text = canonicalJson({ b: 1e21, a: [-0, 0.1, 'é\n'], c: { z: true, y: null } });

        // Assert
        expect(text).toBe('{"b":1e+21,"a":[0,0.1,"é\\n"],"c":{"z":true,"y":null}}');
    });

    it('should refuse a number JSON cannot hold', () => {
        // Act and Assert
        expect(() => canonicalJson({ a: Number.NaN })).toThrow(TypeError);
    });

    it('should refuse a lone surrogate in a string or a key and keep a pair', () => {
        // Act and Assert
        expect(() => canonicalJson({ a: '\uD800' })).toThrow(TypeError);
        expect(() => canonicalJson({ ['x\uDC00']: 1 })).toThrow(TypeError);
        expect(canonicalJson({ a: '\uD83D\uDE00' })).toBe('{"a":"\uD83D\uDE00"}');
    });
});

describe('semver', () => {
    it('should order releases and pre-releases and ignore build metadata', () => {
        // Arrange
        const texts = ['1.0.0', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta', '0.9.9', '1.0.0+rodger.2'];

        // Act
        const sorted = [...texts].sort((a, b) => compareVersions(v(a), v(b)) || a.localeCompare(b));

        // Assert
        expect(sorted).toEqual(['0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta', '1.0.0', '1.0.0+rodger.2']);
    });

    it('should match caret, tilde, exact and any ranges, a derived version as its base', () => {
        // Act
        const matches = [
            satisfies(v('4.2.0'), '^4.1.0'),
            satisfies(v('5.0.0'), '^4.1.0'),
            satisfies(v('0.2.5'), '^0.2.0'),
            satisfies(v('0.3.0'), '^0.2.0'),
            satisfies(v('4.1.9'), '~4.1.0'),
            satisfies(v('4.1.1+rodger.2'), '4.1.1'),
            satisfies(v('2.0.0-rc.1'), '^1.0.0'),
            satisfies(v('7.0.0'), '*')
        ];

        // Assert
        expect(matches).toEqual([true, false, true, false, true, true, false, true]);
        expect(maxSatisfying(['4.1.0', '4.3.2', '5.0.0', 'x'], '^4.0.0')).toBe('4.3.2');
    });

    it('should give a tie between a base and a version derived from it to the base', () => {
        // Act
        const derivedFirst = maxSatisfying(['4.1.1+rodger.2', '4.1.1', '4.0.0'], '^4.0.0');
        const baseFirst = maxSatisfying(['4.1.1', '4.1.1+rodger.2'], '^4.0.0');

        // Assert
        expect([derivedFirst, baseFirst]).toEqual(['4.1.1', '4.1.1']);
    });

    it('should name derived and pinned versions in build metadata', () => {
        // Act
        const derived = formatVersion(derivedVersion(v('4.1.1'), 'rodger', 2));
        const pinned = formatVersion(pinnedVersion(v('4.1.1'), `sha256:${'ab'.repeat(32)}`));

        // Assert
        expect(derived).toBe('4.1.1+rodger.2');
        expect(pinned).toBe('4.1.1+abababababab');
        expect(parseVersion('01.0.0')).toBeUndefined();
    });
});

describe('addresses', () => {
    it('should read library addresses with a scope or a vertical, and references with ranges', () => {
        // Act
        const address = parseAddress('library.model.science.observation.measurement');
        const vertical = parseAddress('library.model.industry.healthcare.encounter.visit');
        const reference = parsePartReference('library.model.common.party.party@^1.0.0');

        // Assert
        expect(address).toEqual({ owner: 'library', kind: 'model', scope: 'science', subject: 'observation', name: 'measurement' });
        expect(formatAddress(vertical as never)).toBe('library.model.industry.healthcare.encounter.visit');
        expect(reference?.range).toBe('^1.0.0');
        expect(parsePartReference('party')).toEqual({ target: 'party' });
        expect([parseAddress('library.model.cooking.recipe.dish'), parsePartReference('party@latest'), parsePartReference('Party')]).toEqual([undefined, undefined, undefined]);
    });

    it('should read the address of a bundle', () => {
        // Act
        const address = parseAddress('library.bundle.business.order.bundle');

        // Assert
        expect(address).toEqual({ owner: 'library', kind: 'bundle', scope: 'business', subject: 'order', name: 'bundle' });
    });
});

describe('partHash', () => {
    it('should cover kind, base and content in their key order, and not the version', () => {
        // Arrange
        const body: JsonObject = { fields: { a: { type: 'string' }, b: { type: 'number' } } };
        const reordered: JsonObject = { fields: { b: { type: 'number' }, a: { type: 'string' } } };
        const released: JsonObject = { ...body, '@version': { version: '1.0.0', hash: `sha256:${'0'.repeat(64)}`, revision: 1 } };

        // Act
        const hash = partHash('models', body);

        // Assert
        expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(partHash('models', released)).toBe(hash);
        expect(partHash('models', reordered)).not.toBe(hash);
        expect(partHash('references', body)).not.toBe(hash);
        expect(partHash('models', body, 'library.model.common.party.party@1.0.0')).not.toBe(hash);
    });

    it('should report a malformed @version', () => {
        // Act
        const problems = versionProblems({ '@version': { version: '1.0', hash: 'md5:x', base: 'party@^1.0.0', revision: 0 } }, 'models');

        // Assert
        expect(problems.map((problem) => problem.statePath ?? problem.message)).toEqual([
            'Version at $.@version.version is not valid: must be a semantic version such as 1.2.0',
            'Version at $.@version.hash is not valid: must be sha256: and 64 hex digits',
            'Version at $.@version.base is not valid: must be a part reference with an exact version',
            'Version at $.@version.revision is not valid: must be the revision of the release, a positive integer'
        ]);
    });

    it('should keep the @version a release plans, and refuse one whose revision is not a positive integer', () => {
        // Arrange
        const body: JsonObject = { fields: { a: { type: 'string' } } };
        const next = planRelease('models', body, { revision: 3 }).next as unknown as JsonObject;

        // Act
        const kept = versionProblems({ ...body, '@version': next }, 'models');
        const refused = versionProblems({ ...body, '@version': { ...next, revision: 1.5 } }, 'models');

        // Assert
        expect(next['revision']).toBe(3);
        expect(kept).toEqual([]);
        expect(refused.map((problem) => problem.message)).toEqual(['Version at $.@version.revision is not valid: must be the revision of the release, a positive integer']);
    });
});

describe('versionBump', () => {
    const MODEL: JsonObject = { summary: 'An order', fields: { total: { type: 'number', validators: { range: { min: 0 } } }, note: { type: 'string' } }, subtypes: { sale: { fields: {} } } };

    it('should judge model changes by what they do to data', () => {
        // Arrange
        const cases: Array<[string, JsonObject]> = [
            ['major', { ...MODEL, fields: { total: { type: 'number' } } }],
            ['major', { ...MODEL, fields: { ...(MODEL['fields'] as JsonObject), due: { type: 'date', required: true } } }],
            ['major', { ...MODEL, fields: { total: { type: 'integer' }, note: { type: 'string' } } }],
            ['minor', { ...MODEL, fields: { ...(MODEL['fields'] as JsonObject), due: { type: 'date' } } }],
            ['minor', { ...MODEL, subtypes: { sale: { fields: {} }, purchase: { fields: {} } } }],
            ['minor', { ...MODEL, fields: { note: { type: 'string' }, total: { type: 'number', validators: { range: { min: 0 } } } } }],
            ['patch', { ...MODEL, summary: 'A customer order' }],
            ['patch', { ...MODEL, fields: { total: { type: 'number' }, note: { type: 'string' } } }],
            ['none', structuredClone(MODEL)]
        ];

        // Act
        const bumps = cases.map(([, after]) => versionBump('models', MODEL, after).bump);

        // Assert
        expect(bumps).toEqual(cases.map(([bump]) => bump));
    });

    it('should judge reference sets and lenses', () => {
        // Arrange
        const set: JsonObject = { values: { open: { label: 'Open' }, done: { label: 'Done' } } };

        // Act
        const bumps = [
            versionBump('references', set, { values: { open: { label: 'Open' } } }).bump,
            versionBump('references', set, { values: { open: { label: 'Open' }, done: { label: 'Done' }, held: { label: 'Held' } } }).bump,
            versionBump('references', set, { values: { open: { label: 'Opened' }, done: { label: 'Done' } } }).bump,
            versionBump('lenses', { from: 'a', to: 'b', operations: [] }, { from: 'a', to: 'c', operations: [] }).bump
        ];

        // Assert
        expect(bumps).toEqual(['major', 'minor', 'patch', 'major']);
    });

    it('should judge a bundle by the parts it names', () => {
        // Arrange
        const bundle: JsonObject = { title: 'Orders', summary: 'Orders and their items', sources: [], parts: { models: ['business.order.order', 'business.order.item'] } };

        // Act
        const bumps = [
            versionBump('bundles', bundle, { ...bundle, parts: { models: ['business.order.order'] } }).bump,
            versionBump('bundles', bundle, { ...bundle, parts: { models: ['business.order.order', 'business.order.item'], data: ['business.order.orders'] } }).bump,
            versionBump('bundles', bundle, { ...bundle, title: 'Sales orders' }).bump,
            versionBump('bundles', { ...bundle, terms: { licence: 'free' } }, { ...bundle, terms: { licence: 'free', credit: 'Ours' } }).bump,
            versionBump('bundles', { ...bundle, terms: { licence: 'free' } }, { ...bundle, terms: { licence: 'sale', price: { amount: 100, currency: 'USD' } } }).bump
        ];

        // Assert
        expect(bumps).toEqual(['major', 'minor', 'patch', 'patch', 'minor']);
    });
});

describe('planRelease', () => {
    it('should release 1.0.0 first, keep the version while the hash holds and bump by the diff after', () => {
        // Arrange
        const body: JsonObject = { fields: { name: { type: 'string' } } };
        const first = planRelease('models', body, { revision: 4 });
        const released: JsonObject = { ...body, '@version': first.next as unknown as JsonObject };
        const edited: JsonObject = { ...released, fields: { name: { type: 'string' }, age: { type: 'integer' } } };

        // Act
        const again = planRelease('models', released, { revision: 5, released: body });
        const next = planRelease('models', edited, { revision: 6, released: body });

        // Assert
        expect([first.version, first.unchanged, first.first, first.bump]).toEqual(['1.0.0', false, true, undefined]);
        expect([again.version, again.unchanged, again.bump]).toEqual(['1.0.0', true, 'none']);
        expect([next.version, next.bump, next.previous?.version]).toEqual(['1.1.0', 'minor', '1.0.0']);
        expect(next.changes).toEqual([{ path: '$.fields.age', bump: 'minor', reason: 'an optional field was added' }]);
        expect([first.next.revision, next.next.revision]).toEqual([4, 6]);
    });

    it('should release a major version when the history no longer has the released body', () => {
        // Arrange
        const body: JsonObject = { fields: { name: { type: 'string' } } };
        const first = planRelease('models', body, { revision: 1 });
        const edited: JsonObject = { fields: { name: { type: 'string' }, age: { type: 'integer' } }, '@version': first.next as unknown as JsonObject };

        // Act
        const next = planRelease('models', edited, { revision: 90 });

        // Assert
        expect([next.version, next.bump]).toEqual(['2.0.0', 'major']);
        expect(next.changes).toEqual([{ path: '$', bump: 'major', reason: 'the released body is no longer in the history' }]);
    });

    it('should number an owner\'s edits of a base as derived versions, never newer than the base', () => {
        // Arrange
        const base = 'library.model.business.accounting.fundLedger@4.1.1';
        const body: JsonObject = { fields: { fund: { type: 'string' } } };
        const first = planRelease('models', body, { base, owner: 'rodger', revision: 1 });
        const edited: JsonObject = { fields: { fund: { type: 'string' }, grant: { type: 'string' } }, '@version': first.next as unknown as JsonObject };

        // Act
        const second = planRelease('models', edited, { revision: 2, released: body });

        // Assert
        expect([first.version, first.first, first.bump]).toEqual(['4.1.1+rodger.1', true, undefined]);
        expect([second.version, second.first, second.bump]).toEqual(['4.1.1+rodger.2', undefined, 'minor']);
        expect(() => planRelease('models', body, { base, revision: 1 })).toThrow(RangeError);
    });
});

describe('mergeDerived', () => {
    it('should take what one side changed, keep the edit where both did and list those paths', () => {
        // Arrange
        const base: JsonObject = { summary: 'Funds', fields: { fund: { type: 'string' }, amount: { type: 'number' } } };
        const upstream: JsonObject = { summary: 'Restricted funds', fields: { fund: { type: 'string', label: 'Fund' }, amount: { type: 'integer' }, year: { type: 'integer' } } };
        const edit: JsonObject = { summary: 'Funds', fields: { fund: { type: 'string' }, amount: { type: 'string' }, donor: { type: 'string' } } };

        // Act
        const { merged, conflicts } = mergeDerived(base, upstream, edit);

        // Assert
        expect(merged).toEqual({
            summary: 'Restricted funds',
            fields: { fund: { type: 'string', label: 'Fund' }, amount: { type: 'string' }, year: { type: 'integer' }, donor: { type: 'string' } }
        });
        expect(conflicts.map((conflict) => conflict.message)).toEqual(['The edit and the upstream both changed $.fields.amount.type; the edit is kept']);
    });

    it("should keep the edit's key order with upstream's new keys after their upstream predecessor", () => {
        // Arrange
        const base: JsonObject = { fields: { a: { type: 'string' }, b: { type: 'string' }, c: { type: 'string' } } };
        const upstream: JsonObject = { fields: { a: { type: 'string' }, b: { type: 'string' }, added: { type: 'string' }, c: { type: 'string', label: 'C' } } };
        const edit: JsonObject = { fields: { c: { type: 'string' }, b: { type: 'string' }, a: { type: 'string' } } };

        // Act
        const { merged, conflicts } = mergeDerived(base, upstream, edit);

        // Assert
        expect(Object.keys(merged['fields'] as JsonObject)).toEqual(['c', 'b', 'added', 'a']);
        expect((merged['fields'] as JsonObject)['c']).toEqual({ type: 'string', label: 'C' });
        expect(conflicts).toEqual([]);
    });

    it("should take upstream's order when only upstream reordered, and report keys both sides reordered differently", () => {
        // Arrange
        const base: JsonObject = { fields: { a: { type: 'string' }, b: { type: 'string' }, c: { type: 'string' } } };
        const upstream: JsonObject = { fields: { c: { type: 'string' }, a: { type: 'string' }, b: { type: 'string' } } };
        const adds: JsonObject = { fields: { a: { type: 'string' }, own: { type: 'string' }, b: { type: 'string' }, c: { type: 'integer' } } };
        const reorders: JsonObject = { fields: { b: { type: 'string' }, a: { type: 'string' }, c: { type: 'string' } } };

        // Act
        const upstreamOrder = mergeDerived(base, upstream, adds);
        const both = mergeDerived(base, upstream, reorders);

        // Assert
        expect(Object.keys(upstreamOrder.merged['fields'] as JsonObject)).toEqual(['c', 'a', 'own', 'b']);
        expect(upstreamOrder.conflicts).toEqual([]);
        expect(Object.keys(both.merged['fields'] as JsonObject)).toEqual(['b', 'a', 'c']);
        expect(both.conflicts.map((conflict) => conflict.message)).toEqual(['The edit and the upstream both changed $.fields (key order); the edit is kept']);
    });

    it('should merge a key named __proto__ as a plain key, never as a prototype', () => {
        // Arrange
        const base = JSON.parse('{"values":{"a":1}}') as JsonObject;
        const upstream = JSON.parse('{"values":{"a":1,"__proto__":{"admin":true}}}') as JsonObject;
        const edit = JSON.parse('{"values":{"a":2}}') as JsonObject;

        // Act
        const { merged } = mergeDerived(base, upstream, edit);

        // Assert
        const values = merged['values'] as JsonObject;
        expect(Object.keys(values)).toEqual(['a', '__proto__']);
        expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
        expect((values as Record<string, unknown>)['admin']).toBeUndefined();
    });
});

import { createStreamUrls, isGrant, isStreamsSource, streamSteps } from './streamUrl.js';

const URL_BASE = 'https://magnetic.example/paths/1000000001/instance/0b6e8c1a-3f1e-4a52-9a43-2f4f1c8f2d10';
const GRANT = 'eyJhIjoxfQ.c2lnbmF0dXJl';

describe('streamSteps', () => {
    it('should give the steps of a path under the app, its screens or its data', () => {
        // Act and Assert
        expect(streamSteps('$.data.docs.records.r1.photo')).toEqual(['data', 'docs', 'records', 'r1', 'photo']);
        expect(streamSteps('$.screens.home.children.player.file')).toEqual(['screens', 'home', 'children', 'player', 'file']);
        expect(streamSteps('$.data.list.3')).toEqual(['data', 'list', '3']);
    });

    it.each([
        ['$'],
        ['$.runtime.icons'],
        ['$.server.keys'],
        ['$.data.a b'],
        ['$.data..a'],
        ['$.data.__proto__'],
        ['$.data.a.constructor'],
        ['data.a'],
        [5]
    ])('should refuse %s', (path) => {
        // Act and Assert
        expect(streamSteps(path)).toBeUndefined();
    });
});

describe('createStreamUrls', () => {
    it('should give the URL of a path under the streams URL with the grant', () => {
        // Arrange
        const urls = createStreamUrls();

        // Act
        urls.set({ url: `${URL_BASE}/`, grant: GRANT });

        // Assert
        expect(urls.streamUrl('$.data.docs.records.r1.photo')).toBe(`${URL_BASE}/data/docs/records/r1/photo?g=${GRANT}`);
        expect(urls.streamUrl('$.runtime.x')).toBeUndefined();
    });

    it('should give no URL before a load names the streams, and take a new grant only after', () => {
        // Arrange
        const urls = createStreamUrls();

        // Act
        urls.grant(GRANT);
        const before = urls.streamUrl('$.data.a');
        urls.set({ url: URL_BASE });
        const plain = urls.streamUrl('$.data.a');
        urls.grant('bmV3.Z3JhbnQ');

        // Assert
        expect(before).toBeUndefined();
        expect(plain).toBe(`${URL_BASE}/data/a`);
        expect(urls.streamUrl('$.data.a')).toBe(`${URL_BASE}/data/a?g=bmV3.Z3JhbnQ`);
    });
});

describe('isStreamsSource', () => {
    it('should take a URL and an optional grant only', () => {
        // Act and Assert
        expect(isStreamsSource({ url: URL_BASE, grant: GRANT })).toBe(true);
        expect(isStreamsSource({ url: URL_BASE })).toBe(true);
        expect(isStreamsSource({ url: `${URL_BASE}?x=1` })).toBe(false);
        expect(isStreamsSource({ url: 'ftp://host/a' })).toBe(false);
        expect(isStreamsSource({ url: URL_BASE, more: 1 })).toBe(false);
        expect(isGrant('not a grant')).toBe(false);
    });
});

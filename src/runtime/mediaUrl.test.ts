import { assetMediaSteps, createMediaUrls, isGrant, isPathsSource, mediaSteps } from './mediaUrl.js';

const URL_BASE = 'https://magnetic.example/paths/1000000001/instance/0b6e8c1a-3f1e-4a52-9a43-2f4f1c8f2d10';
const GRANT = 'eyJhIjoxfQ.c2lnbmF0dXJl';

describe('mediaSteps', () => {
    it('should give the steps of a path under the app, its screens or its data', () => {
        // Act and Assert
        expect(mediaSteps('$.data.docs.records.r1.photo')).toEqual(['data', 'docs', 'records', 'r1', 'photo']);
        expect(mediaSteps('$.screens.home.children.player.file')).toEqual(['screens', 'home', 'children', 'player', 'file']);
        expect(mediaSteps('$.data.list.3')).toEqual(['data', 'list', '3']);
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
        expect(mediaSteps(path)).toBeUndefined();
    });
});

describe('createMediaUrls', () => {
    it('should give the URL of a path under the paths URL with the grant', () => {
        // Arrange
        const urls = createMediaUrls();

        // Act
        urls.set({ url: `${URL_BASE}/`, grant: GRANT });

        // Assert
        expect(urls.mediaUrl('$.data.docs.records.r1.photo')).toBe(`${URL_BASE}/data/docs/records/r1/photo?g=${GRANT}`);
        expect(urls.mediaUrl('$.runtime.x')).toBeUndefined();
    });

    it('should give no URL before a load names the paths, and take a new grant only after', () => {
        // Arrange
        const urls = createMediaUrls();

        // Act
        urls.grant(GRANT);
        const before = urls.mediaUrl('$.data.a');
        urls.set({ url: URL_BASE });
        const plain = urls.mediaUrl('$.data.a');
        urls.grant('bmV3.Z3JhbnQ');

        // Assert
        expect(before).toBeUndefined();
        expect(plain).toBe(`${URL_BASE}/data/a`);
        expect(urls.mediaUrl('$.data.a')).toBe(`${URL_BASE}/data/a?g=bmV3.Z3JhbnQ`);
    });
});

describe('isPathsSource', () => {
    it('should take a URL and an optional grant only', () => {
        // Act and Assert
        expect(isPathsSource({ url: URL_BASE, grant: GRANT })).toBe(true);
        expect(isPathsSource({ url: URL_BASE })).toBe(true);
        expect(isPathsSource({ url: `${URL_BASE}?x=1` })).toBe(false);
        expect(isPathsSource({ url: 'ftp://host/a' })).toBe(false);
        expect(isPathsSource({ url: URL_BASE, more: 1 })).toBe(false);
        expect(isGrant('not a grant')).toBe(false);
    });
});

describe('assetMediaSteps', () => {
    it('should give the steps of a record under $.runtime.assets, and nothing for any other path', () => {
        // Act and assert
        expect(assetMediaSteps('$.runtime.assets.synty.darkFantasy.wagon.file')).toEqual(['synty', 'darkFantasy', 'wagon', 'file']);
        expect(assetMediaSteps('$.runtime.icons.a')).toBeUndefined();
        expect(assetMediaSteps('$.data.a')).toBeUndefined();
        expect(assetMediaSteps('$.runtime.assets.__proto__.file')).toBeUndefined();
    });
});

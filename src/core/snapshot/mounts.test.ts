import { isMountPath, mountedLayers, mountOf } from './mounts.js';
import type { MountLayer } from './mounts.js';

describe('mounts', () => {
    it('should take app and screen paths as mount paths and refuse data, a bare screens, the root and integer-like or __proto__ steps', () => {
        // Arrange
        const paths = ['$.app.title', '$.screens.home', '$.screens.home.children.greeting', '$.data.items', '$.screens', '$', '$.screens.home.children.0', '$.app.__proto__'];

        // Act
        const taken = paths.map(isMountPath);

        // Assert
        expect(taken).toEqual([true, true, true, false, false, false, false, false]);
    });

    it('should lay the instance first when the mounts do not place it, and each branch at its path', () => {
        // Arrange
        const instance = { app: {}, screens: { home: { _text: 'mine' } } };
        const mounts: MountLayer[] = [{ path: '$.screens.home.children.a', value: { _text: 'shared' } }, { path: '$.app.title', value: 'Hi' }];

        // Act
        const layers = mountedLayers(instance, mounts);

        // Assert
        expect(layers).toEqual([
            instance,
            { app: {}, screens: { home: { children: { a: { _text: 'shared' } } } } },
            { app: { title: 'Hi' }, screens: {} }
        ]);
    });

    it('should lay the instance where own stands and skip a mount that heard nothing', () => {
        // Arrange
        const instance = { app: {}, screens: {} };
        const mounts: MountLayer[] = [{ path: '$.app.title' }, { path: '$.app.note', value: 'n' }, { own: true }];

        // Act
        const layers = mountedLayers(instance, mounts);

        // Assert
        expect(layers).toEqual([{ app: { note: 'n' }, screens: {} }, instance]);
    });

    it('should send a write to the highest mount above the instance that holds the path, else to the instance', () => {
        // Arrange
        const mounts: MountLayer[] = [{ path: '$.screens.home' }, { own: true }, { path: '$.screens.home.children' }, { path: '$.screens.list' }];

        // Act
        const targets = ['$.screens.home.children.a._text', '$.screens.home._text', '$.screens.list.x', '$.app.title'].map((path) => mountOf(path, mounts));

        // Assert
        expect(targets).toEqual([2, 'own', 3, 'own']);
    });
});

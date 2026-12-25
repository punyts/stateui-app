import { createStore } from '@punyts/state';
import { setWithParents } from './setWithParents.js';

describe('setWithParents', () => {
    it('should write a value below missing parents with the objects that lead to it', () => {
        // Arrange
        const store = createStore({ data: {}, work: { other: 1 } });

        // Act
        const done = setWithParents(store as never, '$.work.screens.settings.columns', 3);

        // Assert
        expect(done).toBe(true);
        expect(store.get('$.work')).toEqual({ other: 1, screens: { settings: { columns: 3 } } });
    });

    it('should write a value whose parent is held at its own path, keeping its siblings', () => {
        // Arrange
        const store = createStore({ work: { screens: { list: [], app: '' } } });

        // Act
        setWithParents(store as never, '$.work.screens.app', 'shop');

        // Assert
        expect(store.get('$.work.screens')).toEqual({ list: [], app: 'shop' });
    });
});

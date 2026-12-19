import { editorLibrary, editorSourceParts, nodeInfo, readScreens } from './reads.js';
import type { EditorSource, Library } from './reads.js';

const library: Library = {
    shapes: { panel: {}, text: {}, toolbar: { takesChildren: true }, button: {} },
    components: { text: { name: 'text', summary: 'Text', properties: {}, events: {}, tokens: [], layout: false, groups: {} } },
    locale: { library: {}, codes: [], overlays: () => ({}) }
};

const document = {
    screens: { home: { root: { component: 'panel', layout: { type: 'stack' }, children: { title: { component: 'text', _text: 'Hi', '@id': 'title' } } } } },
    start: 'home'
};

const source: EditorSource = { revision: 7, body: {}, parts: { uses: {}, datasets: {}, models: {} } };

describe('the editor reads', () => {
    it('should send a dataset of the scope parts as its model only, so no records leave', () => {
        // Arrange
        const parts = { uses: { notes: { dataset: 'notes' } }, datasets: { notes: { model: 'note', records: { n1: { title: 'secret' } } } }, models: { note: { fields: {} } } };

        // Act
        const sent = editorSourceParts(parts);

        // Assert
        expect(sent.datasets).toEqual({ notes: { model: 'note' } });
        expect(sent.models).toBe(parts.models);
    });

    it("should read a node with its name, settings, parent's layout and component, and none where there is no node", () => {
        // Act
        const node = nodeInfo(document, source, library, '$.screens.home.children.title');
        const missing = nodeInfo(document, source, library, '$.screens.home.children.nothing');

        // Assert
        expect(node).toMatchObject({ path: '$.screens.home.children.title', tree: 'home', revision: 7, id: 'title', settings: { _text: 'Hi' }, children: [], parentLayout: 'stack', component: { name: 'text' } });
        expect(missing).toBeUndefined();
    });

    it('should give a part of a parent that arranges its children itself, a toolbar, no parent layout', () => {
        // Arrange
        const bar = { screens: { home: { root: { component: 'toolbar', children: { save: { component: 'button' } } } } }, start: 'home' };

        // Act
        const node = nodeInfo(bar, source, library, '$.screens.home.children.save');

        // Assert
        expect(node?.parentLayout).toBeNull();
    });

    it("should read the screens with the revision, and make the library's file from the catalog and the components' texts", () => {
        // Arrange
        const catalog = { components: [{ name: 'text', locales: ['de'], shape: {} }] };

        // Act
        const screens = readScreens(document, 7);
        const file = editorLibrary(catalog, () => ({ summary: 'Text', properties: {}, events: {} }), (_name, code) => ({ hello: code }));

        // Assert
        expect(screens).toMatchObject({ revision: 7, start: 'home' });
        expect(file.components['text']).toEqual({ name: 'text', summary: 'Text', properties: {}, events: {}, tokens: [], layout: false, groups: {} });
        expect(file.overlays['de']).toEqual({ text: { de: { hello: 'de' } } });
    });

    it('should group the properties a component merged from a shared set: the shared ones and paint as look, transform and motion as motion', () => {
        // Arrange
        const catalog = {
            components: [{ name: 'circle', locales: [], shape: {}, shared: ['tone', 'hidden'] }],
            partials: { paint: ['fill'], transform: ['x'], motion: ['animate'], strip: ['scrollButtons'] }
        };
        const properties = { r: {}, fill: {}, x: {}, animate: {}, tone: {}, hidden: {}, scrollButtons: {} };

        // Act
        const file = editorLibrary(catalog, () => ({ summary: 'Circle', properties, events: [] }), () => undefined);

        // Assert
        expect(file.components['circle']?.groups).toEqual({ fill: 'look', x: 'motion', animate: 'motion', tone: 'look' });
    });
});

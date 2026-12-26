import { codeModelsOf, codePart, codeParts, editorCodeFor } from './viewReads.js';
import type { EditorSource } from './reads.js';

const BODY = {
    screens: { home: { title: 'Home', root: { component: 'panel', children: {} }, locales: { de: {} } } },
    uses: { themes: ['calm'], logic: { shared: {} }, data: { notes: { dataset: 'notes' } } },
    logic: { rules: {} }
};
const STORED: Record<string, { revision: number; body: Record<string, unknown> }> = {
    'themes:calm': { revision: 4, body: { '@part': 'themes.calm', tokens: { color: {} } } },
    'logic:shared': { revision: 7, body: { rules: { tick: { when: { path: '$.data.a' }, do: [] } } } },
    'models:note': { revision: 2, body: { extends: 'base', fields: { title: { type: 'string' } } } },
    'models:base': { revision: 1, body: { fields: { id: { type: 'string' } } } }
};

describe('editorCodeFor and codePart', () => {
    it("should carry the themes, modules and models an app uses at their revisions, a model's bases with it, and read each as the Code pane shows it", async () => {
        // Arrange
        const parts = { uses: { notes: { dataset: 'notes' } }, datasets: { notes: { model: 'note' } }, models: {} };
        const models = codeModelsOf({ revision: 9, body: BODY, parts } as EditorSource);

        // Act
        const code = await editorCodeFor(BODY, models, async (kind, name) => STORED[`${kind}:${name}`]);
        const source = { revision: 9, body: BODY, parts, code } as EditorSource;
        const document = { screens: { home: { title: 'Home', root: { component: 'panel', children: {} } } }, logic: { rules: { tick: {} } } };

        // Assert
        expect(models).toEqual(['note']);
        expect(Object.keys(code.models)).toEqual(['note', 'base']);
        expect(code.themes['calm']?.body['@part']).toBeUndefined();
        expect(codeParts(source).map((part) => `${part.kind}:${part.name}`)).toEqual(['screen:home', 'appLogic:logic', 'module:shared', 'theme:calm', 'model:note']);
        expect(codePart(document, source, 'screen', 'home')).toMatchObject({ revision: 9, body: { title: 'Home' } });
        expect(codePart(document, source, 'screen', 'home')?.body['locales']).toBeUndefined();
        expect(codePart(document, source, 'module', 'shared')).toMatchObject({ revision: 7, body: { rules: { tick: {} } } });
        expect(codePart(document, source, 'model', 'note')).toMatchObject({ revision: 2, expanded: { fields: { id: { type: 'string' }, title: { type: 'string' } } } });
        expect(codePart(document, source, 'theme', 'other')).toBeUndefined();
    });
});

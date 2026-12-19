import type { Scope } from './editInfo.js';
import { propertiesView, propertiesWrite } from './propertiesSection.js';
import type { PropertiesHeld, PropertiesWrite } from './propertiesSection.js';
import type { NodeRead } from './reads.js';

const PATH = '$.screens.home.children.title';
const WORDS = { intentAt: '$.data.inspect.propertiesIntent', typedAt: '$.data.inspect.propertiesTyped', locale: 'en', linkedTo: '{label}: {target}', linkChange: 'Change', unlink: 'Unlink', linkFrom: 'From', linkField: 'Field', cancel: 'Cancel', translationOf: '{label} in {language}', link: 'Link {label}', countOf: 'Count of {dataset}', remove: 'Remove', keep: 'Keep', ruleRemove: 'Delete the rule {unit}?', showTranslations: 'Translations ({count})', addLanguage: 'Add a language', noTranslations: 'Not translated yet' };

function node(settings: Record<string, unknown> = {}, more: Partial<NodeRead> = {}): NodeRead {
    return {
        path: PATH, tree: 'home', id: 'title', settings: { component: 'text', ...settings }, languages: ['en'], translations: {}, library: {},
        component: { properties: { _text: { type: 'string', kind: 'content', default: '' }, muted: { type: 'boolean', default: false } } },
        ...more
    } as unknown as NodeRead;
}

function scope(more: Partial<Scope> = {}): Scope {
    return {
        screens: [], datasets: [{ kind: 'dataset', name: 'Books', binding: 'books', path: '$.data.books', fields: [{ name: 'title', type: 'string' }] }],
        parts: [], row: null, own: [], links: {}, name: 'title', suggested: 'title', parent: null, component: 'text',
        commands: [], commandValues: {}, commandNeeds: {}, takenNames: [], namedBy: [], units: [], unitNames: [], computed: [],
        ...more
    } as unknown as Scope;
}

describe('propertiesView', () => {
    it("should give the property inspector the node's shapes and values, and a linked property's line in place of its field", () => {
        // Arrange
        const info = node({ '<-_text': '$.data.books', muted: true });

        // Act
        const view = propertiesView(info, scope(), null, null, WORDS);

        // Assert
        expect(view.hidden).toBe(false);
        expect(Object.keys(view.shapes)).toEqual(['_text', 'muted']);
        expect(view.values).toEqual({ muted: true });
        expect(JSON.stringify(view.replace['_text'])).toContain('Text: Books › ');
        expect(JSON.stringify(view.replace['_text'])).toContain('{"link":"_text"}');
    });

    it("should draw a text's translations in a popover that opens from its button, each keeping what was typed, then setting the intent that names it", () => {
        // Arrange
        const info = node({ _text: 'Hello' }, { languages: ['en', 'de'], translations: { _text: { de: 'Hallo' } } });
        const opened = propertiesWrite(info, scope(), { translations: '_text' }, null, WORDS) as PropertiesWrite;

        // Act
        const closed = propertiesView(info, scope(), null, null, WORDS);
        const view = propertiesView(info, scope(), opened.held, null, WORDS);

        // Assert
        expect(JSON.stringify(closed.replace['_text'])).toContain('"component":"popover","anchor":"end","width":"md","open":false');
        expect(JSON.stringify(closed.replace['_text'])).toContain('"_title":"Translations (1)"');
        const drawn = JSON.stringify(view.replace['_text']);
        expect(drawn).toContain('"open":true');
        expect(drawn).toContain('"_label":"Text in German","value":"Hallo"');
        expect(drawn).toContain('{"command":"set","target":"$.data.inspect.propertiesTyped.tr__text_l_de","from":".slots.text.children.f__text.children.translate.children.pop.body.children.fields.children.l_de.value"},{"command":"set","target":"$.data.inspect.propertiesIntent","value":{"translate":"_text","code":"de","typed":"tr__text_l_de"}}');
    });
});

describe('propertiesWrite', () => {
    it('should add a language to an open text as an empty field, and leave a name with two underscores untranslated', () => {
        // Arrange
        const info = node({ _text: 'Hello' }, { translations: { _text: {}, __key: {} } });
        const opened = propertiesWrite(info, scope(), { translations: '_text' }, null, WORDS) as PropertiesWrite;

        // Act
        const added = propertiesWrite(info, scope(), { addLanguage: '_text', value: 'ja' }, opened.held, WORDS) as PropertiesWrite;
        const refused = propertiesWrite(info, scope(), { addLanguage: '_text', value: 'xx' }, opened.held, WORDS);
        const view = propertiesView(info, scope(), added.held, null, WORDS);

        // Assert
        expect((added.held as PropertiesHeld).adding).toEqual(['ja']);
        expect(refused).toBeNull();
        expect(JSON.stringify(view.replace['_text'])).toContain('"_label":"Text in Japanese","value":""');
        expect(JSON.stringify(view.replace['_text'])).toContain('"_label":"Add a language"');
    });

    it('should open the chooser, choose a group and write the link, keeping the literal for Unlink', () => {
        // Arrange
        const info = node({ _text: 'Hello' });
        const opened = propertiesWrite(info, scope(), { link: '_text' }, null, WORDS) as PropertiesWrite;
        const view = propertiesView(info, scope(), opened.held, null, WORDS);
        const chosen = propertiesWrite(info, scope(), { from: true, value: 'g0' }, opened.held, WORDS) as PropertiesWrite;

        // Act
        const written = propertiesWrite(info, scope(), { field: true, value: 't0' }, chosen.held, WORDS) as PropertiesWrite;

        // Assert
        expect(JSON.stringify(view.replace['_text'])).toContain('"_label":"From"');
        expect((chosen.held as PropertiesHeld).linking).toEqual({ name: '_text', group: expect.any(String) });
        expect(written.operations.length).toBeGreaterThan(0);
        expect((written.held as PropertiesHeld).linking).toBeNull();
        expect((written.held as PropertiesHeld).kept).toEqual({ [`${PATH}._text`]: 'Hello' });
    });

    it('should write a translation through the locale, and nothing for one the app already holds', () => {
        // Arrange
        const info = node({ _text: 'Hello' }, { languages: ['en', 'de'], translations: { _text: { de: 'Hallo' } } });

        // Act
        const written = propertiesWrite(info, scope(), { translate: '_text', code: 'de', value: 'Guten Tag' }, null, WORDS) as PropertiesWrite;
        const same = propertiesWrite(info, scope(), { translate: '_text', code: 'de', value: 'Hallo' }, null, WORDS);

        // Assert
        expect(written.locale).toEqual({ language: 'de', writes: [{ tree: 'home', op: 'set', path: 'root.children.title._text', value: 'Guten Tag' }], held: 'Hallo' });
        expect(same).toBeNull();
    });

    it('should read what a field typed from the typed texts under the key its intent names', () => {
        // Arrange
        const info = node({ _text: 'Hello' }, { languages: ['en', 'de'], translations: { _text: { de: 'Hallo' } } });

        // Act
        const written = propertiesWrite(info, scope(), { translate: '_text', code: 'de', typed: 'tr__text_de' }, null, WORDS, { tr__text_de: 'Guten Tag' }) as PropertiesWrite;

        // Assert
        expect(written.locale?.writes).toEqual([{ tree: 'home', op: 'set', path: 'root.children.title._text', value: 'Guten Tag' }]);
    });

    it('should ask before removing a computed value, then remove its rule', () => {
        // Arrange
        const computed = [{ unit: 'rules.titleText', property: '_text', choice: { kind: 'count', into: '$.data.books' }, expression: 'size($.data.books)' }];
        const info = node();
        const asked = propertiesWrite(info, scope({ computed } as Partial<Scope>), { remove: '_text' }, null, WORDS) as PropertiesWrite;

        // Act
        const view = propertiesView(info, scope({ computed } as Partial<Scope>), asked.held, null, WORDS);
        const removed = propertiesWrite(info, scope({ computed } as Partial<Scope>), { removeSure: '_text' }, asked.held, WORDS) as PropertiesWrite;

        // Assert
        expect(asked.operations).toEqual([]);
        expect(JSON.stringify(view.replace['_text'])).toContain('Delete the rule titleText?');
        expect(removed.units).toEqual([{ unit: 'rules.titleText', remove: true }]);
    });
});

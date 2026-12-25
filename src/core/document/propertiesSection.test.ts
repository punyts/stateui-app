import type { Scope } from './editInfo.js';
import { expressionWords, propertiesView, propertiesWrite } from './propertiesSection.js';
import type { PropertiesHeld, PropertiesWrite } from './propertiesSection.js';
import type { NodeRead } from './reads.js';

const PATH = '$.screens.home.children.title';
const WORDS = { intentAt: '$.data.inspect.propertiesIntent', typedAt: '$.data.inspect.propertiesTyped', locale: 'en', linkedTo: '{label}: {target}', linkChange: 'Change', unlink: 'Unlink', linkFrom: 'From', linkField: 'Field', cancel: 'Cancel', translationOf: '{label} in {language}', showDataIn: 'Show data in…', countOf: 'Count of {dataset}', remove: 'Remove', keep: 'Keep', ruleRemove: 'Delete the rule {unit}?', showTranslations: 'Translations ({count})', addLanguage: 'Add a language', noTranslations: 'Not translated yet' };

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

    it("should give the Data tab's Show data each linked property's line and the properties that may show data, and no link button on a field", () => {
        // Arrange
        const linked = node({ '<-_text': '$.data.books' });
        const unlinked = node({ _text: 'Hello' }, { languages: ['en', 'de'], translations: { _text: { de: 'Hallo' } } });

        // Act
        const shown = propertiesView(linked, scope(), null, null, WORDS);
        const offered = propertiesView(unlinked, scope(), null, null, WORDS);

        // Assert
        expect(shown.linksHidden).toBe(false);
        expect(shown.links.map((each) => each.name)).toEqual(['_text']);
        expect(shown.links[0]?.line).toContain('Text: Books › ');
        expect(offered.links).toEqual([]);
        expect(Object.entries(offered.linkOptions)[0]).toEqual(['_unset', { _label: 'Show data in…' }]);
        expect(Object.keys(offered.linkOptions)).toContain('_text');
        expect(offered.linkChosen).toBe('_unset');
        expect(JSON.stringify(offered.replace['_text'])).toContain('Hello');
        expect(JSON.stringify(offered.replace['_text'])).toContain('"keepTyped":true');
        expect(JSON.stringify(offered.replace['_text'])).not.toContain('"icon":"link"');
    });

    it('should open the chooser on the property "Show data in…" typed, which the intent names', () => {
        // Act
        const opened = propertiesWrite(node({ _text: 'Hello' }), scope(), { link: true, typed: 'showDataIn' }, null, WORDS, { showDataIn: '_text' }) as PropertiesWrite;
        const none = propertiesWrite(node({ _text: 'Hello' }), scope(), { link: true, typed: 'showDataIn' }, null, WORDS, { showDataIn: '_unset' });

        // Assert
        expect((opened.held as PropertiesHeld).linking).toEqual({ name: '_text', group: null });
        expect(none).toBeNull();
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
        // A translation keeps no typed text over a value read: one a conflict refused shows what the app holds
        expect(drawn).toContain('"_label":"Text in German","value":"Hallo","on"');
        expect(drawn).toContain('{"command":"set","target":"$.data.inspect.propertiesTyped.tr__text_l_de","from":".slots.text.children.f__text.children.translate.children.pop.body.children.fields.children.l_de.value"},{"command":"set","target":"$.data.inspect.propertiesIntent","value":{"translate":"_text","code":"de","typed":"tr__text_l_de"}}');
    });
    it('should tell an app with no data to place a list when the screen has none, a panel with records of its own being no list', () => {
        // Arrange
        const held = { path: PATH, linking: { name: 'params', group: null }, removing: null, translating: null, adding: [], kept: {} };
        const panel = { name: 'body', path: '$.screens.home.children.body', component: 'panel', records: [{ name: 'boxes', binding: null }], properties: [] };
        const list = { name: 'shelf', path: '$.screens.home.children.shelf', component: 'list', selectable: 'single', records: [{ name: 'current', binding: null }], properties: [] };
        const words = { ...WORDS, noData: 'No data yet', noList: 'Place a list' };
        const link = (): NodeRead => node({ component: 'link', _text: 'More' }, { component: { properties: { _text: { type: 'string', kind: 'content', default: '' }, params: { type: 'object' } } } } as unknown as Partial<NodeRead>);
        const view = (parts: unknown[]): string => JSON.stringify(propertiesView(link(), scope({ datasets: [], parts } as unknown as Partial<Scope>), held, null, words).replace['params']);

        // Act
        const alone = view([panel]);
        const listed = view([panel, list]);

        // Assert
        expect(alone).toContain('Place a list');
        expect(listed).toContain('No data yet');
        expect(listed).not.toContain('Place a list');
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

    it('should say an expression that does not compile, such as an operator with nothing after it, cannot be read', () => {
        // Arrange
        const words = { ...WORDS, expressionUnreadable: 'This expression cannot be read' };

        // Act
        const unfinished = expressionWords('size($.data.books) *', scope(), words);
        const whole = expressionWords('size($.data.books) * 10', scope(), words);

        // Assert
        expect(unfinished).toBe('This expression cannot be read');
        expect(whole).toBeNull();
    });
});

import { linkWrites, recordsProperty } from '../layout/document.js';
import { appScopeOf, bindingsOf, copiedTree, heldContent, isUnsafeOperation, nameClashes, nameFrom, nodeAt, scopeOf, slotsOf, treeOf } from './editInfo.js';
import { namesNoFields } from '../layout/document.js';

/** The shapes of the components the app places, as the catalog holds them */
const SHAPES = {
    panel: { properties: { hidden: { type: 'boolean' } }, commands: [] },
    text: { properties: { _text: { type: 'string', kind: 'content' }, hidden: { type: 'boolean' }, tone: { type: 'string' } }, shared: ['tone'], commands: [] },
    button: { properties: { _title: { type: 'string', kind: 'content' }, pressed: { type: 'object' }, disabled: { type: 'boolean' } }, commands: ['focus'] },
    textField: {
        properties: { value: { type: 'string', writtenOn: ['change'] }, _label: { type: 'string', kind: 'content' }, touched: { type: 'boolean', runtime: true }, error: { type: 'string', runtime: true, exposed: true } },
        commands: ['validate', 'reset', 'focus', 'clear']
    },
    form: { properties: { actions: { type: 'node' }, status: { type: 'string', runtime: true } }, commands: ['submit', 'reset'] },
    list: {
        properties: { items: { type: ['array', 'object'] }, selectable: { type: 'string', default: 'none' }, row: { type: 'node', row: true }, empty: { type: 'node' }, current: { type: 'object', runtime: true, exposed: true } },
        commands: []
    },
    table: {
        properties: { items: { type: ['array', 'object'] }, selectable: { type: 'string', default: 'none' }, columns: { type: 'map', items: { field: { type: 'string' }, cell: { type: 'node', row: true } } }, current: { type: 'object', runtime: true, exposed: true } },
        commands: []
    }
};

/**
 * An app with a header on its app node, a home screen with a form (two fields and a button in its actions slot), a
 * list with a row, a table with a cell and two texts, an about screen, and logic that names two of the parts
 */
const DOCUMENT = {
    app: { component: 'app', children: { banner: { component: 'text', '@id': 'banner', _text: 'Reading list' } } },
    start: 'home',
    screens: {
        home: {
            title: 'Home',
            root: {
                component: 'panel',
                children: {
                    entry: {
                        component: 'form',
                        '@id': 'entry',
                        children: {
                            textField: { component: 'textField', _label: 'Title' },
                            pages: { component: 'textField', _label: 'Number of pages', '<-value': '$.data.draft.pages' },
                            note: { component: 'text', _text: 'All fields are needed' }
                        },
                        actions: { component: 'button', '@id': 'addBook', _title: 'Add book', on: { press: { command: 'submit', target: '$parent' } } }
                    },
                    list: { component: 'list', '<-items': '$.data.books', row: { component: 'text', '<-_text': '$row.title' } },
                    table: { component: 'table', '<-items': '$.data.books', columns: { title: { _title: 'Title', field: 'title', cell: { component: 'text', '<-_text': '$row.title' } } } },
                    heading: { component: 'text', '@id': 'shown', _text: 'Title', '<-hidden': '#entry.hidden' },
                    again: { component: 'text', _text: 'Title' },
                    second: { component: 'text', _text: 'Again' },
                    reset: { component: 'button', _title: 'Start over', on: { press: [{ command: 'reset', target: '#entry' }, { command: 'set', target: '#shown.hidden', value: true }] } },
                    plain: { component: 'panel' }
                }
            }
        },
        about: { root: { component: 'panel', children: { textField: { component: 'textField', _label: 'Your name' }, list: { component: 'text', '<-_text': '#textField.value' } } } }
    },
    logic: {
        rules: {
            addBookPressed: { when: { path: '#addBook.pressed' }, do: [{ command: 'save-data', into: '$.data.books', value: { title: '{{ #textField.value }}' } }] },
            tidy: { when: { path: '$.data.books' }, do: [{ command: 'set', target: '$.server.count', value: 1 }] }
        }
    },
    data: { books: {}, draft: { pages: 0 } },
    server: { secret: 'never shown' }
};

const HOME = '$.screens.home.children';

/** The app's bindings: books, a dataset of the book model, and draft, a binding to the same model as one record */
const PARTS = {
    uses: { books: { dataset: 'books' }, draft: { model: 'book' }, gone: { dataset: 'gone' } },
    datasets: { books: { model: 'book', records: { r1: { title: 'Emma', pages: 474 } } } },
    models: { book: { fields: { title: { type: 'string', required: true }, pages: { type: 'number', default: 0 } } } }
};

describe('What the inspector writes and what a node may name', () => {
    it('should give the tree of a node path that ends in a link key or @id, and none for a link key or @id elsewhere', () => {
        // Act and Assert
        expect(treeOf(`${HOME}.entry.<-value`)).toBe('home');
        expect(treeOf(`${HOME}.entry.@id`)).toBe('home');
        expect(treeOf('$.app.children.banner.<-_text')).toBe('app');
        expect(treeOf('$.app.@id')).toBe('app');
        expect(treeOf(`${HOME}.entry`)).toBe('home');
        // Refused: the prefix alone, either in the middle of a path, two of them, and any other marked key
        expect(treeOf(`${HOME}.entry.<-`)).toBeUndefined();
        expect(treeOf(`${HOME}.<-value.entry`)).toBeUndefined();
        expect(treeOf(`${HOME}.@id.entry`)).toBeUndefined();
        expect(treeOf(`${HOME}.entry.<-value.@id`)).toBeUndefined();
        expect(treeOf(`${HOME}.entry.<->value`)).toBeUndefined();
        expect(treeOf(`${HOME}.entry.@name`)).toBeUndefined();
        expect(treeOf('$.data.books.<-value')).toBeUndefined();
    });

    it('should give no tree and no node for a path with a __proto__ step, and find the key and the name in a value', () => {
        // Arrange: JSON text makes __proto__ a key of the value's own, as a request body does
        const merged = JSON.parse('{ "op": "merge", "path": "$.app", "value": { "children": { "a": { "__proto__": { "x": 1 } } } } }') as unknown;

        // Act and Assert
        expect(treeOf(`${HOME}.entry.__proto__`)).toBeUndefined();
        expect(treeOf('$.screens.__proto__.children.a')).toBeUndefined();
        expect(treeOf(`${HOME}.__proto__.@id`)).toBeUndefined();
        expect(nodeAt(DOCUMENT, `${HOME}.entry.__proto__`)).toBeUndefined();
        expect(isUnsafeOperation(merged)).toBe(true);
        expect(isUnsafeOperation({ op: 'set', path: `${HOME}.entry`, value: { component: 'text', '@id': '__proto__' } })).toBe(true);
        expect(isUnsafeOperation({ op: 'set', path: `${HOME}.entry.@id`, value: '__proto__' })).toBe(true);
        expect(isUnsafeOperation({ op: 'add', path: HOME, key: '__proto__', value: { component: 'text' } })).toBe(true);
        expect(isUnsafeOperation({ op: 'set', path: `${HOME}.entry`, value: { component: 'text', _text: '__proto__', children: {} } })).toBe(false);
        expect(isUnsafeOperation({ op: 'set', path: `${HOME}.entry._text`, value: '__proto__' })).toBe(false);
    });

    it('should find a node only at a plain node path, a slot and a cell included', () => {
        // Act and Assert
        expect(nodeAt(DOCUMENT, `${HOME}.list.row`)).toMatchObject({ component: 'text' });
        expect(nodeAt(DOCUMENT, `${HOME}.table.columns.title.cell`)).toMatchObject({ component: 'text' });
        expect(nodeAt(DOCUMENT, `${HOME}.entry.@id`)).toBeUndefined();
        expect(nodeAt(DOCUMENT, `${HOME}.pages.<-value`)).toBeUndefined();
    });

    it("should list the links to $.data with whether the component may write each, and no two-way flag", () => {
        // Act
        const bindings = bindingsOf(DOCUMENT, SHAPES);

        // Assert
        expect(bindings).toContainEqual({ path: '$.data.draft.pages', node: `${HOME}.entry.children.pages`, property: 'value', writes: true });
        expect(bindings).toContainEqual({ path: '$.data.books', node: `${HOME}.list`, property: 'items', writes: true });
        expect(bindings.every((binding) => !('twoWay' in binding))).toBe(true);
        // A link to a part or to a row is not a link to $.data
        expect(bindings.map((binding) => binding.path).every((path) => path.startsWith('$.data'))).toBe(true);
        expect(linkWrites(SHAPES, 'text', '_text')).toBe(false);
        expect(linkWrites(SHAPES, 'textField', 'touched')).toBe(false);
        expect(linkWrites(SHAPES, 'textField', 'value')).toBe(true);
    });

    it('should find the property a component shows records from, and none for a component without or unknown', () => {
        // Arrange
        const shapes = { ...SHAPES, select: { properties: { _label: { type: 'string', kind: 'content' }, options: { type: ['array', 'map'] } } } };

        // Act
        const found = ['list', 'select', 'text', 'nothing'].map((component) => recordsProperty(shapes, component));

        // Assert
        expect(found).toEqual(['items', 'options', null, null]);
    });

    it('should tell a table without columns and a chart without series from parts that name their fields', () => {
        // Arrange
        const nodes = [
            { component: 'table' },
            { component: 'table', columns: {} },
            { component: 'table', columns: { name: { field: 'name' } } },
            { component: 'table', '<-columns': '$.data.columns' },
            { component: 'chart', series: {} },
            { component: 'list' }
        ];

        // Act
        const bare = nodes.map(namesNoFields);

        // Assert
        expect(bare).toEqual([true, true, false, false, true, false]);
    });

    it('should make a name from a label: camel case, letters and digits, a letter first, at most 24 characters', () => {
        // Act and Assert
        expect(nameFrom('Add book')).toBe('addBook');
        expect(nameFrom('Title')).toBe('title');
        expect(nameFrom('SKU')).toBe('sku');
        expect(nameFrom('Order ID')).toBe('orderId');
        expect(nameFrom('2 more — books!')).toBe('moreBooks');
        expect(nameFrom('The number of pages this book has in all')).toBe('theNumberOfPagesThisBook');
        expect(nameFrom('…')).toBe('');
    });

    it('should give each screen the params it declares and the ones a navigate to it must give', () => {
        // Arrange: an item screen that needs an id, a list screen whose required page has a default and whose sort is free
        const document = {
            ...DOCUMENT,
            screens: {
                ...DOCUMENT.screens,
                item: { root: { component: 'panel' }, params: { id: { type: 'string', required: true } } },
                list: { root: { component: 'panel' }, params: { page: { type: 'integer', required: true, default: 1 }, sort: { type: 'string' } } }
            }
        };

        // Act
        const screens = scopeOf(document, `${HOME}.reset`, SHAPES, PARTS)?.screens ?? [];

        // Assert
        expect(screens.slice(2)).toEqual([
            { name: 'item', title: 'Item', params: ['id'], needs: ['id'] },
            { name: 'list', title: 'List', params: ['page', 'sort'], needs: [] }
        ]);
    });

    it("should give the app's screens, and the other parts of the node's tree and of the app node's, each with what a link and a command may name", () => {
        // Act
        const scope = scopeOf(DOCUMENT, `${HOME}.reset`, SHAPES, PARTS);
        const parts = Object.fromEntries((scope?.parts ?? []).map((part) => [part.path, part]));

        // Assert
        expect(scope?.screens).toEqual([{ name: 'home', title: 'Home', params: [], needs: [] }, { name: 'about', title: 'About', params: [], needs: [] }]);
        expect(Object.keys(parts)).toContain('$.app.children.banner');
        expect(Object.keys(parts)).toContain(`${HOME}.list.row`);
        expect(Object.keys(parts)).toContain(`${HOME}.table.columns.title.cell`);
        // Not itself, and no part of another screen
        expect(Object.keys(parts)).not.toContain(`${HOME}.reset`);
        expect(Object.keys(parts).some((path) => path.startsWith('$.screens.about'))).toBe(false);
        expect(parts[`${HOME}.entry.children.textField`]).toEqual({
            name: 'textField',
            named: false,
            suggested: 'textField',
            unique: true,
            path: `${HOME}.entry.children.textField`,
            component: 'textField',
            label: 'Title',
            field: true,
            // Stored properties and the runtime one the shape exposes; never content or what only the component keeps.
            // What the component writes is marked: only that is offered to another node's link (SUI-LINK-SETTING)
            properties: [{ name: 'value', type: 'string', written: true }, { name: 'error', type: 'string', written: true }],
            records: [],
            inRow: false,
            commands: ['validate', 'reset', 'focus', 'clear'],
            commandValues: {},
            commandNeeds: {},
            links: {}
        });
        expect(parts[`${HOME}.entry.actions`]).toMatchObject({ name: 'addBook', named: true, suggested: 'addBook', field: false, commands: ['focus'] });
    });

    it('should suggest a name from the label, the key when something names the part by it, and a number after a name that is taken', () => {
        // Act
        const parts = Object.fromEntries((scopeOf(DOCUMENT, `${HOME}.plain`, SHAPES, PARTS)?.parts ?? []).map((part) => [part.path, part.suggested]));

        // Assert: from a label
        expect(parts[`${HOME}.entry.children.pages`]).toBe('numberOfPages');
        expect(parts[`${HOME}.reset`]).toBe('startOver');
        // Logic names the Title field by its key, so the key stays its name
        expect(parts[`${HOME}.entry.children.textField`]).toBe('textField');
        // A column's key is no part's name, so Title is free; "again" is another part's key, so it gets a number
        expect(parts[`${HOME}.again`]).toBe('title');
        expect(parts[`${HOME}.second`]).toBe('again2');
        // A part with a name keeps it
        expect(parts[`${HOME}.heading`]).toBe('shown');
        // No label: the key, which is the part's own and so not taken by it; the list of home is not the list of about
        expect(parts[`${HOME}.list`]).toBe('list2');
        expect(parts[`${HOME}.table`]).toBe('table');
        // The node itself, as Save a record names a button that has no name
        expect(scopeOf(DOCUMENT, `${HOME}.reset`, SHAPES, PARTS)?.suggested).toBe('startOver');
        expect(scopeOf(DOCUMENT, `${HOME}.heading`, SHAPES, PARTS)?.suggested).toBe('shown');
    });

    it('should give the node around it that takes $parent commands, with the keys of its field children', () => {
        // Act
        const button = scopeOf(DOCUMENT, `${HOME}.entry.actions`, SHAPES, PARTS);
        const field = scopeOf(DOCUMENT, `${HOME}.entry.children.pages`, SHAPES, PARTS);
        const outside = scopeOf(DOCUMENT, `${HOME}.heading`, SHAPES, PARTS);

        // Assert
        expect(button?.parent).toEqual({ path: `${HOME}.entry`, component: 'form', commands: ['submit', 'reset'], commandValues: {}, commandNeeds: {}, fields: ['textField', 'pages'] });
        expect(field?.parent?.path).toBe(`${HOME}.entry`);
        expect(outside?.parent).toBeNull();
    });

    it("should list the names taken by the app's other nodes, on any screen, and not the node's own key and name", () => {
        // Act
        const taken = scopeOf(DOCUMENT, `${HOME}.heading`, SHAPES, PARTS)?.takenNames ?? [];
        const sharedKey = scopeOf(DOCUMENT, `${HOME}.list`, SHAPES, PARTS)?.takenNames ?? [];

        // Assert: ids and keys of the app node's tree and of every screen, slots and cells included
        expect(taken).toEqual(expect.arrayContaining(['app', 'banner', 'home', 'about', 'entry', 'addBook', 'actions', 'textField', 'pages', 'list', 'row', 'table', 'cell', 'again', 'reset']));
        expect(taken).not.toContain('heading');
        expect(taken).not.toContain('shown');
        expect(new Set(taken).size).toBe(taken.length);
        // The about screen has a part with the key list too, so the name stays taken for the list of home
        expect(sharedKey).toContain('list');
    });

    it('should list what names a node: the links and on entries of its own tree with what a rename rewrites, and the logic units', () => {
        // Act
        const form = scopeOf(DOCUMENT, `${HOME}.entry`, SHAPES, PARTS)?.namedBy;
        const heading = scopeOf(DOCUMENT, `${HOME}.heading`, SHAPES, PARTS)?.namedBy;
        const button = scopeOf(DOCUMENT, `${HOME}.entry.actions`, SHAPES, PARTS)?.namedBy;
        const field = scopeOf(DOCUMENT, `${HOME}.entry.children.textField`, SHAPES, PARTS)?.namedBy;
        const aboutField = scopeOf(DOCUMENT, '$.screens.about.children.textField', SHAPES, PARTS)?.namedBy;
        const plain = scopeOf(DOCUMENT, `${HOME}.plain`, SHAPES, PARTS)?.namedBy;

        // Assert
        expect(form).toEqual([
            { kind: 'link', path: `${HOME}.heading.<-hidden`, node: `${HOME}.heading`, tree: 'home', value: '#entry.hidden' },
            { kind: 'on', path: `${HOME}.reset.on`, node: `${HOME}.reset`, tree: 'home', value: DOCUMENT.screens.home.root.children.reset.on, at: [['press', 0, 'target']] }
        ]);
        expect(heading).toEqual([{ kind: 'on', path: `${HOME}.reset.on`, node: `${HOME}.reset`, tree: 'home', value: expect.any(Object), at: [['press', 1, 'target']] }]);
        expect(button).toEqual([{ kind: 'logic', unit: 'rules.addBookPressed' }]);
        // A link of another screen names that screen's own part; logic finds the name on any screen
        expect(field).toEqual([{ kind: 'logic', unit: 'rules.addBookPressed' }]);
        expect(aboutField).toEqual([{ kind: 'link', path: '$.screens.about.children.list.<-_text', node: '$.screens.about.children.list', tree: 'about', value: '#textField.value' }, { kind: 'logic', unit: 'rules.addBookPressed' }]);
        expect(plain).toEqual([]);
    });

    it('should count a name only where the runtime resolves it: a target or a from of an on, never a text a command writes', () => {
        // Arrange: a button that writes texts holding #entry and a colour, copies from the part and tells it to reset
        const on = {
            press: [
                { command: 'set', target: '$.data.draft.note', value: 'Issue #entry closed, see #shown' },
                { command: 'set', target: '$.data.draft.colour', value: '#entry' },
                { command: 'set', target: '$.data.draft.pages', from: '#entry.status' },
                { command: 'reset', target: '#entry' }
            ],
            change: { command: 'navigate', target: 'about', value: { from: '#entry' } }
        };
        const document = structuredClone(DOCUMENT) as typeof DOCUMENT;
        (document.screens.home.root.children.reset as Record<string, unknown>)['on'] = on;
        (document.screens.home.root.children.plain as Record<string, unknown>)['on'] = { press: { command: 'set', target: '$.data.draft.note', value: 'only a text with #entry.hidden in it' } };
        (document.screens.home.root.children.heading as Record<string, unknown>)['<-hidden'] = '$.data.draft.hidden';

        // Act
        const form = scopeOf(document, `${HOME}.entry`, SHAPES, PARTS)?.namedBy;
        const heading = scopeOf(document, `${HOME}.heading`, SHAPES, PARTS)?.namedBy;

        // Assert: the two places of reset's on that name the form, and nothing for a text that mentions a name
        expect(form).toEqual([{ kind: 'on', path: `${HOME}.reset.on`, node: `${HOME}.reset`, tree: 'home', value: on, at: [['press', 2, 'from'], ['press', 3, 'target']] }]);
        expect(heading).toEqual([]);
    });

    it('should count a logic unit that names a part in a path, a value that is a reference or an expression, and not one that only writes its name in a text', () => {
        // Arrange
        const document = structuredClone(DOCUMENT) as Record<string, unknown>;
        document['logic'] = {
            rules: {
                says: { when: { path: '$.data.books' }, do: [{ command: 'notify', target: 'saved', value: 'Saved by #addBook, see #entry' }] },
                paints: { when: { path: '$.data.books' }, do: [{ command: 'set', target: '$.data.draft.colour', value: '#add' }] },
                reads: { when: { path: '$.data.books' }, do: [{ command: 'set', target: '$.data.draft.title', value: '#shown.hidden' }] },
                counts: { when: { path: '$.data.books', if: '#entry.status == "sent"' }, do: [{ command: 'set', target: '$.data.draft.pages', value: '{{ size($.data.books) }} of #banner' }] },
                clears: { when: { path: '$.data.books' }, do: [{ command: 'reset', target: '#add' }] }
            }
        };
        (document['screens'] as typeof DOCUMENT.screens).home.root.children.plain = { component: 'panel', '@id': 'add' } as never;
        const unitsOf = (path: string): unknown[] => (scopeOf(document, path, SHAPES, PARTS)?.namedBy ?? []).filter((entry) => entry.kind === 'logic').map((entry) => entry.unit);

        // Act and Assert: a text among words names nothing; #add is a colour as a value and a part as a target
        expect(unitsOf(`${HOME}.entry.actions`)).toEqual([]);
        expect(unitsOf(`${HOME}.entry`)).toEqual(['rules.counts']);
        expect(unitsOf(`${HOME}.heading`)).toEqual(['rules.reads']);
        expect(unitsOf(`${HOME}.plain`)).toEqual(['rules.clears']);
        expect(unitsOf('$.app.children.banner')).toEqual([]);
    });

    it('should read back the pair Save a record writes as a save, and list a rule of any other shape on the press as a unit only', () => {
        // Arrange: a generated pair (save, then clear and go to About) guarding its title, a form's save that resets it
        // and guards a child, a guard over a part the save does not read, and two others
        const document = structuredClone(DOCUMENT) as Record<string, unknown>;
        const rules = {
            addBookPressed: { when: { path: '#addBook.pressed', if: '!empty(#title.value)' }, runs: 'browser', do: [{ command: 'save-data', into: '$.data.books', value: { title: '#title.value', pages: '#pages.value' }, as: 'addBookSaved', await: 'applied' }] },
            addBookRequired: { when: { path: '#addBook.pressed' }, runs: 'browser', do: [{ command: 'set', target: '#title.error', value: "{{ empty(#title.value) ? 'required' : '' }}" }] },
            addBookSaved: { when: { result: 'addBookSaved', is: 'accepted' }, runs: 'browser', do: [{ command: 'set', target: '#title.value', value: '' }, { command: 'set', target: '#pages.value', value: '' }, { command: 'navigate', target: 'about' }] },
            shownPressed: { when: { path: '#shown.pressed', if: '!empty(#entry.children.title.value)' }, runs: 'browser', do: [{ command: 'save-data', into: '$.data.books', value: { form: '#entry' }, as: 'shownSaved' }] },
            shownSaved: { when: { result: 'shownSaved', is: 'accepted' }, runs: 'browser', do: [{ command: 'reset', target: '#entry' }] },
            shownRequired: { when: { path: '#shown.pressed' }, runs: 'browser', do: [{ command: 'set', target: '#entry.children.title.error', value: "{{ empty(#entry.children.title.value) ? 'required' : '' }}" }] },
            plainPressed: { when: { path: '#plain.pressed', if: '!empty(#other.value)' }, runs: 'browser', do: [{ command: 'save-data', into: '$.data.books', value: { title: '#title.value' }, as: 'plainSaved' }] },
            plainSaved: { when: { result: 'plainSaved', is: 'accepted' }, runs: 'browser', do: [{ command: 'set', target: '#title.value', value: '' }] },
            plainRequired: { when: { path: '#plain.pressed' }, runs: 'browser', do: [{ command: 'set', target: '#other.error', value: "{{ empty(#other.value) ? 'required' : '' }}" }] },
            plainTouched: { when: { path: '#plain.hidden' }, do: [{ command: 'set', target: '$.data.draft.pages', value: 1 }] }
        };
        document['logic'] = { rules };
        const unitsOf = (path: string): unknown => scopeOf(document, path, SHAPES, PARTS)?.units;

        // Act and Assert: the generated shapes are saves, each with its rule that marks the guarded part; a guard over a part the save does not read, its marking rule and a rule on another property are units only
        expect(unitsOf(`${HOME}.entry.actions`)).toEqual([
            { unit: 'rules.addBookPressed', trigger: '#addBook.pressed', save: { into: '$.data.books', fields: { title: 'title', pages: 'pages' }, form: null, clear: true, then: 'about', result: 'rules.addBookSaved', required: 'rules.addBookRequired' }, results: ['rules.addBookSaved'] }
        ]);
        expect(unitsOf(`${HOME}.heading`)).toEqual([
            { unit: 'rules.shownPressed', trigger: '#shown.pressed', save: { into: '$.data.books', fields: {}, form: 'entry', clear: true, then: null, result: 'rules.shownSaved', required: 'rules.shownRequired' }, results: ['rules.shownSaved'] }
        ]);
        expect(unitsOf(`${HOME}.plain`)).toEqual([
            { unit: 'rules.plainPressed', trigger: '#plain.pressed', save: null, results: ['rules.plainSaved'] },
            { unit: 'rules.plainRequired', trigger: '#plain.pressed', save: null, results: [] },
            { unit: 'rules.plainTouched', trigger: '#plain.hidden', save: null, results: [] }
        ]);
        expect(unitsOf(`${HOME}.again`)).toEqual([]);
    });

    it('should read back a save with no result rule, and not one whose value is an expression', () => {
        // Arrange
        const document = structuredClone(DOCUMENT) as Record<string, unknown>;
        document['logic'] = {
            rules: {
                addBookPressed: { when: { path: '#addBook.pressed' }, runs: 'browser', do: [{ command: 'save-data', into: '$.data.books', value: { title: '#title.value' } }] },
                shownPressed: { when: { path: '#shown.pressed' }, runs: 'browser', do: [{ command: 'save-data', into: '$.data.books', value: { title: '{{ #title.value }}' } }] }
            }
        };

        // Act
        const button = scopeOf(document, `${HOME}.entry.actions`, SHAPES, PARTS)?.units;
        const heading = scopeOf(document, `${HOME}.heading`, SHAPES, PARTS)?.units;

        // Assert
        expect(button).toEqual([{ unit: 'rules.addBookPressed', trigger: '#addBook.pressed', save: { into: '$.data.books', fields: { title: 'title' }, form: null, clear: false, then: null, result: null, required: null }, results: [] }]);
        expect(heading).toEqual([{ unit: 'rules.shownPressed', trigger: '#shown.pressed', save: null, results: [] }]);
    });

    it('should list every logic unit of the app by group and name, so a new save picks names no unit holds', () => {
        // Arrange: a rule of another shape on the press, an unrelated rule named as a save's result would be, a machine and a table
        const document = structuredClone(DOCUMENT) as Record<string, unknown>;
        document['logic'] = {
            rules: {
                addBookPressed: { when: { path: '#addBook.pressed' }, do: [{ command: 'notify', target: 'pressedIt' }] },
                addBookSaved: { when: { path: '$.data.books' }, do: [{ command: 'notify', target: 'renamed' }] }
            },
            machines: { flow: { initial: 'a', states: { a: {} } } },
            tables: { prices: { inputs: [], rows: {} } }
        };

        // Act
        const scope = scopeOf(document, `${HOME}.heading`, SHAPES, PARTS);

        // Assert
        expect(scope?.unitNames).toEqual(['machines.flow', 'rules.addBookPressed', 'rules.addBookSaved', 'tables.prices']);
    });

    it('should find a name a node write gives while another node of the app has it, as its id or its key, on any screen', () => {
        // Act
        const otherTree = nameClashes(DOCUMENT, [{ op: 'set', path: '$.app.@id', value: 'entry' }]);
        const key = nameClashes(DOCUMENT, [{ op: 'set', path: `${HOME}.again.@id`, value: 'second' }]);
        const carried = nameClashes(DOCUMENT, [{ op: 'add', path: `${HOME}.plain`, key: 'x', value: { component: 'text', '@id': 'banner' } }]);
        const nested = nameClashes(DOCUMENT, [{ op: 'set', path: '$.screens.about.children.list', value: { component: 'panel', children: { inner: { component: 'text', '@id': 'shown' } } } }]);
        const free = nameClashes(DOCUMENT, [
            { op: 'set', path: `${HOME}.again.@id`, value: 'again' },
            { op: 'set', path: `${HOME}.heading.@id`, value: 'shown' },
            { op: 'set', path: `${HOME}.heading`, value: { component: 'text', '@id': 'shown', _text: 'Title' } },
            { op: 'merge', path: `${HOME}.entry`, value: { '@id': 'entry' } },
            { op: 'remove', path: `${HOME}.heading.@id` },
            { op: 'set', path: `${HOME}.again._text`, value: 'entry' },
            // The form's key is entry-less: a node with an @id is not found by its key, so heading is free
            { op: 'set', path: `${HOME}.second.@id`, value: 'heading' }
        ]);

        // Assert
        expect(otherTree).toEqual([{ name: 'entry', path: '$.app.@id', other: `${HOME}.entry` }]);
        expect(key).toEqual([{ name: 'second', path: `${HOME}.again.@id`, other: `${HOME}.second` }]);
        expect(carried).toEqual([{ name: 'banner', path: `${HOME}.plain`, other: '$.app.children.banner' }]);
        expect(nested).toEqual([{ name: 'shown', path: '$.screens.about.children.list', other: `${HOME}.heading` }]);
        expect(free).toEqual([]);
    });

    it("should give a copied screen's names free names and have its links and on targets follow them", () => {
        // Arrange
        const root = DOCUMENT.screens.home.root;

        // Act
        const copy = copiedTree(DOCUMENT, root) as typeof root;
        const clashes = nameClashes(DOCUMENT, [{ op: 'add', path: '$.screens', key: 'copy', value: { root: copy } }]);

        // Assert
        expect(copy.children.entry['@id']).toBe('entry2');
        expect(copy.children.entry.actions['@id']).toBe('addBook2');
        expect(copy.children.entry.actions.on).toEqual({ press: { command: 'submit', target: '$parent' } });
        expect(copy.children.heading).toMatchObject({ '@id': 'shown2', '<-hidden': '#entry2.hidden' });
        expect(copy.children.reset.on.press).toEqual([{ command: 'reset', target: '#entry2' }, { command: 'set', target: '#shown2.hidden', value: true }]);
        expect(copy.children.list).toEqual(root.children.list);
        expect(root.children.entry['@id']).toBe('entry');
        expect(clashes).toEqual([]);
    });

    it("should name the instance paths of the content a computed value's rule holds, and none for other units", () => {
        // Arrange
        const document = {
            app: { component: 'app' },
            screens: { home: { root: { component: 'panel', children: { total: { component: 'text', '@id': 'count', _text: 'None' } } } } },
            logic: {
                rules: {
                    countText: { when: { path: '$.data.notes' }, do: [{ command: 'set', target: '#count._text', value: '{{ string(size($.data.notes)) }}' }] },
                    countHidden: { when: { path: '$.data.notes' }, do: [{ command: 'set', target: '#count.hidden', value: true }] },
                    onPress: { when: { event: 'press', from: '#count' }, do: [{ command: 'set', target: '#count._text', value: 'x' }] }
                }
            }
        };

        // Act
        const held = heldContent(document, 'rules.countText');
        const articulation = heldContent(document, 'rules.countHidden');
        const pressed = heldContent(document, 'rules.onPress');
        const missing = heldContent(document, 'machines.countText');

        // Assert
        expect(held).toEqual(['$.screens.home.children.total._text']);
        expect(articulation).toEqual([]);
        expect(pressed).toEqual([]);
        expect(missing).toEqual([]);
    });

    it('should answer nothing for a path that is no node, and never anything of $.server', () => {
        // Act
        const scope = scopeOf(DOCUMENT, `${HOME}.entry`, SHAPES, PARTS);

        // Assert
        expect(scopeOf(DOCUMENT, `${HOME}.nothing`, SHAPES, PARTS)).toBeUndefined();
        expect(scopeOf(DOCUMENT, '$.data.books', SHAPES, PARTS)).toBeUndefined();
        expect(scopeOf(DOCUMENT, `${HOME}.entry.@id`, SHAPES, PARTS)).toBeUndefined();
        expect(JSON.stringify(scope)).not.toContain('never shown');
        expect(JSON.stringify(scope)).not.toContain('$.server');
    });

    it("should give the app's bindings with their models' fields: all of a dataset's, only those a binding to a model holds, and none it does not hold", () => {
        // Act
        const scope = scopeOf(DOCUMENT, `${HOME}.plain`, SHAPES, PARTS);

        // Assert: "gone" is not in the assembled document, so it is not offered
        expect(scope?.datasets).toEqual([
            {
                binding: 'books',
                name: 'books',
                path: '$.data.books',
                kind: 'dataset',
                owned: true,
                fields: [
                    { name: 'title', type: 'string', required: true },
                    { name: 'pages', type: 'number', required: false }
                ]
            },
            { binding: 'draft', name: 'book', path: '$.data.draft', kind: 'model', owned: true, fields: [{ name: 'pages', type: 'number', required: false }] }
        ]);
        // No record is sent
        expect(JSON.stringify(scope)).not.toContain('Emma');
    });

    it('should give the fields of an empty dataset from its model, and none of a dataset the person does not hold', () => {
        // Arrange
        const document = { ...DOCUMENT, data: { books: {}, shared: {} } };
        const parts = { ...PARTS, uses: { books: { dataset: 'books' }, shared: { dataset: 'theirs' } } };

        // Act
        const datasets = scopeOf(document, `${HOME}.plain`, SHAPES, parts)?.datasets ?? [];

        // Assert
        expect(datasets.map((dataset) => [dataset.binding, dataset.owned, dataset.fields.map((field) => field.name)])).toEqual([
            ['books', true, ['title', 'pages']],
            ['shared', false, []]
        ]);
    });

    it("should give the row template a node lies in, through a list's row and a table's cell, with the binding of the owner's items", () => {
        // Act
        const row = scopeOf(DOCUMENT, `${HOME}.list.row`, SHAPES, PARTS)?.row;
        const cell = scopeOf(DOCUMENT, `${HOME}.table.columns.title.cell`, SHAPES, PARTS)?.row;
        const outside = scopeOf(DOCUMENT, `${HOME}.heading`, SHAPES, PARTS)?.row;

        // Assert
        expect(row).toEqual({ owner: `${HOME}.list`, binding: 'books' });
        expect(cell).toEqual({ owner: `${HOME}.table`, binding: 'books' });
        expect(outside).toBeNull();
    });

    it("should give each list's records with their binding, its selectable, and whether a part lies in a row template", () => {
        // Arrange: the table selects one row
        const document = structuredClone(DOCUMENT);
        Object.assign(document.screens.home.root.children.table, { selectable: 'single' });

        // Act
        const parts = Object.fromEntries((scopeOf(document, `${HOME}.plain`, SHAPES, PARTS)?.parts ?? []).map((part) => [part.path, part]));

        // Assert
        expect(parts[`${HOME}.list`]).toMatchObject({ records: [{ name: 'current', binding: 'books' }], selectable: 'none', inRow: false });
        expect(parts[`${HOME}.table`]).toMatchObject({ records: [{ name: 'current', binding: 'books' }], selectable: 'single', inRow: false });
        expect(parts[`${HOME}.list.row`]).toMatchObject({ records: [], inRow: true });
        expect(parts[`${HOME}.table.columns.title.cell`]?.inRow).toBe(true);
        expect(parts[`${HOME}.heading`]).not.toHaveProperty('selectable');
    });

    it("should give a property's closed values, and the keys each command's value may be, from the node's map or else the shape's default", () => {
        // Arrange: a tone of closed values, and a stepper whose complete takes a key of its steps
        const shapes = {
            ...SHAPES,
            text: { ...SHAPES.text, properties: { ...SHAPES.text.properties, tone: { type: 'string', values: ['plain', 'strong'] } } },
            stepper: { properties: { steps: { type: 'map', default: { first: {}, second: {} } }, hidden: { type: 'boolean' } }, commands: ['complete', 'next'], commandValues: { complete: 'steps' }, commandNeeds: { complete: 'value' } }
        };
        const document = structuredClone(DOCUMENT) as Record<string, any>;
        document.screens.home.root.children.plain = { component: 'stepper' };
        document.screens.home.root.children.other = { component: 'stepper', steps: { pay: {}, ship: {} } };

        // Act
        const parts = Object.fromEntries((scopeOf(document, `${HOME}.heading`, shapes, PARTS)?.parts ?? []).map((part) => [part.path, part]));
        const self = scopeOf(document, `${HOME}.other`, shapes, PARTS);
        const own = self?.parts.find((part) => part.path === `${HOME}.plain`);

        // Assert
        expect(parts[`${HOME}.plain`]?.commandValues).toEqual({ complete: ['first', 'second'] });
        expect(parts[`${HOME}.plain`]?.commandNeeds).toEqual({ complete: 'value' });
        // The node itself, as Tell a part to… offers This part
        expect(self).toMatchObject({ component: 'stepper', commands: ['complete', 'next'], commandValues: { complete: ['pay', 'ship'] }, commandNeeds: { complete: 'value' } });
        expect(parts[`${HOME}.other`]?.commandValues).toEqual({ complete: ['pay', 'ship'] });
        expect(parts[`${HOME}.again`]?.properties).toContainEqual({ name: 'tone', type: 'string', values: ['plain', 'strong'] });
        expect(parts[`${HOME}.list`]?.commandValues).toEqual({});
        expect(own?.commandValues).toEqual({ complete: ['first', 'second'] });
    });

    it('should say a part is unique only when no other node of the tree goes by its name, an ancestor of the node included', () => {
        // Arrange: a part named mail beside one keyed mail, a part named card beside the node's own panel keyed card
        const document = structuredClone(DOCUMENT) as Record<string, any>;
        const children = document.screens.home.root.children;
        children.email = { component: 'text', '@id': 'mail', _text: 'Mail' };
        children.mail = { component: 'text', _text: 'Other' };
        children.other = { component: 'panel', '@id': 'card', children: {} };
        children.card = { component: 'panel', children: { inside: { component: 'text', _text: 'Inside' } } };
        const at = `${HOME}.card.children.inside`;

        // Act
        const parts = Object.fromEntries((scopeOf(document, at, SHAPES, PARTS)?.parts ?? []).map((part) => [part.path, part.unique]));

        // Assert
        expect(parts[`${HOME}.email`]).toBe(false);
        // The part keyed mail is offered a name of its own, which no node holds
        expect(parts[`${HOME}.mail`]).toBe(true);
        expect(parts[`${HOME}.other`]).toBe(false);
        expect(parts[`${HOME}.heading`]).toBe(true);
    });

    it("should give the node's properties SUI-LINK-OWN watches, its own links and name, and each other part's links", () => {
        // Act
        const heading = scopeOf(DOCUMENT, `${HOME}.heading`, SHAPES, PARTS);
        const field = scopeOf(DOCUMENT, `${HOME}.entry.children.pages`, SHAPES, PARTS);

        // Assert
        expect(heading?.own).toEqual(['tone']);
        expect(heading?.links).toEqual({ hidden: '#entry.hidden' });
        expect(field?.own).toEqual([]);
        expect(field?.links).toEqual({ value: '$.data.draft.pages' });
        expect(heading?.name).toBe('shown');
        expect(field?.parts.find((part) => part.path === `${HOME}.heading`)?.links).toEqual({ hidden: '#entry.hidden' });
    });

    it("should give the nodes of a node's slots by the shape: each one's component, or null while it is empty", () => {
        // Act and Assert
        expect(slotsOf(DOCUMENT.screens.home.root.children.list, SHAPES)).toEqual({ row: { component: 'text', text: 'title', fields: ['title'] }, empty: null });
        expect(slotsOf(DOCUMENT.screens.home.root.children.entry, SHAPES)).toEqual({ actions: { component: 'button', text: null, fields: [] } });
        expect(slotsOf(DOCUMENT.screens.home.root.children.plain, SHAPES)).toEqual({});
    });

    it('should tell a row of one linked text from a row made of parts, and give every $row field a row names', () => {
        // Arrange: a card row with two linked texts, a text row with a second link, and a text row linked elsewhere
        const card = { component: 'list', row: { component: 'panel', children: { a: { component: 'text', '<-_text': '$row.title' }, b: { component: 'text', '<-_text': '$row.author.name', '<-hidden': '$row.title' } } } };
        const twoLinks = { component: 'list', row: { component: 'text', '<-_text': '$row.title', '<-hidden': '$row.read' } };
        const elsewhere = { component: 'list', row: { component: 'text', '<-_text': '#entry.value' } };

        // Act
        const slots = [card, twoLinks, elsewhere].map((node) => slotsOf(node, SHAPES)['row']);

        // Assert
        expect(slots).toEqual([
            { component: 'panel', text: null, fields: ['title', 'author'] },
            { component: 'text', text: null, fields: ['title', 'read'] },
            { component: 'text', text: null, fields: [] }
        ]);
    });

    it("should leave out the fields a nested list's row or a nested table's cell names, where $row is the inner row", () => {
        // Arrange: a row of a panel with a title, a list of notes and a table of tags, each with a row of its own
        const outer = {
            component: 'list',
            row: {
                component: 'panel',
                children: {
                    title: { component: 'text', '<-_text': '$row.title' },
                    notes: { component: 'list', '<-items': '$row.notes', row: { component: 'text', '<-_text': '$row.heading' } },
                    tags: { component: 'table', '<-items': '$row.tags', columns: { label: { field: 'label', cell: { component: 'text', '<-_text': '$row.label' } } } }
                }
            }
        };

        // Act
        const slot = slotsOf(outer, SHAPES)['row'];

        // Assert
        expect(slot?.fields).toEqual(['title', 'notes', 'tags']);
    });
});

describe('appScopeOf', () => {
    it('should offer the logic forms every part of the app with its text content, the screens, data, unit names and results, never $.server', () => {
        // Arrange: a rule that keeps its save's result
        const document = { ...DOCUMENT, logic: { rules: { ...DOCUMENT.logic.rules, saved: { when: { path: '#addBook.pressed' }, do: [{ command: 'save-data', into: '$.data.books', value: {}, as: 'bookSaved' }] } } } };

        // Act
        const scope = appScopeOf(document, SHAPES, PARTS);

        // Assert
        expect(scope.screens.map((screen) => screen.name)).toEqual(['home', 'about']);
        expect(scope.datasets.map((dataset) => dataset.path)).toEqual(['$.data.books', '$.data.draft']);
        const banner = scope.parts.find((part) => part.name === 'banner');
        expect(banner).toMatchObject({ named: true, unique: true, path: '$.app.children.banner', component: 'text' });
        expect(banner?.properties.map((property) => property.name)).toEqual(['hidden', 'tone', '_text']);
        // Both screens hold a textField, so #textField reaches neither alone
        expect(scope.parts.filter((part) => part.name === 'textField').map((part) => part.unique)).toEqual([false, false]);
        expect(scope.parts.find((part) => part.name === 'textField')?.properties.map((property) => property.name)).toEqual(['value', 'error', '_label']);
        expect(scope.unitNames).toEqual(['rules.addBookPressed', 'rules.tidy', 'rules.saved']);
        expect(scope.results).toEqual([{ name: 'bookSaved', unit: 'rules.saved' }]);
        expect(JSON.stringify(scope)).not.toContain('never shown');
    });
});

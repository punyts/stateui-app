import { describe, expect, it } from 'vitest';
import type { PatternPart } from '../blueprint/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { JsonObject } from '../types.js';
import { applyPattern, checkPattern, checkPatternPurposes, readPattern } from './index.js';

function shapeOf(input: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', ...input }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const LIBRARY: ComponentLibrary = Object.freeze({
    panel: { tier: 'root', tag: 'ui-panel', shape: shapeOf({ properties: { _title: { type: 'string', kind: 'content', default: '' } }, layout: true }) },
    text: { tier: 'root', tag: 'ui-text', shape: shapeOf({ properties: { _text: { type: 'string', kind: 'content', default: 'Text' } } }) },
    button: { tier: 'root', tag: 'ui-button', shape: shapeOf({ properties: { _title: { type: 'string', kind: 'content', default: 'Go' } }, events: ['press'] }) },
    list: { tier: 'root', tag: 'ui-list', shape: shapeOf({ properties: { items: { type: 'object', default: {} }, pageSize: { type: 'number', default: 10 } } }) },
    app: { tier: 'root', tag: 'ui-app', shape: shapeOf({ properties: {}, layout: true }) },
    grid: { tier: 'root', tag: 'ui-grid', shape: shapeOf({ properties: { records: { type: 'object' }, row: { type: 'node', row: true } } }) },
    menu: { tier: 'root', tag: 'ui-menu', shape: shapeOf({ properties: {}, layout: true, childComponents: ['button'] }) },
    card: { tier: 'composed', tree: { component: 'panel', children: { body: { component: 'text' } } } },
    primary: { tier: 'composed', tree: { component: 'button', _title: 'Save' } }
});

const FILE = 'patterns/screen/product-grid/product-grid.pattern.json';

const PURPOSES = Object.freeze(['show products in a grid', 'browse a catalog of items', 'list things for sale']);

/** A good screen pattern: a title written at two paths, a dataset path and a page size */
function screenJson(): JsonObject {
    return {
        summary: 'A grid of products with a heading',
        purposes: [...PURPOSES],
        tree: {
            component: 'panel',
            _title: 'Products',
            children: {
                heading: { component: 'text', _text: 'Products' },
                grid: { component: 'list', '<-items': '$.data.products', pageSize: 12 },
                actions: { component: 'panel' },
                more: { component: 'card' }
            }
        },
        slots: { actions: { path: 'children.actions', description: 'Buttons above the grid' } },
        params: {
            title: { type: 'string', default: 'Products', paths: ['_title', 'children.heading._text'], description: 'The heading' },
            products: { type: 'path', required: true, paths: ['children.grid.<-items'], description: 'The dataset of products' },
            pageSize: { type: 'number', default: 12, paths: ['children.grid.pageSize'], description: 'Products per page' }
        }
    };
}

/** A screen pattern with no slots or params */
function plainJson(): JsonObject {
    return {
        summary: 'A header over some text',
        purposes: ['top navigation bar', 'header with links over the content', 'frame a screen with a header'],
        tree: { component: 'panel', children: { header: { component: 'text', _text: 'App' }, body: { component: 'text' } } }
    };
}

function read(json: unknown): PatternPart {
    const result = readPattern(json, FILE, 'screen');
    expect(result.errors).toEqual([]);
    return result.pattern as PatternPart;
}

function problems(json: unknown): string[] {
    return readPattern(json, FILE, 'screen').errors.map((error) => `${error.code} ${error.message}`);
}

describe('readPattern', () => {
    it('should read a good screen pattern with its slots and params', () => {
        // Arrange and Act
        const pattern = read(screenJson());

        // Assert
        expect(pattern.kind).toBe('screen');
        expect(pattern.summary).toBe('A grid of products with a heading');
        expect(pattern.purposes).toEqual(PURPOSES);
        expect(pattern.slots).toEqual({ actions: { path: 'children.actions', description: 'Buttons above the grid' } });
        expect(pattern.params.products).toEqual({ type: 'path', required: true, paths: ['children.grid.<-items'], description: 'The dataset of products' });
        expect(pattern.params.title?.default).toBe('Products');
    });

    it('should read a pattern with no slots or params as empty maps', () => {
        // Arrange and Act
        const pattern = read(plainJson());

        // Assert
        expect(pattern.slots).toEqual({});
        expect(pattern.params).toEqual({});
    });

    it('should refuse a file that is not an object', () => {
        expect(problems(['tree'])).toEqual([`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at $: must be an object`]);
    });

    it.each([
        ['missing', undefined],
        ['multi-line', 'A grid\nof products'],
        ['too long', 'x'.repeat(121)]
    ])('should refuse a %s summary', (_label, summary) => {
        // Arrange
        const json = { ...screenJson(), summary } as JsonObject;

        // Act and Assert
        expect(problems(json)).toEqual([`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at $.summary: must be one line of at most 120 characters`]);
    });

    it('should refuse purposes that fail the phrase rules', () => {
        // Arrange
        const json = { ...screenJson(), purposes: ['only one phrase'] };

        // Act and Assert
        expect(problems(json)).toEqual([`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at $.purposes: must list 3 to 8 phrases, not 1`]);
    });

    it('should refuse a missing tree', () => {
        // Arrange
        const { tree: _tree, ...json } = screenJson();

        // Act and Assert
        expect(problems(json)).toContain(`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at $.tree: must be a node with a "component" name`);
    });

    it('should read a frame naming the content and menu slots, and refuse one naming no slot', () => {
        // Arrange
        const json = (frame: unknown): JsonObject => ({
            summary: 'A header over the content',
            purposes: ['a header over every screen', 'a menu of the screens', 'the content below a bar'],
            tree: { component: 'panel', children: { menu: { component: 'panel', children: {} }, content: { component: 'panel', children: {} } } },
            slots: { menu: { path: 'children.menu.children', description: 'The menu' }, content: { path: 'children.content.children', description: 'The content' } },
            frame
        }) as unknown as JsonObject;

        // Act
        const read = readPattern(json({ content: 'content', menu: 'menu' }), FILE, 'screen');
        const wrong = readPattern(json({ content: 'body' }), FILE, 'screen');

        // Assert
        expect(read.errors).toEqual([]);
        expect(read.pattern?.frame).toEqual({ content: 'content', menu: 'menu' });
        expect(wrong.errors.map((error) => error.message)).toEqual([expect.stringContaining('$.frame.content: must name a slot of the pattern')]);
    });

    it('should name the allowed keys for an unknown key', () => {
        expect(problems({ ...screenJson(), layout: 'grid' })).toEqual([
            `SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at $.layout: unknown key (the keys here are "kind", "summary", "purposes", "tree", "slots", "params", "arrangements", "frame", "fixed", "@version")`
        ]);
    });

    it('should refuse a kind in the file that is not the folder kind', () => {
        expect(problems({ ...screenJson(), kind: 'shell' })).toEqual([`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at $.kind: is "shell" but the folder is "screen"`]);
    });

    it.each([
        ['not an object', { actions: 'children.actions' }, '$.slots.actions: must be an object { path, description }'],
        ['without a path', { actions: { description: 'Buttons' } }, '$.slots.actions.path: must be a path in the tree, such as "children.main"'],
        ['without a description', { actions: { path: 'children.actions' } }, '$.slots.actions.description: must be one line of text']
    ])('should refuse a slot %s', (_label, slots, expected) => {
        expect(problems({ ...screenJson(), slots })).toEqual([`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at ${expected}`]);
    });

    it.each([
        ['of an unknown type', { type: 'date', default: 'x', paths: ['_title'], description: 'd' }, '$.params.p.type: must be one of "string", "number", "boolean", "path", "field", "fields", "codes", "choice"'],
        ['with no paths', { type: 'string', default: 'x', paths: [], description: 'd' }, '$.params.p.paths: must list one or more paths in the tree, or none when rows lists some'],
        ['with a default that does not fit', { type: 'number', default: 'twelve', paths: ['_title'], description: 'd' }, '$.params.p.default: does not fit the type "number"'],
        ['with a path default that is not a state path', { type: 'path', default: 'products', paths: ['_title'], description: 'd' }, '$.params.p.default: does not fit the type "path"'],
        ['with neither a default nor required', { type: 'string', paths: ['_title'], description: 'd' }, '$.params.p: needs a "default" or "required": true']
    ])('should refuse a param %s', (_label, param, expected) => {
        expect(problems({ ...screenJson(), params: { p: param } })).toEqual([`SUI-PATTERN-SHAPE Pattern ${FILE} is not valid at ${expected}`]);
    });
});

describe('checkPattern', () => {
    function check(json: JsonObject): string[] {
        return checkPattern(read(json), LIBRARY, FILE).map((error) => error.message);
    }

    it('should accept good screen patterns', () => {
        expect(check(screenJson())).toEqual([]);
        expect(check(plainJson())).toEqual([]);
    });

    it('should refuse an on target that does not resolve in the tree, such as submit to $parent outside a form', () => {
        // Arrange
        const json = plainJson();
        ((json.tree as JsonObject).children as JsonObject).save = { component: 'button', on: { press: { command: 'submit', target: '$parent' } } };

        // Act
        const messages = check(json);

        // Assert
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('$.tree.children.save');
        expect(messages[0]).toContain('SUI-ON-TARGET');
    });

    it('should accept in a slot that names its components a composed component whose root is one of them, and refuse another', () => {
        // Arrange
        const json = plainJson();
        (json.tree as JsonObject).children = { actions: { component: 'menu', children: { save: { component: 'primary' }, info: { component: 'card' } } } };

        // Act
        const messages = check(json);

        // Assert
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('$.tree.children.actions.children.info');
    });

    it('should refuse a node whose component is not in the library', () => {
        // Arrange
        const json = screenJson();
        (json.tree as JsonObject).children = { hero: { component: 'carousel' } };

        // Act and Assert
        expect(check({ ...json, slots: {}, params: {} })).toEqual([`Pattern ${FILE} is not valid at $.tree.children.hero: component "carousel" is not in the library`]);
    });

    it('should refuse a node that fails its shape, and not open a composed node', () => {
        // Arrange
        const json = screenJson();
        ((json.tree as JsonObject).children as JsonObject).heading = { component: 'text', _text: 'Products', size: 'huge' };
        ((json.tree as JsonObject).children as JsonObject).more = { component: 'card', anything: 1 };

        // Act
        const messages = check(json);

        // Assert
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatch(/^Pattern .* is not valid at \$\.tree\.children\.heading\.size: SUI-STATE-[A-Z-]+: Property "size"/);
    });

    it('should refuse slot and param paths that do not resolve in the tree', () => {
        // Arrange
        const json = screenJson();
        json.slots = { actions: { path: 'children.nowhere.children', description: 'Buttons' } };
        (json.params as JsonObject).pageSize = { type: 'number', default: 12, paths: ['children.grid.perPage'], description: 'Per page' };

        // Act and Assert
        expect(check(json)).toEqual([
            `Pattern ${FILE} is not valid at $.slots.actions.path: "children.nowhere.children" does not resolve in the tree`,
            `Pattern ${FILE} is not valid at $.params.pageSize.paths.0: "children.grid.perPage" does not resolve in the tree`
        ]);
    });

    it('should refuse a screen that holds an app node', () => {
        // Arrange
        const json = screenJson();
        ((json.tree as JsonObject).children as JsonObject).inner = { component: 'app' };

        // Act and Assert
        expect(check(json)).toEqual([`Pattern ${FILE} is not valid at $.tree: a screen holds no "app" node; only $.app is one`]);
    });

    it('should accept $row inside a row template, also in its children, and refuse it outside', () => {
        // Arrange
        const row = { component: 'panel', '<-_title': '$row.title', children: { name: { component: 'text', '<-_text': '$row.name' } } };
        const inside = { ...screenJson(), slots: {}, params: {}, tree: { component: 'grid', '<-records': '$.data.items', row } };
        const outside = { ...screenJson(), slots: {}, params: {}, tree: { component: 'panel', children: { name: { component: 'text', '<-_text': '$row.name' } } } };

        // Act and Assert
        expect(check(inside)).toEqual([]);
        expect(check(outside)).toHaveLength(1);
        expect(check(outside)[0]).toMatch(/at \$\.tree\.children\.name\.<-_text: SUI-LINK-ROW: /);
    });

    it('should refuse a child the slot does not accept, naming the components it takes', () => {
        // Arrange
        const json = { ...screenJson(), slots: {}, params: {}, tree: { component: 'menu', children: { go: { component: 'button' }, note: { component: 'text' } } } };

        // Act and Assert
        expect(check(json)).toEqual([`Pattern ${FILE} is not valid at $.tree.children.note: component "text" is not accepted here; this slot takes "button"`]);
    });
});

describe('checkPatternPurposes', () => {
    it('should report a purpose two patterns share, compared as for components', () => {
        // Arrange
        const patterns = [
            { name: 'product-grid', file: 'a.pattern.json', purposes: ['Show products  in a grid', 'b', 'c'] },
            { name: 'dashboard', file: 'b.pattern.json', purposes: ['show products in a grid', 'd', 'e'] }
        ];

        // Act
        const errors = checkPatternPurposes(patterns);

        // Assert
        expect(errors.map((error) => [error.code, error.message])).toEqual([
            ['SUI-BUILD-PURPOSE-DUPLICATE', 'Purpose "Show products  in a grid" of product-grid in a.pattern.json repeats a purpose of dashboard']
        ]);
    });

    it('should accept patterns with distinct purposes', () => {
        expect(checkPatternPurposes([{ name: 'a', file: 'a', purposes: ['x', 'y', 'z'] }, { name: 'b', file: 'b', purposes: ['u', 'v', 'w'] }])).toEqual([]);
    });
});

describe('applyPattern', () => {
    function frozen(): PatternPart {
        const pattern = read(screenJson());
        return JSON.parse(JSON.stringify(pattern), (_key, value: unknown) => (typeof value === 'object' && value !== null ? Object.freeze(value) : value)) as PatternPart;
    }

    it('should write one value at each of its paths and the defaults of the others, leaving the pattern unchanged', () => {
        // Arrange
        const pattern = frozen();

        // Act
        const result = applyPattern(pattern, { title: 'Plants', products: '$.data.plants' });

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.tree?._title).toBe('Plants');
        expect((result.tree?.children as JsonObject).heading).toEqual({ component: 'text', _text: 'Plants' });
        expect((result.tree?.children as JsonObject).grid).toEqual({ component: 'list', '<-items': '$.data.plants', pageSize: 12 });
        expect(result.slots).toEqual([{ name: 'actions', path: 'children.actions', description: 'Buttons above the grid' }]);
        expect(pattern.tree._title).toBe('Products');
    });

    it('should refuse a missing required param', () => {
        // Arrange and Act
        const result = applyPattern(frozen(), { title: 'Plants' });

        // Assert
        expect(result.tree).toBeUndefined();
        expect(result.errors.map((error) => error.message)).toEqual(['Pattern param "products" is required (type "path")']);
    });

    it('should refuse an unknown param, naming the params there are', () => {
        // Arrange and Act
        const result = applyPattern(frozen(), { products: '$.data.plants', heading: 'Plants' });

        // Assert
        expect(result.errors.map((error) => [error.code, error.message])).toEqual([
            ['SUI-PATTERN-PARAM', 'Pattern param "heading" is not a param of this pattern (its params are "title", "products", "pageSize")']
        ]);
    });

    it('should refuse a value of the wrong type', () => {
        // Arrange and Act
        const result = applyPattern(frozen(), { products: '$.data.plants', pageSize: '12' });

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual(['Pattern param "pageSize" must be of type "number"']);
    });
});

describe('applyPattern with a model', () => {
    const board: PatternPart = {
        kind: 'screen', summary: 'A board', purposes: ['a', 'b', 'c'], slots: {},
        tree: { component: 'panel', children: { board: { component: 'board', '<-records': '$.data.records', columnField: 'status', labelField: 'title', columns: {} } } },
        params: {
            records: { type: 'path', default: '$.data.records', paths: ['children.board.<-records'], description: 'The records' },
            label: { type: 'field', of: 'records', pick: 'label', default: 'title', paths: ['children.board.labelField'], description: 'The card title' },
            column: { type: 'field', of: 'records', pick: 'code', default: 'status', paths: ['children.board.columnField'], description: 'The column field' },
            columns: { type: 'codes', of: 'column', default: [], each: { _title: '{label}' }, paths: ['children.board.columns'], description: 'The columns' },
            shown: { type: 'fields', of: 'records', count: 2, default: [], paths: ['children.board.shown'], description: 'The card lines' }
        }
    };
    const runs = {
        fields: {
            productName: { type: 'string', label: 'Product' },
            number: { type: 'string', label: 'Number', required: true },
            plannedQuantity: { type: 'integer', label: 'Planned' },
            workCenter: { type: 'reference', label: 'Work center' },
            stage: { type: 'code', label: 'Stage', codes: { planned: 'Planned', running: 'Running', done: 'Done' } }
        }
    };
    const models = (path: string) => (path === '$.data.productionRuns' ? runs : undefined);

    it('should fill the fields and codes left out from the model of the bound dataset', () => {
        // Arrange and Act
        const result = applyPattern(board, { records: '$.data.productionRuns' }, models);

        // Assert
        expect(result.errors).toEqual([]);
        const node = (result.tree?.children as JsonObject).board as JsonObject;
        expect(node.labelField).toBe('number');
        expect(node.columnField).toBe('stage');
        expect(node.columns).toEqual({ planned: { _title: 'Planned' }, running: { _title: 'Running' }, done: { _title: 'Done' } });
        expect(node.shown).toEqual(['productName', 'plannedQuantity']);
    });

    it('should refuse a field the model of the bound dataset does not have', () => {
        // Arrange and Act
        const result = applyPattern(board, { records: '$.data.productionRuns', label: 'nickname' }, models);

        // Assert
        expect(result.tree).toBeUndefined();
        expect(result.errors.map((error) => error.message)).toEqual(['Pattern param "label" names "nickname", not a field of the model of "records"']);
    });

    it('should write a fields param with an entry as an object keyed by field, labelled from the model', () => {
        // Arrange
        const table: PatternPart = { ...board, params: { records: board.params.records!, cols: { type: 'fields', of: 'records', default: [], each: { _title: '{label}', field: '{field}' }, paths: ['children.board.columns'], description: 'The columns' } } };

        // Act
        const result = applyPattern(table, { records: '$.data.productionRuns', cols: ['plannedQuantity', 'number'] }, models);

        // Assert
        expect(((result.tree?.children as JsonObject).board as JsonObject).columns).toEqual({ plannedQuantity: { _title: 'Planned', field: 'plannedQuantity' }, number: { _title: 'Number', field: 'number' } });
    });

    it('should start a later fields param after the fields an earlier one shows, unless the arrangement leaves that one out', () => {
        // Arrange: the band and the board read the records, with no field param before them
        const banded: PatternPart = {
            ...board,
            tree: { component: 'panel', children: { band: { component: 'panel' }, board: { component: 'board', '<-records': '$.data.records' } } },
            params: {
                records: board.params.records!,
                key: { type: 'fields', of: 'records', count: 2, default: [], paths: ['children.band.shown'], description: 'The key fields' },
                shown: { type: 'fields', of: 'records', count: 2, default: [], paths: ['children.board.shown'], description: 'The card lines' }
            },
            arrangements: {
                banded: { summary: 'With the band', purposes: ['a', 'b', 'c'], writes: {} },
                plain: { summary: 'No band', purposes: ['d', 'e', 'f'], writes: { 'children.band': null } }
            }
        };

        // Act
        const withBand = applyPattern(banded, { records: '$.data.productionRuns' }, models, 'banded');
        const plain = applyPattern(banded, { records: '$.data.productionRuns' }, models, 'plain');

        // Assert
        const children = withBand.tree?.children as JsonObject;
        expect((children.band as JsonObject).shown).toEqual(['number', 'productName']);
        expect((children.board as JsonObject).shown).toEqual(['plannedQuantity', 'stage']);
        expect(((plain.tree?.children as JsonObject).board as JsonObject).shown).toEqual(['number', 'productName']);
    });

    it('should take the defaults when the dataset has no model to read', () => {
        // Arrange and Act
        const result = applyPattern(board, {});

        // Assert
        expect(result.errors).toEqual([]);
        const node = (result.tree?.children as JsonObject).board as JsonObject;
        expect(node.labelField).toBe('title');
        expect(node.columns).toEqual({});
    });
});

describe('readPattern with model params', () => {
    it('should refuse an of that names no param of the right type', () => {
        // Arrange
        const json = { kind: 'screen', summary: 'A list', purposes: ['a', 'b', 'c'], tree: { component: 'panel' },
            params: { label: { type: 'field', of: 'missing', default: 'name', paths: ['_title'], description: 'The label' } } };

        // Act
        const result = readPattern(json, 'list.pattern.json', 'screen');

        // Assert
        expect(result.errors.map((error) => error.message)).toEqual(['Pattern list.pattern.json is not valid at $.params.label.of: must name a "path" param of this pattern']);
    });
});

describe('applyPattern rows and options', () => {
    it('should write a field as a row link at its rows, and a code field\'s options in each entry of the fields the title does not show', () => {
        // Arrange
        const pattern: PatternPart = {
            kind: 'screen', summary: 'Cards', purposes: ['a', 'b', 'c'], slots: {},
            tree: { component: 'panel', children: { grid: { component: 'recordGrid', '<-records': '$.data.records', row: { component: 'card', '<-_title': '$row.title' } } } },
            params: {
                records: { type: 'path', default: '$.data.records', paths: ['children.grid.<-records'], description: 'The records' },
                label: { type: 'field', of: 'records', pick: 'label', default: 'title', paths: ['children.grid.labelField'], rows: ['children.grid.row.<-_title'], description: 'The title' },
                terms: { type: 'fields', of: 'records', count: 2, default: [], each: { _term: '{label}', field: '{field}', options: '{options}' }, paths: ['children.grid.terms'], description: 'The terms' }
            }
        };
        const model = { fields: { name: { type: 'string', label: 'Name' }, stage: { type: 'code', label: 'Stage', codes: { open: 'Open', shut: 'Shut' } } } };

        // Act
        const result = applyPattern(pattern, { records: '$.data.rooms' }, () => model);

        // Assert
        const grid = (result.tree?.children as JsonObject).grid as JsonObject;
        expect((grid.row as JsonObject)['<-_title']).toBe('$row.name');
        expect(grid.terms).toEqual({
            stage: { _term: 'Stage', field: 'stage', options: { open: { _label: 'Open' }, shut: { _label: 'Shut' } } }
        });
    });
});

/** The good screen pattern with two arrangements: the grid as written, and the heading left out over a two-column grid */
function arrangedJson(): JsonObject {
    return {
        ...screenJson(),
        tree: { ...(screenJson().tree as JsonObject), layout: { type: 'column', gap: 'md' } },
        arrangements: {
            stacked: { summary: 'The heading over the grid', purposes: ['grid under a heading', 'stacked product sections', 'heading first then items'], writes: {} },
            'two-up': {
                summary: 'No heading, the sections two to a row',
                purposes: ['two sections side by side', 'products without a heading', 'a compact two column grid'],
                writes: { layout: { type: 'grid', cols: 2, collapseBelow: 'md' }, 'children.more.placement': { span: 2 }, 'children.heading': null }
            }
        }
    };
}

describe('pattern arrangements', () => {
    it('should apply the first arrangement when none is named, and the named one with its writes and a left out node', () => {
        // Arrange
        const { pattern } = readPattern(arrangedJson(), FILE, 'screen');

        // Act
        const first = applyPattern(pattern as PatternPart, { products: '$.data.items' });
        const twoUp = applyPattern(pattern as PatternPart, { products: '$.data.items' }, undefined, 'two-up');

        // Assert
        expect(first.errors).toEqual([]);
        expect(first.tree?.layout).toEqual({ type: 'column', gap: 'md' });
        expect((first.tree?.children as JsonObject).heading).toEqual({ component: 'text', _text: 'Products' });
        expect(twoUp.errors).toEqual([]);
        expect(twoUp.tree?.layout).toEqual({ type: 'grid', cols: 2, collapseBelow: 'md' });
        expect(Object.keys(twoUp.tree?.children as JsonObject)).toEqual(['grid', 'actions', 'more']);
        expect((twoUp.tree?.children as JsonObject).more).toEqual({ component: 'card', placement: { span: 2 } });
        expect(twoUp.slots).toEqual(first.slots);
    });

    it('should refuse an arrangement the pattern does not have, naming the ones it has', () => {
        // Arrange
        const { pattern } = readPattern(arrangedJson(), FILE, 'screen');

        // Act
        const result = applyPattern(pattern as PatternPart, { products: '$.data.items' }, undefined, 'three-up');

        // Assert
        expect(result.tree).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-PATTERN-PARAM']);
        expect(result.errors[0]?.message).toContain('"stacked", "two-up"');
    });

    it('should refuse a write that is not a layout or placement, a placement order, a region layout and a single arrangement', () => {
        // Arrange
        const json = arrangedJson();
        const arrangements = json.arrangements as JsonObject;
        (arrangements['two-up'] as JsonObject).writes = {
            'children.heading._text': 'Hi',
            'children.more.placement': { order: 1 },
            layout: { type: 'region' }
        };
        const single = { ...arrangedJson(), arrangements: { only: arrangements.stacked } };

        // Act
        const errors = readPattern(json, FILE, 'screen').errors.map((error) => error.message).join('\n');
        const singleErrors = readPattern(single, FILE, 'screen').errors;

        // Assert
        expect(errors).toContain('children.heading._text');
        expect(errors).toContain('"order"');
        expect(errors).toContain('"region"');
        expect(singleErrors.map((error) => error.code)).toEqual(['SUI-PATTERN-SHAPE']);
    });

    it('should refuse an arrangement that writes at a node the tree does not have', () => {
        // Arrange
        const json = arrangedJson();
        ((json.arrangements as JsonObject)['two-up'] as JsonObject).writes = { 'children.nothing.placement': { span: 2 } };
        const { pattern } = readPattern(json, FILE, 'screen');

        // Act
        const missing = checkPattern(pattern as PatternPart, LIBRARY, FILE);
        const good = checkPattern(readPattern(arrangedJson(), FILE, 'screen').pattern as PatternPart, LIBRARY, FILE);

        // Assert
        expect(missing.map((error) => error.message).join('\n')).toContain('"children.nothing" is not a node of the tree');
        expect(good).toEqual([]);
    });

    it('should write the orientation, collapseBelow and overflow an arrangement names, and refuse an orientation that is not a name', () => {
        // Arrange
        const json = arrangedJson();
        ((json.arrangements as JsonObject)['two-up'] as JsonObject).writes = { 'children.more.orientation': 'horizontal', 'children.more.collapseBelow': 'none', 'children.more.overflow': 'scroll' };
        const wrong = arrangedJson();
        ((wrong.arrangements as JsonObject)['two-up'] as JsonObject).writes = { 'children.more.orientation': { type: 'row' } };
        const { pattern } = readPattern(json, FILE, 'screen');

        // Act
        const twoUp = applyPattern(pattern as PatternPart, { products: '$.data.items' }, undefined, 'two-up');
        const errors = readPattern(wrong, FILE, 'screen').errors.map((error) => error.message).join('\n');

        // Assert
        expect((twoUp.tree?.children as JsonObject).more).toMatchObject({ orientation: 'horizontal', collapseBelow: 'none', overflow: 'scroll' });
        expect(errors).toContain('its orientation, collapseBelow or overflow as a name');
    });

    it('should leave out the slots of a node an arrangement leaves out, and keep the others at their paths', () => {
        // Arrange
        const json = arrangedJson();
        ((json.arrangements as JsonObject)['two-up'] as JsonObject).writes = { 'children.actions': null };
        const { pattern } = readPattern(json, FILE, 'screen');

        // Act
        const errors = checkPattern(pattern as PatternPart, LIBRARY, FILE);
        const stacked = applyPattern(pattern as PatternPart, { products: '$.data.items' }, undefined, 'stacked');
        const twoUp = applyPattern(pattern as PatternPart, { products: '$.data.items' }, undefined, 'two-up');

        // Assert
        expect(errors).toEqual([]);
        expect(Object.keys(twoUp.tree?.children as JsonObject)).not.toContain('actions');
        expect(twoUp.slots).toEqual(stacked.slots.filter((slot) => !slot.path.startsWith('children.actions')));
        expect(twoUp.slots.length).toBeLessThan(stacked.slots.length);
    });
});

describe('choice params', () => {
    /** The good screen pattern with a heading drawn plain or as a big title */
    function choiceJson(): JsonObject {
        const json = screenJson();
        (json.params as JsonObject).header = {
            type: 'choice',
            default: 'plain',
            paths: [],
            description: 'How the heading is drawn',
            options: { plain: {}, display: { 'children.heading._text': 'PRODUCTS', 'children.actions._title': 'Tools' } }
        };
        return json;
    }

    it('should write the values of the chosen option, and of the default when none is given', () => {
        // Arrange
        const { pattern } = readPattern(choiceJson(), FILE, 'screen');

        // Act
        const plain = applyPattern(pattern as PatternPart, { products: '$.data.items' });
        const display = applyPattern(pattern as PatternPart, { products: '$.data.items', header: 'display' });

        // Assert
        expect(checkPattern(pattern as PatternPart, LIBRARY, FILE)).toEqual([]);
        expect(((plain.tree?.children as JsonObject).heading as JsonObject)._text).toBe('Products');
        expect(((display.tree?.children as JsonObject).heading as JsonObject)._text).toBe('PRODUCTS');
        expect(((display.tree?.children as JsonObject).actions as JsonObject)._title).toBe('Tools');
    });

    it('should refuse an option the param does not have, a default that is no option and paths on a choice', () => {
        // Arrange
        const { pattern } = readPattern(choiceJson(), FILE, 'screen');
        const json = choiceJson();
        Object.assign((json.params as JsonObject).header as JsonObject, { default: 'band', paths: ['children.heading._text'] });

        // Act
        const applied = applyPattern(pattern as PatternPart, { products: '$.data.items', header: 'band' });
        const read = readPattern(json, FILE, 'screen').errors.map((error) => error.message).join('\n');

        // Assert
        expect(applied.errors[0]?.message).toContain('"plain", "display"');
        expect(read).toContain('$.params.header.default');
        expect(read).toContain('$.params.header.paths');
    });

    it('should refuse an option that writes at a path the tree does not have', () => {
        // Arrange
        const json = choiceJson();
        (((json.params as JsonObject).header as JsonObject).options as JsonObject).display = { 'children.nothing.textRole': 'display' };

        // Act
        const errors = checkPattern(readPattern(json, FILE, 'screen').pattern as PatternPart, LIBRARY, FILE);

        // Assert
        expect(errors.map((error) => error.message).join('\n')).toContain('children.nothing.textRole');
    });
});

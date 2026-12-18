import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseShape, validateNode } from '../core/shape/index.js';
import type { PropertyShape, Shape } from '../core/shape/index.js';
import type { ScannedComponent } from '../core/convention/index.js';
import type { Node } from '../core/types.js';
import { composedEntry, emitCatalog, exampleNode, rootEntry, shapeEntry, sizeOf } from './catalog.js';
import type { CatalogShape, ComponentCatalogEntry } from './catalog.js';
import { buildLibrary } from './index.js';
import { buildThemeSection } from './theme.js';

const THEME = buildThemeSection().theme;

const temporary: string[] = [];

async function library(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'stateui-app-catalog-'));
    temporary.push(dir);
    for (const [path, text] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), text, 'utf8');
    }
    return dir;
}

function parsed(input: unknown): Shape {
    const result = parseShape(input, 'x.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

function scanned(name: string, group = 'atoms', locales: Record<string, string> = {}): ScannedComponent {
    return { name, tier: 'root', tag: `ui-${name}`, group, files: {}, locales };
}

afterEach(async () => {
    for (const dir of temporary.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('sizeOf', () => {
    it.each([
        ['atoms', 'atom'],
        ['components/molecules', 'molecule'],
        ['composites', 'composite'],
        ['components/composed', 'composite'],
        ['molecules/atoms', 'atom']
    ])('should give %s the size %s', (group, size) => {
        expect(sizeOf(group)).toBe(size);
    });

    it('should give no size to an unknown or empty group', () => {
        expect(sizeOf('g')).toBeUndefined();
        expect(sizeOf('')).toBeUndefined();
        expect(sizeOf('constructor')).toBeUndefined();
    });
});

describe('rootEntry', () => {
    const shape = parsed({
        summary: 'A data table',
        layout: true,
        events: ['sort'],
        commands: ['reset'],
        properties: {
            _title: { type: 'string', kind: 'content', required: true },
            body: { type: 'node' },
            columns: {
                type: 'map',
                items: { _header: { type: 'string', kind: 'content' }, cell: { type: 'node', row: true } }
            },
            width: { type: 'string', values: ['s', 'm'], required: true },
            count: { type: 'integer', required: true, validators: { range: { min: 2 } } }
        }
    });

    it('should describe content properties, slots, events, commands, layout and locales', () => {
        const entry = rootEntry(scanned('table', 'molecules', { de: 'a', fr: 'b' }), shape, 'molecule');

        expect(entry).toMatchObject({
            name: 'table',
            tier: 'root',
            size: 'molecule',
            summary: 'A data table',
            content: ['_title', 'columns._header'],
            slots: [
                { name: 'body', row: false },
                { name: 'columns.cell', row: true }
            ],
            events: ['sort'],
            commands: ['reset'],
            layout: true,
            locales: ['de', 'fr']
        });
        expect(entry.shape.properties.width?.values).toEqual(['s', 'm']);
    });

    it('should give an example with the required properties that passes validation', () => {
        const example = exampleNode('table', shape);

        expect(example).toEqual({ component: 'table', _title: 'x', width: 's', count: 2 });
        expect(validateNode(shape, example, '$.app')).toEqual([]);
    });

    it('should use the default of a required property in the example', () => {
        const withDefault = parsed({ summary: 'x', properties: { mode: { type: 'string', required: true, default: 'a' } } });

        expect(exampleNode('t', withDefault)).toEqual({ component: 't', mode: 'a' });
    });

    it('should add a property that requiredWhen makes required to the example', () => {
        const conditional = parsed({
            summary: 'x',
            properties: {
                decorative: { type: 'boolean', default: false },
                _alt: { type: 'string', kind: 'content', requiredWhen: { property: 'decorative', equals: false } },
                _note: { type: 'string', kind: 'content', requiredWhen: { property: 'decorative', equals: true } }
            }
        });

        const example = exampleNode('image', conditional);

        expect(example).toEqual({ component: 'image', _alt: 'x' });
        expect(validateNode(conditional, example, '$.app')).toEqual([]);
    });

    it('should carry tokens, placement and exposes when the shape declares them', () => {
        const area = parsed({ summary: 'x', properties: { area: { type: 'string' } } }).properties.area as PropertyShape;
        const declared: CatalogShape = {
            ...shape,
            tokens: [{ path: 'table.gap', group: 'table', type: 'dimension', default: '{space.gap.md}' }],
            placement: { area },
            exposes: { columns: 'The columns' }
        };

        const entry = rootEntry(scanned('table'), declared, 'atom');

        expect(entry.tokens).toEqual([{ path: 'table.gap', group: 'table', type: 'dimension', default: '{space.gap.md}' }]);
        expect(entry.placement).toEqual({ area });
        expect(entry.exposes).toEqual({ columns: 'The columns' });
        expect(Object.keys(entry.shape)).toEqual(['summary', 'properties', 'shared', 'events', 'commands', 'layout', 'tokens']);
    });

    it('should leave the optional keys out when the shape does not declare them', () => {
        const keys = Object.keys(rootEntry(scanned('table'), shape, 'atom'));

        for (const key of ['tokens', 'placement', 'exposes']) expect(keys).not.toContain(key);
    });

    it('should say a component takes children when its shape says so or lists the components its children may be', () => {
        // Arrange
        const strip = parsed({ summary: 'x', takesChildren: true });
        const list = parsed({ summary: 'x', childComponents: ['item'] });
        const leaf = parsed({ summary: 'x' });

        // Act
        const entries = [strip, list, leaf].map((each) => rootEntry(scanned('table'), each, 'atom'));

        // Assert
        expect(entries.map((entry) => entry.takesChildren)).toEqual([true, true, false]);
        expect(entries[0]?.shape.takesChildren).toBe(true);
        expect('takesChildren' in (entries[2]?.shape ?? {})).toBe(false);
    });
});

describe('shared and own properties', () => {
    it('should list the shared properties and the own ones separately', () => {
        const declared = parsed({
            summary: 'x',
            properties: { width: { type: 'string', values: ['narrow', 'wide'] } },
            shared: { tone: { default: 'accent' }, size: {} }
        });

        const entry = rootEntry(scanned('table'), declared, 'atom');

        expect(entry.shared).toEqual(['tone', 'category', 'size', 'hidden']);
        expect(entry.own).toEqual(['width']);
        expect(Object.keys(entry.shape.properties)).toEqual(['width', 'tone', 'category', 'size', 'hidden']);
    });

    it('should list hidden as the only shared property of a shape that declares none', () => {
        const entry = rootEntry(scanned('table'), parsed({ summary: 'x' }), 'atom');

        expect(entry.shared).toEqual(['hidden']);
        expect(entry.own).toEqual([]);
    });
});

describe('composedEntry', () => {
    it('should keep the default tree and list the exposed paths on the entry', () => {
        const tree = { component: 'card', body: { component: 'text' } } as Node;

        const entry = composedEntry({ ...scanned('panel', 'composed'), tier: 'composed' }, tree, 'composite', [{ path: 'body', description: 'The body' }]);

        expect(entry).toMatchObject({ name: 'panel', tier: 'composed', size: 'composite', tree: { component: 'card', body: { component: 'text' } } });
        expect('exposes' in (entry.tree as Record<string, unknown>)).toBe(false);
        expect(entry.exposes).toEqual([{ path: 'body', description: 'The body' }]);
    });
});

describe('shapeEntry', () => {
    it('should give a shape component its summary, search keys, own and content properties, events and tokens, and no tag', () => {
        const shape = parsed({
            summary: 'A bar of a bar chart',
            category: 'graphics',
            purposes: ['show one value as a bar', 'compare values side by side', 'draw a bar of a chart'],
            tokenGroup: 'bar',
            tokens: { fill: '{color.accent.base}' },
            events: ['press'],
            properties: { _label: { type: 'string', kind: 'content' }, value: { type: 'number', required: true } }
        });
        const { tag: _tag, ...component } = scanned('bar', 'atoms', { de: 'atoms/bar/bar.locale.de.json' });

        const entry = shapeEntry({ ...component, tier: 'shape' }, shape, 'atom');

        expect(entry).toEqual({
            name: 'bar',
            tier: 'shape',
            size: 'atom',
            summary: 'A bar of a bar chart',
            category: 'graphics',
            purposes: ['show one value as a bar', 'compare values side by side', 'draw a bar of a chart'],
            shape: {
                summary: shape.summary,
                properties: shape.properties,
                shared: shape.shared,
                events: ['press'],
                commands: [],
                layout: false,
                tokens: shape.tokens
            },
            own: ['_label', 'value'],
            content: ['_label'],
            events: ['press'],
            locales: ['de'],
            example: { component: 'bar', value: 0 },
            tokens: [{ path: 'bar.fill', group: 'bar', type: 'color', default: '{color.accent.base}' }]
        });
        expect(validateNode(entry.shape, entry.example, '$.app')).toEqual([]);
    });

    it('should keep the shapes a group shape takes in its children, in the shape and on the entry', () => {
        const shape = parsed({ summary: 'A group of shapes', childComponents: ['bar', 'dot'], properties: {} });
        const { tag: _tag, ...component } = scanned('group', 'molecules');

        const entry = shapeEntry({ ...component, tier: 'shape' }, shape, 'molecule');

        expect(entry.shape.childComponents).toEqual(['bar', 'dot']);
        expect(entry.childComponents).toEqual(['bar', 'dot']);
    });

    it('should keep what a command needs in the shape of the entry', () => {
        // Arrange
        const shape = parsed({ summary: 'A list of records', commands: ['scrollTo', 'scrollToEnd'], commandNeeds: { scrollTo: 'value' }, properties: {} });

        // Act
        const entry = rootEntry(scanned('rows', 'composites'), shape, 'composite');

        // Assert
        expect(entry.shape.commandNeeds).toEqual({ scrollTo: 'value' });
    });

    it('should list the options of the graphics validators, with the field list of fields, in the catalog text', () => {
        const viewBox = {
            x: { type: 'number', required: true },
            y: { type: 'number', required: true },
            width: { type: 'number', required: true, validators: { range: { min: 0 } } },
            height: { type: 'number', required: true, validators: { range: { min: 0 } } }
        };
        const shape = parsed({
            summary: 'A shape with every graphics validator',
            properties: {
                fill: { type: 'string', validators: { color: true } },
                d: { type: 'string', validators: { pathData: true } },
                points: { type: 'array', validators: { points: true } },
                origin: { type: 'array', validators: { vector: 2 } },
                viewBox: { type: 'object', validators: { fields: viewBox } },
                src: { type: ['string', 'object'], validators: { media: { types: ['image/png'] } } }
            }
        });
        const { tag: _tag, ...component } = scanned('figure');

        const entry = shapeEntry({ ...component, tier: 'shape' }, shape, 'atom');
        const text = emitCatalog([entry], THEME).text;
        const written = (JSON.parse(text) as { components: { shape: Shape }[] }).components[0]?.shape.properties;

        expect(written?.viewBox?.validators).toEqual({ fields: viewBox });
        expect(written?.fill?.validators).toEqual({ color: true });
        expect(written?.d?.validators).toEqual({ pathData: true });
        expect(written?.points?.validators).toEqual({ points: true });
        expect(written?.origin?.validators).toEqual({ vector: 2 });
        expect(written?.src?.validators).toEqual({ media: { types: ['image/png'] } });
    });

    it('should give an example that passes the graphics validators of its required properties', () => {
        const shape = parsed({
            summary: 'A shape whose required properties all carry graphics validators',
            properties: {
                fill: { type: 'string', required: true, validators: { color: true } },
                d: { type: 'string', required: true, validators: { pathData: true } },
                points: { type: 'array', required: true, validators: { points: true, length: { min: 2, max: 2 } } },
                origin: { type: 'array', required: true, validators: { vector: 3 } },
                src: { type: ['object', 'string'], required: true, validators: { media: { types: ['image/png'] } } },
                material: {
                    type: 'object',
                    required: true,
                    validators: {
                        fields: {
                            color: { type: 'string', required: true, validators: { color: true } },
                            opacity: { type: 'number', required: true, validators: { range: { min: 0.5, max: 1 } } },
                            side: { type: 'string', required: true, values: ['front', 'back'] },
                            blend: { type: 'string', required: true, validators: { oneOf: ['normal', 'add'] } },
                            map: { type: 'object', required: true, validators: { media: { types: ['image/jpeg'] } } },
                            offset: { type: 'array', required: true, validators: { vector: 2 } },
                            flat: { type: 'boolean', required: true },
                            note: { type: 'string', required: true },
                            optional: { type: 'number' }
                        }
                    }
                }
            }
        });

        const example = exampleNode('figure', shape);

        expect(example).toMatchObject({ fill: '#000000', d: 'M0 0', points: [[0, 0], [0, 0]], origin: [0, 0, 0], src: { type: 'image/png', size: 0 } });
        expect(example.material).not.toHaveProperty('optional');
        expect(validateNode(shape, example, '$.app')).toEqual([]);
    });
});

describe('emitCatalog', () => {
    it('should sort entries by name and give the same text for any input order', () => {
        const entries: ComponentCatalogEntry[] = ['zeta', 'alpha', 'mid'].map((name) =>
            rootEntry(scanned(name), parsed({ summary: name }), 'atom')
        );

        const first = emitCatalog(entries, THEME);
        const second = emitCatalog([...entries].reverse(), THEME);

        expect(first.catalog.components.map((entry) => entry.name)).toEqual(['alpha', 'mid', 'zeta']);
        expect(second.text).toBe(first.text);
        expect(first.text.endsWith('}\n')).toBe(true);
    });
});

describe('catalog.json from buildLibrary', () => {
    const SHAPE = '{ "summary": "A test component" }';

    it('should write the same catalog that the result holds, with the composed default tree', async () => {
        const source = await library({
            'atoms/one/one.view.html': '<p></p>',
            'atoms/one/one.state.json': SHAPE,
            'atoms/one/one.locale.de.json': '{}',
            'composites/two/two.composed.json': '{ "component": "one", "exposes": { "hidden": "Whether it shows" } }'
        });
        const out = await library({});

        const result = await buildLibrary(source, out);

        const written = JSON.parse(await readFile(join(out, 'catalog.json'), 'utf8'));
        expect(result.errors).toEqual([]);
        expect(written).toEqual(JSON.parse(JSON.stringify(result.catalog)));
        expect(written.components.map((entry: { name: string }) => entry.name)).toEqual(['one', 'two']);
        expect(written.components[0]).toMatchObject({ size: 'atom', locales: ['de'] });
        expect(written.components[1]).toMatchObject({ tier: 'composed', tree: { component: 'one' }, exposes: [{ path: 'hidden', description: 'Whether it shows' }] });
    });

    it('should leave out a component whose shape has no summary and report the file', async () => {
        const source = await library({
            'atoms/good/good.view.html': '<p></p>',
            'atoms/good/good.state.json': SHAPE,
            'atoms/bad/bad.view.html': '<p></p>',
            'atoms/bad/bad.state.json': '{ "properties": {} }'
        });

        const result = await buildLibrary(source, await library({}));

        expect(result.errors).toEqual([expect.objectContaining({ code: 'SUI-BUILD-SUMMARY', file: 'atoms/bad/bad.state.json' })]);
        expect(result.catalog.components.map((entry) => entry.name)).toEqual(['good']);
    });

    it('should leave out a component with a broken template and a composed file that is not a node', async () => {
        const source = await library({
            'atoms/broken/broken.view.html': '<p></div>',
            'atoms/broken/broken.state.json': SHAPE,
            'composites/odd/odd.composed.json': '[]',
            'composites/bad/bad.composed.json': '{',
            'composites/fine/fine.composed.json': '{ "component": "broken" }'
        });

        const result = await buildLibrary(source, await library({}));

        expect(result.errors.map((error) => error.file).sort()).toEqual([
            'atoms/broken/broken.view.html',
            'composites/bad/bad.composed.json',
            'composites/odd/odd.composed.json'
        ]);
        expect(result.catalog.components.map((entry) => entry.name)).toEqual(['fine']);
    });

    it('should fail a component that sits outside an atoms, molecules or composites folder', async () => {
        const source = await library({
            'misc/one/one.view.html': '<p></p>',
            'misc/one/one.state.json': SHAPE,
            'misc/two/two.composed.json': '{ "component": "one" }'
        });

        const result = await buildLibrary(source, await library({}));

        expect(result.errors.map((error) => error.file)).toEqual(['misc/one/one.view.html', 'misc/two/two.composed.json']);
        expect(result.catalog.components).toEqual([]);
        expect(result.built).toEqual([]);
    });
});

describe('search keys in catalog entries', () => {
    const PURPOSES: readonly string[] = Object.freeze(['show a list of records', 'sort rows by a column', 'pick rows to act on']);

    it('should put category and purposes at the top of a root entry, not in its shape', () => {
        const entry = rootEntry(scanned('table'), parsed({ summary: 'x', category: 'data', purposes: PURPOSES }), 'atom');

        expect(entry).toMatchObject({ category: 'data', purposes: PURPOSES });
        expect(entry.shape).not.toHaveProperty('category');
        expect(entry.shape).not.toHaveProperty('purposes');
    });

    it('should leave the keys out of a root entry whose shape has none', () => {
        const entry = rootEntry(scanned('table'), parsed({ summary: 'x' }), 'atom');

        expect(entry).not.toHaveProperty('category');
        expect(entry).not.toHaveProperty('purposes');
    });

    it('should give a composed entry its summary, category and purposes', () => {
        const entry = composedEntry(scanned('confirm'), { component: 'modal' } as Node, 'composite', [], { summary: 'Asks first', category: 'overlays', purposes: PURPOSES });

        expect(entry).toMatchObject({ tier: 'composed', summary: 'Asks first', category: 'overlays', purposes: PURPOSES });
        expect(composedEntry(scanned('confirm'), { component: 'modal' } as Node, 'composite')).not.toHaveProperty('summary');
    });
});

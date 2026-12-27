import { describe, expect, it } from 'vitest';
import { COMPONENT_CATEGORIES, MAX_PATTERN_LENGTH, MAX_PURPOSE_LENGTH, MAX_SUMMARY_LENGTH, VALIDATORS, buildDefaults, checkPurposes, normalizePurpose, isSafeUrl, parseShape, validateNode } from './index.js';
import type { Shape } from './index.js';
import type { Node } from '../types.js';

const FILE = 'form/text-field/text-field.state.json';

function shapeOf(overrides: Record<string, unknown> = {}): Shape {
    const result = parseShape({ summary: 'A test component', ...overrides }, FILE);
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

function propertyShape(property: Record<string, unknown>, name = 'value'): Shape {
    return shapeOf({ properties: { [name]: property } });
}

function codes(shape: Shape, node: Record<string, unknown>): string[] {
    return validateNode(shape, { component: 'test', ...node } as Node, '$.app').map((error) => error.code);
}

function parseCodes(json: unknown): string[] {
    return parseShape(json, FILE).errors.map((error) => error.code);
}

const FULL = {
    summary: 'A text input with a label',
    layout: true,
    events: ['change', 'invalid'],
    commands: ['focus', 'clear'],
    properties: {
        _label: { type: 'string', kind: 'content', default: 'Label' },
        width: { type: 'string', values: ['s', 'm', 'l'], default: 'm' },
        value: { type: 'string', required: true },
        header: { type: 'node' },
        src: { type: 'url', default: '' }
    }
};

describe('parseShape', () => {
    it('should read the properties a component marks @local, @secret or @transient, and refuse a mark of a property it lacks', () => {
        // Arrange
        const properties = { pressed: { type: 'object', default: {} }, value: { type: 'string', default: '' } };

        // Act
        const shape = shapeOf({ properties, '@transient': ['pressed'], '@secret': ['value'] });
        const refused = [parseCodes({ summary: 'A test component', properties, '@local': ['missing'] }), parseCodes({ summary: 'A test component', properties, '@transient': [] })];

        // Assert
        expect(shape.marks).toEqual({ transient: ['pressed'], secret: ['value'] });
        expect(refused).toEqual([['SUI-BUILD-SHAPE'], ['SUI-BUILD-SHAPE']]);
    });

    it('should read the construct-style format when every key is used', () => {
        const result = parseShape(JSON.stringify(FULL), FILE);

        expect(result.errors).toEqual([]);
        expect(result.shape).toMatchObject({
            summary: 'A text input with a label',
            layout: true,
            events: ['change', 'invalid'],
            commands: ['focus', 'clear']
        });
        expect(Object.keys(result.shape?.properties ?? {})).toEqual(['_label', 'width', 'value', 'header', 'src', 'hidden']);
        expect(result.shape?.properties._label).toMatchObject({ kind: 'content', required: false });
        expect(result.shape?.properties.value?.required).toBe(true);
    });

    it('should default the optional keys when only a summary is given', () => {
        const shape = shapeOf();

        expect(shape).toEqual({ summary: 'A test component', properties: { hidden: expect.objectContaining({ type: 'boolean', reflect: true }) }, shared: [], events: [], commands: [], layout: false });
    });

    it('should report SUI-BUILD-SHAPE with the file when the text is not JSON or not an object', () => {
        const broken = parseShape('{ nope', FILE);
        const list = parseShape('[]', FILE);

        expect(broken.errors[0]).toMatchObject({ code: 'SUI-BUILD-SHAPE', file: FILE });
        expect(list.errors[0]).toMatchObject({ code: 'SUI-BUILD-SHAPE', file: FILE });
        expect(broken.shape).toBeUndefined();
    });

    it('should report an unknown top-level key with the file', () => {
        const result = parseShape({ summary: 'x', colour: 'red' }, FILE);

        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-KEY', file: FILE });
        expect(result.errors[0]?.message).toContain('colour');
        expect(result.shape).toBeUndefined();
    });

    it('should report an unknown property key', () => {
        const result = parseShape({ summary: 'x', properties: { a: { type: 'string', shared: true } } }, FILE);

        expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-KEY', file: FILE });
    });

    it('should report every error and not just the first', () => {
        const result = parseShape({ colour: 1, properties: { a: { type: 'nope' } } }, FILE);

        expect(result.errors.map((error) => error.code)).toEqual(['SUI-BUILD-KEY', 'SUI-BUILD-SUMMARY', 'SUI-BUILD-SHAPE']);
    });

    it('should report a wrong JSON type for a key', () => {
        expect(parseCodes({ summary: 'x', layout: 'yes' })).toEqual(['SUI-BUILD-SHAPE']);
        expect(parseCodes({ summary: 'x', properties: [] })).toEqual(['SUI-BUILD-SHAPE']);
        expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', required: 1 } } })).toEqual(['SUI-BUILD-SHAPE']);
    });

    it('should report an unknown type, a bad kind and an empty values list', () => {
        expect(parseCodes({ summary: 'x', properties: { a: { type: 'date' } } })).toEqual(['SUI-BUILD-SHAPE']);
        expect(parseCodes({ summary: 'x', properties: { _a: { type: 'string', kind: 'hidden' } } })).toContain('SUI-BUILD-SHAPE');
        expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', values: [] } } })).toEqual(['SUI-BUILD-SHAPE']);
    });

    it('should report a property without a type', () => {
        expect(parseCodes({ summary: 'x', properties: { a: {} } })).toEqual(['SUI-BUILD-SHAPE']);
    });

    describe('summary', () => {
        it('should be required', () => {
            const result = parseShape({}, FILE);

            expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-SUMMARY', file: FILE });
        });

        it.each([
            ['empty', ''],
            ['blank', '   '],
            ['two lines', 'one\ntwo'],
            ['too long', 'x'.repeat(MAX_SUMMARY_LENGTH + 1)],
            ['not a string', 4]
        ])('should reject a summary that is %s', (_label, summary) => {
            expect(parseCodes({ summary })).toEqual(['SUI-BUILD-SUMMARY']);
        });

        it('should accept exactly the maximum length', () => {
            expect(parseCodes({ summary: 'x'.repeat(MAX_SUMMARY_LENGTH) })).toEqual([]);
        });
    });

    describe('property names and kind', () => {
        it('should require kind content for a _ property', () => {
            expect(parseCodes({ summary: 'x', properties: { _label: { type: 'string' } } })).toEqual(['SUI-BUILD-KIND']);
        });

        it('should require a _ name for kind content', () => {
            const result = parseShape({ summary: 'x', properties: { label: { type: 'string', kind: 'content' } } }, FILE);

            expect(result.errors).toHaveLength(1);
            expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-KIND', file: FILE });
        });

        it.each(['<-value', '$value', '__value', 'two words', '1abc', 'layout', 'on', 'component', 'placement', 'theme'])(
            'should reject the property name %s',
            (name) => {
                const result = parseShape({ summary: 'x', properties: { [name]: { type: 'string' } } }, FILE);

                expect(result.errors).toHaveLength(1);
                expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-NAME', file: FILE });
            }
        );

        it('should allow a slot named children', () => {
            expect(parseCodes({ summary: 'x', properties: { children: { type: 'node' } } })).toEqual([]);
        });
    });

    describe('events and commands', () => {
        it.each([
            [['Change']],
            [['a b']],
            [['change', 'change']],
            [[1]]
        ])('should reject the event list %j', (events) => {
            expect(parseCodes({ summary: 'x', events })).toEqual(['SUI-BUILD-SHAPE']);
        });

        it('should reject a bad command list', () => {
            expect(parseCodes({ summary: 'x', commands: ['Focus'] })).toEqual(['SUI-BUILD-SHAPE']);
        });

        it('should accept commandValues that name a declared command and a map property', () => {
            // Arrange
            const input = {
                summary: 'x',
                commands: ['show'],
                commandValues: { show: 'messages' },
                properties: { messages: { type: 'map', items: 'string', default: {} } }
            };

            // Act
            const result = parseShape(input, 'x.state.json');

            // Assert
            expect(result.errors).toEqual([]);
            expect(result.shape?.commandValues).toEqual({ show: 'messages' });
        });

        it.each([
            [{ show: 'messages' }, [], { messages: { type: 'map', items: 'string', default: {} } }],
            [{ show: 'label' }, ['show'], { label: { type: 'string', default: '' } }],
            [{ show: 'missing' }, ['show'], {}],
            [{ show: 1 }, ['show'], { messages: { type: 'map', items: 'string', default: {} } }],
            [{}, ['show'], {}]
        ])('should reject commandValues %j with commands %j', (commandValues, commands, properties) => {
            expect(parseCodes({ summary: 'x', commands, commandValues, properties })).toEqual(['SUI-BUILD-SHAPE']);
        });
    });

    describe('commandNeeds', () => {
        it('should accept commandNeeds that name declared commands with value or row', () => {
            // Arrange
            const input = { summary: 'x', commands: ['scrollTo', 'delete', 'clear'], commandNeeds: { scrollTo: 'value', delete: 'row' } };

            // Act
            const result = parseShape(input, 'x.state.json');

            // Assert
            expect(result.errors).toEqual([]);
            expect(result.shape?.commandNeeds).toEqual({ scrollTo: 'value', delete: 'row' });
        });

        it.each([
            [{ scrollTo: 'value' }, []],
            [{ scrollTo: 'key' }, ['scrollTo']],
            [{ scrollTo: 'payload' }, ['scrollTo']],
            [{ scrollTo: true }, ['scrollTo']],
            [{}, ['scrollTo']]
        ])('should reject commandNeeds %j with commands %j', (commandNeeds, commands) => {
            // Act and Assert
            expect(parseCodes({ summary: 'x', commands, commandNeeds })).toEqual(['SUI-BUILD-SHAPE']);
        });
    });

    describe('eventPayloads', () => {
        it('should accept eventPayloads that name declared events with a payload kind, and a command that needs one', () => {
            // Arrange
            const input = { summary: 'x', events: ['select', 'change'], eventPayloads: { select: 'box', change: 'place' }, commands: ['lookAt'], commandNeeds: { lookAt: 'box' } };

            // Act
            const result = parseShape(input, 'x.state.json');

            // Assert
            expect(result.errors).toEqual([]);
            expect(result.shape?.eventPayloads).toEqual({ select: 'box', change: 'place' });
            expect(result.shape?.commandNeeds).toEqual({ lookAt: 'box' });
        });

        it.each([
            [{ select: 'box' }, []],
            [{ select: 'payload' }, ['select']],
            [{ select: 1 }, ['select']],
            [{}, ['select']]
        ])('should reject eventPayloads %j with events %j', (eventPayloads, events) => {
            // Act and Assert
            expect(parseCodes({ summary: 'x', events, eventPayloads })).toEqual(['SUI-BUILD-SHAPE']);
        });
    });

    describe('validators', () => {
        it('should report an unknown validator with the file', () => {
            const result = parseShape({ summary: 'x', properties: { a: { type: 'string', validators: { email: true } } } }, FILE);

            expect(result.errors).toHaveLength(1);
            expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-VALIDATOR', file: FILE });
            expect(result.errors[0]?.message).toContain('email');
        });

        it('should not treat inherited object names as validators', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { toString: 1 } } } })).toEqual([
                'SUI-BUILD-VALIDATOR'
            ]);
        });

        it.each([
            ['oneOf', []],
            ['oneOf', 'a'],
            ['range', {}],
            ['range', { min: 5, max: 1 }],
            ['range', { low: 1 }],
            ['length', { min: -1 }],
            ['length', { min: 1.5 }]
        ])('should reject malformed %s options %j', (name, options) => {
            const type = name === 'range' ? 'number' : 'string';

            expect(parseCodes({ summary: 'x', properties: { a: { type, validators: { [name]: options } } } })).toEqual([
                'SUI-BUILD-SHAPE'
            ]);
        });

        it('should reject a validator that does not apply to the type', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'boolean', validators: { pattern: 'a' } } } })).toEqual([
                'SUI-BUILD-SHAPE'
            ]);
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { range: { min: 1 } } } } })).toEqual([
                'SUI-BUILD-SHAPE'
            ]);
        });

        it('should reject a pattern that is too long or does not compile', () => {
            const tooLong = 'a'.repeat(MAX_PATTERN_LENGTH + 1);

            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { pattern: tooLong } } } })).toEqual([
                'SUI-BUILD-PATTERN'
            ]);
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { pattern: '(' } } } })).toEqual([
                'SUI-BUILD-PATTERN'
            ]);
        });

        it.each(['^(a|a)*$', '^(?:a|a)*$', '^a*a*a*a*b', '(.*a){12}', '(a+){3}', '^.*a.*a.*b$'])(
            'should refuse the pattern %s, which backtracks without end, as matches does',
            (pattern) => {
                expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { pattern } } } })).toEqual([
                    'SUI-BUILD-PATTERN'
                ]);
            }
        );

        it('should accept a pattern of exactly the maximum length', () => {
            const pattern = 'a'.repeat(MAX_PATTERN_LENGTH);

            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { pattern } } } })).toEqual([]);
        });

        it('should hold exactly the closed set of validator names', () => {
            expect(Object.keys(VALIDATORS)).toEqual(['oneOf', 'eachOf', 'pattern', 'regex', 'range', 'length', 'color', 'token', 'pathData', 'points', 'vector', 'fields', 'media', 'anchors', 'polyMesh', 'vectorImage', 'pluralForms', 'skin', 'pose']);
        });

        it.each([
            ['color', 'string', true],
            ['pathData', 'string', true],
            ['points', 'array', true],
            ['vector', 'array', 3],
            ['fields', 'object', { x: { type: 'number' } }],
            ['media', 'object', { types: ['image/png'] }],
            ['media', 'object', {}],
            ['polyMesh', 'object', true],
            ['vectorImage', 'object', true]
        ])('should accept the %s validator on type %s and keep its options', (name, type, options) => {
            const shape = propertyShape({ type, validators: { [name]: options } });

            expect(shape.properties.value?.validators).toEqual({ [name]: options });
        });

        it('should accept media on a property that is a string or an object', () => {
            const shape = propertyShape({ type: ['string', 'object'], validators: { media: { types: ['image/png'] } } });

            expect(shape.properties.value?.validators.media).toEqual({ types: ['image/png'] });
        });

        it.each([
            ['color', 'number'],
            ['pathData', 'array'],
            ['points', 'string'],
            ['vector', 'object'],
            ['fields', 'array'],
            ['media', 'number'],
            ['media', 'string'],
            ['polyMesh', 'array'],
            ['vectorImage', 'string']
        ])('should reject the %s validator on type %s', (name, type) => {
            const options = { vector: 2, fields: { x: { type: 'number' } }, media: { types: ['image/png'] } }[name] ?? true;

            expect(parseCodes({ summary: 'x', properties: { a: { type, validators: { [name]: options } } } })).toEqual(['SUI-BUILD-SHAPE']);
        });

        it.each([
            ['color', false],
            ['color', {}],
            ['pathData', 1],
            ['points', { max: 2 }],
            ['vector', 4],
            ['vector', 1],
            ['vector', '2'],
            ['fields', {}],
            ['fields', []],
            ['fields', { x: { type: 'date' } }],
            ['fields', { x: { type: 'number', min: 0 } }],
            ['fields', { x: { type: 'number', required: 'yes' } }],
            ['fields', { x: { type: 'number', values: [] } }],
            ['fields', { x: { type: 'number', values: ['a'] } }],
            ['fields', { x: { type: 'number', validators: { pattern: 'a' } } }],
            ['fields', { x: { type: 'number', validators: { length: { max: 2 } } } }],
            ['fields', { x: { type: 'number', validators: { color: true } } }],
            ['fields', { x: { type: 'string', validators: { range: { min: 0 } } } }],
            ['fields', { x: { type: 'string', validators: { color: false } } }],
            ['media', true],
            ['media', { types: [] }],
            ['media', { types: ['png'] }],
            ['media', { types: ['image/png', 'image/png'] }],
            ['media', { types: ['image/png'], dataUrl: true }],
            ['media', { types: ['image/png'], maxSize: 10 }]
        ])('should reject malformed %s options %j', (name, options) => {
            const type = { color: 'string', pathData: 'string', points: 'array', vector: 'array', fields: 'object', media: 'object' }[name];

            expect(parseCodes({ summary: 'x', properties: { a: { type, validators: { [name]: options } } } })).toEqual(['SUI-BUILD-SHAPE']);
        });

        it('should keep the field list of fields, with nested validators, on the shape', () => {
            const fields = {
                color: { type: 'string', required: true, validators: { color: true } },
                map: { type: 'object', validators: { media: { types: ['image/png'] } } },
                opacity: { type: 'number', validators: { range: { min: 0, max: 1 } } },
                side: { type: 'string', values: ['front', 'back'] },
                kind: { type: 'string', validators: { oneOf: ['a', 'b'] } }
            };
            const shape = propertyShape({ type: 'object', validators: { fields } });

            expect(shape.properties.value?.validators.fields).toEqual(fields);
        });

        it('should take a reference to a number token under token and refuse any other string', () => {
            // Arrange
            const shape = propertyShape({ type: 'string', validators: { token: true } });

            // Act
            const results = ['{material.wood.roughness}', '{color.accent.base}', '{material-wood}', '0.5'].map((value) => codes(shape, { value }).length);

            // Assert
            expect(results).toEqual([0, 1, 1, 1]);
        });
    });

    describe('defaults in the shape', () => {
        it('should reject a default that does not fit the type', () => {
            const result = parseShape({ summary: 'x', properties: { a: { type: 'number', default: 'x' } } }, FILE);

            expect(result.errors[0]).toMatchObject({ code: 'SUI-BUILD-DEFAULT', file: FILE });
        });

        it('should reject a default outside the allowed values', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', values: ['a'], default: 'b' } } })).toEqual([
                'SUI-BUILD-DEFAULT'
            ]);
        });

        it('should reject a default that fails a validator', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'number', default: 9, validators: { range: { max: 5 } } } } })).toEqual([
                'SUI-BUILD-DEFAULT'
            ]);
        });

        it('should reject an unsafe default URL', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'url', default: 'http://example.com' } } })).toEqual([
                'SUI-BUILD-DEFAULT'
            ]);
        });

        it('should reject allowed values of the wrong type', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'number', values: ['a'] } } })).toEqual(['SUI-BUILD-SHAPE']);
        });
    });
});

describe('buildDefaults', () => {
    it('should return every property default and omit properties without one', () => {
        const shape = shapeOf(FULL);

        expect(buildDefaults(shape)).toEqual({ _label: 'Label', width: 'm', src: '' });
    });

    it('should return an empty state for an empty shape', () => {
        expect(buildDefaults(shapeOf())).toEqual({});
    });

    it('should return copies that do not share references with the shape', () => {
        const shape = propertyShape({ type: 'object', default: { a: { b: 1 } } });

        const first = buildDefaults(shape);
        (first.value as { a: { b: number } }).a.b = 2;

        expect(buildDefaults(shape)).toEqual({ value: { a: { b: 1 } } });
    });

    it('should keep falsy defaults', () => {
        const shape = shapeOf({
            properties: { a: { type: 'boolean', default: false }, b: { type: 'number', default: 0 }, c: { type: 'string', default: '' } }
        });

        expect(buildDefaults(shape)).toEqual({ a: false, b: 0, c: '' });
    });
});

describe('validateNode', () => {
    const shape = shapeOf(FULL);

    it('should accept a node that fits its shape', () => {
        expect(validateNode(shape, { component: 'textField', value: 'a', width: 'l', _label: 'Name' }, '$.app')).toEqual([]);
    });

    it('should report a missing required property with the state path', () => {
        const errors = validateNode(shape, { component: 'textField' }, '$.app.form');

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({
            code: 'SUI-STATE-REQUIRED',
            statePath: '$.app.form.value',
            component: 'textField'
        });
    });

    it('should count a link as providing a required property', () => {
        expect(validateNode(shape, { component: 'textField', '<-value': '$.data.name' }, '$.app')).toEqual([]);
    });

    it('should report an unknown property', () => {
        const errors = validateNode(shape, { component: 'textField', value: 'a', colour: 'red' }, '$.app');

        expect(errors).toEqual([expect.objectContaining({ code: 'SUI-STATE-UNKNOWN', statePath: '$.app.colour' })]);
    });

    it('should report a link to a property the shape does not have', () => {
        expect(codes(shape, { value: 'a', '<-nope': '$.data.x' })).toEqual(['SUI-STATE-UNKNOWN']);
    });

    it('should say an item field takes a value, not a link, when a link names it', () => {
        // Arrange
        const toasts = shapeOf({ properties: { messages: { type: 'map', items: { _text: { type: 'string', kind: 'content', default: '' } } } } });

        // Act
        const errors = validateNode(toasts, { component: 'toastRegion', messages: { added: { '<-_text': '$.data.note' } } }, '$.app');

        // Assert
        expect(errors[0]?.code).toBe('SUI-STATE-UNKNOWN');
        expect(errors[0]?.message).toContain('_text here takes a value, not a link');
    });

    it('should name the nearest property of an unknown one, and the alias a writer meant', () => {
        // Arrange
        const field = shapeOf({
            properties: { value: { type: 'string', default: '' }, inputType: { type: 'string', default: 'text' }, _label: { type: 'string', kind: 'content', default: '' } }
        });
        const toggle = shapeOf({ properties: { checked: { type: 'boolean', default: false } } });

        // Act
        const typo = validateNode(field, { component: 'textField', valeu: 'a' }, '$.app');
        const type = validateNode(field, { component: 'textField', type: 'email' }, '$.app');
        const value = validateNode(toggle, { component: 'switchField', '<-value': '$.data.on' }, '$.app');
        const far = validateNode(toggle, { component: 'switchField', colour: 'red' }, '$.app');

        // Assert
        expect(typo[0]?.message).toMatch(/; nearest: value$/);
        expect(type[0]?.message).toMatch(/; this textField calls it inputType$/);
        expect(value[0]?.message).toMatch(/; this switchField calls it checked$/);
        expect(far[0]?.message).toBe('Property "colour" at $.app.colour is not in the shape of "switchField"; it takes checked, hidden');
    });

    it('should name the property a writer from other systems meant: radius is corners, path is src', () => {
        // Arrange
        const image = shapeOf({ properties: { src: { type: 'string', default: '' }, ratio: { type: 'string', default: '' } }, shared: { corners: { default: 'square' } } });

        // Act
        const radius = validateNode(image, { component: 'image', radius: 'lg' }, '$.app');
        const path = validateNode(image, { component: 'image', path: 'x' }, '$.app');

        // Assert
        expect(radius[0]?.message).toMatch(/; this image calls it corners$/);
        expect(path[0]?.message).toMatch(/; this image calls it src$/);
    });

    it('should tell a writer to link a property whose value is a state path', () => {
        // Arrange
        const grid = shapeOf({ properties: { records: { type: ['array', 'object'], default: [] } } });

        // Act
        const errors = validateNode(grid, { component: 'recordGrid', records: '$.data.products' }, '$.app');

        // Assert
        expect(errors[0]?.code).toBe('SUI-STATE-INVALID');
        expect(errors[0]?.message).toMatch(/link the property with "<-records"/);
    });

    it('should name what a property takes when its value does not fit', () => {
        // Arrange
        const button = shapeOf({
            properties: {
                fit: { type: 'string', default: 'cover', description: 'How the picture fills its box', values: ['cover', 'contain', 'fill'] },
                count: { type: 'integer', default: 0, description: 'How many', validators: { range: { min: 0, max: 9 } } }
            }
        });

        // Act
        const size = validateNode(button, { component: 'button', fit: 'stretch' }, '$.app');
        const count = validateNode(button, { component: 'button', count: 'many' }, '$.app');

        // Assert
        expect(size[0]?.message).toMatch(/; it takes one of cover, contain, fill$/);
        expect(count[0]?.message).toMatch(/; it takes a whole number, at least 0 and at most 9$/);
    });

    it('should say a choice value that names a switch of the component is a property of its own', () => {
        // Arrange
        const text = shapeOf({
            properties: {
                look: { type: 'string', default: 'body', description: 'The look', values: ['body', 'caption'] },
                muted: { type: 'boolean', default: false, description: 'Quieter' }
            }
        });

        // Act
        const errors = validateNode(text, { component: 'text', look: 'muted' }, '$.app');

        // Assert
        expect(errors[0]?.message).toMatch(/; it takes one of body, caption; "muted" is a property of its own: set muted: true$/);
    });

    it('should report names with $ or __ prefix as SUI-NODE-NAME', () => {
        expect(codes(shape, { value: 'a', $x: 1, __y: 2 })).toEqual(['SUI-NODE-NAME', 'SUI-NODE-NAME']);
    });

    it('should leave the tree keys to the document checks', () => {
        expect(codes(shape, { value: 'a', children: {}, placement: {}, theme: 'x', on: {} })).toEqual([]);
    });

    it('should leave layout to the layout validator', () => {
        const flat = shapeOf({ properties: { value: { type: 'string' } } });

        expect(codes(shape, { value: 'a', layout: { type: 'grid' } })).toEqual([]);
        expect(codes(flat, { value: 'a', layout: { type: 'grid' } })).toEqual([]);
    });

    it.each([
        ['string', 5],
        ['number', 'x'],
        ['integer', 1.5],
        ['boolean', 'true'],
        ['array', {}],
        ['object', []],
        ['icon', 3],
        ['node', 'text'],
        ['node', { label: 'x' }],
        ['node', null],
        ['string', null]
    ])('should report a value of the wrong type for %s', (type, value) => {
        const typed = propertyShape({ type });

        expect(codes(typed, { value })).toEqual(['SUI-STATE-INVALID']);
    });

    it.each([
        ['string', 'a'],
        ['number', 1.5],
        ['integer', 2],
        ['boolean', false],
        ['array', []],
        ['object', {}],
        ['icon', 'home'],
        ['any', null],
        ['node', { component: 'text' }]
    ])('should accept a value of type %s', (type, value) => {
        expect(codes(propertyShape({ type }), { value })).toEqual([]);
    });

    it('should report the state path of an invalid property', () => {
        const errors = validateNode(shape, { component: 'textField', value: 5 }, '$.app.a');

        expect(errors[0]).toMatchObject({ code: 'SUI-STATE-INVALID', statePath: '$.app.a.value', component: 'textField' });
    });

    it('should report a value outside the allowed values', () => {
        expect(codes(shape, { value: 'a', width: 'xl' })).toEqual(['SUI-STATE-INVALID']);
    });

    it('should report a slot that holds something other than a node', () => {
        expect(codes(shape, { value: 'a', header: 'text' })).toEqual(['SUI-STATE-INVALID']);
        expect(codes(shape, { value: 'a', header: { component: 'text' } })).toEqual([]);
    });

    it('should not read inherited names as properties', () => {
        expect(codes(shape, { value: 'a', constructor: 1 })).toEqual(['SUI-STATE-UNKNOWN']);
    });

    describe('validators', () => {
        it('should check oneOf', () => {
            const typed = propertyShape({ type: 'string', validators: { oneOf: ['a', 'b'] } });

            expect(codes(typed, { value: 'a' })).toEqual([]);
            expect(codes(typed, { value: 'c' })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should compare oneOf options as JSON values', () => {
            const typed = propertyShape({ type: 'object', validators: { oneOf: [{ a: 1 }] } });

            expect(codes(typed, { value: { a: 1 } })).toEqual([]);
            expect(codes(typed, { value: { a: 2 } })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should check pattern', () => {
            const typed = propertyShape({ type: 'string', validators: { pattern: '^[A-Z]{2}\\d$' } });

            expect(codes(typed, { value: 'AB1' })).toEqual([]);
            expect(codes(typed, { value: 'ab1' })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should check pattern on a url after the URL rule', () => {
            const typed = propertyShape({ type: 'url', validators: { pattern: '^data:' } });

            expect(codes(typed, { value: 'data:image/png;base64,AAAA' })).toEqual([]);
            expect(codes(typed, { value: '#top' })).toEqual(['SUI-STATE-INVALID']);
            expect(codes(typed, { value: 'https://example.com' })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should fail a pattern check for a string over the input limit', () => {
            const typed = propertyShape({ type: 'string', validators: { pattern: '^a+$' } });

            expect(codes(typed, { value: 'a'.repeat(10001) })).toEqual(['SUI-STATE-INVALID']);
            expect(codes(typed, { value: 'a'.repeat(10000) })).toEqual([]);
        });

        it('should name the input limit in the message of a value over it', () => {
            const typed = propertyShape({ type: 'string', validators: { pattern: '^a+$' } });

            const [over] = validateNode(typed, { component: 'test', value: 'a'.repeat(10001) } as Node, '$.app');
            const [wrong] = validateNode(typed, { component: 'test', value: 'b' } as Node, '$.app');

            expect(over?.message).toContain('10001 characters, over the 10000');
            expect(wrong?.message).not.toContain('characters');
        });

        it('should accept a value that is a short, compiling regular expression with the regex validator', () => {
            const typed = propertyShape({ type: 'string', default: '', validators: { regex: 120 } });

            expect(codes(typed, { value: '^[A-Z]{2}\\d$' })).toEqual([]);
            expect(codes(typed, { value: 'email' })).toEqual([]);
            expect(codes(typed, { value: '[ab]+c' })).toEqual([]);
            expect(codes(typed, { value: '[(a+)+]' })).toEqual([]);
            expect(codes(typed, { value: '\\(a+\\)+' })).toEqual([]);
        });

        it.each(['(', '[a-', '(a+)+', '(a*)*', '(a+){2,}', '((a+)b)*', '(?:a+)+', '(a|b)+c', '(a+){3}', 'a*a*b', 'x'.repeat(121)])(
            'should refuse %s with the regex validator',
            (value) => {
                const typed = propertyShape({ type: 'string', default: '', validators: { regex: 120 } });

                expect(codes(typed, { value })).toEqual(['SUI-STATE-INVALID']);
            }
        );

        it.each([0, 1.5, 201, 'a', {}])('should reject malformed regex options %j', (options) => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'string', validators: { regex: options } } } })).toEqual([
                'SUI-BUILD-SHAPE'
            ]);
        });

        it('should reject the regex validator on a number', () => {
            expect(parseCodes({ summary: 'x', properties: { a: { type: 'number', validators: { regex: 10 } } } })).toEqual([
                'SUI-BUILD-SHAPE'
            ]);
        });

        it('should check range with both bounds inclusive', () => {
            const typed = propertyShape({ type: 'number', validators: { range: { min: 1, max: 5 } } });

            expect(codes(typed, { value: 1 })).toEqual([]);
            expect(codes(typed, { value: 5 })).toEqual([]);
            expect(codes(typed, { value: 0.9 })).toEqual(['SUI-STATE-INVALID']);
            expect(codes(typed, { value: 5.1 })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should check range with one bound', () => {
            const typed = propertyShape({ type: 'integer', validators: { range: { min: 0 } } });

            expect(codes(typed, { value: 1000 })).toEqual([]);
            expect(codes(typed, { value: -1 })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should check length on strings and arrays', () => {
            const text = propertyShape({ type: 'string', validators: { length: { min: 2, max: 3 } } });
            const list = propertyShape({ type: 'array', validators: { length: { max: 1 } } });

            expect(codes(text, { value: 'ab' })).toEqual([]);
            expect(codes(text, { value: 'a' })).toEqual(['SUI-STATE-INVALID']);
            expect(codes(text, { value: 'abcd' })).toEqual(['SUI-STATE-INVALID']);
            expect(codes(list, { value: [1] })).toEqual([]);
            expect(codes(list, { value: [1, 2] })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should run every validator on a property', () => {
            const typed = propertyShape({ type: 'string', validators: { length: { max: 3 }, pattern: '^a' } });

            expect(codes(typed, { value: 'abc' })).toEqual([]);
            expect(codes(typed, { value: 'bcd' })).toEqual(['SUI-STATE-INVALID']);
            expect(codes(typed, { value: 'abcd' })).toEqual(['SUI-STATE-INVALID']);
        });
    });

    describe('URL-typed properties', () => {
        const typed = propertyShape({ type: 'url' }, 'src');

        it.each([
            '',
            '#section',
            '/orders/12',
            'orders/12',
            './a.png',
            '../a.png',
            '?q=1',
            'a/b:c',
            'data:image/png;base64,iVBORw0KGgo=',
            'data:image/svg+xml,%3Csvg%3E%3C/svg%3E',
            'DATA:image/PNG;base64,AAAA',
            'https://example.com/a.png'
        ])('should accept %s', (value) => {
            expect(codes(typed, { src: value })).toEqual([]);
        });

        it.each([
            'https://user@example.com/a.png',
            'http://example.com',
            'javascript:alert(1)',
            'JavaScript:alert(1)',
            ' javascript:alert(1)',
            'java\tscript:alert(1)',
            'java\nscript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'data:application/javascript,alert(1)',
            'data:image/png',
            '//example.com/a.png',
            '\\\\example.com',
            '/\\example.com',
            'mailto:a@b.c',
            'file:///etc/passwd',
            'blob:https://example.com/x',
            'vbscript:x',
            'a b'
        ])('should reject %j', (value) => {
            expect(codes(typed, { src: value })).toEqual(['SUI-STATE-INVALID']);
        });

        it('should reject a URL value that is not a string', () => {
            expect(codes(typed, { src: 5 })).toEqual(['SUI-STATE-INVALID']);
        });
    });
});

describe('isSafeUrl', () => {
    it('should accept a relative target with a colon after a slash', () => {
        expect(isSafeUrl('/a:b')).toBe(true);
    });

    it('should accept an https URL with a host, and refuse http, one with no host or with user info', () => {
        expect(isSafeUrl('https://example.com/a.png')).toBe(true);
        expect(isSafeUrl('HTTPS://example.com')).toBe(true);
        expect(isSafeUrl('http://example.com/a.png')).toBe(false);
        expect(isSafeUrl('https:///a.png')).toBe(false);
        expect(isSafeUrl('https://user@example.com/')).toBe(false);
        expect(isSafeUrl('https://exa mple.com/')).toBe(false);
    });

    it('should refuse a control character inside a data URL', () => {
        expect(isSafeUrl('data:image/png;base64,AA\nAA')).toBe(false);
    });
});

describe('childComponents', () => {
    it('should read the key on a shape and on a node property', () => {
        const shape = shapeOf({
            childComponents: ['disclosure'],
            properties: { footer: { type: 'node', childComponents: ['button', 'link'] } }
        });

        expect(shape.childComponents).toEqual(['disclosure']);
        expect(shape.properties.footer?.childComponents).toEqual(['button', 'link']);
    });

    it('should leave the key out when the shape does not declare it', () => {
        const shape = shapeOf({ properties: { footer: { type: 'node' } } });

        expect(shape.childComponents).toBeUndefined();
        expect(shape.properties.footer?.childComponents).toBeUndefined();
    });

    it.each([[[]], [['a', 'a']], [['Bad']], [[1]], ['disclosure']])('should reject the shape key %j', (value) => {
        expect(parseCodes({ summary: 'x', childComponents: value })).toEqual(['SUI-BUILD-SHAPE']);
    });

    it('should reject the key on a property that is not a node', () => {
        expect(parseCodes({ summary: 'x', properties: { title: { type: 'string', childComponents: ['a'] } } })).toEqual([
            'SUI-BUILD-SHAPE'
        ]);
    });

    it('should reject an invalid list on a node property', () => {
        expect(parseCodes({ summary: 'x', properties: { footer: { type: 'node', childComponents: [] } } })).toEqual(['SUI-BUILD-SHAPE']);
    });
});

describe('category and purposes', () => {
    const PURPOSES: readonly string[] = Object.freeze(['show a list of records', 'sort rows by a column', 'pick rows to act on']);

    it('should list the nine categories in index order', () => {
        expect(COMPONENT_CATEGORIES).toEqual(['layout', 'navigation', 'forms', 'data', 'feedback', 'overlays', 'content', 'conversation', 'graphics']);
    });

    it('should keep a known category and the purpose phrases on the shape', () => {
        const shape = shapeOf({ category: 'data', purposes: PURPOSES });

        expect(shape.category).toBe('data');
        expect(shape.purposes).toEqual(PURPOSES);
    });

    it('should keep the icon that stands for the component', () => {
        // Act
        const shape = shapeOf({ icon: 'layout-grid' });

        // Assert
        expect(shape.icon).toBe('layout-grid');
    });

    it.each([['upper case', 'Grid'], ['a space', 'layout grid'], ['empty', '']])('should report an icon with %s', (_label, icon) => {
        // Act
        const codes = parseCodes({ summary: 'x', icon });

        // Assert
        expect(codes).toEqual(['SUI-BUILD-SHAPE']);
    });

    it('should leave both out when the file has neither', () => {
        const shape = shapeOf();

        expect(shape).not.toHaveProperty('category');
        expect(shape).not.toHaveProperty('purposes');
    });

    it.each([['an unknown name', 'tables'], ['a different case', 'Data'], ['not a string', 3]])('should report a category that is %s', (_label, category) => {
        const result = parseShape({ summary: 'x', category }, FILE);

        expect(result.errors.map((error) => error.code)).toEqual(['SUI-BUILD-CATEGORY']);
        expect(result.errors[0]?.message).toContain(COMPONENT_CATEGORIES.join(', '));
        expect(result.errors[0]?.file).toBe(FILE);
    });

    it.each([
        ['two phrases', PURPOSES.slice(0, 2)],
        ['nine phrases', Array.from({ length: 9 }, (_, index) => `purpose number ${index}`)],
        ['a phrase on two lines', [...PURPOSES.slice(0, 2), 'one\ntwo']],
        ['a phrase over the limit', [...PURPOSES.slice(0, 2), 'x'.repeat(MAX_PURPOSE_LENGTH + 1)]],
        ['an empty phrase', [...PURPOSES.slice(0, 2), '   ']],
        ['a phrase that is not a string', [...PURPOSES.slice(0, 2), 7]],
        ['not an array', 'show a list']
    ])('should report purposes with %s', (_label, purposes) => {
        expect(parseCodes({ summary: 'x', purposes })).toEqual(['SUI-BUILD-PURPOSES']);
    });

    it('should accept three and eight phrases and a phrase of exactly the limit', () => {
        const eight = Array.from({ length: 8 }, (_, index) => `purpose number ${index}`);

        expect(checkPurposes(PURPOSES)).toBeUndefined();
        expect(checkPurposes(eight)).toBeUndefined();
        expect(checkPurposes([...PURPOSES.slice(0, 2), 'x'.repeat(MAX_PURPOSE_LENGTH)])).toBeUndefined();
    });

    it('should say what is wrong', () => {
        expect(checkPurposes(PURPOSES.slice(0, 2))).toBe('must list 3 to 8 phrases, not 2');
        expect(checkPurposes([...PURPOSES.slice(0, 2), ''])).toBe('phrase 3 is empty');
    });

    it('should compare phrases lowercased, trimmed and with inner spaces collapsed', () => {
        expect(normalizePurpose('  Sort   Rows\tby a Column ')).toBe('sort rows by a column');
    });
});

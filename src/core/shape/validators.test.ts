import { describe, expect, it } from 'vitest';
import { MAX_COLOR_LENGTH, MAX_EDIT_FACES, MAX_EDIT_VERTICES, MAX_FACE_SIDES, MAX_PATH_COMMANDS, MAX_PATH_DATA_LENGTH, MAX_POINTS, MAX_SKIN_BONES, VALIDATORS, colorForm, parseShape, validateNode } from './index.js';
import type { Shape } from './index.js';
import type { JsonValue, Node } from '../types.js';

const FILE = 'atoms/test-shape/test-shape.state.json';

/** A shape with one property `value` of the type and validators given */
function shapeWith(type: unknown, validators: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'A test shape', properties: { value: { type, validators } } }, FILE);
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

/** True when a node with this `value` passes the shape */
function passes(shape: Shape, value: JsonValue): boolean {
    return validateNode(shape, { component: 'testShape', value } as Node, '$.app').length === 0;
}

const UUID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const SOURCE = `sha256:${'0123456789abcdef'.repeat(4)}`;

describe('graphics validators', () => {
    it('should report a refused value as SUI-STATE-INVALID at the property state path', () => {
        const shape = shapeWith('string', { pathData: true });

        const errors = validateNode(shape, { component: 'testShape', value: 'M 0 0 L x' }, '$.app.children.curve');

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-STATE-INVALID', statePath: '$.app.children.curve.value' });
    });

    describe('color', () => {
        const shape = shapeWith('string', { color: true });

        it.each([
            '#fff',
            '#ffff',
            '#a1b2c3',
            '#A1B2C380',
            'rgb(10, 20, 30)',
            'rgba(10, 20, 30, 0.5)',
            'rgb(10 20 30 / 50%)',
            'hsl(210, 50%, 40%)',
            'hsla(210deg, 50%, 40%, 0.2)',
            '{color.accent.base}',
            '{chart.series.1}',
            'brandFade',
            'sky-gradient_2',
            'transparent'
        ])('should accept %s', (value) => {
            expect(passes(shape, value)).toBe(true);
        });

        it.each([
            '',
            '#ff',
            '#fffff',
            '#ggg',
            'rgb(10, 20)',
            'cmyk(1, 2, 3, 4)',
            'rgb(a, b, c)',
            '{color}',
            '{Color.Accent}',
            '{color.accent',
            'BrandFade',
            '2fade',
            'red fade',
            'url(#x)',
            'var(--ui-x)'
        ])('should refuse %j', (value) => {
            expect(passes(shape, value)).toBe(false);
        });

        it('should refuse a value over the length limit', () => {
            const name = 'a'.repeat(MAX_COLOR_LENGTH);

            expect(passes(shape, name)).toBe(true);
            expect(passes(shape, `${name}a`)).toBe(false);
        });

        it.each([
            ['#a1b2c3', 'literal'],
            ['hsl(210, 50%, 40%)', 'literal'],
            ['transparent', 'literal'],
            ['{color.accent.base}', 'token'],
            ['brandFade', 'paint'],
            ['none', 'paint'],
            ['var(--ui-x)', undefined],
            ['', undefined],
            ['a'.repeat(MAX_COLOR_LENGTH + 1), undefined]
        ] as const)('should give %j the form %s', (value, form) => {
            expect(colorForm(value)).toBe(form);
        });
    });

    describe('pathData', () => {
        const shape = shapeWith('string', { pathData: true });

        it.each(['M0 0L10 10Z', 'm 1 1 h 5 v 5 z', 'M0 0 C 1 1 2 2 3 3 S 4 4 5 5 Q 6 6 7 7 T 8 8 A 1 1 0 0 1 9 9', 'M0 0a1 1 0 00.5.5'])(
            'should accept %j',
            (value) => {
                expect(passes(shape, value)).toBe(true);
            }
        );

        it.each(['', '   ', 'L 0 0', 'M 0 0 X', 'M 0', 'M NaN 0', 'M 0 0 A 1 1 0 2 1 5 5'])('should refuse %j', (value) => {
            expect(passes(shape, value)).toBe(false);
        });

        it('should refuse path data over the character limit', () => {
            const head = 'M0 0';
            const atLimit = head + ' '.repeat(MAX_PATH_DATA_LENGTH - head.length);

            expect(passes(shape, atLimit)).toBe(true);
            expect(passes(shape, `${atLimit} `)).toBe(false);
        });

        it('should refuse path data over the command limit', () => {
            const atLimit = `M0 0${'h1'.repeat(MAX_PATH_COMMANDS - 1000)}${'z'.repeat(999)}`;

            expect(atLimit.length).toBeLessThanOrEqual(MAX_PATH_DATA_LENGTH);
            expect(passes(shape, atLimit)).toBe(true);
            expect(passes(shape, `${atLimit}Z`)).toBe(false);
        });
    });

    describe('points', () => {
        const shape = shapeWith('array', { points: true });

        it('should accept an empty list and pairs of finite numbers', () => {
            expect(passes(shape, [])).toBe(true);
            expect(passes(shape, [[0, 0], [1.5, -2], [1e3, 4]])).toBe(true);
        });

        it.each([[[[0]]], [[[0, 0, 0]]], [[['0', 0]]], [[[0, null]]], [[0, 0]], [[{ x: 0, y: 0 }]]])('should refuse %j', (value) => {
            expect(passes(shape, value)).toBe(false);
        });

        it('should refuse more pairs than the limit', () => {
            const atLimit = Array.from({ length: MAX_POINTS }, (_, index) => [index, index]);

            expect(passes(shape, atLimit)).toBe(true);
            expect(passes(shape, [...atLimit, [0, 0]])).toBe(false);
        });

        it('should combine with length for an exact count', () => {
            const line = shapeWith('array', { points: true, length: { min: 2, max: 2 } });

            expect(passes(line, [[0, 0], [1, 1]])).toBe(true);
            expect(passes(line, [[0, 0]])).toBe(false);
        });
    });

    describe('vector', () => {
        it('should take exactly the number of finite numbers its option names', () => {
            const two = shapeWith('array', { vector: 2 });
            const three = shapeWith('array', { vector: 3 });

            expect(passes(two, [1, 2])).toBe(true);
            expect(passes(two, [1, 2, 3])).toBe(false);
            expect(passes(three, [1, 2, 3])).toBe(true);
            expect(passes(three, [1, 2])).toBe(false);
            expect(passes(three, [1, '2', 3])).toBe(false);
            expect(passes(three, [])).toBe(false);
        });
    });

    describe('fields', () => {
        const shape = shapeWith('object', {
            fields: {
                x: { type: 'number', required: true },
                width: { type: 'number', required: true, validators: { range: { min: 0 } } },
                fit: { type: 'string', values: ['contain', 'cover'] },
                easing: { type: 'string', validators: { oneOf: ['linear', 'ease'] } },
                color: { type: 'string', validators: { color: true } },
                map: { type: 'object', validators: { stream: { types: ['image/png'] } } },
                offset: { type: 'array', validators: { vector: 2 } },
                loop: { type: 'boolean' },
                inner: { type: 'object', validators: { fields: { a: { type: 'string', required: true } } } }
            }
        });

        it('should accept an object with the required fields and fitting optional ones', () => {
            expect(passes(shape, { x: 0, width: 10 })).toBe(true);
            expect(
                passes(shape, {
                    x: -1,
                    width: 0,
                    fit: 'cover',
                    easing: 'ease',
                    color: '{color.accent.base}',
                    map: { type: 'image/png', size: 10, source: SOURCE, name: 'wood.png' },
                    offset: [1, 2],
                    loop: true,
                    inner: { a: 'b' }
                })
            ).toBe(true);
        });

        it.each([
            ['a key that is not listed', { x: 0, width: 1, height: 2 }],
            ['a missing required field', { x: 0 }],
            ['a field of the wrong type', { x: '0', width: 1 }],
            ['a number that is not finite (null)', { x: null, width: 1 }],
            ['a value outside the field values', { x: 0, width: 1, fit: 'stretch' }],
            ['a field that fails range', { x: 0, width: -1 }],
            ['a field that fails oneOf', { x: 0, width: 1, easing: 'bounce' }],
            ['a field that fails color', { x: 0, width: 1, color: '#12' }],
            ['a field that fails stream', { x: 0, width: 1, map: { id: UUID, name: 'a', size: 1, type: 'image/png' } }],
            ['a field that fails vector', { x: 0, width: 1, offset: [1] }],
            ['an object field that is an array', { x: 0, width: 1, inner: [] }],
            ['a nested field list that fails', { x: 0, width: 1, inner: {} }]
        ])('should refuse %s', (_, value) => {
            expect(passes(shape, value)).toBe(false);
        });

        it('should take an integer field: a whole number, within range when it has one', () => {
            // Arrange
            const counts = shapeWith('object', { fields: { count: { type: 'integer', required: true, validators: { range: { min: 0 } } } } });

            // Act and Assert
            expect(passes(counts, { count: 3 })).toBe(true);
            expect(passes(counts, { count: 3.5 })).toBe(false);
            expect(passes(counts, { count: -1 })).toBe(false);
            expect(passes(counts, { count: '3' })).toBe(false);
        });

        describe('a field of several types', () => {
            // As `transition.duration`: a number of milliseconds or a `motion.duration.*` name
            const duration = shapeWith('object', {
                fields: { duration: { type: ['number', 'string'], values: ['fast', 'base', 'slow'], validators: { range: { min: 0, max: 60000 } } } }
            });

            it('should accept a value of either type that passes what applies to its type', () => {
                expect(passes(duration, { duration: 0 })).toBe(true);
                expect(passes(duration, { duration: 250 })).toBe(true);
                expect(passes(duration, { duration: 'base' })).toBe(true);
            });

            it.each([
                ['a string that is not one of the values', { duration: 'medium' }],
                ['a number that fails range', { duration: -1 }],
                ['a number over range', { duration: 60001 }],
                ['a value of neither type', { duration: true }]
            ])('should refuse %s', (_, value) => {
                expect(passes(duration, value)).toBe(false);
            });

            it.each([
                ['an empty type list', { type: [] }],
                ['a repeated type', { type: ['number', 'number'] }],
                ['an unknown type in the list', { type: ['number', 'date'] }],
                ['a value that fits none of the types', { type: ['number', 'string'], values: [true] }],
                ['a validator that applies to none of the types', { type: ['number', 'boolean'], validators: { color: true } }]
            ])('should refuse a shape whose field has %s as SUI-BUILD-SHAPE', (_, field) => {
                const result = parseShape({ summary: 'A test shape', properties: { value: { type: 'object', validators: { fields: { a: field } } } } }, FILE);

                expect(result.errors.map((error) => error.code)).toEqual(['SUI-BUILD-SHAPE']);
            });
        });
    });

    describe('stream', () => {
        const images = shapeWith('object', { stream: { types: ['image/png', 'image/jpeg'] } });
        const any = shapeWith('object', { stream: {} });
        const record = (fields: Record<string, unknown> = {}) => ({ type: 'image/png', size: 10, source: SOURCE, ...fields });

        it('should accept a stream record of a listed type, with its optional keys', () => {
            // Act and Assert
            expect(passes(images, record())).toBe(true);
            expect(passes(images, record({ type: 'image/jpeg', name: 'b.jpg', width: 640, height: 480 }))).toBe(true);
            expect(passes(any, record({ type: 'video/mp4', duration: 12.5 }))).toBe(true);
        });

        it.each([
            ['an old file reference', { id: UUID, name: 'a.png', size: 0, type: 'image/png' }],
            ['an SVG record', { type: 'image/svg+xml', size: 10, source: SOURCE }],
            ['an HTML record', { type: 'text/html', size: 10, source: SOURCE }],
            ['a source that is not a sha256 hash', { type: 'image/png', size: 10, source: 'sha256:ABC' }],
            ['a source with upper-case hex', { type: 'image/png', size: 10, source: `sha256:${'A'.repeat(64)}` }],
            ['a missing source', { type: 'image/png', size: 10 }],
            ['a negative size', { type: 'image/png', size: -1, source: SOURCE }],
            ['a size that is not an integer', { type: 'image/png', size: 1.5, source: SOURCE }],
            ['a name that is not a string', { type: 'image/png', size: 1, source: SOURCE, name: 5 }],
            ['an extra key', { type: 'image/png', size: 1, source: SOURCE, url: 'x' }],
            ['an imported text record', { type: 'text/plain', size: 1, content: 'x' }]
        ])('should refuse %s', (_, value) => {
            // Act and Assert
            expect(passes(images, value)).toBe(false);
        });

        it('should refuse an SVG or HTML record where the property lists types, and take any stream record without types', () => {
            // Act and Assert
            expect(passes(images, record({ type: 'image/svg+xml' }))).toBe(false);
            expect(passes(any, record({ type: 'text/html' }))).toBe(true);
            expect(passes(any, { id: UUID, name: 'a.png', size: 0, type: 'image/png' })).toBe(false);
        });

        it('should leave a string to the other validators on a property that is a string or an object', () => {
            // Arrange
            const background = shapeWith(['string', 'object'], { color: true, stream: { types: ['image/png'] } });

            // Act and Assert
            expect(passes(background, '#ff0000')).toBe(true);
            expect(passes(background, '{color.surface.base}')).toBe(true);
            expect(passes(background, 'not a colour')).toBe(false);
            expect(passes(background, 'data:image/png;base64,iVBORw0KGgo=')).toBe(false);
            expect(passes(background, record())).toBe(true);
            expect(passes(background, record({ type: 'text/plain' }))).toBe(false);
        });
    });

    describe('polyMesh', () => {
        const shape = shapeWith('object', { polyMesh: true });
        const square = { kind: 'custom', vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] };

        it('should accept a custom geometry of vertices and faces, and any geometry of another kind', () => {
            // Act and assert
            expect(passes(shape, square)).toBe(true);
            expect(passes(shape, { kind: 'custom', vertices: [], faces: [] })).toBe(true);
            expect(passes(shape, { kind: 'box', width: 2 })).toBe(true);
        });

        it.each([
            ['no vertices', { kind: 'custom', faces: [] }],
            ['no faces', { kind: 'custom', vertices: [] }],
            ['a vertex of two numbers', { ...square, vertices: [[0, 0], [1, 0, 0], [1, 1, 0]] }],
            ['a vertex that is not finite', { ...square, vertices: [[0, 0, null], [1, 0, 0], [1, 1, 0]] }],
            ['a face of two indices', { ...square, faces: [[0, 1]] }],
            ['an index out of range', { ...square, faces: [[0, 1, 4]] }],
            ['an index repeated in a face', { ...square, faces: [[0, 1, 1]] }],
            ['an index that is not an integer', { ...square, faces: [[0, 1, 2.5]] }]
        ])('should refuse a custom geometry with %s', (_name, value) => {
            // Act and assert
            expect(passes(shape, value as JsonValue)).toBe(false);
        });

        it('should refuse more vertices, faces or sides of a face than the limits', () => {
            // Arrange
            const ring = Array.from({ length: MAX_FACE_SIDES + 1 }, (_, index) => [Math.cos(index), Math.sin(index), 0]);
            const corner = (count: number): JsonValue => Array.from({ length: count }, () => [0, 1, 2]);
            const vertices = Array.from({ length: MAX_EDIT_VERTICES }, () => [0, 0, 0]);

            // Act and assert
            expect(passes(shape, { kind: 'custom', vertices: ring, faces: [ring.slice(1).map((_, index) => index)] })).toBe(true);
            expect(passes(shape, { kind: 'custom', vertices: ring, faces: [ring.map((_, index) => index)] })).toBe(false);
            expect(passes(shape, { kind: 'custom', vertices, faces: corner(MAX_EDIT_FACES) })).toBe(true);
            expect(passes(shape, { kind: 'custom', vertices: [...vertices, [0, 0, 0]], faces: [] })).toBe(false);
            expect(passes(shape, { kind: 'custom', vertices, faces: corner(MAX_EDIT_FACES + 1) })).toBe(false);
        });
    });

    describe('polyMesh uvs', () => {
        const shape = shapeWith('object', { polyMesh: true });
        const square = { kind: 'custom', vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] };

        it('should accept one [u, v] per vertex and refuse any other uvs', () => {
            // Act and assert
            expect(passes(shape, { ...square, uvs: [[0, 0], [1, 0], [1, 1], [0, 1]] })).toBe(true);
            expect(passes(shape, { ...square, uvs: [[0, 0], [1, 0], [1, 1]] })).toBe(false);
            expect(passes(shape, { ...square, uvs: [[0, 0], [1, 0], [1, 1], [0, 1, 0]] })).toBe(false);
            expect(passes(shape, { ...square, uvs: [[0, 0], [1, 0], [1, 1], [0, 'a']] })).toBe(false);
            expect(passes(shape, { ...square, uvs: {} })).toBe(false);
        });
    });

    describe('skin and pose', () => {
        const skinShape = shapeWith('object', { skin: true });
        const poseShape = shapeWith('object', { pose: true });
        const arm = { bones: { upper: { head: [0, 0, 0], tail: [0, 1, 0] }, lower: { parent: 'upper', head: [0, 1, 0], tail: [0, 2, 0] } } };

        it('should accept a skin of named bones whose parents are bones, and refuse cycles, unknown parents and bad names', () => {
            // Arrange
            const many = { bones: Object.fromEntries(Array.from({ length: MAX_SKIN_BONES + 1 }, (_, i) => [`b${i}`, { head: [0, 0, 0], tail: [0, 1, 0] }])) };
            const cycle = { bones: { a: { parent: 'b', head: [0, 0, 0], tail: [0, 1, 0] }, b: { parent: 'a', head: [0, 1, 0], tail: [0, 2, 0] } } };

            // Act and assert
            expect(passes(skinShape, arm)).toBe(true);
            expect(passes(skinShape, cycle)).toBe(false);
            expect(passes(skinShape, { bones: { a: { parent: 'nope', head: [0, 0, 0], tail: [0, 1, 0] } } })).toBe(false);
            expect(passes(skinShape, { bones: { '1a': { head: [0, 0, 0], tail: [0, 1, 0] } } })).toBe(false);
            expect(passes(skinShape, { bones: { a: { head: [0, 0], tail: [0, 1, 0] } } })).toBe(false);
            expect(passes(skinShape, { bones: {} })).toBe(false);
            expect(passes(skinShape, many)).toBe(false);
        });

        it('should accept a pose of bone names to three angles and refuse anything else', () => {
            // Act and assert
            expect(passes(poseShape, {})).toBe(true);
            expect(passes(poseShape, { upper: [0, 45, -10.5] })).toBe(true);
            expect(passes(poseShape, { upper: [0, 45] })).toBe(false);
            expect(passes(poseShape, { 'a b': [0, 0, 0] })).toBe(false);
        });
    });

    describe('vectorImage', () => {
        const shape = shapeWith('object', { vectorImage: true });

        it('should accept the form of a vector image and refuse any other object', () => {
            // Act and assert
            expect(passes(shape, { children: {} })).toBe(true);
            expect(passes(shape, { viewBox: { x: 0, y: 0, width: 24, height: 24 }, children: { a: { component: 'path', d: 'M0 0' } } })).toBe(true);
            expect(passes(shape, { viewBox: { x: 0, y: 0, width: 0, height: 24 }, children: {} })).toBe(false);
            expect(passes(shape, { children: [] })).toBe(false);
            expect(passes(shape, { children: {}, extra: 1 })).toBe(false);
        });
    });

    describe('pluralForms', () => {
        it('should accept one text or plural forms and refuse forms outside the list with SUI-STATE-FORMS', () => {
            // Arrange
            const result = parseShape({ summary: 'A test shape', properties: { _value: { type: ['string', 'map'], items: 'string', kind: 'content', validators: { pluralForms: true } } } }, FILE);
            const shape = result.shape as Shape;
            const check = (value: JsonValue) => validateNode(shape, { component: 'testShape', _value: value } as Node, '$.app');

            // Act
            const text = check('{count} parts');
            const forms = check({ one: '{count} part', other: '{count} parts' });
            const unknown = check({ one: 'a', several: 'b', other: 'c' });
            const noOther = check({ one: 'a' });

            // Assert
            expect(result.errors).toEqual([]);
            expect(text).toEqual([]);
            expect(forms).toEqual([]);
            expect(unknown.map((error) => [error.code, error.statePath])).toEqual([['SUI-STATE-FORMS', '$.app._value']]);
            expect(unknown[0]?.message).toContain('"several"');
            expect(noOther[0]?.message).toContain('"other"');
        });
    });

    it('should pass a value of a type a graphics check does not apply to, for a property of several types', () => {
        const shape = shapeWith(['string', 'array'], { color: true, vector: 2 });

        expect(passes(shape, [1, 2])).toBe(true);
        expect(passes(shape, '#fff')).toBe(true);
        expect(passes(shape, [1])).toBe(false);
        expect(passes(shape, 'not a colour')).toBe(false);
        expect(VALIDATORS.color.check(5, true)).toBe(true);
        expect(VALIDATORS.points.check('x', true)).toBe(true);
        expect(VALIDATORS.fields.check([], { a: { type: 'number' } })).toBe(true);
    });
});

describe('eachOf', () => {
    const shape = shapeWith('array', { eachOf: ['brush', 'eraser', 'fill'] });

    it('should accept a list whose every entry is one of the options, and an empty list', () => {
        expect(passes(shape, ['brush'])).toBe(true);
        expect(passes(shape, ['fill', 'brush', 'eraser'])).toBe(true);
        expect(passes(shape, [])).toBe(true);
    });

    it('should refuse a list with an entry that is not one of the options as SUI-STATE-INVALID', () => {
        const errors = validateNode(shape, { component: 'testShape', value: ['brush', 'spray'] }, '$.app.children.paint');

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-STATE-INVALID', statePath: '$.app.children.paint.value' });
        expect(passes(shape, ['brush', 3])).toBe(false);
    });

    it('should refuse options that are not a non-empty list, and a type that is not an array, as SUI-BUILD-SHAPE', () => {
        const empty = parseShape({ summary: 'A test shape', properties: { value: { type: 'array', validators: { eachOf: [] } } } }, FILE);
        const string = parseShape({ summary: 'A test shape', properties: { value: { type: 'string', validators: { eachOf: ['a'] } } } }, FILE);

        expect(empty.errors.map((error) => error.code)).toEqual(['SUI-BUILD-SHAPE']);
        expect(string.errors.map((error) => error.code)).toEqual(['SUI-BUILD-SHAPE']);
    });
});

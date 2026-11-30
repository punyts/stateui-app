import { MAX_SVG_DEPTH, MAX_SVG_ELEMENTS, MAX_SVG_NAME, MAX_SVG_PATH_DATA, MAX_SVG_TEXT, convertSvg, drawingOfVector, isVectorImage } from '../index.js';
import type { JsonObject } from '../index.js';
import { flattenPath, formatPathData, parsePathData, transformPath } from '../index.js';
import { NAMED_COLOR_COUNT } from './color.js';

const svg = (body: string, attributes = 'viewBox="0 0 24 24"'): string => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${body}</svg>`;

/** The children of a conversion that must succeed */
function shapes(text: string): Record<string, JsonObject> {
    const result = convertSvg(text);
    if (result.image === undefined) throw new Error(result.errors.map((error) => error.message).join('\n'));
    return result.image.children as Record<string, JsonObject>;
}

/** The codes of a conversion */
const codes = (text: string): string[] => convertSvg(text).errors.map((error) => error.code);

describe('convertSvg elements', () => {
    it('should convert each shape element to its shape node with a black fill', () => {
        // Arrange
        const text = svg(
            '<path d="M1 1L5 5"/><rect x="1" y="2" width="3" height="4"/><circle cx="5" cy="6" r="2"/><ellipse cx="1" cy="2" rx="3" ry="4"/>' +
                '<line x1="0" y1="1" x2="2" y2="3"/><polyline points="0,0 1,1 2,0"/><polygon points="0 0 4 0 2 3"/><text x="2" y="20">Hi  there</text>'
        );

        // Act
        const children = shapes(text);

        // Assert
        expect(children).toEqual({
            path1: { component: 'path', d: 'M1 1L5 5', fill: '#000000' },
            rect1: { component: 'rect', x: 1, y: 2, width: 3, height: 4, fill: '#000000' },
            circle1: { component: 'circle', cx: 5, cy: 6, r: 2, fill: '#000000' },
            ellipse1: { component: 'ellipse', cx: 1, cy: 2, rx: 3, ry: 4, fill: '#000000' },
            line1: { component: 'line', points: [[0, 1], [2, 3]], fill: '#000000' },
            polyline1: { component: 'polyline', points: [[0, 0], [1, 1], [2, 0]], fill: '#000000' },
            polygon1: { component: 'polygon', points: [[0, 0], [4, 0], [2, 3]], fill: '#000000' },
            text1: { component: 'drawText', _text: 'Hi there', x: 2, y: 20, fill: '#000000' }
        });
    });

    it('should read the viewBox, else width and height, else leave it out', () => {
        // Arrange
        const boxed = convertSvg(svg('', 'viewBox="-1 2 30 40" width="100%"'));
        const sized = convertSvg(svg('', 'width="48px" height="32"'));
        const open = convertSvg(svg('', ''));

        // Act
        const boxes = [boxed.image?.viewBox, sized.image?.viewBox, open.image?.viewBox];

        // Assert
        expect(boxes).toEqual([{ x: -1, y: 2, width: 30, height: 40 }, { x: 0, y: 0, width: 48, height: 32 }, undefined]);
    });

    it('should keep groups as drawGroup with their opacity and leave empty ones out', () => {
        // Arrange
        const text = svg('<g opacity="0.5"><rect width="2" height="2"/></g><g><title>x</title></g>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children).toEqual({ g1: { component: 'drawGroup', opacity: 0.5, children: { rect1: { component: 'rect', x: 0, y: 0, width: 2, height: 2, fill: '#000000' } } } });
    });

    it('should round a rect with equal radii and draw unequal radii as a path', () => {
        // Arrange
        const text = svg('<rect width="10" height="10" rx="2"/><rect width="10" height="10" rx="2" ry="3"/>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.rect1).toMatchObject({ component: 'rect', radius: 2 });
        expect(children.rect2).toMatchObject({ component: 'path' });
        expect(parsePathData(children.rect2!.d as string).ok).toBe(true);
    });

    it('should skip shapes that draw nothing, title, desc, metadata and display none', () => {
        // Arrange
        const text = svg('<title>t</title><desc>d</desc><metadata><rdf:RDF/></metadata><rect width="0" height="5"/><circle r="0"/><path d=""/><rect width="1" height="1" display="none"/><text> </text>');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image?.children).toEqual({});
        expect(result.errors).toEqual([]);
    });

    it('should expand a use of a local id as a group at its x and y', () => {
        // Arrange
        const text = svg('<defs><circle id="dot" r="1" fill="red"/></defs><use href="#dot" x="5" y="6"/><use xlink:href="#dot" x="1"/>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children).toEqual({
            use1: { component: 'drawGroup', x: 5, y: 6, children: { dot: { component: 'circle', cx: 0, cy: 0, r: 1, fill: '#ff0000' } } },
            use2: { component: 'drawGroup', x: 1, children: { dot: { component: 'circle', cx: 0, cy: 0, r: 1, fill: '#ff0000' } } }
        });
    });

    it('should place the vector image in a drawing node and recognise its form', () => {
        // Arrange
        const image = convertSvg(svg('<rect width="1" height="1"/>')).image!;

        // Act
        const node = drawingOfVector(image);

        // Assert
        expect(node).toEqual({ component: 'drawing', viewBox: { x: 0, y: 0, width: 24, height: 24 }, children: image.children });
        expect(isVectorImage(image)).toBe(true);
        expect(isVectorImage({ children: {}, src: 'x' })).toBe(false);
        expect(isVectorImage({ children: {}, viewBox: { x: 0, y: 0, width: 0, height: 1 } })).toBe(false);
    });
});

describe('convertSvg keys', () => {
    it('should key shapes by their ids when those are key names, else by element name and count, never integer-like', () => {
        // Arrange
        const text = svg('<rect id="frame" width="1" height="1"/><rect id="12" width="1" height="1"/><rect id="a-b" width="1" height="1"/><rect id="frame" width="1" height="1"/><path id="__proto__" d="M0 0"/>');

        // Act
        const keys = Object.keys(shapes(text));

        // Assert
        expect(keys).toEqual(['frame', 'rect1', 'rect2', 'rect3', 'path1']);
        expect(keys.every((key) => !/^\d+$/.test(key))).toBe(true);
    });

    it('should keep the document order of the shapes', () => {
        // Arrange
        const text = svg('<circle r="1"/><rect width="1" height="1"/><circle r="2"/><path d="M0 0L1 1"/>');

        // Act
        const keys = Object.keys(shapes(text));

        // Assert
        expect(keys).toEqual(['circle1', 'rect1', 'circle2', 'path1']);
    });
});

describe('convertSvg styles', () => {
    it('should read presentation attributes, with style declarations over them', () => {
        // Arrange
        const text = svg(
            '<path d="M0 0L1 1" fill="#abc" stroke="rgb(255, 0, 0)" stroke-width="2px" stroke-linecap="round" stroke-linejoin="bevel" stroke-dasharray="1 2" style="fill: navy; stroke-opacity: 50%"/>'
        );

        // Act
        const children = shapes(text);

        // Assert
        expect(children.path1).toEqual({ component: 'path', d: 'M0 0L1 1', fill: '#000080', stroke: '#ff000080', strokeWidth: 2, cap: 'round', join: 'bevel', dash: [1, 2] });
    });

    it('should resolve inheritance onto each shape and keep opacity on its own element', () => {
        // Arrange
        const text = svg('<g fill="none" stroke="currentColor" stroke-width="1.5" fill-opacity="0.5" opacity="0.8"><circle r="3"/><rect width="1" height="1" fill="white" opacity=".25"/></g>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.g1).toEqual({
            component: 'drawGroup',
            opacity: 0.8,
            children: {
                circle1: { component: 'circle', cx: 0, cy: 0, r: 3, fill: 'transparent', stroke: '{color.text.base}', strokeWidth: 1.5 },
                rect1: { component: 'rect', x: 0, y: 0, width: 1, height: 1, fill: '#ffffff80', stroke: '{color.text.base}', strokeWidth: 1.5, opacity: 0.25 }
            }
        });
    });

    it('should read the colour forms: hex, rgb(), rgba(), space syntax, names, transparent, none and currentColor', () => {
        // Arrange
        const fills = ['#f00', '#ff000080', 'rgba(0,0,255,0.5)', 'rgb(0 128 0 / 25%)', 'Teal', 'transparent', 'none', 'currentColor'];
        const text = svg(fills.map((fill) => `<circle r="1" fill="${fill}"/>`).join(''));

        // Act
        const values = Object.values(shapes(text)).map((node) => node.fill);

        // Assert
        expect(values).toEqual(['#ff0000', '#ff000080', '#0000ff80', '#00800040', '#008080', 'transparent', 'transparent', '{color.text.base}']);
    });

    it('should carry the font size, weight, anchor and baseline of text', () => {
        // Arrange
        const text = svg('<g font-size="12" font-weight="bold"><text x="1" y="2" text-anchor="middle" dominant-baseline="central">A&amp;B &#x41;</text></g>');

        // Act
        const children = shapes(text);

        // Assert
        expect((children.g1!.children as Record<string, JsonObject>).text1).toEqual({
            component: 'drawText',
            _text: 'A&B A',
            x: 1,
            y: 2,
            anchor: 'middle',
            baseline: 'middle',
            fontSize: 12,
            weight: 700,
            fill: '#000000'
        });
    });

    it('should skip shapes made invisible and draw no stroke of width 0', () => {
        // Arrange
        const text = svg('<g visibility="hidden"><circle r="1"/><circle r="2" visibility="visible" stroke="red" stroke-width="0"/></g>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.g1!.children).toEqual({ circle1: { component: 'circle', cx: 0, cy: 0, r: 2, fill: '#000000' } });
    });
});

describe('convertSvg transforms', () => {
    it('should write a move, turn and scale as the shape transform properties', () => {
        // Arrange
        const text = svg('<path d="M0 0L1 0" transform="translate(5 6) rotate(90) scale(2 3)"/><g transform="translate(1,2)"><circle r="1"/></g>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.path1).toEqual({ component: 'path', d: 'M0 0L1 0', x: 5, y: 6, rotate: 90, scale: [2, 3], origin: [0, 0], fill: '#000000' });
        expect(children.g1).toMatchObject({ component: 'drawGroup', x: 1, y: 2 });
    });

    it('should move a rect by its position and turn it about the origin that gives the same matrix', () => {
        // Arrange
        const text = svg('<rect x="1" y="1" width="2" height="2" transform="translate(10 0)"/><rect width="2" height="2" transform="rotate(90 1 1)"/>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.rect1).toMatchObject({ x: 11, y: 1 });
        expect(children.rect1).not.toHaveProperty('rotate');
        expect(children.rect2).toMatchObject({ x: 0, y: 0, rotate: 90, origin: [1, 1] });
    });

    it('should bake a skew or a matrix with one into path data, scaling the stroke', () => {
        // Arrange
        const text = svg('<rect width="2" height="1" stroke="red" stroke-width="2" transform="matrix(1 0 1 1 0 0)"/><circle r="1" transform="skewX(45)"/>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.rect1).toEqual({ component: 'path', d: 'M0 0L2 0L3 1L1 1Z', fill: '#000000', stroke: '#ff0000', strokeWidth: 2 });
        expect(children.circle1!.component).toBe('path');
        expect(parsePathData(children.circle1!.d as string).ok).toBe(true);
    });

    it('should carry a skewed group down to its shapes', () => {
        // Arrange
        const text = svg('<g transform="skewY(45)"><path d="M0 0H1"/></g>');

        // Act
        const children = shapes(text);

        // Assert
        expect(children.g1).toEqual({ component: 'drawGroup', children: { path1: { component: 'path', d: 'M0 0L1 1', fill: '#000000' } } });
    });

    it('should drop text under a skew with a warning', () => {
        // Arrange
        const text = svg('<text transform="skewX(10)">a</text>');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image?.children).toEqual({});
        expect(result.errors.map((error) => [error.code, error.severity])).toEqual([['SUI-IMAGE-SVG-DROPPED', 'warning']]);
    });

    it('should turn an arc into curves that follow it when it is baked', () => {
        // Arrange
        const parsed = parsePathData('M1 0A1 1 0 0 1 -1 0');
        if (!parsed.ok) throw new Error('fixture');

        // Act
        const moved = transformPath(parsed.commands, [1, 0, 0.5, 1, 0, 0]);
        const points = flattenPath(moved, 0.01)[0]!.points;

        // Assert
        expect(moved.map((command) => command.type)).toEqual(['M', 'C', 'C']);
        for (const [x, y] of points) {
            const ux = x - 0.5 * y;
            expect(Math.hypot(ux, y)).toBeCloseTo(1, 2);
        }
        expect(formatPathData(moved, 2)).toMatch(/^M1 0C/);
    });
});

describe('convertSvg refusals', () => {
    it.each([
        ['script', '<script>alert(1)</script>'],
        ['foreignObject', '<foreignObject><div/></foreignObject>'],
        ['image', '<image href="#x"/>'],
        ['a', '<a href="#x"><rect width="1" height="1"/></a>'],
        ['svg', '<svg/>'],
        ['tspan', '<text>a<tspan>b</tspan></text>'],
        ['animate', '<animate/>']
    ])('should refuse the element %s', (name, body) => {
        // Arrange
        const text = svg(body);

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image).toBeUndefined();
        expect(result.errors.some((error) => error.code === 'SUI-IMAGE-SVG-ELEMENT' && error.message.includes(name))).toBe(true);
    });

    it('should refuse a script hidden in defs and a root that is not svg', () => {
        // Arrange
        const hidden = svg('<defs><script/></defs>');
        const notSvg = '<html/>';

        // Act
        const results = [codes(hidden), codes(notSvg)];

        // Assert
        expect(results).toEqual([['SUI-IMAGE-SVG-ELEMENT'], ['SUI-IMAGE-SVG-ELEMENT']]);
    });

    it('should refuse event attributes', () => {
        // Arrange
        const text = svg('<rect width="1" height="1" onclick="x()"/><g ONLOAD="y()"/>');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-ATTRIBUTE', 'SUI-IMAGE-SVG-ATTRIBUTE']);
    });

    it('should refuse references outside the SVG, in href and in url()', () => {
        // Arrange
        const texts = [
            svg('<use href="https://example.com/a.svg#x"/>'),
            svg('<use xlink:href="data:image/svg+xml,x"/>'),
            svg('<rect width="1" height="1" fill="url(https://example.com/#g)"/>'),
            svg('<rect width="1" height="1" style="fill: url(other.svg#g)"/>'),
            svg('<rect width="1" height="1" filter="url(\'x.svg#f\')"/>')
        ];

        // Act
        const results = texts.map(codes);

        // Assert
        for (const result of results) expect(result).toEqual(['SUI-IMAGE-SVG-ATTRIBUTE']);
    });

    it('should refuse a use that names nothing, a loop and a symbol', () => {
        // Arrange
        const texts = [svg('<use href="#nope"/>'), svg('<g id="a"><use href="#a"/></g>'), svg('<symbol id="s"><rect width="1" height="1"/></symbol><use href="#s"/>')];

        // Act
        const results = texts.map(codes);

        // Assert
        expect(results[0]).toEqual(['SUI-IMAGE-SVG-ATTRIBUTE']);
        expect(results[1]).toEqual(['SUI-IMAGE-SVG-ATTRIBUTE']);
        expect(results[2]).toEqual(['SUI-IMAGE-SVG-DROPPED', 'SUI-IMAGE-SVG-ELEMENT']);
    });

    it('should refuse a DOCTYPE, entity declarations, other entities and processing instructions', () => {
        // Arrange
        const texts = [
            '<!DOCTYPE svg [<!ENTITY a "b">]><svg/>',
            '<svg><text>&nbsp;</text></svg>',
            '<svg><text>&#0;</text></svg>',
            '<?xml-stylesheet href="a.css"?><svg/>',
            '<svg><?php x ?></svg>'
        ];

        // Act
        const results = texts.map(codes);

        // Assert
        for (const result of results) expect(result).toEqual(['SUI-IMAGE-SVG-PARSE']);
    });

    it('should read the XML declaration, comments, CDATA text and a byte order mark', () => {
        // Arrange
        const text = '﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand --><svg><text><![CDATA[a<b]]></text><!-- c --></svg>\n';

        // Act
        const children = shapes(text);

        // Assert
        expect(children.text1).toMatchObject({ _text: 'a<b' });
    });

    it.each([
        ['an unclosed element', '<svg><g></svg>'],
        ['a mismatched tag', '<svg><g></rect></svg>'],
        ['an unquoted attribute', '<svg width=3/>'],
        ['a duplicated attribute', '<svg width="1" width="2"/>'],
        ['content after the root', '<svg/><svg/>'],
        ['text before the root', 'x<svg/>'],
        ['< in an attribute', '<svg id="a<b"/>'],
        ['an empty text', '']
    ])('should refuse markup with %s', (_case, text) => {
        // Arrange, Act
        const result = convertSvg(text);

        // Assert
        expect(result.image).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-PARSE']);
    });

    it.each([
        ['width', '<rect width="wide" height="1"/>'],
        ['stroke-width', '<rect width="1" height="1" stroke-width="-1"/>'],
        ['d', '<path d="M0 0 Q"/>'],
        ['points', '<polygon points="0 0 1"/>'],
        ['transform', '<g transform="perspective(2)"/>'],
        ['opacity', '<rect width="1" height="1" opacity="half"/>'],
        ['x', '<text x="1 2">a</text>']
    ])('should refuse a value of %s it does not read', (name, body) => {
        // Arrange
        const text = svg(body);

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image).toBeUndefined();
        expect(result.errors.some((error) => error.code === 'SUI-IMAGE-SVG-ATTRIBUTE' && error.message.startsWith(`Attribute ${name} `))).toBe(true);
    });

    it('should name the element path in the SVG and never a value', () => {
        // Arrange
        const text = svg('<g/><g><rect width="1" height="1"/><rect width="1" height="1" opacity="secret-value"/></g>');

        // Act
        const [error] = convertSvg(text, { path: '$.data.logo' }).errors;

        // Assert
        expect(error!.message).toBe('Attribute opacity at $.data.logo/svg/g[2]/rect[2] is refused: its value is not a number from 0 to 1 or a percentage');
        expect(error!.statePath).toBe('$.data.logo');
        expect(error!.message).not.toContain('secret');
    });
});

describe('convertSvg drops', () => {
    it('should drop gradients, filters, masks, clip paths, style sheets and editor metadata with warnings, and keep the rest', () => {
        // Arrange
        const text = svg(
            '<defs><linearGradient id="g"><stop offset="0"/></linearGradient><filter id="f"/><mask id="m"/><clipPath id="c"/></defs><style>.a{fill:red}</style>' +
                '<sodipodi:namedview/><rect width="1" height="1" fill="url(#g)"/><rect width="1" height="1" fill="url(#g) blue" clip-path="url(#c)"/><path d="M0 0L1 1" fill-rule="evenodd"/>'
        );

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image?.children).toEqual({
            rect1: { component: 'rect', x: 0, y: 0, width: 1, height: 1, fill: '#000000' },
            rect2: { component: 'rect', x: 0, y: 0, width: 1, height: 1, fill: '#0000ff' },
            path1: { component: 'path', d: 'M0 0L1 1', fill: '#000000' }
        });
        expect(result.errors.length).toBe(6);
        expect(result.errors.every((error) => error.code === 'SUI-IMAGE-SVG-DROPPED' && error.severity === 'warning')).toBe(true);
    });
});

describe('convertSvg limits', () => {
    it('should refuse text over the size limit', () => {
        // Arrange
        const text = svg(`<!--${'x'.repeat(MAX_SVG_TEXT)}-->`);

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
    });

    it('should refuse more elements than the limit', () => {
        // Arrange
        const text = svg('<circle r="1"/>'.repeat(MAX_SVG_ELEMENTS));

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
        expect(result.errors[0]!.message).toContain('elements');
    });

    it('should refuse nesting deeper than the limit', () => {
        // Arrange
        const text = svg(`${'<g>'.repeat(MAX_SVG_DEPTH)}${'</g>'.repeat(MAX_SVG_DEPTH)}`);

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
    });

    it('should refuse path data over the limit', () => {
        // Arrange
        const text = svg(`<path d="M0 0${' L1 1'.repeat(MAX_SVG_PATH_DATA / 5)}"/>`);

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
    });

    it('should refuse uses that expand past the shape limit', () => {
        // Arrange
        let defs = '<circle id="l0" r="1"/>';
        for (let level = 1; level <= 13; level += 1) defs += `<g id="l${level}"><use href="#l${level - 1}"/><use href="#l${level - 1}"/></g>`;
        const text = svg(`<defs>${defs}</defs><use href="#l13"/>`);

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
    });
});

describe('convertSvg review fixes', () => {
    it('should refuse a prefixed root before any prefix is let through, so nothing under it is drawn', () => {
        // Arrange
        const text = '<x:svg xmlns:x="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject/><path d="M0 0L1 1" onclick="x()"/></x:svg>';

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-ELEMENT']);
        expect(result.errors[0]!.message).toContain('the root element must be svg');
    });

    it('should stop nested uses over an empty shape quickly with a limit error', () => {
        // Arrange
        let defs = '<rect id="l0" width="0" height="1"/>';
        for (let level = 1; level <= 7; level += 1) defs += `<g id="l${level}">${`<use href="#l${level - 1}"/>`.repeat(10)}</g>`;
        const text = svg(`<defs>${defs}</defs><use href="#l7"/>`);
        const started = performance.now();

        // Act
        const result = convertSvg(text);

        // Assert
        expect(performance.now() - started).toBeLessThan(1000);
        expect(result.image).toBeUndefined();
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
    });

    it('should stop many uses of a large hidden or visible path quickly with a limit error', () => {
        // Arrange
        const d = `M0 0${' L1 1'.repeat((MAX_SVG_PATH_DATA - 4) / 5)}`;
        const uses = '<use href="#p"/>'.repeat(4000);
        const texts = [svg(`<defs><path id="p" visibility="hidden" d="${d}"/></defs>${uses}`), svg(`<defs><path id="p" d="${d}"/></defs>${uses}`)];
        const started = performance.now();

        // Act
        const results = texts.map((text) => convertSvg(text));

        // Assert
        expect(performance.now() - started).toBeLessThan(2000);
        for (const result of results) {
            expect(result.image).toBeUndefined();
            expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-LIMIT']);
        }
    });

    it('should read numbers written together in points, transforms and viewBox', () => {
        // Arrange
        const text = svg('<polyline points="0-1 2-3"/><circle r="1" transform="translate(1-2)"/>', 'viewBox="0-1 24 24"');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image?.viewBox).toEqual({ x: 0, y: -1, width: 24, height: 24 });
        expect(result.image?.children.polyline1).toMatchObject({ points: [[0, -1], [2, -3]] });
        expect(result.image?.children.circle1).toMatchObject({ x: 1, y: -2 });
    });

    it('should read every CSS colour name, hsl() and hsla(), and keywords in any case', () => {
        // Arrange
        const fills = ['Chartreuse', 'rebeccapurple', 'hsl(120, 100%, 25%)', 'HSLA(0 100% 50% / 0.5)', 'hsl(0.5turn 100% 50%)', 'None', 'CurrentColor'];
        const text = svg(fills.map((fill) => `<circle r="1" fill="${fill}"/>`).join('') + '<line x2="1" stroke="red" stroke-linecap="ROUND"/>');

        // Act
        const children = shapes(text);

        // Assert
        expect(NAMED_COLOR_COUNT).toBe(148);
        expect(Object.values(children).slice(0, fills.length).map((node) => node.fill)).toEqual(['#7fff00', '#663399', '#008000', '#ff000080', '#00ffff', 'transparent', '{color.text.base}']);
        expect(children.line1).toMatchObject({ cap: 'round' });
    });

    it('should drop an unknown colour and a length in another unit with a warning and keep the image', () => {
        // Arrange
        const text = svg('<g fill="red"><circle r="1" fill="nonsense"/><rect width="10%" height="1"/><circle r="2" stroke="blue" stroke-width="2em"/><circle r="3px"/></g>');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image?.children.g1?.children).toEqual({
            circle1: { component: 'circle', cx: 0, cy: 0, r: 1, fill: '#ff0000' },
            circle2: { component: 'circle', cx: 0, cy: 0, r: 2, fill: '#ff0000', stroke: '#0000ff' },
            circle3: { component: 'circle', cx: 0, cy: 0, r: 3, fill: '#ff0000' }
        });
        expect(result.errors.map((error) => [error.code, error.message.split(' ')[0]])).toEqual([
            ['SUI-IMAGE-SVG-DROPPED', 'fill'],
            ['SUI-IMAGE-SVG-DROPPED', 'width'],
            ['SUI-IMAGE-SVG-DROPPED', 'stroke-width']
        ]);
    });

    it('should refuse transforms that give numbers that are not finite, never writing NaN path data', () => {
        // Arrange
        const texts = [
            svg('<g transform="scale(1e300)"><path d="M0 0L1 1" transform="scale(1e300)"/></g>'),
            svg('<path d="M1e300 0L1 1" transform="matrix(1e10 0 1 1 0 0)"/>')
        ];

        // Act
        const results = texts.map((text) => convertSvg(text));

        // Assert
        for (const result of results) {
            expect(result.image).toBeUndefined();
            expect(result.errors.map((error) => error.code)).toEqual(['SUI-IMAGE-SVG-ATTRIBUTE']);
            expect(result.errors[0]!.message).toContain('Attribute transform');
        }
    });

    it('should place text under a move and a scale of 1 on one axis by shifting its position, and drop it only under a skew', () => {
        // Arrange
        const text = svg('<text x="1" y="2" transform="translate(10 20) scale(1 2)">a</text><text transform="skewY(10)">b</text>');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(result.image?.children.text1).toEqual({ component: 'drawText', _text: 'a', x: 11, y: 12, scale: [1, 2], origin: [0, 0], fill: '#000000' });
        expect(result.image?.children).not.toHaveProperty('text2');
        expect(result.errors.map((error) => error.message)).toEqual(['text at $/svg/text[2] is dropped: text under a skew or a scale of 0 is not converted']);
    });

    it('should refuse element and attribute names over the name limit', () => {
        // Arrange
        const name = 'a'.repeat(MAX_SVG_NAME + 1);
        const texts = [svg(`<${name}/>`), svg(`<g ${name}="1"/>`)];

        // Act
        const results = texts.map(codes);

        // Assert
        expect(results).toEqual([['SUI-IMAGE-SVG-LIMIT'], ['SUI-IMAGE-SVG-LIMIT']]);
    });

    it('should warn once of what an element drops however many uses copy it', () => {
        // Arrange
        const text = svg('<defs><path id="p" d="M0 0L1 1" fill-rule="evenodd" fill="url(#g)"/></defs><use href="#p"/><use href="#p"/><use href="#p"/>');

        // Act
        const result = convertSvg(text);

        // Assert
        expect(Object.keys(result.image?.children ?? {})).toEqual(['use1', 'use2', 'use3']);
        expect(result.errors.map((error) => error.message.split(' ')[0])).toEqual(['fill-rule', 'fill']);
    });
});

import { isKeyName } from '../blueprint/declaration.js';
import { buildError } from '../errors/buildError.js';
import type { BuildError } from '../errors/types.js';
import { IDENTITY_MATRIX, isIdentityMatrix, multiplyMatrix } from '../geometry/matrix.js';
import type { Matrix } from '../geometry/matrix.js';
import { formatPathData, formatPathNumber, parseNumberList, parsePathData, transformPath } from '../geometry/pathData.js';
import type { PathCommand } from '../geometry/pathData.js';
import type { JsonObject, JsonValue } from '../types.js';
import { alphaOf, formatColor, parseColor } from './color.js';
import type { Rgba } from './color.js';
import { isMarkupElement, readMarkup } from './markup.js';
import type { MarkupElement } from './markup.js';
import { MAX_SVG_DEPTH, MAX_SVG_ELEMENTS, MAX_SVG_OUTPUT, MAX_SVG_PATH_DATA, MAX_SVG_POINTS, MAX_SVG_VISITS } from './types.js';
import type { VectorImage, VectorViewBox } from './types.js';

/**
 * The closed SVG converter (stage 3 of the media design): SVG text to a vector image of shape nodes. It reads its own
 * markup (`readMarkup`), so nothing is parsed by a browser and nothing is inserted as markup. No DOM, no Node.
 */

/** The colour `currentColor` becomes: the theme's text colour, which a drawing's shapes take when they have no fill */
export const TEXT_COLOR_TOKEN = '{color.text.base}';

/** What `convertSvg` gives: the image when nothing was refused, and the problems (warnings among them), each with a path and no value */
export interface ConvertSvgResult {
    image?: VectorImage;
    errors: BuildError[];
}

export interface ConvertSvgOptions {
    /** Where the SVG is or will be, for the errors (`$` by default) */
    readonly path?: string;
}

/** The elements drawn as shapes, by the shape component each becomes */
const SHAPES: Readonly<Record<string, string>> = {
    path: 'path',
    rect: 'rect',
    circle: 'circle',
    ellipse: 'ellipse',
    line: 'line',
    polyline: 'polyline',
    polygon: 'polygon',
    text: 'drawText'
};

/** Elements that draw nothing and are skipped without a word */
const SKIPPED = new Set(['title', 'desc', 'metadata']);

/** Elements the converter does not keep and drops with a warning; the shapes that use them draw without them */
const DROPPED: Readonly<Record<string, string>> = {
    linearGradient: 'gradients are not converted',
    radialGradient: 'gradients are not converted',
    pattern: 'patterns are not converted',
    filter: 'filters are not converted',
    mask: 'masks are not converted',
    clipPath: 'clip paths are not converted',
    marker: 'markers are not converted',
    style: 'style sheets are not read; only style attributes are',
    symbol: 'symbols are not converted'
};

/** Elements refused with their reasons; any other element the converter does not know is refused too */
const REFUSED: Readonly<Record<string, string>> = {
    script: 'scripts are refused',
    foreignObject: 'foreign content is refused',
    image: 'a picture is a raster image or a stream, never part of an SVG',
    a: 'links are refused',
    iframe: 'embedded documents are refused',
    video: 'media are streams, never part of an SVG',
    audio: 'media are streams, never part of an SVG',
    tspan: 'text runs are not converted; write the text in one text element',
    textPath: 'text on a path is not converted',
    switch: 'conditional content is not converted'
};

/** The presentation properties read, as attributes and in `style` */
const PRESENTATION = new Set([
    'fill',
    'stroke',
    'stroke-width',
    'opacity',
    'fill-opacity',
    'stroke-opacity',
    'fill-rule',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-dasharray',
    'display',
    'visibility',
    'font-size',
    'font-weight',
    'text-anchor',
    'dominant-baseline',
    'clip-path',
    'mask',
    'filter',
    'marker-start',
    'marker-mid',
    'marker-end'
]);

const CAPS = ['butt', 'round', 'square'];
const JOINS = ['miter', 'round', 'bevel'];
const ANCHORS = ['start', 'middle', 'end'];
const BASELINES: Readonly<Record<string, string>> = {
    auto: 'alphabetic',
    alphabetic: 'alphabetic',
    middle: 'middle',
    central: 'middle',
    hanging: 'hanging',
    'text-before-edge': 'hanging'
};
/** The most dash lengths a shape's `dash` takes */
const MAX_DASH = 16;

const NUMBER_TEXT = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const LENGTH = new RegExp(`^(${NUMBER_TEXT})([A-Za-z]+|%)?$`);
const LOCAL_REFERENCE = /^#([A-Za-z_][A-Za-z0-9_.:-]*)$/;
const URL_CALL = /url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
const LOCAL_URL = /^\s*url\(\s*(['"]?)#[A-Za-z_][A-Za-z0-9_.:-]*\1\s*\)\s*(.*)$/i;

/** The reason a length with a unit other than px is dropped with */
const OTHER_UNIT = 'only px and unitless lengths are read, so it is left out';

/**
 * A length as SVG writes it: a number, unitless or in px. `'unit'` for a number with any other unit (`%`, `em`, `mm`),
 * which the converter drops with a warning; undefined for anything that is not a length
 */
function lengthOf(text: string): number | 'unit' | undefined {
    const match = LENGTH.exec(text.trim());
    if (!match) return undefined;
    const unit = match[2]?.toLowerCase();
    return unit === undefined || unit === 'px' ? Number(match[1]) : 'unit';
}

type Paint = { readonly kind: 'none' } | { readonly kind: 'current' } | { readonly kind: 'color'; readonly color: Rgba };

/** The inherited presentation of an element, as SVG computes it */
interface Style {
    readonly fill: Paint;
    readonly fillOpacity: number;
    readonly stroke: Paint;
    readonly strokeOpacity: number;
    readonly strokeWidth: number;
    readonly cap: string;
    readonly join: string;
    readonly dash: readonly number[] | undefined;
    readonly visible: boolean;
    readonly fontSize: number | undefined;
    readonly weight: number | undefined;
    readonly anchor: string | undefined;
    readonly baseline: string | undefined;
}

/** SVG's initial values: a black fill and no stroke */
const INITIAL: Style = {
    fill: { kind: 'color', color: { r: 0, g: 0, b: 0, a: 1 } },
    fillOpacity: 1,
    stroke: { kind: 'none' },
    strokeOpacity: 1,
    strokeWidth: 1,
    cap: 'butt',
    join: 'miter',
    dash: undefined,
    visible: true,
    fontSize: undefined,
    weight: undefined,
    anchor: undefined,
    baseline: undefined
};

/** True when every number in the value is finite */
function isFiniteJson(value: JsonValue): boolean {
    if (typeof value === 'number') return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(isFiniteJson);
    if (typeof value === 'object' && value !== null) return Object.values(value).every(isFiniteJson);
    return true;
}

/** Thrown once a limit is passed: the conversion stops there */
class Stop extends Error {}

/** A `children` map being built: keys from ids that are key names, else the element's name and a count (`path1`) */
class Children {
    readonly map: Record<string, JsonObject> = {};
    private readonly counts = new Map<string, number>();

    add(element: MarkupElement, node: JsonObject): void {
        const id = element.attributes.get('id');
        let key: string;
        if (id !== undefined && isKeyName(id) && !Object.hasOwn(this.map, id)) key = id;
        else {
            const base = element.name;
            let count = this.counts.get(base) ?? 0;
            do count += 1;
            while (Object.hasOwn(this.map, `${base}${count}`));
            this.counts.set(base, count);
            key = `${base}${count}`;
        }
        this.map[key] = node;
    }

    get empty(): boolean {
        return Object.keys(this.map).length === 0;
    }
}

const round = (value: number): number => Number(formatPathNumber(value, 6));
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

/** A matrix as a rotation (degrees) after a scale, or undefined when it skews or collapses */
function decompose(m: Matrix): { rotate: number; sx: number; sy: number } | undefined {
    const [a, b, c, d] = m;
    const sx = Math.hypot(a, b);
    if (sx < 1e-12) return undefined;
    const theta = Math.atan2(b, a);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const sy = d * cos - c * sin;
    if (Math.abs(sy) < 1e-12 || !near(-sin * sy, c) || !near(cos * sy, d)) return undefined;
    return { rotate: (theta * 180) / Math.PI, sx, sy };
}

/**
 * The shape transform properties (`x`, `y`, `rotate`, `scale`, `origin`) that draw `m`, as `transformOf` of the
 * drawing composes them, or undefined when they cannot (a skew). A positioned shape (`rect`, `drawText`) takes `x` and
 * `y` as its position, so a move is added to it (`shift`) and a turn or scale finds the `origin` it turns about
 */
function placeTransform(m: Matrix, positioned: boolean): { props: JsonObject; shift: [number, number] } | undefined {
    if (isIdentityMatrix(m)) return { props: {}, shift: [0, 0] };
    const parts = decompose(m);
    if (parts === undefined) return undefined;
    const turned = !near(parts.rotate, 0) || !near(parts.sx, 1) || !near(parts.sy, 1);
    const props: JsonObject = {};
    const [, , , , e, f] = m;
    if (!positioned) {
        if (!near(e, 0)) props.x = round(e);
        if (!near(f, 0)) props.y = round(f);
    } else if (!turned) {
        return { props, shift: [e, f] };
    }
    let shift: [number, number] = [0, 0];
    if (turned) {
        if (!near(parts.rotate, 0)) props.rotate = round(parts.rotate);
        if (!near(parts.sx, 1) || !near(parts.sy, 1)) props.scale = near(parts.sx, parts.sy) ? round(parts.sx) : [round(parts.sx), round(parts.sy)];
        let origin: [number, number] = [0, 0];
        if (positioned) {
            // m = T(o) RS T(-o): its move is (I - RS) o
            const [a, b, c, d] = m;
            const det = (1 - a) * (1 - d) - b * c;
            if (Math.abs(det) >= 1e-12) origin = [((1 - d) * e + c * f) / det, (b * e + (1 - a) * f) / det];
            else if (!near(e, 0) || !near(f, 0)) {
                // No origin gives the move (a scale of 1 on one axis): turn about [0, 0] and move the position by the
                // move taken back through the turn and scale, so RS (p + shift) = RS p + (e, f)
                const inverse = a * d - b * c;
                shift = [(d * e - c * f) / inverse, (a * f - b * e) / inverse];
            }
        }
        props.origin = [round(origin[0]), round(origin[1])];
    }
    return { props, shift };
}

/** The geometry of one shape element, before its transform */
type Geometry =
    | { readonly kind: 'path'; readonly d: string; readonly commands: readonly PathCommand[] }
    | { readonly kind: 'rect'; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rx: number; readonly ry: number }
    | { readonly kind: 'circle'; readonly cx: number; readonly cy: number; readonly r: number }
    | { readonly kind: 'ellipse'; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number }
    | { readonly kind: 'line'; readonly points: readonly (readonly [number, number])[] }
    | { readonly kind: 'polyline' | 'polygon'; readonly points: readonly (readonly [number, number])[] }
    | { readonly kind: 'drawText'; readonly x: number; readonly y: number; readonly text: string };

const move = (x: number, y: number): PathCommand => ({ type: 'M', relative: false, x, y });
const lineTo = (x: number, y: number): PathCommand => ({ type: 'L', relative: false, x, y });
const arcTo = (rx: number, ry: number, x: number, y: number, largeArc = false): PathCommand => ({ type: 'A', relative: false, rx, ry, rotation: 0, largeArc, sweep: true, x, y });
const CLOSE: PathCommand = { type: 'Z', relative: false };

/** The outline of a shape as path commands, for a transform that only path data can carry */
function outlineOf(geometry: Exclude<Geometry, { kind: 'drawText' }>): PathCommand[] {
    switch (geometry.kind) {
        case 'path':
            return [...geometry.commands];
        case 'rect': {
            const { x, y, width: w, height: h, rx, ry } = geometry;
            if (rx === 0 || ry === 0) return [move(x, y), lineTo(x + w, y), lineTo(x + w, y + h), lineTo(x, y + h), CLOSE];
            return [
                move(x + rx, y),
                lineTo(x + w - rx, y),
                arcTo(rx, ry, x + w, y + ry),
                lineTo(x + w, y + h - ry),
                arcTo(rx, ry, x + w - rx, y + h),
                lineTo(x + rx, y + h),
                arcTo(rx, ry, x, y + h - ry),
                lineTo(x, y + ry),
                arcTo(rx, ry, x + rx, y),
                CLOSE
            ];
        }
        case 'circle':
        case 'ellipse': {
            const { cx, cy } = geometry;
            const rx = geometry.kind === 'circle' ? geometry.r : geometry.rx;
            const ry = geometry.kind === 'circle' ? geometry.r : geometry.ry;
            return [move(cx + rx, cy), arcTo(rx, ry, cx - rx, cy, true), arcTo(rx, ry, cx + rx, cy, true), CLOSE];
        }
        case 'line':
        case 'polyline':
        case 'polygon': {
            const [first, ...rest] = geometry.points;
            const commands = [move(first![0], first![1]), ...rest.map(([x, y]) => lineTo(x, y))];
            if (geometry.kind === 'polygon') commands.push(CLOSE);
            return commands;
        }
    }
}

class Converter {
    readonly errors: BuildError[] = [];
    private readonly ids = new Map<string, MarkupElement>();
    /** The shapes and groups given so far; an empty group gives its count back */
    private shapes = 0;
    /** The elements visited so far, weighted by their attributes, each copy of a `use` again; never given back (`MAX_SVG_VISITS`) */
    private visits = 0;
    /** The characters of path data given so far, a point counted as 8 (`MAX_SVG_OUTPUT`) */
    private output = 0;
    /** The geometry of each shape element, read once however many uses copy it */
    /** The transforms of the groups above, which their drawGroups carry: with a shape's own, what it is drawn with */
    private world: Matrix = IDENTITY_MATRIX;
    private readonly geometries = new Map<MarkupElement, Geometry | undefined>();
    /** The problems already reported of each element, so the copies a `use` makes report nothing again */
    private readonly reported = new Map<MarkupElement, Set<string>>();

    constructor(private readonly path: string) {}

    // ---- problems -------------------------------------------------------------------------------------------------

    /** True the first time `element` reports this problem */
    private first(element: MarkupElement | undefined, code: string, name: string, reason: string): boolean {
        if (element === undefined) return true;
        const key = `${code}|${name}|${reason}`;
        let seen = this.reported.get(element);
        if (seen === undefined) this.reported.set(element, (seen = new Set()));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }

    elementError(name: string, at: string, reason: string): void {
        this.errors.push(buildError('SUI-IMAGE-SVG-ELEMENT', { name, path: at, reason, statePath: this.path }));
    }

    attributeError(name: string, at: string, reason: string, element?: MarkupElement): void {
        if (!this.first(element, 'attribute', name, reason)) return;
        this.errors.push(buildError('SUI-IMAGE-SVG-ATTRIBUTE', { name, path: at, reason, statePath: this.path }));
    }

    /** A warning of what is not kept, once per element and property however many uses copy the element */
    dropped(name: string, at: string, reason: string, element?: MarkupElement): void {
        if (!this.first(element, 'dropped', name, reason)) return;
        this.errors.push(buildError('SUI-IMAGE-SVG-DROPPED', { name, path: at, reason, statePath: this.path }));
    }

    limit(at: string, actual: number, name: string, limit: number): void {
        this.errors.push(buildError('SUI-IMAGE-SVG-LIMIT', { path: at, actual, name, limit, statePath: this.path }));
    }

    // ---- the safety pass -------------------------------------------------------------------------------------------

    /** The paths of an element's element children, `name[n]` counted per name */
    childPaths(element: MarkupElement, at: string): [MarkupElement, string][] {
        const counts = new Map<string, number>();
        const out: [MarkupElement, string][] = [];
        for (const child of element.children) {
            if (!isMarkupElement(child)) continue;
            const count = (counts.get(child.name) ?? 0) + 1;
            counts.set(child.name, count);
            out.push([child, `${at}/${child.name}[${count}]`]);
        }
        return out;
    }

    /**
     * Checks every element, also those that draw nothing: refused elements, event attributes and references that leave
     * the SVG. Collects the ids for `use`
     */
    check(element: MarkupElement, at: string, root: boolean): void {
        const { name } = element;
        // The root is exactly svg, before any other name is let through: a prefixed root (`x:svg`) is refused too
        if (root && name !== 'svg') {
            this.elementError(name, at, 'the root element must be svg');
            return;
        }
        // An element of another namespace is dropped whole when converting, its content never read
        if (!root && name.includes(':')) return;
        const known = root || Object.hasOwn(SHAPES, name) || name === 'g' || name === 'defs' || name === 'use' || SKIPPED.has(name) || Object.hasOwn(DROPPED, name);
        if (!known) {
            this.elementError(name, at, (Object.hasOwn(REFUSED, name) ? REFUSED[name] : undefined) ?? (name === 'svg' ? 'a nested svg is not converted' : 'the converter does not convert this element'));
            return;
        }
        for (const [attribute, value] of element.attributes) {
            if (/^on/i.test(attribute)) {
                this.attributeError(attribute, at, 'event attributes are refused');
                continue;
            }
            if (attribute === 'href' || attribute.endsWith(':href')) {
                if (!LOCAL_REFERENCE.test(value.trim())) this.attributeError(attribute, at, 'it refers outside the SVG; only #id references within it are read');
                continue;
            }
            for (const match of value.matchAll(URL_CALL)) {
                if (!LOCAL_REFERENCE.test(match[2]!.trim())) {
                    this.attributeError(attribute, at, 'it refers outside the SVG; only #id references within it are read');
                    break;
                }
            }
        }
        const id = element.attributes.get('id');
        if (id !== undefined && !this.ids.has(id)) this.ids.set(id, element);
        if (SKIPPED.has(name) || Object.hasOwn(DROPPED, name)) return;
        for (const [child, path] of this.childPaths(element, at)) this.check(child, path, false);
    }

    // ---- values --------------------------------------------------------------------------------------------------

    /** The presentation an element declares: attributes, then its `style` declarations over them */
    declarations(element: MarkupElement): Map<string, string> {
        const declared = new Map<string, string>();
        for (const [name, value] of element.attributes) if (PRESENTATION.has(name)) declared.set(name, value.trim());
        const style = element.attributes.get('style');
        if (style !== undefined) {
            for (const declaration of style.split(';')) {
                const colon = declaration.indexOf(':');
                if (colon < 0) continue;
                const name = declaration.slice(0, colon).trim().toLowerCase();
                const value = declaration
                    .slice(colon + 1)
                    .replace(/!important\s*$/i, '')
                    .trim();
                if (PRESENTATION.has(name) && value !== '') declared.set(name, value);
            }
        }
        return declared;
    }

    /** A paint value; undefined keeps the inherited paint (a reference to a dropped gradient with no fallback) or is refused */
    paint(name: string, value: string, at: string, element: MarkupElement): Paint | undefined {
        const keyword = value.toLowerCase();
        if (keyword === 'none') return { kind: 'none' };
        if (keyword === 'currentcolor') return { kind: 'current' };
        const reference = LOCAL_URL.exec(value);
        if (reference) {
            const fallback = reference[2]!.trim();
            this.dropped(name, at, 'it refers to a gradient or pattern, which is not converted, so the shape is painted without it', element);
            return fallback === '' ? undefined : this.paint(name, fallback, at, element);
        }
        const color = parseColor(value);
        if (color === undefined) {
            this.dropped(name, at, 'its value is not none, currentColor, a hex colour, rgb(), hsl() or a CSS colour name, so the inherited paint is kept', element);
            return undefined;
        }
        return { kind: 'color', color };
    }

    /** A length attribute; `fallback` when it is unset or has a unit other than px (dropped with a warning), undefined when it is refused */
    length(element: MarkupElement, name: string, at: string, fallback = 0): number | undefined {
        const value = element.attributes.get(name);
        if (value === undefined || value.trim() === '' || value.trim().toLowerCase() === 'auto') return fallback;
        const length = lengthOf(value);
        if (length === undefined) {
            this.attributeError(name, at, 'its value is not a number of user units or px', element);
            return undefined;
        }
        if (length === 'unit') {
            this.dropped(name, at, OTHER_UNIT, element);
            return fallback;
        }
        return length;
    }

    numbers(name: string, value: string, at: string, element: MarkupElement): number[] | undefined {
        const numbers = parseNumberList(value);
        if (numbers === undefined) this.attributeError(name, at, 'its value is not a list of numbers', element);
        return numbers;
    }

    /** A length property of the style: 0 or more, a unit other than px dropped with a warning; undefined when not kept */
    styleLength(name: string, value: string, at: string, element: MarkupElement, reason: string): number | undefined {
        const length = lengthOf(value);
        if (length === 'unit') {
            this.dropped(name, at, OTHER_UNIT, element);
            return undefined;
        }
        if (length === undefined || length < 0) {
            this.attributeError(name, at, reason, element);
            return undefined;
        }
        return length;
    }

    /** The style an element computes from its parent's and what it declares, and its own opacity. Keywords are read in any case */
    style(parent: Style, declared: Map<string, string>, at: string, element: MarkupElement): { style: Style; opacity: number } {
        const next: { -readonly [K in keyof Style]: Style[K] } = { ...parent };
        let opacity = 1;
        for (const [name, value] of declared) {
            const keyword = value.toLowerCase();
            if (keyword === 'inherit') continue;
            switch (name) {
                case 'fill':
                case 'stroke': {
                    const paint = this.paint(name, value, at, element);
                    if (paint !== undefined) next[name] = paint;
                    break;
                }
                case 'fill-opacity':
                case 'stroke-opacity':
                case 'opacity': {
                    const alpha = alphaOf(value);
                    if (alpha === undefined) this.attributeError(name, at, 'its value is not a number from 0 to 1 or a percentage', element);
                    else if (name === 'opacity') opacity = alpha;
                    else if (name === 'fill-opacity') next.fillOpacity = alpha;
                    else next.strokeOpacity = alpha;
                    break;
                }
                case 'stroke-width': {
                    const width = this.styleLength(name, value, at, element, 'its value is not a number of 0 or more');
                    if (width !== undefined) next.strokeWidth = width;
                    break;
                }
                case 'stroke-linecap':
                    if (CAPS.includes(keyword)) next.cap = keyword;
                    else this.attributeError(name, at, `its value is not one of ${CAPS.join(', ')}`, element);
                    break;
                case 'stroke-linejoin':
                    if (JOINS.includes(keyword)) next.join = keyword;
                    else if (keyword === 'miter-clip' || keyword === 'arcs') next.join = 'miter';
                    else this.attributeError(name, at, `its value is not one of ${JOINS.join(', ')}`, element);
                    break;
                case 'stroke-dasharray': {
                    if (keyword === 'none') {
                        next.dash = undefined;
                        break;
                    }
                    const lengths = value
                        .split(/[\s,]+/)
                        .filter((part) => part !== '')
                        .map(lengthOf);
                    if (lengths.includes('unit')) {
                        this.dropped(name, at, OTHER_UNIT, element);
                        break;
                    }
                    if (lengths.some((length) => length === undefined || (length as number) < 0)) {
                        this.attributeError(name, at, 'its value is not none or a list of lengths of 0 or more', element);
                        break;
                    }
                    let dash = lengths as number[];
                    if (dash.length % 2 === 1) dash = [...dash, ...dash];
                    if (dash.length > MAX_DASH) this.attributeError(name, at, `it has more than ${MAX_DASH} lengths`, element);
                    else next.dash = dash.every((length) => length === 0) ? undefined : dash;
                    break;
                }
                case 'fill-rule':
                    if (keyword === 'evenodd') this.dropped(name, at, 'shapes fill by the nonzero rule, so evenodd is not kept', element);
                    break;
                case 'visibility':
                    next.visible = keyword !== 'hidden' && keyword !== 'collapse';
                    break;
                case 'font-size': {
                    const size = this.styleLength(name, value, at, element, 'its value is not a number of user units or px');
                    if (size !== undefined) next.fontSize = size;
                    break;
                }
                case 'font-weight': {
                    const weight = keyword === 'normal' ? 400 : keyword === 'bold' ? 700 : Number(value);
                    if (Number.isInteger(weight) && weight >= 100 && weight <= 900) next.weight = weight;
                    else if (keyword !== 'bolder' && keyword !== 'lighter') this.attributeError(name, at, 'its value is not normal, bold or a weight from 100 to 900', element);
                    break;
                }
                case 'text-anchor':
                    if (ANCHORS.includes(keyword)) next.anchor = keyword;
                    else this.attributeError(name, at, `its value is not one of ${ANCHORS.join(', ')}`, element);
                    break;
                case 'dominant-baseline':
                    if (Object.hasOwn(BASELINES, keyword)) next.baseline = BASELINES[keyword];
                    break;
                case 'clip-path':
                case 'mask':
                case 'filter':
                case 'marker-start':
                case 'marker-mid':
                case 'marker-end':
                    if (keyword !== 'none') this.dropped(name, at, 'it refers to an element that is not converted, so the shape is drawn without it', element);
                    break;
            }
        }
        return { style: next, opacity };
    }

    /** The `transform` attribute as one matrix; undefined when it does not read */
    transform(element: MarkupElement, at: string): Matrix | undefined {
        const text = element.attributes.get('transform')?.trim();
        if (text === undefined || text === '') return IDENTITY_MATRIX;
        let matrix: Matrix = IDENTITY_MATRIX;
        const pattern = /\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^()]*)\)\s*,?/gy;
        let at2 = 0;
        const refuse = (): undefined => {
            this.attributeError('transform', at, 'its value is not a list of matrix, translate, scale, rotate, skewX and skewY', element);
            return undefined;
        };
        while (at2 < text.length) {
            pattern.lastIndex = at2;
            const match = pattern.exec(text);
            if (!match) return refuse();
            at2 = pattern.lastIndex;
            const n = parseNumberList(match[2]!);
            if (n === undefined) return refuse();
            const radians = (degrees: number): number => (degrees * Math.PI) / 180;
            let step: Matrix;
            switch (match[1]) {
                case 'matrix':
                    if (n.length !== 6) return refuse();
                    step = n as unknown as Matrix;
                    break;
                case 'translate':
                    if (n.length !== 1 && n.length !== 2) return refuse();
                    step = translation(n[0]!, n[1] ?? 0);
                    break;
                case 'scale':
                    if (n.length !== 1 && n.length !== 2) return refuse();
                    step = [n[0]!, 0, 0, n[1] ?? n[0]!, 0, 0];
                    break;
                case 'rotate': {
                    if (n.length !== 1 && n.length !== 3) return refuse();
                    const cos = Math.cos(radians(n[0]!));
                    const sin = Math.sin(radians(n[0]!));
                    const turn: Matrix = [cos, sin, -sin, cos, 0, 0];
                    step = n.length === 3 ? multiplyMatrix(translation(n[1]!, n[2]!), multiplyMatrix(turn, translation(-n[1]!, -n[2]!))) : turn;
                    break;
                }
                case 'skewX':
                    if (n.length !== 1) return refuse();
                    step = [1, 0, Math.tan(radians(n[0]!)), 1, 0, 0];
                    break;
                default:
                    if (n.length !== 1) return refuse();
                    step = [1, Math.tan(radians(n[0]!)), 0, 1, 0, 0];
                    break;
            }
            matrix = multiplyMatrix(matrix, step);
        }
        if (!matrix.every(Number.isFinite)) return refuse();
        return matrix;
    }

    // ---- conversion ------------------------------------------------------------------------------------------------

    count(at: string, depth: number): void {
        this.shapes += 1;
        if (this.shapes > MAX_SVG_ELEMENTS) {
            this.limit(at, this.shapes, 'shapes', MAX_SVG_ELEMENTS);
            throw new Stop();
        }
        if (depth > MAX_SVG_DEPTH) {
            this.limit(at, depth, 'levels of shapes', MAX_SVG_DEPTH);
            throw new Stop();
        }
    }

    /**
     * Counts one element visited, a copy a `use` makes among them, as 1 and 1 more for each 256 characters of its
     * attributes, so copies of a large path weigh what reading them costs; past `MAX_SVG_VISITS` the conversion stops
     */
    visit(element: MarkupElement, at: string): void {
        let characters = 0;
        for (const value of element.attributes.values()) characters += value.length;
        this.visits += 1 + Math.floor(characters / 256);
        if (this.visits > MAX_SVG_VISITS) {
            this.limit(at, this.visits, 'elements visited (each 256 characters of attributes counting one more), uses expanded', MAX_SVG_VISITS);
            throw new Stop();
        }
    }

    /** Counts path data given (a point as 8 characters); past `MAX_SVG_OUTPUT` the conversion stops */
    give(at: string, characters: number): void {
        this.output += characters;
        if (this.output > MAX_SVG_OUTPUT) {
            this.limit(at, this.output, 'characters of path data in all, uses expanded', MAX_SVG_OUTPUT);
            throw new Stop();
        }
    }

    /** Refuses a shape whose transforms give numbers that are not finite */
    tooLarge(element: MarkupElement, at: string): void {
        this.attributeError('transform', at, 'with the transforms above it, it gives numbers past what a shape can hold', element);
    }

    /** Converts the element children of `element` into `out` */
    children(element: MarkupElement, style: Style, pending: Matrix, at: string, depth: number, out: Children, using: readonly MarkupElement[]): void {
        for (const [child, path] of this.childPaths(element, at)) this.element(child, style, pending, path, depth, out, using);
    }

    element(element: MarkupElement, parent: Style, pending: Matrix, at: string, depth: number, out: Children, using: readonly MarkupElement[]): void {
        this.visit(element, at);
        const { name } = element;
        if (name.includes(':')) {
            this.dropped(name, at, 'elements of other namespaces are not converted', element);
            return;
        }
        if (SKIPPED.has(name) || name === 'defs') return;
        const droppedReason = Object.hasOwn(DROPPED, name) ? DROPPED[name] : undefined;
        if (droppedReason !== undefined) {
            this.dropped(name, at, droppedReason, element);
            return;
        }
        const declared = this.declarations(element);
        if (declared.get('display')?.toLowerCase() === 'none') return;
        const { style, opacity } = this.style(parent, declared, at, element);
        const own = this.transform(element, at);
        if (own === undefined) return;
        const total = multiplyMatrix(pending, own);
        if (!total.every(Number.isFinite) || !multiplyMatrix(this.world, total).every(Number.isFinite)) {
            this.tooLarge(element, at);
            return;
        }
        if (name === 'g') {
            this.group(element, opacity, total, at, depth, out, (inner, next) => this.children(element, style, next, at, depth + 1, inner, using));
            return;
        }
        if (name === 'use') {
            this.use(element, style, opacity, total, at, depth, out, using);
            return;
        }
        this.shape(element, style, opacity, total, at, depth, out);
    }

    /**
     * A group: its transform on the `drawGroup` when the shape transform can draw it, else carried down to its shapes;
     * its opacity on the group. A group with nothing in it is left out
     */
    group(element: MarkupElement, opacity: number, total: Matrix, at: string, depth: number, out: Children, fill: (inner: Children, pending: Matrix) => void): void {
        this.count(at, depth);
        const node: JsonObject = { component: 'drawGroup' };
        const placed = placeTransform(total, false);
        if (placed !== undefined && !isFiniteJson(placed.props)) {
            this.shapes -= 1;
            this.tooLarge(element, at);
            return;
        }
        Object.assign(node, placed?.props ?? {});
        if (opacity < 1) node.opacity = round(opacity);
        const inner = new Children();
        const outer = this.world;
        if (placed !== undefined) this.world = multiplyMatrix(outer, total);
        try {
            fill(inner, placed === undefined ? total : IDENTITY_MATRIX);
        } finally {
            this.world = outer;
        }
        if (inner.empty) {
            this.shapes -= 1;
            return;
        }
        node.children = inner.map;
        out.add(element, node);
    }

    /** `use` of an element of the SVG by `#id`: a group at the use's `x` and `y` holding a copy of the element */
    use(element: MarkupElement, style: Style, opacity: number, total: Matrix, at: string, depth: number, out: Children, using: readonly MarkupElement[]): void {
        const attribute = element.attributes.has('href') ? 'href' : [...element.attributes.keys()].find((name) => name.endsWith(':href'));
        const id = attribute === undefined ? undefined : LOCAL_REFERENCE.exec(element.attributes.get(attribute)!.trim())?.[1];
        if (attribute === undefined || id === undefined) {
            this.attributeError('href', at, 'a use names no element', element);
            return;
        }
        const target = this.ids.get(id);
        if (target === undefined) {
            this.attributeError(attribute, at, 'it names no element of the SVG', element);
            return;
        }
        if (target === element || using.includes(target)) {
            this.attributeError(attribute, at, 'the reference leads back to itself', element);
            return;
        }
        if (!Object.hasOwn(SHAPES, target.name) && target.name !== 'g' && target.name !== 'use') {
            const reason = 'a use takes a shape, a group or another use; this element is not converted through it';
            if (this.first(element, 'element', target.name, reason)) this.elementError(target.name, at, reason);
            return;
        }
        const x = this.length(element, 'x', at);
        const y = this.length(element, 'y', at);
        if (x === undefined || y === undefined) return;
        const placed = multiplyMatrix(total, translation(x, y));
        this.group(element, opacity, placed, at, depth, out, (inner, next) => this.element(target, style, next, `${at}/${target.name}`, depth + 1, inner, [...using, target]));
    }

    /** The geometry of a shape element, read once: the copies `use` makes take the first reading */
    geometry(element: MarkupElement, at: string): Geometry | undefined {
        if (this.geometries.has(element)) return this.geometries.get(element);
        const geometry = this.readGeometry(element, at);
        this.geometries.set(element, geometry);
        return geometry;
    }

    readGeometry(element: MarkupElement, at: string): Geometry | undefined {
        const length = (name: string, fallback = 0): number | undefined => this.length(element, name, at, fallback);
        switch (element.name) {
            case 'path': {
                const d = element.attributes.get('d') ?? '';
                if (d.length > MAX_SVG_PATH_DATA) {
                    this.limit(at, d.length, 'characters of path data', MAX_SVG_PATH_DATA);
                    return undefined;
                }
                const parsed = parsePathData(d);
                if (!parsed.ok) {
                    this.attributeError('d', at, 'its value is not path data', element);
                    return undefined;
                }
                if (parsed.commands.length === 0) return undefined;
                return { kind: 'path', d: d.trim(), commands: parsed.commands };
            }
            case 'rect': {
                const [x, y, width, height] = [length('x'), length('y'), length('width'), length('height')];
                const rxSet = element.attributes.has('rx') && element.attributes.get('rx')!.trim() !== 'auto';
                const rySet = element.attributes.has('ry') && element.attributes.get('ry')!.trim() !== 'auto';
                let rx = length('rx');
                let ry = length('ry');
                if (x === undefined || y === undefined || width === undefined || height === undefined || rx === undefined || ry === undefined) return undefined;
                if (!(width > 0) || !(height > 0)) return undefined;
                if (rxSet && !rySet) ry = rx;
                if (rySet && !rxSet) rx = ry;
                rx = Math.min(Math.max(rx, 0), width / 2);
                ry = Math.min(Math.max(ry, 0), height / 2);
                return { kind: 'rect', x, y, width, height, rx, ry };
            }
            case 'circle': {
                const [cx, cy, r] = [length('cx'), length('cy'), length('r')];
                if (cx === undefined || cy === undefined || r === undefined || !(r > 0)) return undefined;
                return { kind: 'circle', cx, cy, r };
            }
            case 'ellipse': {
                const [cx, cy, rx, ry] = [length('cx'), length('cy'), length('rx'), length('ry')];
                if (cx === undefined || cy === undefined || rx === undefined || ry === undefined || !(rx > 0) || !(ry > 0)) return undefined;
                return { kind: 'ellipse', cx, cy, rx, ry };
            }
            case 'line': {
                const [x1, y1, x2, y2] = [length('x1'), length('y1'), length('x2'), length('y2')];
                if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return undefined;
                return {
                    kind: 'line',
                    points: [
                        [x1, y1],
                        [x2, y2]
                    ]
                };
            }
            case 'polyline':
            case 'polygon': {
                const numbers = this.numbers('points', element.attributes.get('points') ?? '', at, element);
                if (numbers === undefined) return undefined;
                if (numbers.length % 2 === 1) {
                    this.attributeError('points', at, 'its value has an odd count of numbers', element);
                    return undefined;
                }
                if (numbers.length / 2 > MAX_SVG_POINTS) {
                    this.limit(at, numbers.length / 2, 'points', MAX_SVG_POINTS);
                    return undefined;
                }
                const points: [number, number][] = [];
                for (let i = 0; i < numbers.length; i += 2) points.push([numbers[i]!, numbers[i + 1]!]);
                if (points.length < 2) return undefined;
                return { kind: element.name, points };
            }
            case 'text': {
                const [x, y] = [element.attributes.get('x'), element.attributes.get('y')].map((value) => value?.trim().split(/[\s,]+/) ?? []);
                if (x!.length > 1 || y!.length > 1) {
                    this.attributeError(x!.length > 1 ? 'x' : 'y', at, 'a list of positions is not read; give one x and one y', element);
                    return undefined;
                }
                const [px, py] = [length('x'), length('y')];
                if (px === undefined || py === undefined) return undefined;
                let text = '';
                for (const child of element.children) {
                    if (isMarkupElement(child)) {
                        const reason = Object.hasOwn(REFUSED, child.name) ? REFUSED[child.name]! : 'text holds only characters';
                        if (!child.name.includes(':')) this.elementError(child.name, `${at}/${child.name}`, reason);
                        return undefined;
                    }
                    text += child.text;
                }
                text = text.replace(/\s+/g, ' ').trim();
                if (text === '') return undefined;
                return { kind: 'drawText', x: px, y: py, text };
            }
            default:
                // Only the shape elements come here; anything else is refused, never drawn as something it is not
                this.elementError(element.name, at, 'the converter does not convert this element');
                return undefined;
        }
    }

    /** The paint properties of a shape; `scale` multiplies stroke widths and dashes baked into its outline */
    paintProps(style: Style, at: string, scale: number, element: MarkupElement): JsonObject {
        const props: JsonObject = {};
        const value = (name: 'fill' | 'stroke', paint: Paint, alpha: number): string => {
            if (paint.kind === 'none') return 'transparent';
            if (paint.kind === 'current') {
                if (alpha < 1) this.dropped(`${name}-opacity`, at, 'the opacity of currentColor is not kept', element);
                return TEXT_COLOR_TOKEN;
            }
            return formatColor({ ...paint.color, a: paint.color.a * alpha });
        };
        props.fill = value('fill', style.fill, style.fillOpacity);
        if (style.stroke.kind !== 'none' && style.strokeWidth > 0) {
            props.stroke = value('stroke', style.stroke, style.strokeOpacity);
            const width = style.strokeWidth * scale;
            if (!near(width, 1)) props.strokeWidth = round(width);
            if (style.cap !== 'butt') props.cap = style.cap;
            if (style.join !== 'miter') props.join = style.join;
            if (style.dash !== undefined) props.dash = style.dash.map((length) => round(length * scale));
        }
        return props;
    }

    shape(element: MarkupElement, style: Style, opacity: number, total: Matrix, at: string, depth: number, out: Children): void {
        // An invisible shape draws nothing: its geometry is never read
        if (!style.visible) return;
        const geometry = this.geometry(element, at);
        if (geometry === undefined) return;
        this.count(at, depth);
        let node: JsonObject;
        const positioned = geometry.kind === 'rect' || geometry.kind === 'drawText';
        const placed = geometry.kind === 'rect' && geometry.rx !== geometry.ry ? undefined : placeTransform(total, positioned);
        if (placed !== undefined) {
            const [dx, dy] = placed.shift;
            node = { component: geometry.kind, ...this.nativeProps(geometry, dx, dy), ...placed.props };
            if (geometry.kind === 'drawText') Object.assign(node, this.textProps(style));
            Object.assign(node, this.paintProps(style, at, 1, element));
            this.give(at, geometry.kind === 'path' ? geometry.d.length : 'points' in geometry ? geometry.points.length * 8 : 8);
        } else if (geometry.kind === 'drawText') {
            this.shapes -= 1;
            this.dropped('text', at, 'text under a skew or a scale of 0 is not converted', element);
            return;
        } else {
            const d = formatPathData(transformPath(outlineOf(geometry), total), 5);
            if (d.length > MAX_SVG_PATH_DATA) {
                this.limit(at, d.length, 'characters of path data', MAX_SVG_PATH_DATA);
                this.shapes -= 1;
                return;
            }
            this.give(at, d.length);
            if (!parsePathData(d).ok) {
                this.shapes -= 1;
                this.tooLarge(element, at);
                return;
            }
            const [a, b, c, d2] = total;
            node = { component: 'path', d, ...this.paintProps(style, at, Math.sqrt(Math.abs(a * d2 - b * c)), element) };
        }
        if (!isFiniteJson(node)) {
            this.shapes -= 1;
            this.tooLarge(element, at);
            return;
        }
        if (opacity < 1) node.opacity = round(opacity);
        out.add(element, node);
    }

    /** The properties of a shape drawn as its own component; a positioned shape moved by `dx`, `dy` */
    nativeProps(geometry: Geometry, dx: number, dy: number): JsonObject {
        const point = ([x, y]: readonly [number, number]): JsonValue => [round(x), round(y)];
        switch (geometry.kind) {
            case 'path':
                return { d: geometry.d };
            case 'rect': {
                const props: JsonObject = { x: round(geometry.x + dx), y: round(geometry.y + dy), width: round(geometry.width), height: round(geometry.height) };
                if (geometry.rx > 0) props.radius = round(geometry.rx);
                return props;
            }
            case 'circle':
                return { cx: round(geometry.cx), cy: round(geometry.cy), r: round(geometry.r) };
            case 'ellipse':
                return { cx: round(geometry.cx), cy: round(geometry.cy), rx: round(geometry.rx), ry: round(geometry.ry) };
            case 'line':
            case 'polyline':
            case 'polygon':
                return { points: geometry.points.map(point) };
            case 'drawText': {
                return { _text: geometry.text, x: round(geometry.x + dx), y: round(geometry.y + dy) };
            }
        }
    }

    /** The text properties a `drawText` takes from the style */
    textProps(style: Style): JsonObject {
        const props: JsonObject = {};
        if (style.anchor !== undefined && style.anchor !== 'start') props.anchor = style.anchor;
        if (style.baseline !== undefined && style.baseline !== 'alphabetic') props.baseline = style.baseline;
        if (style.fontSize !== undefined) props.fontSize = round(style.fontSize);
        if (style.weight !== undefined) props.weight = style.weight;
        return props;
    }

    viewBox(root: MarkupElement, at: string): VectorViewBox | undefined {
        const value = root.attributes.get('viewBox');
        if (value !== undefined) {
            const numbers = this.numbers('viewBox', value, at, root);
            if (numbers === undefined) return undefined;
            const [x, y, width, height] = numbers;
            if (numbers.length !== 4 || !(width! > 0) || !(height! > 0)) {
                this.attributeError('viewBox', at, 'its value is not x, y and a width and height above 0', root);
                return undefined;
            }
            return { x: round(x!), y: round(y!), width: round(width!), height: round(height!) };
        }
        const size = (name: string): number | undefined => {
            const length = lengthOf(root.attributes.get(name) ?? '');
            return typeof length === 'number' ? length : undefined;
        };
        const width = size('width');
        const height = size('height');
        return width !== undefined && height !== undefined && width > 0 && height > 0 ? { x: 0, y: 0, width: round(width), height: round(height) } : undefined;
    }

    convert(root: MarkupElement): VectorImage | undefined {
        const at = `${this.path}/svg`;
        this.check(root, at, true);
        if (this.errors.length > 0) return undefined;
        const out = new Children();
        let viewBox: VectorViewBox | undefined;
        try {
            viewBox = this.viewBox(root, at);
            const declared = this.declarations(root);
            if (declared.get('display')?.toLowerCase() !== 'none') {
                const { style, opacity } = this.style(INITIAL, declared, at, root);
                const own = this.transform(root, at);
                if (own !== undefined) {
                    if (opacity < 1 || !isIdentityMatrix(own)) this.group(root, opacity, own, at, 1, out, (inner, next) => this.children(root, style, next, at, 2, inner, []));
                    else this.children(root, style, IDENTITY_MATRIX, at, 1, out, []);
                }
            }
        } catch (error) {
            if (!(error instanceof Stop)) throw error;
        }
        if (this.errors.some((error) => error.severity !== 'warning')) return undefined;
        return viewBox === undefined ? { children: out.map } : { viewBox, children: out.map };
    }
}

/**
 * Converts SVG text to a vector image of shape nodes, or refuses it. Read: `svg` (its `viewBox`, else its `width` and
 * `height`), `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text` (characters only), and `use`
 * of an element of the same SVG by `#id`, expanded as a group with a copy of it; the presentation attributes and
 * `style` declarations `fill`, `stroke`, `stroke-width`, `opacity`, `fill-opacity`, `stroke-opacity`,
 * `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `display`, `visibility` and the font size, weight, anchor
 * and baseline of text; `transform`. Each shape carries its computed paint (SVG's inheritance resolved: a black fill
 * unless told otherwise, `currentColor` as `TEXT_COLOR_TOKEN`, `fill-opacity` folded into the colour), so groups carry
 * only a transform and an opacity. A transform the shape properties can draw (a move, turn and scale) is written as
 * them; a skew is baked into the shape's outline as path data (`transformPath`).
 *
 * Colours are hex, `rgb()`, `rgba()`, `hsl()`, `hsla()` and the CSS colour names; keywords are read in any case; lengths
 * are unitless or px.
 *
 * Refused (`SUI-IMAGE-SVG-*`, with the element's path in the SVG, never a value): markup the reader refuses, a root
 * that is not exactly `svg`, the limits (uses expanded: `MAX_SVG_VISITS` of work and `MAX_SVG_OUTPUT` of path data in
 * all), `script`, `foreignObject`, `image`, `a`, nested `svg`, text runs and any element not named here, event
 * attributes, any `href` or `url()` that is not a `#id` within the SVG, and transforms that give numbers that are not
 * finite. Dropped with a warning (`SUI-IMAGE-SVG-DROPPED`, once per element however many uses copy it): gradients,
 * patterns, filters, masks, clip paths, markers, `style` sheets, symbols and the properties that refer to them,
 * `fill-rule: evenodd`, a colour not read (the inherited paint is kept), a length in another unit than px (as if unset),
 * text under a skew, and elements of other namespaces (editor metadata); `title`, `desc` and `metadata` are skipped. Keys of the `children` maps are the elements' ids when those are key names, else the element's name and a
 * count (`path1`), never integer-like
 */
export function convertSvg(text: string, options: ConvertSvgOptions = {}): ConvertSvgResult {
    const path = options.path ?? '$';
    const read = readMarkup(text, path);
    if (read.root === undefined) return { errors: read.errors };
    const converter = new Converter(path);
    const image = converter.convert(read.root);
    return image === undefined ? { errors: converter.errors } : { image, errors: converter.errors };
}

/** The vector image as a `drawing` node, ready to place in a screen */
export function drawingOfVector(image: VectorImage): JsonObject {
    const node: JsonObject = { component: 'drawing' };
    if (image.viewBox !== undefined) node.viewBox = { ...image.viewBox };
    node.children = image.children as JsonObject;
    return node;
}

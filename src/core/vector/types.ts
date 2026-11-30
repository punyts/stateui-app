import type { JsonObject } from '../types.js';

/** The most characters of SVG text the converter reads (1 MiB of text) */
export const MAX_SVG_TEXT = 1_048_576;

/** The most elements the markup may have, and the most shapes and groups a conversion may give (`use` expanded) */
export const MAX_SVG_ELEMENTS = 5_000;

/** The most levels elements may nest, in the markup and in the shapes (`use` expanded) */
export const MAX_SVG_DEPTH = 32;

/** The most attributes one element may have */
export const MAX_SVG_ATTRIBUTES = 64;

/** The most characters of an element or attribute name */
export const MAX_SVG_NAME = 64;

/**
 * The most elements a conversion visits, each counting 1 and 1 more per 256 characters of its attributes, each copy a
 * `use` makes counted again and never given back: it bounds the work of nested uses, which a few hundred bytes of markup
 * can multiply past any shape limit. An SVG without uses stays under it: 5,000 elements and 1 MiB of text weigh at most
 * 9,096
 */
export const MAX_SVG_VISITS = 20_000;

/**
 * The most characters of path data a conversion gives in all, a point of a polyline or polygon counted as 8: it bounds
 * the image when uses copy a large shape many times
 */
export const MAX_SVG_OUTPUT = 2_097_152;

/** The most characters of path data one `path` may have */
export const MAX_SVG_PATH_DATA = 65_536;

/** The most points one `polyline` or `polygon` may have */
export const MAX_SVG_POINTS = 10_000;

/** The box of drawing units a vector image shows, as the `drawing`'s `viewBox` */
export interface VectorViewBox {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/**
 * A vector image: a `drawing`'s `viewBox` and `children`, the shape nodes (`path`, `rect`, `circle`, `ellipse`, `line`,
 * `polyline`, `polygon`, `drawText`, `drawGroup`) by key. Placed where an image source is (`image.vector`), or as a
 * `drawing` node with `component` added. Diffs by shape
 */
export interface VectorImage {
    readonly viewBox?: VectorViewBox;
    readonly children: Readonly<Record<string, JsonObject>>;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * True when the value has the form of a vector image: an object of `children` (an object of nodes) and an optional
 * `viewBox` of four numbers, a width and height above 0. The shapes themselves are checked where they are drawn
 */
export function isVectorImage(value: unknown): value is VectorImage {
    if (!isObject(value) || !isObject(value.children)) return false;
    if (Object.keys(value).some((key) => key !== 'children' && key !== 'viewBox')) return false;
    if (value.viewBox === undefined) return true;
    const box = value.viewBox;
    if (!isObject(box)) return false;
    const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
    return finite(box.x) && finite(box.y) && finite(box.width) && finite(box.height) && box.width > 0 && box.height > 0;
}

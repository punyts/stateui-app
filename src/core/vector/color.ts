/**
 * The colours the vector converter reads from SVG: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`
 * and `hsla()` (comma or space syntax, numbers or percentages), `transparent` and the 148 named colours of CSS, names
 * and function names in any case. Anything else is not a colour.
 */

/** A colour as red, green and blue from 0 to 255 and alpha from 0 to 1 */
export interface Rgba {
    readonly r: number;
    readonly g: number;
    readonly b: number;
    readonly a: number;
}

/** The named colours of CSS Color 4, `transparent` aside */
const NAMED: Readonly<Record<string, string>> = {
    aliceblue: 'f0f8ff',
    antiquewhite: 'faebd7',
    aqua: '00ffff',
    aquamarine: '7fffd4',
    azure: 'f0ffff',
    beige: 'f5f5dc',
    bisque: 'ffe4c4',
    black: '000000',
    blanchedalmond: 'ffebcd',
    blue: '0000ff',
    blueviolet: '8a2be2',
    brown: 'a52a2a',
    burlywood: 'deb887',
    cadetblue: '5f9ea0',
    chartreuse: '7fff00',
    chocolate: 'd2691e',
    coral: 'ff7f50',
    cornflowerblue: '6495ed',
    cornsilk: 'fff8dc',
    crimson: 'dc143c',
    cyan: '00ffff',
    darkblue: '00008b',
    darkcyan: '008b8b',
    darkgoldenrod: 'b8860b',
    darkgray: 'a9a9a9',
    darkgreen: '006400',
    darkgrey: 'a9a9a9',
    darkkhaki: 'bdb76b',
    darkmagenta: '8b008b',
    darkolivegreen: '556b2f',
    darkorange: 'ff8c00',
    darkorchid: '9932cc',
    darkred: '8b0000',
    darksalmon: 'e9967a',
    darkseagreen: '8fbc8f',
    darkslateblue: '483d8b',
    darkslategray: '2f4f4f',
    darkslategrey: '2f4f4f',
    darkturquoise: '00ced1',
    darkviolet: '9400d3',
    deeppink: 'ff1493',
    deepskyblue: '00bfff',
    dimgray: '696969',
    dimgrey: '696969',
    dodgerblue: '1e90ff',
    firebrick: 'b22222',
    floralwhite: 'fffaf0',
    forestgreen: '228b22',
    fuchsia: 'ff00ff',
    gainsboro: 'dcdcdc',
    ghostwhite: 'f8f8ff',
    gold: 'ffd700',
    goldenrod: 'daa520',
    gray: '808080',
    green: '008000',
    greenyellow: 'adff2f',
    grey: '808080',
    honeydew: 'f0fff0',
    hotpink: 'ff69b4',
    indianred: 'cd5c5c',
    indigo: '4b0082',
    ivory: 'fffff0',
    khaki: 'f0e68c',
    lavender: 'e6e6fa',
    lavenderblush: 'fff0f5',
    lawngreen: '7cfc00',
    lemonchiffon: 'fffacd',
    lightblue: 'add8e6',
    lightcoral: 'f08080',
    lightcyan: 'e0ffff',
    lightgoldenrodyellow: 'fafad2',
    lightgray: 'd3d3d3',
    lightgreen: '90ee90',
    lightgrey: 'd3d3d3',
    lightpink: 'ffb6c1',
    lightsalmon: 'ffa07a',
    lightseagreen: '20b2aa',
    lightskyblue: '87cefa',
    lightslategray: '778899',
    lightslategrey: '778899',
    lightsteelblue: 'b0c4de',
    lightyellow: 'ffffe0',
    lime: '00ff00',
    limegreen: '32cd32',
    linen: 'faf0e6',
    magenta: 'ff00ff',
    maroon: '800000',
    mediumaquamarine: '66cdaa',
    mediumblue: '0000cd',
    mediumorchid: 'ba55d3',
    mediumpurple: '9370db',
    mediumseagreen: '3cb371',
    mediumslateblue: '7b68ee',
    mediumspringgreen: '00fa9a',
    mediumturquoise: '48d1cc',
    mediumvioletred: 'c71585',
    midnightblue: '191970',
    mintcream: 'f5fffa',
    mistyrose: 'ffe4e1',
    moccasin: 'ffe4b5',
    navajowhite: 'ffdead',
    navy: '000080',
    oldlace: 'fdf5e6',
    olive: '808000',
    olivedrab: '6b8e23',
    orange: 'ffa500',
    orangered: 'ff4500',
    orchid: 'da70d6',
    palegoldenrod: 'eee8aa',
    palegreen: '98fb98',
    paleturquoise: 'afeeee',
    palevioletred: 'db7093',
    papayawhip: 'ffefd5',
    peachpuff: 'ffdab9',
    peru: 'cd853f',
    pink: 'ffc0cb',
    plum: 'dda0dd',
    powderblue: 'b0e0e6',
    purple: '800080',
    rebeccapurple: '663399',
    red: 'ff0000',
    rosybrown: 'bc8f8f',
    royalblue: '4169e1',
    saddlebrown: '8b4513',
    salmon: 'fa8072',
    sandybrown: 'f4a460',
    seagreen: '2e8b57',
    seashell: 'fff5ee',
    sienna: 'a0522d',
    silver: 'c0c0c0',
    skyblue: '87ceeb',
    slateblue: '6a5acd',
    slategray: '708090',
    slategrey: '708090',
    snow: 'fffafa',
    springgreen: '00ff7f',
    steelblue: '4682b4',
    tan: 'd2b48c',
    teal: '008080',
    thistle: 'd8bfd8',
    tomato: 'ff6347',
    turquoise: '40e0d0',
    violet: 'ee82ee',
    wheat: 'f5deb3',
    white: 'ffffff',
    whitesmoke: 'f5f5f5',
    yellow: 'ffff00',
    yellowgreen: '9acd32'
};

/** How many named colours `parseColor` reads */
export const NAMED_COLOR_COUNT = Object.keys(NAMED).length;

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;
const HUE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i;

const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, value));

/** A number or percentage as text; undefined when it is neither or not finite */
function numberOf(text: string): { value: number; percent: boolean } | undefined {
    if (!NUMBER.test(text)) return undefined;
    const percent = text.endsWith('%');
    const value = Number(percent ? text.slice(0, -1) : text);
    return Number.isFinite(value) ? { value, percent } : undefined;
}

/** One channel of `rgb()`: a number from 0 to 255 or a percentage */
function channel(text: string): number | undefined {
    const read = numberOf(text);
    return read === undefined ? undefined : clamp(read.percent ? (read.value * 255) / 100 : read.value, 255);
}

/** An alpha: a number from 0 to 1 or a percentage */
export function alphaOf(text: string): number | undefined {
    const read = numberOf(text);
    return read === undefined ? undefined : clamp(read.percent ? read.value / 100 : read.value, 1);
}

/** A hue in degrees: a number, or an angle in deg, rad, grad or turn */
function hueOf(text: string): number | undefined {
    const match = HUE.exec(text);
    if (!match) return undefined;
    const value = Number(match[1]);
    const unit = match[2]?.toLowerCase();
    const degrees = unit === 'rad' ? (value * 180) / Math.PI : unit === 'grad' ? value * 0.9 : unit === 'turn' ? value * 360 : value;
    return Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : undefined;
}

/** A saturation or lightness: a percentage (or a number, as CSS Color 4 allows), 0 to 1 */
function fractionOf(text: string): number | undefined {
    const read = numberOf(text);
    return read === undefined ? undefined : clamp(read.value / 100, 1);
}

function fromHex(hex: string): Rgba {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const byte = (at: number): number => parseInt(full.slice(at, at + 2), 16);
    return { r: byte(0), g: byte(2), b: byte(4), a: full.length === 8 ? byte(6) / 255 : 1 };
}

/** HSL (hue in degrees, saturation and lightness 0 to 1) as red, green and blue from 0 to 255 */
function fromHsl(h: number, s: number, l: number): [number, number, number] {
    const k = (n: number): number => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number): number => (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255;
    return [f(0), f(8), f(4)];
}

/** The arguments of a colour function, comma or space syntax (`/` before the alpha) */
function argumentsOf(body: string): string[] {
    if (body.includes(',')) return body.split(',').map((part) => part.trim());
    const [channels = '', alpha, ...more] = body.split('/').map((part) => part.trim());
    const parts = channels.split(/\s+/);
    if (alpha !== undefined) parts.push(alpha);
    if (more.length > 0) parts.push(...more, '');
    return parts;
}

/** The colour `text` names, or undefined when it is not one the converter reads */
export function parseColor(text: string): Rgba | undefined {
    const value = text.trim();
    const lower = value.toLowerCase();
    if (lower === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    const named = Object.hasOwn(NAMED, lower) ? NAMED[lower] : undefined;
    if (named !== undefined) return fromHex(named);
    const hex = HEX.exec(value);
    if (hex) return fromHex(hex[1]!.toLowerCase());
    const call = /^(rgba?|hsla?)\(([^()]*)\)$/i.exec(value);
    if (!call) return undefined;
    const parts = argumentsOf(call[2]!.trim());
    if (parts.length !== 3 && parts.length !== 4) return undefined;
    const a = parts.length === 4 ? alphaOf(parts[3]!) : 1;
    if (a === undefined) return undefined;
    if (call[1]!.toLowerCase().startsWith('hsl')) {
        const [h, s, l] = [hueOf(parts[0]!), fractionOf(parts[1]!), fractionOf(parts[2]!)];
        if (h === undefined || s === undefined || l === undefined) return undefined;
        const [r, g, b] = fromHsl(h, s, l);
        return { r, g, b, a };
    }
    const [r, g, b] = parts.slice(0, 3).map(channel);
    if (r === undefined || g === undefined || b === undefined) return undefined;
    return { r, g, b, a };
}

const hex2 = (value: number): string => Math.round(clamp(value, 255)).toString(16).padStart(2, '0');

/** The colour as `#rrggbb` when it is opaque, else `#rrggbbaa`, lower case; `transparent` when nothing shows */
export function formatColor(color: Rgba): string {
    const alpha = Math.round(clamp(color.a, 1) * 255);
    if (alpha === 0) return 'transparent';
    const rgb = `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
    return alpha === 255 ? rgb : `${rgb}${hex2(alpha)}`;
}

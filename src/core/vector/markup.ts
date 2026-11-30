import { buildError } from '../errors/buildError.js';
import type { BuildError } from '../errors/types.js';
import { MAX_SVG_ATTRIBUTES, MAX_SVG_DEPTH, MAX_SVG_ELEMENTS, MAX_SVG_NAME, MAX_SVG_TEXT } from './types.js';

/**
 * A small strict reader of SVG markup, written for the vector converter: elements, attributes, text, comments and
 * CDATA, the five XML entities and character references. It never resolves anything: a DOCTYPE, an entity declaration,
 * any other entity and any processing instruction but the XML declaration are refused. No DOM, no Node.
 */

/** One element as written: its name (a prefix kept, `xlink:href` stays one name), attributes in order, and content */
export interface MarkupElement {
    readonly name: string;
    readonly attributes: ReadonlyMap<string, string>;
    readonly children: readonly MarkupNode[];
}

/** Text between tags, entities decoded */
export interface MarkupText {
    readonly text: string;
}

export type MarkupNode = MarkupElement | MarkupText;

export const isMarkupElement = (node: MarkupNode): node is MarkupElement => 'name' in node;

export type ReadMarkupResult = { readonly root: MarkupElement; readonly errors?: undefined } | { readonly root?: undefined; readonly errors: BuildError[] };

const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_.:-]/;
const WHITESPACE = /[ \t\r\n]/;
const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

class Failure extends Error {
    constructor(readonly error: BuildError) {
        super(error.message);
    }
}

interface Building {
    readonly name: string;
    readonly attributes: Map<string, string>;
    readonly children: MarkupNode[];
}

class Reader {
    index = 0;
    elements = 0;

    constructor(
        private readonly text: string,
        private readonly path: string
    ) {}

    fail(reason: string, at = this.index): never {
        throw new Failure(buildError('SUI-IMAGE-SVG-PARSE', { path: this.path, reason: `${reason} (at character ${at})`, statePath: this.path }));
    }

    limit(actual: number, name: string, limit: number): never {
        throw new Failure(buildError('SUI-IMAGE-SVG-LIMIT', { path: this.path, actual, name, limit, statePath: this.path }));
    }

    get done(): boolean {
        return this.index >= this.text.length;
    }

    startsWith(token: string): boolean {
        return this.text.startsWith(token, this.index);
    }

    skipWhitespace(): void {
        while (!this.done && WHITESPACE.test(this.text.charAt(this.index))) this.index++;
    }

    name(): string {
        const start = this.index;
        if (!NAME_START.test(this.text.charAt(this.index))) this.fail('a name was expected');
        this.index++;
        while (!this.done && NAME_CHAR.test(this.text.charAt(this.index))) {
            this.index++;
            if (this.index - start > MAX_SVG_NAME) this.limit(this.index - start, 'characters in a name', MAX_SVG_NAME);
        }
        return this.text.slice(start, this.index);
    }

    /** Decodes the entities of `raw`, which starts at `offset` of the text (for the error's position) */
    decode(raw: string, offset: number): string {
        if (!raw.includes('&')) return raw;
        let out = '';
        let at = 0;
        while (at < raw.length) {
            const amp = raw.indexOf('&', at);
            if (amp < 0) {
                out += raw.slice(at);
                break;
            }
            out += raw.slice(at, amp);
            const semi = raw.indexOf(';', amp);
            if (semi < 0 || semi - amp > 12) this.fail('an entity is not closed with ;', offset + amp);
            const body = raw.slice(amp + 1, semi);
            const named = ENTITIES[body];
            if (named !== undefined) out += named;
            else if (/^#[0-9]{1,7}$/.test(body) || /^#x[0-9A-Fa-f]{1,6}$/.test(body)) {
                const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
                if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) this.fail('a character reference names no character', offset + amp);
                out += String.fromCodePoint(code);
            } else this.fail('only the five XML entities and character references are read; other entities are refused', offset + amp);
            at = semi + 1;
        }
        return out;
    }

    /** Skips a comment, the index on `<!--` */
    comment(): void {
        const end = this.text.indexOf('-->', this.index + 4);
        if (end < 0) this.fail('a comment is not closed');
        this.index = end + 3;
    }

    /** Skips comments and whitespace before or after the root */
    misc(): void {
        for (;;) {
            this.skipWhitespace();
            if (this.startsWith('<!--')) this.comment();
            else if (this.startsWith('<!')) this.fail('a DOCTYPE or a declaration is refused');
            else if (this.startsWith('<?')) this.fail('processing instructions are refused');
            else return;
        }
    }

    attributes(into: Map<string, string>): void {
        for (;;) {
            const before = this.index;
            this.skipWhitespace();
            const c = this.text.charAt(this.index);
            if (c === '>' || c === '/' || this.done) return;
            if (this.index === before) this.fail('attributes must be separated by whitespace');
            const name = this.name();
            this.skipWhitespace();
            if (this.text.charAt(this.index) !== '=') this.fail('an attribute has no value');
            this.index++;
            this.skipWhitespace();
            const quote = this.text.charAt(this.index);
            if (quote !== '"' && quote !== "'") this.fail('an attribute value is not quoted');
            const start = this.index + 1;
            const end = this.text.indexOf(quote, start);
            if (end < 0) this.fail('an attribute value is not closed');
            const raw = this.text.slice(start, end);
            const lt = raw.indexOf('<');
            if (lt >= 0) this.fail('an attribute value holds <', start + lt);
            if (into.has(name)) this.fail(`attribute ${name} is written twice`, before);
            if (into.size >= MAX_SVG_ATTRIBUTES) this.limit(into.size + 1, 'attributes on one element', MAX_SVG_ATTRIBUTES);
            into.set(name, this.decode(raw, start));
            this.index = end + 1;
        }
    }

    /** Reads the root element and everything in it; the index on its `<` */
    root(): MarkupElement {
        const stack: Building[] = [];
        let root: Building | undefined;
        const open = (): void => {
            this.index++;
            const name = this.name();
            this.elements++;
            if (this.elements > MAX_SVG_ELEMENTS) this.limit(this.elements, 'elements', MAX_SVG_ELEMENTS);
            if (stack.length + 1 > MAX_SVG_DEPTH) this.limit(stack.length + 1, 'levels of nesting', MAX_SVG_DEPTH);
            const element: Building = { name, attributes: new Map(), children: [] };
            this.attributes(element.attributes);
            stack[stack.length - 1]?.children.push(element);
            root ??= element;
            if (this.startsWith('/>')) {
                this.index += 2;
                return;
            }
            if (this.text.charAt(this.index) !== '>') this.fail('a tag is not closed');
            this.index++;
            stack.push(element);
        };
        open();
        while (stack.length > 0) {
            if (this.done) this.fail(`element ${stack[stack.length - 1]!.name} is not closed`);
            const top = stack[stack.length - 1]!;
            if (this.startsWith('</')) {
                const at = this.index;
                this.index += 2;
                const name = this.name();
                this.skipWhitespace();
                if (this.text.charAt(this.index) !== '>') this.fail('a closing tag is not closed');
                if (name !== top.name) this.fail(`closing tag ${name} does not match element ${top.name}`, at);
                this.index++;
                stack.pop();
            } else if (this.startsWith('<!--')) this.comment();
            else if (this.startsWith('<![CDATA[')) {
                const end = this.text.indexOf(']]>', this.index + 9);
                if (end < 0) this.fail('a CDATA section is not closed');
                top.children.push({ text: this.text.slice(this.index + 9, end) });
                this.index = end + 3;
            } else if (this.startsWith('<!')) this.fail('a DOCTYPE or a declaration is refused');
            else if (this.startsWith('<?')) this.fail('processing instructions are refused');
            else if (this.startsWith('<')) open();
            else {
                const start = this.index;
                const next = this.text.indexOf('<', start);
                const end = next < 0 ? this.text.length : next;
                const raw = this.text.slice(start, end);
                if (raw.includes(']]>')) this.fail(']]> is not allowed in text', start + raw.indexOf(']]>'));
                top.children.push({ text: this.decode(raw, start) });
                this.index = end;
            }
        }
        return root!;
    }
}

/**
 * Reads SVG markup into its element tree. `path` is where the SVG is (a state path, `$` by default), carried by the
 * errors. Refused: text over `MAX_SVG_TEXT` characters, more than `MAX_SVG_ELEMENTS` elements or `MAX_SVG_DEPTH` levels,
 * more than `MAX_SVG_ATTRIBUTES` attributes on one element (`SUI-IMAGE-SVG-LIMIT`); markup that is not well formed, a
 * DOCTYPE or other declaration, an entity other than the five XML ones or a character reference, a processing
 * instruction other than the XML declaration at the start, and text outside the root (`SUI-IMAGE-SVG-PARSE`).
 */
export function readMarkup(text: string, path = '$'): ReadMarkupResult {
    if (text.length > MAX_SVG_TEXT) {
        return { errors: [buildError('SUI-IMAGE-SVG-LIMIT', { path, actual: text.length, name: 'characters', limit: MAX_SVG_TEXT, statePath: path })] };
    }
    const reader = new Reader(text, path);
    try {
        if (reader.startsWith('﻿')) reader.index++;
        if (reader.startsWith('<?xml') && WHITESPACE.test(text.charAt(reader.index + 5))) {
            const end = text.indexOf('?>', reader.index);
            if (end < 0) reader.fail('the XML declaration is not closed');
            reader.index = end + 2;
        }
        reader.misc();
        if (reader.done || !reader.startsWith('<')) reader.fail('the markup has no root element');
        const root = reader.root();
        reader.misc();
        if (!reader.done) reader.fail('there is content after the root element');
        return { root };
    } catch (error) {
        if (error instanceof Failure) return { errors: [error.error] };
        throw error;
    }
}

import type { JsonSchemaDefinition } from '@punyts/core';
import type { HostFunction } from '../../functions/table.js';
import { isObject } from '../../resolve/merge.js';
import type { JsonObject, JsonValue } from '../../types.js';
import { MAIL_ADDRESS as ADDRESS } from './address.js';

/*
 * Mail messages as pure functions (docs/design/stateui-hard-ip-gaps.md, P5): `mailBuild` writes an RFC 5322 message
 * (RFC 2045–2047 MIME: encoded words for headers that are not ASCII, multipart/alternative for a text and an HTML
 * body, multipart/mixed for attachments, folded lines, CRLF) and its base64url form, the `raw` a mail API such as
 * Gmail's takes; `mailRead` reads one back, from its text or base64url. Neither throws on bad input: each answers
 * `{ code, reason }` with a catalog code (`SUI-LOGIC-MAIL-BUILD`, `SUI-LOGIC-MAIL-READ`) and a reason that holds no
 * value. Neither reads a clock or makes up an id: a message without `date` or `messageId` has none, and the sending
 * service adds them. Pure, DOM-free and Node-free
 */

/** The most characters a built or read message may have (25 MiB) */
export const MAX_MAIL_BYTES = 25 * 1024 * 1024;

/** The most MIME parts a message may have, and the deepest multipart nesting `mailRead` follows */
export const MAX_MAIL_PARTS = 100;
export const MAX_MAIL_DEPTH = 8;

/** The most addresses in one message's to, cc and bcc together */
export const MAX_MAIL_RECIPIENTS = 100;

export const MAIL_BUILD_CODE = 'SUI-LOGIC-MAIL-BUILD';
export const MAIL_READ_CODE = 'SUI-LOGIC-MAIL-READ';

/** An address as `mailRead` gives it */
export interface MailAddress {
    name: string;
    address: string;
}

/** A refusal: the catalog code and why, with no value in it */
export interface MailRefusal {
    code: string;
    reason: string;
}

class Refused extends Error {}

const refuse = (reason: string): never => {
    throw new Refused(reason);
};

// ---- bytes, base64 and UTF-8

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUE = new Map<string, number>([...BASE64].map((char, index) => [char, index]));
BASE64_VALUE.set('-', 62);
BASE64_VALUE.set('_', 63);

const encoder = new TextEncoder();

function utf8(text: string): Uint8Array {
    return encoder.encode(text);
}

function textOf(bytes: Uint8Array, charset = 'utf-8'): string {
    const label = charset.trim().toLowerCase();
    const known = label === '' || label === 'us-ascii' || label === 'ascii' || label === 'utf8' ? 'utf-8' : label;
    try {
        return new TextDecoder(known).decode(bytes);
    } catch {
        return new TextDecoder('utf-8').decode(bytes);
    }
}

/** Bytes as a string of one character per byte, so a message's 8-bit parts survive until their charset is known */
function binaryOf(bytes: Uint8Array): string {
    let text = '';
    for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
    return text;
}

function bytesOf(binary: string): Uint8Array {
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index) & 255;
    return bytes;
}

function base64Of(bytes: Uint8Array, alphabet = BASE64, pad = true): string {
    let text = '';
    let index = 0;
    for (; index + 2 < bytes.length; index += 3) {
        const value = ((bytes[index] as number) << 16) | ((bytes[index + 1] as number) << 8) | (bytes[index + 2] as number);
        text += alphabet[(value >> 18) & 63]! + alphabet[(value >> 12) & 63]! + alphabet[(value >> 6) & 63]! + alphabet[value & 63]!;
    }
    const rest = bytes.length - index;
    if (rest === 1) {
        const value = (bytes[index] as number) << 16;
        text += alphabet[(value >> 18) & 63]! + alphabet[(value >> 12) & 63]! + (pad ? '==' : '');
    } else if (rest === 2) {
        const value = ((bytes[index] as number) << 16) | ((bytes[index + 1] as number) << 8);
        text += alphabet[(value >> 18) & 63]! + alphabet[(value >> 12) & 63]! + alphabet[(value >> 6) & 63]! + (pad ? '=' : '');
    }
    return text;
}

/**
 * The bytes of base64 or base64url text, padding and whitespace aside; undefined when it holds another character or
 * has a length no bytes give. With `lenient`, other characters are skipped, as a mail reader does
 */
function bytesOfBase64(text: string, lenient = false): Uint8Array | undefined {
    const bytes = new Uint8Array(Math.floor((text.length * 3) / 4) + 3);
    let buffer = 0;
    let bits = 0;
    let at = 0;
    let digits = 0;
    for (const char of text) {
        if (char === '=' || char === ' ' || char === '\r' || char === '\n' || char === '\t') continue;
        const value = BASE64_VALUE.get(char);
        if (value === undefined) {
            if (lenient) continue;
            return undefined;
        }
        digits += 1;
        buffer = ((buffer << 6) | value) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes[at++] = (buffer >> bits) & 255;
        }
    }
    if (!lenient && digits % 4 === 1) return undefined;
    return bytes.slice(0, at);
}

/** Text as base64url (its UTF-8 bytes, no padding) */
export function base64urlEncode(text: unknown): string | null {
    return typeof text === 'string' ? base64Of(utf8(text), BASE64.slice(0, 62) + '-_', false) : null;
}

/** base64url (or base64) as the UTF-8 text it holds; null when it is not base64 */
export function base64urlDecode(text: unknown): string | null {
    if (typeof text !== 'string') return null;
    const bytes = bytesOfBase64(text);
    return bytes === undefined ? null : textOf(bytes);
}

// ---- building

const ASCII = /^[\x20-\x7e]*$/;
const ATOM_PHRASE = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]*$/;
const MESSAGE_ID = /^<?([^<>\s]+@[^<>\s]+?)>?$/;
const MEDIA_TYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$/;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A header's words as RFC 2047 encoded words of UTF-8, each at most 75 characters, never splitting a character */
function encodedWords(text: string): string {
    const words: string[] = [];
    let chunk = '';
    let size = 0;
    for (const char of text) {
        const length = utf8(char).length;
        if (size + length > 45) {
            words.push(chunk);
            chunk = '';
            size = 0;
        }
        chunk += char;
        size += length;
    }
    if (chunk !== '' || words.length === 0) words.push(chunk);
    return words.map((word) => `=?UTF-8?B?${base64Of(utf8(word))}?=`).join(' ');
}

function headerText(text: string): string {
    return ASCII.test(text) ? text : encodedWords(text);
}

/** One header line folded at spaces to at most 78 characters, continued lines starting with a space */
function folded(name: string, value: string): string {
    let line = `${name}: ${value}`;
    const out: string[] = [];
    while (line.length > 78) {
        let cut = line.lastIndexOf(' ', 78);
        if (cut <= name.length + 1) cut = line.indexOf(' ', 79);
        if (cut < 0) break;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
    }
    out.push(line);
    return out.join('\r\n');
}

function single(value: unknown, what: string): string | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string') return refuse(`${what} is not a text`);
    if (/[\r\n]/.test(value)) refuse(`${what} holds a line break`);
    return value;
}

/** Addresses from a text (`Ana <ana@example.com>`, or several split by commas), a `{ name, address }` or a list of those */
function addressesOf(value: unknown, what: string): MailAddress[] {
    if (value === undefined || value === null || value === '') return [];
    const items = Array.isArray(value) ? value : [value];
    const found: MailAddress[] = [];
    for (const item of items) {
        if (typeof item === 'string') {
            if (/[\r\n]/.test(item)) refuse(`${what} holds a line break`);
            found.push(...parseAddresses(item));
        } else if (isObject(item as JsonValue) && typeof (item as JsonObject)['address'] === 'string') {
            const name = (item as JsonObject)['name'];
            found.push({ name: typeof name === 'string' ? name : '', address: ((item as JsonObject)['address'] as string).trim() });
        } else refuse(`${what} is not an address`);
    }
    for (const each of found) {
        if (!ADDRESS.test(each.address)) refuse(`${what} holds an address that is not one`);
        if (/[\r\n]/.test(each.name)) refuse(`${what} holds a line break`);
    }
    return found;
}

function addressText(each: MailAddress): string {
    const name = each.name.trim();
    if (name === '') return each.address;
    if (!ASCII.test(name)) return `${encodedWords(name)} <${each.address}>`;
    if (ATOM_PHRASE.test(name)) return `${name} <${each.address}>`;
    return `"${name.replace(/(["\\])/g, '\\$1')}" <${each.address}>`;
}

function messageIdOf(value: unknown, what: string): string | undefined {
    const text = single(value, what);
    if (text === undefined) return undefined;
    const found = MESSAGE_ID.exec(text.trim());
    return found ? `<${found[1]}>` : refuse(`${what} is not a message id`);
}

function referencesOf(value: unknown): string[] {
    if (value === undefined || value === null || value === '') return [];
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.trim().split(/\s+/) : refuse('references is not a text or a list');
    return items.map((item) => messageIdOf(item, 'references') as string);
}

function dateText(value: unknown): string | undefined {
    const text = single(value, 'date');
    if (text === undefined) return undefined;
    const time = Date.parse(text);
    if (Number.isNaN(time)) return refuse('date is not a date');
    const at = new Date(time);
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${DAY_NAMES[at.getUTCDay()]}, ${two(at.getUTCDate())} ${MONTH_NAMES[at.getUTCMonth()]} ${at.getUTCFullYear()} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())} +0000`;
}

/** Text as quoted-printable UTF-8 with CRLF lines of at most 76 characters */
function quotedPrintable(text: string): string {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    return lines
        .map((line) => {
            const bytes = utf8(line);
            const out: string[] = [];
            let current = '';
            for (let index = 0; index < bytes.length; index++) {
                const byte = bytes[index] as number;
                const last = index === bytes.length - 1;
                const plain = (byte >= 33 && byte <= 126 && byte !== 61) || ((byte === 32 || byte === 9) && !last);
                const piece = plain ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
                if (current.length + piece.length > 75) {
                    out.push(`${current}=`);
                    current = '';
                }
                current += piece;
            }
            out.push(current);
            return out.join('\r\n');
        })
        .join('\r\n');
}

function wrapped(base64: string): string {
    const lines: string[] = [];
    for (let at = 0; at < base64.length; at += 76) lines.push(base64.slice(at, at + 76));
    return lines.join('\r\n');
}

/** A filename parameter: quoted when ASCII, else RFC 2231 percent-encoded UTF-8 */
function fileParameter(name: string, parameter: string): string {
    if (ASCII.test(name)) return `${parameter}="${name.replace(/(["\\])/g, '\\$1')}"`;
    const encoded = [...utf8(name)].map((byte) => (/[A-Za-z0-9._-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
    return `${parameter}*=UTF-8''${encoded}`;
}

interface Part {
    headers: string[];
    body: string;
}

function textPart(text: string, subtype: 'plain' | 'html'): Part {
    return { headers: [`Content-Type: text/${subtype}; charset=UTF-8`, 'Content-Transfer-Encoding: quoted-printable'], body: quotedPrintable(text) };
}

/** Parts in one multipart part; the boundary starts `=_`, which neither quoted-printable nor base64 can write */
function multipart(subtype: 'mixed' | 'alternative', parts: readonly Part[], boundary: string): Part {
    const body = parts.map((part) => `--${boundary}\r\n${part.headers.join('\r\n')}\r\n\r\n${part.body}\r\n`).join('') + `--${boundary}--`;
    return { headers: [`Content-Type: multipart/${subtype}; boundary="${boundary}"`], body };
}

function attachmentPart(value: unknown, index: number): Part {
    if (!isObject(value as JsonValue)) return refuse(`attachment ${index + 1} is not an object`);
    const item = value as JsonObject;
    const name = single(item['name'], `the name of attachment ${index + 1}`) ?? 'attachment';
    const type = single(item['type'], `the type of attachment ${index + 1}`) ?? 'application/octet-stream';
    if (!MEDIA_TYPE.test(type)) refuse(`the type of attachment ${index + 1} is not a media type`);
    const data = item['base64'];
    const bytes = typeof data === 'string' ? bytesOfBase64(data) : undefined;
    if (bytes === undefined) return refuse(`attachment ${index + 1} has no base64 bytes`);
    return {
        headers: [
            folded('Content-Type', `${type}; ${fileParameter(name, 'name')}`),
            folded('Content-Disposition', `attachment; ${fileParameter(name, 'filename')}`),
            'Content-Transfer-Encoding: base64'
        ],
        body: wrapped(base64Of(bytes))
    };
}

/** The message `mailBuild` writes, its text with CRLF lines and its base64url form */
export interface BuiltMail {
    raw: string;
    base64url: string;
}

/**
 * An RFC 5322 message from `{ from, to, cc, bcc, replyTo, subject, text, html, date, messageId, inReplyTo,
 * references, attachments: [{ name, type, base64 }] }`: addresses as texts (`Ana <ana@example.com>`, comma-separated)
 * or `{ name, address }`, alone or in a list; headers that are not ASCII as encoded words; a text and an HTML body as
 * multipart/alternative, attachments around them as multipart/mixed. Bcc is written, for a mail API that reads and
 * removes it. Answers `{ raw, base64url }`, or `{ code, reason }` when the message cannot be built
 */
export function mailBuild(message: unknown): BuiltMail | MailRefusal {
    try {
        if (!isObject(message as JsonValue)) refuse('the message is not an object');
        const m = message as JsonObject;
        const from = addressesOf(m['from'], 'from');
        if (from.length !== 1) refuse('from is not one address');
        const to = addressesOf(m['to'], 'to');
        const cc = addressesOf(m['cc'], 'cc');
        const bcc = addressesOf(m['bcc'], 'bcc');
        const replyTo = addressesOf(m['replyTo'], 'replyTo');
        if (to.length + cc.length + bcc.length === 0) refuse('the message has no recipient');
        if (to.length + cc.length + bcc.length > MAX_MAIL_RECIPIENTS) refuse('the message has too many recipients');
        const subject = single(m['subject'], 'subject');
        const text = m['text'] === undefined || m['text'] === null ? undefined : typeof m['text'] === 'string' ? m['text'] : refuse('text is not a text');
        const html = m['html'] === undefined || m['html'] === null ? undefined : typeof m['html'] === 'string' ? m['html'] : refuse('html is not a text');
        const attachments = m['attachments'] === undefined || m['attachments'] === null ? [] : Array.isArray(m['attachments']) ? m['attachments'] : refuse('attachments is not a list');
        if (attachments.length + 2 > MAX_MAIL_PARTS) refuse('the message has too many attachments');
        const size = attachments.reduce((total: number, item) => total + (isObject(item as JsonValue) && typeof (item as JsonObject)['base64'] === 'string' ? ((item as JsonObject)['base64'] as string).length : 0), (text?.length ?? 0) + (html?.length ?? 0));
        if (size > MAX_MAIL_BYTES) refuse('the message is over the size limit');

        const headers: string[] = [];
        const date = dateText(m['date']);
        if (date !== undefined) headers.push(`Date: ${date}`);
        headers.push(folded('From', addressText(from[0] as MailAddress)));
        if (to.length > 0) headers.push(folded('To', to.map(addressText).join(', ')));
        if (cc.length > 0) headers.push(folded('Cc', cc.map(addressText).join(', ')));
        if (bcc.length > 0) headers.push(folded('Bcc', bcc.map(addressText).join(', ')));
        if (replyTo.length > 0) headers.push(folded('Reply-To', replyTo.map(addressText).join(', ')));
        if (subject !== undefined) headers.push(folded('Subject', headerText(subject)));
        const messageId = messageIdOf(m['messageId'], 'messageId');
        if (messageId !== undefined) headers.push(`Message-ID: ${messageId}`);
        const inReplyTo = messageIdOf(m['inReplyTo'], 'inReplyTo');
        if (inReplyTo !== undefined) headers.push(`In-Reply-To: ${inReplyTo}`);
        const references = referencesOf(m['references']);
        if (references.length > 0) headers.push(folded('References', references.join(' ')));
        headers.push('MIME-Version: 1.0');

        let body: Part;
        if (text !== undefined && html !== undefined) body = multipart('alternative', [textPart(text, 'plain'), textPart(html, 'html')], '=_alternative_1');
        else if (html !== undefined) body = textPart(html, 'html');
        else body = textPart(text ?? '', 'plain');
        if (attachments.length > 0) body = multipart('mixed', [body, ...attachments.map(attachmentPart)], '=_mixed_1');

        const raw = `${[...headers, ...body.headers].join('\r\n')}\r\n\r\n${body.body}\r\n`;
        if (raw.length > MAX_MAIL_BYTES) refuse('the message is over the size limit');
        return { raw, base64url: base64Of(utf8(raw), BASE64.slice(0, 62) + '-_', false) };
    } catch (error) {
        if (error instanceof Refused) return { code: MAIL_BUILD_CODE, reason: error.message };
        return { code: MAIL_BUILD_CODE, reason: 'the message could not be built' };
    }
}

// ---- reading

/** Header text with its encoded words decoded (B and Q, any charset the platform knows), the rest read as UTF-8 */
function decodeHeader(binary: string): string {
    const words = binary.replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, '$1');
    let out = '';
    let at = 0;
    for (const found of words.matchAll(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g)) {
        out += textOf(bytesOf(words.slice(at, found.index)));
        const charset = (found[1] as string).split('*')[0] as string;
        const data = found[3] as string;
        const bytes =
            (found[2] as string).toUpperCase() === 'B'
                ? (bytesOfBase64(data, true) as Uint8Array)
                : bytesOf(data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))));
        out += textOf(bytes, charset);
        at = (found.index ?? 0) + found[0].length;
    }
    return out + textOf(bytesOf(words.slice(at)));
}

interface Headers {
    readonly fields: Map<string, string>;
}

/** The header section's fields, unfolded, by lower-case name; the first of a repeated field wins */
function readHeaders(section: string): Headers {
    const fields = new Map<string, string>();
    const lines = section.split(/\r?\n/);
    const unfolded: string[] = [];
    for (const line of lines) {
        if (/^[ \t]/.test(line) && unfolded.length > 0) unfolded[unfolded.length - 1] += line;
        else if (line !== '') unfolded.push(line);
    }
    for (const line of unfolded) {
        const colon = line.indexOf(':');
        if (colon <= 0) continue;
        const name = line.slice(0, colon).trim().toLowerCase();
        if (!fields.has(name)) fields.set(name, line.slice(colon + 1).trim());
    }
    return { fields };
}

/** A header's value and its parameters (`text/plain; charset="utf-8"`, RFC 2231 `name*=UTF-8''…` too) */
function parameters(value: string): { value: string; params: Map<string, string> } {
    const params = new Map<string, string>();
    const semicolon = value.indexOf(';');
    const main = (semicolon < 0 ? value : value.slice(0, semicolon)).trim().toLowerCase();
    const rest = semicolon < 0 ? '' : value.slice(semicolon + 1);
    const continued = new Map<string, string[]>();
    for (const found of rest.matchAll(/([^\s=;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) {
        const key = (found[1] as string).toLowerCase();
        const text = found[2] !== undefined ? found[2].replace(/\\(.)/g, '$1') : (found[3] ?? '').trim();
        const piece = /^(.+?)\*(\d+)\*?$/.exec(key);
        if (piece) {
            const list = continued.get(`${piece[1]}*`) ?? [];
            list[Number(piece[2])] = text;
            continued.set(`${piece[1]}*`, list);
        } else params.set(key, text);
    }
    for (const [key, list] of continued) params.set(key, list.join(''));
    for (const [key, text] of [...params]) {
        if (!key.endsWith('*')) continue;
        const found = /^([^']*)'[^']*'(.*)$/.exec(text);
        const decoded = found ? textOf(bytesOf((found[2] as string).replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))), found[1] as string) : text;
        params.set(key.slice(0, -1), decoded);
    }
    return { value: main, params };
}

/** A file name parameter as text: RFC 2231 values are decoded already, the rest may hold encoded words */
function fileName(params: Map<string, string>, key: string): string | undefined {
    if (params.has(`${key}*`)) return params.get(key);
    const value = params.get(key);
    return value === undefined ? undefined : decodeHeader(value);
}

function decodeQuotedPrintable(binary: string): Uint8Array {
    return bytesOf(binary.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))));
}

/** Addresses from a header's decoded text: `Ana <a@b>, "Bo, B" <c@d>, e@f`, groups (`team: a@b;`) flattened */
function parseAddresses(text: string): MailAddress[] {
    const found: MailAddress[] = [];
    let current = '';
    let quoted = false;
    let angle = false;
    const flush = (): void => {
        const item = current.trim().replace(/^[^"<]*:\s*/, (prefix) => (prefix.includes('@') ? prefix : '')).replace(/;$/, '').trim();
        current = '';
        if (item === '') return;
        const bracket = /^(.*?)<([^<>]+)>\s*$/.exec(item);
        if (bracket) {
            const name = (bracket[1] as string).trim().replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1');
            found.push({ name, address: (bracket[2] as string).trim() });
        } else found.push({ name: '', address: item.replace(/\s*\(.*\)\s*$/, '') });
    };
    for (const char of text) {
        if (char === '"' && !angle) quoted = !quoted;
        else if (char === '<' && !quoted) angle = true;
        else if (char === '>' && !quoted) angle = false;
        if ((char === ',' || char === ';') && !quoted && !angle) {
            if (char === ';') current += char;
            flush();
            continue;
        }
        current += char;
    }
    flush();
    return found;
}

interface ReadState {
    parts: number;
    text: string | undefined;
    html: string | undefined;
    attachments: JsonObject[];
}

function readPart(headers: Headers, body: string, depth: number, state: ReadState): void {
    state.parts += 1;
    if (state.parts > MAX_MAIL_PARTS) refuse('the message has too many parts');
    const type = parameters(headers.fields.get('content-type') ?? 'text/plain');
    if (type.value.startsWith('multipart/')) {
        if (depth >= MAX_MAIL_DEPTH) refuse('the message nests parts too deep');
        const boundary = type.params.get('boundary');
        if (boundary === undefined || boundary === '') refuse('a multipart part has no boundary');
        const delimiter = `--${boundary}`;
        let current: string[] | undefined;
        for (const line of body.split(/\r?\n/)) {
            const bare = line.trimEnd();
            if (bare === delimiter || bare === `${delimiter}--`) {
                if (current !== undefined) readChild(current.join('\r\n'), depth, state);
                if (bare !== delimiter) return;
                current = [];
            } else if (current !== undefined) current.push(line);
        }
        if (current !== undefined) readChild(current.join('\r\n'), depth, state);
        return;
    }
    const encoding = (headers.fields.get('content-transfer-encoding') ?? '7bit').trim().toLowerCase();
    const bytes = encoding === 'base64' ? (bytesOfBase64(body, true) as Uint8Array) : encoding === 'quoted-printable' ? decodeQuotedPrintable(body) : bytesOf(body);
    const disposition = parameters(headers.fields.get('content-disposition') ?? '');
    const name = fileName(disposition.params, 'filename') ?? fileName(type.params, 'name');
    const charset = type.params.get('charset') ?? 'utf-8';
    const attached = disposition.value === 'attachment' || name !== undefined || !(type.value === 'text/plain' || type.value === 'text/html');
    if (!attached && type.value === 'text/html') state.html = (state.html === undefined ? '' : `${state.html}\n`) + textOf(bytes, charset);
    else if (!attached) state.text = (state.text === undefined ? '' : `${state.text}\n`) + textOf(bytes, charset);
    else state.attachments.push({ name: name ?? 'attachment', type: type.value, size: bytes.length, base64: base64Of(bytes) });
}

function split(message: string): { headers: Headers; body: string } {
    const crlf = message.indexOf('\r\n\r\n');
    const lf = message.indexOf('\n\n');
    const at = crlf >= 0 && (lf < 0 || crlf <= lf) ? crlf : lf;
    const gap = at === crlf && crlf >= 0 ? 4 : 2;
    return at < 0 ? { headers: readHeaders(message), body: '' } : { headers: readHeaders(message.slice(0, at)), body: message.slice(at + gap) };
}

function readChild(text: string, depth: number, state: ReadState): void {
    const { headers, body } = /^\r?\n/.test(text) ? { headers: readHeaders(''), body: text.replace(/^\r?\n/, '') } : split(text);
    readPart(headers, body, depth + 1, state);
}

/** What `mailRead` gives */
export interface ReadMail {
    from: MailAddress | null;
    to: MailAddress[];
    cc: MailAddress[];
    replyTo: MailAddress[];
    subject: string | null;
    date: string | null;
    messageId: string | null;
    inReplyTo: string | null;
    references: string[];
    text: string | null;
    html: string | null;
    attachments: { name: string; type: string; size: number; base64: string }[];
}

/**
 * A message read from its RFC 5322 text, or from base64url (or base64) as a mail API gives it: `{ from, to, cc,
 * replyTo, subject, date, messageId, inReplyTo, references, text, html, attachments: [{ name, type, size, base64 }] }`,
 * addresses as `{ name, address }`, the date as an ISO time (null when it does not read), quoted-printable, base64
 * and encoded words decoded, and every text part's charset applied. Answers `{ code, reason }` for what is not a
 * message, is over `MAX_MAIL_BYTES`, has more than `MAX_MAIL_PARTS` parts or nests deeper than `MAX_MAIL_DEPTH`
 */
export function mailRead(raw: unknown): ReadMail | MailRefusal {
    try {
        if (typeof raw !== 'string' || raw.trim() === '') refuse('the message is not a text');
        const input = (raw as string).trim();
        if (input.length > (MAX_MAIL_BYTES * 4) / 3 + 4) refuse('the message is over the size limit');
        let binary: string;
        if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(input)) {
            const bytes = bytesOfBase64(input);
            if (bytes === undefined) return refuse('the message is not base64url');
            binary = binaryOf(bytes);
        } else binary = binaryOf(utf8(raw as string));
        if (binary.length > MAX_MAIL_BYTES) refuse('the message is over the size limit');
        const { headers, body } = split(binary);
        if (!/^[!-9;-~]+:/.test(binary)) refuse('the message has no header');
        if (headers.fields.size === 0) refuse('the message has no header');
        const state: ReadState = { parts: 0, text: undefined, html: undefined, attachments: [] };
        readPart(headers, body, 0, state);
        const field = (name: string): string | null => {
            const value = headers.fields.get(name);
            return value === undefined ? null : decodeHeader(value);
        };
        const addresses = (name: string): MailAddress[] => {
            const value = field(name);
            return value === null ? [] : parseAddresses(value);
        };
        const dateValue = field('date');
        const time = dateValue === null ? Number.NaN : Date.parse(dateValue);
        const references = field('references');
        return {
            from: addresses('from')[0] ?? null,
            to: addresses('to'),
            cc: addresses('cc'),
            replyTo: addresses('reply-to'),
            subject: field('subject'),
            date: Number.isNaN(time) ? null : new Date(time).toISOString(),
            messageId: field('message-id'),
            inReplyTo: field('in-reply-to'),
            references: references === null ? [] : references.split(/\s+/).filter((id) => id !== ''),
            text: state.text ?? null,
            html: state.html ?? null,
            attachments: state.attachments as ReadMail['attachments']
        };
    } catch (error) {
        if (error instanceof Refused) return { code: MAIL_READ_CODE, reason: error.message };
        return { code: MAIL_READ_CODE, reason: 'the message could not be read' };
    }
}

/** The mail functions logic expressions call by name */
export const MAIL_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
    mailBuild,
    mailRead,
    base64urlEncode,
    base64urlDecode
};

// ---- the host's compute functions, with their schemas

const ADDRESSES_SCHEMA: JsonSchemaDefinition = {
    description: 'Addresses: a text (Ana <ana@example.com>, comma-separated), a { name, address }, or a list of those'
};
const ADDRESS_LIST: JsonSchemaDefinition = {
    type: 'array',
    items: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' } }, required: ['name', 'address'] }
};
const REFUSAL_PROPERTIES = { code: { type: 'string' }, reason: { type: 'string' } } as const;

/** The schema of `mailBuild`'s message */
export const MAIL_MESSAGE_SCHEMA: JsonSchemaDefinition = {
    type: 'object',
    properties: {
        from: ADDRESSES_SCHEMA,
        to: ADDRESSES_SCHEMA,
        cc: ADDRESSES_SCHEMA,
        bcc: ADDRESSES_SCHEMA,
        replyTo: ADDRESSES_SCHEMA,
        subject: { type: 'string' },
        text: { type: 'string' },
        html: { type: 'string' },
        date: { type: 'string', description: 'An ISO date-time; without it the sending service dates the message' },
        messageId: { type: 'string' },
        inReplyTo: { type: 'string' },
        references: { description: 'Message ids: a text split by spaces, or a list' },
        attachments: {
            type: 'array',
            items: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' }, base64: { type: 'string' } }, required: ['base64'] }
        }
    },
    required: ['from']
};

/** The schema of what `mailRead` answers */
export const MAIL_READ_SCHEMA: JsonSchemaDefinition = {
    type: 'object',
    properties: {
        from: { type: ['object', 'null'], properties: { name: { type: 'string' }, address: { type: 'string' } } },
        to: ADDRESS_LIST,
        cc: ADDRESS_LIST,
        replyTo: ADDRESS_LIST,
        subject: { type: ['string', 'null'] },
        date: { type: ['string', 'null'] },
        messageId: { type: ['string', 'null'] },
        inReplyTo: { type: ['string', 'null'] },
        references: { type: 'array', items: { type: 'string' } },
        text: { type: ['string', 'null'] },
        html: { type: ['string', 'null'] },
        attachments: {
            type: 'array',
            items: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' }, size: { type: 'number' }, base64: { type: 'string' } } }
        },
        ...REFUSAL_PROPERTIES
    }
};

/**
 * The mail functions as the host's compute functions (`hostCatalog(MAIL_HOST_FUNCTIONS)` puts them at
 * `$.functions.host.mailBuild` and `$.functions.host.mailRead`), on both sides: a compute unit gives `mailBuild` the
 * message's fields as inputs and takes `raw` and `base64url`, or `code` and `reason`; `mailRead` takes `raw`
 */
export const MAIL_HOST_FUNCTIONS: Readonly<Record<string, HostFunction>> = {
    mailBuild: {
        id: '6f1c9a52-3d7e-4b8a-9c41-2e5d7f0a8b13',
        kind: 'compute',
        summary: 'Builds an RFC 5322 mail message from its addresses, subject, text, HTML and attachments: raw and base64url (a mail API\'s raw), or code and reason',
        code: (inputs: Readonly<Record<string, JsonValue>>) => mailBuild(inputs) as unknown as Readonly<Record<string, JsonValue>>,
        inputs: MAIL_MESSAGE_SCHEMA,
        outputs: { type: 'object', properties: { raw: { type: 'string' }, base64url: { type: 'string' }, ...REFUSAL_PROPERTIES } }
    },
    mailRead: {
        id: '0b8e4d27-91a6-4f3c-8d52-7a1e6c9f2b40',
        kind: 'compute',
        summary: 'Reads a mail message (raw text or base64url) into its addresses, subject, date, ids, text, HTML and attachments, or code and reason',
        code: (inputs: Readonly<Record<string, JsonValue>>) => mailRead(inputs['raw']) as unknown as Readonly<Record<string, JsonValue>>,
        inputs: { type: 'object', properties: { raw: { type: 'string', description: 'The message as RFC 5322 text, or base64url' } }, required: ['raw'] },
        outputs: MAIL_READ_SCHEMA
    }
};

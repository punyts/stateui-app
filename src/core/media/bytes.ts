import { MAX_SEGMENT_BYTES, MAX_SEGMENT_SECONDS, mediaFail } from './types.js';

/** The bytes of the parts one after another */
export function concat(parts: readonly Uint8Array[]): Uint8Array {
    let length = 0;
    for (const part of parts) length += part.length;
    const out = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

export function viewOf(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function u8(value: number): Uint8Array {
    return Uint8Array.of(value & 255);
}

export function u16(value: number): Uint8Array {
    return Uint8Array.of((value >>> 8) & 255, value & 255);
}

export function u24(value: number): Uint8Array {
    return Uint8Array.of((value >>> 16) & 255, (value >>> 8) & 255, value & 255);
}

export function u32(value: number): Uint8Array {
    const out = new Uint8Array(4);
    viewOf(out).setUint32(0, value >>> 0);
    return out;
}

export function i32(value: number): Uint8Array {
    const out = new Uint8Array(4);
    viewOf(out).setInt32(0, value | 0);
    return out;
}

export function u64(value: number): Uint8Array {
    const out = new Uint8Array(8);
    const view = viewOf(out);
    view.setUint32(0, Math.floor(value / 2 ** 32));
    view.setUint32(4, value % 2 ** 32);
    return out;
}

export function ascii(text: string): Uint8Array {
    return Uint8Array.from(text, (character) => character.charCodeAt(0) & 255);
}

export function readAscii(bytes: Uint8Array, at: number, length: number): string {
    let text = '';
    for (let index = 0; index < length; index++) text += String.fromCharCode(bytes[at + index] ?? 0);
    return text;
}

/** Whether the bytes at `offset` are `signature` */
export function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
    if (bytes.length < offset + signature.length) return false;
    return signature.every((value, index) => bytes[offset + index] === value);
}

/** Whether the bytes at `offset` spell `text` in ASCII */
export function spells(bytes: Uint8Array, text: string, offset = 0): boolean {
    return startsWith(bytes, Array.from(text, (character) => character.charCodeAt(0)), offset);
}

/** An ISO BMFF box of the type around the payloads */
export function box(type: string, ...payloads: Uint8Array[]): Uint8Array {
    let size = 8;
    for (const payload of payloads) size += payload.length;
    return concat([u32(size), ascii(type), ...payloads]);
}

/** An ISO BMFF full box: a box whose payload starts with a version byte and 24 bits of flags */
export function fullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
    return box(type, u8(version), u24(flags), ...payloads);
}

/** A run of container units (fragments, clusters) with its start and end in seconds and its size */
export interface Span {
    start: number;
    end: number;
    at: number;
    endTime: number;
}

/**
 * Groups consecutive spans into segments: a group grows while it stays within `MAX_SEGMENT_BYTES` and
 * `MAX_SEGMENT_SECONDS`, and always takes at least one span. A span over the byte limit on its own is refused
 */
export function groupSpans(spans: readonly Span[], name: string): Span[][] {
    const groups: Span[][] = [];
    let current: Span[] = [];
    let total = 0;
    for (const span of spans) {
        const size = span.end - span.start;
        if (size > MAX_SEGMENT_BYTES) mediaFail('SUI-MEDIA-SEGMENT', { name, actual: size, limit: MAX_SEGMENT_BYTES });
        const first = current[0];
        if (first !== undefined && (total + size > MAX_SEGMENT_BYTES || span.endTime - first.at > MAX_SEGMENT_SECONDS)) {
            groups.push(current);
            current = [];
            total = 0;
        }
        current.push(span);
        total += size;
    }
    if (current.length > 0) groups.push(current);
    return groups;
}

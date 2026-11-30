const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const LOOKUP = new Map<string, number>([...ALPHABET].map((char, index) => [char, index]));

/** The base64url text of the bytes, with no padding */
export function toBase64Url(bytes: Uint8Array): string {
    let text = '';
    let index = 0;
    for (; index + 2 < bytes.length; index += 3) {
        const value = ((bytes[index] as number) << 16) | ((bytes[index + 1] as number) << 8) | (bytes[index + 2] as number);
        text += ALPHABET[(value >> 18) & 63]! + ALPHABET[(value >> 12) & 63]! + ALPHABET[(value >> 6) & 63]! + ALPHABET[value & 63]!;
    }
    const rest = bytes.length - index;
    if (rest === 1) {
        const value = (bytes[index] as number) << 16;
        text += ALPHABET[(value >> 18) & 63]! + ALPHABET[(value >> 12) & 63]!;
    } else if (rest === 2) {
        const value = ((bytes[index] as number) << 16) | ((bytes[index + 1] as number) << 8);
        text += ALPHABET[(value >> 18) & 63]! + ALPHABET[(value >> 12) & 63]! + ALPHABET[(value >> 6) & 63]!;
    }
    return text;
}

/**
 * The bytes of base64url text with no padding; undefined when it holds another character, has a length no bytes give,
 * or ends in bits that are not zero (so each byte string has one text)
 */
export function fromBase64Url(text: string): Uint8Array | undefined {
    if (text.length % 4 === 1) return undefined;
    const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
    let buffer = 0;
    let bits = 0;
    let at = 0;
    for (const char of text) {
        const value = LOOKUP.get(char);
        if (value === undefined) return undefined;
        buffer = ((buffer << 6) | value) & 0xfff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes[at++] = (buffer >> bits) & 255;
        }
    }
    if ((buffer & ((1 << bits) - 1)) !== 0) return undefined;
    return bytes;
}

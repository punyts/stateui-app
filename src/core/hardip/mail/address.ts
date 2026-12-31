/** One mail address, `local@domain`, with no spaces, angle brackets, quotes or list separators */
export const MAIL_ADDRESS = /^[^\s<>()[\]\\,;:@"]+@[^\s<>()[\]\\,;:@"]+$/;

/** The most characters an address may have (RFC 5321) */
export const MAX_MAIL_ADDRESS = 254;

/** Whether a value is one plain mail address, `local@domain` */
export function isMailAddress(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_MAIL_ADDRESS && MAIL_ADDRESS.test(value);
}

/** An address as a lower-case, trimmed text, so two spellings of one address compare equal; undefined when it is not one */
export function normalMailAddress(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().toLowerCase();
    return isMailAddress(trimmed) ? trimmed : undefined;
}

import { CallRefused, type AddressRules } from './types.js';

/** How long a call may take, and how much of an answer is read, unless the call says otherwise */
export const CALL_TIMEOUT_MS = 10_000;
export const MAX_ANSWER_BYTES = 1_000_000;

/** An IPv4 address as four bytes; undefined when it is not one */
function ipv4Bytes(text: string): number[] | undefined {
    const parts = text.split('.');
    if (parts.length !== 4) return undefined;
    const bytes = parts.map((part) => (/^(0|[1-9]\d{0,2})$/.test(part) ? Number(part) : NaN));
    return bytes.every((byte) => byte >= 0 && byte <= 255) ? bytes : undefined;
}

/** An IPv6 address as sixteen bytes (a trailing IPv4 part read as its four); undefined when it is not one */
function ipv6Bytes(text: string): number[] | undefined {
    if (!text.includes(':') || text.includes('%')) return undefined;
    let rest = text;
    const lastColon = text.lastIndexOf(':');
    if (text.slice(lastColon + 1).includes('.')) {
        // A trailing IPv4 part is its two groups
        const v4 = ipv4Bytes(text.slice(lastColon + 1));
        if (v4 === undefined) return undefined;
        const [a, b, c, d] = v4 as [number, number, number, number];
        rest = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
    }
    const halves = rest.split('::');
    if (halves.length > 2) return undefined;
    const groupsOf = (part: string): number[] | undefined => {
        if (part === '') return [];
        const groups = part.split(':').map((group) => (/^[0-9a-fA-F]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
        return groups.some(Number.isNaN) ? undefined : groups;
    };
    const head = groupsOf(halves[0] as string);
    const after = halves.length === 2 ? groupsOf(halves[1] as string) : [];
    if (head === undefined || after === undefined) return undefined;
    const fill = 8 - head.length - after.length;
    if (halves.length === 1 ? fill !== 0 : fill < 1) return undefined;
    const groups = [...head, ...new Array<number>(halves.length === 2 ? fill : 0).fill(0), ...after];
    return groups.flatMap((group) => [group >> 8, group & 0xff]);
}

/** Whether `bytes` starts with the first `prefix` bits of `network` */
function inSubnet(bytes: readonly number[], network: readonly number[], prefix: number): boolean {
    for (let bit = 0; bit < prefix; bit++) {
        const byte = bit >> 3;
        const mask = 0x80 >> (bit & 7);
        if (((bytes[byte] as number) & mask) !== ((network[byte] as number) & mask)) return false;
    }
    return true;
}

/**
 * The addresses an app may never reach: this machine, private networks, link-local (the cloud's metadata service at
 * 169.254.169.254), carrier-grade NAT, benchmarking, documentation, multicast and reserved ranges, in IPv4 and IPv6
 */
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
];
const BLOCKED_V6: ReadonlyArray<readonly [string, number]> = [
    ['::', 128],
    ['::1', 128],
    ['64:ff9b::', 96],
    ['100::', 64],
    ['2001:db8::', 32],
    ['fc00::', 7],
    ['fe80::', 10],
    ['ff00::', 8]
];
const v4Nets = (): ReadonlyArray<readonly [number[], number]> => BLOCKED_V4.map(([network, prefix]) => [ipv4Bytes(network) as number[], prefix] as const);
const v6Nets = (): ReadonlyArray<readonly [number[], number]> => BLOCKED_V6.map(([network, prefix]) => [ipv6Bytes(network) as number[], prefix] as const);

/** Whether a text is an IP address: 4, 6, or 0 for neither */
export function ipFamily(text: string): 0 | 4 | 6 {
    if (ipv4Bytes(text) !== undefined) return 4;
    return ipv6Bytes(text) !== undefined ? 6 : 0;
}

/** Whether an address is one an app may never reach (an IPv4-mapped IPv6 address is checked as its IPv4 address); anything not an address is */
export function isBlockedAddress(address: string): boolean {
    const v4 = ipv4Bytes(address);
    if (v4 !== undefined) return v4Nets().some(([network, prefix]) => inSubnet(v4, network, prefix));
    const v6 = ipv6Bytes(address);
    if (v6 === undefined) return true;
    if (v6.slice(0, 10).every((byte) => byte === 0) && v6[10] === 0xff && v6[11] === 0xff) {
        const mapped = v6.slice(12);
        return v4Nets().some(([network, prefix]) => inSubnet(mapped, network, prefix));
    }
    return v6Nets().some(([network, prefix]) => inSubnet(v6, network, prefix));
}

/** A URL a call may go to: https (or http where allowed), no user or password, and an address that is not blocked when it is one */
export function checkUrl(url: string, rules: AddressRules = {}): URL {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new CallRefused('SUI-HTTP-ADDRESS', { reason: 'it is not a URL' });
    }
    if (parsed.protocol !== 'https:' && !(rules.allowHttp === true && parsed.protocol === 'http:')) throw new CallRefused('SUI-HTTP-ADDRESS', { reason: 'only https addresses are called' });
    if (parsed.username !== '' || parsed.password !== '') throw new CallRefused('SUI-HTTP-ADDRESS', { reason: 'a URL carries no user or password; give the key to the connection' });
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (ipFamily(host) !== 0 && rules.allowPrivate !== true && isBlockedAddress(host)) throw new CallRefused('SUI-HTTP-ADDRESS', { reason: 'it is not on the public internet' });
    if (rules.allowPrivate !== true && /(^|\.)(localhost|local|internal)$/i.test(host)) throw new CallRefused('SUI-HTTP-ADDRESS', { reason: 'it is not on the public internet' });
    return parsed;
}

/** An answer refused when it is a redirect: a connection's call never follows one */
export function refuseRedirect<T extends { readonly status: number }>(answer: T): T {
    if (answer.status >= 300 && answer.status < 400) throw new CallRefused('SUI-HTTP-REDIRECT', { reason: 'the API answered a redirect', status: answer.status });
    return answer;
}

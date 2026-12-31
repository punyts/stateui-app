import Expression from '@punyts/expression';
import { LOGIC_FUNCTIONS } from '../../logic/values.js';
import { bodyValue } from './hook.js';
import type { SignedRequest } from '../crypto/signatures.js';
import type { HookReplyTemplate, MediaBody } from './types.js';

/** An expression of a reply run over its scope; one that fails gives undefined */
function run(expression: string, scope: Record<string, unknown>): unknown {
    try {
        return Expression(expression).execute({ ...LOGIC_FUNCTIONS, ...scope }, { quiet: true });
    } catch {
        return undefined;
    }
}

/** Makes a public link to a stored file of the hook's workspace: `mediaLink(dataset, key, field, minutes?)` in a reply */
export type ReplyLinker = (place: MediaBody, minutes?: number) => string;

/**
 * What a reply's expressions read: the request's fields, the headers it names, the records it read, and
 * `mediaLink(dataset, key, field, minutes?)`, a public link to a stored file (such as a sound a call plays)
 */
export function replyScope(reply: HookReplyTemplate, request: SignedRequest, records: Readonly<Record<string, unknown>> = {}, link?: ReplyLinker): Record<string, unknown> {
    const headers = Object.fromEntries((reply.headers ?? []).filter((name) => request.headers[name] !== undefined).map((name) => [name, request.headers[name] as string]));
    const mediaLink = (dataset: unknown, key: unknown, field: unknown, minutes?: unknown): string => {
        if (link === undefined || typeof dataset !== 'string' || typeof field !== 'string' || (typeof key !== 'string' && typeof key !== 'number')) return '';
        try {
            return link({ dataset, key: String(key), field }, typeof minutes === 'number' ? minutes : undefined);
        } catch {
            return '';
        }
    };
    return { ...structuredClone(records), body: bodyValue(request.headers['content-type'] ?? '', request.body), headers, mediaLink };
}

/** The keys of the records a reply reads, each its expression over the request; a key that is not text is left out */
export function replyKeys(reply: HookReplyTemplate, request: SignedRequest): Record<string, { readonly dataset: string; readonly key: string }> {
    const scope = replyScope(reply, request);
    const keys: Record<string, { readonly dataset: string; readonly key: string }> = {};
    for (const [name, read] of Object.entries(reply.reads ?? {})) {
        const key = run(read.key, scope);
        if ((typeof key === 'string' || typeof key === 'number') && /^[A-Za-z0-9_-]{1,200}$/.test(String(key))) keys[name] = { dataset: read.dataset, key: String(key) };
    }
    return keys;
}

const XML: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** A value as text escaped for the content type: XML and HTML entities, a JSON string's escapes, or the text as it is */
export function escapeFor(contentType: string, value: unknown): string {
    const text = value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (/xml|html/i.test(contentType)) return text.replace(/[&<>"']/g, (char) => XML[char] as string);
    if (/json/i.test(contentType)) return JSON.stringify(text).slice(1, -1);
    return text;
}

/**
 * A hook's reply: its body with each `{{ }}` replaced by its expression's value over the request and the records read,
 * escaped for the content type. Expressions run through `@punyts/expression`, never eval
 */
export function renderReply(reply: HookReplyTemplate, request: SignedRequest, records: Readonly<Record<string, unknown>> = {}, link?: ReplyLinker): { readonly contentType: string; readonly body: string } {
    const scope = replyScope(reply, request, records, link);
    const body = reply.body.replace(/\{\{([\s\S]*?)\}\}/g, (_whole, expression: string) => escapeFor(reply.contentType, run(expression.trim(), scope)));
    return { contentType: reply.contentType, body };
}

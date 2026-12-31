import type { LogicEffectAnswer } from '../../logic/types.js';
import { mapRecord, valueAt } from './mapping.js';
import type { MediaStore } from '../media/store.js';
import { CallRefused, type Endpoint, type HttpAnswer } from './types.js';

/** The rows of a CSV text (RFC 4180: quoted fields, doubled quotes, CRLF or LF) */
function csvRows(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let index = 0; index < text.length; index++) {
        const character = text[index] as string;
        if (quoted) {
            if (character === '"') {
                if (text[index + 1] === '"') {
                    field += '"';
                    index++;
                } else quoted = false;
            } else field += character;
            continue;
        }
        if (character === '"') quoted = true;
        else if (character === ',') {
            row.push(field);
            field = '';
        } else if (character === '\n' || character === '\r') {
            if (character === '\r' && text[index + 1] === '\n') index++;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else field += character;
    }
    if (field !== '' || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}

/** The value of one page's answer: JSON, text or CSV records by the endpoint's `answer` */
export function pageValue(endpoint: Endpoint, answer: HttpAnswer): unknown {
    if (answer.status < 200 || answer.status >= 300) throw new CallRefused(`The API answered ${answer.status}.`);
    const kind = endpoint.answer ?? 'json';
    if (kind === 'text' || kind === 'media') return answer.body;
    if (kind === 'csv') {
        const rows = csvRows(answer.body).filter((row) => row.some((cell) => cell !== ''));
        const head = rows[0] ?? [];
        return rows.slice(1).map((row) => Object.fromEntries(head.map((name, index) => [name, row[index] ?? ''])));
    }
    if (/json/i.test(answer.contentType) || /^\s*[[{]/.test(answer.body)) {
        try {
            return answer.body.trim() === '' ? null : JSON.parse(answer.body);
        } catch {
            throw new CallRefused('The API answered JSON that does not parse.');
        }
    }
    return answer.body;
}

/** The records of one page's value: at the endpoint's `records` path (a CSV answer is its records) */
export function pageRecords(endpoint: Endpoint, value: unknown): unknown[] {
    const at = endpoint.answer === 'csv' && (endpoint.records ?? '') === '' ? value : valueAt(value, endpoint.records);
    if (!Array.isArray(at)) throw new CallRefused(`The answer has no list at "${endpoint.records ?? ''}".`);
    return at;
}

/** Whether an endpoint answers records: it names where they are, reads pages or answers CSV (never a media answer) */
export const answersRecords = (endpoint: Endpoint): boolean => endpoint.answer !== 'media' && ((endpoint.records ?? '') !== '' || endpoint.answer === 'csv' || endpoint.pages !== undefined);

/**
 * The answer as the effect gives it, from the pages read: the records of every page (at the endpoint's path, each
 * mapped by its `map`) with their total, or the first page's whole value
 */
export function answerOf(endpoint: Endpoint, answers: HttpAnswer | readonly HttpAnswer[]): LogicEffectAnswer {
    const pages = Array.isArray(answers) ? (answers as readonly HttpAnswer[]) : [answers as HttpAnswer];
    if (!answersRecords(endpoint)) {
        // A value: mapped as one record, or as records when it is a list and the endpoint maps them
        const value = pageValue(endpoint, pages[0] as HttpAnswer);
        if (endpoint.map !== undefined && Array.isArray(value)) {
            const records = value.map((item) => mapRecord(endpoint.map, item));
            return { first: 0, records: records as never, total: records.length };
        }
        return { value: mapRecord(endpoint.map, value) as never };
    }
    const records = pages.flatMap((answer) => pageRecords(endpoint, pageValue(endpoint, answer))).map((item) => mapRecord(endpoint.map, item));
    return { first: 0, records: records as never, total: records.length };
}

/** A media answer's bytes kept in the workspace's media store: their media record, which names them by hash */
export async function keptMedia(endpoint: Endpoint, answer: HttpAnswer, media: MediaStore | undefined): Promise<Record<string, unknown>> {
    if (answer.status < 200 || answer.status >= 300) throw new CallRefused(`The API answered ${answer.status}.`);
    if (media === undefined) throw new CallRefused('This node cannot keep an answer as a file.');
    const kept = await media.keep(endpoint.name, answer.bytes ?? new TextEncoder().encode(answer.body));
    if (kept.kind !== 'kept') throw new CallRefused(`The answer was not kept: ${kept.kind}.`);
    return kept.record;
}

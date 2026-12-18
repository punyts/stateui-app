import { isObject } from '../resolve/merge.js';
import { EdgeFailure } from '../route/edge.js';
import type { LogicEdgeAnswer, LogicEffect, LogicEffectAnswer } from './types.js';

/** The reason a failed answer gives: its body's `message` or `error` text, else its status */
function failureReason(answer: LogicEdgeAnswer): string {
    const body = answer.value;
    if (isObject(body)) {
        for (const key of ['message', 'error']) {
            const text = body[key];
            if (typeof text === 'string' && text !== '') return text;
        }
    }
    return `the route answered ${answer.status}`;
}

/**
 * The effect answer of a route's answer. A status outside 200–299 throws an `EdgeFailure` with the body's `message` or
 * `error` text and the status. An effect with `records` or `window` takes a body `{ first?, records, total? }` as
 * records; any other body is the answer's `value`
 */
export function edgeAnswer(effect: Pick<LogicEffect, 'records' | 'window'>, answer: LogicEdgeAnswer): LogicEffectAnswer {
    if (!Number.isInteger(answer.status) || answer.status < 200 || answer.status > 299) throw new EdgeFailure(failureReason(answer), answer.status, answer.value);
    const body = answer.value;
    if ((effect.records !== undefined || effect.window !== undefined) && isObject(body) && Array.isArray(body['records'])) {
        return {
            records: body['records'],
            ...(typeof body['first'] === 'number' ? { first: body['first'] } : {}),
            ...(typeof body['total'] === 'number' ? { total: body['total'] } : {})
        };
    }
    return body === undefined ? {} : { value: body };
}

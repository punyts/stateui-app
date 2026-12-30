import { isObject } from '../resolve/merge.js';
import type { JsonValue } from '../types.js';
import { NOTICE_MAX_TO } from './types.js';
import type { LogicBadge, LogicNotice } from './types.js';

/** The keys a `notice` value may hold */
export const NOTICE_KEYS = ['to', 'title', 'body', 'screen', 'state'] as const;
/** The keys a `badge` value may hold */
export const BADGE_KEYS = ['to', 'count'] as const;

const TITLE_MAX = 200;
const BODY_MAX = 2000;
const STATE_MAX = 4000;
const PARTY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SCREEN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** The largest count a badge shows; more is shown as this */
export const BADGE_MAX = 9999;

/** Why a `notice` or `badge` value as written cannot work (keys it lacks or does not take), or undefined */
export function noticeShapeProblem(command: 'notice' | 'badge', value: JsonValue | undefined): string | undefined {
    if (!isObject(value)) return `"${command}" takes an object as its value`;
    const keys: readonly string[] = command === 'notice' ? NOTICE_KEYS : BADGE_KEYS;
    const unknown = Object.keys(value).find((key) => !keys.includes(key));
    if (unknown !== undefined) return `"${unknown}" is not a key of a ${command}; it takes ${keys.join(', ')}`;
    if (command === 'notice') {
        if (!Object.hasOwn(value, 'to')) return 'a notice needs "to": the party, or a list of parties, of the members it is for';
        if (!Object.hasOwn(value, 'title')) return 'a notice needs "title"';
        if (Object.hasOwn(value, 'state') && !isObject(value['state'])) return '"state" is a map of state paths to the values written when the notice is opened';
    } else if (!Object.hasOwn(value, 'count')) return 'a badge needs "count"';
    return undefined;
}

/** The notice a resolved `notice` value gives, or the reason it is not one */
export function readNotice(value: JsonValue): LogicNotice | string {
    const problem = noticeShapeProblem('notice', value);
    if (problem !== undefined) return problem;
    const given = value as Record<string, JsonValue>;
    const list = Array.isArray(given['to']) ? given['to'] : [given['to']];
    const to = [...new Set(list.filter((party): party is string => typeof party === 'string' && party !== ''))];
    if (list.some((party) => typeof party !== 'string' || !PARTY.test(party))) return '"to" must be a party id or a list of them, never an address';
    if (to.length === 0) return '"to" holds no party';
    if (to.length > NOTICE_MAX_TO) return `a notice is for at most ${NOTICE_MAX_TO} parties`;
    const title = given['title'];
    if (typeof title !== 'string' || title.trim() === '') return '"title" must be a text';
    if (title.length > TITLE_MAX) return `"title" is longer than ${TITLE_MAX} characters`;
    const notice: LogicNotice = { to, title };
    const body = given['body'];
    if (body !== undefined && body !== null) {
        if (typeof body !== 'string') return '"body" must be a text';
        if (body.length > BODY_MAX) return `"body" is longer than ${BODY_MAX} characters`;
        if (body !== '') notice.body = body;
    }
    const screen = given['screen'];
    if (screen !== undefined && screen !== null) {
        if (typeof screen !== 'string' || !SCREEN.test(screen)) return '"screen" must be the name of a screen of the app';
        notice.screen = screen;
    }
    const state = given['state'];
    if (state !== undefined && state !== null) {
        if (!isObject(state)) return '"state" is a map of state paths to the values written when the notice is opened';
        const bad = Object.keys(state).find((path) => !path.startsWith('$.app.') && path !== '$.app');
        if (bad !== undefined) return `"state" writes ${bad}; a notice opens the app with values under $.app only`;
        if (JSON.stringify(state).length > STATE_MAX) return `"state" is larger than ${STATE_MAX} characters`;
        notice.state = state;
    }
    return notice;
}

/** The badge a resolved `badge` value gives, or the reason it is not one */
export function readBadge(value: JsonValue): LogicBadge | string {
    const problem = noticeShapeProblem('badge', value);
    if (problem !== undefined) return problem;
    const given = value as Record<string, JsonValue>;
    const count = typeof given['count'] === 'string' && given['count'].trim() !== '' ? Number(given['count']) : given['count'];
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return '"count" must be a number from 0';
    const badge: LogicBadge = { count: Math.min(Math.floor(count), BADGE_MAX) };
    const to = given['to'];
    if (to !== undefined && to !== null) {
        if (typeof to !== 'string' || !PARTY.test(to)) return '"to" must be a party id, never an address';
        badge.to = to;
    }
    return badge;
}

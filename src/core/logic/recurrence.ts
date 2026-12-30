import { isObject } from '../resolve/merge.js';
import type { JsonObject, JsonValue } from '../types.js';

/*
 * Recurrence rules (RFC 5545 RRULE) as expression functions, for calendars and schedules. A rule recurs by day or
 * longer (DAILY, WEEKLY, MONTHLY, YEARLY) with INTERVAL, COUNT, UNTIL, BYDAY (with ordinals in a month or year),
 * BYMONTHDAY, BYMONTH, BYSETPOS and WKST. Occurrences keep the time of day and the offset the start was written with:
 * the rule runs on the calendar the start was written in, as `dateOf` reads it, never through a time zone, so an
 * occurrence across a daylight-saving change keeps the start's offset rather than the zone's. A bound (`after`, `from`,
 * `to`, UNTIL) written with an offset or `Z` is compared as an instant with a start written with one; a bound or start
 * without one is read on the start's clock. Pure, DOM-free and Node-free
 */

/** The most occurrences one call returns */
export const MAX_OCCURRENCES = 1000;

/** The most periods (days, weeks, months or years) one call steps through, so a rule that never matches ends */
export const MAX_RECURRENCE_PERIODS = 50_000;

const DAY_MS = 86_400_000;
const MINUTES_PER_DAY = 1440;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
type Frequency = (typeof FREQUENCIES)[number];

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const BASIC_UNTIL = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/;

/** A moment as the rule reads it: the day (days since 1970-01-01) and the minutes into it, on the calendar it was written in */
interface Moment {
    readonly day: number;
    readonly minutes: number;
    /** Whether a time of day was written */
    readonly timed: boolean;
    /** The offset from UTC in minutes, when one was written (`Z` is 0) */
    readonly offset?: number;
}

function dayOf(year: number, month: number, day: number): number | undefined {
    const time = Date.UTC(year, month - 1, day);
    const back = new Date(time);
    if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return undefined;
    return time / DAY_MS;
}

function moment(found: RegExpExecArray | null): Moment | undefined {
    if (!found) return undefined;
    const day = dayOf(Number(found[1]), Number(found[2]), Number(found[3]));
    if (day === undefined) return undefined;
    const timed = found[4] !== undefined;
    const minutes = timed ? Number(found[4]) * 60 + Number(found[5]) + Number(found[6] ?? 0) / 60 : 0;
    const zone = found[7];
    if (zone === undefined) return { day, minutes, timed };
    const offset = zone === 'Z' ? 0 : (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
    return { day, minutes, timed, offset };
}

function readMoment(value: unknown): Moment | undefined {
    return typeof value === 'string' ? moment(ISO.exec(value)) : undefined;
}

/** The instant of a moment in minutes; a date alone is its first minute, or its last as the end of a range */
function instant(at: Moment, end = false): number {
    return at.day * MINUTES_PER_DAY + (at.timed ? at.minutes : end ? MINUTES_PER_DAY - 1e-6 : 0);
}

/** A bound's instant on the start's clock: moved by the difference of offsets when both were written with one */
function seenFrom(at: Moment, start: Moment, end = false): number {
    const base = instant(at, end);
    return at.timed && at.offset !== undefined && start.offset !== undefined ? base - at.offset + start.offset : base;
}

function parts(day: number): { year: number; month: number; date: number; weekday: number } {
    const at = new Date(day * DAY_MS);
    return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, date: at.getUTCDate(), weekday: at.getUTCDay() };
}

function daysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A BYDAY entry: a weekday (0 is Sunday) and, in a month or year, which of them (1 the first, -1 the last) */
interface ByDay {
    readonly weekday: number;
    readonly nth?: number;
}

/** A recurrence rule read from its text */
export interface RecurrenceRule {
    readonly freq: Frequency;
    readonly interval: number;
    readonly count?: number;
    readonly until?: Moment;
    readonly byDay?: readonly ByDay[];
    readonly byMonthDay?: readonly number[];
    readonly byMonth?: readonly number[];
    readonly bySetPos?: readonly number[];
    readonly weekStart: number;
}

function integers(text: string, low: number, high: number, signed: boolean): number[] | undefined {
    const values = text.split(',').map((item) => (/^[+-]?\d+$/.test(item) ? Number(item) : NaN));
    const fits = (value: number): boolean =>
        Number.isInteger(value) && (signed ? value !== 0 && Math.abs(value) >= low && Math.abs(value) <= high : value >= low && value <= high);
    return values.length > 0 && values.every(fits) ? values : undefined;
}

/**
 * Reads a rule (`FREQ=MONTHLY;BYDAY=-1FR`, with or without `RRULE:`); undefined when it is not one this reads: a
 * sub-daily frequency, BYHOUR, BYMINUTE, BYSECOND, BYWEEKNO or BYYEARDAY, COUNT with UNTIL, or a part twice
 */
export function readRecurrence(text: unknown): RecurrenceRule | undefined {
    if (typeof text !== 'string') return undefined;
    const body = text.trim().replace(/^RRULE:/i, '');
    if (body === '') return undefined;
    const seen = new Map<string, string>();
    for (const part of body.split(';')) {
        if (part === '') continue;
        const at = part.indexOf('=');
        if (at <= 0) return undefined;
        const name = part.slice(0, at).toUpperCase();
        if (seen.has(name)) return undefined;
        seen.set(name, part.slice(at + 1).toUpperCase());
    }
    const freq = seen.get('FREQ') as Frequency | undefined;
    if (freq === undefined || !(FREQUENCIES as readonly string[]).includes(freq)) return undefined;
    let interval = 1;
    let count: number | undefined;
    let until: Moment | undefined;
    let byDay: ByDay[] | undefined;
    let byMonthDay: number[] | undefined;
    let byMonth: number[] | undefined;
    let bySetPos: number[] | undefined;
    let weekStart = 1;
    for (const [name, value] of seen) {
        switch (name) {
            case 'FREQ':
                break;
            case 'INTERVAL': {
                const found = integers(value, 1, 10_000, false);
                if (found?.length !== 1) return undefined;
                interval = found[0] as number;
                break;
            }
            case 'COUNT': {
                const found = integers(value, 1, 1_000_000, false);
                if (found?.length !== 1) return undefined;
                count = found[0] as number;
                break;
            }
            case 'UNTIL':
                until = moment(BASIC_UNTIL.exec(value)) ?? moment(ISO.exec(value));
                if (until === undefined) return undefined;
                break;
            case 'BYDAY': {
                const days: ByDay[] = [];
                for (const item of value.split(',')) {
                    const found = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item);
                    if (!found) return undefined;
                    const weekday = WEEKDAYS.indexOf(found[2] as (typeof WEEKDAYS)[number]);
                    if (found[1] === undefined) {
                        days.push({ weekday });
                        continue;
                    }
                    const nth = Number(found[1]);
                    if (nth === 0 || Math.abs(nth) > 53) return undefined;
                    days.push({ weekday, nth });
                }
                byDay = days;
                break;
            }
            case 'BYMONTHDAY':
                byMonthDay = integers(value, 1, 31, true);
                if (byMonthDay === undefined) return undefined;
                break;
            case 'BYMONTH':
                byMonth = integers(value, 1, 12, false);
                if (byMonth === undefined) return undefined;
                break;
            case 'BYSETPOS':
                bySetPos = integers(value, 1, 366, true);
                if (bySetPos === undefined) return undefined;
                break;
            case 'WKST':
                weekStart = WEEKDAYS.indexOf(value as (typeof WEEKDAYS)[number]);
                if (weekStart < 0) return undefined;
                break;
            default:
                return undefined;
        }
    }
    if (count !== undefined && until !== undefined) return undefined;
    // An ordinal weekday belongs to a month or a year
    if (byDay?.some((day) => day.nth !== undefined) && (freq === 'DAILY' || freq === 'WEEKLY' || (freq === 'YEARLY' && byMonth === undefined && byMonthDay !== undefined))) return undefined;
    return {
        freq,
        interval,
        weekStart,
        ...(count !== undefined && { count }),
        ...(until !== undefined && { until }),
        ...(byDay !== undefined && { byDay }),
        ...(byMonthDay !== undefined && { byMonthDay }),
        ...(byMonth !== undefined && { byMonth }),
        ...(bySetPos !== undefined && { bySetPos })
    };
}

/** The days of a span (first to last) whose weekday is one of `byDay`; an ordinal picks the nth of that weekday in the span */
function weekdaysIn(first: number, last: number, byDay: readonly ByDay[]): number[] {
    const days = new Set<number>();
    for (const entry of byDay) {
        const matching: number[] = [];
        const offset = (entry.weekday - parts(first).weekday + 7) % 7;
        for (let day = first + offset; day <= last; day += 7) matching.push(day);
        if (entry.nth === undefined) for (const day of matching) days.add(day);
        else {
            const picked = entry.nth > 0 ? matching[entry.nth - 1] : matching[matching.length + entry.nth];
            if (picked !== undefined) days.add(picked);
        }
    }
    return [...days];
}

function monthDays(year: number, month: number, byMonthDay: readonly number[]): number[] {
    const length = daysInMonth(year, month);
    const first = dayOf(year, month, 1) as number;
    return byMonthDay.map((value) => (value > 0 ? value : length + value + 1)).filter((value) => value >= 1 && value <= length).map((value) => first + value - 1);
}

/** The candidate days of one month for a monthly rule, or a yearly one with BYMONTH or BYMONTHDAY */
function inMonth(rule: RecurrenceRule, year: number, month: number, start: ReturnType<typeof parts>): number[] {
    const first = dayOf(year, month, 1) as number;
    const last = first + daysInMonth(year, month) - 1;
    if (rule.byMonthDay !== undefined) {
        const days = monthDays(year, month, rule.byMonthDay);
        if (rule.byDay === undefined) return days;
        const weekdays = new Set(rule.byDay.map((day) => day.weekday));
        return days.filter((day) => weekdays.has(parts(day).weekday));
    }
    if (rule.byDay !== undefined) return weekdaysIn(first, last, rule.byDay);
    const day = dayOf(year, month, start.date);
    return day === undefined ? [] : [day];
}

/** The candidate days of one period, the nth since the start's, in order and before BYSETPOS */
function candidates(rule: RecurrenceRule, start: number, period: number): number[] {
    const origin = parts(start);
    const months = rule.byMonth === undefined ? undefined : new Set(rule.byMonth);
    let days: number[];
    switch (rule.freq) {
        case 'DAILY': {
            const day = start + period * rule.interval;
            const at = parts(day);
            const keep =
                (months === undefined || months.has(at.month)) &&
                (rule.byMonthDay === undefined || monthDays(at.year, at.month, rule.byMonthDay).includes(day)) &&
                (rule.byDay === undefined || rule.byDay.some((entry) => entry.weekday === at.weekday));
            days = keep ? [day] : [];
            break;
        }
        case 'WEEKLY': {
            const weekFirst = start - ((origin.weekday - rule.weekStart + 7) % 7) + period * rule.interval * 7;
            days = rule.byDay === undefined ? [weekFirst + ((origin.weekday - rule.weekStart + 7) % 7)] : weekdaysIn(weekFirst, weekFirst + 6, rule.byDay);
            if (months !== undefined) days = days.filter((day) => months.has(parts(day).month));
            break;
        }
        case 'MONTHLY': {
            const index = origin.year * 12 + origin.month - 1 + period * rule.interval;
            const year = Math.floor(index / 12);
            const month = (index % 12) + 1;
            days = months === undefined || months.has(month) ? inMonth(rule, year, month, origin) : [];
            break;
        }
        case 'YEARLY': {
            const year = origin.year + period * rule.interval;
            if (rule.byMonth !== undefined) days = rule.byMonth.flatMap((month) => inMonth(rule, year, month, origin));
            else if (rule.byMonthDay !== undefined) days = Array.from({ length: 12 }, (_, index) => inMonth(rule, year, index + 1, origin)).flat();
            else if (rule.byDay !== undefined) days = weekdaysIn(dayOf(year, 1, 1) as number, (dayOf(year, 12, 31) as number), rule.byDay);
            else {
                const day = dayOf(year, origin.month, origin.date);
                days = day === undefined ? [] : [day];
            }
            break;
        }
    }
    days.sort((a, b) => a - b);
    if (rule.bySetPos === undefined) return days;
    const picked = rule.bySetPos.map((position) => (position > 0 ? days[position - 1] : days[days.length + position])).filter((day): day is number => day !== undefined);
    return [...new Set(picked)].sort((a, b) => a - b);
}

/** How many periods lie wholly before `day`, so a rule without COUNT can start stepping near it */
function periodsBefore(rule: RecurrenceRule, start: number, day: number): number {
    if (day <= start) return 0;
    const from = parts(start);
    const to = parts(day);
    const span =
        rule.freq === 'DAILY' ? day - start
        : rule.freq === 'WEEKLY' ? Math.floor((day - start) / 7)
        : rule.freq === 'MONTHLY' ? (to.year - from.year) * 12 + to.month - from.month
        : to.year - from.year;
    return Math.max(0, Math.floor(span / rule.interval) - 1);
}

/**
 * The occurrences of a rule from `start`, as days, in order: those on or after `from` (a day), up to `last` (an instant)
 * and at most `limit`. COUNT counts from the start, so a rule with COUNT steps from its first period
 */
function expand(rule: RecurrenceRule, start: Moment, from: number, last: number, limit: number): number[] {
    const found: number[] = [];
    const until = rule.until === undefined ? Infinity : seenFrom(rule.until, start, true);
    let counted = 0;
    const first = rule.count === undefined ? periodsBefore(rule, start.day, from) : 0;
    for (let period = first; period < first + MAX_RECURRENCE_PERIODS; period += 1) {
        const days = candidates(rule, start.day, period);
        for (const day of days) {
            if (day < start.day) continue;
            const at = day * MINUTES_PER_DAY + start.minutes;
            if (at > until || at > last) return found;
            counted += 1;
            if (day >= from) {
                found.push(day);
                if (found.length >= limit) return found;
            }
            if (rule.count !== undefined && counted >= rule.count) return found;
        }
        // Past the end with no candidates left: periods only move forward
        if (days.length === 0 && periodStart(rule, start.day, period) * MINUTES_PER_DAY > Math.min(until, last)) return found;
    }
    return found;
}

/** The first day of a period, for knowing when stepping can stop */
function periodStart(rule: RecurrenceRule, start: number, period: number): number {
    const origin = parts(start);
    switch (rule.freq) {
        case 'DAILY':
            return start + period * rule.interval;
        case 'WEEKLY':
            return start - 7 + period * rule.interval * 7;
        case 'MONTHLY': {
            const index = origin.year * 12 + origin.month - 1 + period * rule.interval;
            return dayOf(Math.floor(index / 12), (index % 12) + 1, 1) as number;
        }
        case 'YEARLY':
            return dayOf(origin.year + period * rule.interval, 1, 1) as number;
    }
}

/** An occurrence written as the start was: its date, then the start's time and offset */
function written(start: string, day: number): string {
    return new Date(day * DAY_MS).toISOString().slice(0, 10) + start.slice(10);
}

/** The rule's first occurrence later than `after` (a date is its first minute), written as `start` is; null when there is none or an argument is not one */
export function nextOccurrence(rule: unknown, start: unknown, after: unknown): string | null {
    const read = readRecurrence(rule);
    const from = readMoment(start);
    const past = readMoment(after);
    if (read === undefined || from === undefined || past === undefined || typeof start !== 'string') return null;
    const threshold = seenFrom(past, from);
    const pastDay = Math.floor(threshold / MINUTES_PER_DAY);
    const day = expand(read, from, pastDay, Infinity, 2).find((found) => found * MINUTES_PER_DAY + from.minutes > threshold);
    if (day !== undefined) return written(start, day);
    // Both candidates fell on the day of `after` and not after it: look on from the next day
    const later = expand(read, from, pastDay + 1, Infinity, 1)[0];
    return later === undefined ? null : written(start, later);
}

/**
 * The rule's occurrences from the date of `from` to the end of `to`, written as `start` is, in order and at most `limit`
 * (default and most `MAX_OCCURRENCES`); null when an argument is not one
 */
export function occurrences(rule: unknown, start: unknown, from: unknown, to: unknown, limit?: unknown): string[] | null {
    const read = readRecurrence(rule);
    const first = readMoment(start);
    const low = readMoment(from);
    const high = readMoment(to);
    if (read === undefined || first === undefined || low === undefined || high === undefined || typeof start !== 'string') return null;
    const most = typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 ? Math.min(limit, MAX_OCCURRENCES) : MAX_OCCURRENCES;
    return expand(read, first, Math.floor(seenFrom(low, first) / MINUTES_PER_DAY), seenFrom(high, first, true), most).map((day) => written(start, day));
}

/**
 * A records map with each recurring record (one whose `ruleField`, default `recurrence`, holds a rule) replaced by its
 * occurrences from `from` to `to`: each a copy of the record with its start moved to the occurrence and its end (if
 * any) by as much, under the key `<key>~<date>`, with `occurrenceOf` naming the record. Records without a rule stay
 * as they are; a record whose rule or start does not read is left out. For a calendar's records, from its `range`
 */
export function recurrences(records: unknown, from: unknown, to: unknown, startField: unknown = 'start', ruleField: unknown = 'recurrence', endField: unknown = 'end'): JsonObject | null {
    const low = readMoment(from);
    const high = readMoment(to);
    if (!isObject(records as JsonValue) || low === undefined || high === undefined) return null;
    const startName = typeof startField === 'string' ? startField : 'start';
    const ruleName = typeof ruleField === 'string' ? ruleField : 'recurrence';
    const endName = typeof endField === 'string' ? endField : 'end';
    const out: JsonObject = {};
    let total = 0;
    for (const [key, record] of Object.entries(records as JsonObject)) {
        if (!isObject(record) || record[ruleName] === undefined || record[ruleName] === null || record[ruleName] === '') {
            out[key] = record;
            continue;
        }
        const start = record[startName];
        const rule = readRecurrence(record[ruleName]);
        const first = readMoment(start);
        if (rule === undefined || first === undefined || typeof start !== 'string') continue;
        const end = record[endName];
        const endAt = readMoment(end);
        const shift = endAt === undefined || typeof end !== 'string' ? undefined : endAt.day - first.day;
        for (const day of expand(rule, first, Math.floor(seenFrom(low, first) / MINUTES_PER_DAY), seenFrom(high, first, true), MAX_OCCURRENCES - total)) {
            const date = written(start, day);
            out[`${key}~${date.slice(0, 10)}`] = {
                ...record,
                [startName]: date,
                ...(shift !== undefined && { [endName]: written(end as string, day + shift) }),
                occurrenceOf: key
            };
            total += 1;
        }
        if (total >= MAX_OCCURRENCES) break;
    }
    return out;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const UNITS: Record<Frequency, [string, string]> = { DAILY: ['Daily', 'day'], WEEKLY: ['Weekly', 'week'], MONTHLY: ['Monthly', 'month'], YEARLY: ['Yearly', 'year'] };

function ordinal(n: number): string {
    const words = ['first', 'second', 'third', 'fourth', 'fifth'];
    if (n === -1) return 'last';
    if (n < 0) return `${ordinal(-n)} to last`;
    if (n <= words.length) return words[n - 1] as string;
    const tens = n % 100;
    const suffix = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
    return `${n}${suffix}`;
}

function list(items: readonly string[]): string {
    return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`;
}

function dayList(byDay: readonly ByDay[]): string {
    const plain = byDay.every((day) => day.nth === undefined);
    const weekdays = new Set(byDay.map((day) => day.weekday));
    if (plain && byDay.length === 5 && [1, 2, 3, 4, 5].every((day) => weekdays.has(day))) return 'weekdays';
    if (plain && byDay.length === 7) return 'every day';
    return list(byDay.map((day) => (day.nth === undefined ? DAY_NAMES[day.weekday] as string : `the ${ordinal(day.nth)} ${DAY_NAMES[day.weekday] as string}`)));
}

/**
 * The rule in plain English: "Every 2 weeks on Monday and Wednesday, 10 times", "Monthly on the last Friday until
 * 2027-06-30". English only: an app shows it in another language through its own texts. Null when the rule does not read
 */
export function recurrenceText(rule: unknown): string | null {
    const read = readRecurrence(rule);
    if (read === undefined) return null;
    const [single, unit] = UNITS[read.freq];
    let text = read.interval === 1 ? single : `Every ${read.interval} ${unit}s`;
    const pieces: string[] = [];
    if (read.bySetPos !== undefined && read.byDay !== undefined && read.byDay.every((day) => day.nth === undefined)) {
        pieces.push(`on the ${list(read.bySetPos.map(ordinal))} of ${dayList(read.byDay)}`);
    } else {
        if (read.byDay !== undefined) pieces.push(`on ${dayList(read.byDay)}`);
        if (read.byMonthDay !== undefined) {
            const days = read.byMonthDay.map((day) => (day === -1 ? 'the last day' : day < 0 ? `the ${ordinal(-day)} to last day` : `${day}`));
            const plain = read.byMonthDay.every((day) => day > 0);
            pieces.push(plain ? `on day ${list(days)}` : `on ${list(days.map((day) => (/^\d/.test(day) ? `day ${day}` : day)))}`);
        }
        if (read.bySetPos !== undefined) pieces.push(`(the ${list(read.bySetPos.map(ordinal))} of each ${unit})`);
    }
    if (read.byMonth !== undefined) pieces.push(`in ${list(read.byMonth.map((month) => MONTH_NAMES[month - 1] as string))}`);
    if (pieces.length > 0) text += ` ${pieces.join(' ')}`;
    if (read.count !== undefined) text += read.count === 1 ? ', once' : `, ${read.count} times`;
    if (read.until !== undefined) text += ` until ${new Date(read.until.day * DAY_MS).toISOString().slice(0, 10)}`;
    return text;
}

/** The recurrence functions of logic expressions, by name */
export const RECURRENCE_FUNCTIONS: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
    nextOccurrence,
    occurrences,
    recurrences,
    recurrenceText
};

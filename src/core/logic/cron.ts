/**
 * Cron expressions for the `every` trigger: five fields, minute (0–59), hour (0–23), day of the month (1–31), month
 * (1–12) and day of the week (0–6, Sunday 0; 7 is Sunday too), in UTC. A field is `*`, a number, a range `a-b`, a step
 * `*\/n` or `a-b/n`, or a comma list of those. When both day fields are restricted, a day matching either one runs, as
 * in Vixie cron; a day field that starts with `*` (`*\/2` too) is not restricted, and both must match
 */
export interface Cron {
    readonly minutes: ReadonlySet<number>;
    readonly hours: ReadonlySet<number>;
    readonly days: ReadonlySet<number>;
    readonly months: ReadonlySet<number>;
    readonly weekdays: ReadonlySet<number>;
    /** Whether the day of the month and the day of the week are each restricted (not starting with `*`) */
    readonly daysRestricted: boolean;
    readonly weekdaysRestricted: boolean;
}

const FIELDS: readonly { name: string; min: number; max: number }[] = [
    { name: 'minute', min: 0, max: 59 },
    { name: 'hour', min: 0, max: 23 },
    { name: 'day of the month', min: 1, max: 31 },
    { name: 'month', min: 1, max: 12 },
    { name: 'day of the week', min: 0, max: 7 }
];

/** The longest a next run is looked for: past it an expression (Feb 30) never runs */
const SEARCH_DAYS = 366 * 5;

function field(text: string, min: number, max: number, name: string): Set<number> | string {
    const values = new Set<number>();
    for (const part of text.split(',')) {
        const match = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part);
        if (!match) return `the ${name} field is not *, a number, a range or a step`;
        const step = match[4] === undefined ? 1 : Number(match[4]);
        let from = min;
        let to = max;
        if (match[1] !== '*') {
            from = Number(match[2]);
            to = match[3] === undefined ? (match[4] === undefined ? from : max) : Number(match[3]);
        }
        if (from < min || to > max || from > to || step < 1) return `the ${name} field is outside ${min}–${max}`;
        for (let value = from; value <= to; value += step) values.add(value);
    }
    return values;
}

/** Reads a cron expression; the reason it is not one, as text, otherwise */
export function parseCron(text: string): Cron | string {
    const parts = text.trim().split(/\s+/);
    if (parts.length !== 5) return 'a cron expression has five fields: minute, hour, day of the month, month and day of the week';
    const sets: Set<number>[] = [];
    for (const [index, part] of parts.entries()) {
        const spec = FIELDS[index] as (typeof FIELDS)[number];
        const values = field(part, spec.min, spec.max, spec.name);
        if (typeof values === 'string') return values;
        sets.push(values);
    }
    const weekdays = sets[4] as Set<number>;
    if (weekdays.has(7)) weekdays.add(0);
    return {
        minutes: sets[0] as Set<number>,
        hours: sets[1] as Set<number>,
        days: sets[2] as Set<number>,
        months: sets[3] as Set<number>,
        weekdays,
        // as Vixie cron: a day field that starts with * (*, */2) is unrestricted, and the other alone decides
        daysRestricted: !(parts[2] as string).startsWith('*'),
        weekdaysRestricted: !(parts[4] as string).startsWith('*')
    };
}

function dayMatches(cron: Cron, date: Date): boolean {
    if (!cron.months.has(date.getUTCMonth() + 1)) return false;
    const day = cron.days.has(date.getUTCDate());
    const weekday = cron.weekdays.has(date.getUTCDay());
    if (cron.daysRestricted && cron.weekdaysRestricted) return day || weekday;
    return day && weekday;
}

/** The first time after `after` (epoch ms) the expression runs, in epoch ms at a whole minute; undefined when it never does */
export function nextCron(cron: Cron, after: number): number | undefined {
    const date = new Date(Math.floor(after / 60_000) * 60_000 + 60_000);
    const limit = after + SEARCH_DAYS * 86_400_000;
    while (date.getTime() <= limit) {
        if (!dayMatches(cron, date)) {
            date.setUTCHours(0, 0, 0, 0);
            date.setUTCDate(date.getUTCDate() + 1);
            continue;
        }
        if (!cron.hours.has(date.getUTCHours())) {
            date.setUTCMinutes(0);
            date.setUTCHours(date.getUTCHours() + 1);
            continue;
        }
        if (!cron.minutes.has(date.getUTCMinutes())) {
            date.setUTCMinutes(date.getUTCMinutes() + 1);
            continue;
        }
        return date.getTime();
    }
    return undefined;
}

/** The next run of a cron expression after `after`, or undefined when the text is not one or it never runs */
export function nextCronText(text: string, after: number): number | undefined {
    const cron = parseCron(text);
    return typeof cron === 'string' ? undefined : nextCron(cron, after);
}

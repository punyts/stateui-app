import { describe, expect, it } from 'vitest';
import { LOGIC_FUNCTION_NAMES } from '../logicVocabulary.js';
import { nextOccurrence, occurrences, readRecurrence, recurrenceText, recurrences } from './recurrence.js';
import { evaluate } from './values.js';

describe('recurrence', () => {
    it('should expand a weekly rule on several weekdays with a count', () => {
        // Act
        const found = occurrences('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5', '2026-01-05T09:30:00', '2026-01-01', '2026-12-31');

        // Assert
        expect(found).toEqual(['2026-01-05T09:30:00', '2026-01-07T09:30:00', '2026-01-12T09:30:00', '2026-01-14T09:30:00', '2026-01-19T09:30:00']);
    });

    it('should count from the start when the range begins later', () => {
        // Act
        const found = occurrences('RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4', '2026-03-01', '2026-03-04', '2026-03-31');

        // Assert
        expect(found).toEqual(['2026-03-05', '2026-03-07']);
    });

    it('should pick ordinal weekdays, negative month days and set positions in a month', () => {
        // Act
        const lastFriday = occurrences('FREQ=MONTHLY;BYDAY=-1FR', '2026-01-01', '2026-01-01', '2026-03-31');
        const secondTuesday = occurrences('FREQ=MONTHLY;BYDAY=2TU;UNTIL=20260301', '2026-01-01', '2026-01-01', '2026-12-31');
        const lastDay = occurrences('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-01-31', '2026-01-01', '2026-04-30');
        const lastWeekday = occurrences('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', '2026-01-01', '2026-01-01', '2026-02-28');

        // Assert
        expect(lastFriday).toEqual(['2026-01-30', '2026-02-27', '2026-03-27']);
        expect(secondTuesday).toEqual(['2026-01-13', '2026-02-10']);
        expect(lastDay).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
        expect(lastWeekday).toEqual(['2026-01-30', '2026-02-27']);
    });

    it('should skip a month without the start day and recur yearly on a leap day only in leap years', () => {
        // Act
        const thirtyFirst = occurrences('FREQ=MONTHLY', '2026-01-31', '2026-01-01', '2026-05-31');
        const leap = occurrences('FREQ=YEARLY', '2024-02-29', '2024-01-01', '2032-12-31');
        const thanksgiving = occurrences('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', '2026-11-26', '2026-01-01', '2027-12-31');

        // Assert
        expect(thirtyFirst).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
        expect(leap).toEqual(['2024-02-29', '2028-02-29', '2032-02-29']);
        expect(thanksgiving).toEqual(['2026-11-26', '2027-11-25']);
    });

    it('should give the next occurrence after a date or a date-time, and null past the end', () => {
        // Act, Assert
        expect(nextOccurrence('FREQ=WEEKLY;BYDAY=FR', '2026-01-02T17:00:00Z', '2030-06-01')).toBe('2030-06-07T17:00:00Z');
        expect(nextOccurrence('FREQ=DAILY', '2026-01-01T09:00', '2026-01-05T08:00')).toBe('2026-01-05T09:00');
        expect(nextOccurrence('FREQ=DAILY', '2026-01-01T09:00', '2026-01-05T09:00')).toBe('2026-01-06T09:00');
        expect(nextOccurrence('FREQ=DAILY;COUNT=3', '2026-01-01', '2026-01-03')).toBeNull();
    });

    it('should refuse rules it does not read', () => {
        // Act, Assert
        for (const rule of ['FREQ=HOURLY', 'FREQ=DAILY;BYHOUR=9', 'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=DAILY;COUNT=2;UNTIL=20260101', 'BYDAY=MO', 'FREQ=DAILY;FREQ=DAILY', 42]) {
            expect(readRecurrence(rule)).toBeUndefined();
        }
        expect(occurrences('FREQ=DAILY', 'not a date', '2026-01-01', '2026-01-02')).toBeNull();
    });

    it('should describe a rule in plain words', () => {
        // Act, Assert
        expect(recurrenceText('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10')).toBe('Every 2 weeks on Monday and Wednesday, 10 times');
        expect(recurrenceText('FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270630T000000Z')).toBe('Monthly on the last Friday until 2027-06-30');
        expect(recurrenceText('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1')).toBe('Monthly on the last of weekdays');
        expect(recurrenceText('FREQ=YEARLY;BYMONTH=1,7;BYMONTHDAY=1')).toBe('Yearly on day 1 in January and July');
        expect(recurrenceText('FREQ=SECONDLY')).toBeNull();
    });

    it('should replace recurring records by their occurrences in a range, keeping their length, for a calendar', () => {
        // Arrange
        const records = {
            standup: { title: 'Standup', start: '2026-01-05T09:00', end: '2026-01-05T09:15', recurrence: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR' },
            trip: { title: 'Trip', start: '2026-01-07', end: '2026-01-09', recurrence: 'FREQ=WEEKLY;COUNT=2' },
            once: { title: 'Review', start: '2026-01-08T14:00' }
        };

        // Act
        const shown = recurrences(records, '2026-01-07', '2026-01-08');

        // Assert
        expect(shown).toEqual({
            'standup~2026-01-07': { ...records.standup, start: '2026-01-07T09:00', end: '2026-01-07T09:15', occurrenceOf: 'standup' },
            'standup~2026-01-08': { ...records.standup, start: '2026-01-08T09:00', end: '2026-01-08T09:15', occurrenceOf: 'standup' },
            'trip~2026-01-07': { ...records.trip, occurrenceOf: 'trip' },
            once: records.once
        });
    });

    it('should be callable from a logic expression by name', () => {
        // Arrange
        const scope = { read: (path: string) => (path === '$.data.rule' ? 'FREQ=WEEKLY' : undefined), captures: {} };

        // Act
        const next = evaluate("nextOccurrence($.data.rule, '2026-01-01', '2026-01-01')", scope);

        // Assert
        expect(next).toBe('2026-01-08');
        expect(LOGIC_FUNCTION_NAMES).toEqual(expect.arrayContaining(['nextOccurrence', 'occurrences', 'recurrences', 'recurrenceText']));
    });

    it('should compare bounds written with an offset as instants against a start written with one', () => {
        // Arrange
        const start = '2027-01-01T09:00:00+05:00';

        // Act
        const next = nextOccurrence('FREQ=DAILY', start, '2027-01-03T05:00:00Z');
        const untilKept = occurrences('FREQ=DAILY;UNTIL=20270103T040000Z', start, '2027-01-01', '2027-01-10');
        const untilCut = occurrences('FREQ=DAILY;UNTIL=20270103T035900Z', start, '2027-01-01', '2027-01-10');
        const floating = nextOccurrence('FREQ=DAILY', '2027-01-01T09:00:00', '2027-01-03T05:00:00Z');

        // Assert
        expect(next).toBe('2027-01-04T09:00:00+05:00');
        expect(untilKept).toEqual(['2027-01-01T09:00:00+05:00', '2027-01-02T09:00:00+05:00', '2027-01-03T09:00:00+05:00']);
        expect(untilCut).toEqual(['2027-01-01T09:00:00+05:00', '2027-01-02T09:00:00+05:00']);
        expect(floating).toBe('2027-01-03T09:00:00');
    });
});

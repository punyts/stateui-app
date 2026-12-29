import { describe, expect, it } from 'vitest';
import type { JsonObject, JsonValue } from '../types.js';
import { MAX_ANCESTORS, MAX_CRITICAL_PATH_TASKS, MAX_MATCHES_INPUT, MAX_MATCHES_PATTERN, addDays, ancestors, at, checkDigits, countWhere, criticalPath, dateOf, daysBetween, matches, sumWhere } from './hostFunctions.js';
import { LOGIC_FUNCTION_NAMES, LogicError, evaluate } from './values.js';

const STATE: JsonObject = {
    data: {
        roles: {
            r1: { player: 'p1', role: 'lead', open: true },
            r2: { player: 'p1', role: 'lead', open: false },
            r3: { player: 'p2', role: 'lead', open: true }
        },
        places: { earth: { label: 'Earth' }, europe: { parent: 'earth' }, france: { parent: 'europe' }, paris: { parent: 'france' } },
        flow: { open: ['review', 'closed'], review: ['closed'] },
        doi: '10.1000/xyz123',
        lines: {
            l1: { order: 'o1', amount: 10.5, open: true },
            l2: { order: 'o1', amount: 4, open: false },
            l3: { order: 'o2', amount: 7, open: true },
            l4: { order: 'o1', amount: 'n/a', open: true }
        },
        prices: { mug: { cost: 4 } }
    }
};

function read(path: string): JsonValue | undefined {
    let current: JsonValue | undefined = STATE;
    for (const step of path.slice(2).split('.')) {
        if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined;
        current = current[step];
    }
    return current;
}

describe('host functions of logic expressions', () => {
    it('should find a part in a text, letter case aside and with no pattern', () => {
        // Arrange
        const scope = { read, captures: {} };

        // Act
        const found = evaluate(`contains('Wireless Earbuds (Pro)', 'EARBUDS (p')`, scope);
        const missing = evaluate(`contains('Wireless Earbuds', 'speaker')`, scope);
        const empty = evaluate(`contains('Wireless Earbuds', '')`, scope);
        const notText = evaluate(`contains(42, '4')`, scope);

        // Assert
        expect([found, missing, empty, notText]).toEqual([true, false, true, false]);
    });

    it('should test a text against a pattern as a boolean in an expression', () => {
        // Arrange
        const scope = { read, captures: {} };

        // Act
        // a backslash of the pattern is doubled inside the quoted text of the expression
        const doi = evaluate(String.raw`matches($.data.doi, '^10\\.\\d{4,9}/\\S+$')`, scope);
        const email = evaluate(String.raw`matches('not an email', '^[^@\\s]+@[^@\\s]+$')`, scope);

        // Assert
        expect(doi).toBe(true);
        expect(email).toBe(false);
    });

    it('should refuse a pattern that is too long, does not compile or nests a quantifier, and not match a text that is not one', () => {
        // Act and Assert
        expect(() => matches('aaa', '(a+)+$')).toThrow(/backtrack without end/);
        expect(() => matches('aaa', '(')).toThrow(/does not compile/);
        expect(() => matches('aaa', 'a'.repeat(MAX_MATCHES_PATTERN + 1))).toThrow(/over 4000 characters/);
        expect(matches('|a3999|', `\\|(${Array.from({ length: 600 }, (_, i) => `a${i + 3400}`).join('|')})\\|`)).toBe(true);
        expect(() => evaluate(`matches('a', '(a*)*')`, { read, captures: {} })).toThrow(LogicError);
        expect(matches(42, '^4')).toBe(false);
        expect(matches('a'.repeat(MAX_MATCHES_INPUT + 1), '^a')).toBe(false);
        expect(matches('a'.repeat(MAX_MATCHES_INPUT), '^a')).toBe(true);
    });

    it.each([
        ['^(a|a)*$', 'a'.repeat(28) + '!'],
        ['^(?:a|a)*$', 'a'.repeat(28) + '!'],
        ['^a*a*a*a*b', 'a'.repeat(1000)],
        ['(.*a){12}', 'a'.repeat(1000)],
        ['(a+){3}', 'a'.repeat(1000) + '!'],
        ['^(a?){20}a{20}$', 'a'.repeat(20)],
        ['^a*a*b', 'a'.repeat(1000)],
        ['^.*a.*a.*b$', 'a'.repeat(1000)]
    ])('should refuse the backtracking pattern %s quickly', (pattern, text) => {
        // Arrange
        const started = performance.now();

        // Act and Assert
        expect(() => matches(text, pattern)).toThrow(/backtrack without end/);
        expect(performance.now() - started).toBeLessThan(500);
    });

    it.each([
        ['^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$', 'ada@example.org'],
        ['^10\\.[0-9]{4,9}/\\S+$', '10.1000/xyz123'],
        ['^\\d+(?:\\.\\d{1,2})?$', '12.50'],
        ['^[A-Z]{3}-\\d{4}$', 'ABC-1234'],
        ['^(?:jpg|png|gif)$', 'png'],
        ['^\\+?\\d{1,3}[ -]?\\(?\\d{3}\\)?[ -]?\\d{3}[ -]?\\d{4}$', '+1 (555) 123-4567'],
        ['^\\p{Lu}\\p{Ll}+$', 'Émile']
    ])('should still run the ordinary pattern %s', (pattern, text) => {
        // Act
        const started = performance.now();
        const matched = matches(text, pattern);
        const failed = matches(text + ' !' + 'a.'.repeat(450) + '@', pattern);

        // Assert
        expect(matched).toBe(true);
        expect(failed).toBe(false);
        expect(performance.now() - started).toBeLessThan(500);
    });

    it('should count only the own fields of a record', () => {
        // Arrange
        const items = [{ a: 1 }, Object.create({ a: 1 }) as JsonObject];

        // Act
        const counted = countWhere(items, { a: 1 });
        const inherited = countWhere([{}], { constructor: Object });

        // Assert
        expect(counted).toBe(1);
        expect(inherited).toBe(0);
    });

    it('should count the records that hold every field of where', () => {
        // Arrange
        const scope = { read, captures: {} };

        // Act
        const open = evaluate(`countWhere($.data.roles, { player: 'p1', role: 'lead', open: true })`, scope);
        const lead = evaluate(`countWhere($.data.roles, { role: 'lead' })`, scope);

        // Assert
        expect(open).toBe(1);
        expect(lead).toBe(3);
        expect(countWhere([{ a: 1 }, 'x', { a: 1, b: 2 }], { a: 1 })).toBe(2);
        expect(() => countWhere(STATE, {})).toThrow(/one or more field values/);
    });

    it('should sum a field over the records that hold every field of where', () => {
        // Arrange
        const scope = { read, captures: {} };

        // Act
        const order = evaluate(`sumWhere($.data.lines, 'amount', { order: 'o1' })`, scope);
        const openOrder = evaluate(`sumWhere($.data.lines, 'amount', { order: 'o1', open: true })`, scope);

        // Assert
        expect(order).toBe(14.5);
        expect(openOrder).toBe(10.5);
        expect(() => sumWhere(STATE, 'amount', {})).toThrow(/one or more field values/);
        expect(() => sumWhere(STATE, 1, { a: 1 })).toThrow(/field as a string/);
    });

    it('should add days to a date, count the days between two and take the date of a date-time as written', () => {
        // Arrange
        const scope = { read, captures: {} };

        // Act
        const results = [
            evaluate(`addDays('2026-12-30', 3)`, scope),
            evaluate(`addDays('2026-03-01T08:00:00+01:00', -1)`, scope),
            evaluate(`daysBetween('2026-11-30', '2027-01-01')`, scope),
            evaluate(`daysBetween('2026-12-01T23:30:00-05:00', '2026-12-01')`, scope),
            evaluate(`dateOf('2026-12-01T23:30:00-05:00')`, scope),
            evaluate(`daysBetween('2026-11-30', '2026-12-01') > 0`, scope)
        ];

        // Assert
        expect(results).toEqual(['2027-01-02', '2026-02-28', 32, 0, '2026-12-01', true]);
        expect([addDays('2026-02-30', 1), addDays('2026-02-01', 1.5), daysBetween('soon', '2026-01-01'), dateOf(5)]).toEqual([null, null, null, null]);
    });

    it('should read a field of what a function returns', () => {
        // Arrange
        const scope = { read, captures: {} };

        // Act
        const cost = evaluate(`at($.data.prices, 'mug').cost * 3`, scope);

        // Assert
        expect(cost).toBe(12);
    });

    it('should read a value at a key, so an object param can be indexed by a value', () => {
        // Arrange
        const scope = { read, captures: {}, trigger: 'closed', previous: 'review' };

        // Act
        const allowed = evaluate('$trigger isin at($.data.flow, $previous)', scope);
        const literal = evaluate(`at({"open": ["review", "closed"]}, 'open')`, scope);

        // Assert
        expect(allowed).toBe(true);
        expect(literal).toEqual(['review', 'closed']);
        expect(at(['a', 'b'], 1)).toBe('b');
        expect(at({ a: 1 }, 'constructor')).toBeNull();
        expect(at('text', 0)).toBeNull();
    });

    it('should list the ancestors of a tree record nearest first, and stop at a cycle', () => {
        // Arrange
        const cycle = { a: { parent: 'b' }, b: { parent: 'a' } };
        const long: JsonObject = {};
        for (let index = 0; index <= MAX_ANCESTORS + 1; index += 1) long[`n${index}`] = { up: `n${index + 1}` };

        // Act
        const paris = evaluate(`ancestors($.data.places, 'paris')`, { read, captures: {} });

        // Assert
        expect(paris).toEqual(['france', 'europe', 'earth']);
        expect(ancestors(cycle, 'a')).toEqual(['b']);
        expect(ancestors(STATE['data'], 'nowhere')).toEqual([]);
        expect(ancestors(long, 'n0', 'up')).toHaveLength(MAX_ANCESTORS);
    });

    it.each([
        ['gtin', '4006381333931', true],
        ['gtin', '4006381333932', false],
        ['gtin', '96385074', true],
        ['gtin', '036000291452', true],
        ['isbn', '978-0-306-40615-7', true],
        ['isbn', '0-306-40615-2', true],
        ['isbn', '080442957X', true],
        ['isbn', '0-306-40615-3', false],
        ['iban', 'GB82 WEST 1234 5698 7654 32', true],
        ['iban', 'GB82 WEST 1234 5698 7654 33', false],
        ['iban', 'de89370400440532013000', true],
        ['iban', 'GB02WEST12345698765417', true],
        ['iban', 'GB99WEST12345698765417', false],
        ['gtin', 4006381333931, true],
        ['luhn', 45391488034364670, false],
        ['luhn', '4539 1488 0343 6467', true],
        ['luhn', '4539 1488 0343 6468', false]
    ])('should check the %s check digits of %s as %s', (scheme, code, valid) => {
        // Act and Assert
        expect(checkDigits(code, scheme)).toBe(valid);
    });

    it('should refuse an unknown scheme and be false for a code of the wrong form', () => {
        // Act and Assert
        expect(() => checkDigits('123', 'crc')).toThrow(/gtin, isbn, iban, luhn/);
        expect(checkDigits(null, 'gtin')).toBe(false);
        expect(checkDigits('12345', 'gtin')).toBe(false);
    });

    it('should name the host functions among the functions a logic expression may call', () => {
        // Assert
        expect(LOGIC_FUNCTION_NAMES).toEqual(expect.arrayContaining(['matches', 'countWhere', 'at', 'ancestors', 'criticalPath', 'checkDigits']));
    });
});

describe('criticalPath', () => {
    const DIAMOND: JsonObject = {
        design: { duration: 2 },
        build: { duration: 5 },
        write: { duration: 3 },
        ship: { duration: 1 }
    };
    // `from` waits for `to`
    const EDGES: JsonObject = {
        d1: { from: 'build', to: 'design' },
        d2: { from: 'write', to: 'design' },
        d3: { from: 'ship', to: 'build' },
        d4: { from: 'ship', to: 'write' }
    };

    it('should answer the longest chain of a diamond, first to last', () => {
        // Act
        const path = criticalPath(DIAMOND, 'duration', EDGES);

        // Assert
        expect(path).toEqual(['design', 'build', 'ship']);
    });

    it('should break a tie by key order and count a missing duration as 0', () => {
        // Arrange
        const tasks: JsonObject = { design: { duration: 2 }, build: { duration: 3 }, write: { duration: 3 }, ship: {} };

        // Act
        const path = criticalPath(tasks, 'duration', EDGES);

        // Assert
        expect(path).toEqual(['design', 'build', 'ship']);
    });

    it('should leave out dependencies that are not finish-to-start or name no task', () => {
        // Arrange
        const edges: JsonObject = { ...EDGES, d5: { from: 'ship', to: 'nowhere' }, d6: { from: 'write', to: 'ship', kind: 'startToStart' } };

        // Act
        const path = criticalPath(DIAMOND, 'duration', edges);

        // Assert
        expect(path).toEqual(['design', 'build', 'ship']);
    });

    it('should answer an empty list on a cycle, on arguments that are not maps and above the task limit', () => {
        // Arrange
        const cycle: JsonObject = { ...EDGES, d5: { from: 'design', to: 'ship' } };
        const many = Object.fromEntries(Array.from({ length: MAX_CRITICAL_PATH_TASKS + 1 }, (_, index) => [`t${index}`, { duration: 1 }]));

        // Act
        const paths = [criticalPath(DIAMOND, 'duration', cycle), criticalPath([], 'duration', EDGES), criticalPath(DIAMOND, 'duration', null), criticalPath(DIAMOND, 3, EDGES), criticalPath(many, 'duration', {})];

        // Assert
        expect(paths).toEqual([[], [], [], [], []]);
    });

    it('should plan only the tasks that hold the fields of where', () => {
        // Arrange
        const tasks: JsonObject = { ...DIAMOND, build: { duration: 5, project: 'other' } };
        const marked = Object.fromEntries(Object.entries(tasks).map(([key, task]) =>
            [key, { project: 'web', ...(task as JsonObject) }]));

        // Act
        const path = criticalPath(marked, 'duration', EDGES, { project: 'web' });

        // Assert
        expect(path).toEqual(['design', 'write', 'ship']);
    });

    it('should be callable from a logic expression', () => {
        // Arrange
        const data: Record<string, JsonValue> = { tasks: DIAMOND, dependencies: EDGES };
        const scope = { read: (path: string) => data[path.slice('$.data.'.length)], captures: {} };

        // Act
        const path = evaluate("criticalPath($.data.tasks, 'duration', $.data.dependencies)", scope);

        // Assert
        expect(path).toEqual(['design', 'build', 'ship']);
    });
});

describe('math and the clock in logic expressions', () => {
    const scope = { read, captures: {} };

    it('should take and give angles in degrees, and give null for a square root of a negative number or what is not a number', () => {
        // Arrange
        const expressions = ['sin(90)', 'cos(180)', 'atan2(1, 1)', 'sqrt(16)', 'sqrt(-1)', "sin('x')", 'sin(null)'];

        // Act
        const results = expressions.map((expression) => evaluate(expression, scope) as number | null);

        // Assert
        expect(results[0]).toBeCloseTo(1);
        expect(results[1]).toBeCloseTo(-1);
        expect(results[2]).toBeCloseTo(45);
        expect(results.slice(3)).toEqual([4, null, null, null]);
    });

    it('should read nowMs as whole milliseconds since the epoch, from the Performance API', () => {
        // Arrange
        const before = Date.now();

        // Act
        const now = evaluate('nowMs()', scope) as number;

        // Assert
        expect(Number.isInteger(now)).toBe(true);
        expect(Math.abs(now - before)).toBeLessThan(1000);
        expect(LOGIC_FUNCTION_NAMES).toEqual(expect.arrayContaining(['sin', 'cos', 'atan2', 'sqrt', 'nowMs']));
    });
});

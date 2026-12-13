import { MAX_PATTERN_LENGTH } from './types.js';

/** A quantifier: the least and most repeats, `Infinity` for no upper bound */
interface Quantifier {
    min: number;
    max: number;
}

/** One item of a sequence: a character atom, a group or a zero-width assertion, with its quantifier */
type Item =
    | { kind: 'char'; source: string; quantifier?: Quantifier }
    | { kind: 'group'; alternatives: Item[][]; look: boolean; quantifier?: Quantifier }
    | { kind: 'assert'; quantifier?: Quantifier };

/** The most unbounded quantifiers a pattern may hold */
export const MAX_UNBOUNDED_QUANTIFIERS = 3;

/** The most branch points (groups with alternatives, optional groups that hold alternatives or quantifiers) a pattern may hold */
export const MAX_BRANCH_POINTS = 8;

/** A bounded quantifier whose span (`max - min`) is over this counts as unbounded */
const UNBOUNDED_SPAN = 32;

/** Characters an atom's set is sampled on: Latin-1, some letters of other scripts, spaces and a symbol */
const SAMPLES: string[] = [
    ...Array.from({ length: 256 }, (_, code) => String.fromCodePoint(code)),
    ...[0x100, 0x3b1, 0x416, 0x5d0, 0x627, 0x928, 0x3042, 0x4e00, 0xac00, 0x2028, 0x3000, 0xfeff, 0x1f600].map((code) => String.fromCodePoint(code))
];

class Unsafe extends Error {}

/** Reads a pattern written for the `u` flag into sequences of items; the pattern has already compiled */
class Reader {
    private index = 0;

    constructor(private readonly pattern: string) {}

    read(): Item[][] {
        const alternatives = this.alternatives();
        if (this.index < this.pattern.length) throw new Unsafe();
        return alternatives;
    }

    private alternatives(): Item[][] {
        const alternatives: Item[][] = [[]];
        while (this.index < this.pattern.length) {
            const char = this.pattern[this.index] as string;
            if (char === ')') break;
            if (char === '|') {
                this.index += 1;
                alternatives.push([]);
                continue;
            }
            const item = this.item();
            const quantifier = this.quantifier();
            if (quantifier !== undefined) item.quantifier = quantifier;
            (alternatives[alternatives.length - 1] as Item[]).push(item);
        }
        return alternatives;
    }

    private item(): Item {
        const pattern = this.pattern;
        const start = this.index;
        const char = pattern[start] as string;
        if (char === '^' || char === '$') {
            this.index += 1;
            return { kind: 'assert' };
        }
        if (char === '(') {
            let look = false;
            this.index += 1;
            if (pattern.startsWith('?:', this.index)) this.index += 2;
            else if (pattern.startsWith('?=', this.index) || pattern.startsWith('?!', this.index)) {
                this.index += 2;
                look = true;
            } else if (pattern.startsWith('?<=', this.index) || pattern.startsWith('?<!', this.index)) {
                this.index += 3;
                look = true;
            } else if (pattern.startsWith('?<', this.index)) this.index = pattern.indexOf('>', this.index) + 1;
            const alternatives = this.alternatives();
            if (pattern[this.index] !== ')') throw new Unsafe();
            this.index += 1;
            return { kind: 'group', alternatives, look };
        }
        if (char === '[') {
            this.index += 1;
            while (this.index < pattern.length && pattern[this.index] !== ']') this.index += pattern[this.index] === '\\' ? 2 : 1;
            this.index += 1;
            return { kind: 'char', source: pattern.slice(start, this.index) };
        }
        if (char === '\\') return this.escape();
        const codePoint = pattern.codePointAt(start) as number;
        this.index += codePoint > 0xffff ? 2 : 1;
        return { kind: 'char', source: pattern.slice(start, this.index) };
    }

    private escape(): Item {
        const pattern = this.pattern;
        const start = this.index;
        const next = pattern[start + 1] ?? '';
        this.index += 2;
        if (next === 'b' || next === 'B') return { kind: 'assert' };
        if ((next === 'p' || next === 'P' || next === 'u') && pattern[this.index] === '{') this.index = pattern.indexOf('}', this.index) + 1;
        else if (next === 'u') this.index += 4;
        else if (next === 'x') this.index += 2;
        else if (next === 'c') this.index += 1;
        else if (next === 'k') this.index = pattern.indexOf('>', this.index) + 1;
        else if (/[1-9]/.test(next)) while (/\d/.test(pattern[this.index] ?? '')) this.index += 1;
        return { kind: 'char', source: pattern.slice(start, this.index) };
    }

    private quantifier(): Quantifier | undefined {
        const pattern = this.pattern;
        const char = pattern[this.index];
        let quantifier: Quantifier | undefined;
        if (char === '*') quantifier = { min: 0, max: Infinity };
        else if (char === '+') quantifier = { min: 1, max: Infinity };
        else if (char === '?') quantifier = { min: 0, max: 1 };
        if (quantifier !== undefined) this.index += 1;
        else if (char === '{') {
            const found = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(this.index));
            if (found === null) throw new Unsafe();
            const min = Number(found[1]);
            const max = found[2] === undefined ? min : found[3] === '' ? Infinity : Number(found[3]);
            quantifier = { min, max };
            this.index += found[0].length;
        }
        if (quantifier !== undefined && pattern[this.index] === '?') this.index += 1;
        return quantifier;
    }
}

function isUnbounded(quantifier: Quantifier | undefined): boolean {
    return quantifier !== undefined && quantifier.max - quantifier.min > UNBOUNDED_SPAN;
}

function holdsQuantifier(alternatives: Item[][]): boolean {
    return alternatives.some((items) => items.some((item) => item.quantifier !== undefined || (item.kind === 'group' && holdsQuantifier(item.alternatives))));
}

function holdsAlternatives(alternatives: Item[][]): boolean {
    return alternatives.length > 1 || alternatives.some((items) => items.some((item) => item.kind === 'group' && holdsAlternatives(item.alternatives)));
}

const charSets = new Map<string, boolean[]>();

/** Which samples an atom matches; an atom that does not compile on its own (a back-reference) matches them all */
function charSet(source: string): boolean[] {
    let set = charSets.get(source);
    if (set === undefined) {
        try {
            const expression = new RegExp(`^(?:${source})$`, 'u');
            set = SAMPLES.map((sample) => expression.test(sample));
        } catch {
            set = SAMPLES.map(() => true);
        }
        if (charSets.size > 1000) charSets.clear();
        charSets.set(source, set);
    }
    return set;
}

function union(target: boolean[], items: Item[][]): boolean[] {
    for (const sequence of items) {
        for (const item of sequence) {
            if (item.kind === 'char') charSet(item.source).forEach((hit, index) => (target[index] = target[index] === true || hit));
            else if (item.kind === 'group') union(target, item.alternatives);
        }
    }
    return target;
}

function overlap(a: boolean[], b: boolean[]): boolean {
    return a.some((hit, index) => hit && b[index] === true);
}

/** An item of a flattened sequence as the overlap check sees it */
interface Step {
    /** The characters it can repeat over */
    set: boolean[];
    /** The characters it can start with */
    first: boolean[];
    unbounded: boolean;
    /** A group whose inner quantifiers make it span: it counts toward a chain, never as adjacent */
    opaque: boolean;
    mandatory: boolean;
}

/**
 * The characters a group can start with: the first atoms of each alternative up to a mandatory one. An alternative
 * that can match nothing makes it any character
 */
function firstSet(alternatives: Item[][]): boolean[] {
    const first = SAMPLES.map(() => false);
    for (const items of alternatives) {
        let closed = false;
        for (const item of items) {
            if (item.kind === 'assert' || (item.kind === 'group' && item.look)) continue;
            const set = item.kind === 'char' ? charSet(item.source) : firstSet(item.alternatives);
            set.forEach((hit, index) => (first[index] = first[index] === true || hit));
            if ((item.quantifier?.min ?? 1) > 0) {
                closed = true;
                break;
            }
        }
        if (!closed) return SAMPLES.map(() => true);
    }
    return first;
}

/**
 * True for a repeated group that starts each round with a separator its quantified atoms cannot take, as in
 * `(-[a-z]+)*` or `(?:/[a-z0-9-]+)*`: one alternative of character atoms, the first one mandatory and unquantified
 * (or repeated a fixed number of times). Where a round starts is then never in doubt, so it does not backtrack
 */
function separatorLed(alternatives: Item[][]): boolean {
    if (alternatives.length !== 1) return false;
    const [separator, ...rest] = alternatives[0] as Item[];
    if (separator === undefined || separator.kind !== 'char') return false;
    if (separator.quantifier !== undefined && (separator.quantifier.min === 0 || separator.quantifier.min !== separator.quantifier.max)) return false;
    const set = charSet(separator.source);
    return rest.every((item) => item.kind === 'char' && (item.quantifier === undefined || !overlap(set, charSet(item.source))));
}

/** Lays a sequence out flat: a plain group (no quantifier, one alternative) is opened in place */
function flatten(items: Item[], steps: Step[], inner: Item[][][]): void {
    for (const item of items) {
        if (item.kind === 'assert') continue;
        if (item.kind === 'char') {
            steps.push({ set: charSet(item.source), first: charSet(item.source), unbounded: isUnbounded(item.quantifier), opaque: false, mandatory: (item.quantifier?.min ?? 1) > 0 });
            continue;
        }
        if (item.look) {
            inner.push(item.alternatives);
            continue;
        }
        if (item.quantifier === undefined && item.alternatives.length === 1) {
            flatten(item.alternatives[0] as Item[], steps, inner);
            continue;
        }
        inner.push(item.alternatives);
        const set = union(SAMPLES.map(() => false), item.alternatives);
        const spans = holdsUnbounded(item.alternatives);
        steps.push({ set, first: firstSet(item.alternatives), unbounded: isUnbounded(item.quantifier) || spans, opaque: !isUnbounded(item.quantifier), mandatory: (item.quantifier?.min ?? 1) > 0 });
    }
}

function holdsUnbounded(alternatives: Item[][]): boolean {
    return alternatives.some((items) => items.some((item) => isUnbounded(item.quantifier) || (item.kind === 'group' && holdsUnbounded(item.alternatives))));
}

/**
 * Refuses a sequence where two unbounded items over overlapping characters sit side by side (`a*a*`), or where three
 * unbounded items form a chain in which each can take what lies before the next (`.*a.*a.*`): both backtrack in
 * polynomial time of a high degree
 */
function checkSequence(items: Item[]): void {
    const steps: Step[] = [];
    const inner: Item[][][] = [];
    flatten(items, steps, inner);
    const open: { step: Step; degree: number; adjacent: boolean }[] = [];
    for (const step of steps) {
        if (step.unbounded) {
            let degree = 1;
            for (const previous of open) {
                if (!overlap(previous.step.set, step.first)) continue;
                if (previous.adjacent && !previous.step.opaque && !step.opaque) throw new Unsafe();
                degree = Math.max(degree, previous.degree + 1);
            }
            if (degree >= 3) throw new Unsafe();
            for (let index = open.length - 1; index >= 0; index -= 1) {
                const previous = open[index] as (typeof open)[number];
                previous.adjacent = false;
                if (step.mandatory && !overlap(previous.step.set, step.first)) open.splice(index, 1);
            }
            open.push({ step, degree, adjacent: true });
            continue;
        }
        if (!step.mandatory) continue;
        for (let index = open.length - 1; index >= 0; index -= 1) {
            const previous = open[index] as (typeof open)[number];
            if (overlap(previous.step.set, step.first)) previous.adjacent = false;
            else open.splice(index, 1);
        }
    }
    for (const alternatives of inner) for (const sequence of alternatives) checkSequence(sequence);
}

interface Counts {
    unbounded: number;
    branches: number;
}

/** Refuses a repeated group that holds alternatives or a quantifier, and counts unbounded quantifiers and branch points */
function checkGroups(alternatives: Item[][], counts: Counts): void {
    if (alternatives.length > 1) counts.branches += 1;
    for (const items of alternatives) {
        for (const item of items) {
            if (isUnbounded(item.quantifier)) counts.unbounded += 1;
            if (item.kind !== 'group') continue;
            const complex = holdsAlternatives(item.alternatives) || holdsQuantifier(item.alternatives);
            if (item.quantifier !== undefined && item.quantifier.max > 1 && complex && !separatorLed(item.alternatives)) throw new Unsafe();
            if (item.quantifier !== undefined && complex) counts.branches += 1;
            checkGroups(item.alternatives, counts);
        }
    }
}

/**
 * True when a regular expression is within `maxLength` characters, compiles with the `u` flag and is safe to run
 * against untrusted text: no repeated group that holds alternatives or a quantifier (`(a|a)*`, `(a+){3}`, `(.*a){12}`,
 * `(a?)*`), at most `MAX_UNBOUNDED_QUANTIFIERS` unbounded quantifiers (a bounded one spanning over 32 repeats counts),
 * no unbounded quantifiers side by side over overlapping characters (`a*a*`), no chain of three that can each take
 * the text between them (`.*a.*a.*`) and at most `MAX_BRANCH_POINTS` branch points. An optional group (`(\.\d+)?`)
 * may hold a quantifier, since it runs at most once
 */
export function isSafePattern(pattern: string, maxLength: number = MAX_PATTERN_LENGTH): boolean {
    if (pattern.length > maxLength) return false;
    try {
        new RegExp(pattern, 'u');
    } catch {
        return false;
    }
    try {
        const alternatives = new Reader(pattern).read();
        const counts: Counts = { unbounded: 0, branches: 0 };
        checkGroups(alternatives, counts);
        if (counts.unbounded > MAX_UNBOUNDED_QUANTIFIERS || counts.branches > MAX_BRANCH_POINTS) return false;
        for (const sequence of alternatives) checkSequence(sequence);
        return true;
    } catch (error) {
        if (error instanceof Unsafe) return false;
        throw error;
    }
}

const compiled = new Map<string, RegExp>();

/** How many compiled patterns `compileSafePattern` keeps */
const MAX_CACHED_PATTERNS = 256;

/**
 * A regular expression an author wrote, compiled with the `u` flag when `isSafePattern` holds for it within
 * `maxLength` characters (`MAX_PATTERN_LENGTH` by default); undefined otherwise. Compiled patterns are cached
 */
export function compileSafePattern(pattern: string, maxLength: number = MAX_PATTERN_LENGTH): RegExp | undefined {
    if (pattern.length > maxLength) return undefined;
    let expression = compiled.get(pattern);
    if (expression !== undefined) return expression;
    if (!isSafePattern(pattern, maxLength)) return undefined;
    expression = new RegExp(pattern, 'u');
    if (compiled.size >= MAX_CACHED_PATTERNS) compiled.clear();
    compiled.set(pattern, expression);
    return expression;
}

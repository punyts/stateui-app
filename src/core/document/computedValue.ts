/**
 * "Shows a computed value" in the inspector's Link chooser: a part's Text shows a count, a sum, the smallest or the
 * largest value of a dataset's field, or an expression. A computed value is not a link, because its path would not
 * exist in the definition: the part gets a name and a rule sets its property (docs/design/magnetic-editor-links-and-
 * presses.md, case 3). The rule's trigger is the dataset, or for an expression the state path all its paths share,
 * and its value is one whole template wrapped in `string()`, since `_text` is a text and a whole template keeps its
 * type.
 *
 * These functions are also the page script's own: `COMPUTED_VALUE_JS` is their text. So each must stay
 * self-contained, using only its arguments and the others of this file by name
 */

/** A field of a model, as `/scope` gives it */
export interface ComputedField {
    readonly name: string;
    readonly type: string;
}

/** A binding of the app's data, as `/scope` gives it */
export interface ComputedDataset {
    readonly path: string;
    readonly name?: string;
    readonly kind: string;
    readonly fields: readonly ComputedField[];
}

/** What a computed value is: a count of a dataset, a sum, the smallest or the largest of a number field of it, or an expression */
export type ComputedKind = 'count' | 'sum' | 'min' | 'max' | 'expression';

/** One choice of the chooser, or a computed value read back: the dataset's binding path and name, and the field it sums */
export interface ComputedChoice {
    readonly kind: ComputedKind;
    readonly into?: string;
    readonly dataset?: string;
    readonly field?: string;
}

/** A rule that sets a property of a node by its name, read back: the property, and what it computes when the editor wrote it (null for a rule of another shape) */
export interface ComputedReadBack {
    readonly property: string;
    readonly choice: ComputedChoice | null;
    readonly expression: string | null;
}

/**
 * Whether a property may show a computed value: a part's Text (`_text`), the text a person reads, also when it may take
 * plural forms (a map beside the string); and a property that takes a text or a number, such as a stat's value, which
 * reads the computed text as the number it is
 */
export function computedTakes(name: string, property: { readonly type?: unknown }): boolean {
    const type = property.type;
    if (Array.isArray(type) && type.includes('string') && type.some((each) => each === 'number' || each === 'integer') && type.every((each) => each === 'string' || each === 'number' || each === 'integer')) return true;
    return name === '_text' && (type === 'string' || (Array.isArray(type) && type.includes('string') && type.every((each) => each === 'string' || each === 'map')));
}

/**
 * The choices for a property that takes a computed value, in the order the chooser lists them: for each dataset of the
 * app (not a binding to a model), its count, then the sum, the smallest and the largest of each number field; last an
 * expression. None when the app has no dataset, and none for a node inside a row template (a list's row, a table
 * column's cell): a rule names a part by its name, which a row template's nodes do not answer to
 */
export function computedChoices(scope: { readonly datasets?: readonly ComputedDataset[]; readonly row?: unknown } | null | undefined): ComputedChoice[] {
    if (scope && scope.row) return [];
    const datasets = ((scope && scope.datasets) || []).filter((each) => each.kind === 'dataset' && /^\$\.data\.[A-Za-z_][\w-]*$/.test(each.path));
    if (datasets.length === 0) return [];
    const choices: ComputedChoice[] = [];
    for (const dataset of datasets) {
        const name = dataset.name || dataset.path.slice('$.data.'.length);
        choices.push({ kind: 'count', into: dataset.path, dataset: name });
        for (const field of dataset.fields) {
            if ((field.type !== 'number' && field.type !== 'integer') || !/^[A-Za-z_][\w-]*$/.test(field.name)) continue;
            for (const kind of ['sum', 'min', 'max'] as const) choices.push({ kind, into: dataset.path, dataset: name, field: field.name });
        }
    }
    choices.push({ kind: 'expression' });
    return choices;
}

/** An expression with each quoted text emptied, so what it quotes is not read as a path, a call or a bracket */
export function expressionBare(expression: string): string {
    return expression.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''");
}

/**
 * The `$.` paths an expression reads, as the expression library reads them: a step is an identifier, so `total-5` is
 * a subtraction, except a dashed screen name right after `$.screens.`, which the logic engine reads as the screen
 */
export function expressionPaths(expression: string): string[] {
    return expressionBare(expression).match(/\$\.(?:screens\.[a-z0-9]+(?:-[a-z0-9]+)+|[A-Za-z_][\w$]*)(?:\.[A-Za-z_$][\w$]*)*/g) || [];
}

/** The names of the functions an expression calls by name (`size(`), once each; a call at a path (`$.functions.x(`) is not one */
export function expressionCalls(expression: string): string[] {
    const names: string[] = [];
    for (const found of expressionBare(expression).matchAll(/(?<![\w$.])([A-Za-z_][\w$]*)\s*\(/g)) {
        if (!names.includes(found[1] as string)) names.push(found[1] as string);
    }
    return names;
}

/** Whether an expression's round and square brackets pair up outside its quoted texts */
export function expressionBalanced(expression: string): boolean {
    const open: string[] = [];
    for (const character of expressionBare(expression)) {
        if (character === '(' || character === '[') open.push(character);
        else if (character === ')' || character === ']') {
            if (open.pop() !== (character === ')' ? '(' : '[')) return false;
        }
    }
    return open.length === 0;
}

/**
 * The state path a rule on an expression listens to: the steps every `$.` path the expression reads shares, at least
 * the root, under `$.data`, `$.app`, `$.screens` or `$.route`. Quoted texts are not read. Null when it reads no path or
 * paths under two roots (no one rule hears both)
 */
export function expressionTrigger(expression: string): string | null {
    const paths = expressionPaths(expression);
    if (paths.length === 0) return null;
    let common = (paths[0] as string).split('.');
    for (const path of paths) {
        const steps = path.split('.');
        let index = 0;
        while (index < common.length && index < steps.length && common[index] === steps[index]) index += 1;
        common = common.slice(0, index);
    }
    if (common.length < 2 || !['data', 'app', 'screens', 'route'].includes(common[1] as string)) return null;
    return common.join('.');
}

/**
 * What the app has that an expression may name: the functions of logic expressions, the paths of its data bindings,
 * and the fields of the records of each binding to a dataset (its model's), by the binding's path
 */
export interface ExpressionKnown {
    readonly functions?: readonly string[];
    readonly data?: readonly string[];
    readonly fields?: Readonly<Record<string, readonly string[]>>;
}

/**
 * The first field an expression names of a dataset's records that its model lacks, given the fields of each binding
 * whose records are known (`fields`, by the binding's path): the step after a record's key in a path
 * (`$.data.books.b1.pagse`), or the quoted field of `sum`, `min`, `max` or `count` of the binding
 * (`sum($.data.books, 'pagse')`). Null when it names none amiss
 */
export function expressionFieldMiss(expression: string, fields: Readonly<Record<string, readonly string[]>>): { readonly path: string; readonly field: string } | null {
    const lacks = (path: string, field: string): boolean => Object.prototype.hasOwnProperty.call(fields, path) && (fields[path] || []).length > 0 && !(fields[path] || []).includes(field);
    for (const path of expressionPaths(expression)) {
        const steps = path.split('.');
        const binding = steps.slice(0, 3).join('.');
        const field = steps[4];
        if (steps[1] === 'data' && field !== undefined && lacks(binding, field)) return { path: binding, field };
    }
    for (const found of expression.matchAll(/(?<![\w$.])(?:sum|min|max|count)\s*\(\s*(\$\.data\.[A-Za-z_][\w-]*)\s*,\s*'([^'\\]*)'/g)) {
        if (lacks(found[1] as string, found[2] as string)) return { path: found[1] as string, field: found[2] as string };
    }
    return null;
}

/**
 * What a typed expression lacks, null when a rule can be made of it: `empty`, `braces` (it may not hold `{{` or `}}`),
 * `brackets` (its brackets do not pair up, which could close the `string()` around it early), `function` (it calls a
 * function `known.functions` lacks), `reads` (no trigger, see expressionTrigger), `data` (it reads `$.data.<name>`
 * where the app binds no data of that name, given `known.data`) or `field` (it names a field of a dataset's records
 * its model lacks, given `known.fields`, see expressionFieldMiss). The page passes what the app has; without it only
 * the text is checked
 */
export function expressionProblem(expression: string, known?: ExpressionKnown): 'empty' | 'braces' | 'brackets' | 'function' | 'reads' | 'data' | 'field' | null {
    const typed = expression.trim();
    if (typed === '') return 'empty';
    if (typed.includes('{{') || typed.includes('}}')) return 'braces';
    if (!expressionBalanced(typed)) return 'brackets';
    const functions = known && known.functions;
    if (functions && expressionCalls(typed).some((name) => !functions.includes(name))) return 'function';
    if (expressionTrigger(typed) === null) return 'reads';
    const data = known && known.data;
    const bound = (path: string): boolean => !path.startsWith('$.data.') || (data || []).some((each) => path === each || path.startsWith(each + '.'));
    if (data && !expressionPaths(typed).every(bound)) return 'data';
    const fields = known && known.fields;
    return fields && expressionFieldMiss(typed, fields) !== null ? 'field' : null;
}

/**
 * The expression a choice computes, inside `string()`; null for an expression with a problem. The smallest and the
 * largest of no number are a dash, so the text does not go blank while the dataset is empty
 */
export function computedFormula(choice: ComputedChoice, expression?: string): string | null {
    if (choice.kind === 'expression') return expression !== undefined && expressionProblem(expression) === null ? expression.trim() : null;
    if (!choice.into) return null;
    if (choice.kind === 'count') return 'size(' + choice.into + ')';
    if (!choice.field) return null;
    const folded = choice.kind + '(' + choice.into + ", '" + choice.field + "')";
    return choice.kind === 'sum' ? folded : 'coalesce(' + folded + ", '-')";
}

/**
 * The rule that shows a choice in a property of the part named `name`: on a change of the dataset (or of the path an
 * expression reads) and once at start (`onLoad`), a `set` of `#<name>.<property>` to the value as text. Null when the
 * choice cannot be made
 */
export function computedRule(name: string, property: string, choice: ComputedChoice, expression?: string): { when: { path: string }; onLoad: true; do: Record<string, unknown>[] } | null {
    const formula = computedFormula(choice, expression);
    if (formula === null) return null;
    const trigger = choice.kind === 'expression' ? expressionTrigger(formula) : (choice.into as string);
    if (trigger === null) return null;
    return { when: { path: trigger }, onLoad: true, do: [{ command: 'set', target: '#' + name + '.' + property, value: '{{ string(' + formula + ') }}' }] };
}

/**
 * The property a rule holds of the part named `name`, and what it computes when it has the shape computedRule writes;
 * undefined when the rule does not hold a property of the part. A rule holds one when it runs on a change of the app's
 * state (its when is only a `$.` path) and does nothing but set properties of the part by its name. A rule that runs
 * on a result, a press or an event, or that does anything else, sets a property once and holds nothing: Save a
 * record's clear rule is one. A held property of any other shape is read back with a null choice: the editor does not
 * rewrite it
 */
export function computedOf(rule: unknown, name: string): ComputedReadBack | undefined {
    const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!plain(rule) || !Array.isArray(rule['do'])) return undefined;
    const keys = (value: Record<string, unknown>, ...wanted: string[]): boolean => Object.keys(value).length === wanted.length && wanted.every((key) => key in value);
    const when = rule['when'];
    if (!plain(when) || !keys(when, 'path') || typeof when['path'] !== 'string' || !when['path'].startsWith('$.')) return undefined;
    const prefix = '#' + name + '.';
    const sets = rule['do'].filter((command): command is Record<string, unknown> => plain(command) && command['command'] === 'set' && typeof command['target'] === 'string' && command['target'].startsWith(prefix) && /^[A-Za-z_][\w-]*$/.test(command['target'].slice(prefix.length)));
    const first = sets[0];
    if (first === undefined || sets.length !== rule['do'].length) return undefined;
    const property = String(first['target']).slice(prefix.length);
    const other: ComputedReadBack = { property, choice: null, expression: null };
    if (!(keys(rule, 'when', 'do') || (keys(rule, 'when', 'onLoad', 'do') && rule['onLoad'] === true)) || rule['do'].length !== 1 || !keys(first, 'command', 'target', 'value') || typeof first['value'] !== 'string') return other;
    const inner = /^\{\{ string\((.*)\) \}\}$/s.exec(first['value']);
    if (!inner) return other;
    const formula = inner[1] as string;
    const trigger = when['path'];
    if (formula === 'size(' + trigger + ')' && /^\$\.data\.[A-Za-z_][\w-]*$/.test(trigger)) return { property, choice: { kind: 'count', into: trigger }, expression: formula };
    const folded = /^(?:(sum)\((\$\.data\.[A-Za-z_][\w-]*), '([A-Za-z_][\w-]*)'\)|coalesce\((min|max)\((\$\.data\.[A-Za-z_][\w-]*), '([A-Za-z_][\w-]*)'\), '-'\))$/.exec(formula);
    const [kind, into, field] = folded ? (folded[1] ? folded.slice(1, 4) : folded.slice(4, 7)) : [];
    if (into === trigger) return { property, choice: { kind: kind as ComputedKind, into: trigger, field: field as string }, expression: formula };
    if (expressionProblem(formula) === null && expressionTrigger(formula) === trigger) return { property, choice: { kind: 'expression' }, expression: formula };
    return other;
}

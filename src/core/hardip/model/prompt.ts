import type { ModelField, ModelPart, PartVersion, ReferencePart } from '../../blueprint/types.js';
import { buildError } from '../../errors/index.js';
import type { BuildError } from '../../errors/index.js';
import { isObject } from '../../resolve/merge.js';
import type { JsonObject, JsonValue } from '../../types.js';
import { VERSION_KEY, versionProblems } from '../../versions/hash.js';
import { describedProblems, modelFields } from '../../models/model.js';

/** How strong a model a prompt asks for; the host maps each to one of its models (no provider names in apps) */
export const PROMPT_MODELS = ['fast', 'balanced', 'strong'] as const;

export type PromptModel = (typeof PROMPT_MODELS)[number];

/**
 * A prompt the server-lane `ask` effect sends to a model: its instructions, the model of the answer (a model part whose
 * fields the answer must fit) and how strong a model it needs. The input comes from the effect's request
 */
export interface PromptPart {
    summary?: string;
    purposes?: string[];
    /** What the model is told to do with the input, in plain words */
    instructions: string;
    /** The model part the answer is a record of; a request may name another */
    answer?: string;
    /** Default `fast` */
    model?: PromptModel;
    '@version'?: PartVersion;
}

const PROMPT_KEYS = ['summary', 'purposes', 'instructions', 'answer', 'model', VERSION_KEY];

/** The most characters a prompt's instructions may have */
export const MAX_PROMPT_INSTRUCTIONS = 20_000;

export interface ReadPromptResult {
    /** Absent when there are errors */
    prompt?: PromptPart;
    errors: BuildError[];
}

function shapeError(path: string, reason: string): BuildError {
    return buildError('SUI-PROMPT-SHAPE', { path, reason });
}

/**
 * Reads a prompt: non-empty `instructions` (at most `MAX_PROMPT_INSTRUCTIONS` characters), an optional `answer` (the
 * name of a model part) and an optional `model` of `PROMPT_MODELS`. Each problem is `SUI-PROMPT-SHAPE` (or
 * `SUI-VERSION-SHAPE`) with its path
 */
export function readPrompt(json: JsonValue): ReadPromptResult {
    if (!isObject(json)) return { errors: [shapeError('$', 'a prompt must be an object { "instructions" }')] };
    const errors: BuildError[] = [];
    for (const key of Object.keys(json)) {
        if (!PROMPT_KEYS.includes(key)) errors.push(shapeError(`$.${key}`, `unknown key "${key}"`));
    }
    errors.push(...describedProblems(json, shapeError));
    const instructions = json['instructions'];
    if (typeof instructions !== 'string' || instructions.trim() === '') errors.push(shapeError('$.instructions', 'needs instructions, a non-empty string'));
    else if (instructions.length > MAX_PROMPT_INSTRUCTIONS) errors.push(shapeError('$.instructions', `must be at most ${MAX_PROMPT_INSTRUCTIONS} characters`));
    const answer = json['answer'];
    if (answer !== undefined && (typeof answer !== 'string' || answer.trim() === '')) errors.push(shapeError('$.answer', 'must be the name of a model'));
    const model = json['model'];
    if (model !== undefined && !(PROMPT_MODELS as readonly unknown[]).includes(model)) errors.push(shapeError('$.model', `must be one of ${PROMPT_MODELS.join(', ')}`));
    errors.push(...versionProblems(json, 'prompts'));
    if (errors.length > 0) return { errors };
    return { prompt: json as unknown as PromptPart, errors: [] };
}

/** The codes of a reference set, for an enum; undefined when the set is not known */
function codesOf(name: string | undefined, references: Readonly<Record<string, ReferencePart>>): string[] | undefined {
    if (name === undefined || !Object.hasOwn(references, name)) return undefined;
    return Object.keys(references[name]?.values ?? {});
}

/** The JSON schema of one field's value, or the reason the field cannot be answered */
function fieldSchema(field: ModelField, references: Readonly<Record<string, ReferencePart>>): JsonObject | string {
    const described = (schema: JsonObject): JsonObject => (field.description !== undefined ? { ...schema, description: field.description } : field.label !== undefined ? { ...schema, description: field.label } : schema);
    switch (field.type) {
        case 'string':
        case 'url':
        case 'reference':
            return described({ type: 'string' });
        case 'number':
            return described({ type: 'number' });
        case 'integer':
            return described({ type: 'integer' });
        case 'boolean':
            return described({ type: 'boolean' });
        case 'date':
            return described({ type: 'string', format: 'date' });
        case 'dateTime':
            return described({ type: 'string', format: 'date-time' });
        case 'array':
            return described({ type: 'array', items: { type: 'string' } });
        case 'code': {
            const codes = codesOf(field.reference, references);
            return described(codes === undefined ? { type: 'string' } : { type: 'string', enum: codes });
        }
        case 'quantity': {
            const units = codesOf(field.units, references);
            return described({
                type: 'object',
                properties: { value: { type: 'number' }, unit: units === undefined ? { type: 'string' } : { type: 'string', enum: units } },
                required: ['value', 'unit'],
                additionalProperties: false
            });
        }
        default:
            return `a field of type ${field.type} cannot be answered by a model; use a string, number, integer, boolean, date, dateTime, url, array, code or quantity field`;
    }
}

/**
 * The JSON schema of a record of an answer model (resolved, without subtypes), for a model's structured output: an
 * object of its fields with no others, its required fields (those without a default) required. A code field is one of
 * its set's codes and a quantity's unit one of its unit set's when `references` has the set; an array is a list of
 * strings. Fields of type object or any, composed and sensitive fields cannot be answered: each is a
 * `SUI-PROMPT-SHAPE` error at `$.answer.<field>`
 */
export function answerSchema(model: ModelPart, references: Readonly<Record<string, ReferencePart>> = {}): { readonly schema?: JsonObject; readonly errors: BuildError[] } {
    const errors: BuildError[] = [];
    const properties: JsonObject = {};
    const required: string[] = [];
    if (model.composes !== undefined) return { errors: [shapeError('$.answer', 'a composed model is read only and cannot be an answer')] };
    for (const [name, field] of Object.entries(modelFields(model))) {
        if (field.sensitive === true) {
            errors.push(shapeError(`$.answer.${name}`, 'a sensitive field cannot be answered by a model'));
            continue;
        }
        const schema = fieldSchema(field, references);
        if (typeof schema === 'string') {
            errors.push(shapeError(`$.answer.${name}`, schema));
            continue;
        }
        properties[name] = schema;
        if (field.required === true && field.default === undefined) required.push(name);
    }
    if (errors.length > 0) return { errors };
    return { schema: { type: 'object', properties, required, additionalProperties: false }, errors: [] };
}

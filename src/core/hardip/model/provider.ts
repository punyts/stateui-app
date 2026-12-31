import type { ModelPart, ReferencePart } from '../../blueprint/types.js';
import type { BuildError } from '../../errors/index.js';
import { checkRecord } from '../../models/model.js';
import type { JsonObject, JsonValue } from '../../types.js';
import type { PromptModel } from './prompt.js';

/** The tokens a model call used, as the provider counts them; a provider may report more */
export interface ModelUsage {
    readonly input_tokens: number;
    readonly output_tokens: number;
}

/** One prompt to a model: what to do, with what, and the JSON schema the answer must fit */
export interface ModelPrompt {
    /** The prompt's instructions, never logged */
    readonly instructions: string;
    /** The input the app sent, never logged */
    readonly input: JsonValue;
    /** The JSON schema of the answer (`answerSchema`), for the model's structured output */
    readonly schema: JsonObject;
    /** How strong a model the prompt asks for; the provider's adapter picks its model */
    readonly model: PromptModel;
}

/** A model's answer: its text (JSON when it kept to the schema), the model that answered and what it used, for pricing */
export interface ModelAnswer<Usage extends ModelUsage = ModelUsage> {
    readonly text: string;
    readonly model: string;
    readonly usage: Usage;
}

/**
 * The model primitive's adapter (docs/design/stateui-hard-ip-catalog.md): asks the node's model provider one prompt.
 * It throws `ModelFailed` when the call failed after the provider billed it, with what it used. It holds no policy:
 * the prompt, the budget and the answer's check are the caller's
 */
export interface ModelProvider<Usage extends ModelUsage = ModelUsage> {
    ask(prompt: ModelPrompt, signal: AbortSignal): Promise<ModelAnswer<Usage>>;
}

/** A call the provider billed and that failed or was stopped: its usage is still charged */
export class ModelFailed<Usage extends ModelUsage = ModelUsage> extends Error {
    constructor(
        message: string,
        readonly model: string,
        readonly usage: Usage
    ) {
        super(message);
        this.name = 'ModelFailed';
    }
}

/** An answer read against its model: the record, or why it is not one (`not-json`, or `not-fitting` with the problems) */
export type ReadAnswerResult = { readonly value: JsonValue } | { readonly outcome: 'not-json' } | { readonly outcome: 'not-fitting'; readonly errors: readonly BuildError[] };

/** An answer's text parsed as JSON and checked as a record of the answer model (`checkRecord`) */
export function readAnswer(text: string, model: ModelPart, references: Readonly<Record<string, ReferencePart>> = {}): ReadAnswerResult {
    let value: JsonValue;
    try {
        value = JSON.parse(text) as JsonValue;
    } catch {
        return { outcome: 'not-json' };
    }
    const errors = checkRecord(model, value, '', { references });
    return errors.length > 0 ? { outcome: 'not-fitting', errors } : { value };
}

/**
 * A provider for tests and for a node with no provider configured: it answers each prompt with what `answer` returns
 * (a value, written as JSON), and counts one input and one output token per call, so pricing and budgets run
 */
export class MockModelProvider implements ModelProvider {
    readonly prompts: ModelPrompt[] = [];

    constructor(
        private readonly answer: (prompt: ModelPrompt) => JsonValue | Promise<JsonValue>,
        private readonly modelId = 'claude-haiku-5-5'
    ) {}

    async ask(prompt: ModelPrompt, signal: AbortSignal): Promise<ModelAnswer> {
        if (signal.aborted) throw new Error('The prompt was stopped');
        this.prompts.push(prompt);
        const value = await this.answer(prompt);
        return { text: typeof value === 'string' ? value : JSON.stringify(value), model: this.modelId, usage: { input_tokens: 1, output_tokens: 1 } };
    }
}

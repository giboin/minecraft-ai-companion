// A closed question put to the model: a state, a question, a few options, and back comes the
// option chosen with a probability for each. One token is read, none is written: the model is
// used as a decision function, the way "System One" models are served (DECISION_MODELS.md).
// What the options are is the caller's business: here is only the asking and the reading.
import type { ChatModel, TokenLogprob } from './brain.ts';

export interface Option<Name extends string> {
    readonly name: Name;
    /** What choosing it means, in one line: the model reads it beside the name. */
    readonly meaning: string;
}

export interface Decision<Name extends string> {
    readonly choice: Name;
    /** The probability given to the choice, between 0 and 1. */
    readonly confidence: number;
    readonly probabilities: Readonly<Record<Name, number>>;
    /** The option that came second, and would have been the choice had the first not been there. */
    readonly second: Name;
    readonly took: number;
}

// The layout decision models are trained on; a general model reads it just as well.
const SYSTEM = 'You are a decision function. Answer with the single letter of the best option and nothing else.';
const LABELS = 'ABCDEFGHIJKLMNOPQRST';
/** As many options as the servers send probabilities back for. */
export const MAX_OPTIONS = LABELS.length;

/** The question as the model reads it: the state first, then the options under a letter each. */
export function closedQuestion<Name extends string>(state: string, question: string, options: readonly Option<Name>[]): string {
    return ['STATE:', state, '', `QUESTION: ${question}`, '', 'OPTIONS:', ...options.map((option, index) => `${LABELS[index]}. ${option.name}: ${option.meaning}`), '', 'Answer with the label of one option and nothing else.'].join('\n');
}

/**
 * The probability of each of `count` options from the first tokens the model may answer with.
 * Only the letters count, and they share the whole: what the model would have said instead of
 * a letter is no option. A letter the server did not send back is no likelier than the least
 * likely token it did send.
 */
export function optionProbabilities(tokens: readonly TokenLogprob[], count: number): number[] {
    const seen = new Map<string, number>();
    for (const { token, logprob } of tokens) if (!seen.has(token)) seen.set(token, logprob);
    const floor = Math.min(...seen.values());
    const logits = Array.from({ length: count }, (_, index) => seen.get(LABELS[index]!) ?? floor);
    const highest = Math.max(...logits);
    const weights = logits.map(logit => Math.exp(logit - highest));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return weights.map(weight => weight / total);
}

export class Decider {
    private readonly model: ChatModel & Required<Pick<ChatModel, 'firstToken'>>;

    private constructor(model: ChatModel & Required<Pick<ChatModel, 'firstToken'>>) {
        this.model = model;
    }

    /** Null for a model whose first token cannot be read: the companion then does without. */
    static for(model: ChatModel): Decider | null {
        return model.firstToken ? new Decider(model as ChatModel & Required<Pick<ChatModel, 'firstToken'>>) : null;
    }

    /**
     * Asked twice, the options in both orders, and the two answers averaged: a small model leans
     * towards the first or the last letter, and an answer that follows the order rather than the
     * state comes out as a low confidence instead of a wrong choice.
     */
    async decide<Name extends string>(state: string, question: string, options: readonly Option<Name>[], signal?: AbortSignal): Promise<Decision<Name>> {
        if (options.length < 2 || options.length > MAX_OPTIONS) throw new Error(`A closed question takes 2 to ${MAX_OPTIONS} options, not ${options.length}.`);
        const started = Date.now();
        const backwards = [...options].reverse();
        const [forth, back] = await Promise.all(
            [options, backwards].map(async order => optionProbabilities(await this.model.firstToken(SYSTEM, closedQuestion(state, question, order), signal), order.length)),
        );
        const probabilities = Object.fromEntries(options.map((option, index) => [option.name, (forth![index]! + back![options.length - 1 - index]!) / 2])) as Record<Name, number>;
        const ranked = options.map(option => option.name).sort((a, b) => probabilities[b] - probabilities[a]);
        return { choice: ranked[0]!, confidence: probabilities[ranked[0]!], probabilities, second: ranked[1]!, took: Date.now() - started };
    }
}

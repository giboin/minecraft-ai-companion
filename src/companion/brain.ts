import type { Static, TSchema } from '@sinclair/typebox';
import { FactsSchema, parseAs, type Turn, TurnSchema } from './schema.ts';

export interface ChatTurn {
    role: 'user' | 'assistant' | 'system';
    content: string;
}

/** One token the answer may start with, and how likely the model finds it (natural logarithm). */
export interface TokenLogprob {
    readonly token: string;
    readonly logprob: number;
}

/**
 * A model wrapper from src/models. `sendStructured` is the schema-constrained, streaming, abortable
 * call. `firstToken` gives the tokens the answer may start with, likeliest first: what a closed
 * question is read from (decider.ts).
 */
export interface ChatModel {
    sendRequest(turns: ChatTurn[], system: string): Promise<string>;
    /** `sampling`: for this call only, where the client can (a reasoning model of OpenAI's cannot). */
    sendStructured?(turns: ChatTurn[], system: string, schema: object, signal?: AbortSignal, sampling?: { readonly temperature?: number }): Promise<string>;
    firstToken?(system: string, user: string, signal?: AbortSignal): Promise<readonly TokenLogprob[]>;
}

export interface BrainOptions {
    readonly model: ChatModel;
    readonly name: string;
    /** The `companion` prompt template of the profile. */
    readonly template: string;
    readonly persona: string;
    /** The turn schema for the patterns the bot knows; the plain one when left out. */
    readonly turnSchema?: typeof TurnSchema;
    readonly log?: (system: string, turns: readonly ChatTurn[], answer: string) => void;
}

export interface ThinkInput {
    /** Conversation so far, oldest first. */
    readonly turns: readonly ChatTurn[];
    /** Summary of older conversation. */
    readonly summary: string;
    readonly facts: readonly string[];
    readonly places: readonly string[];
    /** One line per pattern the bot was taught. */
    readonly patterns?: readonly string[];
    /** Example exchanges that call a pattern, one per line pair. */
    readonly patternExamples?: readonly string[];
    /** Volatile state, placed last so the stable part of the prompt stays cached. */
    readonly state: string;
}

export class AbortedError extends Error {}

/**
 * Whether a call failed because the prompt and its answer do not fit the model's context. LM Studio
 * cuts the oldest tokens by itself; llama.cpp's server refuses, before the answer ("exceeds the available
 * context size") or during it ("Context size has been exceeded"), and the turn was lost.
 */
export function overflowed(err: unknown): boolean {
    const { message, code } = (err ?? {}) as { message?: unknown; code?: unknown };
    return code === 'context_length_exceeded' || /context (size|length)|exceeds the available context/i.test(String(message ?? ''));
}

const list = (values: readonly string[], none: string) => (values.length > 0 ? values.join('; ') : none);

/** The only component that talks to the LLM: one structured answer per call. */
export class Brain {
    private readonly options: BrainOptions;

    constructor(options: BrainOptions) {
        this.options = options;
    }

    /** Stable first, volatile last: an inference server reuses its cache for the unchanged prefix. */
    private system(input: Pick<ThinkInput, 'summary' | 'facts' | 'places' | 'patterns' | 'patternExamples'>): string {
        return this.options.template
            .replaceAll('$NAME', this.options.name)
            .replaceAll('$PERSONA', this.options.persona)
            .replaceAll('$FACTS', list(input.facts, 'nothing yet'))
            .replaceAll('$PLACES', list(input.places, 'none yet'))
            .replaceAll('$PATTERN_EXAMPLES', (input.patternExamples ?? []).map(line => `\n${line}`).join(''))
            .replaceAll('$PATTERNS', (input.patterns ?? []).length > 0 ? (input.patterns ?? []).map(line => `\n- ${line}`).join('') : 'none yet')
            .replaceAll('$SUMMARY', input.summary || 'nothing yet');
    }

    private async ask<S extends TSchema>(
        schema: S,
        system: string,
        turns: readonly ChatTurn[],
        signal?: AbortSignal,
        /** What the answer is read as when it does not fit `schema`: a model not held to it wrote the usual turn. */
        wider?: S,
    ): Promise<Static<S>> {
        const { model, log } = this.options;
        let conversation: ChatTurn[] = turns.map(turn => ({ ...turn }));
        let lastError = '';
        for (let attempt = 0; attempt < 2; attempt++) {
            if (signal?.aborted) throw new AbortedError();
            let answer: string;
            try {
                answer = model.sendStructured
                    ? await model.sendStructured(conversation.map(turn => ({ ...turn })), system, schema, signal)
                    : // Unconstrained model: describe the schema and hope, the parser below checks.
                      await model.sendRequest(
                          conversation.map(turn => ({ ...turn })),
                          `${system}\n\nAnswer with one JSON object and nothing else, matching this JSON schema:\n${JSON.stringify(schema)}`,
                      );
            } catch (err) {
                if (signal?.aborted) throw new AbortedError();
                // The oldest exchange goes, never the last turn (the state, or the player's words):
                // a shorter memory of the conversation is better than no answer at all.
                if (overflowed(err) && conversation.length > 1) {
                    conversation = conversation.slice(Math.min(2, conversation.length - 1));
                    attempt--;
                    continue;
                }
                throw err;
            }
            if (signal?.aborted) throw new AbortedError();
            log?.(system, conversation, answer);
            const parsed = parseAs(schema, answer);
            if (parsed.ok) return parsed.value;
            // Left to whoever applies the turn, who holds the same line: asking again would only cost a call.
            const loose = wider ? parseAs(wider, answer) : parsed;
            if (loose.ok) return loose.value;
            lastError = parsed.error;
            conversation = [
                ...conversation,
                { role: 'assistant', content: answer },
                { role: 'system', content: `Your answer was rejected (${parsed.error}). Answer again with one valid JSON object.` },
            ];
        }
        throw new Error(`The model did not produce a valid answer: ${lastError}`);
    }

    /** The turn the model writes when nothing narrows it. */
    get turnSchema(): typeof TurnSchema {
        return this.options.turnSchema ?? TurnSchema;
    }

    /**
     * `schema`: a narrower turn than the usual one, for a call that may do less (the report of
     * tasks done, a message read as talk). `loose`: a model not held to it may answer with the
     * usual turn, for whoever applies it to hold the same line; without it, it is asked again.
     */
    think(input: ThinkInput, signal?: AbortSignal, schema?: typeof TurnSchema, loose = true): Promise<Turn> {
        const turns: ChatTurn[] = [...input.turns, { role: 'system', content: input.state }];
        const usual = this.turnSchema;
        return this.ask(schema ?? usual, this.system(input), turns, signal, schema && loose ? usual : undefined);
    }

    /** Merge a long list of facts about a player into a shorter one. */
    async consolidate(player: string, facts: readonly string[], target: number): Promise<readonly string[]> {
        const system = `You maintain the memory of ${this.options.name}, a Minecraft companion. Merge the facts below about the player ${player} into at most ${target} short facts. Keep names, preferences and anything the player asked to remember; drop duplicates and anything that is no longer true.`;
        const answer = await this.ask(FactsSchema, system, [{ role: 'user', content: facts.map(fact => `- ${fact}`).join('\n') }]);
        return answer.facts.slice(0, target);
    }
}

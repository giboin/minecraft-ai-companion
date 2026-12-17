// What the bot says of itself between two turns: it is going to fight a raid, to find food, to bed.
// The engine decides when to speak and what is true (`Progress`); the model only says it, as the
// character the player knows and in their language, the way a player beside them would call out
// what they are doing. The action never waits for the words: they follow it by a second or so.
//
// Asked with a prompt of its own, kept small on purpose: the persona, the last lines exchanged, and
// the fact. Measured on andy-4.2 (2026-12-17): with the whole turn prompt in front of it (the task
// under way, the state), a third of the lines spoke of the task instead of the fact, some saying
// the opposite ("I'll get rid of these zombies" when it hid from them); with this one, about one in
// eight strays, in ~0.7 s, and the cache of the turn prompt survives it.
import type { ChatModel, ChatTurn } from './brain.ts';

/** One thing to say: `fact` for the model, in the second person; `line`, what is said when the model cannot. */
export interface Utterance {
    readonly fact: string;
    readonly line: string;
}

export interface VoiceOptions {
    readonly model: ChatModel;
    readonly name: string;
    readonly persona: string;
    /** How the language spoken calls itself ("Français (France)"); English when left out. */
    readonly language?: () => string;
    /** The conversation, for the tone and the language of what was said lately. */
    readonly recent: () => readonly ChatTurn[];
    /** `fact` and `took` when the model said it; the canned line otherwise. */
    readonly say: (text: string, spoken: { readonly fact: string; readonly took?: number; readonly canned?: string }) => void;
    /** Past this, the canned line is said instead: words that come long after the act explain nothing. */
    readonly timeoutMs?: number;
}

/** How many of the last lines exchanged the model reads: enough for the tone, too few to bring back an old subject. */
const RECENT = 4;
const MAX_LENGTH = 200;
/**
 * Low: at the server's own (andy-4.2, 2026-12-17), one line in ten had a word coming apart ("un Creepersse", "pique de fer"
 * for a pickaxe); at 0.3, none in twenty, and the tone of the persona still came through.
 */
const TEMPERATURE = 0.3;
const SCHEMA = { type: 'object', properties: { reply: { type: 'string', maxLength: MAX_LENGTH } }, required: ['reply'], additionalProperties: false };

/**
 * The persona first, and said to rule every word: it is what the player recognises the bot by, and
 * the only thing of the turn prompt this one keeps. What follows holds the model to the fact.
 */
export function voicePrompt(name: string, persona: string, language = 'English'): string {
    return [
        `You are ${name}, playing Minecraft alongside the players and talking with them in the game chat.`,
        '',
        'WHO YOU ARE',
        persona,
        'Every word you say sounds like this character: their tone, their humour, the way they address the player.',
        '',
        'WHAT YOU SAY',
        `You speak ${language}.`,
        'The line after NOW is what you are doing at this very moment. Tell the player in one short sentence, as this character would call it out.',
        "Say what that line says and nothing else: add no detail, promise nothing, ask nothing, and never say something is finished unless the line does. The names of the game's things in it are written as the player's game shows them: keep them as they are.",
        'Answer with {"reply": ...}.',
    ].join('\n');
}

/**
 * The lines exchanged with the players lately, as plain chat: what a turn of the bot said, not the
 * JSON it wrote, and none of the SYSTEM lines, which bring in the task under way and lead the model off the fact.
 */
export function recentChat(turns: readonly ChatTurn[]): ChatTurn[] {
    const chat = turns.flatMap((turn): ChatTurn[] => {
        if (turn.role === 'user') return [turn];
        if (turn.role !== 'assistant') return [];
        const reply = replyOf(turn.content);
        return reply ? [{ role: 'assistant', content: reply }] : [];
    });
    return chat.slice(-RECENT);
}

/** What a turn of the bot said: its `reply`, or the text itself when it is not a turn. */
function replyOf(content: string): string {
    if (!content.trimStart().startsWith('{')) return content.trim();
    try {
        const reply = (JSON.parse(content) as { reply?: unknown }).reply;
        return typeof reply === 'string' ? reply.trim() : '';
    } catch {
        return '';
    }
}

/**
 * One line at a time: what comes while one is being written waits, and only the latest waits, as a
 * player who has three things to call out calls out the last. A model that cannot be held to the
 * answer's shape, or that fails or takes too long, leaves the canned line said.
 */
export class Voice {
    private readonly options: VoiceOptions;
    private speaking = false;
    private next: Utterance | null = null;

    constructor(options: VoiceOptions) {
        this.options = options;
    }

    speak(utterance: Utterance): void {
        if (!this.options.model.sendStructured) {
            this.options.say(utterance.line, { fact: utterance.fact, canned: 'the model cannot be held to a schema' });
            return;
        }
        this.next = utterance;
        if (!this.speaking) void this.drain();
    }

    private async drain(): Promise<void> {
        this.speaking = true;
        try {
            for (let utterance = this.next; utterance; utterance = this.next) {
                this.next = null;
                await this.say(utterance);
            }
        } finally {
            this.speaking = false;
        }
    }

    private async say(utterance: Utterance): Promise<void> {
        const { model, name, persona, language, recent, say, timeoutMs = 4000 } = this.options;
        const controller = new AbortController();
        const started = Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                controller.abort();
                reject(new Error(`no answer within ${timeoutMs} ms`));
            }, timeoutMs);
        });
        try {
            const turns: ChatTurn[] = [...recentChat(recent()), { role: 'system', content: `NOW: ${utterance.fact}` }];
            const answer = await Promise.race([model.sendStructured!(turns, voicePrompt(name, persona, language?.()), SCHEMA, controller.signal, { temperature: TEMPERATURE }), late]);
            const reply = replyOf(answer).replaceAll('\n', ' ');
            if (!reply) throw new Error('an empty reply');
            say(reply, { fact: utterance.fact, took: Date.now() - started });
        } catch (err) {
            say(utterance.line, { fact: utterance.fact, canned: err instanceof Error ? err.message : String(err) });
        } finally {
            clearTimeout(timer);
        }
    }
}

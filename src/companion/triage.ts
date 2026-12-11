// What kind of message a player sent, decided before the model writes its turn: talk, something
// to do now, something more to do afterwards, or a stop. The turn is then held to it by its
// schema, so that a small model cannot start a task on a "thanks" nor drop its work on a question.
// The state says which kinds there are to choose from: an idle bot has nothing to add to nor to stop.
// Measured on scripts/bench-decide.ts: when it is sure, the model is right more often on this one
// question than in the turn it writes, where the same choice hides among many others. When it is
// not, the turn is left as it was: written whole by the model, which then decides as it writes.
import type { ChatTurn } from './brain.ts';
import type { Decider, Decision, Option } from './decider.ts';
import type { TurnLimits } from './schema.ts';

export type MessageKind = 'talk' | 'order' | 'add' | 'stop';
/** What a message was taken as; `unclear` when no kind is likely enough: the turn is not held to any. */
export type Reading = MessageKind | 'unclear';

const MEANING: Record<MessageKind, string> = {
    talk: 'the player is only talking: a greeting, a question about the companion or what it already knows, a remark, thanks, something about themselves. The companion has nothing to do but answer.',
    order: 'the player wants the companion to do, make or get something now, in place of whatever is in progress (which is put aside, to be taken back later), whether they say it as an order, a request or a need: make, fetch, build, dig, kill or fight a creature (an animal, a monster, a boss), go somewhere, come, follow, explore, remember a place, go back to something put aside... Also a question whose answer has to be looked for in the world: where something lies, what a chest holds. And a rule about what the companion may or may not take or touch, which it keeps to from then on.',
    add: 'the player wants the companion to do, make or get something more, after what is in progress.',
    stop: 'the player wants the companion to stop what is in progress, and asks for nothing else.',
};
const QUESTION = 'What kind of message did the player just send to the companion?';

/**
 * Under this the reading holds nothing. High on purpose: a wrong reading costs more than none,
 * a turn held to "talk" cannot do what the player asked for, and the readings the model gets
 * wrong on the bench are those it gives little more than half to (a short order such as
 * "follow me" taken for talk). To be set again from the `decision` records of real sessions.
 */
export const CONFIDENT = 0.75;

/** How much of the conversation the question is asked with: what "then", "that" or "yes" refer to. */
const TURNS_READ = 6;
const TURN_LENGTH = 300;

/** The kinds a message can be, given whether tasks are in progress. */
export function kindsOffered(working: boolean): readonly Option<MessageKind>[] {
    const kinds: readonly MessageKind[] = working ? ['talk', 'order', 'add', 'stop'] : ['talk', 'order'];
    return kinds.map(name => ({ name, meaning: MEANING[name] }));
}

/**
 * What the question is asked about: the bot's situation, the last exchanges, and the message.
 * Null when the conversation holds no player message to read.
 */
export function messageState(state: string, turns: readonly ChatTurn[]): string | null {
    const last = turns.findLastIndex(turn => turn.role === 'user');
    if (last === -1) return null;
    const short = (text: string) => (text.length > TURN_LENGTH ? `${text.slice(0, TURN_LENGTH)}…` : text);
    const said = (turn: ChatTurn) => turn.content.slice(turn.content.indexOf(':') + 1).trim();
    const earlier = turns.slice(Math.max(0, last - TURNS_READ), last).map(turn => (turn.role === 'user' ? `Earlier, the player said: ${short(said(turn))}` : turn.role === 'assistant' ? `The companion answered: ${short(turn.content)}` : `SYSTEM: ${short(turn.content)}`));
    return [state, ...earlier, `The player now says: "${said(turns[last]!)}"`].join('\n');
}

export interface MessageRead {
    readonly reading: Reading;
    readonly decision: Decision<MessageKind>;
}

/** Null when there is no player message to read. */
export async function readMessage(decider: Decider, state: string, turns: readonly ChatTurn[], working: boolean, signal?: AbortSignal): Promise<MessageRead | null> {
    const about = messageState(state, turns);
    if (about === null) return null;
    const decision = await decider.decide(about, QUESTION, kindsOffered(working), signal);
    return { reading: decision.confidence >= CONFIDENT ? decision.choice : 'unclear', decision };
}

/** What a turn may do once the message it answers was read; null when the reading holds nothing. */
export function limitsOf(reading: Reading, working: boolean): TurnLimits | null {
    switch (reading) {
        case 'unclear':
            return null;
        case 'talk':
            return { queue: ['keep'], noTasks: true, keepStance: true };
        case 'stop':
            return { queue: ['replace'], noTasks: true };
        case 'add':
            return { queue: ['append'] };
        case 'order':
            // With nothing in progress, doing it now and doing it next are the same thing.
            return { queue: working ? ['replace'] : ['replace', 'append'] };
    }
}

const SHORT: Record<MessageKind, string> = {
    talk: 'they are only talking',
    order: 'they want something done now',
    add: 'they want something more done after what you are doing',
    stop: 'they want you to stop what you are doing',
};

/** What the model is told of a reading its turn is held to, for its reply to fit. */
export function readingLine(reading: MessageKind): string {
    return `The player's last message was read this way: ${SHORT[reading]}.`;
}

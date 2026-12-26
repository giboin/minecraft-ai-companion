import { AbortedError, Brain, type ChatModel, type ChatTurn } from './brain.ts';
import { CROPS, grownAs } from './crops.ts';
import type { Decider } from './decider.ts';
import { describeAction } from './engine/actions.ts';
import { dryRun } from './engine/dry_run.ts';
import { Engine } from './engine/engine.ts';
import { has } from './engine/model.ts';
import { resolveItem } from './items.ts';
import { CONSOLIDATED_FACTS, MAX_FACTS, type Memory } from './memory.ts';
import { type Activity, activityAfter, describeActivity, describePurpose, describeReport, describeStance, describeTask, Progress, type ProgressLines, readable, type Spoken } from './progress.ts';
import type { TaskRequest, Turn, TurnSchema } from './schema.ts';
import type { ExecutorEvent, GameData, Position, Seed, Skills, Task, TaskReport, WorldView } from './types.ts';
import { catalogue, examples } from './patterns/library.ts';
import type { Pattern } from './patterns/schema.ts';
import { chestContents } from './chests.ts';
import { compass } from './seed.ts';
import { narrowTurn, reportSchema, turnSchemaFor } from './schema.ts';
import { needsWiki, referenceBlock, writeRequest } from './reference.ts';
import { limitsOf, type MessageKind, type MessageRead, readingLine, readMessage } from './triage.ts';
import { type Validation, validateTurn } from './validate.ts';
import { Voice } from './voice.ts';
import { ENGLISH, type Languages, type Names } from './names.ts';
import { knowledgeOf } from './engine/knowledge.ts';
import type { LeftOut } from './patterns/expand.ts';
import type { Wiki } from './wiki.ts';

/** The conversation window kept by Mindcraft's History class. */
export interface ConversationLog {
    /** Summary of the turns that fell out of the window. */
    readonly memory: string;
    add(name: string, content: string): Promise<void>;
    getHistory(): ChatTurn[];
    save(): Promise<void> | void;
}

export interface CompanionOptions {
    readonly name: string;
    readonly data: GameData;
    readonly world: WorldView;
    readonly skills: Skills;
    readonly memory: Memory;
    /** What the seed tells, when the player turned it on and gave the seed. */
    readonly seed?: Seed | null;
    readonly history: ConversationLog;
    readonly model: ChatModel;
    /**
     * Reads what kind of message a player sent before the model writes its turn (triage.ts).
     * Left out, the turn is not narrowed: the model decides that too, as it writes.
     */
    readonly decider?: Decider | null;
    /**
     * The Minecraft wiki, looked up before the turn is written when the message needs a fact about
     * the game (reference.ts). Left out, or without a decider to ask whether it is needed, nothing is looked up.
     */
    readonly wiki?: Wiki | null;
    /** The `companion` prompt template and the persona text of the profile. */
    readonly template: string;
    readonly persona: string;
    /** The patterns the bot was taught, by name. */
    readonly patterns?: ReadonlyMap<string, Pattern>;
    readonly progressLines?: ProgressLines;
    readonly say: (message: string) => void;
    /**
     * True: what the bot says of itself between two turns (a raid, a meal to find, bedtime) is said by the model in
     * the persona's words (`voice.ts`), the canned line only when it cannot. False or left out: the canned lines.
     */
    readonly voiced?: boolean;
    /**
     * The language the player set (`fr_fr`, or `fr`): the bot keeps to it, and may not change it. Empty or left out: the
     * bot speaks English until a player writes in another language, and then that one (kept in `Memory`).
     */
    readonly language?: string;
    /** Where the game's names in each language come from (`names.ts`); null or left out, the game's ids are said as words. */
    readonly languages?: Languages | null;
    readonly logPrompt?: (system: string, turns: readonly ChatTurn[], answer: string) => void;
    /** Everything the companion does, for tools that watch it from outside (scripts/ask.ts). */
    readonly observe?: (event: ObserverEvent) => void;
    /** How long a report may wait for the LLM before a canned line is said instead. */
    readonly reportTimeoutMs?: number;
    /** Pause function of the executor, replaced in tests. */
    readonly sleep?: (ms: number) => Promise<void>;
}

export type ObserverEvent =
    | ExecutorEvent
    /** `took`: milliseconds the model spent writing the turn, the reading of the message apart (see `decision`). */
    | { readonly type: 'turn'; readonly trigger: 'player' | 'report' | 'death'; readonly turn: Turn; readonly took: number }
    | { readonly type: 'rejected'; readonly errors: readonly string[] }
    /** What a player's message was read as before the turn was written; `unclear` when the turn was held to nothing. */
    | { readonly type: 'decision'; readonly reading: string; readonly confidence: number; readonly probabilities: Readonly<Record<string, number>>; readonly took: number }
    /**
     * Whether a message needed the wiki (`probability`, against the threshold of reference.ts) and,
     * when it did, what was read: the page, what was wanted of it, and how much of it went to the prompt.
     */
    | { readonly type: 'wiki'; readonly probability: number; readonly looked: boolean; readonly page?: string; readonly about?: string; readonly sections?: readonly string[]; readonly cached?: boolean; readonly chars?: number; readonly took: number }
    /** The wiki could not be asked or answered: the turn went on without it. */
    | { readonly type: 'wiki_failed'; readonly error: string }
    /**
     * `fact`: what the engine wanted said, when the line came from the voice; `took`, how long the model took to say it;
     * `canned`, why the canned line was said instead.
     */
    | { readonly type: 'said'; readonly text: string; readonly fact?: string; readonly took?: number; readonly canned?: string }
    /** The language asked for could not be spoken: the game has none such, or its names could not be had. */
    | { readonly type: 'language_failed'; readonly code: string; readonly error: string }
    /** What the turn about a death decided of the work it held. */
    | { readonly type: 'after_death'; readonly decision: 'go_on' | 'prepare' | 'stop'; readonly tasks: readonly string[] }
    /** The LLM call threw (server down, timeout, answer that is not JSON). */
    | { readonly type: 'llm_failed'; readonly error: string }
    /** Nothing left to do or to say: no LLM call pending, queue empty, everything reported. */
    | { readonly type: 'settled' };

/**
 * `retries`: how many answers to this trigger were rejected already. `read`: what the player's
 * message was read as, kept across those retries: the message has not changed. `reference`: what
 * the wiki told of it, null when nothing was looked up, kept for the same reason.
 */
type Trigger = { readonly kind: 'player' | 'report' | 'death'; readonly retries: number; readonly read?: MessageRead; readonly reference?: string | null };

/** Resources worth mentioning to the model when they are in sight. */
const NOTABLE_BLOCKS: readonly (readonly [label: string, blocks: readonly string[]])[] = [
    ['trees', ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log']],
    ['stone', ['stone']],
    ['crafting table', ['crafting_table']],
    ['furnace', ['furnace']],
    ['chest', ['chest']],
    // What the dragon leaves on its portal: one in a world, and a player who sees it knows it is there for the taking.
    ['dragon egg', ['dragon_egg']],
];

/** What is sown and reaped. Not saplings: what they become is a tree, said as such. */
const FIELD_CROPS = CROPS.filter(crop => crop.becomes === undefined);

/**
 * Between two player messages, a report-triggered turn may start new tasks only this many times.
 * None: the local model, left to find a way around a blocked task, sends tasks nobody asked for.
 */
const MAX_UNPROMPTED_TASK_TURNS = 0;
/** Beyond this many blocks, what was dropped on dying is left where it lies. */
const MAX_RECOVERY_DISTANCE = 300;
/**
 * The outcomes of the last tasks, as the journal wrote them the moment each one ended. The
 * summary of the conversation lags behind and gets cut: this says what is done and what is not.
 */
const JOURNAL_SHOWN = 5;

/** The most names the state gives in the player's language: what the next answer may speak of, not a dictionary. */
const GLOSSARY_LENGTH = 12;

/** How much of what the player said is kept with the tasks it started. */
const ASKED_LENGTH = 120;

/** A task without what it is part of nor its number: two requests for the same thing are the same task. */
const bare = ({ purpose: _purpose, id: _id, ...work }: Task): string => JSON.stringify(work);

/** A task as [STATE] lists it: by its number, which is what "resume" names it by. */
const numberedTask = (task: Task): string => `${task.id !== undefined ? `#${task.id} ` : ''}${describeTask(task)}`;

/**
 * True when the player's last message comes after an answer the validator refused: the bot was
 * then told what to ask or to offer instead, and what the player says next is likely the answer
 * ("cows", "the one by the river"). Read on its own it looks like talk, and a turn held to talk
 * could not send the task it completes. Read from the conversation, so that a restart changes nothing.
 */
export function answersRefusal(turns: readonly ChatTurn[]): boolean {
    const last = turns.findLastIndex(turn => turn.role === 'user');
    const before = turns.slice(0, last).findLastIndex(turn => turn.role === 'user');
    return last !== -1 && turns.slice(before + 1, last).some(turn => turn.role === 'system' && turn.content.startsWith('REJECTED'));
}

/**
 * A turn as it goes back into the conversation: only the fields that say something. A full turn
 * is mostly defaults ("keep", [], null) and was the heaviest part of the window for a small model.
 * The output schema still forces the full form, so the model is not taught to leave fields out.
 */
export function compactTurn(turn: Turn): string {
    const said = (value: unknown) => value !== null && !(Array.isArray(value) && value.length === 0);
    const kept: Record<string, unknown> = {};
    if (turn.queue !== 'keep') kept['queue'] = turn.queue;
    if (turn.tasks.length > 0) kept['tasks'] = turn.tasks.map(task => Object.fromEntries(Object.entries(task).filter(([, value]) => said(value))));
    if (turn.stance !== 'keep') kept['stance'] = turn.stance;
    if (turn.remember.length > 0) kept['remember'] = turn.remember;
    if (turn.reply.trim()) kept['reply'] = turn.reply.trim();
    return JSON.stringify(kept);
}

/** Dying this many times within this long means the bot is out of its depth: it stops instead of going back for more. */
export const DEATHS_TOO_MANY = 2;
/** How long the respawn is waited for before the trip back is weighed, and how often it is looked for. */
const RESPAWN_WAIT_MS = 5000;
const RESPAWN_POLL_MS = 200;
export const DEATHS_WINDOW_MS = 10 * 60_000;

/** The deaths that still count, the latest included. */
export function recentDeaths(times: readonly number[], now: number): number[] {
    return [...times, now].filter(time => now - time <= DEATHS_WINDOW_MS);
}

/**
 * After a death far from where a build was laid out, the build starts again from where the bot
 * came back to life: what it carried is lost, and so is the point of going back there.
 */
/**
 * An expedition: a far search, a walk to a structure. It does not go on from where the bot came back to life, bare, far from what it
 * dropped: a player goes back and gets ready again. Seen: a bot killed at a mansion set off for another, 3700 blocks away, with
 * nothing in hand, and a creeper killed it on the way.
 */
export const expedition = (task: Task): boolean => task.type === 'search' || (task.type === 'locate' && task.go);

export function relocated(queue: readonly Task[], here: Position): Task[] {
    const far = (at: Position) => Math.hypot(at.x - here.x, at.z - here.z) > MAX_RECOVERY_DISTANCE;
    return queue.filter(task => !expedition(task)).map(task => {
        if (task.type !== 'build' || !task.site?.frame || !far(task.site.frame.origin)) return task;
        return { ...task, cells: null, site: { ...task.site, frame: null } };
    });
}

/** What is left to do after a death: first the trip back, unless that trip is what killed the bot. */
export function queueAfterDeath(queue: readonly Task[], at: Position, dimension?: string): Task[] {
    const rest = queue.filter(task => task.type !== 'recover');
    return queue[0]?.type === 'recover' ? rest : [{ type: 'recover', at, ...(dimension ? { dimension } : {}) }, ...rest];
}

/**
 * `work`, given up the moment `signal` fires. A model is handed the signal and asked to stop, but
 * the loop does not count on it: one that goes on writing would hold every later message behind
 * an answer nobody waits for any more.
 */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const abort = () => reject(new AbortedError());
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        // Whatever the work comes to afterwards is heard here, and so never an unhandled rejection.
        work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
}

/**
 * The companion loop. The LLM is asked once per player message and once per finished
 * queue; between the two, the executor works alone.
 *
 * What it is in the middle of and that a restart must not lose (the reports owed, the deaths
 * counted, the searches offered) is kept by `Memory`, not here.
 */
export class Companion {
    private readonly options: CompanionOptions;
    private readonly brain: Brain;
    private readonly executor: Engine;
    private readonly progress: Progress;
    /** Null when the lines between two turns are the canned ones (`voiced`). */
    private readonly voice: Voice | null;
    /** The names of the game's things in the language spoken: English until that language's are loaded. */
    private names: Names = ENGLISH;
    /** The names of the languages kept on disk, read at start: a player's first message is read with them while the bot speaks English. */
    private keptNames: readonly Names[] = [];
    private readonly sleep: (ms: number) => Promise<void>;

    private speaker: string | null = null;
    private wanted: Trigger | null = null;
    private thinking: AbortController | null = null;
    private thinkingKind: Trigger['kind'] | null = null;
    private looping = false;

    /** True once `settled` was said for the quiet the bot is in: said once, until something happens again. */
    private quiet = false;
    /** True when the running tasks were typed as debug commands: reports are then canned lines. */
    private debugOrigin = false;
    private reportTimer: ReturnType<typeof setTimeout> | null = null;
    private unpromptedTaskTurns = 0;
    private factsToConsolidate: string | null = null;
    /** How many kinds of things the bot carried the last time it did something, or when it started: what a death would scatter. */
    private carriedBeforeDeath = 0;
    /** What the engine is at inside its current task, for the state the model reads. */
    private activity: Activity | null = null;

    constructor(options: CompanionOptions) {
        this.options = options;
        this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
        this.brain = new Brain({
            model: options.model,
            name: options.name,
            template: options.template,
            persona: options.persona,
            turnSchema: turnSchemaFor((options.patterns ?? new Map<string, Pattern>()).values()),
            ...(options.logPrompt ? { log: options.logPrompt } : {}),
        });
        void options.languages?.kept?.().then(
            names => (this.keptNames = names),
            () => {},
        );
        this.voice = options.voiced
            ? new Voice({
                  model: options.model,
                  name: options.name,
                  persona: options.persona,
                  language: () => this.names.language,
                  recent: () => options.history.getHistory(),
                  say: (text, spoken) => {
                      options.observe?.({ type: 'said', text, ...spoken });
                      options.say(text);
                  },
              })
            : null;
        this.progress = new Progress({
            say: spoken => this.speak(spoken),
            names: () => this.names,
            ...(options.progressLines ? { lines: options.progressLines } : {}),
        });
        this.executor = new Engine({
            data: options.data,
            world: options.world,
            skills: options.skills,
            places: options.memory,
            rooms: options.memory,
            containers: options.memory,
            built: options.memory,
            seed: options.seed ?? null,
            emit: event => this.onExecutorEvent(event),
            persist: state => options.memory.saveExecutorState(state),
            ...(options.sleep ? { sleep: options.sleep } : {}),
        });
    }

    /** `resume` continues the queue of a process that was restarted mid-task. */
    start(resume: boolean): void {
        if (resume) {
            this.executor.restore(this.options.memory.executorState());
            // The reports the last process owed are still in the memory. A queue with tasks left asks for
            // them when it empties; an empty one wakes no loop, so they are asked for here, once whoever
            // started the companion is done setting it up. Told by the model, as any report: the player
            // asked for those tasks in their own words, and a restart is no reason to answer in canned ones.
            setImmediate(() => {
                if (this.options.memory.afterDeath()) this.request('death');
                else if (this.unreported.length > 0 && this.executor.state().queue.length === 0) this.request('report');
            });
        } else {
            this.options.memory.startAfresh();
            // What is left of it is a post kept (a machine minded): taken up again at once.
            const kept = this.options.memory.executorState();
            if (kept.stance.kind !== 'free') this.executor.restore(kept);
        }
        void this.useLanguage(this.languageSet() ? this.options.language! : (this.options.memory.language() ?? ''));
        // Read from the world, not remembered: a process that starts with full bags and dies before
        // its first task still has something to go back for.
        this.carriedBeforeDeath = Object.keys(this.options.world.inventory()).length;
        this.answerOwed();
    }

    /** Reports the player has not been told about yet. */
    private get unreported(): readonly TaskReport[] {
        return this.options.memory.unreported();
    }

    /**
     * The conversation is saved as it goes, an answer is not: a process that stopped between a
     * player's message (or a refusal of the model's answer) and the answer to it owes that answer.
     * Asked again from where it was, the same number of tries in.
     */
    private answerOwed(): void {
        const turns = this.options.history.getHistory();
        const last = turns.at(-1);
        if (!last) return;
        const rejected = last.role === 'system' && last.content.startsWith('REJECTED');
        if (last.role !== 'user' && !rejected) return;
        const player = [...turns].reverse().find(turn => turn.role === 'user')?.content.split(':')[0]?.trim();
        if (player) this.speaker = player;
        // Once whoever started the companion is done setting it up.
        const retries = rejected ? (last.content.startsWith('REJECTED again') ? 2 : 1) : 0;
        setImmediate(() => this.request('player', retries));
    }

    /** The task being worked on, for whoever watches the bot from outside. */
    currentTask(): Task | null {
        return this.executor.currentTask();
    }

    // ---- inputs ------------------------------------------------------------------

    async onPlayerMessage(player: string, text: string): Promise<void> {
        await this.releaseAfterDeath();
        if (text.trim().startsWith('!')) {
            await this.debugCommand(player, text.trim());
            return;
        }
        this.speaker = player;
        // What they were told of before this message, they have now answered.
        this.options.memory.playerSpoke();
        this.unpromptedTaskTurns = 0;
        await this.options.history.add(player, text);
        this.request('player');
    }

    /**
     * The bot died and respawned: before anything else it goes back for what it dropped.
     * Dying again on the way back means the place is too dangerous: the things stay there.
     */
    async onDeath(at: Position, description: string): Promise<void> {
        // A circuit breaker: the second death in a few minutes is not bad luck, it is the bot doing
        // again what just killed it. Everything is dropped, and the player is told what would help.
        this.executor.died();
        // Read while the bot still lies there: a spot the player may send it back to, whatever is decided below.
        this.options.memory.saveLastDeath({ at, dimension: this.options.world.whereabouts().dimension, since: Date.now() });
        // Counted in the memory: the process often starts again between two deaths, and the second is no less the second.
        const deaths = recentDeaths(this.options.memory.deaths(), Date.now());
        this.options.memory.saveDeaths(deaths);
        if (deaths.length >= DEATHS_TOO_MANY) {
            this.carriedBeforeDeath = 0;
            await this.executor.submit('replace', []);
            await this.onGameEvent(
                `${description} That is ${deaths.length} deaths in a few minutes: you are out of your depth here. Everything you were doing has been dropped, your things included, and you stay where you are. Tell the player you keep getting killed and what would help (daylight, a weapon, armor, somewhere safe), and send no task until they answer.`,
            );
            return;
        }
        const { queue } = this.executor.state();
        const again = queue[0]?.type === 'recover';
        // The world it died in, read while the bot still lies there: it comes back to life in another one when it died in the nether.
        const diedIn = this.options.world.whereabouts().dimension;
        // Nothing to go back for when the bags were empty, or when the place is a journey away.
        // Measured from where the bot comes back to life: the death is told before the respawn,
        // with the bot still lying where it died. Counted in pauses, not on the clock: the pause is
        // the one the companion was given, which a test makes as short as it likes.
        for (let waited = 0; waited < RESPAWN_WAIT_MS; waited += RESPAWN_POLL_MS) {
            const now = this.options.world.position();
            if (Math.hypot(now.x - at.x, now.y - at.y, now.z - at.z) > 2) break;
            await this.sleep(RESPAWN_POLL_MS);
        }
        const here = this.options.world.position();
        const cameTo = this.options.world.whereabouts().dimension;
        // Died in the End and back to life by its portal (the bed put down there before the way in, compositions/bed.ts): the
        // things are a step through it away, and the fight goes on after (AltoClef's way).
        const throughPortal =
            diedIn === 'the_end' &&
            cameTo === 'overworld' &&
            this.options.memory.landmarks().some(mark => mark.kind === 'end_portal' && mark.dimension === cameTo && Math.hypot(mark.at.x - here.x, mark.at.z - here.z) <= MAX_RECOVERY_DISTANCE);
        // What lies in another world is a portal away, in a world that just killed the bot: it stays there.
        const far = throughPortal ? false : cameTo !== diedIn || Math.hypot(here.x - at.x, here.z - at.z) > MAX_RECOVERY_DISTANCE;
        const worthIt = this.carriedBeforeDeath > 0 && !far;
        this.carriedBeforeDeath = 0;
        // The trip back for the things goes at once (they vanish after five minutes); the rest of the work waits for a turn
        // that decides about it, as a player who just died thinks before setting off again.
        const after = !worthIt && !again ? (far ? relocated(queue, here) : queue) : queueAfterDeath(queue, at, throughPortal ? diedIn : undefined);
        const going = after[0]?.type === 'recover' ? [after[0]] : [];
        const held = after.slice(going.length);
        const dropped = far && queue.some(expedition);
        const trip = again
            ? 'You died again on the way back to your things: you leave them there.'
            : going.length > 0
              ? 'You are already on your way back to pick your things up.'
              : dropped
                ? 'You came back to life far from where you died, with nothing: what you were looking for out there is given up.'
                : 'What you dropped is not worth the trip back.';
        // Not gone back for: the player may want it all the same, and the model says how.
        const back = going.length === 0 ? ' Should the player want you to go back there anyway, {"type":"goto","place":"death"} does.' : '';
        await this.executor.submit('replace', going);
        if (held.length === 0) {
            await this.onGameEvent(`${description} ${trip}${back} ${dropped ? 'Tell the player, and send no task until they say what to do.' : 'Send no task of your own.'}`);
            return;
        }
        this.options.memory.saveAfterDeath(held);
        await this.options.history.add(
            'system',
            `${description} ${trip}${going.length > 0 ? ' That trip needs no task of yours.' : back} What you were doing waits for your decision: ${held.map(numberedTask).join('; ')}. Decide as a player would who just died there, from what killed you and what you carry now: go on as it was (no task, "queue": "keep"); get ready first (the tasks that answer what killed you or what you lost, "queue": "append": they are done before that work, which goes on after them); or stop it (no task, "queue": "replace": it is put aside, and the player can have you resume it). Tell the player in a few words what happened and what you do now.`,
        );
        this.request('death');
    }

    /**
     * The work held after a death goes back in the queue as it stood, behind what is there: the turn about the death failed,
     * or the player spoke first, and their word is about the whole of it.
     */
    private async releaseAfterDeath(): Promise<void> {
        const held = this.options.memory.afterDeath();
        if (!held) return;
        this.options.memory.saveAfterDeath(null);
        if (held.length > 0) await this.executor.submit('append', held);
    }

    /** Something happened to the bot that deserves a word (death, restart). */
    async onGameEvent(description: string): Promise<void> {
        await this.options.history.add('system', description);
        this.request('report');
    }

    private onExecutorEvent(event: ExecutorEvent): void {
        // What the bot carried the last time it did something: what a death would scatter.
        const carried = Object.keys(this.options.world.inventory()).length;
        if (carried > 0 || event.type === 'task_started') this.carriedBeforeDeath = carried;
        // Something happened: the quiet that was said, if it was, is over.
        if (event.type !== 'queue_empty') this.quiet = false;
        this.options.observe?.(event);
        this.activity = activityAfter(this.activity, event, Date.now());
        this.progress.onEvent(event);
        if (event.type === 'located') {
            const { spot } = event;
            // A structure of the nether is told in its own coordinates, and where to go down to reach it.
            // Worked out here: a small model gets the way wrong.
            const here = this.options.world.position();
            const sameWorld = spot.dimension === this.options.world.whereabouts().dimension;
            const way = sameWorld ? `, to the ${compass(spot.x - here.x, spot.z - here.z)}` : '';
            const own = spot.dimension === 'overworld' ? '' : ` in ${spot.dimension.replace(/^the_/, 'the ')} (${spot.dimension === 'the_nether' ? `reached from the overworld around x ${spot.x * 8}, z ${spot.z * 8}` : 'reached through the end portal'})`;
            void this.options.history.add(
                'system',
                `LOCATED: the nearest ${spot.kind.replaceAll('_', ' ')} is at x ${spot.x}, z ${spot.z}${own}, about ${spot.away} blocks away${way}${spot.y !== undefined ? `, at y ${spot.y} (going down to it is digging: only when the player asks, with "y")` : ''}. The seed gives the spot${spot.y === undefined ? ', not the height of the ground,' : ''} and it is right only if the seed given in the interface is the world's.${spot.estimate ? ` NOT CERTAIN: ${spot.estimate}. The player was just told so in a line of its own: say it again in your own words when you tell them.` : ''}`,
            );
        } else if (event.type === 'heading') {
            void this.options.history.add('system', `HEADING: what is searched for lives in the nearest ${event.what.replaceAll('_', ' ')}, about ${event.away} blocks away to the ${event.way}${event.source === 'seed' ? ' (from the seed)' : event.source === 'eyes' ? ' (where the eyes of ender pointed)' : ' (seen in the loaded land)'}. The bot is walking there to search from there; the player was told it is far.`);
        } else if (event.type === 'chest_opened') {
            // What the player pointed the bot at: what is in there, for the reply.
            void this.options.history.add('system', `CHEST: the ${event.block.replaceAll('_', ' ')} holds: ${chestContents(event.items)}.`);
        } else if (event.type === 'task_finished') {
            const text = describeReport(event.report, event.dropped);
            this.options.memory.log(text);
            // Owed from now on, and saved as such: a process that stops before the player is told still tells them.
            this.options.memory.saveUnreported([...this.unreported, event.report]);
            // A task that ran into something scarce: the player is about to be told, which counts as the offer.
            if (event.report.outcome === 'blocked' && event.report.reason === 'scarce') this.options.memory.offerSearch(event.report.subject.split(',')[0] ?? '');
            // A fight that met a risk the player has to agree to: the same, for the kill.
            if (event.report.outcome === 'blocked' && event.report.reason === 'risky' && event.report.task.type === 'kill') this.options.memory.offerRisk(event.report.task.mob);
            void this.options.history.add('system', text);
            this.offerToName();
        } else if (event.type === 'queue_empty') {
            if (this.unreported.length === 0) this.checkSettled();
            else if (this.debugOrigin) this.sayCannedReports();
            else this.request('report');
        }
    }

    /**
     * What the bot just built made a place of the spot (a bed by a chest is a base): the player is
     * offered to name it, once. A place is easier to send the bot back to by a name the player chose.
     */
    private offerToName(): void {
        const { memory, world, history } = this.options;
        const site = memory.siteToName(world.position(), world.whereabouts());
        if (!site) return;
        const what = `${site.kind}${site.biome ? ` in ${site.biome.replaceAll('_', ' ')}` : ''}`;
        void history.add(
            'system',
            `PLACE: this spot has become a ${what} (${site.landmarks.map(landmark => landmark.detail ?? landmark.kind.replaceAll('_', ' ')).join(', ')}), known as ${memory.label(site)}. When you tell the player about your tasks, offer to remember it by a name of their choice; when they give one while you are here, send {"type":"mark","place":<name>}.`,
        );
    }

    // ---- LLM access: one call at a time, the latest player message wins -----------------

    private request(kind: Trigger['kind'], retries = 0, read?: MessageRead, reference?: string | null): void {
        // A player message outranks a pending report: both are in the history, one answer covers them.
        if (!this.wanted || kind === 'player' || retries > 0 || (kind === 'death' && this.wanted.kind === 'report')) this.wanted = { kind, retries, ...(read ? { read } : {}), ...(reference !== undefined ? { reference } : {}) };
        this.quiet = false;
        if (kind === 'player') this.thinking?.abort();
        if (kind === 'report' && !this.reportTimer) {
            this.reportTimer = setTimeout(() => this.onReportTimeout(), this.options.reportTimeoutMs ?? 15_000);
        }
        if (!this.looping) void this.thinkLoop();
    }

    private async thinkLoop(): Promise<void> {
        this.looping = true;
        try {
            while (this.wanted) {
                let trigger = this.wanted;
                this.wanted = null;
                const controller = new AbortController();
                this.thinking = controller;
                this.thinkingKind = trigger.kind;
                try {
                    // Both are asked of the same state and do not depend on one another: started together, the wiki costs no wait when it is not needed.
                    const state = trigger.kind === 'player' ? this.stateText() : '';
                    const reading = trigger.read ? null : this.readMessage(trigger, controller.signal, state);
                    const looking = trigger.reference !== undefined ? trigger.reference : this.consult(trigger, controller.signal, state);
                    // Every wait on the model below is given up when the signal fires, whether the model stops or not.
                    const [read, looked] = await unlessAborted(Promise.all([trigger.read ?? reading, looking]), controller.signal);
                    if (controller.signal.aborted) continue;
                    // A message that only stops what is under way has no use for a page of the wiki.
                    const reference = read?.reading === 'stop' ? null : looked;
                    trigger = { ...trigger, ...(read ? { read } : {}), reference };
                    const allowed = read ? limitsOf(read.reading, this.executor.state().queue.length > 0) : null;
                    const limits = allowed && !this.options.memory.anyRiskAgreed() ? { ...allowed, noRisk: true } : allowed;
                    // Held to what was read by the schema alone: a model that is not is asked again, never trusted to hold the line.
                    const started = Date.now();
                    const turn = await unlessAborted(
                        read && limits && read.reading !== 'unclear'
                            ? this.brain.think(this.thinkInput(read.reading, reference), controller.signal, narrowTurn(this.brain.turnSchema, { ...limits, languageSet: this.languageSet() }), false)
                            : this.brain.think(this.thinkInput(undefined, reference), controller.signal, this.held(this.reportTurn(trigger) ?? (this.options.memory.anyRiskAgreed() ? undefined : narrowTurn(this.brain.turnSchema, { noRisk: true })))),
                        controller.signal,
                    );
                    // A newer player message arrived while generating: this answer is stale.
                    if (controller.signal.aborted) continue;
                    await this.apply(turn, trigger, Date.now() - started);
                } catch (err) {
                    if (err instanceof AbortedError || controller.signal.aborted) continue;
                    console.error('Companion: the LLM call failed:', err);
                    this.options.observe?.({ type: 'llm_failed', error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
                    if (trigger.kind === 'death') await this.releaseAfterDeath();
                    if (this.unreported.length > 0) this.sayCannedReports();
                }
            }
        } finally {
            this.thinking = null;
            this.thinkingKind = null;
            this.looping = false;
        }
        await this.consolidateFacts();
        this.checkSettled();
    }

    /**
     * What the player's message is, asked as a closed question before the turn is written. Null
     * when there is no decider, when the turn answers no player, or when the question failed:
     * the turn is then written whole by the model, and the failure is said.
     */
    private async readMessage(trigger: Trigger, signal: AbortSignal, state: string): Promise<MessageRead | null> {
        const { decider } = this.options;
        if (!decider || trigger.kind !== 'player') return null;
        if (answersRefusal(this.options.history.getHistory())) return null;
        try {
            const read = await readMessage(decider, state, this.options.history.getHistory(), this.executor.state().queue.length > 0, signal);
            if (read) this.options.observe?.({ type: 'decision', reading: read.reading, confidence: read.decision.confidence, probabilities: read.decision.probabilities, took: read.decision.took });
            return read;
        } catch (err) {
            if (signal.aborted) return null;
            console.error('Companion: the message could not be read, the turn is not narrowed:', err);
            this.options.observe?.({ type: 'llm_failed', error: `decision: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}` });
            return null;
        }
    }

    /**
     * What the wiki says of what the player asked, for this turn's prompt: null when the message needs
     * nothing from it, which is nearly always. The question costs one token; the page is asked for,
     * and read, only when it is needed, and what goes wrong there leaves the turn as it would have been
     * (told that the wiki could not be reached, so that it does not answer as if it had checked).
     */
    private consult(trigger: Trigger, signal: AbortSignal, state: string): Promise<string | null> | null {
        const { wiki, decider } = this.options;
        return wiki && decider && trigger.kind === 'player' ? this.lookUp(wiki, decider, signal, state) : null;
    }

    private async lookUp(wiki: Wiki, decider: Decider, signal: AbortSignal, state: string): Promise<string | null> {
        const { model, history } = this.options;
        const turns = history.getHistory();
        if (answersRefusal(turns)) return null;
        const started = Date.now();
        let probability = 0;
        try {
            const need = await needsWiki(decider, state, turns, signal);
            if (!need) return null;
            probability = need.probability;
            if (!need.wanted) {
                this.options.observe?.({ type: 'wiki', probability, looked: false, took: Date.now() - started });
                return null;
            }
            const request = await writeRequest(model, turns, signal, this.namedInMessage().lines);
            const found = request ? await wiki.lookup(request, signal) : null;
            this.options.observe?.({
                type: 'wiki',
                probability,
                looked: true,
                took: Date.now() - started,
                ...(request ? { about: request.about } : {}),
                ...(found ? { page: found.page, sections: found.sections, cached: found.cached, chars: found.text.length } : {}),
            });
            return referenceBlock(found);
        } catch (err) {
            if (signal.aborted) return null;
            console.error('Companion: the wiki could not be read, the turn goes without it:', err);
            this.options.observe?.({ type: 'wiki_failed', error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
            // Needed and not had: said, rather than let the model answer as if it knew.
            return probability > 0 ? referenceBlock(null) : null;
        }
    }

    /**
     * The names, in the player's game, of the things the model is about to speak of (its tasks, those it reports on): a small
     * model left to put "raw_iron" in French says "ce fer" or "une pique"; told "raw_iron = Fer brut", it says "du fer brut"
     * (andy-4.2, 2026-12-17: 9 replies in 16 named the thing as the game does without it, 15 with it). Nothing in English.
     */
    private glossary(tasks: readonly Task[], said = ''): string[] {
        if (this.names === ENGLISH) return [];
        // Of a sentence, only the ids written with an underscore, as `Names.text` reads them: "player" is English too, and given
        // as "player = Joueur" beside a refusal it made the model greet the player as if it had just met them.
        const ids = new Set([...tasks.flatMap(task => describeTask(task).match(/[a-z0-9]+(?:_[a-z0-9]+)*/g) ?? []), ...(said.match(/[a-z0-9]+(?:_[a-z0-9]+)+/g) ?? [])]);
        const named = [...ids].filter(id => this.names.of(id) !== readable(id)).slice(0, GLOSSARY_LENGTH);
        return named.length > 0 ? [`Names in the player's game: ${named.map(id => `${id} = ${this.names.of(id)}`).join('; ')}.`] : [];
    }

    /** True when the player set the language: the bot may not change it. */
    private languageSet(): boolean {
        return (this.options.language ?? '').trim() !== '';
    }

    /** `schema` with "language" held to null when the player set it; left as it is otherwise. */
    private held(schema: typeof TurnSchema | undefined): typeof TurnSchema | undefined {
        return this.languageSet() ? narrowTurn(schema ?? this.brain.turnSchema, { languageSet: true }) : schema;
    }

    /**
     * Speak `code` from now on: its names are loaded, and the choice is kept when it is the bot's own. A language the game
     * does not have, or whose names cannot be had (no network), leaves the bot speaking as it did.
     */
    private async useLanguage(code: string): Promise<void> {
        const { languages, memory, observe } = this.options;
        try {
            const names = languages ? await languages.load(code) : code.trim() === '' || code.startsWith('en') ? ENGLISH : null;
            if (!names) {
                observe?.({ type: 'language_failed', code, error: 'the game has no such language' });
                return;
            }
            this.names = names;
            if (!this.languageSet()) memory.saveLanguage(names === ENGLISH ? null : names.locale);
        } catch (err) {
            observe?.({ type: 'language_failed', code, error: err instanceof Error ? err.message : String(err) });
        }
    }

    /**
     * The schema of a turn nobody asked for (a report, a death): no task but the handing over of what
     * was obtained (see `apply`, which holds the same line for a model that is not held to a schema).
     * A way around a blocked task is the one other thing it may start, as long as `MAX_UNPROMPTED_TASK_TURNS`
     * allows: left to write tasks `apply` then drops, the model had its whole answer replaced by canned lines.
     */
    private reportTurn(trigger: Trigger): typeof TurnSchema | undefined {
        if (trigger.kind !== 'report') return undefined;
        const blocked = this.unreported.some(report => report.outcome === 'blocked');
        if (blocked && this.unpromptedTaskTurns < MAX_UNPROMPTED_TASK_TURNS) return undefined;
        return reportSchema(this.unreported.some(report => report.outcome === 'done' && report.task.type === 'obtain'));
    }

    /**
     * Asked from every place where the bot may have just come to rest, and several of them see the
     * same rest (a command that ends at once is seen by the queue that empties and by the command
     * that returns): said once, as whoever waits for it (scripts/ask.ts) leaves at the first.
     */
    private checkSettled(): void {
        if (this.quiet || this.looping || this.wanted || this.unreported.length > 0) return;
        if (this.executor.state().queue.length > 0) return;
        this.quiet = true;
        this.options.observe?.({ type: 'settled' });
    }

    private onReportTimeout(): void {
        this.reportTimer = null;
        if (this.unreported.length === 0) return;
        // The LLM is too slow or busy: tell the player now, and drop the pending report turn. The
        // loop leaves the call at the signal, without waiting for the model to give it up.
        if (this.thinkingKind === 'report') this.thinking?.abort();
        if (this.wanted?.kind === 'report') this.wanted = null;
        this.sayCannedReports();
    }

    private sayCannedReports(): void {
        const reports = [...this.unreported];
        this.clearReports();
        // One line for a clean run, the blocked ones in full.
        const blocked = reports.filter(report => report.outcome === 'blocked');
        const lines = blocked.length > 0 ? blocked : reports.slice(-1);
        for (const report of lines) this.say(this.progress.reportLine(report));
        void this.options.history.add('system', 'The player has been told about the tasks above.');
        this.checkSettled();
    }

    private clearReports(): void {
        this.options.memory.saveUnreported([]);
        if (this.reportTimer) clearTimeout(this.reportTimer);
        this.reportTimer = null;
    }

    /** A line between two turns: in the persona's words when there is a voice, the canned line otherwise. Never waited for. */
    private speak(spoken: Spoken): void {
        if (this.voice) {
            this.voice.speak(spoken);
            return;
        }
        this.options.observe?.({ type: 'said', text: spoken.line });
        this.options.say(spoken.line);
    }

    private say(message: string): void {
        this.options.observe?.({ type: 'said', text: message });
        this.progress.touch();
        this.options.say(message);
    }

    // ---- prompt ------------------------------------------------------------------

    private thinkInput(read?: MessageKind, reference?: string | null) {
        const { history, memory } = this.options;
        return {
            turns: history.getHistory(),
            summary: history.memory,
            facts: this.speaker ? memory.facts(this.speaker) : [],
            places: memory.view(this.options.world.position(), this.options.world.whereabouts()).far,
            patterns: catalogue(this.options.patterns ?? new Map()),
            patternExamples: examples(this.options.patterns ?? new Map()),
            // Said with the state, not in the conversation: it holds for this answer only.
            state: [this.stateText(), ...(read ? [readingLine(read), ...this.heardNames()] : []), ...(reference ? [reference] : [])].join('\n'),
        };
    }

    /**
     * The player's last message, the names it was read with, and each thing of the game it names as `name = id`. Still in English,
     * the player's first message in their own language is read with the languages kept on disk: asked for "deux roses de wither"
     * before the bot spoke French, a small model went for wither skeleton skulls.
     */
    private namedInMessage(): { said: string; heard: Names; ids: string[]; lines: string[] } {
        const said = [...this.options.history.getHistory()].reverse().find(turn => turn.role === 'user')?.content ?? '';
        const heard = this.names === ENGLISH ? (this.keptNames.find(names => names.find(said).length > 0) ?? ENGLISH) : this.names;
        const ids = heard.find(said).slice(0, GLOSSARY_LENGTH);
        return { said, heard, ids, lines: ids.map(id => `${heard.of(id)} = ${id}`) };
    }

    /**
     * The things the player's last message names in the language of the game, with the id of each: asked for "bâtons de breeze",
     * a small model wrote blaze_rod twice, an id it knew that sounded alike. Nothing in English, where the names are the ids.
     */
    private heardNames(): string[] {
        const { said, heard, ids, lines: named } = this.namedInMessage();
        const lines = named.length > 0 ? [`The player's message names: ${named.join('; ')}.`] : [];
        // A creature built out of blocks (the wither), named in any language: its "kill" builds it. Without the word, a small model
        // asked to build the wither and fight it went to the Nether for skulls it carried, or drew the T of soul sand by hand.
        const words = said.toLowerCase();
        // Not the word inside the name of another thing (a "rose de wither"): told the wither was killed by building it, a small model
        // asked for roses went for its skulls.
        const spoken = (mob: string) => [mob, heard.of(mob)].some(name => new RegExp(`\\b${name.toLowerCase().replaceAll('_', ' ')}\\b`, 'u').test(words));
        const within = (mob: string) => ids.some(id => id !== mob && id.split('_').includes(mob)) && !ids.includes(mob);
        const built = Object.keys(knowledgeOf(this.options.data).summoned).filter(mob => spoken(mob) && !within(mob));
        for (const mob of built) lines.push(`The ${mob} is built out of blocks: a "kill" of it builds it with the blocks carried, then fights it.`);
        return lines;
    }

    private stateText(): string {
        const { world } = this.options;
        const vitals = world.vitals();
        const inventory = Object.entries(world.inventory())
            .map(([item, count]) => `${item} ${count}`)
            .join(', ');
        // What is worn is held too: a model told only of the bags believes the bot bare, and says so, or asks for armor it has on.
        const worn = Object.keys(world.worn()).join(', ');
        const { queue, stance } = this.executor.state();
        const [current, ...queued] = queue;
        const aside = this.options.memory.aside();
        const surroundings = world.surroundings();
        const near = surroundings.nearbyBlocks;
        // One look for all of them: asked one by one, each name is a pass over the world, and a crop
        // asked at a given stage is a pass of its own. The process held up for seconds, the game drops the bot.
        near.scan?.([...NOTABLE_BLOCKS.flatMap(([, blocks]) => blocks), ...FIELD_CROPS.flatMap(crop => [crop.block, ...(crop.bears ? [crop.bears.fruit] : [])])]);
        // What grows here is said: a model that does not know of a field standing right there
        // (memory lost, or the player's own) sows a second one before reaping. Whether it is ripe
        // is what the check of a harvest says.
        const growing = FIELD_CROPS.flatMap(crop => (crop.bears && near.has(crop.bears.fruit) ? [`${grownAs(crop)} (ripe)`] : near.has(crop.block) ? [`${grownAs(crop)} growing`] : []));
        const inSight = [...NOTABLE_BLOCKS.filter(([, blocks]) => blocks.some(block => near.has(block))).map(([label]) => label), ...growing].join(', ');
        const position = world.position();
        // An outcome still in the conversation window is already there as a SYSTEM line: saying it
        // twice costs tokens and reads as two events. The state line carries those the window has lost.
        const inWindow = new Set(this.options.history.getHistory().map(turn => turn.content));
        const lately = this.options.memory.recentJournal(JOURNAL_SHOWN).filter(text => !inWindow.has(text));
        return [
            `[STATE] Health ${vitals.health}/20, food ${vitals.food}/20, ${vitals.night ? 'night' : 'day'}. Position ${position.x} ${position.y} ${position.z}.`,
            `Inventory: ${inventory || 'empty'}.${worn ? ` Wearing: ${worn}.` : ''}`,
            // The task, then what it is part of (the goal), then where the engine is inside it (the step).
            `Current task: ${current ? `${numberedTask(current)}${describePurpose(current) ? ` (${describePurpose(current)})` : ''}` : 'none'}${queued.length > 0 ? `, then: ${queued.map(numberedTask).join('; ')}` : ''}.${current ? describeActivity(this.activity, current, Date.now()) : ''}`,
            // Said only when there is something: most turns have nothing put aside, and the line would be noise.
            ...(aside.length > 0 ? [`Put aside when the player asked for something else, most recent first: ${aside.map(entry => `${numberedTask(entry.task)}${entry.note ? ` (${entry.note} when put aside)` : ''}`).join('; ')}.`] : []),
            `Stance: ${describeStance(stance)}${this.executor.state().awake ? '; you stay up when the players go to bed' : ''}.`,
            `Language: you speak ${this.names.language}${this.languageSet() ? ', as the player set it' : ''}.`,
            ...this.glossary([...queue, ...this.unreported.map(report => report.task)]),
            `In sight: ${inSight || 'nothing notable'}.`,
            `You are at: ${this.options.memory.view(position, world.whereabouts()).here ?? 'no place you know'}.`,
            `Earlier outcomes, oldest first: ${lately.join(' | ') || 'none beyond the conversation'}`,
        ].join('\n');
    }

    // ---- applying a turn ---------------------------------------------------------

    /**
     * A turn checked against the game, whoever wrote it: the model, or the player in a debug command.
     * One difference between the two, and only one: the model is held to the long searches the player
     * agreed to (told of one, then heard from); a command typed by hand is the player's own word, and
     * any search it asks for is accepted.
     */
    private validate(turn: Turn, player: string | null, typed: boolean): Validation {
        const { memory, data, world, patterns } = this.options;
        return validateTurn(turn, {
            data,
            world,
            player,
            knownPlaces: memory.placeNames(),
            places: memory,
            hasRoom: memory.last() !== undefined,
            seed: this.options.seed ?? null,
            containers: memory,
            placeAt: place => memory.get(place),
            numbered: [...this.executor.state().queue, ...(memory.afterDeath() ?? []), ...memory.aside().map(entry => entry.task)],
            built: memory.builtStructures(),
            lastDeath: memory.lastDeath(),
            ...(typed ? {} : { searches: { agreed: item => memory.searchAgreed(item), offered: item => memory.offerSearch(item), told: item => memory.searchTold(item) }, risks: { told: mob => memory.riskAgreed(mob) } }),
            ...(patterns ? { patterns } : {}),
        });
    }

    private async apply(turn: Turn, trigger: Trigger, took: number): Promise<void> {
        const { history, memory, name } = this.options;
        const validation = this.validate(turn, this.speaker, false);

        this.options.observe?.({ type: 'turn', trigger: trigger.kind, turn, took });
        if (!validation.ok) {
            // Refused for the third time: no more tries. What it says goes to the player in its own
            // words rather than the refusal, which is written for the model, unless it still sent
            // tasks: its reply then announces what will not happen.
            if (trigger.retries >= 2) {
                if (trigger.kind === 'death') await this.releaseAfterDeath();
                this.options.observe?.({ type: 'rejected', errors: validation.errors });
                await history.add(name, compactTurn({ ...turn, tasks: [] }));
                this.say(turn.tasks.length === 0 && turn.reply.trim() ? turn.reply.trim() : this.progress.line('refused', {}));
                await history.add('system', 'The player was told it could not be done.');
                return;
            }
            this.options.observe?.({ type: 'rejected', errors: validation.errors });
            await history.add(name, compactTurn(turn));
            const last = trigger.retries >= 1;
            // What was fine is said too: a small model fixing one task tends to drop the others.
            const keep = validation.kept.length > 0 ? ` These tasks were fine: keep them, in this order, with what is missing added where it goes: ${JSON.stringify(validation.kept)}.` : '';
            // A refusal is often what the reply is made of (a quest laid out, what a far search goes to): the names it holds are
            // given as the player's game says them, or the model makes its own up ("une coquille" for a shulker's shell).
            const names = this.glossary([], validation.errors.join(' ')).map(line => ` ${line}`).join('');
            await history.add(
                'system',
                last
                    ? `REJECTED again, nothing was said or done: ${validation.errors.join(' ')}${keep}${names} Answer one last time; if it still cannot be done, send no task and tell the player in "reply", in a few words of your own, what cannot be done and why.`
                    : `REJECTED, nothing was said or done: ${validation.errors.join(' ')}${keep}${names} Answer again; if it cannot be done, say so in "reply" with no tasks.`,
            );
            this.request(trigger.kind, trigger.retries + 1, trigger.read, trigger.reference);
            return;
        }

        // A turn nobody asked for may not chain tasks forever.
        let tasks = validation.tasks;
        let queueMode = turn.queue;
        let stance = validation.stance;
        if (trigger.kind === 'report') {
            // Nobody asked anything: the only initiative allowed is a way around a blocked task, or
            // handing over what was just obtained. A small model asked to "get me" something often
            // sends the obtain alone, and only thinks of the give once it holds the thing: that is
            // the end of what was asked for, not something new.
            const blocked = this.unreported.some(report => report.outcome === 'blocked');
            const obtained = new Set(this.unreported.flatMap(report => (report.outcome === 'done' && report.task.type === 'obtain' ? report.task.items : [])));
            const handsOver = tasks.length > 0 && tasks.every(task => task.type === 'give' && task.items !== 'all' && task.items.every(item => obtained.has(item)));
            if (!handsOver && (!blocked || (tasks.length > 0 && ++this.unpromptedTaskTurns > MAX_UNPROMPTED_TASK_TURNS))) tasks = [];
            if (tasks.length === 0) queueMode = 'keep';
            stance = null;
        }

        // Its reply announces tasks that were dropped: said, it would be a promise nobody keeps. What
        // happened is said in plain words instead, and the model hears that its tasks were not taken.
        if (tasks.length < validation.tasks.length) {
            await history.add(name, compactTurn({ ...turn, tasks: [] }));
            await history.add('system', 'Nobody asked for those tasks: they were not started, and the player was told only what happened.');
            this.sayCannedReports();
            return;
        }
        await history.add(name, compactTurn(turn));
        if (turn.reply.trim()) this.say(turn.reply.trim());
        await this.sayLeftOut(validation.left);
        this.clearReports();

        // Not from a turn that was written with a page of the wiki in front of it: anyone can edit the wiki, and what is
        // remembered is believed in every later turn. A fact the player gave in the same message is said again, then.
        if (turn.remember.length > 0 && this.speaker && !trigger.reference) {
            if (memory.addFacts(this.speaker, turn.remember)) this.factsToConsolidate = this.speaker;
        }
        if (stance) await this.executor.setStance(stance);
        // A language the player did not set is the bot's to change: the reply above was written in it already.
        if (turn.language && !this.languageSet()) void this.useLanguage(turn.language);
        // Whether to go to bed with the players holds from now, not behind the tasks queued: a request alone touches no task.
        const settled = this.settle(tasks);
        if (settled.length < tasks.length && settled.length === 0 && queueMode === 'replace') queueMode = 'keep';
        tasks = settled;
        if (trigger.kind === 'death') {
            await this.decideAfterDeath(queueMode, tasks);
            await history.save();
            return;
        }
        if (queueMode !== 'replace') {
            // Small models tend to repeat the running tasks when asked how it is going.
            const queued = new Set(this.executor.state().queue.map(bare));
            tasks = tasks.filter(task => !queued.has(bare(task)));
        }
        // Each task keeps what it answers: the player's words and its rank among the tasks they came to.
        // A task taken back keeps those of the request that started it: "go on" says nothing of what it is.
        const asked = trigger.kind === 'player' ? this.lastAsked() : null;
        tasks = tasks.map((task, index) => (task.id !== undefined ? task : { ...task, purpose: { ...task.purpose, ...asked, nth: index + 1, of: tasks.length } }));
        if (queueMode === 'replace' || tasks.length > 0) {
            this.debugOrigin = false;
            await this.queue(queueMode === 'replace' ? 'replace' : 'append', tasks, trigger.kind === 'player');
        }
        await history.save();
    }

    /**
     * What the turn about a death decided of the work it held: the trip back for the things, already under way, is left alone;
     * the tasks of the turn go before the work, which goes on after them, unless the turn stopped it ("replace"): it is then put
     * aside, for the player to have it resumed.
     */
    private async decideAfterDeath(mode: Turn['queue'], tasks: readonly Task[]): Promise<void> {
        const { memory } = this.options;
        const held = memory.afterDeath() ?? [];
        memory.saveAfterDeath(null);
        // A small model often sends again the work it was shown: it is the work, not something to do before it.
        const waiting = new Set([...this.executor.state().queue, ...held].map(bare));
        const before = tasks.filter(task => !waiting.has(bare(task)));
        if (mode === 'replace') memory.putAside(held.map(task => ({ task })));
        const queued = mode === 'replace' ? before : [...before, ...held];
        this.options.observe?.({ type: 'after_death', decision: mode === 'replace' ? 'stop' : before.length > 0 ? 'prepare' : 'go_on', tasks: before.map(describeTask) });
        if (queued.length > 0) await this.queue('append', queued, false);
    }

    /** Applies at once what a turn says about going to bed with the players, and gives back the other tasks. */
    private settle(tasks: readonly Task[]): Task[] {
        const rest: Task[] = [];
        for (const task of tasks) {
            if (task.type === 'sleep' && task.when !== 'now') this.executor.setAwake(task.when === 'never');
            else rest.push(task);
        }
        return rest;
    }

    /**
     * Queues tasks, each with a number. What a player's new request cuts short is put aside, not
     * dropped: an interruption is safe, and "resume" takes the work back where it stood (a room keeps
     * its site, a build its cells). Reports and deaths replace the queue with what it already held.
     */
    private async queue(mode: 'replace' | 'append', tasks: readonly Task[], byPlayer: boolean): Promise<void> {
        const { memory } = this.options;
        const { queue } = this.executor.state();
        // A task taken back from the queue itself is queued as it stands now, with what it settled since the turn was checked.
        const latest = new Map(queue.flatMap(task => (task.id === undefined ? [] : [[task.id, task] as const])));
        const numbered = memory.numbered(tasks).map(task => (task.id !== undefined ? (latest.get(task.id) ?? task) : task));
        const ids = new Set(numbered.flatMap(task => (task.id === undefined ? [] : [task.id])));
        if (mode === 'replace' && byPlayer) {
            const current = queue[0];
            const doing = current && this.activity?.task === describeTask(current) ? this.activity.doing : undefined;
            const cut = queue.filter(task => task.id === undefined || !ids.has(task.id)).map(task => ({ task, ...(task === current && doing ? { note: doing } : {}) }));
            // Not in the journal: the list is the truth, and a line saying so would still be read once the task is taken back.
            memory.putAside(cut);
        }
        await this.executor.submit(mode, numbered);
        memory.takeBack(ids);
    }

    /** The last thing a player said, cut short, and who said it: read from the conversation, which a restart keeps. */
    private lastAsked(): { asked: string; by: string } | null {
        const last = this.options.history.getHistory().findLast(turn => turn.role === 'user');
        if (!last) return null;
        const colon = last.content.indexOf(':');
        const said = last.content.slice(colon + 1).trim();
        return { asked: said.length > ASKED_LENGTH ? `${said.slice(0, ASKED_LENGTH)}…` : said, by: colon === -1 ? (this.speaker ?? 'the player') : last.content.slice(0, colon).trim() };
    }

    private async consolidateFacts(): Promise<void> {
        const player = this.factsToConsolidate;
        if (!player) return;
        this.factsToConsolidate = null;
        const { memory } = this.options;
        const facts = memory.facts(player);
        try {
            memory.replaceFacts(player, await this.brain.consolidate(player, facts, CONSOLIDATED_FACTS));
        } catch (err) {
            console.error('Companion: could not consolidate facts, keeping the most recent ones:', err);
            memory.replaceFacts(player, facts.slice(-MAX_FACTS));
        }
    }

    // ---- debug commands, typed by the player, no LLM involved ----------------------------

    private async debugCommand(player: string, text: string): Promise<void> {
        this.quiet = false;
        try {
            await this.runDebugCommand(player, text);
        } finally {
            // Commands that only print something (plan, state, usage) are done at once.
            this.checkSettled();
        }
    }

    private async runDebugCommand(player: string, text: string): Promise<void> {
        const match = /^!(\w+)\s*(?:\((.*)\)|(.*))$/.exec(text);
        const command = match?.[1]?.toLowerCase();
        const args = (match?.[2] ?? match?.[3] ?? '')
            .split(/[,\s]+/)
            .map(arg => arg.trim().replace(/^["']|["']$/g, ''))
            .filter(arg => arg.length > 0);
        const [first = '', second] = args;
        const count = second !== undefined && /^\d+$/.test(second) ? Number(second) : null;
        const { data, world, memory } = this.options;
        this.speaker = player;

        const tasks: TaskRequest[] = [];
        let stance: Turn['stance'] = 'keep';
        let queue: Turn['queue'] = 'append';
        switch (command) {
            case 'obtain':
            case 'give':
            case 'search':
                tasks.push({ type: command, item: first, count });
                break;
            case 'store':
                tasks.push({ type: 'store', item: first, count, into: null });
                break;
            case 'goto':
                tasks.push({ type: command, place: first });
                break;
            case 'check':
                // !check [place|hit|x y z]: what the bot built by the player when nothing is said.
                tasks.push({ type: 'check', place: args.join(' ') || null });
                break;
            case 'tend':
                // !tend [place|hit|x y z]: the machine the player stands in when nothing is said.
                tasks.push({ type: 'tend', place: args.join(' ') || null });
                break;
            case 'mark':
                // !mark <name> [player|hit|x y z] [xp_farm [press|wait<seconds>|hand|blade ...]]: the gestures that work the farm after it.
                {
                    const rest = args.slice(1);
                    const farm = rest.indexOf('xp_farm');
                    const use = farm < 0 ? [] : rest.splice(farm).slice(1).map(word => (word === 'press' ? { do: 'press' as const } : word.startsWith('wait') ? { do: 'wait' as const, seconds: Number(word.slice(4)) || 1 } : { do: 'strike' as const, with: word === 'blade' ? ('blade' as const) : ('hand' as const) }));
                    tasks.push({ type: 'mark', place: first, at: rest.join(' ') || null, kind: farm < 0 ? null : 'xp_farm', ...(farm < 0 ? {} : { use }) });
                }
                break;
            case 'resume':
                if (!/^\d+$/.test(first)) {
                    this.say('Usage: !resume <number of the task, as !state gives it>');
                    return;
                }
                tasks.push({ type: 'resume', task: Number(first) });
                break;
            case 'come':
            case 'explore':
                tasks.push({ type: command });
                break;
            case 'breed':
                tasks.push({ type: 'breed', animal: first, count });
                break;
            case 'kill':
                // !kill <mob> [count] [as_is] [risky]
                tasks.push({ type: 'kill', mob: first, count, as_is: args.includes('as_is'), risky: args.includes('risky') });
                break;
            case 'combine':
                // !combine <item> [with] [enchantment…]: with an enchanted book, its material, another of it, or the grindstone
                tasks.push({ type: 'combine', item: first, with: args[1] ?? null, enchantments: args.slice(2) });
                break;
            case 'tame':
                // !tame <animal> [count] [chest]
                tasks.push({ type: 'tame', animal: first, count, chest: args.includes('chest') });
                break;
            case 'pet':
                // !pet <animal|all> sit|follow
                tasks.push({ type: 'pet', animal: first === 'all' ? null : first, sit: args.includes('sit') });
                break;
            case 'herd':
                // !herd <animal> <count> <place>
                tasks.push({ type: 'herd', animal: first, count, to: args[2] ?? '' });
                break;
            case 'do': {
                // !do <pattern> [name=value…] [where] [direction] [exact] [clear|level|none]
                const directions = ['north', 'south', 'east', 'west'] as const;
                const terrains = ['none', 'clear', 'level'] as const;
                const rest = args.slice(1);
                const given: Record<string, number | string> = {};
                for (const word of rest) {
                    // A number, or a name for a parameter that is a choice: crop=carrots.
                    const pair = /^(\w+)=(\w+)$/.exec(word);
                    if (pair) given[pair[1]!] = /^\d+$/.test(pair[2]!) ? Number(pair[2]) : pair[2]!;
                }
                const words = rest.filter(word => !word.includes('='));
                const direction = directions.find(name => words.includes(name)) ?? null;
                const terrain = terrains.find(name => words.includes(name)) ?? null;
                const site = words.includes('exact') ? 'exact' : null;
                const at = words.find(word => word !== 'exact' && !directions.some(name => name === word) && !terrains.some(name => name === word)) ?? null;
                tasks.push({ type: 'do', pattern: first, args: given, at, direction, site, terrain });
                break;
            }
            case 'build': {
                // !build <shape> [block] [numbers…] [player|place|block|room] [direction]
                const shapes = ['single', 'wall', 'floor', 'pillar', 'hole', 'box', 'hollow_box', 'frame', 'fill_space', 'light_space'] as const;
                const directions = ['north', 'south', 'east', 'west'] as const;
                const shape = shapes.find(name => name === first);
                if (!shape) {
                    this.say(`Usage: !build <${shapes.join('|')}> [block] [width length height] [where] [direction]`);
                    return;
                }
                const words = args.slice(1).filter(word => !/^\d+$/.test(word));
                const numbers = args.slice(1).filter(word => /^\d+$/.test(word)).map(Number);
                const direction = directions.find(name => words.includes(name)) ?? null;
                const names = words.filter(word => !directions.some(name => name === word));
                // Shapes that take a block read it first; what is left says where.
                const takesBlock = shape !== 'hole' && shape !== 'light_space';
                const block = takesBlock ? (names.shift() ?? null) : null;
                const [n1 = null, n2 = null, n3 = null] = numbers;
                const sizes =
                    shape === 'wall' || shape === 'frame'
                        ? { width: n1, length: null, height: n2 }
                        : shape === 'pillar'
                          ? { width: null, length: null, height: n1 }
                          : { width: n1, length: n2, height: n3 };
                tasks.push({ type: 'build', shape, block, ...sizes, at: names[0] ?? null, direction, boxes: [] });
                break;
            }
            case 'dig': {
                // Three sizes, then a depth only when the fourth word is a number: "!dig 3 3 3 north" has none.
                const whole = (word: string | undefined): word is string => word !== undefined && /^\d+$/.test(word);
                const [width, length, height, fourth] = args;
                if (!whole(width) || !whole(length) || !whole(height)) {
                    this.say('Usage: !dig <width> <length> <height> [depth] [player|place|block] [north|south|east|west]');
                    return;
                }
                // What follows the numbers: a direction and/or a location, in any order.
                const directions = ['north', 'south', 'east', 'west'] as const;
                const rest = args.slice(whole(fourth) ? 4 : 3);
                const direction = directions.find(name => rest.includes(name)) ?? null;
                const at = rest.find(word => !directions.some(name => name === word)) ?? null;
                tasks.push({ type: 'dig', width: Number(width), length: Number(length), height: Number(height), depth: whole(fourth) ? Number(fourth) : 0, at, direction });
                break;
            }
            case 'stance':
                if (first !== 'free' && first !== 'follow' && first !== 'guard' && first !== 'stay') {
                    this.say('Usage: !stance free|follow|guard|stay');
                    return;
                }
                stance = first;
                break;
            case 'stop':
                queue = 'replace';
                break;
            case 'plan': {
                const resolved = resolveItem(first, data);
                if (!resolved.ok) {
                    this.say(`Unknown item "${first}". Closest: ${resolved.suggestions.join(', ') || 'none'}.`);
                    return;
                }
                const { result, know } = dryRun(has(resolved.items, count ?? 1), world, data, false, memory);
                this.say(
                    result.ok
                        ? `Plan: ${result.actions.map(action => describeAction(action, know)).join(' > ') || 'nothing to do'}`
                        : result.stuck.kind === 'sees'
                          ? `No plan: none of ${result.stuck.what.join(', ')} in sight (a search would have to find one)`
                          : `No plan: nothing gives ${result.stuck.kind === 'has' ? result.stuck.items[0] : result.stuck.kind}`,
                );
                return;
            }
            case 'brick': {
                // One elementary brick, called by hand.
                const outcome = await this.options.skills.brick(args);
                this.say(`[brick] ${outcome.log.trim().split('\n').at(-1) ?? ''}`);
                return;
            }
            case 'say':
                // Typed in the chat as it is: a way to run a server command as the bot.
                // Cut after the name as it was typed: "!SAY" is the same command.
                this.options.say(text.slice(1 + command.length).replace(/^\s+/, ''));
                return;
            case 'state':
                this.say(this.stateText().replaceAll('\n', ' '));
                return;
            case 'sleep':
                // !sleep [now|with_players|never]
                tasks.push({ type: 'sleep', when: first === 'never' || first === 'with_players' ? first : 'now' });
                if (first !== 'never' && first !== 'with_players') queue = 'replace';
                break;
            default:
                this.say('Commands: !obtain !search !kill !breed !herd !give !store !come !goto !tend !check !mark !resume !explore !sleep !dig !build !do !stance !stop !plan !state !say !brick');
                return;
        }

        const validation = this.validate({ queue, tasks, stance, remember: [], reply: '' }, player, true);
        if (!validation.ok) {
            this.say(validation.errors.join(' '));
            return;
        }
        this.debugOrigin = true;
        if (validation.stance) await this.executor.setStance(validation.stance);
        const settled = this.settle(validation.tasks);
        if ((queue === 'replace' && settled.length === validation.tasks.length) || settled.length > 0) await this.queue(queue, settled, true);
        this.say(command === 'stop' ? 'Stopped.' : `OK: ${text}`);
        await this.sayLeftOut(validation.left);
    }

    /**
     * What a pattern goes without: its optional steps that cannot be done from here. The player hears it in a few
     * words, as a player would say "no potion this time"; the model hears why, to answer a question about it.
     */
    private async sayLeftOut(left: readonly LeftOut[]): Promise<void> {
        if (left.length === 0) return;
        this.progress.touch();
        this.speak(this.progress.spoken('leftOut', { steps: left.map(entry => readable(entry.step)).join(', ') }, { steps: this.names.text(left.map(entry => entry.step).join(', ')) }));
        await this.options.history.add('system', `Left out of the pattern, it cannot be done from here: ${left.map(entry => `${entry.step} (${entry.why})`).join('; ')}.`);
    }
}

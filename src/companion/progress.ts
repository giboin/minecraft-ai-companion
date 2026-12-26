import { fieldWord } from './crops.ts';
import { ladderLabel } from './items.ts';
import { ENGLISH, type Names } from './names.ts';
import type { DigLocation, ExecutorEvent, Stance, Task, TaskBlockReason, TaskReport } from './types.ts';

/** Chat lines said without the LLM. Each can be overridden in the profile under `progress_lines`. */
export const DEFAULT_LINES = {
    mine: 'Getting {item}{for}.',
    hunt: 'Hunting for {item}{for}.',
    craft: 'Crafting {item}{for}.',
    smelt: 'Smelting {item}{for}.',
    /** What {for} stands for when the step is not the thing asked for itself; nothing otherwise. */
    for: ' for {goal}',
    /** A task of a request that came to several, as it starts; the first one is announced by the reply. */
    next: 'Now: {task} ({nth} of {of}).',
    exploring: 'Nothing around here, I am looking further.',
    digging: 'Digging, {count} blocks to go.',
    building: 'Building, {count} blocks to go.',
    lighting: 'Placing {count} torches.',
    filling: 'Filling in, {count} blocks to go.',
    interrupted: 'Hold on, something came up.',
    sheltering: 'Monsters I cannot take on: I am digging in until they are gone.',
    withdrawing: 'Monsters I cannot take on, and nowhere to dig in here: I am leaving through the portal.',
    foraging: 'I have nothing left to eat: I am going to find some, and I will be back.',
    defending: 'A raid on the village: I am going to fight the raiders.',
    resumed: 'Back to it.',
    bedtime: 'You are going to bed: me too.',
    /** Said when the bot could not go to bed with the others: {why} is the reason. */
    sleepless: 'I cannot go to bed: {why}.',
    heading: 'The nearest {place} is about {away} blocks {way}: a long way, but that is where to look, so I am going.',
    /** The same walk, to what an explorer map the bot carries shows. */
    charted: 'My map shows {place} about {away} blocks {way}: a long way, but that is where to look, so I am going.',
    summoning: 'I am building the {mob} right here: stand well back, it blows up as it wakes.',
    done: 'Done: {task}.',
    blocked: 'I could not finish ({task}): {reason}.',
    refused: 'I cannot do that.',
    /** The optional steps of a pattern left out: {steps} is what they were, in a few words. */
    leftOut: 'I will go without {steps}: there is no way to get it from here for now.',
    /** What is said when the seed gave an estimate, not a sure thing: {why} is the reason, in a sentence. */
    uncertain: 'Careful, this one is only an estimate: {why}.',
} as const;

export type LineKey = keyof typeof DEFAULT_LINES;
export type ProgressLines = Partial<Record<LineKey, string>>;

/**
 * What each line says, told to the model that says it in the bot's own words (`voice.ts`): in the second
 * person, and whole, since the model sees nothing else of the game. "Back to it" told a model that did not
 * know what "it" was, and it made up a mine it had just finished.
 */
const FACTS: Readonly<Record<SpokenKey, string>> = {
    mine: 'You are getting {item}{for}.',
    hunt: 'You are hunting for {item}{for}.',
    craft: 'You are crafting {item}{for}.',
    smelt: 'You are smelting {item}{for}.',
    for: ', for {goal}',
    next: 'You start the next thing the player asked for: {task} ({nth} of {of}).',
    exploring: 'There is no {what} around here: you are looking further away.',
    digging: 'You are digging: {count} blocks left to dig.',
    building: 'You are building: {count} blocks left to put down.',
    lighting: 'You are putting down {count} torches.',
    filling: 'You are filling in: {count} blocks left.',
    interrupted: 'You stop what you were doing for a moment{why}.',
    sheltering: 'Monsters you cannot take on ({why}): you dig into the ground and hide until they are gone.',
    withdrawing: 'Monsters you cannot take on ({why}), and digging in is no cover here: you leave through the portal.',
    foraging: 'You have nothing left to eat: you go and find some food, and you will come back after.',
    defending: 'Right now {why}: you leave what you were doing to go and fight the raiders.',
    resumed: 'You go back to what you were doing: {task}.',
    bedtime: '{player} went to bed: you go to bed too, since the night only passes once every player sleeps.',
    sleepless: 'You cannot go to bed: {why}.',
    heading: 'The nearest {place} is about {away} blocks {way}: a long way, but that is where to look, so you are going there.',
    charted: 'The explorer map you carry shows {place} about {away} blocks {way}: a long way, but that is where to look, so you are going there.',
    leftOut: 'You will go without {steps}: there is no way to get it from here for now.',
    summoning: 'You are building the {mob} right here, out of its blocks, to fight it: as it wakes it blows up everything within a dozen blocks, so the player has to stand well back until it is up.',
    uncertain: 'The spot you found is only an estimate: {why}.',
};

/** The lines said between two turns, which the model may say in its own words; the others answer for a report or a refusal. */
type SpokenKey = Exclude<LineKey, 'done' | 'blocked' | 'refused'>;

/** One thing to say: the fact for the model, the line for when it cannot. */
export interface Spoken {
    readonly fact: string;
    readonly line: string;
}

const REASONS: Readonly<Record<TaskBlockReason, string>> = {
    unsupported: 'there is no way to craft, mine, hunt or smelt {subject}',
    unknown_item: '{subject} is not an item',
    not_found: 'no {subject} found after exploring around',
    not_ready: 'the {subject} is sown and still growing; there is nothing I can do about it for now',
    not_sown: 'no {subject} is growing around here; a field of it has to be sown first, then it takes time to grow',
    scarce: 'getting {subject} means a long search far from here, which I am not good at yet: it can take long and find nothing. The player has to say whether to go looking anyway',
    beyond: 'there is no way for me to get {subject}',
    no_pair: 'breeding takes two grown {subject}, and there are not two around',
    resting: 'the {subject} would not breed: they did a few minutes ago, or are still too young; there is nothing I can do about it for now',
    outnumbered: '{subject} monsters stayed around me, more than I can take on alone: I got out of their reach. With the player beside me, or once they are dealt with, it can be tried again',
    spent: 'the trial spawners around, where {subject} comes from, have all been beaten, and each rests for half an hour before it wakes again; there is nothing I can do about it until then',
    step_failed: 'getting {subject} kept failing',
    no_chest: 'there is no chest nearby',
    chest_full: 'the nearby chests are full',
    chest_gone: 'the chest I counted on is not there any more',
    not_in_chest: 'there is no {subject} in that chest',
    none_by_seed: 'the seed shows no {subject} anywhere near here',
    reserved: 'I was told not to take {subject} out of that chest',
    player_not_found: '{subject} is not in sight',
    missing_blocks: 'I am {subject} blocks short',
    no_room: 'I have not dug a room yet',
    too_bright: 'it is too bright here: mushrooms only hold in the dark (a cave, a room with no torch close by) or on podzol or mycelium',
    no_space: 'I am out in the open, I see no enclosed space to work on here',
    no_ground: 'there is no ground to put {subject} on around here, it is water every way; it has to be asked for from dry land',
    open_ground: 'the room would come out in the open there, the ground does not cover it',
    too_big: 'that is more blocks than I take on at once',
    hazard: 'I hit water or lava and stopped digging',
    unsafe: 'going on meant digging the ground from under my own feet, with nowhere to step aside',
    risky: 'going on means a risk I only take if the player says so (the last attempt says which): tell them, and ask whether to take it',
    refused: 'the game would not do it with {subject} (the last attempt says why)',
    idle: 'nothing came down {subject} for a long while: it may not be working (its chunks not loaded, or the mobs spawning elsewhere)',
    not_sold: 'none of the villagers around trades {subject} now: a villager offers more as it trades, and one that sold all it had of something has more again once it has worked at its workstation (the last attempt says what was tried)',
    not_received: 'I tossed the {subject} on the ground near you but you did not pick it up',
    unreachable: 'could not reach {subject}',
    nothing_to_give: 'no {subject} in the inventory',
    unknown_place: 'the place {subject} is not known',
    not_built: 'I no longer remember the plan of the {subject} I built, so I cannot look it over',
    no_machine: 'there is nothing built where the machine was to be: the player has to stand in it, or show a block of it, when they ask',
    machine_too_wide: 'the machine is {subject} chunks across, more than the server keeps running round one player: from any one spot, a part of it stands still',
    no_stand: 'there is nowhere round the machine to stand where it all runs: a farm of monsters needs a spot more than 24 blocks from where they are made, within 128, and somewhere to stand there',
};

export const readable = (name: string) => name.replaceAll('_', ' ');

/** Why the bot could not go to bed, by the code of the gesture. */
const SLEEPLESS: Partial<Record<TaskBlockReason, string>> = {
    not_found: 'I have no bed, and there is no free one around',
    unsafe: 'there are monsters too near',
    refused: 'none of the beds around would do',
};

function fill(template: string, values: Readonly<Record<string, string>>): string {
    return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

function itemsLabel(items: readonly string[] | 'all'): string {
    if (items === 'all') return 'everything';
    const first = items[0] ?? 'nothing';
    if (items.length === 1) return first;
    const ladder = ladderLabel(items);
    if (ladder) return ladder;
    // A group (any log, any planks) reads better by its family name; a mixed one (the meals) by a few of its members.
    const family = first.replace(/^.*_/, '');
    if (items.every(item => item === family || item.endsWith(`_${family}`))) return `any ${family}`;
    return `${items.slice(0, 3).join(', ')}${items.length > 3 ? ' or the like' : ''}`;
}

/** Where a room or a build goes, as words that follow its description; nothing for where the bot stands. */
function locationWords(where: DigLocation): string {
    switch (where.kind) {
        case 'here':
            return '';
        case 'player':
            return ` where ${where.player} stands`;
        case 'place':
            return ` at ${where.place}`;
        case 'block':
            return ` next to the nearest ${itemsLabel(where.blocks)}`;
        case 'spot':
            return ` from ${where.at.x} ${where.at.y} ${where.at.z}`;
    }
}

/** What a record of the bot's builds is, in words: the pattern's name, or the shape built. */
export const builtName = (id: string): string => (id.split(/[#@]/)[0] ?? id).replaceAll('_', ' ');

export function describeTask(task: Task): string {
    switch (task.type) {
        case 'obtain':
            if (task.trees) return `fell ${task.trees} tree${task.trees > 1 ? 's' : ''} and sow ${task.trees > 1 ? 'them' : 'it'} back`;
            return `obtain ${task.count} ${itemsLabel(task.items)}`;
        case 'give':
            return `give ${task.count ?? 'all'} ${itemsLabel(task.items)} to ${task.player}`;
        case 'store':
            return `store ${task.count ?? 'all'} ${itemsLabel(task.items)} in ${task.into === null ? 'a chest' : task.into === 'ender' ? 'the ender chest' : task.into === 'player' ? 'the chest at your side' : `the chest at ${task.into}`}`;
        case 'come':
            return `come to ${task.player}`;
        case 'goto':
            return `go to ${task.place}`;
        case 'check':
            return `look over the ${task.name ?? builtName(task.structure)} I built against its plan and put it right`;
        case 'tend':
            return `keep the machine ${task.at ? `at ${task.at.x} ${task.at.y} ${task.at.z}` : task.place ? `at ${task.place}` : 'here'} running`;
        case 'travel':
            return `go to ${task.dimension.replaceAll('_', ' ')} through a portal`;
        case 'mark':
            return task.of ? `remember ${task.of} as ${task.place}` : task.at ? `remember ${task.at.x} ${task.at.y} ${task.at.z} as ${task.place}` : `remember this place as ${task.place}`;
        case 'locate':
            return `find the nearest ${task.what.replaceAll('_', ' ')} from the seed${task.y !== null ? ` and go there, down to y ${task.y}` : task.go ? ' and go there' : ''}`;
        case 'take':
            return `${task.items === null ? 'look into' : `take ${task.count ?? 'all the'} ${itemsLabel(task.items)} out of`} ${task.place === null ? 'the nearest chest' : task.place === 'ender' ? 'the ender chest' : task.place === 'player' ? 'the chest at your side' : `the chest at ${task.place}`}`;
        case 'reserve':
            return `${task.allowed ? 'allow' : 'forbid'} taking ${task.item ?? 'anything'} out of ${task.place === null ? 'any chest' : task.place === 'player' ? 'the chest at your side' : `the chests around ${task.place}`}`;
        case 'explore':
            return 'explore';
        case 'sleep':
            return task.when === 'now' ? 'go to bed' : task.when === 'never' ? 'stay up when the players go to bed' : 'go to bed with the players';
        case 'breed':
            return `breed ${task.pairs} pair(s) of ${task.mob}`;
        case 'herd':
            return `lead ${task.count} ${task.mob} to ${task.place}`;
        case 'tame':
            return `tame ${task.count > 1 ? `${task.count} ` : 'a '}${task.mob}${task.chest ? ' and put a chest on it' : ''}`;
        case 'pet':
            return `tell my ${task.mob ?? 'pet'}s to ${task.sit ? 'sit' : 'follow me'}`;
        case 'enchant':
            return `enchant ${task.count} ${task.item.replaceAll('_', ' ')}`;
        case 'combine':
            if (task.with === 'grindstone') return `take the enchantments off ${task.item.replaceAll('_', ' ')} at a grindstone`;
            return `put ${task.item.replaceAll('_', ' ')} with ${task.with.replaceAll('_', ' ')}${task.enchantments?.length ? ` (${task.enchantments.join(', ').replaceAll('_', ' ')})` : ''} on an anvil`;
        case 'kill':
            return `kill ${task.count > 1 ? `${task.count} ` : 'the '}${task.mob.replaceAll('_', ' ')}`;
        case 'search':
            return `go far looking for ${task.count} ${itemsLabel(task.items)}`;
        case 'recover':
            return `go back for what was dropped at x:${task.at.x} y:${task.at.y} z:${task.at.z}`;
        case 'build': {
            if (task.checking) return `put right what was not as planned in the ${task.checking} I built`;
            if (task.terrain) return task.terrain === 'level' ? 'level the ground for what comes next' : 'clear the ground for what comes next';
            const { shape } = task;
            const what =
                shape.kind === 'space'
                    ? shape.mode === 'light'
                        ? 'light the space with torches'
                        : `fill the space in${task.block ? ` with ${task.block}` : ''}`
                    : shape.kind === 'hole'
                      ? `dig a ${shape.width}x${shape.length} hole ${shape.depth} deep`
                      : shape.kind === 'boxes'
                        ? // What a pattern builds is said by its name: a count of boxes tells nobody what it is.
                          task.purpose?.pattern
                            ? `build the ${task.purpose.part ? `${readable(task.purpose.part)} of the ` : ''}${readable(task.purpose.pattern)}`
                            : `build ${shape.boxes.length} box(es) of blocks`
                        : shape.kind === 'frame'
                          ? `build a ${shape.width}x${shape.height} frame of ${task.block}`
                        : shape.kind === 'single'
                          ? `place one ${task.block}`
                          : `build a ${task.block ? fieldWord(task.block) : task.block} ${shape.kind}`;
            return what + (task.where.kind === 'room' ? ' in the room' : locationWords(task.where));
        }
        case 'script':
            return task.label;
        case 'fill':
            return `fill the room back in${task.materials ? ` with ${itemsLabel(task.materials)}` : ''}`;
        case 'dig': {
            const { width, length, height, depth } = task.room;
            const spot = locationWords(task.where);
            const heading = task.direction ? `, heading ${task.direction}` : '';
            return `dig a ${width}x${length}x${height} room${depth > 0 ? ` ${depth} blocks down` : ''}${spot}${heading}`;
        }
    }
}

/**
 * What a task is after, in a few words, for a step that works towards it ("getting iron ore for
 * the iron sword"). Null when the task has no such thing to name.
 */
export function goalOf(task: Task, name: (id: string) => string = readable): string | null {
    if (task.purpose?.pattern && task.type !== 'obtain') return `the ${readable(task.purpose.part ?? task.purpose.pattern)}`;
    if (task.type === 'obtain' && !task.trees) return `the ${name(itemsLabel(task.items))}`;
    if (task.type === 'enchant') return `the enchanted ${name(task.item)}`;
    if (task.type === 'build' && task.block && task.shape.kind !== 'space') return `the ${task.shape.kind === 'single' ? name(task.block) : readable(task.shape.kind)}`;
    return null;
}

/** The request a task belongs to, when it is known: the pattern called, the player's words, which task of how many. */
export function describePurpose(task: Task): string {
    const { purpose } = task;
    if (!purpose) return '';
    const parts = [
        purpose.pattern ? `part of the pattern "${purpose.pattern}"` : '',
        purpose.nth && purpose.of && purpose.of > 1 ? `task ${purpose.nth} of ${purpose.of}` : '',
        purpose.asked ? `asked by ${purpose.by ?? 'the player'}: "${purpose.asked}"` : '',
    ].filter(part => part);
    return parts.join(', ');
}

/**
 * What the engine is at inside the task it runs, read off its own events. Not saved: after a
 * restart the next step of the engine says it again.
 */
export interface Activity {
    /** The task it is about, as `describeTask` says it, and when it started. */
    readonly task: string;
    readonly since: number;
    /** The gesture under way, in words. */
    readonly doing?: string;
    /** The first steps of the plan, and how many there are in all. */
    readonly ahead?: string;
    readonly steps?: number;
    /** Set while something else holds the bot up (a monster, a shelter). */
    readonly held?: string;
}

const STEP_WORDS: Readonly<Record<'mine' | 'hunt' | 'craft' | 'smelt', string>> = { mine: 'getting', hunt: 'hunting for', craft: 'crafting', smelt: 'smelting' };
/** How much of a plan is said: the model needs what comes next, not forty blocks one by one. */
const STEPS_SHOWN = 4;

/** The activity after an event of the engine; null when no task runs. */
export function activityAfter(activity: Activity | null, event: ExecutorEvent, now: number): Activity | null {
    if (event.type === 'task_started') {
        const task = describeTask(event.task);
        // Said again each time the engine comes back to the same task: it did not start over.
        return activity?.task === task ? activity : { task, since: now };
    }
    if (event.type === 'task_finished' || event.type === 'queue_empty') return null;
    if (!activity) return null;
    switch (event.type) {
        case 'plan': {
            // The same step many times over (a wall, block by block) is said once.
            const steps = event.outline.split(' > ').filter((step, index, all) => step !== all[index - 1]);
            return { ...activity, ahead: steps.slice(0, STEPS_SHOWN).join(' > '), steps: event.steps };
        }
        case 'step_started':
            return { ...activity, doing: `${STEP_WORDS[event.step.kind]} ${event.step.count} ${readable(event.step.item)}` };
        case 'progress':
            return activity.doing?.includes(readable(event.item)) ? { ...activity, doing: `${activity.doing.replace(/ \(.*\)$/, '')} (${event.have} held now)` } : activity;
        case 'exploring':
            return { ...activity, doing: `looking further away for ${readable(event.searchFor[0] ?? 'it')}` };
        case 'digging':
        case 'building':
        case 'lighting':
        case 'filling':
            return { ...activity, doing: `${event.type}, ${event.remaining} blocks to go` };
        case 'sheltering':
            return { ...activity, held: 'dug in until the monsters around are gone' };
        case 'withdrawing':
            return { ...activity, held: 'leaving through the portal, away from monsters' };
        case 'foraging':
            return { ...activity, held: 'gone to find food, with nothing left to eat' };
        case 'defending':
            return { ...activity, held: 'fighting the raiders of a raid on the village' };
        case 'interrupted':
            return { ...activity, held: 'dealing with something that came up' };
        case 'resumed': {
            const { held: _held, ...rest } = activity;
            return rest;
        }
        case 'summoning':
            return { ...activity, doing: `building the ${readable(event.mob)} to fight it` };
        case 'heading':
            return { ...activity, doing: `walking to the ${event.source === 'map' ? '' : 'nearest '}${readable(event.what)}${event.source === 'map' ? ' its explorer map shows' : ''}, to search there` };
        case 'bedtime':
            return { ...activity, held: 'gone to bed with the players' };
        case 'sleepless':
        case 'chest_opened':
        case 'located':
            return activity;
    }
}

/** The activity as the model reads it, after the task it is about. Empty when nothing is known yet. */
export function describeActivity(activity: Activity | null, task: Task, now: number): string {
    if (!activity || activity.task !== describeTask(task)) return '';
    const minutes = Math.floor((now - activity.since) / 60_000);
    return [
        minutes >= 1 ? ` Started ${minutes} min ago.` : '',
        activity.held ? ` On hold: ${activity.held}.` : '',
        activity.doing ? ` Right now: ${activity.doing}.` : '',
        activity.ahead ? ` Steps ahead: ${activity.ahead}${(activity.steps ?? 0) > STEPS_SHOWN ? ` (${activity.steps} in all)` : ''}.` : '',
    ].join('');
}

export function describeStance(stance: Stance): string {
    if (stance.kind === 'stay' && stance.at) return `stay at ${stance.at.x} ${stance.at.y} ${stance.at.z}, where the machine there runs`;
    return stance.kind === 'follow' || stance.kind === 'guard' ? `${stance.kind} ${stance.player}` : stance.kind;
}

export function describeReason(report: Extract<TaskReport, { outcome: 'blocked' }>): string {
    return fill(REASONS[report.reason], { subject: readable(report.subject) });
}

/** A report as the LLM reads it, in the conversation history. */
export function describeReport(report: TaskReport, dropped: readonly Task[]): string {
    if (report.outcome === 'done') {
        const { task } = report;
        // Nothing was dark: say so, or the player is told of torches that were never put down.
        if (task.type === 'build' && task.shape.kind === 'space' && task.shape.mode === 'light' && task.cells?.length === 0) {
            return `TASK DONE: ${describeTask(task)}: it was lit already, no torch was needed.`;
        }
        // What it made, read in the bags: told as it is, or the model makes up what an enchanted item bears.
        if (report.result) return `TASK DONE: ${describeTask(task)}. Now in the bags: ${report.result}. Tell the player that, nothing more.`;
        return `TASK DONE: ${describeTask(task)}.`;
    }
    // Not a failure: there is simply nothing to do until it has grown.
    if (report.reason === 'not_ready' || report.reason === 'resting' || report.reason === 'spent') {
        const waiting = `TASK WAITING: ${describeTask(report.task)}. ${describeReason(report)}. Nothing went wrong: tell the player to ask again later.`;
        return dropped.length > 0 ? `${waiting} Left for later with it: ${dropped.map(describeTask).join('; ')}.` : waiting;
    }
    let text = `TASK BLOCKED: ${describeTask(report.task)}. Reason: ${describeReason(report)}.`;
    if (report.detail.trim()) text += ` Last attempt: ${report.detail.trim().split('\n').slice(-2).join(' ')}`;
    if (dropped.length > 0) text += ` Abandoned with it: ${dropped.map(describeTask).join('; ')}.`;
    return text;
}

/** Turns executor events into occasional chat lines, so the player is never left guessing. */
export class Progress {
    private readonly lines: Readonly<Record<LineKey, string>>;
    private readonly say: (spoken: Spoken) => void;
    /** The names of the game's things in the player's language, for the facts: the lines stay as they are. */
    private readonly names: () => Names;
    private readonly minIntervalMs: number;
    private readonly now: () => number;
    private lastSpokeAt = -Infinity;
    /** The task under way: what a step is said to be for. */
    private task: Task | null = null;

    constructor(options: {
        lines?: ProgressLines;
        say: (spoken: Spoken) => void;
        names?: () => Names;
        minIntervalMs?: number;
        now?: () => number;
    }) {
        this.lines = { ...DEFAULT_LINES, ...options.lines };
        this.say = options.say;
        this.names = options.names ?? (() => ENGLISH);
        this.minIntervalMs = options.minIntervalMs ?? 20_000;
        this.now = options.now ?? Date.now;
    }

    /** Call when anything was just said in chat, so progress lines do not pile on top of it. */
    touch(): void {
        this.lastSpokeAt = this.now();
    }

    line(key: LineKey, values: Readonly<Record<string, string>> = {}): string {
        return fill(this.lines[key], values);
    }

    /** The line and its fact. `facts`: values of the fact that differ from those of the line (a reason the line leaves out). */
    spoken(key: SpokenKey, values: Readonly<Record<string, string>> = {}, facts: Readonly<Record<string, string>> = {}): Spoken {
        return { line: this.line(key, values), fact: fill(FACTS[key], { ...values, ...facts }) };
    }

    /** The line for a finished task, used when the LLM is not there to phrase it. */
    reportLine(report: TaskReport): string {
        const task = describeTask(report.task);
        return report.outcome === 'done'
            ? this.line('done', { task })
            : this.line('blocked', { task, reason: describeReason(report) });
    }

    onEvent(event: ExecutorEvent): void {
        let message: Spoken | null = null;
        switch (event.type) {
            case 'task_started': {
                // The engine says it again each time it comes back to the same task: once is enough.
                const same = this.task !== null && describeTask(this.task) === describeTask(event.task);
                this.task = event.task;
                const { nth, of } = event.task.purpose ?? {};
                if (same || !nth || !of || nth === 1) return;
                message = this.spoken('next', { task: describeTask(event.task), nth: String(nth), of: String(of) }, { task: this.names().text(describeTask(event.task)) });
                break;
            }
            case 'task_finished':
                this.task = null;
                return;
            case 'step_started': {
                // What the step is for, unless it is the very thing asked for.
                const names = this.names();
                const goal = this.task ? goalOf(this.task) : null;
                const own = this.task?.type === 'obtain' && this.task.items.includes(event.step.item);
                const named = this.task ? goalOf(this.task, id => names.of(id)) : null;
                message = this.spoken(
                    event.step.kind,
                    { item: readable(event.step.item), for: goal && !own ? this.line('for', { goal }) : '' },
                    { item: names.of(event.step.item), for: named && !own ? fill(FACTS.for, { goal: named }) : '' },
                );
                break;
            }
            case 'exploring':
                message = this.spoken('exploring', {}, { what: event.searchFor.length > 0 ? event.searchFor.slice(0, 3).map(id => this.names().of(id)).join(' or ') : 'what you need' });
                break;
            case 'foraging':
            case 'defending':
                // Said whatever was said a moment ago: the player sees the bot leave, and has to know why.
                this.touch();
                this.say(this.spoken(event.type, {}, { why: this.names().text(event.why) }));
                return;
            case 'summoning':
                // Said whatever was said a moment ago: it is a warning, and a late one hurts the player.
                this.touch();
                this.say(this.spoken('summoning', { mob: readable(event.mob) }, { mob: this.names().of(event.mob) }));
                return;
            case 'heading':
                // Said whatever was said a moment ago: it is the warning that this is a long way.
                this.touch();
                this.say(this.spoken(event.source === 'map' ? 'charted' : 'heading', { place: readable(event.what), away: String(event.away), way: `to the ${event.way}` }, { place: this.names().of(event.what) }));
                return;
            case 'digging':
            case 'building':
            case 'lighting':
            case 'filling':
                message = this.spoken(event.type, { count: String(event.remaining) });
                break;
            case 'interrupted':
                // Cut short to go to bed: the line that says so follows at once.
                if (event.why === 'bedtime') return;
                message = this.spoken('interrupted', {}, { why: event.why ? `: ${this.names().text(event.why)}` : '' });
                break;
            case 'sheltering':
                message = this.spoken('sheltering', {}, { why: this.names().text(event.why) });
                break;
            case 'withdrawing':
                message = this.spoken('withdrawing', {}, { why: this.names().text(event.why) });
                break;
            case 'resumed':
                message = this.spoken('resumed', {}, { task: this.task ? this.names().text(describeTask(this.task)) : 'the task you were at' });
                break;
            case 'bedtime':
            case 'sleepless':
                // Said whatever was said a moment ago: the player in bed waits on the bot, and has to know whether it comes.
                this.touch();
                this.say(event.type === 'bedtime' ? this.spoken('bedtime', {}, { player: event.player }) : this.spoken('sleepless', { why: SLEEPLESS[event.code] ?? 'no bed would do' }));
                return;
            case 'located':
                // Never held back by the pace of the other lines: what is not certain is said, whatever was said a moment ago.
                if (event.spot.estimate) {
                    this.touch();
                    this.say(this.spoken('uncertain', { why: event.spot.estimate }));
                }
                return;
            default:
                return;
        }
        if (!message.line.trim() || this.now() - this.lastSpokeAt < this.minIntervalMs) return;
        this.touch();
        this.say(message);
    }
}

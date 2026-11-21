import { fieldWord } from './crops.ts';
import type { ExecutorEvent, Stance, Task, TaskBlockReason, TaskReport } from './types.ts';

/** Chat lines said without the LLM. Each can be overridden in the profile under `progress_lines`. */
export const DEFAULT_LINES = {
    mine: 'Getting {item}.',
    hunt: 'Hunting for {item}.',
    craft: 'Crafting {item}.',
    smelt: 'Smelting {item}.',
    exploring: 'Nothing around here, I am looking further.',
    digging: 'Digging, {count} blocks to go.',
    building: 'Building, {count} blocks to go.',
    lighting: 'Placing {count} torches.',
    filling: 'Filling in, {count} blocks to go.',
    interrupted: 'Hold on, something came up.',
    sheltering: 'Monsters I cannot take on: I am digging in until they are gone.',
    resumed: 'Back to it.',
    done: 'Done: {task}.',
    blocked: 'I could not finish ({task}): {reason}.',
    refused: 'I cannot do that.',
} as const;

export type LineKey = keyof typeof DEFAULT_LINES;
export type ProgressLines = Partial<Record<LineKey, string>>;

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
    step_failed: 'getting {subject} kept failing',
    no_chest: 'there is no chest nearby',
    chest_full: 'the nearby chests are full',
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
    not_received: 'I tossed the {subject} on the ground near you but you did not pick it up',
    unreachable: 'could not reach {subject}',
    nothing_to_give: 'no {subject} in the inventory',
    unknown_place: 'the place {subject} is not known',
};

const readable = (name: string) => name.replaceAll('_', ' ');

function fill(template: string, values: Readonly<Record<string, string>>): string {
    return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

function itemsLabel(items: readonly string[] | 'all'): string {
    if (items === 'all') return 'everything';
    const first = items[0] ?? 'nothing';
    // A group (any log, any planks) reads better by its family name.
    return items.length > 1 ? first.replace(/^.*_/, 'any ') : first;
}

export function describeTask(task: Task): string {
    switch (task.type) {
        case 'obtain':
            if (task.trees) return `fell ${task.trees} tree${task.trees > 1 ? 's' : ''} and sow ${task.trees > 1 ? 'them' : 'it'} back`;
            return `obtain ${task.count} ${itemsLabel(task.items)}`;
        case 'give':
            return `give ${task.count ?? 'all'} ${itemsLabel(task.items)} to ${task.player}`;
        case 'store':
            return `store ${task.count ?? 'all'} ${itemsLabel(task.items)} in a chest`;
        case 'come':
            return `come to ${task.player}`;
        case 'goto':
            return `go to ${task.place}`;
        case 'mark':
            return `remember this place as ${task.place}`;
        case 'explore':
            return 'explore';
        case 'breed':
            return `breed ${task.pairs} pair(s) of ${task.mob}`;
        case 'herd':
            return `lead ${task.count} ${task.mob} to ${task.place}`;
        case 'search':
            return `go far looking for ${task.count} ${itemsLabel(task.items)}`;
        case 'recover':
            return `go back for what was dropped at x:${task.at.x} y:${task.at.y} z:${task.at.z}`;
        case 'build': {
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
                        ? `build ${shape.boxes.length} box(es) of blocks`
                        : shape.kind === 'frame'
                          ? `build a ${shape.width}x${shape.height} frame of ${task.block}`
                        : shape.kind === 'single'
                          ? `place one ${task.block}`
                          : `build a ${task.block ? fieldWord(task.block) : task.block} ${shape.kind}`;
            const { where } = task;
            const spot =
                where.kind === 'here'
                    ? ''
                    : where.kind === 'room'
                      ? ' in the room'
                      : where.kind === 'player'
                        ? ` where ${where.player} stands`
                        : where.kind === 'place'
                          ? ` at ${where.place}`
                          : ` next to the nearest ${itemsLabel(where.blocks)}`;
            return what + spot;
        }
        case 'script':
            return task.label;
        case 'fill':
            return `fill the room back in${task.materials ? ` with ${itemsLabel(task.materials)}` : ''}`;
        case 'dig': {
            const { width, length, height, depth } = task.room;
            const { where } = task;
            const spot =
                where.kind === 'here'
                    ? ''
                    : where.kind === 'player'
                      ? ` where ${where.player} stands`
                      : where.kind === 'place'
                        ? ` at ${where.place}`
                        : ` next to the nearest ${itemsLabel(where.blocks)}`;
            const heading = task.direction ? `, heading ${task.direction}` : '';
            return `dig a ${width}x${length}x${height} room${depth > 0 ? ` ${depth} blocks down` : ''}${spot}${heading}`;
        }
    }
}

export function describeStance(stance: Stance): string {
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
        return `TASK DONE: ${describeTask(task)}.`;
    }
    // Not a failure: there is simply nothing to do until it has grown.
    if (report.reason === 'not_ready' || report.reason === 'resting') {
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
    private readonly say: (message: string) => void;
    private readonly minIntervalMs: number;
    private readonly now: () => number;
    private lastSpokeAt = -Infinity;

    constructor(options: {
        lines?: ProgressLines;
        say: (message: string) => void;
        minIntervalMs?: number;
        now?: () => number;
    }) {
        this.lines = { ...DEFAULT_LINES, ...options.lines };
        this.say = options.say;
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

    /** The line for a finished task, used when the LLM is not there to phrase it. */
    reportLine(report: TaskReport): string {
        const task = describeTask(report.task);
        return report.outcome === 'done'
            ? this.line('done', { task })
            : this.line('blocked', { task, reason: describeReason(report) });
    }

    onEvent(event: ExecutorEvent): void {
        let message: string | null = null;
        switch (event.type) {
            case 'step_started':
                message = this.line(event.step.kind, { item: readable(event.step.item) });
                break;
            case 'exploring':
                message = this.line('exploring');
                break;
            case 'digging':
            case 'building':
            case 'lighting':
            case 'filling':
                message = this.line(event.type, { count: String(event.remaining) });
                break;
            case 'interrupted':
                message = this.line('interrupted');
                break;
            case 'sheltering':
                message = this.line('sheltering');
                break;
            case 'resumed':
                message = this.line('resumed');
                break;
            default:
                return;
        }
        if (!message.trim() || this.now() - this.lastSpokeAt < this.minIntervalMs) return;
        this.touch();
        this.say(message);
    }
}

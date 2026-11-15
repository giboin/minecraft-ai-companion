import { AbortedError, Brain, type ChatModel, type ChatTurn } from './brain.ts';
import { Executor } from './executor.ts';
import { resolveItem } from './items.ts';
import { CONSOLIDATED_FACTS, MAX_FACTS, type Memory } from './memory.ts';
import { describe as describeModelAction, describeAtom, liveKnowledge, perceive, runLive } from './model/live.ts';
import { shelter } from './model/methods/shelter.ts';
import type { Condition, Knowledge } from './model/model.ts';
import { plan as modelPlan } from './model/planner.ts';
import { plan } from './planner.ts';
import { describeReport, describeStance, describeTask, Progress, type ProgressLines } from './progress.ts';
import type { TaskRequest, Turn } from './schema.ts';
import type { ExecutorEvent, GameData, Skills, Step, TaskReport, WorldView } from './types.ts';
import { validateTurn } from './validate.ts';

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
    readonly history: ConversationLog;
    readonly model: ChatModel;
    /** The `companion` prompt template and the persona text of the profile. */
    readonly template: string;
    readonly persona: string;
    readonly progressLines?: ProgressLines;
    readonly say: (message: string) => void;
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
    | { readonly type: 'turn'; readonly trigger: 'player' | 'report'; readonly turn: Turn }
    | { readonly type: 'rejected'; readonly errors: readonly string[] }
    | { readonly type: 'said'; readonly text: string }
    /** Nothing left to do or to say: no LLM call pending, queue empty, everything reported. */
    | { readonly type: 'settled' };

type Trigger = { readonly kind: 'player' | 'report'; readonly retried: boolean };

/** Resources worth mentioning to the model when they are in sight. */
const NOTABLE_BLOCKS: readonly (readonly [label: string, blocks: readonly string[]])[] = [
    ['trees', ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log']],
    ['stone', ['stone']],
    ['crafting table', ['crafting_table']],
    ['furnace', ['furnace']],
    ['chest', ['chest']],
];

/** Between two player messages, a report-triggered turn may start new tasks only this many times. */
const MAX_UNPROMPTED_TASK_TURNS = 2;

const stepText = (step: Step) =>
    step.kind === 'craft' ? `craft ${step.item} x${step.times}` : `${step.kind} ${step.item} x${step.count}`;

/**
 * The companion loop. The LLM is asked once per player message and once per finished
 * queue; between the two, the executor works alone.
 */
export class Companion {
    private readonly options: CompanionOptions;
    private readonly brain: Brain;
    private readonly executor: Executor;
    private readonly progress: Progress;

    private speaker: string | null = null;
    private wanted: Trigger | null = null;
    private thinking: AbortController | null = null;
    private thinkingKind: Trigger['kind'] | null = null;
    private looping = false;

    /** Reports the player has not been told about yet. */
    private unreported: TaskReport[] = [];
    /** True when the running tasks were typed as debug commands: reports are then canned lines. */
    private debugOrigin = false;
    private reportTimer: ReturnType<typeof setTimeout> | null = null;
    private unpromptedTaskTurns = 0;
    private factsToConsolidate: string | null = null;
    /** Prototype model (`!model`): its knowledge, and whether one of its runs is going on or was told to stop. */
    private modelKnowledge: Knowledge | null = null;
    private modelRunning = false;
    private modelStopped = false;

    constructor(options: CompanionOptions) {
        this.options = options;
        this.brain = new Brain({
            model: options.model,
            name: options.name,
            template: options.template,
            persona: options.persona,
            ...(options.logPrompt ? { log: options.logPrompt } : {}),
        });
        this.progress = new Progress({
            say: message => {
                options.observe?.({ type: 'said', text: message });
                options.say(message);
            },
            ...(options.progressLines ? { lines: options.progressLines } : {}),
        });
        this.executor = new Executor({
            data: options.data,
            world: options.world,
            skills: options.skills,
            places: options.memory,
            rooms: options.memory,
            emit: event => this.onExecutorEvent(event),
            persist: state => options.memory.saveExecutorState(state),
            ...(options.sleep ? { sleep: options.sleep } : {}),
        });
    }

    /** `resume` continues the queue of a process that was restarted mid-task. */
    start(resume: boolean): void {
        if (resume) {
            this.debugOrigin = true; // nobody asked just now: report with canned lines
            this.executor.restore(this.options.memory.executorState());
        } else {
            this.options.memory.saveExecutorState({ queue: [], stance: { kind: 'free' } });
        }
    }

    // ---- inputs ------------------------------------------------------------------

    async onPlayerMessage(player: string, text: string): Promise<void> {
        if (text.trim().startsWith('!')) {
            await this.debugCommand(player, text.trim());
            return;
        }
        this.speaker = player;
        this.unpromptedTaskTurns = 0;
        await this.options.history.add(player, text);
        this.request('player');
    }

    /** Something happened to the bot that deserves a word (death, restart). */
    async onGameEvent(description: string): Promise<void> {
        await this.options.history.add('system', description);
        this.request('report');
    }

    private onExecutorEvent(event: ExecutorEvent): void {
        this.options.observe?.(event);
        this.progress.onEvent(event);
        if (event.type === 'task_finished') {
            const text = describeReport(event.report, event.dropped);
            this.options.memory.log(text);
            this.unreported.push(event.report);
            void this.options.history.add('system', text);
        } else if (event.type === 'queue_empty') {
            if (this.unreported.length === 0) this.checkSettled();
            else if (this.debugOrigin) this.sayCannedReports();
            else this.request('report');
        }
    }

    // ---- LLM access: one call at a time, the latest player message wins -----------------

    private request(kind: Trigger['kind'], retried = false): void {
        // A player message outranks a pending report: both are in the history, one answer covers them.
        if (!this.wanted || kind === 'player' || retried) this.wanted = { kind, retried };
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
                const trigger = this.wanted;
                this.wanted = null;
                const controller = new AbortController();
                this.thinking = controller;
                this.thinkingKind = trigger.kind;
                try {
                    const turn = await this.brain.think(this.thinkInput(), controller.signal);
                    // A newer player message arrived while generating: this answer is stale.
                    if (controller.signal.aborted) continue;
                    await this.apply(turn, trigger);
                } catch (err) {
                    if (err instanceof AbortedError || controller.signal.aborted) continue;
                    console.error('Companion: the LLM call failed:', err);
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

    private checkSettled(): void {
        if (this.looping || this.wanted || this.unreported.length > 0 || this.modelRunning) return;
        if (this.executor.state().queue.length > 0) return;
        this.options.observe?.({ type: 'settled' });
    }

    private onReportTimeout(): void {
        this.reportTimer = null;
        if (this.unreported.length === 0) return;
        // The LLM is too slow or busy: tell the player now, and drop the pending report turn.
        if (this.thinkingKind === 'report') this.thinking?.abort();
        if (this.wanted?.kind === 'report') this.wanted = null;
        this.sayCannedReports();
    }

    private sayCannedReports(): void {
        const reports = this.unreported;
        this.clearReports();
        // One line for a clean run, the blocked ones in full.
        const blocked = reports.filter(report => report.outcome === 'blocked');
        const lines = blocked.length > 0 ? blocked : reports.slice(-1);
        for (const report of lines) this.say(this.progress.reportLine(report));
        void this.options.history.add('system', 'The player has been told about the tasks above.');
        this.checkSettled();
    }

    private clearReports(): void {
        this.unreported = [];
        if (this.reportTimer) clearTimeout(this.reportTimer);
        this.reportTimer = null;
    }

    private say(message: string): void {
        this.options.observe?.({ type: 'said', text: message });
        this.progress.touch();
        this.options.say(message);
    }

    // ---- prompt ------------------------------------------------------------------

    private thinkInput() {
        const { history, memory } = this.options;
        return {
            turns: history.getHistory(),
            summary: history.memory,
            facts: this.speaker ? memory.facts(this.speaker) : [],
            places: memory.placeNames(),
            state: this.stateText(),
        };
    }

    private stateText(): string {
        const { world } = this.options;
        const vitals = world.vitals();
        const inventory = Object.entries(world.inventory())
            .map(([item, count]) => `${item} ${count}`)
            .join(', ');
        const { queue, stance } = this.executor.state();
        const [current, ...queued] = queue;
        const surroundings = world.surroundings();
        const inSight = NOTABLE_BLOCKS.filter(([, blocks]) => blocks.some(block => surroundings.nearbyBlocks.has(block)))
            .map(([label]) => label)
            .join(', ');
        const position = world.position();
        const room = this.options.memory.last();
        return [
            `[STATE] Health ${vitals.health}/20, food ${vitals.food}/20, ${vitals.night ? 'night' : 'day'}. Position ${position.x} ${position.y} ${position.z}.`,
            `Inventory: ${inventory || 'empty'}.`,
            `Current task: ${current ? describeTask(current) : 'none'}${queued.length > 0 ? `, then: ${queued.map(describeTask).join('; ')}` : ''}.`,
            `Stance: ${describeStance(stance)}.`,
            `In sight: ${inSight || 'nothing notable'}.`,
            ...(room ? [`Last room you dug: ${room.room.width} wide, ${room.room.length} long, ${room.room.height} high.`] : []),
        ].join('\n');
    }

    // ---- applying a turn ---------------------------------------------------------

    private async apply(turn: Turn, trigger: Trigger): Promise<void> {
        const { history, memory, data, world, name } = this.options;
        const validation = validateTurn(turn, {
            data,
            world,
            player: this.speaker,
            knownPlaces: memory.placeNames(),
            hasRoom: memory.last() !== undefined,
        });

        this.options.observe?.({ type: 'turn', trigger: trigger.kind, turn });
        if (!validation.ok) {
            this.options.observe?.({ type: 'rejected', errors: validation.errors });
            await history.add(name, JSON.stringify(turn));
            if (!trigger.retried) {
                await history.add(
                    'system',
                    `REJECTED, nothing was said or done: ${validation.errors.join(' ')} Answer again; if it cannot be done, say so in "reply" with no tasks.`,
                );
                this.request(trigger.kind, true);
            } else {
                this.say(this.progress.line('refused', { reason: validation.errors[0] ?? '' }));
                await history.add('system', 'The player was told it could not be done.');
            }
            return;
        }

        // A turn nobody asked for may not chain tasks forever.
        let tasks = validation.tasks;
        let queueMode = turn.queue;
        let stance = validation.stance;
        if (trigger.kind === 'report') {
            // Nobody asked anything: the only initiative allowed is a way around a blocked task.
            const blocked = this.unreported.some(report => report.outcome === 'blocked');
            if (!blocked || (tasks.length > 0 && ++this.unpromptedTaskTurns > MAX_UNPROMPTED_TASK_TURNS)) tasks = [];
            if (tasks.length === 0) queueMode = 'keep';
            stance = null;
        }

        await history.add(name, JSON.stringify(turn));
        if (turn.reply.trim()) this.say(turn.reply.trim());
        this.clearReports();

        if (turn.remember.length > 0 && this.speaker) {
            if (memory.addFacts(this.speaker, turn.remember)) this.factsToConsolidate = this.speaker;
        }
        if (stance) await this.executor.setStance(stance);
        if (queueMode !== 'replace') {
            // Small models tend to repeat the running tasks when asked how it is going.
            const queued = new Set(this.executor.state().queue.map(task => JSON.stringify(task)));
            tasks = tasks.filter(task => !queued.has(JSON.stringify(task)));
        }
        if (queueMode === 'replace' || tasks.length > 0) {
            this.debugOrigin = false;
            await this.executor.submit(queueMode === 'replace' ? 'replace' : 'append', tasks);
        }
        await history.save();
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

    // ---- prototype of the single model, see model/ ----------------------------------------

    /** !model [plan] has <item> [count]  |  !model [plan] shelter <width> <length> <height> <block> */
    private startModel(player: string, args: readonly string[]): void {
        const { data, world, skills } = this.options;
        const know = (this.modelKnowledge ??= liveKnowledge(data));
        const planOnly = args[0] === 'plan';
        const [kind, ...rest] = planOnly ? args.slice(1) : args;
        let goal: Condition;
        if (kind === 'has' && rest[0] && data.hasItem(rest[0])) {
            goal = { kind: 'has', item: rest[0], count: Number(rest[1] ?? 1) };
        } else if (kind === 'shelter' && rest.length === 4 && data.isBlock(rest[3] ?? '')) {
            const [width = 4, length = 4, height = 4] = rest.slice(0, 3).map(Number);
            goal = shelter.expand({ frame: { origin: world.position(), facing: world.facing() }, width, length, height, block: rest[3] ?? '' });
        } else {
            this.say('Usage: !model [plan] has <item> [count] | !model [plan] shelter <width> <length> <height> <block>');
            return;
        }
        if (planOnly) {
            const planned = modelPlan(goal, perceive(goal, know, world, player), know);
            this.say(
                planned.ok
                    ? `[model] ${planned.actions.length} action(s): ${planned.actions.slice(0, 14).map(action => describeModelAction(action, know)).join(' > ')}`
                    : `[model] blocked: no way to get ${describeAtom(planned.stuck)}.`,
            );
            return;
        }
        if (this.modelRunning) {
            this.say('[model] already running, !stop first.');
            return;
        }
        this.modelRunning = true;
        this.modelStopped = false;
        // A stance (follow, guard) would fight the run for the bot's legs.
        void this.executor
            .setStance({ kind: 'free' })
            .then(() => runLive(goal, { know, world, skills, player, say: message => this.say(message), stopped: () => this.modelStopped }))
            .catch(err => this.say(`[model] crashed: ${err instanceof Error ? err.message : String(err)}`))
            .finally(() => {
                this.modelRunning = false;
                this.checkSettled();
            });
    }

    // ---- debug commands, typed by the player, no LLM involved ----------------------------

    private async debugCommand(player: string, text: string): Promise<void> {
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
            case 'store':
                tasks.push({ type: command, item: first, count });
                break;
            case 'goto':
            case 'mark':
                tasks.push({ type: command, place: first });
                break;
            case 'come':
            case 'explore':
                tasks.push({ type: command });
                break;
            case 'build': {
                // !build <shape> [block] [numbers…] [player|place|block|room] [direction]
                const shapes = ['single', 'wall', 'floor', 'pillar', 'hole', 'box', 'hollow_box', 'fill_space', 'light_space'] as const;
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
                    shape === 'wall'
                        ? { width: n1, length: null, height: n2 }
                        : shape === 'pillar'
                          ? { width: null, length: null, height: n1 }
                          : { width: n1, length: n2, height: n3 };
                tasks.push({ type: 'build', shape, block, ...sizes, at: names[0] ?? null, direction, boxes: [] });
                break;
            }
            case 'dig': {
                const [width, length, height, depth = 0] = args.slice(0, 4).map(Number);
                // What follows the numbers: a direction and/or a location, in any order.
                const directions = ['north', 'south', 'east', 'west'] as const;
                const rest = args.slice(4);
                const direction = directions.find(name => rest.includes(name)) ?? null;
                const at = rest.find(word => !directions.some(name => name === word)) ?? null;
                if (width === undefined || length === undefined || height === undefined || args.length < 3) {
                    this.say('Usage: !dig <width> <length> <height> [depth] [player|place|block] [north|south|east|west]');
                    return;
                }
                tasks.push({ type: 'dig', width, length, height, depth, at, direction });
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
                if (this.modelRunning) {
                    this.modelStopped = true;
                    await this.options.skills.stop();
                }
                break;
            case 'plan': {
                const resolved = resolveItem(first, data);
                if (!resolved.ok) {
                    this.say(`Unknown item "${first}". Closest: ${resolved.suggestions.join(', ') || 'none'}.`);
                    return;
                }
                const planned = plan([{ items: resolved.items, count: count ?? 1 }], world.inventory(), world.surroundings(), data);
                this.say(
                    planned.ok
                        ? `Plan: ${planned.steps.map(stepText).join(' > ') || 'nothing to do'}`
                        : `No plan: ${planned.reason} (${planned.item})`,
                );
                return;
            }
            case 'model':
                this.startModel(player, args);
                return;
            case 'state':
                this.say(this.stateText().replaceAll('\n', ' '));
                return;
            default:
                this.say('Commands: !obtain !give !store !come !goto !mark !explore !dig !build !stance !stop !plan !state');
                return;
        }

        const validation = validateTurn(
            { queue, tasks, stance, remember: [], reply: '' },
            { data, world, player, knownPlaces: memory.placeNames(), hasRoom: memory.last() !== undefined },
        );
        if (!validation.ok) {
            this.say(validation.errors.join(' '));
            return;
        }
        this.debugOrigin = true;
        if (validation.stance) await this.executor.setStance(validation.stance);
        if (queue === 'replace' || validation.tasks.length > 0) await this.executor.submit(queue, validation.tasks);
        this.say(command === 'stop' ? 'Stopped.' : `OK: ${text}`);
    }
}

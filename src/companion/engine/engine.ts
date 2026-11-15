// The engine: a queue of tasks, each turned into a condition, and one loop that makes
// conditions true: perceive, plan, do the first action, perceive again. Nothing is kept
// between two turns but the queue, so an interruption, a failed gesture or a restart need
// no special handling. No LLM in here.
import { fillColumns, roomCells, roomFrame, torchSpots } from '../room.ts';
import { BUILD_LIMITS, type Frame, orderCells, type PlannedCell, shapeCells, spaceCells, toWorld } from '../shapes.ts';
import { INSIDE, OUTSIDE } from '../types.ts';
import type {
    DigLocation,
    ExecutorEvent,
    ExecutorState,
    GameData,
    ItemName,
    Places,
    Position,
    Rooms,
    SkillOutcome,
    Skills,
    Stance,
    StepInfo,
    Task,
    TaskBlockReason,
    TaskReport,
    WorldView,
} from '../types.ts';
import { indexOf, knowledgeOf } from './knowledge.ts';
import { type Action, AIR, all, type Atom, type Condition, count, has, held, holds, type Knowledge, type State, unmet } from './model.ts';
import { perceive, relevantKinds } from './perception.ts';
import { plan, type PlanResult } from './planner.ts';

export interface EngineDeps {
    readonly data: GameData;
    readonly world: WorldView;
    readonly skills: Skills;
    readonly places: Places;
    readonly rooms: Rooms;
    readonly emit: (event: ExecutorEvent) => void;
    /** Called on every change of queue or stance, so a restarted process can resume. */
    readonly persist: (state: ExecutorState) => void;
    readonly sleep?: (ms: number) => Promise<void>;
}

/** Shortest pause between two gestures. The action manager kills the process on faster loops. */
const STEP_PAUSE_MS = 500;
const FAILURE_PAUSE_MS = 1500;
/** Time left to a reflex of the body (drowning, fire) to take over after it interrupted a gesture. */
const INTERRUPTION_PAUSE_MS = 1000;
const IDLE_POLL_MS = 300;
/** Time given to the inventory to catch up with a gesture. */
const SETTLE_MS = 2500;
const HALT_RETRY_MS = 200;
const MAX_STEP_FAILURES = 3;
const PICKUP_MS = 3000;
/** How far from a shelter its "outside" spot is: room for a field or a pen. */
const CLEARANCE = 12;
const HEARTH_REACH = 6;
const MAX_EXPLORE_HOPS = 12;
const MAX_TUNNEL_STRETCHES = 48;
const ARRIVAL_DISTANCE = 4;
/** What digging leaves in the bags and that fills a hole without falling or flowing. */
const FILLERS = /^(cobblestone|dirt|stone|deepslate|cobbled_deepslate|granite|diorite|andesite|tuff|netherrack)$/;

// Standing goals: kept true whatever the bot is doing, the first one first.
const SURVIVAL: readonly Atom[] = [
    // Running out of breath: nothing else matters until the head is out of the water.
    { kind: 'breath', min: 10 },
    // Weak and within reach of a monster: get away.
    { kind: 'safe', health: 8, within: 12 },
    // A monster close by: deal with it.
    { kind: 'clear', within: 6 },
    // Hungry: eat, and go and find food when the bags are empty.
    { kind: 'fed', min: 14 },
];
/** A rule of the trade: digging in the dark with torches in the bags, the bot lights its way. */
const LIT: Atom = { kind: 'lit', min: 8 };
const THREAT_RANGE = 16;
/** How often a running gesture is checked against the standing goals. */
const WATCH_MS = 700;
/** After this many attempts in a row that did not restore safety, the task goes on for a while. */
const MAX_STRUGGLES = 4;
const STRUGGLE_COOLDOWN_MS = 15_000;

/** Marks one run of the loop; cancelling it makes every await point bail out. */
interface Run {
    cancelled: boolean;
}

type Verdict = 'done' | 'cancelled' | { readonly reason: TaskBlockReason; readonly subject: string; readonly detail: string };
type CellWork = 'digging' | 'building' | 'lighting' | 'filling';

const blocked = (reason: TaskBlockReason, subject: string, detail = ''): Verdict => ({ reason, subject, detail });
const cell = (at: Position, blocks: readonly string[]): Atom => ({ kind: 'block', at: { x: at.x, y: at.y, z: at.z }, blocks });

/** Two actions with the same key are the same attempt, whatever the quantities. */
function actionKey(action: Action): string {
    switch (action.op) {
        case 'craft':
            return `craft:${action.recipe}`;
        case 'mine':
        case 'hunt':
            return `${action.op}:${action.item}`;
        case 'smelt':
            return `smelt:${action.output}`;
        case 'give':
        case 'store':
            return `${action.op}:${action.item}`;
        case 'place':
        case 'dig':
            return 'cells';
        case 'use':
            return action.at === null ? `use:${action.use}` : 'cells';
        default:
            return action.op;
    }
}

const STAYS_PUT = new Set<Action['op']>(['craft', 'smelt', 'put', 'collect']);

/**
 * A station taken back only to be put down again before the bot goes anywhere stays where it
 * is. The plan is right on paper (the table is counted in the bags, then used), but carried
 * out one action at a time it would pick the table up and put it down for ever.
 */
export function withoutChurn(actions: readonly Action[]): readonly Action[] {
    let plan = actions;
    for (;;) {
        const first = plan[0];
        if (first?.op !== 'collect') return plan;
        const again = plan.findIndex((action, index) => index > 0 && action.op === 'put' && action.block === first.block);
        if (again < 0 || !plan.slice(1, again).every(action => STAYS_PUT.has(action.op))) return plan;
        plan = plan.filter((_, index) => index !== 0 && index !== again);
    }
}

export function describeAction(action: Action, know: Knowledge): string {
    switch (action.op) {
        case 'craft':
            return `craft ${know.recipes[action.recipe]?.item ?? '?'} x${action.times}`;
        case 'mine':
            return `mine ${action.item} x${action.count}`;
        case 'smelt':
            return `smelt ${action.output} x${action.count}`;
        case 'hunt':
            return `hunt ${action.item} x${action.count}`;
        case 'explore':
            return action.what.length > 0 ? `explore for ${action.what[0]}` : 'explore';
        case 'prospect':
            return `dig for ${action.what[0] ?? 'ore'}`;
        case 'place':
        case 'put':
            return `place ${action.block}`;
        case 'collect':
            return `take back ${action.block}`;
        case 'use': {
            const entry = know.uses[action.use];
            const tool = entry?.tools[0] ?? '?';
            return action.at === null && entry && entry.on !== 'any' ? `use ${tool} on ${entry.on[0]}` : `use ${tool}`;
        }
        case 'useOnEntity': {
            const entry = know.entityUses[action.use];
            return `use ${entry?.tools[0] ?? '?'} on ${entry?.on ?? '?'}`;
        }
        case 'consume':
            return `eat ${action.item}`;
        case 'give':
        case 'store':
            return `${action.op} ${action.item} x${action.count}`;
        default:
            return action.op;
    }
}

/** The plan for a condition from where the bot is now, without doing anything. */
export function dryRun(condition: Condition, world: WorldView, data: GameData): { readonly result: PlanResult; readonly know: Knowledge } {
    const know = knowledgeOf(data);
    return { result: plan(condition, perceive([condition], { world, know, ledger: {} }), know), know };
}

/**
 * Runs a queue of tasks with no LLM in the loop. Every turn it plans again from what it
 * perceives, so a task that was interrupted, restarted or half done simply continues.
 */
export class Engine {
    private readonly deps: EngineDeps;
    private readonly know: Knowledge;
    private readonly sleep: (ms: number) => Promise<void>;
    private queue: Task[] = [];
    private stance: Stance = { kind: 'free' };
    private run: Run | null = null;
    private loop: Promise<void> | null = null;
    private inStance = false;
    private ledger: Record<string, number> = {};
    private entries = 0;
    /** Crafting tables and furnaces the bot put down and has not taken back yet. */
    private stations: { block: string; at: Position }[] = [];
    /** Set when a station could not be put down where the bot stands (up a tree, on a ledge). */
    private clumsy = false;
    private puts = 0;
    private struggles = 0;
    private calmUntil = 0;
    private readonly idleWatch: ReturnType<typeof setInterval>;

    constructor(deps: EngineDeps) {
        this.deps = deps;
        this.know = knowledgeOf(deps.data);
        this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
        // With nothing to do the loop is not running: something still has to notice a monster.
        this.idleWatch = setInterval(() => {
            if (!this.loop && this.endangered()) this.start(true);
        }, WATCH_MS);
        this.idleWatch.unref();
    }

    dispose(): void {
        clearInterval(this.idleWatch);
    }

    state(): ExecutorState {
        return { queue: [...this.queue], stance: this.stance };
    }

    currentTask(): Task | null {
        return this.queue[0] ?? null;
    }

    /** Pick up where a previous process left off. */
    restore(state: ExecutorState): void {
        this.queue = [...state.queue];
        this.stance = state.stance;
        this.start();
    }

    /** Replace the queue (an empty list stops everything) or add tasks behind it. */
    async submit(mode: 'replace' | 'append', tasks: readonly Task[]): Promise<void> {
        if (mode === 'replace') {
            await this.halt();
            this.queue = [...tasks];
        } else {
            this.queue.push(...tasks);
        }
        this.changed();
    }

    async setStance(stance: Stance): Promise<void> {
        this.stance = stance;
        this.changed();
    }

    /** Wait until the queue is empty and no stance keeps the loop alive. */
    async settled(): Promise<void> {
        while (this.loop) await this.loop;
    }

    private changed(): void {
        this.deps.persist(this.state());
        if (!this.loop) this.start();
        // A stance gesture never ends by itself: cut it so the loop sees the change.
        else if (this.inStance) void this.deps.skills.stop();
    }

    private start(forDanger = false): void {
        if (this.loop) return;
        if (!forDanger && this.queue.length === 0 && this.stance.kind === 'free') return;
        const run: Run = { cancelled: false };
        this.run = run;
        this.loop = this.drive(run, forDanger).finally(() => {
            if (this.run === run) {
                this.run = null;
                this.loop = null;
            }
        });
    }

    private async halt(): Promise<void> {
        const loop = this.loop;
        if (!loop || !this.run) return;
        this.run.cancelled = true;
        // A gesture may start right after the stop request: ask again until the loop has ended.
        let ended = false;
        void loop.then(() => {
            ended = true;
        });
        while (!ended) {
            await this.deps.skills.stop();
            await Promise.race([loop, this.sleep(HALT_RETRY_MS)]);
        }
    }

    // ---- main loop ---------------------------------------------------------------

    private async drive(run: Run, forDanger: boolean): Promise<void> {
        // A loop woken by a monster has no queue to announce the end of.
        let announcedEmpty = forDanger;
        while (!run.cancelled) {
            const urgent = await this.survive(run);
            if (urgent === 'cancelled') return;
            if (urgent === 'acted') continue;

            const task = this.queue[0];
            if (task) {
                announcedEmpty = false;
                this.deps.emit({ type: 'task_started', task });
                const verdict = await this.runTask(task, run);
                if (run.cancelled || verdict === 'cancelled') return;
                let report: TaskReport;
                let dropped: Task[] = [];
                if (verdict === 'done') {
                    this.queue.shift();
                    report = { outcome: 'done', task };
                } else if (task.type === 'recover') {
                    // Not getting its things back does not stop the bot from doing what it was asked.
                    this.queue.shift();
                    report = { outcome: 'blocked', task, ...verdict };
                } else {
                    // What follows a blocked task usually depends on it (obtain, then give).
                    dropped = this.queue.splice(0).slice(1);
                    report = { outcome: 'blocked', task, ...verdict };
                }
                this.deps.persist(this.state());
                this.deps.emit({ type: 'task_finished', report, dropped });
                await this.sleep(STEP_PAUSE_MS);
                continue;
            }
            if (!announcedEmpty) {
                announcedEmpty = true;
                this.deps.emit({ type: 'queue_empty' });
            }
            if (this.stance.kind === 'free') return;
            if (!(await this.waitIdle(run)) || this.queue.length > 0) continue;
            this.inStance = true;
            try {
                await this.watched(this.holdStance(this.stance));
            } finally {
                this.inStance = false;
            }
            // Interrupted by a danger, a new task or a new stance: let it settle, then look again.
            await this.sleep(INTERRUPTION_PAUSE_MS);
        }
    }

    /** What the bot does when it has nothing to do: a gesture that only ends when it is cut. */
    private holdStance(stance: Stance): Promise<SkillOutcome | void> {
        const { skills } = this.deps;
        switch (stance.kind) {
            case 'follow':
                return skills.follow(stance.player);
            case 'guard':
                return skills.guard(stance.player);
            case 'stay':
                return skills.stay();
            case 'free':
                return Promise.resolve();
        }
    }

    /** Resolve once no gesture is running. False when the run was cancelled meanwhile. */
    private async waitIdle(run: Run): Promise<boolean> {
        while (!run.cancelled && !this.deps.skills.isIdle()) await this.sleep(IDLE_POLL_MS);
        return !run.cancelled;
    }

    /**
     * Run one gesture and wait out whatever interrupted it.
     * Null means the run was cancelled; `interrupted` means "try again", not a failure.
     */
    private async gesture(run: Run, action: () => Promise<SkillOutcome>, urgent = false): Promise<SkillOutcome | null> {
        if (!(await this.waitIdle(run)) || run.cancelled) return null;
        const outcome = await (urgent ? action() : this.watched(action()));
        if (run.cancelled) return null;
        if (outcome.interrupted) {
            this.deps.emit({ type: 'interrupted' });
            await this.sleep(INTERRUPTION_PAUSE_MS);
            if (!(await this.waitIdle(run))) return null;
            this.deps.emit({ type: 'resumed' });
        }
        return outcome;
    }

    // ---- standing goals ----------------------------------------------------------

    /** True when a standing goal is broken right now. Cheap: it is asked several times a second. */
    private endangered(): boolean {
        if (Date.now() < this.calmUntil) return false;
        const state = this.perceive(SURVIVAL);
        return SURVIVAL.some(goal => !holds(goal, state, this.know));
    }

    /** Let a gesture run, cutting it short as soon as a standing goal breaks. */
    private async watched<T>(gesture: Promise<T>): Promise<T> {
        const watch = setInterval(() => {
            if (this.endangered()) void this.deps.skills.stop();
        }, WATCH_MS);
        try {
            return await gesture;
        } finally {
            clearInterval(watch);
        }
    }

    /** Restore the first broken standing goal, one action at a time. */
    private async survive(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        if (!this.endangered()) {
            this.struggles = 0;
            return 'calm';
        }
        const state = this.perceive(SURVIVAL);
        const broken = SURVIVAL.find(goal => !holds(goal, state, this.know));
        const planned = broken ? plan(broken, state, this.know) : null;
        const action = planned?.ok ? planned.actions[0] : undefined;
        // Out of options, or going round in circles: carry on with the task for a while.
        // Only a danger that will not go away is given up on: finding food takes as many steps as it takes.
        const danger = broken !== undefined && broken.kind !== 'fed';
        if (!action || (danger && ++this.struggles > MAX_STRUGGLES)) {
            this.struggles = 0;
            this.calmUntil = Date.now() + STRUGGLE_COOLDOWN_MS;
            return 'calm';
        }
        const outcome = await this.gesture(run, () => this.perform(action, [action], state), true);
        if (!outcome) return 'cancelled';
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }

    // ---- tasks: what was asked, as a condition -----------------------------------

    private perceive(conditions: readonly Condition[]): State {
        return perceive(conditions, { world: this.deps.world, know: this.know, ledger: this.ledger, placed: this.stations.map(station => station.block), stationsFromBags: this.clumsy });
    }

    /** A fresh counter in the ledger. */
    private entry(): string {
        return `e${++this.entries}`;
    }

    private runTask(task: Task, run: Run): Promise<Verdict> {
        const { world, places } = this.deps;
        switch (task.type) {
            case 'obtain':
                return this.pursue(has(task.items, task.count), run);
            case 'give': {
                if (world.distanceToPlayer(task.player) === null) return Promise.resolve(blocked('player_not_found', task.player));
                return this.hand(task.items, task.count, { player: task.player }, run);
            }
            case 'store':
                if (!world.chestNearby()) return Promise.resolve(blocked('no_chest', 'chest'));
                return this.hand(task.items, task.count, 'chest', run);
            case 'come':
                return this.pursue({ kind: 'near', to: { player: task.player }, within: ARRIVAL_DISTANCE }, run);
            case 'goto': {
                const target = places.get(task.place);
                if (!target) return Promise.resolve(blocked('unknown_place', task.place));
                return this.pursue({ kind: 'near', to: { pos: target }, within: ARRIVAL_DISTANCE }, run, { subject: task.place });
            }
            case 'mark':
                places.set(task.place, world.position());
                return Promise.resolve('done');
            case 'explore':
                return this.pursue({ kind: 'explored', key: this.entry(), hops: 1 }, run);
            case 'recover':
                // One try: a place that killed the bot once is not worth insisting on.
                return this.pursue({ kind: 'near', to: { pos: task.at }, within: 2 }, run, { subject: 'your things', patience: 1 }).then(async verdict => {
                    // Standing there is enough: what lies on the ground is picked up by itself.
                    if (verdict === 'done') await this.sleep(PICKUP_MS);
                    return verdict;
                });
            case 'dig':
                return this.dig(task, run);
            case 'build':
                return this.build(task, run);
            case 'light':
                return this.light(run);
            case 'fill':
                return this.fill(task.materials, run);
        }
    }

    /** Give or store what is carried: one counter per kind of item, so that what was really handed over is known. */
    private hand(items: readonly ItemName[] | 'all', limit: number | null, to: 'chest' | { player: string }, run: Run): Promise<Verdict> {
        const inventory = this.deps.world.inventory();
        const names = items === 'all' ? Object.keys(inventory) : items;
        let remaining = limit ?? Infinity;
        const parts: Atom[] = [];
        for (const item of names) {
            const take = Math.min(inventory[item] ?? 0, remaining);
            if (take <= 0) continue;
            parts.push({ kind: 'delivered', key: this.entry(), to, item, count: take });
            remaining -= take;
        }
        if (parts.length === 0) return Promise.resolve(blocked('nothing_to_give', items === 'all' ? 'inventory' : (items[0] ?? '')));
        return this.pursue(all(parts), run);
    }

    private async dig(task: Extract<Task, { type: 'dig' }>, run: Run): Promise<Verdict> {
        const { world } = this.deps;
        // The site is fixed when the task starts, and saved: a restarted process digs the same room.
        let site = task.site;
        if (!site) {
            const arrival = await this.goToLocation(task.where, run);
            if (arrival !== 'done') return arrival;
            site = { origin: world.position(), facing: task.direction ?? world.facing() };
            this.queue[0] = { ...task, site };
            this.deps.persist(this.state());
            // Remember which blocks were rock: lighting and filling the room later rely on it.
            const planned = roomCells(task.room, site);
            const solid = [...planned.stairs, ...planned.room].filter(position => world.solidCount([position]) === 1);
            this.deps.rooms.save({ room: task.room, site, dug: solid });
        }
        const { stairs, room } = roomCells(task.room, site);
        return this.pursue(all([...stairs, ...room].map(position => cell(position, [AIR]))), run, { work: 'digging', subject: 'room' });
    }

    /** Lay a build out into cells, once, when the task starts. */
    private async layOut(task: Extract<Task, { type: 'build' }>, run: Run): Promise<readonly PlannedCell[] | Verdict> {
        const { data, world, rooms } = this.deps;
        let frame: Frame;
        if (task.where.kind === 'room') {
            const record = rooms.last();
            if (!record) return blocked('no_room', 'room');
            frame = roomFrame(record.room, record.site);
        } else {
            const arrival = await this.goToLocation(task.where, run);
            if (arrival !== 'done') return arrival;
            frame = { origin: world.position(), facing: task.direction ?? world.facing() };
        }

        let cells: PlannedCell[];
        if (task.shape.kind === 'space') {
            const record = rooms.last();
            // Inside a room the bot dug itself, its own record is better than what it can see:
            // it knows the stairs, and which blocks were rock.
            const inOwnRoom = record?.dug.some(
                position => Math.hypot(position.x - frame.origin.x, position.y - frame.origin.y, position.z - frame.origin.z) <= 2,
            );
            const space = inOwnRoom ? [] : world.openSpace(frame.origin, BUILD_LIMITS.cells);
            if (space === null) return blocked('too_big', 'space');
            if (space.length === 0) {
                // Nothing enclosed in sight: what is meant is the room dug earlier, if there is one.
                if (!record) return blocked('no_space', 'space');
                return task.shape.mode === 'light' ? this.light(run) : this.fill(task.block ? [task.block] : null, run);
            }
            let block = task.block;
            if (!block) {
                // "Fill it in" with no material: the building block carried in the largest quantity.
                const inventory = world.inventory();
                block =
                    Object.keys(inventory)
                        .filter(item => FILLERS.test(item) && data.isBlock(item))
                        .sort((a, b) => (inventory[b] ?? 0) - (inventory[a] ?? 0))[0] ?? null;
                if (!block) return blocked('missing_blocks', String(space.length));
            }
            cells = spaceCells(space, task.shape.mode, block, frame.origin);
        } else {
            const block = task.block ?? AIR;
            const passable = data.isWalkThrough(block);
            cells = shapeCells(task.shape, frame, block, passable);
            // One thing to put down goes where there is room for it: next to what is already there.
            if (task.shape.kind === 'single' && block === 'fire') cells = [{ ...this.hearth(frame), block }];
            else if (task.shape.kind === 'single' && !passable) cells = [{ ...this.freeSpot(frame, block.endsWith('_bed')), block }];
        }
        if (cells.length > BUILD_LIMITS.cells) return blocked('too_big', String(cells.length));
        return orderCells(cells, world.position());
    }

    private async build(task: Extract<Task, { type: 'build' }>, run: Run): Promise<Verdict> {
        let cells = task.cells;
        if (!cells) {
            const laidOut = await this.layOut(task, run);
            if (!Array.isArray(laidOut)) return laidOut as Verdict;
            cells = laidOut as readonly PlannedCell[];
            this.queue[0] = { ...task, cells };
            this.deps.persist(this.state());
        }
        const work: CellWork = task.shape.kind !== 'space' ? 'building' : task.shape.mode === 'light' ? 'lighting' : 'filling';
        // Inside a frame the cells are empty, until a fire lit in an obsidian one fills them: both are fine.
        const inside = task.shape.kind === 'frame' ? [AIR, 'nether_portal'] : [AIR];
        // A bed is a bed, whatever the colour of the wool that was at hand.
        const beds = this.deps.data.itemNames().filter(item => item.endsWith('_bed'));
        // A fire is a fire, and in a portal frame it turns into a portal.
        const accepted = (block: string) => (block === AIR ? inside : block === 'fire' ? ['fire', 'nether_portal'] : block.endsWith('_bed') ? beds : [block]);
        const verdict = await this.pursue(all(cells.map(planned => cell(planned, accepted(planned.block)))), run, { work, subject: 'build' });
        // A shelter has an inside: remember where, so that what comes next can be put there.
        if (verdict === 'done' && task.shape.kind === 'box' && task.shape.hollow) {
            const floor = cells.reduce((lowest, planned) => Math.min(lowest, planned.y), Infinity);
            const middle = (pick: (planned: PlannedCell) => number) => Math.round(cells.reduce((sum, planned) => sum + pick(planned), 0) / cells.length);
            this.deps.places.set(INSIDE, { x: middle(planned => planned.x), y: floor + 1, z: middle(planned => planned.z) });
            const east = cells.reduce((furthest, planned) => Math.max(furthest, planned.x), -Infinity);
            this.deps.places.set(OUTSIDE, { x: east + CLEARANCE, y: floor, z: middle(planned => planned.z) });
        }
        return verdict;
    }

    /** Torches in the last room dug. */
    private light(run: Run): Promise<Verdict> {
        const record = this.deps.rooms.last();
        if (!record) return Promise.resolve(blocked('no_room', 'room'));
        const spots = torchSpots(record.room, record.site);
        return this.pursue(all(spots.map(spot => cell(spot, ['torch']))), run, { work: 'lighting', subject: 'torch' });
    }

    /** Put back what was dug out of the last room, from its far end towards the way out. */
    private fill(materials: readonly ItemName[] | null, run: Run): Promise<Verdict> {
        const { data, world, rooms } = this.deps;
        const record = rooms.last();
        if (!record) return Promise.resolve(blocked('no_room', 'room'));
        // Only what is still open: a cell that already holds something is left as it is.
        const cells = fillColumns(record.room, record.site, record.dug)
            .flatMap(column => column.cells)
            .filter(position => world.solidCount([position]) === 0);
        const open = cells.length;
        const inventory = world.inventory();
        // Asked for a material: what is missing gets fetched. Otherwise use what the digging left in the bags.
        const usable = materials ?? Object.keys(inventory).filter(item => FILLERS.test(item) && data.isBlock(item));
        const carried = usable.reduce((sum, item) => sum + (inventory[item] ?? 0), 0);
        if (!materials && carried < open) return Promise.resolve(blocked('missing_blocks', String(open - carried)));
        return this.pursue(all(cells.map(position => cell(position, usable))), run, { work: 'filling', subject: 'room' });
    }

    /** Walk to where something is to be dug or built. The spot is looked up now, not when the task was queued. */
    private goToLocation(where: DigLocation, run: Run): Promise<Verdict> {
        const { world, places } = this.deps;
        let target: Position | null | undefined;
        let subject: string;
        switch (where.kind) {
            case 'here':
                return Promise.resolve('done');
            case 'player':
                subject = where.player;
                target = world.playerPosition(where.player);
                if (!target) return Promise.resolve(blocked('player_not_found', subject));
                break;
            case 'place':
                subject = where.place;
                target = places.get(where.place);
                if (!target) return Promise.resolve(blocked('unknown_place', subject));
                break;
            case 'block':
                subject = where.blocks[0] ?? 'block';
                target = world.nearestBlock(where.blocks);
                if (!target) return Promise.resolve(blocked('not_found', subject));
                break;
        }
        // A named place is a spot to stand on, not a neighbourhood: "inside" must not end up on the roof.
        const within = where.kind === 'place' ? 1 : ARRIVAL_DISTANCE;
        return this.pursue({ kind: 'near', to: { pos: target }, within }, run, { subject });
    }

    // ---- the loop that makes a condition true --------------------------------------

    /** Make a condition true, then take back the stations put down on the way. */
    private async pursue(goal: Condition, run: Run, options: { work?: CellWork; subject?: string; patience?: number } = {}): Promise<Verdict> {
        this.clumsy = false;
        const verdict = await this.work(goal, run, options);
        if (verdict !== 'cancelled' && !(await this.packUp(run))) return 'cancelled';
        return verdict;
    }

    /**
     * A crafting table or a furnace is put down once and serves all the crafts that follow.
     * It is taken back when the bot is about to leave, not after each use. False when cancelled.
     */
    private async packUp(run: Run): Promise<boolean> {
        for (const station of this.stations.splice(0)) {
            if (this.deps.world.blockAt(station.at) !== station.block) continue;
            if (!(await this.gesture(run, () => this.deps.skills.collect(station.block)))) return false;
            await this.sleep(STEP_PAUSE_MS);
        }
        return true;
    }

    private async work(goal: Condition, run: Run, options: { work?: CellWork; subject?: string; patience?: number }): Promise<Verdict> {
        const patience = options.patience ?? MAX_STEP_FAILURES;
        const { world, emit } = this.deps;
        const failures = new Map<string, number>();
        let hops = 0;
        let litAt = '';

        while (true) {
            if (!(await this.waitIdle(run))) return 'cancelled';
            const urgent = await this.survive(run);
            if (urgent === 'cancelled') return 'cancelled';
            if (urgent === 'acted') continue;

            const state = this.perceive([goal]);
            if (holds(goal, state, this.know)) return 'done';
            const planned = plan(goal, state, this.know);
            // Walled in by its own work: do everything else, the cells it stands in stay open.
            const partial = !planned.ok && planned.stuck.kind === 'off' && planned.actions.length > 0;
            if (!planned.ok && !partial) return this.whyStuck(planned.stuck, state, options.subject);
            const actions = withoutChurn(planned.actions);
            const first = actions[0];
            if (!first) return 'done';

            // Digging in the dark: a torch first, once per spot (a spot that cannot hold one is not tried again).
            if (first.op === 'dig' || first.op === 'mine' || first.op === 'prospect') {
                const spot = `${state.at.x},${state.at.y},${state.at.z}`;
                const dark = this.perceive([LIT]);
                const torch = spot !== litAt && !holds(LIT, dark, this.know) ? plan(LIT, dark, this.know) : null;
                if (torch?.ok && torch.actions[0]) {
                    litAt = spot;
                    const lighting = torch.actions[0];
                    const outcome = await this.gesture(run, () => this.perform(lighting, [lighting], dark));
                    if (!outcome) return 'cancelled';
                    await this.sleep(STEP_PAUSE_MS);
                    continue;
                }
            }

            // Anything but crafting and smelting takes the bot away: its stations come along.
            const stays = first.op === 'craft' || first.op === 'smelt' || first.op === 'put';
            if (!stays && this.stations.length > 0) {
                if (!(await this.packUp(run))) return 'cancelled';
                continue;
            }

            const attempt = actionKey(first);
            const failed = failures.get(attempt) ?? 0;
            const gathers = first.op === 'mine' || first.op === 'hunt';
            // Out of sight, or in sight but out of reach twice: look somewhere else.
            if (first.op === 'explore' || first.op === 'prospect' || (gathers && failed === MAX_STEP_FAILURES - 1)) {
                const wanted = actions.find(action => action.op === 'mine' || action.op === 'hunt');
                const subject = wanted && 'item' in wanted ? wanted.item : (options.subject ?? 'it');
                const scouting = first.op === 'explore' && first.key !== null;
                const searchFor = this.searchFor(first, goal, state);
                // Going down to the right level takes several stretches before the search proper begins.
                const stretches = searchFor.level === null ? MAX_EXPLORE_HOPS : MAX_TUNNEL_STRETCHES;
                if (!scouting && hops >= stretches) return blocked('not_found', subject);
                hops++;
                emit({ type: 'exploring', searchFor: searchFor.kinds });
                const { skills } = this.deps;
                const outcome = await this.gesture(run, () =>
                    searchFor.level === null ? skills.explore(searchFor.kinds, searchFor.what) : skills.tunnel(searchFor.kinds, searchFor.level),
                );
                if (!outcome) return 'cancelled';
                if (scouting && !outcome.interrupted) this.ledger[first.key] = (this.ledger[first.key] ?? 0) + 1;
                if (gathers) failures.set(attempt, 0);
                await this.sleep(STEP_PAUSE_MS);
                continue;
            }

            const step = this.stepInfo(first);
            if (step) emit({ type: 'step_started', step });
            if (options.work && (first.op === 'place' || first.op === 'dig' || (first.op === 'use' && first.at !== null))) emit({ type: options.work, remaining: unmet(goal, state, this.know) });

            const before = this.fingerprint(goal, state, first);
            const carried = this.movedItem(first);
            const outcome = await this.gesture(run, () => this.perform(first, actions, state));
            if (!outcome) return 'cancelled';
            // What was really handed over is what left the inventory.
            if ((first.op === 'give' || first.op === 'store') && !outcome.code) {
                const moved = carried - (world.inventory()[first.item] ?? 0);
                if (moved > 0) this.ledger[first.key] = (this.ledger[first.key] ?? 0) + moved;
            }
            if (outcome.code) return blocked(outcome.code, this.subjectOf(first, options.subject), outcome.log);

            const now = this.perceive([goal]);
            if (this.fingerprint(goal, now, first) !== before) {
                failures.delete(attempt);
                hops = 0;
                if (step && count(now, step.item) <= count(state, step.item)) {
                    // Things moved but the product is not in the bags yet: the inventory lags behind
                    // a gesture that juggles with a crafting table. Planning now would make it twice.
                    await this.sleep(SETTLE_MS);
                    continue;
                }
                if (step) emit({ type: 'progress', item: step.item, have: count(now, step.item) });
                await this.sleep(STEP_PAUSE_MS);
            } else if (outcome.interrupted) {
                await this.sleep(STEP_PAUSE_MS);
            } else {
                if (failed + 1 >= patience) {
                    return blocked(first.op === 'move' ? 'unreachable' : 'step_failed', this.subjectOf(first, options.subject), outcome.log);
                }
                failures.set(attempt, failed + 1);
                await this.sleep(FAILURE_PAUSE_MS * (failed + 1));
            }
        }
    }

    /** A plan that cannot be made, as a reason the player can be told. */
    private whyStuck(stuck: Atom, state: State, subject: string | undefined): Verdict {
        switch (stuck.kind) {
            case 'has':
                return blocked('unsupported', stuck.items[0] ?? '');
            case 'sees':
                return blocked('not_found', stuck.what[0] ?? '');
            case 'near':
                if (stuck.to !== 'self' && 'player' in stuck.to) return blocked('player_not_found', stuck.to.player);
                return blocked('unreachable', subject ?? 'there');
            case 'delivered':
                if (stuck.to === 'chest') return blocked('no_chest', 'chest');
                return blocked(state.players[stuck.to.player] ? 'step_failed' : 'player_not_found', stuck.to.player);
            case 'off':
                // Walled in by its own work: the only cells left are the ones it stands in.
                return 'done';
            case 'support':
                return blocked('step_failed', subject ?? 'build', 'Nothing to rest a block on.');
            default:
                // Say which condition nothing brings about: it is the only lead to what is missing.
                return blocked('step_failed', subject ?? 'it', `No way to get: ${JSON.stringify(stuck)}.`);
        }
    }

    /** What the player hears about a failure: the thing the action was after. */
    private subjectOf(action: Action, fallback: string | undefined): string {
        if (fallback !== undefined && (action.op === 'place' || action.op === 'dig' || action.op === 'move')) return fallback;
        switch (action.op) {
            case 'craft':
                return this.know.recipes[action.recipe]?.item ?? 'it';
            case 'mine':
            case 'hunt':
            case 'give':
            case 'store':
                return action.item;
            case 'smelt':
                return action.output;
            case 'move':
                return action.to !== 'self' && 'player' in action.to ? action.to.player : 'there';
            default:
                return fallback ?? 'it';
        }
    }

    private stepInfo(action: Action): StepInfo | null {
        switch (action.op) {
            case 'craft':
                return { kind: 'craft', item: this.know.recipes[action.recipe]?.item ?? '', count: action.times };
            case 'mine':
            case 'hunt':
                return { kind: action.op, item: action.item, count: action.count };
            case 'smelt':
                return { kind: 'smelt', item: action.output, count: action.count };
            default:
                return null;
        }
    }

    private movedItem(action: Action): number {
        return action.op === 'give' || action.op === 'store' ? (this.deps.world.inventory()[action.item] ?? 0) : 0;
    }

    /**
     * What an action is expected to move: the inventory, the cells still to do, the counters,
     * and where the bot is when all it does is walk. Unchanged after the gesture means it failed.
     */
    private fingerprint(goal: Condition, state: State, action: Action): string {
        const where = action.op === 'move' ? [state.at, state.players] : null;
        return JSON.stringify([state.inventory, unmet(goal, state, this.know), state.ledger, where]);
    }

    /** What to look for while exploring: what the plan named, and anything else that would do. */
    private searchFor(
        action: Action,
        goal: Condition,
        state: State,
    ): { kinds: readonly string[]; what: 'blocks' | 'mobs'; level: number | null } {
        const named =
            action.op === 'explore' || action.op === 'prospect' ? action.what : action.op === 'hunt' ? [action.mob] : action.op === 'mine' ? [action.block] : [];
        if (named.length === 0) return { kinds: [], what: 'blocks', level: null };
        // Ore is dug for, at the height where it is found: any block giving the same thing ends the search.
        const ore = named.find(kind => this.know.underground[kind] !== undefined);
        if (ore !== undefined) {
            const same = this.know.drops.filter(drop => named.includes(drop.block)).map(drop => drop.item);
            const alike = this.know.drops.filter(drop => same.includes(drop.item) && this.know.underground[drop.block] !== undefined).map(drop => drop.block);
            return { kinds: [...new Set([...named, ...alike])], what: 'blocks', level: this.know.underground[ore] ?? 0 };
        }
        const relevant = relevantKinds([goal], this.know);
        const mobs = named.some(kind => this.know.mobs[kind] !== undefined);
        // Any wood will do when the plan says "cherry": stop on whatever useful comes in sight,
        // the next plan takes the cheapest way with it.
        // For animals, only those that give the thing being hunted: a cow is no help to someone after wool.
        const sameDrop = action.op === 'hunt' ? (indexOf(this.know).hunted.get(action.item) ?? []) : named;
        const others = (mobs ? sameDrop : relevant.blocks).filter(kind => state.visible[kind] === undefined);
        return { kinds: [...new Set([...named, ...others])], what: mobs ? 'mobs' : 'blocks', level: null };
    }

    /** Where a fire is lit: on the nearest obsidian with room above it (the foot of a portal frame), else on the ground in front. */
    private hearth(frame: Frame): Position {
        const { world } = this.deps;
        const here = frame.origin;
        let best: { at: Position; distance: number } | null = null;
        for (let dx = -HEARTH_REACH; dx <= HEARTH_REACH; dx++) {
            for (let dz = -HEARTH_REACH; dz <= HEARTH_REACH; dz++) {
                for (let dy = -2; dy <= 2; dy++) {
                    const under = { x: here.x + dx, y: here.y + dy - 1, z: here.z + dz };
                    const at = { ...under, y: under.y + 1 };
                    if (world.blockAt(under) !== 'obsidian' || world.solidCount([at]) === 1) continue;
                    const distance = Math.hypot(dx, dy, dz);
                    if (!best || distance < best.distance) best = { at, distance };
                }
            }
        }
        return best?.at ?? toWorld(frame, 0, 0, 1);
    }

    /** A free cell in front of the frame, the nearest first: empty, with ground under it and headroom over it. */
    private freeSpot(frame: Frame, long: boolean): Position {
        const { world } = this.deps;
        const solid = (position: Position) => world.solidCount([position]) === 1;
        const free = (position: Position) => !solid(position) && !solid({ ...position, y: position.y + 1 }) && (world.blockAt(position) ?? AIR).endsWith(AIR);
        for (const forward of [1, 2, 3]) {
            for (const right of [0, 1, -1, 2, -2]) {
                const spot = toWorld(frame, right, 0, forward);
                // A bed takes a second cell beyond its foot.
                if (free(spot) && solid({ ...spot, y: spot.y - 1 }) && (!long || free(toWorld(frame, right, 0, forward + 1)))) return spot;
            }
        }
        return toWorld(frame, 0, 0, 1);
    }

    /** Where to put a station down: a free cell beside the bot with ground under it, or failing that one to dig out. */
    private spotBeside(): { at: Position; clear: Position[] } {
        const { world } = this.deps;
        const here = world.position();
        const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx = 0, dz = 0]) => ({ x: here.x + dx, y: here.y, z: here.z + dz }));
        const solid = (position: Position) => world.solidCount([position]) === 1;
        // A different side each time: what failed once is not tried again straight away.
        const turn = this.puts++;
        const free = sides.filter(side => !solid(side) && solid({ ...side, y: side.y - 1 }));
        const chosen = free[turn % Math.max(1, free.length)];
        if (chosen) return { at: chosen, clear: [] };
        const walled = sides.find(solid) ?? sides[0]!;
        return { at: walled, clear: [walled] };
    }

    /** Carry one action out with a gesture. Consecutive cells to dig or fill go in one gesture. */
    private perform(action: Action, planned: readonly Action[], state: State): Promise<SkillOutcome> {
        const { skills } = this.deps;
        const index = indexOf(this.know);
        switch (action.op) {
            case 'craft':
                return skills.craft(this.know.recipes[action.recipe]?.item ?? '', action.times);
            case 'mine': {
                // Every block in sight that drops the item and that a carried tool can harvest.
                const blocks = (index.drops.get(action.item) ?? [])
                    .filter(drop => state.visible[drop.block] !== undefined && (drop.tools.length === 0 || held(state, drop.tools) > 0))
                    .map(drop => drop.block);
                return skills.mine(blocks.length > 0 ? blocks : [action.block], action.item, action.count);
            }
            case 'smelt':
                return skills.smelt(action.input, action.count, action.fuel);
            case 'hunt': {
                const mobs = (index.hunted.get(action.item) ?? []).filter(mob => state.visible[mob] !== undefined);
                return skills.hunt(mobs.length > 0 ? mobs : [action.mob], action.item, action.count);
            }
            case 'explore':
                return skills.explore(action.what, 'blocks');
            case 'prospect':
                return skills.tunnel(action.what, action.level);
            case 'place':
            case 'dig': {
                const cells: PlannedCell[] = [];
                for (const next of planned) {
                    // Some blocks are put down with an item of another name: wheat, with seeds.
                    if (next.op === 'place') {
                        const item = this.know.placedWith[next.block];
                        cells.push({ ...next.at, block: next.block, ...(item ? { with: item } : {}) });
                    }
                    else if (next.op === 'dig') cells.push({ ...next.at, block: AIR });
                    else break;
                }
                return skills.build(cells);
            }
            case 'put': {
                const spot = this.spotBeside();
                return skills.build([...spot.clear.map(position => ({ ...position, block: AIR })), { ...spot.at, block: action.block }]).then(outcome => {
                    if (this.deps.world.blockAt(spot.at) === action.block) this.stations.push({ block: action.block, at: spot.at });
                    // Twice without success: stop insisting, the crafting gesture will manage from the bags.
                    else if (this.puts >= 2) this.clumsy = true;
                    return outcome;
                });
            }
            case 'collect':
                this.stations = this.stations.filter(station => station.block !== action.block);
                return skills.collect(action.block);
            case 'move':
                if (action.to === 'self') return Promise.resolve({ interrupted: false, log: '' });
                return 'player' in action.to ? skills.goToPlayer(action.to.player) : skills.goTo(action.to.pos, action.within < 2 ? 0 : 2);
            case 'give':
                return skills.give(action.player, action.item, action.count);
            case 'store':
                return skills.store(action.item, action.count);
            case 'use': {
                const entry = this.know.uses[action.use];
                if (!entry) return Promise.resolve({ interrupted: false, log: '' });
                const tool = entry.tools.find(item => count(state, item) > 0) ?? entry.tools[0] ?? '';
                // The block the item is applied to: the cell itself, or the one under the cell that changes.
                if (action.at === null) return skills.useOnBlock(tool, { kinds: entry.on === 'any' ? [] : entry.on });
                const applied = entry.change?.cell === 'above' ? { ...action.at, y: action.at.y - 1 } : action.at;
                return skills.useOnBlock(tool, { at: applied });
            }
            case 'useOnEntity': {
                const entry = this.know.entityUses[action.use];
                if (!entry) return Promise.resolve({ interrupted: false, log: '' });
                const tool = entry.tools.find(item => count(state, item) > 0) ?? entry.tools[0] ?? '';
                return skills.useOnEntity(tool, entry.on, action.item, action.count);
            }
            case 'consume':
                return skills.consume(action.item);
            case 'surface':
                return skills.surface();
            case 'fight':
                return skills.fight(action.within);
            case 'flee':
                return skills.flee(action.distance);
        }
    }
}

import { plan } from './planner.ts';
import { roomCells } from './room.ts';
import type {
    ExecutorEvent,
    ExecutorState,
    GameData,
    ItemName,
    Places,
    Position,
    SkillOutcome,
    Skills,
    Stance,
    Step,
    Task,
    TaskBlockReason,
    TaskReport,
    WorldView,
} from './types.ts';

export interface ExecutorDeps {
    readonly data: GameData;
    readonly world: WorldView;
    readonly skills: Skills;
    readonly places: Places;
    readonly emit: (event: ExecutorEvent) => void;
    /** Called on every change of queue or stance, so a restarted process can resume. */
    readonly persist: (state: ExecutorState) => void;
    readonly sleep?: (ms: number) => Promise<void>;
}

/** Shortest pause between two gestures. The action manager kills the process on faster loops. */
const STEP_PAUSE_MS = 500;
const FAILURE_PAUSE_MS = 1500;
/** Time left to a reflex (fight, flight) to take over after it interrupted a gesture. */
const INTERRUPTION_PAUSE_MS = 1000;
const IDLE_POLL_MS = 300;
const HALT_RETRY_MS = 200;
const MAX_STEP_FAILURES = 3;
const MAX_EXPLORE_HOPS = 8;
const ARRIVAL_DISTANCE = 4;

/** Marks one run of the loop; cancelling it makes every await point bail out. */
interface Run {
    cancelled: boolean;
}

type Verdict = 'done' | 'cancelled' | { readonly reason: TaskBlockReason; readonly subject: string; readonly detail: string };

const blocked = (reason: TaskBlockReason, subject: string, detail = ''): Verdict => ({ reason, subject, detail });

function stepKey(step: Step): string {
    return `${step.kind}:${step.item}`;
}

/**
 * Runs a queue of tasks with no LLM in the loop. Every turn it re-plans from the real
 * inventory, so a task that was interrupted, restarted or half done simply continues.
 */
export class Executor {
    private readonly deps: ExecutorDeps;
    private readonly sleep: (ms: number) => Promise<void>;
    private queue: Task[] = [];
    private stance: Stance = { kind: 'free' };
    private run: Run | null = null;
    private loop: Promise<void> | null = null;
    private inStance = false;

    constructor(deps: ExecutorDeps) {
        this.deps = deps;
        this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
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

    private start(): void {
        if (this.loop) return;
        if (this.queue.length === 0 && this.stance.kind === 'free') return;
        const run: Run = { cancelled: false };
        this.run = run;
        this.loop = this.drive(run).finally(() => {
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

    private async drive(run: Run): Promise<void> {
        let announcedEmpty = false;
        while (!run.cancelled) {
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
                await this.holdStance(this.stance);
            } finally {
                this.inStance = false;
            }
            // Interrupted by a reflex, a new task or a new stance: let it settle, then look again.
            await this.sleep(INTERRUPTION_PAUSE_MS);
        }
    }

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
     * Run one gesture and wait out a reflex that interrupted it.
     * Null means the run was cancelled; `interrupted` means "try again", not a failure.
     */
    private async gesture(run: Run, action: () => Promise<SkillOutcome>): Promise<SkillOutcome | null> {
        if (!(await this.waitIdle(run)) || run.cancelled) return null;
        const outcome = await action();
        if (run.cancelled) return null;
        if (outcome.interrupted) {
            this.deps.emit({ type: 'interrupted' });
            await this.sleep(INTERRUPTION_PAUSE_MS);
            if (!(await this.waitIdle(run))) return null;
            this.deps.emit({ type: 'resumed' });
        }
        return outcome;
    }

    // ---- tasks -------------------------------------------------------------------

    private runTask(task: Task, run: Run): Promise<Verdict> {
        switch (task.type) {
            case 'obtain':
                return this.obtain(task.items, task.count, run);
            case 'give':
                return this.hand(task.items, task.count, run, {
                    precheck: () =>
                        this.deps.world.distanceToPlayer(task.player) === null
                            ? blocked('player_not_found', task.player)
                            : null,
                    move: (item, count) => this.deps.skills.give(task.player, item, count),
                });
            case 'store':
                return this.hand(task.items, task.count, run, {
                    precheck: () => (this.deps.world.chestNearby() ? null : blocked('no_chest', 'chest')),
                    move: (item, count) => this.deps.skills.store(item, count),
                });
            case 'come':
                return this.travel(run, task.player, () => this.deps.skills.goToPlayer(task.player), () =>
                    this.deps.world.distanceToPlayer(task.player),
                );
            case 'goto': {
                const target = this.deps.places.get(task.place);
                if (!target) return Promise.resolve(blocked('unknown_place', task.place));
                return this.travel(run, task.place, () => this.deps.skills.goTo(target), () => {
                    const here = this.deps.world.position();
                    return Math.hypot(here.x - target.x, here.y - target.y, here.z - target.z);
                });
            }
            case 'mark':
                this.deps.places.set(task.place, this.deps.world.position());
                return Promise.resolve('done');
            case 'explore':
                return this.gesture(run, () => this.deps.skills.explore([], 'blocks')).then(outcome =>
                    outcome ? 'done' : 'cancelled',
                );
            case 'dig':
                return this.dig(task, run);
        }
    }

    private async obtain(items: readonly ItemName[], count: number, run: Run): Promise<Verdict> {
        const { data, world, skills, emit } = this.deps;
        const failures = new Map<string, number>();
        let hops = 0;

        while (true) {
            if (!(await this.waitIdle(run))) return 'cancelled';
            const planned = plan([{ items, count }], world.inventory(), world.surroundings(), data);
            if (!planned.ok) return blocked(planned.reason, planned.item);
            const step = planned.steps[0];
            if (!step) return 'done';

            const key = stepKey(step);
            const failed = failures.get(key) ?? 0;
            // Out of sight, or in sight but out of reach twice: look somewhere else.
            if ((step.kind === 'mine' || step.kind === 'hunt') && (!step.visible || failed === MAX_STEP_FAILURES - 1)) {
                if (hops >= MAX_EXPLORE_HOPS) return blocked('not_found', step.item);
                hops++;
                emit({ type: 'exploring', searchFor: step.searchFor });
                const lookFor = step.kind === 'hunt' ? 'mobs' : 'blocks';
                const outcome = await this.gesture(run, () => skills.explore(step.searchFor, lookFor));
                if (!outcome) return 'cancelled';
                if (step.visible) failures.set(key, 0);
                await this.sleep(STEP_PAUSE_MS);
                continue;
            }

            emit({ type: 'step_started', step });
            const before = world.inventory()[step.item] ?? 0;
            const outcome = await this.gesture(run, () => this.perform(step));
            if (!outcome) return 'cancelled';
            const have = world.inventory()[step.item] ?? 0;

            if (have > before) {
                failures.delete(key);
                hops = 0;
                emit({ type: 'progress', item: step.item, have });
                await this.sleep(STEP_PAUSE_MS);
            } else if (outcome.interrupted) {
                await this.sleep(STEP_PAUSE_MS);
            } else {
                if (failed + 1 >= MAX_STEP_FAILURES) return blocked('step_failed', step.item, outcome.log);
                failures.set(key, failed + 1);
                await this.sleep(FAILURE_PAUSE_MS * (failed + 1));
            }
        }
    }

    private async dig(task: Extract<Task, { type: 'dig' }>, run: Run): Promise<Verdict> {
        const { data, world, skills, emit } = this.deps;
        // The site is fixed when the task starts, and saved: a restarted process digs the same room.
        let site = task.site;
        if (!site) {
            const arrival = await this.goToDigLocation(task, run);
            if (arrival !== 'done') return arrival;
            site = { origin: world.position(), facing: task.direction ?? world.facing() };
            this.queue[0] = { ...task, site };
            this.deps.persist(this.state());
        }
        const { stairs, room } = roomCells(task.room, site);
        const cells = [...stairs, ...room];
        // A stone pickaxe at least: a wooden one wears out long before the room is done.
        const pickaxes = data.itemNames().filter(name => /^(stone|copper|iron|diamond|netherite)_pickaxe$/.test(name));
        let failed = 0;

        while (true) {
            if (!(await this.waitIdle(run))) return 'cancelled';
            const remaining = world.solidCount(cells);
            if (remaining === 0) return 'done';
            // Pickaxes break on the way: make sure there is one before each round.
            const tool = await this.obtain(pickaxes, 1, run);
            if (tool !== 'done') return tool;
            emit({ type: 'digging', remaining });
            const outcome = await this.gesture(run, () => skills.dig(cells));
            if (!outcome) return 'cancelled';
            if (outcome.code) return blocked(outcome.code, 'room', outcome.log);
            if (world.solidCount(cells) < remaining) {
                failed = 0;
                await this.sleep(STEP_PAUSE_MS);
            } else if (outcome.interrupted) {
                await this.sleep(STEP_PAUSE_MS);
            } else {
                if (++failed >= MAX_STEP_FAILURES) return blocked('step_failed', 'room', outcome.log);
                await this.sleep(FAILURE_PAUSE_MS * failed);
            }
        }
    }

    /** Walk to where the room is wanted. The spot is looked up now, not when the task was queued. */
    private async goToDigLocation(task: Extract<Task, { type: 'dig' }>, run: Run): Promise<Verdict> {
        const { world, places, skills } = this.deps;
        const { where } = task;
        let target: Position | null | undefined;
        let subject: string;
        switch (where.kind) {
            case 'here':
                return 'done';
            case 'player':
                subject = where.player;
                target = world.playerPosition(where.player);
                if (!target) return blocked('player_not_found', subject);
                break;
            case 'place':
                subject = where.place;
                target = places.get(where.place);
                if (!target) return blocked('unknown_place', subject);
                break;
            case 'block':
                subject = where.blocks[0] ?? 'block';
                target = world.nearestBlock(where.blocks);
                if (!target) return blocked('not_found', subject);
                break;
        }
        const spot = target;
        return this.travel(run, subject, () => skills.goTo(spot), () => {
            const here = world.position();
            return Math.hypot(here.x - spot.x, here.y - spot.y, here.z - spot.z);
        });
    }

    private perform(step: Step): Promise<SkillOutcome> {
        const { skills } = this.deps;
        switch (step.kind) {
            case 'mine':
                return skills.mine(step.blocks, step.item, step.count);
            case 'hunt':
                return skills.hunt(step.mobs, step.item, step.count);
            case 'craft':
                return skills.craft(step.item, step.times);
            case 'smelt':
                return skills.smelt(step.input, step.count);
        }
    }

    /** Shared by give and store: move items out of the inventory, checking it really shrank. */
    private async hand(
        items: readonly ItemName[] | 'all',
        count: number | null,
        run: Run,
        how: {
            readonly precheck: () => Verdict | null;
            readonly move: (item: ItemName, count: number) => Promise<SkillOutcome>;
        },
    ): Promise<Verdict> {
        const { world } = this.deps;
        const inventory = world.inventory();
        const names = items === 'all' ? Object.keys(inventory) : items;
        let remaining = count ?? Infinity;
        const batches: { item: ItemName; count: number }[] = [];
        for (const item of names) {
            const held = inventory[item] ?? 0;
            const take = Math.min(held, remaining);
            if (take <= 0) continue;
            batches.push({ item, count: take });
            remaining -= take;
        }
        if (batches.length === 0) return blocked('nothing_to_give', items === 'all' ? 'inventory' : (items[0] ?? ''));

        for (const batch of batches) {
            let left = batch.count;
            let failed = 0;
            while (left > 0) {
                const refused = how.precheck();
                if (refused) return refused;
                const before = world.inventory()[batch.item] ?? 0;
                const outcome = await this.gesture(run, () => how.move(batch.item, left));
                if (!outcome) return 'cancelled';
                const moved = before - (world.inventory()[batch.item] ?? 0);
                if (outcome.code) {
                    return blocked(outcome.code, batch.item, outcome.log);
                } else if (moved > 0) {
                    left -= moved;
                    failed = 0;
                    await this.sleep(STEP_PAUSE_MS);
                } else if (outcome.interrupted) {
                    await this.sleep(STEP_PAUSE_MS);
                } else {
                    if (++failed >= MAX_STEP_FAILURES) return blocked('step_failed', batch.item, outcome.log);
                    await this.sleep(FAILURE_PAUSE_MS * failed);
                }
            }
        }
        return 'done';
    }

    private async travel(
        run: Run,
        subject: string,
        go: () => Promise<SkillOutcome>,
        distance: () => number | null,
    ): Promise<Verdict> {
        let failed = 0;
        while (true) {
            const outcome = await this.gesture(run, go);
            if (!outcome) return 'cancelled';
            const left = distance();
            if (left !== null && left <= ARRIVAL_DISTANCE) return 'done';
            if (outcome.code) return blocked(outcome.code, subject, outcome.log);
            if (!outcome.interrupted && ++failed >= MAX_STEP_FAILURES) return blocked('unreachable', subject, outcome.log);
            await this.sleep(outcome.interrupted ? STEP_PAUSE_MS : FAILURE_PAUSE_MS * failed);
        }
    }
}

// The engine: a queue of tasks, each turned into a condition, and one loop that makes
// conditions true: perceive, plan, do the first action, perceive again. Nothing is kept
// between two turns but the queue, so an interruption, a failed gesture or a restart need
// no special handling. No LLM in here.
import { landmarkKindOf, XP_FARM, xpFarms } from '../places.ts';
import { coversOf, type Facing, fillColumns, openGroundProblem, roomCells, roomFrame, underGround } from '../room.ts';
import { DARK } from '../bricks/light.ts';
import { orientationOf, unlike } from '../bricks/orientation.ts';
import { FALLS } from '../bricks/rules.ts';
import { BUILD_LIMITS, darkFloors, type Frame, orderCells, type PlannedCell, shapeCells, spaceCells, torchCells, toWorld } from '../shapes.ts';
import { PEN_REACH } from '../livestock.ts';
import { CROPS, cropKind } from '../crops.ts';
import { BROKEN_SPAWNERS, menaceOf, RAIDERS } from '../threats.ts';
import { ALERT, ARMED, blowOf, capacityOf, HORIZON, HURT, respond, type Response, type Situation } from '../defense.ts';
import { FAR_HOPS, habitatOf, inBiome } from '../scarce.ts';
import { chooseSite, CLEAR_LIMIT, terrainCells } from '../site.ts';
import { INSIDE, OUTSIDE } from '../types.ts';
import { CONTAINER_BLOCKS, PLACE_RADIUS, PLAYER_RADIUS } from '../chests.ts';
import { BIOME_RADIUS, compass, LOCATE_RADIUS } from '../seed.ts';
import type {
    AccessRule,
    BuildLocation,
    Builds,
    Containers,
    DigLocation,
    ExecutorEvent,
    Gear,
    ExecutorState,
    GameData,
    ItemName,
    Places,
    Position,
    Stump,
    Rooms,
    Seed,
    EyeSight,
    SkillOutcome,
    Skills,
    Stance,
    Task,
    TaskReport,
    WorldView,
} from '../types.ts';
import { ENCHANTING, END_PORTAL, END_VOID, indexOf, knowledgeOf, wallBlocks, POWER_SOURCES, RAID_REACH, shelvesFor, SIMULATION_DEFAULT } from './knowledge.ts';
import { machineView, readMachine, standFor } from './machine.ts';
import { type Action, AIR, all, type Atom, type Wish, atoms, type Condition, count, HEALING_FOOD, dist, enchantedHeld, has, held, holds, key, type Knowledge, neighbours, type Pos, type State, unmet } from './model.ts';
import { ANVIL_ASKED, ENCHANT_ASKED, operatorOf, pairsFirst, tradeAsked } from './operators.ts';
import { FREE_SLOTS, spareJunk } from '../junk.ts';
import { families } from '../items.ts';
/** A pack that could not be loaded (none near, or full) is not tried again for this long. */
const PACK_PAUSE_MS = 60_000;
import { crossRays, STRONGHOLD_MARK, strongholdNear } from './stronghold.ts';
import { actionKey, describeAction, keepCourse, STAYS_PUT, searchFor as lookingFor, stepInfo, subjectOf, waterFirst, withoutChurn } from './actions.ts';
import { FRAME_RANGE, perceive } from './perception.ts';
import { plan } from './planner.ts';
import { armorPoints, nextPiece } from '../armor.ts';
import { endPortalOf, freeSpot, hearth, insidePortalFrame, spotBeside } from './spots.ts';
import { blocked, type Verdict, whyStuck } from './verdict.ts';
import { builtName } from '../progress.ts';

export interface EngineDeps {
    readonly data: GameData;
    readonly world: WorldView;
    readonly skills: Skills;
    readonly places: Places;
    readonly rooms: Rooms;
    /** The containers the bot knows and the rules on what it may take from them. */
    readonly containers: Containers;
    /** What the bot built and remembers the plan of, to look it over again (`check`); left out, nothing is kept. */
    readonly built?: Builds;
    /** What the seed tells, when the player turned it on and gave it; null otherwise. */
    readonly seed?: Seed | null;
    readonly emit: (event: ExecutorEvent) => void;
    /** Called on every change of queue or stance, so a restarted process can resume. */
    readonly persist: (state: ExecutorState) => void;
    readonly sleep?: (ms: number) => Promise<void>;
}

/** Shortest pause between two gestures. The action manager kills the process on faster loops. */
const STEP_PAUSE_MS = 500;
/** Bites in a row that must miss before a food is left alone. */
const MISSED_BITES = 2;
/** What a plan does to get things: such a plan is worked out with what is in sight. */
const FETCHES: ReadonlySet<string> = new Set(['explore', 'prospect', 'mine', 'hunt', 'slay', 'tame', 'put', 'craft', 'smelt', 'collect']);
const FAILURE_PAUSE_MS = 1500;
/** Time left to a reflex of the body (drowning, fire) to take over after it interrupted a gesture. */
const INTERRUPTION_PAUSE_MS = 1000;
const IDLE_POLL_MS = 300;
/** Time given to the inventory to catch up with a gesture. */
const SETTLE_MS = 2500;
const HALT_RETRY_MS = 200;
const MAX_STEP_FAILURES = 3;
/** How long a food that would not be eaten is left in the bags before it is tried again. */
const UNEATEN_MS = 60_000;
const PICKUP_MS = 3000;
/** How far from a shelter its "outside" spot is: room for a field or a pen. */
const CLEARANCE = 12;
const MAX_EXPLORE_HOPS = 12;
/** A long walk to a column: how many legs at most, how little a leg may gain, and how many in a row may gain that little. */
const MAX_LEGS = 40;
const MIN_LEG_GAIN = 8;
const MAX_STALLS = 3;
/** How far around the bot the chest a player means is looked for, when no place is named. */
const CHEST_SEARCH = 24;
/** "All of it": more than any chest holds. */
const EVERYTHING = 3456;
/** How many steps of a plan are written to the log. */
const PLAN_SHOWN = 40;
/** How close to a spot animals have to stand to be there. */
const HERD_ARRIVAL = 4;
/** How far around the bot animals are counted when no place is named, as the check of the turn does. */
const HERD_RANGE = 48;
/** Seeds kept back when everything is given away or stored: enough to start a field again. */
const SEED_RESERVE = 8;
const MAX_TUNNEL_STRETCHES = 48;
/** Stretches in a row that could not enter a single cell: one per way to turn, then the rock wins. */
const MAX_STUCK_STRETCHES = 4;
const ARRIVAL_DISTANCE = 4;
/** How near a machine the bot goes before it reads it: within that, what it is made of is in the loaded chunks. */
const MACHINE_SEEN = 48;
/** Farther than this from the middle of what it built, the bot walks up to it before looking it over: its far chunks may not be loaded. */
const CHECK_SEEN = 32;
/** How many of the blocks not as planned are told by name: the rest by their number. */
const CHECK_TOLD = 6;
/** Nearer than this, a habitat is just where the search spirals to: no walk of its own, nothing to announce. */
const HEADING_MIN = 60;
/** How many times a search heads for its habitat: a spot that is not quite in the biome is not walked to for ever. */
const MAX_HEADINGS = 3;
/** Arrived over a stronghold: how many times its portal room is looked for while the world loads in round the bot. */
const FRAME_LOOKS = 3;
/** How far aside of the first eye's line the second is thrown: two lines a few degrees apart from a thousand blocks off. */
const EYE_BASELINE = 40;
/** Times the eyes are thrown again from close by when the portal room is not in sight where they pointed. */
const MAX_REFINES = 2;
/** How far round the bot an eye thrown is looked for on the ground: twelve blocks of flight, and the slope it rolled down. */
const EYE_LYING_RANGE = 24;
/** Throws made for one line when something cuts them short. */
const EYE_TRIES = 3;
const FRAME_LOOK_MS = 2000;
/**
 * After digging in failed, how long and how near no hole is tried again: the fight goes on in its place. As wide as a room: the
 * fight moves about, and at eight blocks a bot among the strays of a trial spawner broke its fight off for a hole every few
 * seconds, the floor of tuff and copper no better a step further, and was shot meanwhile.
 */
const UNDIGGABLE_MS = 30_000;
const UNDIGGABLE_REACH = 16;
/** How far round the bot a spawner is dealt with: one near where it works, that it can get to. */
const SPAWNER_RANGE = 16;
/** While at an xp farm, the mobs this close are the farm's, not threats. */
const GRIND_OWNS = 6;
/** A spawner this close to an xp farm is the farm's: neither lit nor broken. */
const FARM_SPAWNER_RANGE = 24;
/** How often the spawners around are looked for: a search of the blocks around, between two steps. */
const SPAWNER_PAUSE_MS = 3000;
/** Out of bed again (morning, or the others got up): not back to bed at once. */
const BED_PAUSE_MS = 5000;
/** Monsters too near to sleep: tried again a little later, they may be gone. */
const BED_RETRY_MS = 20_000;
/** No bed to be had: not looked for again before a while, the player still lying there. */
const NO_BED_MS = 180_000;
/** What digging leaves in the bags and that fills a hole without falling or flowing. */
const FILLERS = /^(cobblestone|dirt|stone|deepslate|cobbled_deepslate|granite|diorite|andesite|tuff|netherrack)$/;

// Standing goals: kept true whatever the bot is doing, the first one first.
/** Running out of breath: nothing else matters until the head is out of the water. */
/** The bar is measured with the way up already taken off (`bricks/breath.ts`), so what is left is only a margin. */
const BREATH: Atom = { kind: 'breath', min: 6 };
/** Hungry: eat, and go and find food when the bags are empty. */
const HUNGER: Atom = { kind: 'fed', min: 14 };
/** What is watched besides monsters, which have a decision of their own (defense.ts). */
const VITALS: readonly Atom[] = [BREATH, HUNGER];
/** Under this much food the body no longer heals, nor runs: eaten then whatever is about. */
const FAMISHED = 6;
/** Making a weapon on the spot: the steps that do not take the bot anywhere. */
const AT_HAND: ReadonlySet<Action['op']> = new Set(['craft', 'put', 'collect']);
/** How far monsters are heard from, seen or not. */
const HEARING = 16;
/** How far to run when there is no digging in. */
const FLIGHT = 16;
/** Dug in: how often the bot listens, the least it stays, and how long it waits by day before coming out unarmed. */
const SHELTER_TICK_MS = 1000;
const MIN_SHELTER_TICKS = 3;
/** Health under which the bot stops striking from its wall and waits to mend: an enderman hits for seven. */
const STRIKE_FROM_COVER_DOWN_TO = 12;
const MAX_SHELTER_TICKS_BY_DAY = 120;
/**
 * Dug in hurt, the bot comes out mended: health comes back by itself only with the food bar at 18 or more, so what it carries is
 * eaten in the hole. Out at three hearts and a half, a skeleton that was no longer heard shot it dead as it climbed out.
 */
const HEALED = 14;
/**
 * Hurt, out of reach of what it ran from, the bot stands back and mends before it goes back to its task or its stance: at five
 * health, one that followed its player back under the beams of a monument's guardians died at the third return. Not for ever:
 * what it ran from may have gone, or come round.
 */
const STAND_BACK_MS = 120_000;
/**
 * A raid on the village the bot is in: the raiders this far off are gone for, as a player beside the player does, leaving the
 * task or the stance, the bot armed and in health enough to take a blow (a vindicator's axe takes thirteen). As far as the
 * raid's bar is shown: a wave came at ninety-seven blocks and waited there, and the raid only ends once each raider is dead.
 */
const RAID_FIT = 14;
/** Beyond this, a raider is walked to before it is fought: the fight's own chase is for what is near. */
const RAID_CHASE = 24;
const MENDS: Atom = { kind: 'fed', min: HEALING_FOOD };
const ARMING_PAUSE_MS = 20_000;
/** How many monsters an armed bot comes out of its hole to, at the least: more when its gear takes on more (capacityOf). */
const TAKEN_ON = 2;
/** How close a monster has to be to be inside the shelter with the bot. */
const INSIDE_REACH = 3;
/** How many checks in a row few enough monsters must be heard before an armed bot comes out to them. */
const STEADY_TICKS = 8;
/** How often a fight in progress is looked at again. */
const FIGHT_WATCH_MS = 400;
/** A rule of the trade: digging in the dark with torches in the bags, the bot lights its way. */
const LIT: Atom = { kind: 'lit', min: DARK };
/** How many times a lit space is looked at again for corners still dark. */
const LIGHT_ROUNDS = 2;
/** How often a running gesture is checked against the standing goals. */
const WATCH_MS = 700;
/** After this many attempts in a row that did not restore safety, the task goes on for a while. */
const MAX_STRUGGLES = 4;
/** How long a search for cover from fire is believed. */
const COVER_MEMORY_MS = 1500;
const STRUGGLE_COOLDOWN_MS = 15_000;

/** Marks one run of the loop; cancelling it makes every await point bail out. */
interface Run {
    cancelled: boolean;
}

type CellWork = 'digging' | 'building' | 'lighting' | 'filling';

/** How many times a build steps back out of the cells left before saying it cannot put them down. */
const MAX_STEPS_ASIDE = 2;
/** Rounds of breaking and putting back what stands in the wrong state, before the build is said not to stand right. */
const STRAIGHTEN_ROUNDS = 2;
/** Rounds of taking down what a build put up to rest on or climb, the props of the taking down itself among them. */
const TAKE_DOWN_ROUNDS = 3;
/** Between two takings down of what walks put up in a site, out of a build. */
const TIDY_PAUSE_MS = 60_000;
const cell = (at: Position, blocks: readonly string[], state?: Readonly<Record<string, string>>): Atom => ({ kind: 'block', at: { x: at.x, y: at.y, z: at.z }, blocks, ...(state ? { state } : {}) });

/**
 * Runs a queue of tasks with no LLM in the loop. Every turn it plans again from what it
 * perceives, so a task that was interrupted, restarted or half done simply continues.
 */
/**
 * Why a want of breath or food cuts the work short, as the player hears it: "fed 13/20" had the model tell of apples eaten,
 * by a bot that only carried beef.
 */
export const vitalAlarm = (breath: boolean, state: { readonly air: number; readonly food: number }): string =>
    breath ? `out of breath (${state.air}/20)` : `hungry (food ${state.food}/20), to eat something from the bags`;

/** The box a pattern's site takes in the world, from its frame and footprint: the rock in it is the walls of what is built. */
export function siteBox(task: Extract<Task, { type: 'build' }>): { min: Position; max: Position } | undefined {
    const { frame, footprint } = task.site ?? {};
    if (!frame || !footprint) return undefined;
    const [a, b] = [toWorld(frame, ...footprint.min), toWorld(frame, ...footprint.max)];
    return { min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) } };
}

/** Each block of a family (any wood, any colour) by its family's name: what one of them stands for, the others do too. */
const kinCache = new WeakMap<object, ReadonlyMap<string, string>>();
function kinOf(data: GameData): ReadonlyMap<string, string> {
    let kin = kinCache.get(data);
    if (!kin) {
        kin = new Map([...families(data).values()].flatMap(family => [...family.members.values()].map(member => [member, family.name] as const)));
        kinCache.set(data, kin);
    }
    return kin;
}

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
    /** Cells the work in hand wants open, where no station may be put down. */
    private spared: (position: Position) => boolean = () => false;
    /** Set when a station could not be put down where the bot stands (up a tree, on a ledge). */
    private clumsy = false;
    /** Set while the bot is dug in, waiting for the monsters to go. */
    private dugIn: { ticks: number; few: number; tall?: boolean } | null = null;
    private lastResponse = '';
    /** How many monsters the bot left its hole to, too many to take on, while a task was under way: that task ends on it. */
    private overrun: { readonly heard: number; readonly task: Task } | null = null;
    /** Where digging in failed last, and until when no hole is tried again within a few blocks of it (Situation.undiggable). */
    private undiggable: { at: Pos; until: number } | null = null;
    private nextArming = 0;
    private nextDressing = 0;
    private lastOutline = '';
    /** True while a long search that was agreed to is under way: what is scarce may be gone after. */
    private far = false;
    /** Set while trees are felled to be sown back: each tree begun is then owed its saplings. */
    private sowBack = false;
    private puts = 0;
    /** Which way the blocks of the build at hand face, by cell ("x,y,z"), for those the game orients. */
    private shapes = new Map<string, Pick<PlannedCell, 'facing' | 'state'>>();
    private struggles = 0;
    private calmUntil = 0;
    /** Fighting the raiders of a raid: the raid is then what the bot does, not a reason to cut it short. */
    private raiding = false;
    /** A raid was told the player: said once a raid, until it is over. */
    private raidTold = false;
    /** Gone to find food with nothing left to eat: said once, until the bot has eaten again. */
    private foraging = false;
    /** When the bot last ran from something while hurt, and the health it mends to before going back (STAND_BACK_MS). */
    private standingBack: { readonly since: number; readonly to: number } | null = null;
    private readonly idleWatch: ReturnType<typeof setInterval>;
    /** Told to stay up when the players go to bed. */
    private awake = false;
    /** Not to bed before this time: just got up, or found no bed. */
    private nextBedtime = 0;
    /** Set while the bot goes to bed or lies in it: going to bed is then no reason to cut the gesture. */
    private retiring = false;

    constructor(deps: EngineDeps) {
        this.deps = deps;
        this.know = knowledgeOf(deps.data);
        this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
        // With nothing to do the loop is not running: something still has to notice a monster.
        this.idleWatch = setInterval(() => {
            // Nor is anything put on: boots of gold handed over in the nether stayed in the bags, and the piglins struck.
            if (!this.loop && (this.endangered() || this.bedtime() !== null || this.pieceToWear() !== null)) this.start(true);
        }, WATCH_MS);
        this.idleWatch.unref();
    }

    dispose(): void {
        clearInterval(this.idleWatch);
    }

    state(): ExecutorState {
        return { queue: [...this.queue], stance: this.stance, ...(this.awake ? { awake: true } : {}) };
    }

    currentTask(): Task | null {
        return this.queue[0] ?? null;
    }

    /** Pick up where a previous process left off. */
    restore(state: ExecutorState): void {
        this.queue = [...state.queue];
        this.stance = state.stance;
        this.awake = state.awake === true;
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

    /** Whether to stay up when the players go to bed (`sleep` of `never`), or go with them: kept at once, whatever the queue holds. */
    setAwake(awake: boolean): void {
        this.awake = awake;
        this.deps.persist(this.state());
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
        if (!loop || !this.run) {
            // No task under way, but a gesture may be: a brick called by hand runs outside the queue,
            // and "stop" has to reach it too.
            await this.deps.skills.stop();
            return;
        }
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
                // Overrun under an earlier task is no verdict on this one.
                if (this.overrun?.task !== task) this.overrun = null;
                this.deps.emit({ type: 'task_started', task });
                this.made = [];
                const verdict = await this.runTask(task, run);
                if (run.cancelled || verdict === 'cancelled') return;
                let report: TaskReport;
                let dropped: Task[] = [];
                if (verdict === 'done') {
                    // The task as it ended, with what it was laid out into: a space already lit had no torch to place.
                    const finished = this.queue.shift() ?? task;
                    report = { outcome: 'done', task: finished, ...(this.made.length > 0 ? { result: this.made.join('; ') } : {}) };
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
            // Nothing left to do: put on what was picked up or handed over on the way (survive() only dresses between steps).
            const dressed = await this.dress(run);
            if (dressed === 'cancelled') return;
            if (dressed === 'acted') continue;
            if (this.stance.kind === 'free') return;
            if (!(await this.waitIdle(run)) || this.queue.length > 0) continue;
            this.inStance = true;
            try {
                await this.watched(this.holdStance(this.stance));
            } finally {
                this.inStance = false;
                // What cut the stance short is dealt with by the next turn of the loop: it is not the reason of a later interruption.
                this.alarmed = null;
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
            case 'stay': {
                // A spot of another world is not walked to from this one: staying where one is will do until the way back.
                const { dimension } = this.deps.world.whereabouts();
                const at = stance.at && stance.dimension === dimension ? stance.at : undefined;
                // At an xp farm the player showed, staying is striking what comes down it, as a player waiting there does: left
                // standing by, the bot was struck dead by the farm's zombies, and a farm whose mobs live on stops making more.
                const farm = at && this.xpFarms().some(found => found.dimension === dimension && dist(found.at, at) <= GRIND_OWNS);
                if (!at || !farm) return skills.stay(at);
                this.grinding = true;
                return skills.grind(at, Number.POSITIVE_INFINITY, this.deps.places.machine?.(at, dimension)).finally(() => {
                    this.grinding = false;
                });
            }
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
    private async gesture(run: Run, action: () => Promise<SkillOutcome>, urgent: boolean | 'threats' = false): Promise<SkillOutcome | null> {
        if (!(await this.waitIdle(run)) || run.cancelled) return null;
        const outcome = await (urgent === 'threats' ? this.watched(action(), true) : urgent ? action() : this.watched(action()));
        if (run.cancelled) return null;
        // The alarm raised during this gesture is this gesture's: said with its interruption, or dropped
        // with it (a gesture that ended just as it was being cut), never kept for the next one.
        const why = this.alarmed;
        this.alarmed = null;
        if (outcome.interrupted) {
            this.deps.emit({ type: 'interrupted', ...(why ? { why } : {}) });
            await this.sleep(INTERRUPTION_PAUSE_MS);
            if (!(await this.waitIdle(run))) return null;
            this.deps.emit({ type: 'resumed' });
        }
        return outcome;
    }

    // ---- standing goals ----------------------------------------------------------

    /** The bot died and came back somewhere else: whatever it was in the middle of about monsters is over. */
    died(): void {
        this.dugIn = null;
        this.lastResponse = '';
        this.struggles = 0;
    }

    /** What the bot is and what it faces, for the one decision about monsters (defense.ts). */
    private situation(): Situation {
        const { world } = this.deps;
        const here = world.position();
        const carried = { ...world.inventory() };
        const worn = world.worn();
        const weapon = Object.entries(this.know.weapons).reduce((best, [item, damage]) => ((carried[item] ?? 0) + (worn[item] ?? 0) > 0 ? Math.max(best, damage) : best), 1);
        const bow = Object.entries(this.know.launchers ?? {}).some(([launcher, ammo]) => (carried[launcher] ?? 0) > 0 && ammo.some(shot => (carried[shot] ?? 0) > 0));
        const armor = armorPoints(worn);
        const { dimension } = world.whereabouts();
        // What stands in an xp farm the player showed is held there, weakened: no danger. Seen from a few blocks off, the
        // mobs at the bottom of one made the bot dig in before it went to strike them.
        const farms = this.xpFarms().filter(farm => farm.dimension === dimension);
        const held = (position: Pos) => farms.some(farm => Math.hypot(farm.at.x - position.x, farm.at.y - position.y, farm.at.z - position.z) <= GRIND_OWNS);
        const threats = world
            .threats(HORIZON)
            .filter(threat => !held(threat.position))
            .map(threat => ({ kind: threat.kind, angry: threat.angry, guarding: threat.guarding, distance: Math.hypot(threat.position.x - here.x, threat.position.y - here.y, threat.position.z - here.z) }));
        // Only asked when there is something to run from: this is read several times a second.
        const portal = dimension !== 'overworld' && threats.length > 0 ? this.nearestPortal() : null;
        // Looking for a wall is not free: only when there is something that needs one.
        // What is tall and hostile anyway (a wither skeleton) needs no anger for it.
        const niche = threats.some(threat => (threat.angry || menaceOf(threat.kind).manner !== 'leave_alone') && menaceOf(threat.kind).tall) ? world.nicheNear() : undefined;
        // Fire is the nether's: the effect, and a place to hide from the shooters of it, asked only with one in view.
        const fiery = dimension === 'the_nether' && threats.some(threat => menaceOf(threat.kind).fiery);
        const fireproof = fiery ? world.fireResistance() === 'active' : undefined;
        const cover = fiery && !fireproof ? this.coverNear() : undefined;
        // The creature a kill is for is no danger to run from for as long as the task is the one under way, between two of its steps
        // too: a reflex that cut the fight short (fire at the feet) left the dragon a monster to run from, and the bot dug in from
        // what it came to kill. In its lair (the dragon's End) its fight owns it, and what comes with it (`escort`: the endermen),
        // hurt or not: that fight stands back to heal itself, where a hole dug beside the perched dragon was a death.
        const head = this.queue[0];
        const kill = head?.type === 'kill' ? head.mob : null;
        // A creature with a fight of its own (the wither) is that fight's wherever it is, as the dragon is in its lair.
        const lair = kill !== null && (dimension === menaceOf(kill).lair || menaceOf(kill).ownFight === true);
        // At an xp farm, what comes down it is what the bot came to strike, and it cannot get out to strike back.
        const farmed = this.grinding ? threats.filter(threat => threat.distance <= GRIND_OWNS).map(threat => threat.kind) : [];
        // A raid the bot called is its fight's, raiders and all, as the wither is: the defense cut it short at its first pillager,
        // its own fight there, and the bottle it was called with was gone.
        const called = this.callingRaid ? RAIDERS : [];
        // In trial chambers made ominous, what the spawners send is the fight's, whatever it is: dug in from or walked away from,
        // the spawner stays awake, its waves never leave, and the player fighting beside the bot is left alone with them.
        const trialed = this.trialing ? threats.map(threat => threat.kind) : [];
        // Filling bottles of its breath, the bot is in the dragon's way on purpose: the dragon and its endermen are that gesture's,
        // as they are a kill's in its lair (it dodges the breath by reflex, and eats by itself).
        const bottled = this.bottling.length > 0 ? this.bottling.flatMap(mob => [mob, ...(menaceOf(mob).escort ?? [])]) : [];
        // A creature let kill others (the wither, for its roses) is the task's fight from the moment it wakes, as it is a kill's: owned only
        // by the gesture after it, the wither swelling by its shape had the defense cut the bot's run out of its blast short.
        const owned = [...(lair ? [kill, ...(menaceOf(kill).escort ?? [])] : []), ...farmed, ...called, ...trialed, ...bottled, ...this.loosed()];
        // What the plan hunts is its prey between two of its steps as well, as a kill's creature is: between two hunts of wither
        // skeletons, one at the bot's side was a danger to run from in the nether, and the run was its death.
        const hunting = [...new Set([...this.hunting, ...this.quarry, ...(kill !== null && !lair ? [kill] : [])])];
        const mounted = world.mounted?.() === true;
        // In the water, not only under it: swimming at its top with the head out, no hole is to be dug either (nor with the air
        // kept full by a potion of water breathing).
        const submerged = threats.length > 0 && (world.vitals().air < 20 || world.inWater?.() === true);
        const raid = world.raid?.(RAID_REACH) != null;
        const undiggable = this.undiggable !== null && Date.now() < this.undiggable.until && dist(this.undiggable.at, here) <= UNDIGGABLE_REACH;
        return { ...(undiggable ? { undiggable } : {}), health: world.vitals().health, ...(submerged ? { submerged } : {}), ...(raid ? { raid } : {}), armor, weapon, ...(mounted ? { mounted } : {}), ...(bow ? { bow } : {}), ...((worn.shield ?? 0) > 0 ? { shield: true } : {}), threats, worn: Object.keys(worn), world: dimension, portal: portal ? dist(portal, here) : null, niche, ...(fireproof !== undefined ? { fireproof } : {}), ...(cover !== undefined ? { cover } : {}), ...(hunting.length > 0 ? { hunting } : {}), ...(owned.length > 0 ? { owned } : {}) };
    }
    /** The creatures the hunt under way goes after. */
    private hunting: readonly string[] = [];
    /** The creatures the plan of the task under way hunts or kills: their spawners are where they come from, never lit. */
    private quarry: readonly string[] = [];
    /** True while the bot fights a raid it called. */
    private callingRaid = false;
    /** True while the bot fights the spawners of trial chambers made ominous. */
    private trialing = false;
    /** The creatures the task under way lets kill others for what they leave, and then fights: the wither, for its roses. */
    private loosed(): readonly string[] {
        const head = this.queue[0];
        return head?.type === 'obtain' ? head.items.flatMap(item => this.know.killedBy[item]?.by ?? []) : [];
    }
    /** The creatures whose clouds the bot fills bottles in, while it does. */
    private bottling: readonly string[] = [];
    /** True while the bot strikes at an xp farm. */
    private grinding = false;
    /**
     * What the task under way made at a table or an anvil, read in the bags after the gesture. Told the player with the
     * report: with only "done" to go by, the model said a pickaxe bore efficiency 5, or silk touch the table never gave.
     */
    private made: string[] = [];

    /** Note what of `item` came out of a gesture changed, against the gear carried before it. */
    private noteMade(item: ItemName, before: readonly Gear[], repaired = false): void {
        const key = (piece: Gear) => JSON.stringify([piece.item, piece.enchantments, piece.levels ?? null, Math.round(piece.wear * 100)]);
        const left = before.filter(piece => piece.item === item).map(key);
        for (const piece of this.deps.world.gear?.() ?? []) {
            if (piece.item !== item) continue;
            const at = left.indexOf(key(piece));
            if (at >= 0) {
                left.splice(at, 1);
                continue;
            }
            const bears = piece.enchantments.map(name => `${name.replaceAll('_', ' ')}${piece.levels?.[name] !== undefined ? ` ${piece.levels[name]}` : ''}`);
            // How worn, after a repair or when it is not new.
            const worn = repaired || piece.wear > 0 ? `, ${Math.round(piece.wear * 100)}% worn` : '';
            this.made.push(`${piece.item.replaceAll('_', ' ')} bears ${bears.length > 0 ? bears.join(', ') : 'no enchantment'}${worn}`);
        }
    }

    /** Whether a cell hidden from the shooters of fire is near: a search of the cells around, so it is remembered for a moment. */
    private coverNear(): boolean {
        if (Date.now() < this.coverUntil) return this.coverFound;
        this.coverFound = this.deps.world.coverNear();
        this.coverUntil = Date.now() + COVER_MEMORY_MS;
        return this.coverFound;
    }
    private coverUntil = 0;
    private coverFound = false;

    /**
     * The task under way is a kill in its creature's lair (the dragon's End), or of one with a fight of its own (the wither), and
     * the creature is about: that fight looks after the bot by itself.
     */
    private inLair(): boolean {
        const head = this.queue[0];
        if (head?.type !== 'kill') return false;
        const menace = menaceOf(head.mob);
        if (this.deps.world.whereabouts().dimension === menace.lair) return true;
        return menace.ownFight === true && this.deps.world.threats(HORIZON).some(threat => threat.kind === head.mob);
    }

    /** The nearest portal known in this world, to leave by. */
    private nearestPortal(): Pos | null {
        const { world, places } = this.deps;
        const here = world.position();
        const known = places.known?.('nether_portal', world.whereabouts().dimension) ?? [];
        return [...known].sort((a, b) => dist(a, here) - dist(b, here))[0] ?? null;
    }

    /** What is broken right now (a standing goal, a monster), null when nothing is. Cheap: it is asked several times a second. */
    private alarm(): string | null {
        if (this.dugIn) return 'dug in';
        // Without a look round: the food in sight is the plan's business, not the alarm's.
        const state = this.perceive(VITALS, false);
        // Breath is never given a rest: a bot whose swim up out of a flooded cave kept failing was let go on with its walk for
        // fifteen seconds of calm, under the water, and drowned.
        if (!holds(BREATH, state, this.know)) return vitalAlarm(true, state);
        if (Date.now() < this.calmUntil) return null;
        // A fight in its creature's lair eats when it can (the dragon's stands back for it): hunger cut short its walk back to heal,
        // and the bot sat down to eat beside the perched dragon, and died there. Breath is still the engine's.
        // Nor is a meal taken with a monster near (it is there before the meal is over), short of starving: a bot hunting wither skeletons stopped to eat
        // with one beside it, and went from eleven health to two while it chewed.
        const pressed = () => state.food > FAMISHED && this.deps.world.threats(ALERT).length > 0;
        // So does a fight called on purpose (a raid, ominous trial chambers): it eats between two waves. Cut short for a meal at
        // seventeen of hunger, the waves of an ominous spawner were left twice in a minute.
        const eatsItself = this.trialing || this.callingRaid || this.bottling.length > 0 || this.inLair() || this.loosed().some(mob => this.deps.world.threats(HORIZON).some(threat => threat.kind === mob));
        const broken = VITALS.find(goal => !holds(goal, state, this.know) && (goal.kind === 'breath' || (!eatsItself && !pressed())));
        if (broken) return vitalAlarm(broken.kind === 'breath', state);
        return this.threatAlarm();
    }

    /** The alarm of the monsters around alone, and of a stand back to mend: what cuts short a gesture that mends a vital goal. */
    private threatAlarm(): string | null {
        if (Date.now() < this.calmUntil) return null;
        const response = respond(this.situation());
        if (response.do === 'nothing') {
            if (this.standsBack()) return `standing back to mend, health ${this.deps.world.vitals().health}`;
            const raider = this.raiding ? undefined : this.raidCall();
            return raider ? `raid: a ${raider.kind} ${Math.round(raider.distance)} blocks away` : null;
        }
        return `${response.do}${'why' in response ? `: ${response.why}` : ''}`;
    }

    /** The nearest raider to go for, when a raid is on where the bot is and it is fit to fight; undefined otherwise. */
    private raidCall(): { readonly kind: string; readonly distance: number } | undefined {
        const raid = this.deps.world.raid?.(RAID_REACH);
        if (!raid) {
            this.raidTold = false;
            return undefined;
        }
        const situation = this.situation();
        if (situation.weapon < ARMED || situation.health < RAID_FIT) return undefined;
        // What is not to be stood next to (a ravager) is not gone for, unless an arrow reaches it and a bow is carried: the
        // fight would only turn back from it, and be sent to it again.
        // Nor what would take the bot down in fewer than three blows (a vindicator, to one in iron armor): that one is left to the
        // golem and to the player, as a player in iron does.
        const fought = (kind: string) => (menaceOf(kind).manner !== 'keep_away' || (situation.bow === true && menaceOf(kind).shot === true)) && situation.health >= 3 * blowOf(kind, situation.armor);
        return [...raid.raiders].filter(raider => fought(raider.kind)).sort((a, b) => a.distance - b.distance)[0];
    }

    /** Go for the raiders of the raid on the village, nearest first; the bot's own defense still cuts it short. */
    private async defendVillage(run: Run, raider: { readonly kind: string; readonly distance: number; readonly position?: Position }): Promise<'acted' | 'cancelled'> {
        if (!this.raidTold) {
            this.raidTold = true;
            this.deps.emit({ type: 'defending', why: `a raid on the village, a ${raider.kind} ${Math.round(raider.distance)} blocks away` });
        }
        this.raiding = true;
        try {
            // One far off is walked to first, by the walk that goes far: the fight's own chase gives up after a few seconds without
            // getting closer, and a pillager a hundred blocks off had the bot hold its sword in place for minutes.
            const far = raider.position && raider.distance > RAID_CHASE;
            const outcome = await this.gesture(run, () => (far ? this.deps.skills.goTo(raider.position!, RAID_CHASE / 2) : this.deps.skills.fight(Math.ceil(raider.distance) + 1, RAIDERS)), false);
            if (!outcome) return 'cancelled';
        } finally {
            this.raiding = false;
        }
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }

    /** Whether the bot is to stay back and mend now, forgetting it once healed or once long enough has gone by. */
    private standsBack(): boolean {
        if (this.standingBack === null) return false;
        if (this.deps.world.vitals().health >= this.standingBack.to || Date.now() - this.standingBack.since > STAND_BACK_MS) {
            console.log(`[defense] done standing back: health ${this.deps.world.vitals().health}`);
            this.standingBack = null;
            return false;
        }
        return true;
    }

    /** Stand back and mend: what is carried is eaten where the bot is; with nothing to eat, health will not come back, and the bot goes on. */
    private async standBack(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        if (this.deps.world.vitals().food < HEALING_FOOD) {
            const ate = await this.mend(MENDS, this.perceive([MENDS]), run, false, true);
            if (ate === 'cancelled') return ate;
            if (ate === 'calm') {
                console.log('[defense] nothing to eat: no use standing back');
                this.standingBack = null;
                return 'calm';
            }
            return 'acted';
        }
        await this.sleep(SHELTER_TICK_MS);
        return run.cancelled ? 'cancelled' : 'acted';
    }

    private endangered(): boolean {
        return this.alarm() !== null;
    }

    /** Why the engine cut short the gesture that is running, until that gesture has ended. */
    private alarmed: string | null = null;

    /** Let a gesture run, cutting it short as soon as a standing goal breaks. */
    private async watched<T>(gesture: Promise<T>, threatsOnly = false): Promise<T> {
        const watch = setInterval(() => {
            // A player going to bed takes the bot from its work, as it would a player beside them: the night passes only once all sleep.
            const why = threatsOnly ? this.threatAlarm() : (this.alarm() ?? (!this.retiring && this.bedtime() !== null ? 'bedtime' : null));
            if (why !== null) {
                this.alarmed = why;
                void this.deps.skills.stop();
            }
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
            const retired = await this.retire(run);
            if (retired !== 'calm') return retired;
            const armed = await this.getArmed(run);
            if (armed !== 'calm') return armed;
            const quelled = await this.quell(run);
            if (quelled !== 'calm') return quelled;
            const patched = await this.patchBreaches(run);
            if (patched !== 'calm') return patched;
            const dressed = await this.dress(run);
            return dressed === 'calm' ? this.unburden(run) : dressed;
        }
        // Dug in: nothing else happens until it is time to come out.
        if (this.dugIn) return this.waitItOut(run);
        const state = this.perceive(VITALS, false);
        // Breath comes before any monster; hunger after them.
        if (!holds(BREATH, state, this.know)) return this.mend(BREATH, state, run, true);
        const response = respond(this.situation());
        if (response.do !== 'nothing') {
            // Armor carried goes on first: a click a piece, what a player does as the monsters come. Kept for a moment of calm, a
            // bot handed its armor a moment before met the strays of a trial spawner bare, without its shield, and died.
            if (this.pieceToWear()) return this.dress(run);
            // Going round in circles is given a rest, never a fight that gets somewhere, nor a bot hurt with monsters at hand: a
            // bot among the waves of a trial spawner, each blow of it one more answer, stood still for fifteen seconds every fifth
            // one, shot by strays down to its death.
            const { health } = this.deps.world.vitals();
            const near = this.deps.world.threats(ALERT).length;
            if (++this.struggles > MAX_STRUGGLES && !(health < HURT && near > 0)) return this.giveItARest();
            const before = this.deps.world.threats(HORIZON).length;
            const outcome = await this.defend(response, run);
            if (this.deps.world.threats(HORIZON).length < before) this.struggles = 0;
            return outcome;
        }
        if (this.standsBack()) return this.standBack(run);
        // Fed first, then the raid, as a player eats between two waves: the other way round, hunger cut the fight short every
        // two seconds and the raid was taken up again before a bite.
        if (holds(HUNGER, state, this.know)) {
            this.foraging = false;
            const raider = this.raidCall();
            if (raider) {
                // Armor carried goes on before the raiders are gone for: a bot given its armor a moment before walked off to the
                // raid bare, and a vindicator took thirteen of its twenty in one blow.
                const dressed = await this.dress(run);
                if (dressed !== 'calm') return dressed;
                return this.defendVillage(run, raider);
            }
        }
        // A monster near first (the fight, the hunt): the meal once it is dealt with, short of starving.
        if (!holds(HUNGER, state, this.know) && state.food > FAMISHED && this.deps.world.threats(ALERT).length > 0) return 'calm';
        // Hungry, the bot looks round for what it could eat (the bushes, the animals): only then, a look at every food there is
        // costs a sweep of the area.
        return this.mend(HUNGER, holds(HUNGER, state, this.know) ? state : this.perceive([HUNGER]), run, false);
    }

    /** Out of options, or going round in circles: carry on with the task for a while. */
    private giveItARest(): 'calm' {
        this.struggles = 0;
        this.calmUntil = Date.now() + STRUGGLE_COOLDOWN_MS;
        return 'calm';
    }

    /** One step of the plan that makes a vital goal true again. */
    private async mend(goal: Atom, state: State, run: Run, danger: boolean, inPlace = false): Promise<'calm' | 'acted' | 'cancelled'> {
        // What would not be eaten a moment ago is left in the bags for now: a cake with no room to put it down was tried
        // again and again while the cod carried went uneaten, until the bot starved.
        for (const [item, until] of this.uneaten) {
            if (Date.now() > until) this.uneaten.delete(item);
            else state.inventory[item] = 0;
        }
        const planned = plan(goal, state, this.know);
        const action = planned.ok ? planned.actions[0] : undefined;
        // In place (dug in): only what is carried is eaten, nothing is gone out for.
        if (inPlace && action?.op !== 'consume') return 'calm';
        // Only a danger that will not go away is given up on: finding food takes as many steps as it takes.
        if (!action || (danger && ++this.struggles > MAX_STRUGGLES)) return this.giveItARest();
        // Nothing left to eat, the bot goes off for food and leaves what it was doing: said, as a player says it before going off.
        // Said once a trip: a raw mutton eaten on the way leaves the bot hungry still, and it went on without saying it again.
        if (goal.kind === 'fed' && action.op !== 'consume' && !this.foraging) {
            this.foraging = true;
            this.deps.emit({ type: 'foraging', why: `food ${this.deps.world.vitals().food}/20, nothing carried to eat; first: ${action.op}` });
        }
        const before = action.op === 'consume' ? (this.deps.world.inventory()[action.item] ?? 0) : 0;
        const fedBefore = this.deps.world.vitals().food;
        // Gone off for food, the bot is still watched for the monsters it meets on the way, as it is not for the hunger that sent it:
        // unwatched, a bot just come back from a death went hunting rabbits at night bare-handed, and a zombie and a spider took it
        // from twenty health to its death without a blow back. A meal from the bags, or a gasp of air, is over before they matter.
        const outcome = await this.gesture(run, () => this.perform(action, [action], state), action.op === 'consume' || danger ? true : 'threats');
        if (!outcome) return 'cancelled';
        await this.sleep(STEP_PAUSE_MS);
        // Judged after the pause: the game tells the bags a moment after the last bite. Judged at once, bread just eaten was
        // taken for bread that would not be eaten, and a bot at one heart went hunting rabbits with three loaves in its bags.
        const eaten = (this.deps.world.inventory()[action.op === 'consume' ? action.item : ''] ?? 0) < before || this.deps.world.vitals().food > fedBefore;
        // Left alone at the second miss in a row only: a bite that did not take once (shot at in a hole during a raid) had the
        // bot judge its sixty loaves uneatable, and stop mending.
        if (action.op === 'consume' && !outcome.interrupted && !eaten) {
            const misses = (this.missedBites.get(action.item) ?? 0) + 1;
            this.missedBites.set(action.item, misses);
            if (misses >= MISSED_BITES) {
                console.log(`[mend] ${action.item} was not eaten twice: left alone for ${UNEATEN_MS / 1000} s`);
                this.uneaten.set(action.item, Date.now() + UNEATEN_MS);
                this.missedBites.delete(action.item);
            } else console.log(`[mend] ${action.item} was not eaten: tried again`);
        } else if (action.op === 'consume' && eaten) this.missedBites.delete(action.item);
        return 'acted';
    }

    /**
     * A fight of the defense, never seen through whatever happens: hurt, or with more of them coming, the decision changes, and
     * the blows stop there. Every fight the defense starts is watched so: one started because no hole could be dug, unwatched,
     * went on among the cave spiders of a trial spawner down to the bot's last heart, and its death.
     */
    private async watchedFight(run: Run, within: number): Promise<SkillOutcome | null> {
        const { skills } = this.deps;
        const watch = setInterval(() => {
            const now = respond(this.situation());
            if (now.do !== 'fight' && this.deps.world.threats(ALERT).length > 0) {
                console.log(`[defense] fight broken off: ${now.do}${'why' in now ? `, ${now.why}` : ''}`);
                void skills.stop();
            }
        }, FIGHT_WATCH_MS);
        try {
            return await this.gesture(run, () => skills.fight(within), true);
        } finally {
            clearInterval(watch);
        }
    }

    /** Carry out what was decided about the monsters around. */
    private async defend(response: Exclude<Response, { do: 'nothing' }>, run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        const { skills } = this.deps;
        if (response.do !== this.lastResponse) {
            this.lastResponse = response.do;
            console.log(`[defense] ${response.do}: ${response.why} (health ${this.deps.world.vitals().health})`);
        }
        let outcome: SkillOutcome | null;
        // What burns: a potion of fire resistance first, when one is carried; it turns the rest into an ordinary fight.
        if (this.deps.world.whereabouts().dimension === 'the_nether' && this.deps.world.fireResistance() === 'carried' && this.deps.world.threats(HORIZON).some(threat => menaceOf(threat.kind).fiery)) {
            console.log('[defense] drinking fire resistance');
            const drunk = await this.gesture(run, () => skills.drinkFireResistance(), true);
            if (!drunk) return 'cancelled';
            return 'acted';
        }
        if (response.do === 'cover') {
            outcome = await this.gesture(run, () => skills.takeCover(), true);
            if (outcome && outcome.code) {
                // No cover to be had after all: armed, strike what is there; bare-handed, run.
                const armed = this.situation().weapon >= ARMED;
                console.log(`[defense] no cover from the fire, ${armed ? 'fighting' : 'running'}`);
                outcome = await this.gesture(run, () => (armed ? skills.fight(ALERT) : skills.flee(FLIGHT)), true);
            }
        }
        else if (response.do === 'fight') outcome = await this.watchedFight(run, response.within);
        else if (response.do === 'retreat') {
            // Hurt among shooters: behind a wall to eat, rather than a run with the back to them; with no wall near, the run.
            // Out of the water first, when what is about keeps to it: on the bank it does not follow, nor throw, by day.
            if (response.ashore && skills.ashore) {
                const landed = await this.gesture(run, () => skills.ashore!(), true);
                if (!landed) return 'cancelled';
                // Land still within the throw of one of them (none further from the water was near): behind a wall to eat, when there
                // is one and something to eat. Never the run of a retreat: away from them, it went into their sea (seen, and drowned).
                const feet = this.deps.world.position();
                const thrown = this.deps.world.threats(HORIZON).some(threat => menaceOf(threat.kind).waterbound && menaceOf(threat.kind).manner === 'ranged' && Math.hypot(threat.position.x - feet.x, threat.position.y - feet.y, threat.position.z - feet.z) <= (menaceOf(threat.kind).reach ?? 0) + 2);
                if (!landed.code && thrown && skills.mendInCover) {
                    const covered = await this.gesture(run, () => skills.mendInCover!(), true);
                    if (!covered) return 'cancelled';
                    if (!covered.code) return 'acted';
                }
                if (!landed.code) {
                    if (response.mendTo !== undefined) this.standingBack = { since: Date.now(), to: response.mendTo };
                    // More of them than the bot takes on, they stay in their water: back down to it, a bot mended on the bank went
                    // for the same four drowned with tridents again and again, and died at the third try. The task ends, told.
                    const now = this.situation();
                    const kept = now.threats.filter(threat => menaceOf(threat.kind).waterbound);
                    const load = kept.reduce((sum, threat) => sum + menaceOf(threat.kind).weight, 0);
                    if (load > capacityOf(now) && this.queue[0]) {
                        console.log(`[defense] ${kept.length} in the water, more than I take on: leaving them be`);
                        this.overrun = { heard: kept.length, task: this.queue[0] };
                    }
                    await this.sleep(STEP_PAUSE_MS);
                    return 'acted';
                }
            }
            const shot = response.mendTo !== undefined && skills.mendInCover !== undefined && this.deps.world.threats(HORIZON).some(threat => menaceOf(threat.kind).manner === 'ranged');
            const covered = shot ? await this.gesture(run, () => skills.mendInCover!(), true) : null;
            if (shot && !covered) return 'cancelled';
            outcome = covered && !covered.code ? covered : await this.gesture(run, () => skills.flee(response.distance), true);
            if (response.mendTo !== undefined) this.standingBack = { since: Date.now(), to: response.mendTo };
        }
        else if (response.do === 'withdraw') {
            const portal = this.nearestPortal();
            if (!portal) return this.giveItARest();
            this.deps.emit({ type: 'withdrawing', why: response.why });
            // Back where the portal leads: the overworld, the only world a portal of the nether goes to from there.
            outcome = await this.gesture(run, () => this.cross({ op: 'cross', portal, dimension: 'overworld' }), true);
        }
        else {
            // No weapon, but the makings of one in the bags: a sword now beats a hole in the ground.
            const forged = await this.forge(run);
            if (forged !== 'calm') return forged;
            this.deps.emit({ type: 'sheltering', why: response.why });
            outcome = await this.gesture(run, () => (response.tall ? skills.niche() : skills.shelter()), true);
            if (outcome && !outcome.interrupted && !outcome.code) {
                this.dugIn = { ticks: 0, few: 0, tall: response.tall === true };
            } else if (outcome && outcome.code) {
                if (!response.tall) this.undiggable = { at: this.deps.world.position(), until: Date.now() + UNDIGGABLE_MS };
                // No digging in here: an armed bot stands and fights, since what is on its heels is not shaken off by running; bare-handed, running is what is left.
                // So is it from what no blade is a fight for (a ravager): striking at it only keeps the bot where it hits.
                // Hurt, it runs and mends out of reach rather than strike on (Situation.undiggable, decided by `respond`).
                const now = this.situation();
                const instead = respond(now);
                const armed = now.weapon >= ARMED && !now.threats.some(threat => threat.distance <= ALERT && menaceOf(threat.kind).manner === 'keep_away') && instead.do !== 'retreat';
                console.log(`[defense] no shelter to be had here, ${armed ? 'fighting' : 'running'}`);
                outcome = armed ? await this.watchedFight(run, ALERT) : await this.gesture(run, () => skills.flee(instead.do === 'retreat' ? instead.distance : FLIGHT), true);
                if (instead.do === 'retreat' && instead.mendTo !== undefined) this.standingBack = { since: Date.now(), to: instead.mendTo };
            }
        }
        if (!outcome) return 'cancelled';
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }

    /**
     * Walk into a portal, and remember it on both sides: the one the bot used here, and the one it came out of there, so that the way back is known.
     */
    private async cross(action: Extract<Action, { op: 'cross' }>): Promise<SkillOutcome> {
        const { world, places, skills } = this.deps;
        const from = world.whereabouts().dimension;
        // The End portal is remembered on this side alone: the way back from the End is not through it. Nor is the exit portal
        // a way to remember: it leads to wherever the bot's spawn is, and nothing comes out of it there.
        const end = action.dimension === END_PORTAL.to;
        const leaving = from === END_PORTAL.to;
        if (!leaving) places.note?.(end ? 'end_portal' : 'nether_portal', action.portal, world.whereabouts(action.portal));
        const outcome = await skills.cross(action.portal);
        const there = world.whereabouts();
        if (there.dimension !== from && !end && !leaving) {
            const arrival = world.nearestBlock(['nether_portal']);
            if (arrival) places.note?.('nether_portal', arrival, world.whereabouts(arrival));
        }
        return outcome;
    }

    /**
     * The way to the stronghold the seed tells of: a long walk to its column, told to the player as a search's heading is.
     * Its portal room is then in the loaded world, deep under the bot, for the frame to be filled; not there, the seed
     * was wrong about it, and the task says so.
     */
    private async delve(action: Extract<Action, { op: 'delve' }>, run: Run): Promise<Verdict> {
        // None known: located first; the next plan walks to where the eyes pointed.
        if (action.byEyes) return this.locateByEyes(run);
        const { world } = this.deps;
        const subject = END_PORTAL.structure;
        const here = world.position();
        const byEyes = this.strongholdAt == null;
        const away = Math.round(Math.hypot(action.at.x - here.x, action.at.z - here.z));
        if (away > HEADING_MIN) this.deps.emit({ type: 'heading', what: subject, x: action.at.x, z: action.at.z, away, way: compass(action.at.x - here.x, action.at.z - here.z), source: byEyes ? 'eyes' : 'seed' });
        const arrived = await this.walkToColumn(action.at, subject, run);
        if (arrived !== 'done') return arrived;
        for (let look = 0; look < FRAME_LOOKS; look++) {
            if (endPortalOf(world.endFrames(FRAME_RANGE), END_PORTAL.frames)) return 'done';
            await this.sleep(FRAME_LOOK_MS);
        }
        // Two lines crossed from far off miss by tens of blocks: thrown again from here, they cross over it (AltoClef throws
        // again once within ten blocks of its first guess). A few times, then the task says it was not found.
        if (byEyes && this.refined < MAX_REFINES) {
            this.refined++;
            return this.locateByEyes(run);
        }
        return blocked('not_found', 'end portal');
    }

    /** Times the place the eyes pointed at was worked out again from close by, in the work under way. */
    private refined = 0;

    /**
     * Where the stronghold is, from eyes of ender: one thrown here, one from a few dozen blocks aside of its line, and where
     * the two lines cross. An eye that flew down onto it tells it at once. Kept as a landmark, for the walk and for a restart.
     */
    private async locateByEyes(run: Run): Promise<Verdict> {
        const { world, skills, places } = this.deps;
        const subject = END_PORTAL.structure;
        const sightEye = skills.sightEye?.bind(skills);
        if (!sightEye) return blocked('unsupported', subject);
        const throwOne = async (tries = EYE_TRIES): Promise<EyeSight | Verdict> => {
            if ((world.inventory()[END_PORTAL.eye] ?? 0) === 0) return blocked('missing_blocks', END_PORTAL.eye);
            let sight: EyeSight | undefined;
            const outcome = await this.gesture(run, async () => {
                const thrown = await sightEye();
                sight = thrown.sight;
                return thrown;
            });
            if (!outcome) return 'cancelled';
            // A fight that cut the throw short left the eye on the ground: gone back for once it is over.
            const lying = world.lying([END_PORTAL.eye], EYE_LYING_RANGE)[END_PORTAL.eye] ?? 0;
            if (lying > 0 && !(await this.gesture(run, () => skills.gather(END_PORTAL.eye, lying)))) return 'cancelled';
            // Cut short before the eye showed its way (a monster to fight): thrown again.
            if (!sight && outcome.interrupted && tries > 1) return throwOne(tries - 1);
            return sight ?? blocked(outcome.code ?? 'not_found', subject, outcome.log);
        };
        const keep = (at: { readonly x: number; readonly z: number }): Verdict => {
            const here = world.position();
            places.note?.(STRONGHOLD_MARK, { x: Math.round(at.x), y: here.y, z: Math.round(at.z) }, world.whereabouts());
            console.log(`[eyes] the stronghold is about ${Math.round(Math.hypot(at.x - here.x, at.z - here.z))} blocks off, at ${Math.round(at.x)} ${Math.round(at.z)}`);
            return 'done';
        };
        const first = await throwOne();
        if (!isSight(first)) return first;
        if (first.over) return keep(first.end);
        // A step aside, square to the line: far enough for the two lines to part, near enough to be a short walk.
        const aside = { x: first.from.x - first.toward.z * EYE_BASELINE, z: first.from.z + first.toward.x * EYE_BASELINE };
        const walked = await this.walkToColumn(aside, subject, run);
        if (walked !== 'done') return walked;
        const second = await throwOne();
        if (!isSight(second)) return second;
        if (second.over) return keep(second.end);
        const met = crossRays(first, second);
        if (!met) return blocked('not_found', subject, 'the two eyes of ender flew along the same line');
        return keep(met);
    }

    /**
     * Make a weapon out of what is carried, one step at a time, when nothing but crafting
     * stands between the bot and one. 'calm' when there is nothing of the kind to do.
     */
    private async forge(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        const armed = has(Object.keys(this.know.weapons), 1);
        const state = this.perceive([armed]);
        if (holds(armed, state, this.know)) return 'calm';
        const planned = plan(armed, state, this.know);
        // Going for wood with monsters about is how one dies: only what is made on the spot.
        if (!planned.ok || planned.actions.length === 0 || planned.actions.some(action => !AT_HAND.has(action.op))) return 'calm';
        const first = planned.actions[0]!;
        const outcome = await this.gesture(run, () => this.perform(first, planned.actions, state), true);
        if (!outcome) return 'cancelled';
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }

    /** The next piece of armor to put on (armor.ts), null when there is none or it is not time to try again. */
    private pieceToWear(): ReturnType<typeof nextPiece> {
        if (Date.now() < this.nextDressing) return null;
        const { world } = this.deps;
        const { dimension } = world.whereabouts();
        // A cursed piece is never put on (the rule `cursed`): left out here, it is not offered again and again.
        const bags: Record<string, number> = { ...world.inventory() };
        for (const gear of world.gear?.() ?? []) if (gear.enchantments.includes('binding_curse') && bags[gear.item]) bags[gear.item] = bags[gear.item]! - 1;
        return nextPiece(bags, world.worn(), dimension === 'the_nether', dimension === END_PORTAL.to);
    }

    /** With nothing pressing: put on the armor that is carried, one piece at a time (armor.ts). */
    private async dress(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        const piece = this.pieceToWear();
        if (!piece) {
            if (Date.now() >= this.nextDressing) this.nextDressing = Date.now() + ARMING_PAUSE_MS;
            return 'calm';
        }
        const outcome = await this.gesture(run, () => this.deps.skills.wear(piece.item, piece.slot), true);
        if (!outcome) return 'cancelled';
        // A piece that did not go on is not tried again at once.
        if (this.pieceToWear()?.item === piece.item) this.nextDressing = Date.now() + ARMING_PAUSE_MS;
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }

    /** A player in sight lies in a bed and the bot goes to bed with them: that player, else null. Cheap: asked several times a second. */
    private bedtime(): string | null {
        const { world, skills } = this.deps;
        if (this.awake || !skills.sleep || Date.now() < this.nextBedtime || world.asleep?.()) return null;
        const sleepers = world.sleepers?.() ?? [];
        if (sleepers.length === 0 || world.whereabouts().dimension !== 'overworld') return null;
        return sleepers[0] ?? null;
    }

    /** With nothing pressing: a player in sight went to bed, so the bot goes too, unless it was told to stay up. */
    private async retire(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        const player = this.bedtime();
        if (player === null) return 'calm';
        console.log(`[bed] ${player} is asleep: going to bed too`);
        this.deps.emit({ type: 'bedtime', player });
        const outcome = await this.lieDown(run, player);
        if (!outcome) return 'cancelled';
        if (outcome.code) this.deps.emit({ type: 'sleepless', code: outcome.code });
        return 'acted';
    }

    /** The gesture of going to bed, and the pause after it: short once up again, longer when no bed would do. */
    private async lieDown(run: Run, beside: string | null): Promise<SkillOutcome | null> {
        const sleep = this.deps.skills.sleep?.bind(this.deps.skills);
        if (!sleep) return null;
        this.retiring = true;
        let outcome: SkillOutcome | null;
        try {
            outcome = await this.gesture(run, () => sleep(beside));
        } finally {
            this.retiring = false;
        }
        const pause = outcome?.code === 'unsafe' ? BED_RETRY_MS : outcome?.code ? NO_BED_MS : BED_PAUSE_MS;
        this.nextBedtime = Date.now() + pause;
        if (outcome) await this.sleep(STEP_PAUSE_MS);
        return outcome;
    }

    /** With nothing pressing: at night, or with monsters in the neighbourhood, be armed before they come. */
    private async getArmed(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        if (Date.now() < this.nextArming) return 'calm';
        const { world } = this.deps;
        if (!world.vitals().night && world.hostiles(HEARING) === 0) {
            this.nextArming = Date.now() + ARMING_PAUSE_MS;
            return 'calm';
        }
        const forged = await this.forge(run);
        if (forged === 'calm') this.nextArming = Date.now() + ARMING_PAUSE_MS;
        else if (forged === 'acted') console.log('[defense] getting armed before they come');
        return forged;
    }

    /**
     * With nothing pressing: a spawner near is dealt with, as a player does on coming upon one. Lit until nothing more
     * comes out of it, when torches are carried; broken, for the kinds `BROKEN_SPAWNERS` names. One that could not be
     * dealt with is left alone from then on. The spawner of an xp farm is not lit, and the torches the bot put round it while
     * the farm was being built are taken back: a player lights a spawner to build round it in peace, then makes it work.
     */
    private async quell(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        if (Date.now() < this.nextSpawnerLook) return 'calm';
        const { world, skills } = this.deps;
        const torches = (world.inventory().torch ?? 0) > 0;
        const broken = (mob: string | null) => mob !== null && BROKEN_SPAWNERS.has(mob);
        // The spawner of an xp farm is what the farm is built round: lit, it would make nothing more. While the farm is being
        // built it is lit like any other (built round in the dark, its zombies killed the bot), and given back its dark after.
        const farms = this.deps.places.known?.(XP_FARM, world.whereabouts().dimension) ?? [];
        const farmed = (at: Pos) => farms.some(farm => dist(farm, at) <= FARM_SPAWNER_RANGE);
        // Nor the spawner of what the task is after: lit, the blaze spawner of a fortress gave no more rods (AltoClef waits by it).
        // The task at the head of the queue tells it before any plan: the reflex runs first thing, before the task is begun.
        const head = this.queue[0];
        const hunted = indexOf(this.know).hunted;
        const asked = head?.type === 'kill' ? [head.mob] : head?.type === 'obtain' ? head.items.flatMap(item => hunted.get(item) ?? []) : [];
        const sought = (mob: string | null) => mob !== null && (this.quarry.includes(mob) || asked.includes(mob));
        const around = world.spawners(SPAWNER_RANGE);
        const unlit = skills.unlight ? around.find(found => !this.leftAlone.has(key(found.at)) && farmed(found.at) && (found.lit ?? 0) > 0) : undefined;
        if (unlit && skills.unlight) {
            console.log(`[spawner] taking back the ${unlit.lit} torch(es) round the farmed spawner at ${key(unlit.at)}`);
            const unlight = skills.unlight.bind(skills);
            const outcome = await this.gesture(run, () => unlight(unlit.at));
            if (!outcome) return 'cancelled';
            if (outcome.code) this.leftAlone.add(key(unlit.at));
            await this.sleep(STEP_PAUSE_MS);
            return 'acted';
        }
        const spawner = around.find(found => !this.leftAlone.has(key(found.at)) && !farmed(found.at) && !sought(found.mob) && (broken(found.mob) || (found.dark > 0 && torches)));
        // Nothing to do: not looked for again for a moment. Once one is dealt with, the next is looked for at once.
        if (!spawner) {
            this.nextSpawnerLook = Date.now() + SPAWNER_PAUSE_MS;
            return 'calm';
        }
        const destroy = broken(spawner.mob);
        console.log(`[spawner] ${destroy ? 'breaking' : 'lighting'} the ${spawner.mob ?? 'unknown'} spawner at ${key(spawner.at)}${destroy ? '' : `: ${spawner.dark} dark cell(s)`}`);
        // Watched, as any chore is: what comes out of the spawner while it is lit is the alarm's business. Run as urgent (unwatched),
        // the bot kept putting torches down while two zombies killed it.
        const outcome = await this.gesture(run, () => skills.quell(spawner.at, destroy));
        if (!outcome) return 'cancelled';
        // Out of torches is no reason to give it up: it is lit once some are carried again.
        if (outcome.code && outcome.code !== 'missing_blocks') this.leftAlone.add(key(spawner.at));
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }
    private nextSpawnerLook = 0;
    private nextPackTry = 0;

    /**
     * Bags nearly full: what is worth less than its room goes (junk.ts), past what is kept to build with. Full, a vein mined
     * or a hunt picked nothing more up, and said nothing of it. What the work under way asks for stays, junk or not.
     */
    private async unburden(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        const { world, skills } = this.deps;
        const free = world.freeSlots?.();
        if (free === undefined || free >= FREE_SLOTS || !skills.discard) return 'calm';
        const carried = world.inventory();
        // Before the task is begun, its own words name what it is for.
        const head = this.queue[0] as { readonly item?: unknown; readonly items?: unknown } | undefined;
        const asked = [head?.item, ...(Array.isArray(head?.items) ? head.items : [])].filter((item): item is string => typeof item === 'string');
        const extra = Object.entries(carried).find(([item, n]) => !this.wanted.has(item) && !asked.includes(item) && spareJunk(item, n) > 0);
        if (!extra) {
            // No junk left to drop: what the work does not need goes into the pack of the bot's own donkey, when one is near.
            if (!skills.pack || Date.now() < this.nextPackTry) return 'calm';
            const pack = skills.pack.bind(skills);
            const loaded = await this.gesture(run, () => pack([...this.wanted, ...asked]), true);
            if (!loaded) return 'cancelled';
            // None near, or nothing it would take: not asked again at every step.
            if (loaded.code) this.nextPackTry = Date.now() + PACK_PAUSE_MS;
            return loaded.code ? 'calm' : 'acted';
        }
        const [item, n] = extra;
        console.log(`[bags] ${free} free slot(s): dropping ${spareJunk(item, n)} ${item}`);
        const discard = skills.discard.bind(skills);
        const outcome = await this.gesture(run, () => discard(item, spareJunk(item, n)), true);
        if (!outcome) return 'cancelled';
        return outcome.code ? 'calm' : 'acted';
    }
    /** The items the work under way names, in its goal or its plan: never dropped as junk. */
    private wanted: ReadonlySet<string> = new Set();
    /** True while a pursuit is under way: one started inside it gives it back its state when it ends. */
    private pursuing = false;
    /** Spawners that could not be dealt with, by "x,y,z". */
    private readonly leftAlone = new Set<string>();

    /**
     * Dug in, wait: until no monster is heard, for one who is armed or by day; until morning
     * otherwise; hurt, until health is back, eating what is carried. Then open the hole and climb out.
     */
    private async waitItOut(run: Run): Promise<'acted' | 'cancelled'> {
        const { world, skills } = this.deps;
        const dugIn = this.dugIn!;
        if (run.cancelled) return 'cancelled';
        // What goes through walls (a warden, vexes) finds the bot in its hole: out at once, and the rules of defense answer it.
        const pierced = world.threats(HORIZON).find(threat => menaceOf(threat.kind).throughWalls);
        if (pierced) {
            console.log(`[defense] a ${pierced.kind} is near, and a wall is no cover from it: coming out`);
            const outcome = await this.gesture(run, () => (dugIn.tall ? skills.leaveNiche() : skills.unshelter()), true);
            if (!outcome) return 'cancelled';
            this.dugIn = null;
            this.lastResponse = '';
            return 'acted';
        }
        dugIn.ticks++;
        const heard = world.hostiles(HEARING);
        const quiet = heard === 0;
        const day = !world.vitals().night;
        const situation = this.situation();
        const armed = situation.weapon >= ARMED;
        // As many ordinary monsters as the bot takes on in the open: in iron with a shield, four. Held to two, one dug in among
        // the skeletons of a trial spawner heard three for ever (they never leave, and night is nothing underground).
        const takenOn = Math.max(TAKEN_ON, Math.floor(capacityOf(situation)));
        // Quiet is enough for one who can fight, or by day; bare-handed at night it only lasts until
        // the next monster, so the bot stays put till morning. Armed, it also comes out to no more
        // than it can take on. And nobody waits for ever: by day, after long enough, out it comes.
        // A count heard through the ground comes and goes: few enough has to last before it is believed.
        // An angry enderman is not one to take on, however few: it is waited out.
        dugIn.few = armed && !dugIn.tall && heard <= takenOn ? dugIn.few + 1 : 0;
        const leave =
            dugIn.ticks >= MIN_SHELTER_TICKS &&
            ((quiet && (armed || day)) || dugIn.few >= STEADY_TICKS || (day && dugIn.ticks >= MAX_SHELTER_TICKS_BY_DAY));
        // Hunted by something too tall to come in, and armed: not for ever in a wall. What stands at the mouth is
        // struck, a sword reaching it where it cannot reach the bot; hurt, the bot waits and mends.
        if (dugIn.tall && armed && heard > 0 && world.vitals().health >= STRIKE_FROM_COVER_DOWN_TO) {
            const outcome = await this.gesture(run, () => skills.strike(STRIKE_FROM_COVER_DOWN_TO), true);
            return outcome ? 'acted' : 'cancelled';
        }
        // Something got in before the hole was closed: armed, it is struck where it stands, in the shaft. Not in a gap two high:
        // what is too tall to come in stands at its mouth, within the same reach, and is struck by the rule above while the bot
        // is in health. Hurt, the strike refused at once, and the bot struck nothing in a loop until the process was killed.
        const inside = dugIn.tall ? 0 : world.threats(INSIDE_REACH).length;
        if (inside > 0 && armed) {
            console.log('[defense] something got into the shelter: striking it');
            // From where it stands: a fight walks, and the way out of the hole leads to what is too tall to be reasoned with.
            const outcome = await this.gesture(run, () => (dugIn.tall ? skills.strike(STRIKE_FROM_COVER_DOWN_TO) : skills.fight(INSIDE_REACH)), true);
            if (!outcome) return 'cancelled';
            return 'acted';
        }
        // Hurt: eat what is carried, and stay in while health comes back. With nothing to eat and the bar too low for it to come
        // back, waiting mends nothing: then the rules above alone say when to leave.
        const hurt = world.vitals().health < HEALED;
        if (hurt && world.vitals().food < HEALING_FOOD) {
            const ate = await this.mend(MENDS, this.perceive([MENDS]), run, false, true);
            if (ate !== 'calm') return ate;
        }
        const mending = hurt && world.vitals().food >= HEALING_FOOD;
        if (!leave || mending) {
            if (dugIn.ticks % 5 === 1) console.log(`[defense] dug in: health ${world.vitals().health}, ${heard} monster(s) heard, ${day ? 'day' : 'night'}`);
            await this.sleep(SHELTER_TICK_MS);
            return 'acted';
        }
        console.log(`[defense] coming out after ${dugIn.ticks} checks: ${quiet ? 'all quiet' : `${heard} monster(s) left`}`);
        const outcome = await this.gesture(run, () => (dugIn.tall ? skills.leaveNiche() : skills.unshelter()), true);
        if (!outcome) return 'cancelled';
        this.dugIn = null;
        // Out because the wait was long, with more about than the bot takes on (the monsters of trial spawners never leave): it
        // walks away from them, and the task that brought it there ends, told to the player. Back into the hunt, a bot at full
        // health among eleven husks, slimes and a breeze was dead in twenty seconds.
        if (heard > takenOn) {
            console.log(`[defense] ${heard} monster(s) still about, more than I take on: walking away from them`);
            const away = await this.gesture(run, () => skills.flee(FLIGHT * 2), true);
            if (!away) return 'cancelled';
            if (this.queue[0]) this.overrun = { heard, task: this.queue[0] };
        }
        this.lastResponse = '';
        this.deps.emit({ type: 'resumed' });
        await this.sleep(STEP_PAUSE_MS);
        return 'acted';
    }

    // ---- tasks: what was asked, as a condition -----------------------------------

    private perceive(conditions: readonly Condition[], sight = true): State {
        const state = perceive(conditions, { world: this.deps.world, know: this.know, containers: this.deps.containers, portals: dimension => this.deps.places.known?.('nether_portal', dimension) ?? [], endPortals: () => this.deps.places.known?.('end_portal', END_PORTAL.from) ?? [], stronghold: near => this.stronghold(near), byEyes: this.deps.skills.sightEye !== undefined, xpFarms: () => this.xpFarms(), ledger: this.ledger, placed: this.stations.map(station => station.block), stationsFromBags: this.clumsy, far: this.far, sight });
        if (this.unsold.size > 0) state.unsold = [...this.unsold];
        return state;
    }
    /** The trades none of the villagers in sight made during the work under way: the plan gets the thing some other way. */
    private unsold = new Set<number>();
    /** Foods that could not be eaten, until when they are left alone (see mend). */
    private uneaten = new Map<string, number>();
    /** Bites in a row that did not take, by food: one alone is no reason to leave it. */
    private missedBites = new Map<string, number>();

    /** Where the seed puts the stronghold nearest a spot of the overworld: worked out once, the strongholds do not move. */
    private stronghold(near: Pos): Pos | null {
        const { seed, places } = this.deps;
        if (seed && this.strongholdAt === undefined) this.strongholdAt = strongholdNear(near, seed, undefined);
        // Else where the eyes pointed, read again each time: a throw from closer moves it.
        return this.strongholdAt ?? strongholdNear(near, null, places.known?.bind(places));
    }
    private strongholdAt: Pos | null | undefined;
    /** During a build, the spot it began from: stepped back to when it stands in the cells left (see work). */
    private aside: Pos | null = null;

    /**
     * Perceive and plan, looking around only when the plan needs to: first from the bags and the
     * cells alone, and again with what is in sight when that plan has something to fetch or make.
     */
    private perceiveAndPlan(goal: Condition): { state: State; planned: ReturnType<typeof plan> } {
        const blind = this.perceive([goal], false);
        const first = plan(goal, blind, this.know);
        if (first.ok && !first.actions.some(action => FETCHES.has(action.op))) return { state: blind, planned: first };
        const state = this.perceive([goal]);
        return { state, planned: plan(goal, state, this.know) };
    }

    /** The xp farms the player showed, in every world. */
    private xpFarms(): { at: Pos; dimension: string }[] {
        const { places } = this.deps;
        return xpFarms(places.known ? (kind, dimension) => places.known!(kind, dimension) : undefined);
    }

    /** A fresh counter in the ledger. */
    private entry(): string {
        return `e${++this.entries}`;
    }

    /**
     * Write on the task at the head of the queue what was just settled for it (its cells, its site, its
     * goal), and save. On the head as it is now, not as it was when the task started: what was written
     * on it since (the frame `layOut` gives every build of a pattern, this one included) stays.
     */
    private settle<T extends Task>(type: T['type'], settled: Partial<T>): void {
        const head = this.queue[0];
        if (head?.type !== type) return;
        this.queue[0] = { ...head, ...settled };
        this.deps.persist(this.state());
    }

    /** A tree begun: it counts from now on and its saplings are owed, written down at once, whatever becomes of the gesture. */
    private owe(stump: Stump): void {
        const task = this.queue[0];
        if (task?.type !== 'obtain') return;
        this.queue[0] = { ...task, felled: (task.felled ?? 0) + 1, ...(stump.feet.length > 0 ? { stumps: [...(task.stumps ?? []), stump] } : {}) };
        this.deps.persist(this.state());
    }

    /**
     * Whole trees felled and sown back, the way a player does it: one tree, then its saplings
     * (looked for in its own leaves by the gesture, further off here when those gave none) put
     * back at its foot; then the next tree. Trees are counted, not logs. What is owed is sown
     * first, so that a restart or a reflex in the middle leaves no tree behind.
     */
    private async fell(task: Extract<Task, { type: 'obtain' }>, run: Run): Promise<Verdict> {
        for (;;) {
            const current = this.queue[0];
            if (current?.type !== 'obtain') return 'cancelled';
            const [stump, ...rest] = current.stumps ?? [];
            if (stump) {
                const sown = await this.pursue(all(stump.feet.map(foot => cell(foot, [stump.sapling]))), run, { subject: stump.sapling });
                if (sown === 'cancelled') return sown;
                const { stumps: _sown, ...settled } = current;
                this.queue[0] = rest.length > 0 ? { ...settled, stumps: rest } : settled;
                this.deps.persist(this.state());
                if (sown !== 'done') return sown;
                continue;
            }
            const felled = current.felled ?? 0;
            if (felled >= (task.trees ?? 1)) return 'done';
            // One more log is one more tree: the gesture sees through the tree it begins.
            const carried = task.items.reduce((sum, item) => sum + (this.deps.world.inventory()[item] ?? 0), 0);
            const verdict = await this.pursue(has(task.items, carried + 1), run, { sowBack: true });
            if (verdict !== 'done') return verdict;
            // Logs that came from no tree the gesture could tell (a giant, taken log by log) count as one all the same: the task ends.
            const after = this.queue[0];
            if (after?.type === 'obtain' && (after.felled ?? 0) === felled) {
                this.queue[0] = { ...after, felled: felled + 1 };
                this.deps.persist(this.state());
            }
        }
    }

    /**
     * Keep a machine running: go to it, read it as it stands now that its chunks are loaded, walk to where it all runs, and
     * keep to that spot as the stance, gone back to after every task.
     */
    private async tend(task: Extract<Task, { type: 'tend' }>, run: Run): Promise<Verdict> {
        const { world, places, data } = this.deps;
        if (task.place) {
            const target = places.get(task.place);
            if (!target) return blocked('unknown_place', task.place);
            const there = await this.pursue({ kind: 'near', to: { pos: target }, within: ARRIVAL_DISTANCE }, run, { subject: task.place });
            if (there !== 'done') return there;
        }
        const shown = task.at ?? (task.place ? places.get(task.place) : null) ?? world.position();
        // Far off, its chunks are not loaded, or not all: close enough first that the whole of it is seen.
        if (Math.hypot(shown.x - world.position().x, shown.z - world.position().z) > MACHINE_SEEN) {
            const near = await this.pursue({ kind: 'near', to: { pos: shown }, within: ARRIVAL_DISTANCE }, run, { subject: 'machine' });
            if (near !== 'done') return near;
        }
        const dimension = world.whereabouts().dimension;
        const view = machineView(world, data);
        const machine = readMachine(view, shown, dimension);
        if (!machine) return blocked('no_machine', 'machine');
        const stand = standFor(view, machine, world.simulationDistance?.() ?? SIMULATION_DEFAULT, dimension, shown, !task.at && task.place !== null);
        if (!stand.ok) return stand.why === 'too_wide' ? blocked('machine_too_wide', String(stand.chunks), `${stand.most} at most`) : blocked('no_stand', 'machine');
        console.log(`[tend] ${machine.blocks} blocks, ${machine.spawns.length} cells where monsters are made, waiting at ${stand.at.x} ${stand.at.y} ${stand.at.z}`);
        const arrived = await this.pursue({ kind: 'near', to: { pos: stand.at }, within: 1 }, run, { subject: 'machine' });
        if (arrived !== 'done') return arrived;
        // The stance from now on: kept across restarts, and gone back to once whatever comes next is done.
        this.stance = { kind: 'stay', at: stand.at, dimension };
        this.deps.persist(this.state());
        this.made.push(
            `waiting at ${stand.at.x} ${stand.at.y} ${stand.at.z}, from where the server runs all of the machine` +
                (stand.spawning === null ? '' : `, and monsters are made on ${Math.round(stand.spawning * 100)}% of its dark floors (none within 24 blocks of a player, nor beyond 128)`),
        );
        return 'done';
    }

    private runTask(task: Task, run: Run): Promise<Verdict> {
        const { world, places } = this.deps;
        switch (task.type) {
            case 'obtain':
                return task.trees ? this.fell(task, run) : this.pursue(has(task.items, task.count), run);
            case 'give': {
                if (world.distanceToPlayer(task.player) === null) return Promise.resolve(blocked('player_not_found', task.player));
                return this.hand(task.items, task.count, { player: task.player }, run);
            }
            case 'store':
                if (task.into !== null) return this.storeInto(task, run);
                // A chest close by, or one remembered from before: any will do, the ender ones too.
                if (!world.chestNearby() && this.deps.containers.containers(world.whereabouts().dimension).length === 0) return Promise.resolve(blocked('no_chest', 'chest'));
                return this.hand(task.items, task.count, 'chest', run);
            case 'come':
                return this.pursue({ kind: 'near', to: { player: task.player }, within: ARRIVAL_DISTANCE }, run);
            case 'travel':
                return this.pursue({ kind: 'in', dimension: task.dimension }, run, { subject: task.dimension.replaceAll('_', ' '), far: task.far === true });
            case 'goto': {
                const target = places.get(task.place);
                if (!target) return Promise.resolve(blocked('unknown_place', task.place));
                return this.pursue({ kind: 'near', to: { pos: target }, within: ARRIVAL_DISTANCE }, run, { subject: task.place });
            }
            case 'tend':
                return this.tend(task, run);
            case 'check':
                return this.check(task, run);
            case 'mark': {
                const at = task.of !== undefined ? places.get(task.of) : (task.at ?? world.position());
                if (!at) return Promise.resolve(blocked('unknown_place', task.of ?? task.place));
                places.set(task.place, at, world.whereabouts(at), 'player', task.kind, task.use);
                // A farm marked changes what is done with the spawner round it (its torches taken back): looked at again at once.
                if (task.kind === XP_FARM) this.nextSpawnerLook = 0;
                return Promise.resolve('done');
            }
            case 'reserve':
                return Promise.resolve(this.reserve(task));
            case 'sleep':
                return this.goToBed(task, run);
            case 'take':
                return this.takeFrom(task, run);
            case 'locate':
                return this.locate(task, run);
            case 'explore':
                return this.pursue({ kind: 'explored', key: this.entry(), hops: 1 }, run);
            case 'search':
                return this.pursue(has(task.items, task.count), run, { far: true });
            case 'kill':
                return this.pursue({ kind: 'slain', key: this.entry(), mob: task.mob, count: task.count, ...(task.asIs ? { asIs: true } : {}), ...(task.risky ? { risky: true } : {}) }, run, { subject: task.mob.replaceAll('_', ' ') });
            case 'tame':
                return this.pursue({ kind: 'tamed', key: this.entry(), mob: task.mob, count: task.count, ...(task.chest ? { chest: true } : {}) }, run, { subject: task.mob });
            case 'pet':
                return this.orderPets(task, run);
            case 'breed':
                return this.breed(task, run);
            case 'herd':
                return this.herd(task, run);
            case 'enchant':
                return this.enchant(task, run);
            case 'combine':
                if (task.done) return Promise.resolve('done');
                return this.pursue({ kind: 'combined', key: this.entry(), item: task.item, with: task.with, ...(task.enchantments ? { enchantments: task.enchantments } : {}) }, run, { subject: task.item });
            case 'recover': {
                // In another world (the End, its portal by the bed the bot came back to life in): through the portal first.
                // One try: a place that killed the bot once is not worth insisting on.
                const before = { ...world.inventory() };
                return (task.dimension && world.whereabouts().dimension !== task.dimension ? this.pursue({ kind: 'in', dimension: task.dimension }, run, { subject: 'your things', patience: 1 }) : Promise.resolve<Verdict>('done'))
                    .then(through => (through === 'done' ? this.pursue({ kind: 'near', to: { pos: task.at }, within: 2 }, run, { subject: 'your things', patience: 1 }) : through))
                    .then(async verdict => {
                    // Standing there is enough: what lies on the ground is picked up by itself.
                    if (verdict !== 'done') return verdict;
                    await this.sleep(PICKUP_MS);
                    // What was there, told as it is: sent back later, the things were gone, and the model said it had them all.
                    const now = world.inventory();
                    const picked = Object.entries(now).flatMap(([item, count]) => (count > (before[item] ?? 0) ? [`${count - (before[item] ?? 0)} ${item.replaceAll('_', ' ')}`] : []));
                    this.made.push(picked.length > 0 ? `picked up ${picked.join(', ')}` : 'nothing was left lying there');
                    return verdict;
                });
            }
            case 'dig':
                return this.dig(task, run);
            case 'build':
                return this.build(task, run);
            case 'script':
                return this.script(task, run);
            case 'fill':
                return this.fill(task.materials, run);
        }
    }

    /**
     * Feed grown animals two by two where they are kept (saved when the task starts, so that a
     * restart breeds the same herd): a goal of that many more young ones there, which only
     * breeding brings about; grown ones are led there first when there are not two.
     */
    private async breed(task: Extract<Task, { type: 'breed' }>, run: Run): Promise<Verdict> {
        const { world, places } = this.deps;
        if (!this.know.livestock[task.mob]) return blocked('unsupported', task.mob);
        // Where the check of the turn found them (a pen), else around the bot, as far as that check looked.
        const kept = task.place !== undefined ? places.get(task.place) : undefined;
        if (task.place !== undefined && !kept) return blocked('unknown_place', task.place);
        const within = kept ? PEN_REACH : HERD_RANGE;
        let goal = task.goal;
        if (!goal) {
            const at = kept ?? world.position();
            const { adults, young } = world.creatures(task.mob, at, within);
            if (adults < 2) return blocked('no_pair', task.mob);
            // Young ones more than there are now: leading another grown one there is no breeding.
            goal = { at, count: young + Math.min(task.pairs, Math.floor(adults / 2)) };
            this.settle<typeof task>('breed', { goal });
        }
        return this.pursue({ kind: 'creatures', mob: task.mob, at: goal.at, within, count: goal.count, of: 'young' }, run, { subject: task.mob });
    }

    /**
     * That many more enchanted items of a kind than when the task started, counted then and saved (a book is held enchanted
     * as an enchanted book), enchanted as the player asked.
     */
    private enchant(task: Extract<Task, { type: 'enchant' }>, run: Run): Promise<Verdict> {
        const wish: Wish = {
            ...(task.enchantments && task.enchantments.length > 0 ? { want: task.enchantments } : {}),
            ...(task.level !== undefined ? { level: task.level } : {}),
            ...(task.spend !== undefined ? { spend: task.spend } : {}),
            // A wanted enchantment is looked for again when no offer shows it, unless no book can be had for it (see validate.ts).
            ...(task.enchantments && task.enchantments.length > 0 ? { rerolls: task.rerolls ?? ENCHANTING.rerolls } : {}),
        };
        const goalOf = (count: number): Condition => ({ kind: 'enchanted', items: [task.item], count, ...(Object.keys(wish).length > 0 ? { wish } : {}) });
        let goal = task.goal;
        if (goal === undefined) {
            goal = enchantedHeld(this.perceive([goalOf(1)], false), [task.item], this.know) + task.count;
            this.settle<typeof task>('enchant', { goal });
        }
        return this.pursue(goalOf(goal), run, { subject: task.item });
    }

    /** Animals of a kind standing at a named place: a goal, reached by leading grown ones there, or by breeding those already there. */
    private herd(task: Extract<Task, { type: 'herd' }>, run: Run): Promise<Verdict> {
        if (!this.know.livestock[task.mob]) return Promise.resolve(blocked('unsupported', task.mob));
        const target = this.deps.places.get(task.place);
        if (!target) return Promise.resolve(blocked('unknown_place', task.place));
        return this.pursue({ kind: 'creatures', mob: task.mob, at: target, within: HERD_ARRIVAL, count: task.count }, run, { subject: task.mob });
    }

    /**
     * Ask the seed where the nearest of a kind is. It gives where, never how high the ground is
     * there, so nothing is promised of a height: asked to go, the bot walks to the column, leg
     * after leg as the world loads in, and the spot becomes a place of its own ("nearest_village")
     * only once the bot stands on it and its height is known. Never under a name a player gave.
     */
    private async locate(task: Extract<Task, { type: 'locate' }>, run: Run): Promise<Verdict> {
        const { seed, world, places } = this.deps;
        if (!seed) return blocked('unsupported', task.what);
        const dimension = world.whereabouts().dimension;
        const spot = seed.locate(task.what, world.position(), LOCATE_RADIUS, dimension);
        const subject = task.what.replaceAll('_', ' ');
        if (!spot) return blocked('none_by_seed', subject);
        this.deps.emit({ type: 'located', spot });
        // Another dimension is told of, not walked to: the way there is through a portal.
        if (!task.go || spot.dimension !== dimension) return 'done';
        const arrived = await this.walkToColumn(spot, subject, run);
        if (arrived !== 'done') return arrived;
        // What lies underground is entered from the column, at the height the player gave and only then: going down is digging
        // through rock, never done on a guess (the model sends "go" on a plain question), and the walk there is a task like any other.
        const depth = task.y;
        if (depth !== null) {
            const at = world.position();
            const inside = await this.pursue({ kind: 'near', to: { pos: { x: Math.round(at.x), y: depth, z: Math.round(at.z) } }, within: ARRIVAL_DISTANCE }, run, { subject });
            if (inside !== 'done') return inside;
        }
        places.set(`nearest_${task.what}`, world.position(), world.whereabouts(), 'pattern');
        return 'done';
    }

    /**
     * Before a far search spirals, head for where what it looks for lives (its habitat, a line of scarce.ts): a structure or a
     * biome of the seed when it is known, else a biome in the loaded chunks, which the game tells further than a block is seen.
     * 'none' when there is nowhere to head for (already there, no habitat, nothing in the loaded land): the spiral goes on, and looks
     * again at the next hop. 'nowhere' when the seed itself found nothing: asking it costs seconds, and the answer does not change.
     */
    private async headForHabitat(kinds: readonly string[], subject: string, run: Run): Promise<Verdict | 'none' | 'nowhere' | 'went'> {
        const habitat = habitatOf(kinds, this.deps.world.whereabouts().dimension);
        if (!habitat) return 'none';
        const { seed, world } = this.deps;
        const here = world.position();
        const { dimension, biome } = world.whereabouts();
        if (inBiome(biome, habitat.biomes ?? [])) return 'none';
        let found: { what: string; x: number; z: number; source: 'seed' | 'chunks' | 'map' } | null = null;
        if (seed && habitat.structure) {
            const spot = seed.locate(habitat.structure, here, LOCATE_RADIUS, dimension);
            if (spot && spot.dimension === dimension) found = { what: spot.kind, x: spot.x, z: spot.z, source: 'seed' };
        }
        // Without the seed, an explorer map carried shows where one lies, as it does a player: the overworld's structures only.
        if (!found && habitat.structure && dimension === 'overworld') {
            const spot = world.charted(habitat.structure);
            if (spot) found = { what: habitat.structure, x: spot.x, z: spot.z, source: 'map' };
        }
        if (!found && habitat.biomes) {
            const spot = seed?.biome(habitat.biomes, here, BIOME_RADIUS, dimension);
            if (spot) found = { what: spot.kind, x: spot.x, z: spot.z, source: 'seed' };
            else if (!seed) {
                const at = world.biomeNear(habitat.biomes);
                if (at) found = { what: habitat.biomes.join(' or '), x: at.x, z: at.z, source: 'chunks' };
            }
        }
        // What lives beyond the End's void, with nothing to head for out there: through a gateway first, the search spirals on from
        // the other side. With the seed, the walk to the city goes through one by itself (the long walk's gateway).
        if (!found && habitat.beyondVoid && dimension === END_PORTAL.to && Math.hypot(here.x, here.z) < END_VOID.island) {
            this.deps.emit({ type: 'heading', what: 'the outer islands of the End', x: 0, z: 0, away: END_VOID.island * 2, way: compass(here.x, here.z), source: 'chunks' });
            const outcome = await this.gesture(run, () => this.deps.skills.crossVoid());
            if (!outcome) return 'cancelled';
            if (outcome.code) return blocked(outcome.code, subject, outcome.log);
            return 'went';
        }
        if (!found) return seed ? 'nowhere' : 'none';
        const away = Math.round(Math.hypot(found.x - here.x, found.z - here.z));
        const deep = habitat.below !== undefined && found.what === habitat.structure && here.y > habitat.below;
        // Close enough to be walked to as part of the search itself: nothing to announce. Unless what is sought lives deep under
        // it: brought over trial chambers by a "locate", the search spiralled on the surface above them.
        if (away <= HEADING_MIN && !deep) return 'none';
        if (away > HEADING_MIN) {
            this.deps.emit({ type: 'heading', what: found.what, x: found.x, z: found.z, away, way: compass(found.x - here.x, found.z - here.z), source: found.source });
            const arrived = await this.walkToColumn(found, subject, run);
            if (arrived !== 'done') return arrived;
        }
        // What only lives underground (slimes of a slime chunk): the way down is dug from the column, as `locate` does when told a height.
        if (habitat.below !== undefined && found.what === habitat.structure && world.position().y > habitat.below) {
            const at = world.position();
            const inside = await this.pursue({ kind: 'near', to: { pos: { x: Math.round(at.x), y: habitat.below, z: Math.round(at.z) } }, within: ARRIVAL_DISTANCE }, run, { subject });
            if (inside !== 'done') return inside;
        }
        return 'went';
    }

    /**
     * A long walk to a spot known by x and z: legs, each as far as the loaded world lets the
     * path-finder see. Given up when three legs in a row gain next to nothing.
     */
    private async walkToColumn(spot: { readonly x: number; readonly z: number }, subject: string, run: Run): Promise<Verdict> {
        const { world, skills } = this.deps;
        let stalls = 0;
        for (let leg = 0; leg < MAX_LEGS; leg++) {
            // What cut the last leg short is dealt with before the next: hunger stopped the walk every two seconds, and
            // nothing between two legs ate.
            let urgent = await this.survive(run);
            while (urgent === 'acted') urgent = await this.survive(run);
            if (urgent === 'cancelled') return 'cancelled';
            const here = world.position();
            const left = Math.hypot(spot.x - here.x, spot.z - here.z);
            if (left <= ARRIVAL_DISTANCE + 2) return 'done';
            const outcome = await this.gesture(run, () => skills.goToColumn(spot.x, spot.z, ARRIVAL_DISTANCE));
            if (!outcome) return 'cancelled';
            if (outcome.code) return blocked(outcome.code, subject, outcome.log);
            const now = world.position();
            const gained = left - Math.hypot(spot.x - now.x, spot.z - now.z);
            // A leg cut short by a reflex is not a leg that failed.
            stalls = gained < MIN_LEG_GAIN && !outcome.interrupted ? stalls + 1 : 0;
            if (stalls >= MAX_STALLS) return blocked('unreachable', subject, outcome.log);
        }
        return blocked('unreachable', subject);
    }

    /**
     * A chest the player pointed at: walk to it, open it, take what was asked out of it, or only
     * look. The bot may never have seen it: opening it tells the bot, and through the event, the
     * player, what it holds. The player asked in person, so no rule on chests is consulted.
     */
    private async takeFrom(task: Extract<Task, { type: 'take' }>, run: Run): Promise<Verdict> {
        const { world, places, skills, containers } = this.deps;
        let near: Position | null = null;
        let radius = CHEST_SEARCH;
        let subject = 'chest';
        if (task.place === 'ender') {
            // An ender chest in sight: the nearest of the containers around that is one.
            subject = 'ender chest';
        } else if (task.place === 'player') {
            near = task.player ? world.playerPosition(task.player) : null;
            if (!near) return blocked('player_not_found', task.player ?? 'player');
            radius = PLAYER_RADIUS * 2;
        } else if (task.place !== null) {
            near = places.get(task.place) ?? null;
            if (!near) return blocked('unknown_place', task.place);
            radius = PLACE_RADIUS;
            subject = task.place;
        }
        // The chests there may lie out of the loaded world from here: go and see them first.
        if (near) {
            const arrival = await this.pursue({ kind: 'near', to: { pos: near }, within: ARRIVAL_DISTANCE }, run, { subject });
            if (arrival !== 'done') return arrival;
        }
        const found = world.containersAround(near, radius).find(container => task.place !== 'ender' || container.block === 'ender_chest');
        if (!found) return blocked('no_chest', subject);

        let left = task.count ?? EVERYTHING;
        let taken = 0;
        for (const item of task.items ?? [null]) {
            if (item !== null && left <= 0) break;
            const before = item === null ? 0 : (world.inventory()[item] ?? 0);
            const outcome = await this.gesture(run, () => skills.take(item, left, found.at, true));
            if (!outcome) return 'cancelled';
            if (outcome.code) return blocked(outcome.code, item ?? subject, outcome.log);
            if (item !== null) {
                const got = (world.inventory()[item] ?? 0) - before;
                taken += got;
                left -= got;
            }
        }
        // What it holds now, whatever was done: for the player to be told.
        const record = containers.containers(world.whereabouts(found.at).dimension).find(known => known.at.x === found.at.x && known.at.y === found.at.y && known.at.z === found.at.z);
        this.deps.emit({ type: 'chest_opened', block: found.block, items: record?.items ?? {} });
        if (task.items !== null && taken === 0) return blocked('not_in_chest', task.items[0] ?? 'it');
        return 'done';
    }

    /** Go to bed now, or say whether to go with the players from now on. */
    /** One gesture: the pets are near, or they are not. Cut short by a danger, it is done again once the danger is dealt with. */
    private async orderPets(task: Extract<Task, { type: 'pet' }>, run: Run): Promise<Verdict> {
        for (let tries = 0; tries < MAX_STRUGGLES; tries++) {
            const outcome = await this.gesture(run, () => this.deps.skills.orderPets(task.mob, task.sit, task.player));
            if (!outcome) return 'cancelled';
            if (!outcome.interrupted) return outcome.code ? blocked(outcome.code, task.mob ?? 'pet') : 'done';
            let urgent = await this.survive(run);
            while (urgent === 'acted') urgent = await this.survive(run);
            if (urgent === 'cancelled') return 'cancelled';
        }
        return blocked('step_failed', task.mob ?? 'pet');
    }

    private async goToBed(task: Extract<Task, { type: 'sleep' }>, run: Run): Promise<Verdict> {
        if (task.when !== 'now') {
            this.setAwake(task.when === 'never');
            return 'done';
        }
        if (!this.deps.skills.sleep) return blocked('unsupported', 'bed');
        const night = this.deps.world.vitals().night;
        const outcome = await this.lieDown(run, null);
        if (!outcome) return 'cancelled';
        if (outcome.code) return blocked(outcome.code, 'bed', outcome.log);
        if (!night) this.made.push('it is day: the bot did not lie down, one only sleeps at night; clicking the bed set its spawn there');
        return 'done';
    }

    /**
     * Say what may be taken out of chests: an item anywhere, the chests around a place, or the
     * chest at the player's side. Written at once, so that the rule holds before the next gesture.
     */
    private reserve(task: Extract<Task, { type: 'reserve' }>): Verdict {
        const { world, places, containers } = this.deps;
        let area: AccessRule['area'] = null;
        if (task.place !== null) {
            const dimension = world.whereabouts().dimension;
            const at = task.place === 'player' ? (task.player ? world.playerPosition(task.player) : null) : (places.get(task.place) ?? null);
            if (!at) return blocked(task.place === 'player' ? 'player_not_found' : 'unknown_place', task.place === 'player' ? (task.player ?? 'player') : task.place);
            area = { dimension, at, radius: task.place === 'player' ? PLAYER_RADIUS : PLACE_RADIUS };
        }
        containers.addRule({ item: task.item, area, allowed: task.allowed });
        return 'done';
    }

    /**
     * Store into a chosen chest, and no other: an ender chest the bot knows, the chest at the player's side, or the one nearest to a
     * place. The walk there, the finding of the chest and the deposit are done here rather than planned: what the player named is
     * the one chest that will do.
     */
    private async storeInto(task: Extract<Task, { type: 'store' }>, run: Run): Promise<Verdict> {
        const { world, places, skills, containers } = this.deps;
        let at: Position | null = null;
        let subject = 'chest';
        if (task.into === 'ender') {
            const here = world.position();
            const ender = containers.containers(world.whereabouts().dimension).filter(record => record.block === 'ender_chest').sort((a, b) => dist(a.at, here) - dist(b.at, here))[0];
            if (!ender) return blocked('no_chest', 'ender chest');
            at = ender.at;
            subject = 'ender chest';
        } else {
            const near = task.into === 'player' ? (task.player ? world.playerPosition(task.player) : null) : (places.get(task.into ?? '') ?? null);
            if (!near) return blocked(task.into === 'player' ? 'player_not_found' : 'unknown_place', task.into === 'player' ? (task.player ?? 'player') : (task.into ?? 'place'));
            subject = task.into ?? 'chest';
            const arrival = await this.pursue({ kind: 'near', to: { pos: near }, within: ARRIVAL_DISTANCE }, run, { subject });
            if (arrival !== 'done') return arrival;
            at = world.containersAround(near, task.into === 'player' ? PLAYER_RADIUS * 2 : PLACE_RADIUS)[0]?.at ?? null;
            if (!at) return blocked('no_chest', subject);
        }
        const inventory = world.inventory();
        const names = task.items === 'all' ? Object.keys(inventory) : task.items;
        let remaining = task.count ?? Infinity;
        let stored = 0;
        for (const item of names) {
            const kept = task.items === 'all' && CROPS.some(crop => crop.plot !== null && crop.seed === item) ? SEED_RESERVE : 0;
            const amount = Math.min((inventory[item] ?? 0) - kept, remaining);
            if (amount <= 0) continue;
            const before = world.inventory()[item] ?? 0;
            const outcome = await this.gesture(run, () => skills.store(item, amount, at, true));
            if (!outcome) return 'cancelled';
            if (outcome.code) return blocked(outcome.code, subject, outcome.log);
            const put = before - (world.inventory()[item] ?? 0);
            stored += put;
            remaining -= put;
        }
        if (stored === 0) return blocked('nothing_to_give', task.items === 'all' ? 'inventory' : (task.items[0] ?? ''));
        return 'done';
    }

    /** Give or store what is carried: one counter per kind of item, so that what was really handed over is known. */
    private hand(items: readonly ItemName[] | 'all', limit: number | null, to: 'chest' | { player: string }, run: Run): Promise<Verdict> {
        const inventory = this.deps.world.inventory();
        const names = items === 'all' ? Object.keys(inventory) : items;
        let remaining = limit ?? Infinity;
        const parts: Atom[] = [];
        for (const item of names) {
            // Handing over "everything" keeps back what the next field is sown with.
            const kept = items === 'all' && CROPS.some(crop => crop.plot !== null && crop.seed === item) ? SEED_RESERVE : 0;
            const take = Math.min((inventory[item] ?? 0) - kept, remaining);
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
            // A spot shown exactly is where the room starts, whichever side of it the bot stopped on, and
            // the way the player looked as they showed it is the way it goes, unless one was asked for.
            site = task.where.kind === 'spot' ? { origin: { ...task.where.at }, facing: task.direction ?? task.where.facing ?? world.facing() } : { origin: world.position(), facing: task.direction ?? world.facing() };
            // Looked at again from where the bot actually stands: a room in the open air is not dug, nor reported dug.
            const open = underGround(task.room, site, coversOf(world));
            if (open) return blocked('open_ground', 'room', openGroundProblem(task.room, open));
            this.settle<typeof task>('dig', { site });
            // Remember which blocks were rock: lighting and filling the room later rely on it.
            const planned = roomCells(task.room, site);
            const solid = [...planned.stairs, ...planned.room].filter(position => world.solidCount([position]) === 1);
            this.deps.rooms.save({ room: task.room, site, dug: solid });
        }
        const { stairs, room } = roomCells(task.room, site);
        return this.pursue(all([...stairs, ...room].map(position => cell(position, [AIR]))), run, { work: 'digging', subject: 'room' });
    }

    /**
     * The ground a crop floor is best laid on: the crop's own ground, and whatever an item used on
     * it turns into that ground (earth, for farmland). Undefined for anything else.
     */
    private soilFor(task: Extract<Task, { type: 'build' }>): ReadonlySet<string> | undefined {
        const ground = task.shape.kind === 'floor' && task.block ? this.know.growsOn[task.block] : undefined;
        if (!ground || ground.length === 0) return undefined;
        const workable = this.know.uses.flatMap(use => (use.change?.cell === 'itself' && use.on !== 'any' && use.change.into.some(block => ground.includes(block)) ? use.on : []));
        return new Set([...ground, ...workable]);
    }

    /** Lay a build out into cells, once, when the task starts. */
    private async layOut(task: Extract<Task, { type: 'build' }>, run: Run): Promise<readonly PlannedCell[] | Verdict> {
        const { data, world, rooms } = this.deps;
        let frame: Frame;
        if (task.where.kind === 'room') {
            const record = rooms.last();
            if (!record) return blocked('no_room', 'room');
            frame = roomFrame(record.room, record.site);
        } else if (task.site?.frame) {
            frame = task.site.frame;
        } else {
            const arrival = await this.goToLocation(task.where, run);
            if (arrival !== 'done') return arrival;
            frame = task.where.kind === 'spot' ? { origin: { ...task.where.at }, facing: task.direction ?? task.where.facing ?? world.facing() } : { origin: world.position(), facing: task.direction ?? world.facing() };
            // "Right there": the frame sits on the spot that was named, not on where the bot stopped near it.
            const named = task.site?.exact ? this.spotOf(task.where) : null;
            if (named) frame = { origin: { x: Math.floor(named.x), y: Math.floor(named.y), z: Math.floor(named.z) }, facing: frame.facing };
            // Otherwise what a pattern builds goes where there is room for all of it, not on top of what is there.
            else if (task.site?.footprint) {
                const origin = chooseSite({ blockAt: position => world.blockAt(position), isWalkThrough: block => data.isWalkThrough(block) }, frame.origin, frame.facing, task.site.footprint, undefined, this.soilFor(task));
                // Water every way: saying so beats laying a field out on a lake and walking at its bed.
                if (!origin) return blocked('no_ground', task.block && task.block !== 'air' ? task.block : 'that');
                if (origin.x !== frame.origin.x || origin.z !== frame.origin.z) {
                    const moved = await this.pursue({ kind: 'near', to: { pos: origin }, within: 1 }, run, { subject: 'a clear spot' });
                    if (moved === 'cancelled') return moved;
                    // A clear spot no walk leads to (down a cliff, across water): the build goes where
                    // the bot stands, and clears what is in its way there.
                    if (moved === 'done') frame = { origin, facing: frame.facing };
                    else frame = { origin: world.position(), facing: frame.facing };
                }
            }
            // The other builds of the same pattern, still to come, are laid out in this very frame.
            const key = task.site?.key;
            if (key) {
                this.queue.forEach((queued, index) => {
                    if (queued.type === 'build' && queued.site?.key === key) this.queue[index] = { ...queued, site: { ...queued.site, frame } };
                });
                // Saved at once: a restart in the middle of the build carries on in this frame, not in one taken from wherever the bot stands then.
                this.deps.persist(this.state());
            }
        }
        // The named spots of a pattern become places, for the steps that come after the build.
        for (const mark of task.marks ?? []) {
            const at = toWorld(frame, ...mark.at);
            this.deps.places.set(mark.place, at, world.whereabouts(at), 'pattern');
        }

        let cells: PlannedCell[];
        if (task.terrain && task.site?.footprint) {
            // Making room: everything in the footprint that the builds to come do not decide on themselves.
            const taken = new Set<string>();
            const key = task.site.key;
            for (const queued of this.queue) {
                if (queued.type !== 'build' || queued.site?.key !== key || queued.shape.kind !== 'boxes') continue;
                for (const box of queued.shape.boxes) {
                    for (let right = Math.min(box.from[0], box.to[0]); right <= Math.max(box.from[0], box.to[0]); right++) {
                        for (let up = Math.min(box.from[1], box.to[1]); up <= Math.max(box.from[1], box.to[1]); up++) {
                            for (let forward = Math.min(box.from[2], box.to[2]); forward <= Math.max(box.from[2], box.to[2]); forward++) taken.add(`${right},${up},${forward}`);
                        }
                    }
                }
            }
            const found = terrainCells({ blockAt: position => world.blockAt(position), isWalkThrough: block => data.isWalkThrough(block) }, frame, task.site.footprint, taken, task.terrain);
            if (found === null) return blocked('unreachable', 'the spot to clear');
            if (found.length > CLEAR_LIMIT) return blocked('too_big', `${found.length} blocks to clear`);
            cells = found;
        } else if (task.shape.kind === 'space' && task.shape.mode === 'light') {
            // Lit is what the bot sees as lit: the space it stands in (or the one it was sent to), whatever dug it.
            const space = world.openSpace(frame.origin, BUILD_LIMITS.cells);
            if (space === null) return blocked('too_big', 'space');
            if (space.length === 0) return blocked('no_space', 'space');
            cells = torchCells(space, position => world.lightAt(position), frame.origin);
        } else if (task.shape.kind === 'space') {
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
                return this.fill(task.block ? [task.block] : null, run);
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
            cells = spaceCells(space, block);
        } else {
            const block = task.block ?? AIR;
            const passable = data.isWalkThrough(block);
            // What goes only where the cell is open (the wall of something dug, where a cave opens into it) leaves the rock in place.
            const open = (name: string) => /^(air|cave_air|void_air|water|lava)$/.test(name) || data.isWalkThrough(name);
            cells = shapeCells(task.shape, frame, block, passable).filter(planned => planned.only !== 'open' || open(world.blockAt(planned) ?? 'air'));
            // A gate of another wood where any gate goes is the gate: what any wood would do is not broken to put another up. A farm
            // asked for again sent the bot out for cherry logs, its oak gate standing there. A wood or a colour the player named stays.
            const kin = kinOf(data);
            cells = cells.map(planned => {
                const standing = world.blockAt(planned);
                return planned.any && standing && standing !== planned.block && kin.get(standing) !== undefined && kin.get(standing) === kin.get(planned.block) ? { ...planned, block: standing } : planned;
            });
            // One thing to put down goes where there is room for it: next to what is already there.
            if (task.shape.kind === 'single' && block === 'fire') cells = [{ ...hearth(this.deps.world, frame), block }];
            else if (task.shape.kind === 'single' && !passable) cells = [{ ...freeSpot(this.deps.world, frame, block.endsWith('_bed')), block }];
        }
        if (cells.length > BUILD_LIMITS.cells) return blocked('too_big', String(cells.length));
        return orderCells(cells, world.position(), block => POWER_SOURCES.has(block));
    }

    private async build(task: Extract<Task, { type: 'build' }>, run: Run): Promise<Verdict> {
        let cells = task.cells;
        if (!cells) {
            const laidOut = await this.layOut(task, run);
            if (!Array.isArray(laidOut)) return laidOut as Verdict;
            cells = laidOut as readonly PlannedCell[];
            this.settle<typeof task>('build', { cells });
            // Kept as soon as it is decided, not once it stands: a build cut short is still what the player asked for, and a look
            // over it finishes it. A farm's water was blocked, and the farm looked over later had no water to put in.
            this.noteBuilt(task, cells);
        }
        // The planner only knows which block goes where: which way it faces, and the state it stands in, are handed to the hands
        // from the layout.
        this.shapes = new Map(cells.flatMap(planned => (planned.facing || planned.state ? [[key(planned), { facing: planned.facing, state: planned.state }] as const] : [])));
        // A build that only digs (the room of a pattern) is told as digging: told "blocks to put down", the model spoke of bricks and walls.
        const work: CellWork = task.shape.kind === 'space' ? (task.shape.mode === 'light' ? 'lighting' : 'filling') : cells.every(planned => planned.block === AIR) ? 'digging' : 'building';
        const accepted = this.acceptance(task.shape.kind === 'frame');
        // Ground that is fine as it is stays as it is: grass or sand under sugar cane.
        const goal = all(cells.map(planned => cell(planned, planned.accept ?? accepted(planned), (planned.state || planned.facing) && { ...(planned.facing ? { facing: planned.facing } : {}), ...planned.state })));
        // Where to step back to when it stands in the last cells, as a player steps back off the roof: where it began, or (begun
        // on the build itself, after a restart) beside it at the foot of its lowest layer.
        const start = this.deps.world.position();
        const span = (pick: (planned: PlannedCell) => number) => [Math.min(...cells.map(pick)), Math.max(...cells.map(pick))] as const;
        const [[x0, x1], [y0], [z0, z1]] = [span(planned => planned.x), span(planned => planned.y), span(planned => planned.z)];
        const on = start.x >= x0 && start.x < x1 + 1 && start.z >= z0 && start.z < z1 + 1;
        this.aside = on ? { x: x0 - 2, y: y0, z: Math.floor(start.z) } : { x: Math.floor(start.x), y: Math.floor(start.y), z: Math.floor(start.z) };
        let verdict: Verdict;
        try {
            verdict = await this.pursue(goal, run, { work, subject: 'build' });
        } finally {
            this.aside = null;
        }
        // A space filled leaves open the two cells the bot stands in; anything else is built whole.
        if (verdict === 'done') verdict = await this.setStraight(cells, run);
        // After the blocks were set straight too: one turned round is broken to be put back, and it may not have been.
        if (verdict === 'done' && work === 'building') verdict = this.checkStanding(cells, accepted, goal);
        if (verdict === 'done') verdict = await this.takeDown(cells, run);
        // A build that stops short still takes its props down, as a player who gives up takes their scaffolding with them: the
        // list goes with the task, and an enderman farm given up on kept two columns of cobblestone forty blocks high. One cut short
        // (a stop, a danger) keeps them: it is taken back where it stood.
        else if (verdict !== 'cancelled' && !run.cancelled) await this.takeDown(cells, run);
        if (verdict === 'done') verdict = await this.shutBreaches(cells, run);
        if (verdict === 'done' && work === 'lighting') verdict = await this.checkLit(run);
        if (verdict !== 'done') return verdict;
        const { places, world } = this.deps;
        // A shelter has an inside: remember where, so that what comes next can be put there.
        if (task.shape.kind === 'box' && task.shape.hollow) {
            const floor = cells.reduce((lowest, planned) => Math.min(lowest, planned.y), Infinity);
            const middle = (pick: (planned: PlannedCell) => number) => Math.round(cells.reduce((sum, planned) => sum + pick(planned), 0) / cells.length);
            const inside = { x: middle(planned => planned.x), y: floor + 1, z: middle(planned => planned.z) };
            places.set(INSIDE, inside, world.whereabouts(inside), 'pattern');
            const east = cells.reduce((furthest, planned) => Math.max(furthest, planned.x), -Infinity);
            const outside = { x: east + CLEARANCE, y: floor, z: middle(planned => planned.z) };
            places.set(OUTSIDE, outside, world.whereabouts(outside), 'pattern');
            places.note?.('shelter', inside, world.whereabouts(inside));
        }
        this.noteLandmarks(cells);
        return verdict;
    }

    /**
     * The blocks that will do in a planned cell, as a player looks at what they built. `frame`: the cells inside a portal frame,
     * empty until a fire lit in it fills them, and both are fine.
     */
    private acceptance(frame: boolean): (planned: PlannedCell) => readonly string[] {
        const inside = frame ? [AIR, 'nether_portal'] : [AIR];
        // A bed is a bed, whatever the colour of the wool that was at hand.
        const beds = this.deps.data.itemNames().filter(item => item.endsWith('_bed'));
        // A torch is a torch, on the floor or on a wall: the hands put it where it holds, a wall beside before a floor.
        const onWalls = new Map<string, string[]>();
        for (const [standing, item] of Object.entries(wallBlocks(this.deps.data))) onWalls.set(item, [...(onWalls.get(item) ?? []), standing]);
        // Where any wood or any colour will do, so does every one of them: the planner makes it of the wood at hand. The one picked
        // when the task was checked was only the cheapest then: in a pit with no tree in sight, it sent the bot out for cherry logs
        // past the spruce it had just felled.
        const kin = kinOf(this.deps.data);
        const kindred = (block: string) => {
            const family = kin.get(block);
            return family === undefined ? [] : [...kin].filter(([member, of]) => of === family && member !== block).map(([member]) => member);
        };
        return (planned: PlannedCell) => {
            const block = planned.block;
            // A fire is a fire, but in a portal frame only the portal it turns into will do.
            if (block === 'fire') return insidePortalFrame(this.deps.world, planned) ? ['nether_portal'] : ['fire', 'nether_portal'];
            if (block === AIR) return inside;
            if (block.endsWith('_bed')) return beds;
            return [block, ...(onWalls.get(block) ?? []), ...(planned.any ? kindred(block) : [])];
        };
    }

    /**
     * What is not as planned among cells, in words ("cobblestone where it is open", "repeater facing north, not west"), by cell;
     * a cell out of the loaded world is left out. The rules of `checkStanding` and `setStraight`: open is open (water, a torch in
     * a way dug out), and of a block's state only what a player sets, by putting it down or using it.
     */
    private unlikePlan(cells: readonly PlannedCell[], accepted: (planned: PlannedCell) => readonly string[]): { readonly cell: PlannedCell; readonly what: string }[] {
        const { world } = this.deps;
        return cells.flatMap(planned => {
            const seen = world.blockAt(planned);
            if (seen === null) return [];
            const wanted = planned.accept ?? accepted(planned);
            if (wanted.includes(AIR)) return world.solidCount([planned]) === 0 ? [] : [{ cell: planned, what: `${seen} where it is to be open` }];
            if (!wanted.includes(seen)) return [{ cell: planned, what: seen === AIR || world.solidCount([planned]) === 0 ? `${planned.block} missing` : `${seen} instead of ${planned.block}` }];
            const want = { ...(planned.facing && !planned.state?.facing ? { facing: planned.facing } : {}), ...planned.state };
            const has = seen === planned.block && Object.keys(want).length > 0 ? world.stateAt?.(planned) : null;
            const off = has ? unlike(want, has, planned.block) : [];
            return off.length === 0 ? [] : [{ cell: planned, what: `${planned.block} with ${off.join(', ')}` }];
        });
    }

    /**
     * Look over something built against its plan, as a player walks round their farm after a creeper: what is not as planned is
     * told, and the task becomes the build of those cells alone, with all a build does (props taken down, holes shut). In the
     * same place in the queue, so that a restart carries on with the repair.
     */
    private async check(task: Extract<Task, { type: 'check' }>, run: Run): Promise<Verdict> {
        const { world } = this.deps;
        const record = this.deps.built?.builtStructures().find(built => built.id === task.structure);
        const name = record?.name ?? task.name ?? builtName(task.structure);
        if (!record) return blocked('not_built', name);
        // Close enough that all of it is loaded and seen as it stands.
        const mid = (pick: (planned: PlannedCell) => number) => Math.round(record.cells.reduce((sum, planned) => sum + pick(planned), 0) / record.cells.length);
        const centre = { x: mid(planned => planned.x), y: mid(planned => planned.y), z: mid(planned => planned.z) };
        if (Math.hypot(centre.x - world.position().x, centre.z - world.position().z) > CHECK_SEEN) {
            const near = await this.pursue({ kind: 'near', to: { pos: centre }, within: ARRIVAL_DISTANCE }, run, { subject: name });
            if (near !== 'done') return near;
        }
        const wrong = this.unlikePlan(record.cells, this.acceptance(false));
        const seen = record.cells.filter(planned => world.blockAt(planned) !== null).length;
        console.log(`[check] ${name}: ${seen} of ${record.cells.length} cells seen, ${wrong.length} not as planned${wrong.length > 0 ? `: ${wrong.slice(0, 8).map(({ cell, what }) => `${what} at ${cell.x} ${cell.y} ${cell.z}`).join('; ')}` : ''}`);
        if (wrong.length === 0) {
            this.made.push(`all ${seen} blocks of the ${name} stand as planned`);
            return 'done';
        }
        const told = wrong.slice(0, CHECK_TOLD).map(({ cell, what }) => `${what} at ${cell.x} ${cell.y} ${cell.z}`);
        this.made.push(`${wrong.length} of the ${seen} blocks of the ${name} ${wrong.length === 1 ? "was" : "were"} not as planned (${told.join('; ')}${wrong.length > CHECK_TOLD ? '...' : ''}), put right`);
        const cells = orderCells(wrong.map(({ cell }) => cell), world.position(), block => POWER_SOURCES.has(block));
        const repair: Extract<Task, { type: 'build' }> = {
            type: 'build',
            shape: { kind: 'boxes', boxes: [] },
            block: null,
            where: { kind: 'here' },
            direction: null,
            cells,
            site: record.site ? { ...record.site } : { key: record.id, frame: null },
            checking: name,
            ...(task.id !== undefined ? { id: task.id } : {}),
            ...(task.purpose !== undefined ? { purpose: task.purpose } : {}),
        };
        if (this.queue[0] === task) this.queue[0] = repair;
        this.deps.persist(this.state());
        return this.build(repair, run);
    }

    /**
     * Keep the plan of what is being built, to look it over later: the builds of one pattern make one record, the cells of the
     * last one laid over those before it. Not what lights or fills a space, nor what makes room: those are no structure.
     */
    private noteBuilt(task: Extract<Task, { type: 'build' }>, cells: readonly PlannedCell[]): void {
        const { built, world } = this.deps;
        if (!built || task.terrain || task.shape.kind === 'space' || cells.length === 0) return;
        const first = cells[0]!;
        const id = task.site?.key ?? `${task.shape.kind}@${first.x},${first.y},${first.z}`;
        const before = built.builtStructures().find(record => record.id === id);
        const merged = new Map((before?.cells ?? []).map(planned => [key(planned), planned]));
        for (const planned of cells) merged.set(key(planned), planned);
        const site = before?.site ?? (task.site ? { key: task.site.key, frame: task.site.frame, ...(task.site.footprint ? { footprint: task.site.footprint } : {}) } : undefined);
        // Named as the player asked for it: the pattern they called, not the one it calls for its parts.
        built.saveBuilt({ id, name: before?.name ?? task.purpose?.pattern?.replaceAll('_', ' ') ?? builtName(id), dimension: world.whereabouts().dimension, cells: [...merged.values()], ...(site ? { site } : {}) });
    }

    /**
     * A build is said done when the world says so, not only the plan: a cell that holds none of its blocks makes it blocked,
     * with which, rather than a promise to the player that the build stands. What the plan saw there is logged beside it.
     */
    private checkStanding(cells: readonly PlannedCell[], accepted: (planned: PlannedCell) => readonly string[], goal: Condition): Verdict {
        const { world } = this.deps;
        const missing = cells.filter(planned => {
            const seen = world.blockAt(planned);
            const wanted = planned.accept ?? accepted(planned);
            // Open is open, as the plan reads it: grass or cave air in a cell dug out.
            if (seen === null || wanted.includes(seen) || (wanted.includes(AIR) && world.solidCount([planned]) === 0)) return false;
            return true;
        });
        if (missing.length === 0) return 'done';
        const saw = this.perceive([goal], false);
        console.log(`[build] done for the plan, ${missing.length} cell(s) short: ${missing.slice(0, 5).map(planned => `${planned.block} at ${planned.x} ${planned.y} ${planned.z}, ${world.blockAt(planned)} there, ${saw.cells[key(planned)] ?? 'unperceived'} for the plan`).join('; ')}`);
        const first = missing[0]!;
        return blocked('refused', `${missing.length} block(s) could not be put down, the first ${first.block} at ${first.x} ${first.y} ${first.z}`);
    }

    /**
     * The planner sees names only: a block of the right name in another state (stairs upside down, a log across) counts as
     * there for it. Once the names are right, the states are read, and what stands wrong is broken and put back, as the
     * player asked of a build; a few rounds at most, then the build is said not to stand as it should.
     */
    private async setStraight(cells: readonly PlannedCell[], run: Run): Promise<Verdict> {
        const { world, skills } = this.deps;
        const wrong = () =>
            cells.filter(planned => {
                const want = { ...(planned.facing && !planned.state?.facing ? { facing: planned.facing } : {}), ...planned.state };
                if (Object.keys(want).length === 0 || world.blockAt(planned) !== planned.block) return false;
                const has = world.stateAt?.(planned);
                return has != null && unlike(want, has, planned.block).length > 0;
            });
        for (let round = 0; round < STRAIGHTEN_ROUNDS; round++) {
            const crooked = wrong();
            if (crooked.length === 0) return 'done';
            if (run.cancelled) return 'cancelled';
            await skills.build(crooked);
        }
        const left = wrong();
        return left.length === 0 ? 'done' : blocked('refused', `${left.length} block(s) do not stand as they should, the first ${left[0]!.block} at ${left[0]!.x} ${left[0]!.y} ${left[0]!.z}`);
    }

    /**
     * What was put down only to rest a block on is taken down once the build stands, the highest first, as a player breaks
     * the dirt they climbed or leant on. A prop next to a block that would drop without it (a torch, sand, a door, a ladder)
     * stays: the build matters more than the tidying.
     */
    private async takeDown(cells: readonly PlannedCell[], run: Run): Promise<Verdict> {
        const head = this.queue[0];
        const props = head?.type === 'build' ? (head.scaffold ?? []) : [];
        if (props.length === 0) return 'done';
        const { world, skills } = this.deps;
        const built = new Map(cells.map(planned => [key(planned), planned.block]));
        const loose = (block: string) =>
            this.know.passable.has(block) || FALLS.test(block) || this.know.growsOn[block] !== undefined || this.know.hangsOn[block] !== undefined ||
            this.know.hangsUnder[block] !== undefined || ['side', 'attached'].includes(orientationOf(block) ?? '') || /_door$|_pressure_plate$|carpet$|rail$/.test(block);
        const standing = (at: Position) =>
            !built.has(key(at)) && world.blockAt(at) !== AIR && !neighbours(at).some(side => {
                const block = built.get(key(side));
                return block !== undefined && block !== AIR && loose(block);
            });
        // In rounds: the walks of the taking down put up props of their own, and a prop out of reach from one side is reached
        // from another once the rest are down. Taken down once, a farm kept a block its walk had put in the middle of its shaft.
        let left = props.filter(standing);
        console.log(`[build] taking down ${left.length} of ${props.length} prop(s): ${left.map(key).join(' ')}`);
        for (let round = 0; round < TAKE_DOWN_ROUNDS && left.length > 0 && !run.cancelled; round++) {
            const outcome = await skills.build([...left].sort((a, b) => b.y - a.y).map(at => ({ ...at, block: AIR })));
            const more = (outcome.props ?? []).filter(at => !left.some(prop => key(prop) === key(at)));
            left = [...left, ...more].filter(standing);
        }
        if (left.length > 0) console.log(`[build] props left standing: ${left.map(at => `${at.x},${at.y},${at.z}`).join(' ')}`);
        this.settle<typeof head & { type: 'build' }>('build', { scaffold: undefined });
        return run.cancelled ? 'cancelled' : 'done';
    }

    /**
     * The rock of the site its walks had to dig through, shut again once the build stands, as a player patches the wall they
     * cut through: with what stood there when it is carried, else the filler carried most. A walk of a farm's lights opened its
     * pit onto the room of its circuit and the kill spot, and the mobs came out on the bot. What the build itself wants open stays so.
     */
    private async shutBreaches(cells: readonly PlannedCell[], run: Run): Promise<Verdict> {
        const head = this.queue[0];
        const holes = head?.type === 'build' ? (head.breaches ?? []) : [];
        if (holes.length === 0) return 'done';
        const { world, skills } = this.deps;
        const built = new Set(cells.map(key));
        const open = holes.filter(hole => !built.has(key(hole)) && world.blockAt(hole) === AIR);
        const shut = this.shutting(open);
        if (shut.length > 0) {
            const outcome = await skills.build(shut);
            const left = shut.filter(hole => world.blockAt(hole) === AIR);
            if (left.length > 0) console.log(`[build] breaches left open: ${left.map(at => `${at.x},${at.y},${at.z}`).join(' ')} (${outcome.code ?? 'done'})`);
        }
        this.settle<typeof head & { type: 'build' }>('build', { breaches: undefined });
        return run.cancelled ? 'cancelled' : 'done';
    }

    /** The holes to shut, each with what stood there when it is carried, else the filler carried most. */
    private shutting(holes: readonly (Pos & { readonly block: string })[]): PlannedCell[] {
        const { world, data } = this.deps;
        const inventory = world.inventory();
        const filler = (was: string) =>
            (inventory[was] ?? 0) > 0 ? was : (Object.keys(inventory).filter(item => FILLERS.test(item) && data.isBlock(item)).sort((a, b) => (inventory[b] ?? 0) - (inventory[a] ?? 0))[0] ?? null);
        return holes.flatMap(hole => {
            const block = filler(hole.block);
            return block ? [{ x: hole.x, y: hole.y, z: hole.z, block }] : [];
        });
    }

    /**
     * With nothing pressing, out of a build: the rock of a site a walk dug through is shut, as the build shuts what its own walks
     * dug. The walk that took back the torches round a farm's spawner dug down the side of its shaft, and nothing shut it. What
     * could not be shut is left as it is.
     */
    private async patchBreaches(run: Run): Promise<'calm' | 'acted' | 'cancelled'> {
        const { world, skills } = this.deps;
        if (this.queue[0]?.type === 'build') return 'calm';
        // First what the walks put up there, out of a build too (taking back a spawner's torches, shutting a hole): one stood in
        // a farm's shaft, others in the cell its mobs come down to and in the room of its circuit.
        // Not again for a moment: the walk of the taking down may put up a prop of its own, and that one is no reason to go round again.
        const props = Date.now() < this.nextTidy ? [] : (world.walkProps?.() ?? []).filter(prop => !this.leftOpen.has(key(prop)));
        if (props.length > 0) {
            this.nextTidy = Date.now() + TIDY_PAUSE_MS;
            console.log(`[build] taking down what a walk put up: ${props.map(key).join(' ')}`);
            const outcome = await this.gesture(run, () => skills.build([...props].sort((a, b) => b.y - a.y).map(at => ({ ...at, block: AIR }))));
            if (!outcome) return 'cancelled';
            for (const prop of props) if (world.blockAt(prop) !== AIR) this.leftOpen.add(key(prop));
            return 'acted';
        }
        const holes = (world.breaches?.() ?? []).filter(hole => !this.leftOpen.has(key(hole)));
        const shut = this.shutting(holes);
        if (shut.length === 0) return 'calm';
        console.log(`[build] shutting what a walk dug through: ${shut.map(key).join(' ')}`);
        const outcome = await this.gesture(run, () => skills.build(shut));
        if (!outcome) return 'cancelled';
        for (const hole of shut) if (world.blockAt(hole) === AIR) this.leftOpen.add(key(hole));
        return 'acted';
    }
    private nextTidy = 0;
    /** Holes a walk dug that could not be shut, and props it put up that could not be taken down: not tried again. */
    private readonly leftOpen = new Set<string>();

    /**
     * Torches put down, the space is looked at again as it is now lit: a corner a wall kept in the
     * dark gets a torch of its own. A few rounds at most, the game taking a moment to put the torches down.
     */
    private async checkLit(run: Run): Promise<Verdict> {
        const { world } = this.deps;
        for (let round = 0; round < LIGHT_ROUNDS; round++) {
            await this.sleep(SETTLE_MS);
            const space = world.openSpace(world.position(), BUILD_LIMITS.cells);
            if (!space || space.length === 0 || darkFloors(space, position => world.lightAt(position)).length === 0) return 'done';
            const more = torchCells(space, position => world.lightAt(position), world.position());
            const verdict = await this.pursue(all(more.map(planned => cell(planned, ['torch']))), run, { work: 'lighting', subject: 'build' });
            if (verdict !== 'done') return verdict;
        }
        return 'done';
    }

    /**
     * What was just built that means something to a player (a bed, a chest, a field, a portal)
     * becomes a landmark: one per kind of thing in the build, where most of it stands.
     */
    private noteLandmarks(cells: readonly PlannedCell[]): void {
        const { places, world, containers } = this.deps;
        // Each container put down is known from now on, though the bot has not looked into it: it is somewhere to store into.
        for (const planned of cells) {
            if (CONTAINER_BLOCKS.includes(planned.block) && world.blockAt(planned) === planned.block) containers.placed(planned.block, planned, world.whereabouts(planned).dimension);
        }
        if (!places.note) return;
        const found = new Map<string, { detail: string | undefined; cells: Position[] }>();
        for (const planned of cells) {
            // What stands there now: the fire lit in an obsidian frame is a portal.
            const block = planned.block === 'fire' ? (world.blockAt(planned) ?? planned.block) : planned.block;
            const kind = landmarkKindOf(block);
            if (!kind) continue;
            const entry = found.get(kind) ?? { detail: kind === 'field' ? block : undefined, cells: [] };
            entry.cells.push(planned);
            found.set(kind, entry);
        }
        for (const [kind, { detail, cells: spots }] of found) {
            const at = (pick: (spot: Position) => number) => Math.round(spots.reduce((sum, spot) => sum + pick(spot), 0) / spots.length);
            const middle = { x: at(spot => spot.x), y: at(spot => spot.y), z: at(spot => spot.z) };
            places.note(kind, middle, world.whereabouts(middle), detail);
        }
    }

    /**
     * Gestures written out in a pattern. The condition around them is what keeps this safe to
     * resume: already true, nothing is played; cut short or failed, it is played again from the
     * top, a few times at most.
     */
    private async script(task: Extract<Task, { type: 'script' }>, run: Run): Promise<Verdict> {
        const { places, skills } = this.deps;
        const { ensures } = task;
        let met: () => boolean;
        if (ensures.kind === 'has') {
            const goal = has(ensures.items, ensures.count);
            met = () => holds(goal, this.perceive([goal]), this.know);
        } else {
            const at = places.get(ensures.place);
            if (!at) return blocked('unknown_place', ensures.place);
            if (ensures.kind === 'block') {
                const goal = cell(at, ensures.blocks);
                met = () => holds(goal, this.perceive([goal]), this.know);
            } else {
                // Creatures are counted where they stand: the planner knows nothing of them.
                const { mob, within, count: wanted } = ensures;
                met = () => {
                    const found = this.deps.world.creatures(mob, at, within);
                    return found.adults + found.young >= wanted;
                };
            }
        }
        let detail = '';
        for (let attempt = 0; attempt < MAX_STEP_FAILURES; attempt++) {
            if (met()) return 'done';
            for (const line of task.bricks) {
                const words: string[] = [];
                for (const word of line.trim().split(/\s+/)) {
                    const at = word.startsWith('@') ? places.get(word.slice(1)) : undefined;
                    if (at) words.push(String(at.x), String(at.y), String(at.z));
                    else words.push(word);
                }
                const outcome = await this.gesture(run, () => skills.brick(words));
                if (!outcome) return 'cancelled';
                await this.sleep(STEP_PAUSE_MS);
                if (outcome.interrupted) break;
                if (/failed \(|Usage: !brick|no \S+ within/.test(outcome.log)) {
                    detail = `${line}: ${outcome.log}`;
                    break;
                }
            }
            await this.sleep(SETTLE_MS);
        }
        return met() ? 'done' : blocked('step_failed', task.label, detail);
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

    /** The exact spot a location names, null when it cannot be found. */
    private spotOf(where: BuildLocation): Position | null {
        const { world, places } = this.deps;
        switch (where.kind) {
            case 'here':
            case 'room':
                return world.position();
            case 'player':
                return world.playerPosition(where.player);
            case 'place':
                return places.get(where.place) ?? null;
            case 'block':
                return world.nearestBlock(where.blocks);
            case 'spot':
                return where.at;
        }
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
            case 'spot':
                subject = `${where.at.x} ${where.at.y} ${where.at.z}`;
                target = where.at;
                break;
        }
        // A named place is a spot to stand on, not a neighbourhood: "inside" must not end up on the roof.
        const within = where.kind === 'place' ? 1 : ARRIVAL_DISTANCE;
        return this.pursue({ kind: 'near', to: { pos: target }, within }, run, { subject });
    }

    // ---- the loop that makes a condition true --------------------------------------

    /** Make a condition true, then take back the stations put down on the way. */
    private async pursue(goal: Condition, run: Run, options: { work?: CellWork; subject?: string; patience?: number; far?: boolean; sowBack?: boolean } = {}): Promise<Verdict> {
        this.clumsy = false;
        // A pursuit inside another (the way down to a habitat, inside a far search) gives the outer one back as it was: reset
        // to nothing, the search that had just gone down under a slime chunk was no longer far, and ended blocked as scarce.
        // What the last one wanted is kept past the end of an outer one: the bags are sorted by it as the task ends.
        const outer = this.pursuing ? { far: this.far, sowBack: this.sowBack, quarry: this.quarry, wanted: this.wanted, spared: this.spared } : null;
        this.pursuing = true;
        this.far = options.far === true;
        this.sowBack = options.sowBack === true;
        let verdict: Verdict;
        try {
            verdict = await this.work(goal, run, options);
        } finally {
            if (outer) ({ far: this.far, sowBack: this.sowBack, quarry: this.quarry, wanted: this.wanted, spared: this.spared } = outer);
            else {
                this.pursuing = false;
                this.far = false;
                this.sowBack = false;
                this.quarry = [];
            }
        }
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
        let steppedAside = 0;
        let stuckStretches = 0;
        let headings = 0;
        let litAt = '';
        // What no villager around sold, and what the attempt said: the reason given when there is no other way.
        this.unsold.clear();
        let notSold: { item: string; log: string } | undefined;
        /** The order the bot is working in: kept from one gesture to the next (see keepCourse). */
        let course: readonly Action[] = [];
        // The cells this work wants open: no station goes down in one of them.
        const open = new Set(atoms(goal).flatMap(atom => (atom.kind === 'block' && atom.blocks.includes(AIR) ? [`${atom.at.x},${atom.at.y},${atom.at.z}`] : [])));
        this.spared = position => open.has(`${position.x},${position.y},${position.z}`);

        // What this work hunts, known before the first reflex between two steps: after a restart in a fortress, that is
        // the moment the bot stands by the blaze spawner.
        this.refined = 0;
        const first = this.perceiveAndPlan(goal);
        this.quarry = quarryOf(first.planned.actions, this.know);
        this.wanted = wantedBy(goal, first.planned.actions, first.state, this.know);
        // Where the time of a step goes, for the log: waiting for the bot, thinking, acting.
        let lapStart = Date.now();
        while (true) {
            const waitStart = Date.now();
            if (!(await this.waitIdle(run))) return 'cancelled';
            const waited = Date.now() - waitStart;
            const urgent = await this.survive(run);
            if (urgent === 'cancelled') return 'cancelled';
            if (this.overrun !== null) {
                const { heard } = this.overrun;
                this.overrun = null;
                return blocked('outnumbered', String(heard));
            }
            if (urgent === 'acted') continue;

            const thinkStart = Date.now();
            const { state, planned } = this.perceiveAndPlan(goal);
            if (holds(goal, state, this.know)) return 'done';
            // Walled in by its own work: do everything else, the cells it stands in stay open.
            const partial = !planned.ok && planned.stuck.kind === 'off' && planned.actions.length > 0;
            if (!planned.ok && !partial && notSold) return blocked('not_sold', notSold.item, notSold.log);
            // Standing in the last cells of a build with no spot beside to step to (on a pillar in the middle of a room): back to
            // where it began, and the cells are seen from there.
            if (!planned.ok && !partial && planned.stuck.kind === 'off' && (options.work === 'building' || options.work === 'digging') && this.aside && steppedAside < MAX_STEPS_ASIDE) {
                steppedAside++;
                const aside = this.aside;
                if (!(await this.gesture(run, () => this.deps.skills.goTo(aside, 1)))) return 'cancelled';
                continue;
            }
            if (!planned.ok && !partial) return whyStuck(planned.stuck, state, options.subject, this.deps.world, this.know);
            // The order of a field (water before tilling, the seed right after) comes from the knowledge
            // table; sugar cane still waits here for the water running down its channel.
            const sown = waterFirst(withoutChurn(planned.actions), this.know, at => this.deps.world.blockAt(at));
            // The pour that makes water come back goes first even against the course taken: the course's next pour was the lone
            // source of a channel, and the bot had nothing to fill its bucket at after it.
            const actions = pairsFirst(keepCourse(course, sown, state, this.know), state, this.know);
            course = actions;
            this.quarry = quarryOf(actions, this.know);
            this.wanted = wantedBy(goal, actions, state, this.know);
            const first = actions[0];
            if (!first) return 'done';
            // What the bot is about to do and why, whenever it changes: the first thing to read when it does something odd.
            const outline = actions.slice(0, PLAN_SHOWN).map(action => describeAction(action, this.know)).join(' > ');
            if (outline !== this.lastOutline) {
                this.lastOutline = outline;
                console.log(`[plan] ${outline}${actions.length > PLAN_SHOWN ? ` > … (${actions.length} steps)` : ''}`);
                emit({ type: 'plan', outline, steps: actions.length });
            }

            // Digging in the dark: a torch first, once per spot (a spot that cannot hold one is not tried again). The overworld's
            // rule: nothing spawns in the nether for want of light.
            if ((first.op === 'dig' || first.op === 'mine' || first.op === 'prospect') && this.deps.world.whereabouts().dimension === 'overworld') {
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

            // Anything but work at the stations takes the bot away: its stations come along. Taking
            // one back is such work: it takes that one, not the furnace the next step smelts in.
            const stays = STAYS_PUT.has(first.op);
            if (!stays && this.stations.length > 0) {
                if (!(await this.packUp(run))) return 'cancelled';
                continue;
            }

            const attempt = actionKey(first);
            const failed = failures.get(attempt) ?? 0;
            // Using an item on the nearest block of a kind (a bucket on lava) is gathering too: when
            // the blocks in sight cannot be reached, more are looked for, as for ore.
            // What works by luck (bone meal) is tried again on the block in sight, not looked for elsewhere.
            const luck = first.op === 'use' ? this.know.uses[first.use]?.tries : undefined;
            // Fishing too: water where nothing bites, or none wide enough for a treasure, sends the bot to look for other water.
            const gathers = first.op === 'mine' || first.op === 'hunt' || first.op === 'slay' || first.op === 'fish' || (first.op === 'use' && first.at === null && luck === undefined);
            // Out of sight, or in sight but out of reach twice: look somewhere else.
            if (first.op === 'explore' || first.op === 'prospect' || (gathers && failed === MAX_STEP_FAILURES - 1)) {
                // What was not found is what this search was for, not what the plan gathers later on.
                const wanted = actions.find(action => action.op === 'mine' || action.op === 'hunt' || action.op === 'fish');
                const sought = first.op === 'explore' && first.what.length > 0 ? first.what[0] : undefined;
                const subject = sought ?? (wanted && 'item' in wanted ? wanted.item : (options.subject ?? 'it'));
                const scouting = first.op === 'explore' && first.key !== null;
                const searchFor = lookingFor(first, goal, state, this.know);
                // A far search goes where what it looks for lives before it spirals (see headForHabitat).
                if (this.far && searchFor.level === null && headings < MAX_HEADINGS) {
                    const headed = await this.headForHabitat(searchFor.kinds, subject, run);
                    if (headed === 'went') {
                        headings++;
                        await this.sleep(STEP_PAUSE_MS);
                        continue;
                    }
                    if (headed === 'nowhere') headings = MAX_HEADINGS;
                    else if (headed !== 'none') return headed;
                }
                // Going down to the right level takes several stretches before the search proper begins.
                const stretches = searchFor.level === null ? (this.far ? FAR_HOPS : MAX_EXPLORE_HOPS) : MAX_TUNNEL_STRETCHES;
                if (!scouting && hops >= stretches) return blocked('not_found', subject);
                hops++;
                emit({ type: 'exploring', searchFor: searchFor.kinds });
                const { skills } = this.deps;
                const outcome = await this.gesture(run, () =>
                    searchFor.level === null ? skills.explore(searchFor.kinds, searchFor.what) : skills.tunnel(searchFor.kinds, searchFor.level),
                );
                if (!outcome) return 'cancelled';
                // What only trial spawners make, all of them beaten around: nothing comes of a search until they wake again.
                if (outcome.code === 'spent') return blocked('spent', subject, outcome.log);
                // A stretch that went nowhere (rock no pickaxe carried can break, water every way):
                // counted, or the budget of stretches is spent in seconds digging nothing.
                stuckStretches = outcome.code ? stuckStretches + 1 : 0;
                if (stuckStretches >= MAX_STUCK_STRETCHES) return blocked(outcome.code!, subject, outcome.log);
                if (scouting && !outcome.interrupted) this.ledger[first.key] = (this.ledger[first.key] ?? 0) + 1;
                if (gathers) failures.set(attempt, 0);
                await this.sleep(STEP_PAUSE_MS);
                continue;
            }

            // The way to a stronghold is legs of a walk, each a gesture of its own, as for a habitat.
            if (first.op === 'delve') {
                const went = await this.delve(first, run);
                if (went !== 'done') return went;
                await this.sleep(STEP_PAUSE_MS);
                continue;
            }

            const step = stepInfo(first, this.know);
            if (step) emit({ type: 'step_started', step });
            if (options.work && (first.op === 'place' || first.op === 'dig' || (first.op === 'use' && first.at !== null))) emit({ type: options.work, remaining: unmet(goal, state, this.know) });

            const before = this.fingerprint(goal, state, first);
            const carried = this.movedItem(first);
            const thought = Date.now() - thinkStart;
            const actStart = Date.now();
            const outcome = await this.gesture(run, () => this.perform(first, actions, state));
            if (!outcome) return 'cancelled';
            const acted = Date.now() - actStart;
            console.log(`[step] ${describeAction(first, this.know)}: ${acted} ms acting, ${thought} ms thinking, ${waited} ms waiting for the bot, ${Date.now() - lapStart} ms since the previous step`);
            lapStart = Date.now();
            // What was really handed over is what left the inventory.
            if ((first.op === 'give' || first.op === 'store') && !outcome.code) {
                const moved = carried - (world.inventory()[first.item] ?? 0);
                if (moved > 0) this.ledger[first.key] = (this.ledger[first.key] ?? 0) + moved;
            }
            // None of the villagers in sight has the offer: another way to it is planned, or the player is told.
            if (outcome.code === 'not_sold' && first.op === 'useOnEntity') {
                this.unsold.add(first.use);
                notSold = { item: first.bearing ? `${first.item} of ${first.bearing.join(' and ')}` : first.item, log: outcome.log };
                continue;
            }
            // A villager has it, at more than the bags hold: the plan pays that much, and gathers it first.
            if (first.op === 'useOnEntity' && outcome.asked !== undefined && !outcome.code) {
                this.ledger[tradeAsked(first.use)] = outcome.asked;
                continue;
            }
            if (outcome.code) return blocked(outcome.code, subjectOf(first, options.subject, this.know), outcome.log);

            // What tells whether the gesture did anything is in the bags and the cells: no need to look around.
            const now = this.perceive([goal], false);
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
                if (failed + 1 >= (luck ?? patience)) {
                    // What only holds out of the light and will not take: the game finds the spot brighter than it looked from here.
                    if (first.op === 'place' && this.know.dim[first.block]) return blocked('too_bright', subjectOf(first, options.subject, this.know), outcome.log);
                    return blocked(first.op === 'move' ? 'unreachable' : 'step_failed', subjectOf(first, options.subject, this.know), outcome.log);
                }
                failures.set(attempt, failed + 1);
                await this.sleep(FAILURE_PAUSE_MS * (failed + 1));
            }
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
        // What works by luck only used up what it takes when nothing came of it: no step forward. What it brings about is what tells.
        const luck = action.op === 'use' ? this.know.uses[action.use] : undefined;
        if (luck?.tries !== undefined) {
            // Nor what it brought up beside (a dandelion, when a tulip was asked for), picked up on the way: only what the goal asks.
            const made = luck.reveals === null ? null : this.deps.world.nearestBlock([cropKind(luck.reveals)?.crop.block ?? luck.reveals]);
            return JSON.stringify([unmet(goal, state, this.know), state.ledger, made]);
        }
        // The cell worked on, read from the world: tilled earth is no cell of the goal, the wheat on it is.
        const cell = 'at' in action && action.at !== null ? this.deps.world.blockAt(action.at) : null;
        // Experience is a step forward of its own (levels had at a farm, short of the ones asked).
        return JSON.stringify([state.inventory, unmet(goal, state, this.know), state.ledger, where, cell, state.xp ?? null]);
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
                return skills.mine(blocks.length > 0 ? blocks : [action.block], action.item, action.count, this.sowBack ? stump => this.owe(stump) : undefined);
            }
            case 'smelt':
                return skills.smelt(action.input, action.count, action.fuel);
            case 'hunt': {
                const mobs = (index.hunted.get(action.item) ?? []).filter(mob => state.visible[mob] !== undefined);
                const prey = mobs.length > 0 ? mobs : [action.mob];
                // What is hunted is fought when it turns: a neutral one struck (an enderman) is no reason to run.
                this.hunting = prey;
                return skills.hunt(prey, action.item, action.count).finally(() => {
                    this.hunting = [];
                });
            }
            case 'tame':
                return skills.tame(action.mob, action.count, action.chest === true).then(outcome => {
                    if ((outcome.tamed ?? 0) > 0) this.ledger[action.key] = (this.ledger[action.key] ?? 0) + (outcome.tamed ?? 0);
                    return outcome;
                });
            case 'slay': {
                // What is gone after is no danger to run from while the bot is healthy: the fight is the task.
                this.hunting = [action.mob];
                return skills.slay(action.mob, action.count, action.risky === true).then(
                    outcome => {
                        this.hunting = [];
                        if ((outcome.killed ?? 0) > 0) this.ledger[action.key] = (this.ledger[action.key] ?? 0) + (outcome.killed ?? 0);
                        return outcome;
                    },
                    (err: unknown) => {
                        this.hunting = [];
                        throw err;
                    },
                );
            }
            case 'explore':
                return skills.explore(action.what, 'blocks');
            case 'prospect':
                return skills.tunnel(action.what, action.level);
            case 'place':
            case 'dig': {
                const cells: PlannedCell[] = [];
                const shored: { at: Pos; block: string }[] = [];
                for (const next of planned) {
                    // Some blocks are put down with an item of another name: wheat, with seeds.
                    if (next.op === 'place') {
                        if (next.scaffold) shored.push({ at: next.at, block: next.block });
                        const item = this.know.placedWith[next.block];
                        const shape = this.shapes.get(key(next.at));
                        // What hangs on a side is put against its hold, not against the ground under it.
                        const hold = this.know.hangsOn[next.block];
                        const above = { ...next.at, y: next.at.y + 1 };
                        const against = hold
                            ? neighbours(next.at).find(p => p.y === next.at.y && hold.includes(this.deps.world.blockAt(p) ?? ''))
                            : this.know.hangsUnder[next.block]?.includes(this.deps.world.blockAt(above) ?? '')
                              ? above
                              : undefined;
                        cells.push({ ...next.at, block: next.block, ...(item ? { with: item } : {}), ...(shape?.facing ? { facing: shape.facing } : {}), ...(shape?.state ? { state: shape.state } : {}), ...(against ? { against } : {}) });
                    }
                    else if (next.op === 'dig') cells.push({ ...next.at, block: AIR });
                    else break;
                }
                // The whole build's open space, what is open already included: the water a farm's room holds is no flood to stop at.
                const building = this.queue[0];
                const space = building?.type === 'build' && building.cells ? new Set(building.cells.filter(planned => planned.block === AIR).map(key)) : undefined;
                return skills.build(cells, space, building?.type === 'build' ? siteBox(building) : undefined).then(outcome => {
                    // Its own props, and what the walks put down to climb on: both taken down once the build stands.
                    const head = this.queue[0];
                    const standing = [...shored.filter(prop => this.deps.world.blockAt(prop.at) === prop.block).map(prop => prop.at), ...(outcome.props ?? [])];
                    const known = new Set((head?.type === 'build' ? (head.scaffold ?? []) : []).map(key));
                    const added = standing.filter(at => !known.has(key(at)));
                    if (head?.type === 'build' && added.length > 0) this.settle<typeof head>('build', { scaffold: [...(head.scaffold ?? []), ...added] });
                    // The rock its walks dug through, shut once it stands.
                    const now = this.queue[0];
                    const holes = (outcome.breaches ?? []).filter(at => !(now?.type === 'build' && (now.breaches ?? []).some(hole => key(hole) === key(at))));
                    if (now?.type === 'build' && holes.length > 0) this.settle<typeof now>('build', { breaches: [...(now.breaches ?? []), ...holes] });
                    return outcome;
                });
            }
            case 'put': {
                // A different side each time: what failed once is not tried again straight away.
                // An enchanting table goes back among the bookshelves already standing, when there are some.
                const library = action.block === ENCHANTING.table ? this.deps.world.library?.() : null;
                const spot = library ? { at: library, clear: [] } : spotBeside(this.deps.world, this.puts++, this.spared);
                return skills.build([...spot.clear.map(position => ({ ...position, block: AIR })), { ...spot.at, block: action.block }]).then(outcome => {
                    if (this.deps.world.blockAt(spot.at) === action.block) this.stations.push({ block: action.block, at: spot.at });
                    // Twice without success: stop insisting, the crafting gesture will manage from the bags.
                    else if (this.puts >= 2) this.clumsy = true;
                    // A side that would not do (water behind the rock to clear) is no reason to give
                    // the task up: the next try is another side.
                    return { interrupted: outcome.interrupted, log: outcome.log };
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
                return skills.store(action.item, action.count, action.at);
            case 'take':
                return skills.take(action.item, action.count, action.at);
            case 'gather':
                return skills.gather(action.item, action.count);
            case 'use': {
                const entry = this.know.uses[action.use];
                if (!entry) return Promise.resolve({ interrupted: false, log: '' });
                const tool = entry.tools.find(item => count(state, item) > 0) ?? entry.tools[0] ?? '';
                // The block the item is applied to: the cell itself, or the one under the cell that changes.
                const leftToRun = entry.leftToRun === true;
                if (action.at === null) return skills.useOnBlock(tool, { kinds: entry.on === 'any' ? [] : entry.on }, leftToRun);
                const applied = entry.change?.cell === 'above' ? { ...action.at, y: action.at.y - 1 } : action.at;
                return skills.useOnBlock(tool, { at: applied }, leftToRun);
            }
            case 'useOnEntity': {
                const entry = this.know.entityUses[action.use];
                if (!entry) return Promise.resolve({ interrupted: false, log: '' });
                if (entry.barter) return skills.barter(entry.on, entry.tools[0] ?? '', action.item, action.count);
                if (entry.trade) return skills.trade(entry.on, Object.keys(entry.takes)[0] ?? '', action.item, action.count, action.bearing);
                const tool = entry.tools.find(item => count(state, item) > 0) ?? entry.tools[0] ?? '';
                return skills.useOnEntity(tool, entry.on, action.item, action.count);
            }
            case 'consume':
                return skills.consume(action.item);
            case 'fish':
                return skills.fish(action.item, action.count, this.know.caught[action.item]?.open === true);
            case 'surface':
                return skills.surface();
            case 'cross':
                return this.cross(action);
            case 'fill':
                return skills.fillFrame(action.at).then(outcome => {
                    // A portal opened is remembered as one gone through is: a bot that fills it and then has to go back up for
                    // something counted its twelve frames as empty again once the stronghold was out of sight.
                    const opened = endPortalOf(this.deps.world.endFrames(FRAME_RANGE), END_PORTAL.frames);
                    if (opened && opened.missing === 0) this.deps.places.note?.('end_portal', opened.at, this.deps.world.whereabouts(opened.at));
                    return outcome;
                });
            case 'topple':
                return skills.topple(action.block, action.onto);
            case 'raid': {
                if (!skills.callRaid) return Promise.resolve({ interrupted: false, log: 'I cannot start a raid.' });
                // The raid is the task: its raiders are its fight's (situation), and the village's own defense does not send the bot
                // to the same raiders.
                this.callingRaid = true;
                this.raiding = true;
                const done = () => {
                    this.callingRaid = false;
                    this.raiding = false;
                };
                return skills.callRaid(action.raids).then(
                    outcome => (done(), outcome),
                    (err: unknown) => {
                        done();
                        throw err;
                    },
                );
            }
            case 'trial': {
                if (!skills.trial) return Promise.resolve({ interrupted: false, log: 'I cannot fight trial spawners.' });
                this.trialing = true;
                return skills.trial(action.item, action.count).finally(() => {
                    this.trialing = false;
                });
            }
            case 'loose': {
                const by = this.know.killedBy[action.item];
                if (!skills.loose || !by) return Promise.resolve({ interrupted: false, log: `I cannot have a ${action.mob.replaceAll('_', ' ')} kill for ${action.item}.` });
                return skills.loose(action.item, action.count, by.by, by.victims);
            }
            case 'bottle': {
                const cloud = this.know.bottled[action.item];
                if (!skills.bottle || !cloud) return Promise.resolve({ interrupted: false, log: `I cannot fill bottles with ${action.item}.` });
                this.bottling = [cloud.of];
                return skills.bottle(action.item, action.count).finally(() => {
                    this.bottling = [];
                });
            }
            case 'summon': {
                const shape = this.know.summoned[action.mob];
                if (!shape || !skills.summon) return Promise.resolve({ interrupted: false, log: `I cannot build a ${action.mob}.` });
                // Whoever is near hears of it first: the creature blows up as it wakes, and the player stands back.
                this.deps.emit({ type: 'summoning', mob: action.mob, at: this.deps.world.position() });
                return skills.summon(action.mob, shape);
            }
            case 'delve':
                // Walked by the loop of the work itself (see delve): never a single gesture.
                return Promise.resolve({ interrupted: false, log: '' });
            case 'fight':
                return skills.fight(action.within);
            case 'flee':
                return skills.flee(action.distance);
            case 'herd':
                return skills.herd(action.mob, this.know.livestock[action.mob] ?? [], action.total, action.at);
            case 'breed':
                return skills.breed(action.mob, this.know.livestock[action.mob] ?? [], action.pairs, { at: action.at, within: action.within });
            case 'anvil': {
                const before = this.deps.world.gear?.() ?? [];
                return skills.anvil(action.item, action.with, action.enchantments ?? []).then(outcome => {
                    if (outcome.worked) this.noteMade(action.item, before, true);
                    // More levels asked than held: that many are gathered first, next time round.
                    if (outcome.asked !== undefined) this.ledger[ANVIL_ASKED] = outcome.asked;
                    else delete this.ledger[ANVIL_ASKED];
                    if (outcome.worked) {
                        this.ledger[action.key] = 1;
                        // Saved at once: after a restart, the book or the material is gone and the work is not done again.
                        this.settle<Extract<Task, { type: 'combine' }>>('combine', { done: true });
                    }
                    return outcome;
                });
            }
            case 'grindstone': {
                const before = this.deps.world.gear?.() ?? [];
                return skills.grindstone(action.item).then(outcome => {
                    if (outcome.worked) {
                        this.noteMade(action.item, before);
                        this.ledger[action.key] = 1;
                        // Saved at once: after a restart, the enchantments are gone and there is nothing left to take off.
                        this.settle<Extract<Task, { type: 'combine' }>>('combine', { done: true });
                    }
                    return outcome;
                });
            }
            case 'brew':
                return skills.brew(action.from, action.steps, action.count);
            case 'smith': {
                // What the base bore stays on the upgrade: the report says it, read in the bags rather than told by the model.
                const before = this.deps.world.gear?.() ?? [];
                return skills.smith(action.template, action.base, action.addition, action.count).then(outcome => {
                    this.noteMade(action.gives, before);
                    return outcome;
                });
            }
            case 'grind':
                this.grinding = true;
                return skills.grind(action.at, action.level, this.deps.places.machine?.(action.at, this.deps.world.whereabouts().dimension)).finally(() => {
                    this.grinding = false;
                });
            case 'enchant': {
                const before = this.deps.world.gear?.() ?? [];
                return skills.enchant(action.item, {
                    want: action.wish?.want ?? [],
                    spend: action.wish?.spend ?? ENCHANTING.spends,
                    ...(action.wish?.level !== undefined ? { level: action.wish.level, shelves: shelvesFor(action.wish.level) } : {}),
                    ...(action.wish?.rerolls ? { rerolls: action.wish.rerolls } : {}),
                }).then(outcome => {
                    // None of the offers could be paid: the level the table asks is gathered first, next time round. Once
                    // something is enchanted there, the table shows other offers.
                    if (outcome.asked !== undefined) this.ledger[ENCHANT_ASKED] = outcome.asked;
                    else delete this.ledger[ENCHANT_ASKED];
                    // Of the item only: the books that turned the offers over came out enchanted too.
                    this.noteMade(this.know.enchantedAs[action.item] ?? action.item, before);
                    return outcome;
                });
            }
        }
    }
}

/** The creatures a plan hunts or kills: for a hunt, every one that gives what it is for. */
function quarryOf(actions: readonly Action[], know: Knowledge): readonly string[] {
    const hunted = indexOf(know).hunted;
    return [...new Set(actions.flatMap(action => (action.op === 'slay' ? [action.mob] : action.op === 'hunt' ? [action.mob, ...(hunted.get(action.item) ?? [])] : [])))];
}

/** The items a goal and its plan name: what they are for, and what each step uses up or puts down. */
function wantedBy(goal: Condition, actions: readonly Action[], state: State, know: Knowledge): ReadonlySet<string> {
    const named = new Set<string>();
    for (const atom of atoms(goal)) if (atom.kind === 'has') for (const item of atom.items) named.add(item);
    for (const action of actions) {
        try {
            for (const item of Object.keys(operatorOf(action).needs(action, state, know).consumes)) named.add(item);
        } catch {
            // An operator that cannot say what it needs in this state names nothing.
        }
    }
    return named;
}

/** A throw that showed a line, rather than the verdict of one that did not. */
const isSight = (thrown: EyeSight | Verdict): thrown is EyeSight => typeof thrown === 'object' && 'toward' in thrown;

// The one door every act on the world goes through. mineflayer gives the bot hands
// (`bot.dig`, `bot.placeBlock`, `bot.attack`...); whoever uses them (a brick, the
// path-finder digging its way, a plugin, Mindcraft's older skills) ends up calling those
// methods on the bot. They are wrapped here, once, so that a rule about digging or
// placing is written in one place and holds for all of them.
//
// A rule can refuse an act before it happens, do something once it is done, and adjust
// how the bot walks. There is none in this file: this is only the door. The rules of
// caution are in rules.ts. The door does one thing of its own: a block is broken with what
// it calls for (tools.ts), since every digger used to choose its tool its own way.
import { AsyncLocalStorage } from 'node:async_hooks';
import type pathfinder from 'mineflayer-pathfinder';
import type { Block } from 'prismarine-block';
import type { Entity } from 'prismarine-entity';
import type { Item } from 'prismarine-item';
import type { Vec3 } from 'vec3';
import { whenPut } from './blocks.ts';
import { forgetLight } from './light.ts';
import { heardAt } from './sculk.ts';
import { installStride } from './stride.ts';
import { holdFor, toolFor } from './tools.ts';
import { cellOf, trace } from './trace.ts';
import type { BrickBot } from './types.ts';

export type Movements = InstanceType<typeof pathfinder.Movements>;

/** What the hands are about to do. */
export type Act =
    /** `byWalk`: broken by a walk to get through, not by a gesture that meant it. */
    | { readonly kind: 'dig'; readonly block: Block; readonly byWalk?: boolean }
    /** Put the held item down against a face of a block. */
    | {
          readonly kind: 'place';
          readonly against: Block;
          readonly face: Vec3;
          /** The path-finder wrote its placeholder (stone, state 1) into the cell first: that is not the block coming. */
          readonly marked?: boolean;
          /** Put down by a walk to climb or bridge on, not by a gesture that meant it. */
          readonly byWalk?: boolean;
      }
    /** Click a block: a door, a lever, a chest, or the held item applied to it. */
    | { readonly kind: 'activate'; readonly block: Block }
    /** Use the held item on nothing in particular: eat, empty a bucket, draw a bow. */
    | { readonly kind: 'use' }
    | { readonly kind: 'attack'; readonly entity: Entity }
    /** Click a creature, with or without something in hand. */
    | { readonly kind: 'use_on'; readonly entity: Entity }
    /** Put a piece of armor on. */
    | { readonly kind: 'wear'; readonly item: Item; readonly slot: string };

export interface Rule {
    readonly name: string;
    /** Why this act must not happen, or null to let it through. */
    readonly before?: (bot: BrickBot, act: Act) => string | null;
    /** Something to do once the act is done. What it does goes through the door too, but triggers no `after` of its own. */
    readonly after?: (bot: BrickBot, act: Act) => Promise<void> | void;
    /** Adjust the rules of walking, every time some are handed to the path-finder. */
    readonly movements?: (bot: BrickBot, movements: Movements) => void;
}

/** An act a rule did not let through. */
export class Refused extends Error {
    readonly rule: string;
    readonly act: Act;
    constructor(rule: string, act: Act, reason: string) {
        super(`${rule}: ${reason}`);
        this.name = 'Refused';
        this.rule = rule;
        this.act = act;
    }
}

const rules: Rule[] = [];

/** Put a rule in force for every bot. Returns what takes it out again. */
export function addRule(rule: Rule): () => void {
    rules.push(rule);
    return () => {
        const index = rules.indexOf(rule);
        if (index !== -1) rules.splice(index, 1);
    };
}

export const rulesInForce = (): readonly Rule[] => rules;

// What the hands keep about each bot, beside it rather than on it.
const installed = new WeakSet<BrickBot>();
/** Set for whatever runs inside the follow-up of a rule: its acts are followed by no rule, and wait for none. */
const followingUp = new AsyncLocalStorage<true>();
/** What the rules are still doing after the acts before, by bot: the next act waits for it. */
const settling = new WeakMap<BrickBot, Promise<void>>();
/** A rule that never ends its follow-up does not hold the hands for ever. */
const FOLLOW_UP_MS = 3000;

/**
 * The follow-up of the acts before, to wait for before a new act: none when there is nothing
 * under way, or when the act is itself part of a follow-up (the torch a rule puts down).
 */
function settled(bot: BrickBot): Promise<void> | null {
    const pending = followingUp.getStore() ? undefined : settling.get(bot);
    return pending ? Promise.race([pending, new Promise<void>(resolve => setTimeout(resolve, FOLLOW_UP_MS))]) : null;
}
const refusalsOf = new WeakMap<BrickBot, Refusals>();
const permitsOf = new WeakMap<BrickBot, Record<string, number>>();

interface Refusals {
    count: number;
    last: Refused | null;
    /** The same act refused again and again: who asks, and how often. */
    repeated: { key: string; times: number; at: number };
}

function record(bot: BrickBot): Refusals {
    let state = refusalsOf.get(bot);
    if (!state) refusalsOf.set(bot, (state = { count: 0, last: null, repeated: { key: '', times: 0, at: 0 } }));
    return state;
}

/** How many acts of this bot were refused so far, and the last one: a brick that asked for an act that returns nothing reads it here. */
export const refusals = (bot: BrickBot): { readonly count: number; readonly last: Refused | null } => record(bot);

/** How many times in a row the same act is refused before whoever keeps asking is stopped. */
const STUBBORN = 3;
const STUBBORN_WINDOW_MS = 15_000;

/** Whether the rules would let an act through, asked beforehand: nothing is refused, logged or counted. */
/** The slots of armor, as `bot.equip` names them. */
const ARMOR_SLOTS = new Set(['head', 'torso', 'legs', 'feet']);

const allowed = (bot: BrickBot, act: Act): boolean => rules.every(rule => !rule.before?.(bot, act));

function refusal(bot: BrickBot, act: Act): Refused | null {
    for (const rule of rules) {
        const reason = rule.before?.(bot, act);
        if (!reason) continue;
        const refused = new Refused(rule.name, act, reason);
        const state = record(bot);
        state.count++;
        state.last = refused;
        // The path-finder answers a refused dig by working out the same path again, for ever.
        // The third time, its walk is called off: whoever started it gets a failure to deal with.
        const at = 'block' in act ? act.block.position : 'against' in act ? act.against.position : 'entity' in act ? act.entity.position : null;
        const key = `${rule.name} ${act.kind} ${at ? `${at.x},${at.y},${at.z}` : ''}`;
        // Refusals are silent to whoever asked (it only sees the act not happen): say them in the log.
        console.log(`[rule] ${rule.name} refused ${act.kind}${at ? ` at ${at.x},${at.y},${at.z}` : ''} holding ${bot.heldItem?.name ?? 'nothing'}: ${reason}`);
        trace(bot, { type: 'refused', rule: rule.name, act: act.kind, at: at ? `${at.x},${at.y},${at.z}` : '', holding: bot.heldItem?.name ?? 'nothing', reason });
        const now = Date.now();
        const { repeated } = state;
        if (repeated.key === key && now - repeated.at < STUBBORN_WINDOW_MS) repeated.times++;
        else Object.assign(repeated, { key, times: 1 });
        repeated.at = now;
        if (repeated.times >= STUBBORN) {
            repeated.times = 0;
            bot.pathfinder?.setGoal(null);
        }
        return refused;
    }
    return null;
}

/**
 * Some rules hold "unless it was asked for". Whatever runs inside `permitted` was: a
 * gesture the engine planned from a request, as opposed to a line of a script.
 */
export async function permitted<T>(bot: BrickBot, what: string, run: () => Promise<T>): Promise<T> {
    let permits = permitsOf.get(bot);
    if (!permits) permitsOf.set(bot, (permits = {}));
    permits[what] = (permits[what] ?? 0) + 1;
    try {
        return await run();
    } finally {
        permits[what] = (permits[what] ?? 1) - 1;
    }
}

export const hasPermit = (bot: BrickBot, what: string): boolean => (permitsOf.get(bot)?.[what] ?? 0) > 0;

async function afterwards(bot: BrickBot, act: Act): Promise<void> {
    // The world is no longer what light was worked out from: a torch just put down counts at once.
    forgetLight(bot);
    // What a rule does after an act is not followed by rules in turn: a torch put down after a dig calls for no torch.
    if (followingUp.getStore()) return;
    const before = settling.get(bot);
    const followUp = followingUp.run(true, async () => {
        // One follow-up at a time: two of them would take the hand from each other.
        await before;
        for (const rule of rules) {
            try {
                await rule.after?.(bot, act);
            } catch (err) {
                console.warn(`[hands] rule ${rule.name} failed after ${act.kind}:`, err instanceof Error ? err.message : err);
                trace(bot, { type: 'rule_failed', rule: rule.name, act: act.kind, error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
            }
        }
    });
    settling.set(bot, followUp);
    try {
        await followUp;
    } finally {
        if (settling.get(bot) === followUp) settling.delete(bot);
    }
}

type Method = (...args: never[]) => unknown;

/** What answers a click with something of its own (opens, turns, rings): a block is put against it crouched. */
const CLICKED = /_door$|_trapdoor$|_fence_gate$|_button$|_bed$|_shulker_box$|^shulker_box$|_sign$|_hanging_sign$|^(chest|trapped_chest|ender_chest|barrel|crafting_table|crafter|furnace|blast_furnace|smoker|hopper|dispenser|dropper|brewing_stand|enchanting_table|anvil|chipped_anvil|damaged_anvil|grindstone|smithing_table|stonecutter|loom|cartography_table|fletching_table|lectern|beacon|bell|lever|repeater|comparator|daylight_detector|note_block|jukebox|cake|composter|respawn_anchor|cauldron|water_cauldron|lava_cauldron|decorated_pot|chiseled_bookshelf|beehive|bee_nest|campfire|soul_campfire|flower_pot|command_block|vault|trial_spawner)$/;

/** What is put down as a seed: not worth a line in the log each. */
const SOWN = /seeds$|^carrot$|^potato$|^sugar_cane$|^nether_wart$|^cocoa_beans$/;

/**
 * Wrap the hands of a bot. Safe to call again: it is done once. From then on every dig,
 * placement, click and blow of this bot passes the rules in force, whoever asks for it.
 */
/** How long a dig waits for the feet to touch down. */
const LANDING_MS = 900;

/**
 * Feet on the ground before a block is broken: in the air the game breaks it five times slower,
 * and a dig begun in the middle of a jump (pillaring up a trunk) is paid at that price to the
 * end. In water or on a ladder there is no landing to wait for.
 */
async function landed(bot: BrickBot): Promise<void> {
    const body = ((bot as { entity?: unknown }).entity ?? {}) as { onGround?: boolean; isInWater?: boolean };
    for (const started = Date.now(); body.onGround === false && !body.isInWater && Date.now() - started < LANDING_MS; ) await new Promise(resolve => setTimeout(resolve, 50));
}

/**
 * A block put down at once, against the face of `against`, the packet sent before this returns: for a reflex that has to put it
 * down and use another item in the same tick (the wall a falling body pours its water against). The rules are asked as for any
 * act; refused, nothing is sent and the refusal is returned. Nothing waits for the follow-up of the acts before: there is no time.
 */
export function placeNow(bot: BrickBot, against: Block, face: Vec3): Refused | null {
    const refused = refusal(bot, { kind: 'place', against, face });
    if (refused) return refused;
    const place = (bot as unknown as { _genericPlace?: (block: Block, face: Vec3, options: object) => Promise<unknown> })._genericPlace;
    if (!place) return new Refused('hands', { kind: 'place', against, face }, 'this bot cannot put a block down at once');
    void place.call(bot, against, face, { forceLook: 'ignore' }).catch(() => undefined);
    return null;
}

export function installHands(bot: BrickBot): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    // The one place where methods of the bot are replaced, by name: mineflayer has no hook for it.
    const owner = bot as unknown as Record<string, Method | undefined>;

    /**
     * `settles`: the method returns a promise, and a refusal is a rejection of it. One that
     * returns nothing is called from places that expect no error (a plugin's tick): refused,
     * it simply does not happen, and the refusal is kept for whoever cares to look (`refusals`).
     */
    const gate = (name: string, settles: boolean, describe: (...args: unknown[]) => Act | null) => {
        const original = owner[name];
        if (typeof original !== 'function') return;
        owner[name] = ((...args: unknown[]) => {
            const described = describe(...args);
            const marked = described?.kind === 'place' && described.face && overwritten?.key === keyOf(described.against.position.plus(described.face)) ? { ...described, marked: true } : described;
            const act = (marked?.kind === 'place' || marked?.kind === 'dig') && (new Error().stack ?? '').includes('mineflayer-pathfinder') ? { ...marked, byWalk: true } : marked;
            const refused = act ? refusal(bot, act) : null;
            if (refused) return settles ? Promise.reject(refused) : undefined;
            // A block is broken with what it calls for, whoever asks: see tools.ts.
            // What a rule does after an act is done with the hands too (a torch put down after a dig).
            // Whoever acts next, the path-finder first, does not wait for it by itself: its dig
            // would take the pickaxe back in hand, and the rule would put down the pickaxe.
            const first = act && settles ? settled(bot) : null;
            if (act?.kind === 'dig' && settles) {
                return (first ?? Promise.resolve()).then(() => holding(act.block)).then(() => landed(bot)).then(async () => {
                    // Written once the block is broken: a dig the path-finder starts and drops when its path fails
                    // is no block dug, and twenty of them in a row read as the same block dug over and over.
                    const tool = bot.heldItem?.name ?? 'nothing';
                    // Its name as it was: once broken, the block the game updates in place is air.
                    const name = act.block.name;
                    const result = await go(act, args);
                    trace(bot, { type: 'dug', block: name, at: cellOf(act.block) ?? '?', holding: tool });
                    return result;
                });
            }
            return first ? first.then(() => go(act, args)) : go(act, args);
        }) as Method;

        const go = (act: Act | null, args: unknown[]): unknown => {
            const result = (original as (...all: unknown[]) => unknown).apply(bot, args);
            if (!act) return result;
            // Every block put down that is not sown, and who asked for it: what changes the world unasked shows up here.
            if (act.kind === 'place' && act.face && !SOWN.test(bot.heldItem?.name ?? '')) {
                const at = act.against.position.plus(act.face);
                const caller = (new Error().stack ?? '').split('\n').slice(2).find(line => !line.includes('hands.ts'))?.trim() ?? '?';
                const was = overwritten?.key === keyOf(at) ? overwritten.was : (bot.blockAt?.(at)?.name ?? '?');
                const item = bot.heldItem?.name ?? 'nothing';
                // Written once the block is there, as a dig is once broken: a block the game refused (put where the bot still
                // stood, pillaring up a trunk) read as the same block put down three times over, with nothing broken in between.
                Promise.resolve(result).then(
                    () =>
                        whenPut(
                            bot,
                            at,
                            // What came is what was put down: the hand may have changed since it was asked (an axe, put away for the block).
                            put => {
                                const what = put ?? item;
                                // The cell held that block already: asked again into it, the game put nothing down.
                                if (what === was) return;
                                console.log(`[hand] ${what} put at ${at.x},${at.y},${at.z} (was ${was}), by ${caller}`);
                                trace(bot, { type: 'placed', item: what, at: `${at.x},${at.y},${at.z}`, was, by: caller });
                            },
                            'trace',
                            act.marked,
                        ),
                    () => {},
                );
            }
            if (settles) {
                return Promise.resolve(result).then(async value => {
                    await afterwards(bot, act);
                    return value;
                });
            }
            void afterwards(bot, act);
            return result;
        };
    };

    // The path-finder marks a cell as stone in its own copy of the world right before it puts a
    // block there, so the cell read at that moment is always stone. What it held before is
    // remembered for the length of that synchronous turn, the time for the placement to be told.
    let overwritten: { key: string; was: string } | null = null;
    const keyOf = (at: Vec3) => `${Math.floor(at.x)},${Math.floor(at.y)},${Math.floor(at.z)}`;
    const world = bot.world as { setBlockStateId?: (at: Vec3, state: number) => void } | undefined;
    const setState = world?.setBlockStateId;
    if (world && typeof setState === 'function') {
        world.setBlockStateId = (at: Vec3, state: number) => {
            overwritten = { key: keyOf(at), was: bot.blockAt?.(at)?.name ?? '?' };
            queueMicrotask(() => {
                overwritten = null;
            });
            setState.call(world, at, state);
        };
    }

    /** A swap that fails leaves the bot digging with what it holds: slower or wasteful, but not stuck. */
    const holding = (target: Block): Promise<void> =>
        holdFor(bot, target).catch((err: unknown) => console.warn(`[hands] could not hold the tool for ${target.name}:`, err instanceof Error ? err.message : err));

    const block = (value: unknown): Block | null => (typeof value === 'object' && value !== null && 'position' in value ? (value as Block) : null);
    const entity = (value: unknown): Entity | null => (typeof value === 'object' && value !== null && 'position' in value ? (value as Entity) : null);

    // Taking something in hand waits too: the path-finder takes its tool before it asks for a dig. Putting armor on is an act
    // the rules see (a cursed piece never comes off).
    const equip = owner.equip;
    if (typeof equip === 'function') {
        owner.equip = ((...args: unknown[]) => {
            const [item, slot] = args;
            const worn = typeof item === 'object' && item !== null && typeof slot === 'string' && ARMOR_SLOTS.has(slot);
            const refused = worn ? refusal(bot, { kind: 'wear', item: item as Item, slot }) : null;
            if (refused) return Promise.reject(refused);
            const first = settled(bot);
            const hold = () => (equip as (...all: unknown[]) => unknown).apply(bot, args);
            return first ? first.then(hold) : hold();
        }) as Method;
    }

    // Put against what answers a click (a gate, a chest, a door), a block goes down crouched, as a player puts it: a plain
    // click opens the thing instead. The lid of a shelter dug under the gate of an xp farm opened the gate, once per try.
    for (const name of ['placeBlock', '_placeBlockWithOptions']) {
        const inner = owner[name];
        if (typeof inner !== 'function') continue;
        owner[name] = (async (...args: unknown[]) => {
            const against = block(args[0]);
            const control = bot as unknown as { getControlState?: (key: string) => boolean; setControlState?: (key: string, state: boolean) => void };
            if (!against || !CLICKED.test(against.name) || !control.setControlState || control.getControlState?.('sneak')) return (inner as (...all: unknown[]) => unknown).apply(bot, args);
            control.setControlState('sneak', true);
            try {
                return await (inner as (...all: unknown[]) => unknown).apply(bot, args);
            } finally {
                control.setControlState('sneak', false);
            }
        }) as Method;
    }

    gate('dig', true, target => (block(target) ? { kind: 'dig', block: block(target)! } : null));
    const place = (against: unknown, face: unknown): Act | null => (block(against) ? { kind: 'place', against: block(against)!, face: face as Vec3 } : null);
    gate('placeBlock', true, place);
    // The variant with options is a separate entry into mineflayer, not a call through the one above.
    gate('_placeBlockWithOptions', true, place);
    gate('activateBlock', true, target => (block(target) ? { kind: 'activate', block: block(target)! } : null));
    gate('activateItem', false, () => ({ kind: 'use' }));
    gate('attack', false, target => (entity(target) ? { kind: 'attack', entity: entity(target)! } : null));
    gate('useOn', false, target => (entity(target) ? { kind: 'use_on', entity: entity(target)! } : null));
    gate('activateEntity', true, target => (entity(target) ? { kind: 'use_on', entity: entity(target)! } : null));

    // The path-finder and the tool plugin each had their own way of choosing a tool; both now
    // ask the same question as the door, so that nothing is taken in hand only to be put away
    // again right before the dig.
    const finder = bot.pathfinder as typeof bot.pathfinder | undefined;
    if (finder && typeof finder.bestHarvestTool === 'function') finder.bestHarvestTool = (target: Block) => toolFor(bot, target);
    const plugin = bot.tool as BrickBot['tool'] | undefined;
    if (plugin && typeof plugin.equipForBlock === 'function') {
        plugin.equipForBlock = async (target: Block, options?: { requireHarvest?: boolean }) => {
            await holdFor(bot, target);
            // The collect plugin asks for a tool able to harvest, and expects to be told when there is none.
            if (options?.requireHarvest && !target.canHarvest(bot.heldItem?.type ?? null)) {
                throw Object.assign(new Error('Bot does not have a harvestable tool!'), { name: 'NoItem' });
            }
        };
    }

    // Walking: whatever rules of movement are handed to the path-finder pass here first.
    const setMovements = finder?.setMovements;
    if (finder && typeof setMovements === 'function') {
        finder.setMovements = (movements: Movements) => {
            for (const rule of rules) rule.movements?.(bot, movements);
            setMovements.call(finder, movements);
        };
    }
    // Every walk, whoever asks for it: a path-finder that gives up again and again is the
    // first sign of a bot going round in circles.
    keepOffEdges(bot);
    // A walk in strides, as a player takes it, where the rules of movement let it cut across.
    installStride(bot);
    // A stop is obeyed, whoever asks for it (a stalled walk, a reflex, the player's "stop"). The
    // path-finder waits for a safe point between two steps, which a bot stuck mid-step never
    // reaches: then the goal itself is taken away. Left waiting, the walk never came back and
    // the process was killed for not stopping.
    const stop = finder?.stop;
    if (finder && typeof stop === 'function') {
        finder.stop = () => {
            stop.call(finder);
            const goal = finder.goal;
            if (!goal) return;
            setTimeout(() => {
                // Only this walk's goal: another walk may have begun meanwhile.
                if (finder.goal === goal) finder.setGoal(null);
            }, FORCE_STOP_MS);
        };
    }
    const goto = finder?.goto;
    if (finder && typeof goto === 'function') {
        finder.goto = async (goal: Parameters<typeof goto>[0]) => {
            const start = Date.now();
            const kind = goal?.constructor?.name ?? 'goal';
            // A goal of looking at a block (the collect plugin's) keeps its block in `pos`: without it, hundreds of walks that
            // found no way said nothing of where they were going.
            const target = cellOf(goal) ?? cellOf((goal as { pos?: unknown } | undefined)?.pos);
            const described = `${kind} ${target ?? ''}`.trim();
            await cutLoose(bot);
            // Marking time on the spot (a way the path-finder keeps trying and never takes) is given
            // up as a failed walk, so that whoever asked can try another way. Not when following or
            // keeping away from someone: standing still beside them is the point.
            let stalled = false;
            let mark = bot.entity.position.clone();
            let markedAt = Date.now();
            // Pacing is the other way of going nowhere: up a vine and down again against a trunk, for minutes, never any
            // closer to the goal (seen in play: nine minutes under a giant jungle tree). Moving, but within a few blocks
            // and no nearer: given up too.
            const goalAt = target ? (() => {
                const [x = 0, y = 0, z = 0] = target.split(',').map(Number);
                return bot.entity.position.clone().set(x + 0.5, y + 0.5, z + 0.5);
            })() : null;
            let area = bot.entity.position.clone();
            let nearest = goalAt ? bot.entity.position.distanceTo(goalAt) : Infinity;
            let pacingSince = Date.now();
            // Digging the way through is work done standing still: each block that comes away counts.
            // (The block being dug is no sign: it stays named when a dig is left hanging.)
            const dugOne = () => {
                markedAt = Date.now();
                pacingSince = Date.now();
            };
            bot.on('diggingCompleted', dugOne);
            // So is the block being dug, for as long as the game says it takes: coal ore dug by hand takes fifteen seconds, more
            // than standing still is given, and a bot that had lost its pickaxe gave its walk up in the middle of every such dig.
            // Past that time a dig left hanging is no work.
            let digging: { at: string; since: number; takes: number } | null = null;
            const workingAt = (now: number): boolean => {
                const target = bot.targetDigBlock;
                if (!target) {
                    digging = null;
                    return false;
                }
                const at = target.position.toString();
                if (digging?.at !== at) digging = { at, since: now, takes: bot.digTime(target) };
                return now - digging.since < digging.takes + DIG_MARGIN_MS;
            };
            // Away from a fixed cell is no such thing: marking time there is a walk that goes nowhere. Nor is following
            // something lying on the ground: an item that fell where nobody stands was followed for minutes, standing still.
            type Followed = { entity?: { name?: string } };
            const innerGoal = (goal as { goal?: { constructor?: { name?: string } } & Followed } | undefined)?.goal;
            const inner = innerGoal?.constructor?.name ?? '';
            const followed = (goal as Followed | undefined)?.entity ?? innerGoal?.entity;
            const lying = followed?.name === 'item' || followed?.name === 'experience_orb';
            const watch = !lying && (/Follow/.test(kind) || (/Invert/.test(kind) && /Follow/.test(inner)))
                ? null
                : setInterval(() => {
                      const at = bot.entity.position;
                      if (workingAt(Date.now())) dugOne();
                      const nearer = goalAt !== null && at.distanceTo(goalAt) < nearest - 1;
                      if (nearer) nearest = at.distanceTo(goalAt!);
                      if (nearer || at.distanceTo(area) >= PACING_RADIUS) {
                          area = at.clone();
                          pacingSince = Date.now();
                      } else if (Date.now() - pacingSince > PACING_MS && !stalled) {
                          stalled = true;
                          finder.stop();
                      }
                      if (at.distanceTo(mark) >= STILL_RADIUS) {
                          mark = at.clone();
                          markedAt = Date.now();
                      } else if (Date.now() - markedAt > STILL_MS && !stalled) {
                          stalled = true;
                          finder.stop();
                      }
                  }, 500);
            try {
                const result = await goto.call(finder, goal);
                trace(bot, { type: 'path', goal: described, ok: true, took: Date.now() - start });
                return result;
            } catch (err) {
                // Where it stood still, and in what: what the journal needs to tell the ground that held it.
                const here = bot.entity.position.floored();
                const pacing = stalled && Date.now() - markedAt <= STILL_MS;
                const error = pacing
                    ? `went back and forth for ${PACING_MS / 1000} s at ${here.x},${here.y},${here.z}, no nearer, in ${bot.blockAt(here)?.name ?? '?'}, on ${bot.blockAt(here.offset(0, -1, 0))?.name ?? '?'}`
                    : stalled
                    ? `stood still for ${STILL_MS / 1000} s at ${here.x},${here.y},${here.z} in ${bot.blockAt(here)?.name ?? '?'}, on ${bot.blockAt(here.offset(0, -1, 0))?.name ?? '?'}`
                    : err instanceof Error ? err.message : String(err);
                trace(bot, { type: 'path', goal: described, ok: false, took: Date.now() - start, error });
                throw stalled ? new Error(error) : err;
            } finally {
                // A walk given up leaves its goal behind: Mindcraft's reflexes take a goal for a walk
                // under way and stand back (no jump to the surface while it is there, in water).
                if (finder.goal === goal) finder.setGoal(null);
                if (watch) clearInterval(watch);
                bot.removeListener('diggingCompleted', dugOne);
            }
        };
    }
}

/** Less than this far in that long is standing still (Mindcraft's unstuck reflex waits 20 s within 2 blocks). */
const STILL_RADIUS = 2;
const STILL_MS = 12_000;
/** A dig under way counts as work a little past the time the game gives it: the server answers late. */
const DIG_MARGIN_MS = 2000;
/** Moving, but never this far from where it was and never nearer the goal, this long: pacing. */
const PACING_RADIUS = 6;
const PACING_MS = 30_000;
const FORCE_STOP_MS = 2000;

/** Plants that hold a body like a ladder: in a canopy, the bot believes it climbs while the game keeps it where it was. */
const ENTANGLING = /^(vine|cave_vines|cave_vines_plant|weeping_vines|weeping_vines_plant|twisting_vines|twisting_vines_plant)$/;

/**
 * A walk starts free: a vine around the feet or the head is cut first. Caught in one, the bot's
 * own physics climbs it while the game does not, the two disagree on where the bot is, and no
 * step is ever taken.
 */
async function cutLoose(bot: BrickBot): Promise<void> {
    const feet = bot.entity.position.floored();
    for (const dy of [0, 1]) {
        const block = bot.blockAt(feet.offset(0, dy, 0));
        // Not the foot of a plant left to grow back: the walk is tried caught in it, rather than asking in vain at every walk,
        // each refusal counted against the walk itself.
        if (!block || !ENTANGLING.test(block.name) || !allowed(bot, { kind: 'dig', block })) continue;
        try {
            await bot.dig(block, true);
        } catch {
            // Refused by a rule or out of reach: the walk is tried all the same.
        }
    }
}

/** Deeper than this below the feet is a drop worth crouching for: the fall that hurts. */
const DROP_DEPTH = 4;

/**
 * True when the bot stands over a drop: on a block of its own with nothing under it (a bridge),
 * on nothing at all, by lava, or on a block it put down itself with a drop right beside
 * (the top of a pillar). Not at the edge of natural ground: crouched there it could not step down a ledge
 * the path-finder planned, and it would stand there.
 */
export function overDrop(bot: BrickBot, scaffold: ReadonlySet<string>): boolean {
    // Afloat, nothing solid is under the feet and nothing is fallen into: crouched there, the body
    // sinks and swims at a third of its pace (a lake 80 blocks wide took two minutes).
    if ((bot.entity as { isInWater?: boolean }).isInWater === true) return false;
    const feet = bot.entity.position.floored();
    // In the lava itself, crouching is no guard against it: it only slows the way out, and a bot caught in a lava fall
    // crept a tenth of its pace, swam up the fall and down again, and stood in it (seen in play).
    if ((bot.entity as { isInLava?: boolean }).isInLava === true || [0, 1].some(dy => bot.blockAt(feet.offset(0, dy, 0))?.name === 'lava')) return false;
    // Water under the feet is what a fall ends in, not a drop: at the top of the bob of a body afloat
    // (out of the water for an instant, nothing under it but the lake) crouching would only sink it.
    const drop = (dx: number, dz: number, from: number) => {
        for (let depth = from; depth <= from + DROP_DEPTH - 1; depth++) {
            const below = bot.blockAt(feet.offset(dx, -depth, dz));
            if (below?.boundingBox === 'block' || below?.name === 'water') return false;
        }
        return true;
    };
    if (bot.blockAt(feet.offset(0, -1, 0))?.name === 'water') return false;
    // On nothing at all (the body hanging over the lip of what it was crouched on), or on one of its
    // own blocks with nothing under it. A natural overhang, the leaves of a tree it was set down on:
    // that is ground, and the way off it is a step down that a crouched body would never take.
    const under = feet.offset(0, -1, 0);
    const standsOn = bot.blockAt(under)?.boundingBox === 'block';
    if (drop(0, 0, 2) && (!standsOn || scaffold.has(under.toString()))) return true;
    // Lava right by, level with the feet or down a hole beside them (on a crust of obsidian over a
    // lake, by a block just mined out of it): crouched, nothing (a step, running water, a reflex)
    // takes the body over that edge.
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    if (sides.some(([dx, dz]) => [0, -1, -2].some(dy => bot.blockAt(feet.offset(dx, dy, dz))?.name === 'lava'))) return true;
    if (!scaffold.has(feet.offset(0, -1, 0).toString())) return false;
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx = 0, dz = 0]) => drop(dx, dz, 1));
}

/** How many of the blocks it put down last the bot remembers as its own scaffolding. */
const SCAFFOLD_KEPT = 64;

/**
 * Crouched over a drop, the way anyone crosses a bridge of their own blocks: the body does not go
 * over an edge then. Whatever the bot is doing (a walk, a build laying a floor over a cave, a dig),
 * tick after tick: the path-finder and the gestures let go of the key on their own. Its own blocks
 * (a pillar, a bridge, a floor over a hollow) are remembered, so that standing on one by a drop
 * counts as well.
 */
function keepOffEdges(bot: BrickBot): void {
    // Bots made up for the tests have no events.
    if (typeof bot.on !== 'function') return;
    const scaffold = new Set<string>();
    bot.on('blockUpdate', (before: Block | null, after: Block | null) => {
        if (before?.boundingBox !== 'empty' || after?.boundingBox !== 'block' || after.position.distanceTo(bot.entity.position) >= 4) return;
        scaffold.add(after.position.toString());
        if (scaffold.size > SCAFFOLD_KEPT) scaffold.delete(scaffold.values().next().value!);
    });
    let crouched = false;
    bot.on('physicsTick', () => {
        if (!bot.entity) return;
        // Crouched in the deep dark too, the one way of walking a sculk sensor does not hear (sculk.ts): one key for both,
        // so that neither lets go of it while the other holds it.
        const near = overDrop(bot, scaffold) || heardAt(bot, bot.entity.position.floored());
        if (near) bot.setControlState('sneak', true);
        else if (crouched) bot.setControlState('sneak', false);
        crouched = near;
    });
}

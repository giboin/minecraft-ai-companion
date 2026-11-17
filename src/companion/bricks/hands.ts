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
import type pathfinder from 'mineflayer-pathfinder';
import type { Block } from 'prismarine-block';
import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import { holdFor, toolFor } from './tools.ts';
import { cellOf, trace } from './trace.ts';
import type { BrickBot } from './types.ts';

export type Movements = InstanceType<typeof pathfinder.Movements>;

/** What the hands are about to do. */
export type Act =
    | { readonly kind: 'dig'; readonly block: Block }
    /** Put the held item down against a face of a block. */
    | { readonly kind: 'place'; readonly against: Block; readonly face: Vec3 }
    /** Click a block: a door, a lever, a chest, or the held item applied to it. */
    | { readonly kind: 'activate'; readonly block: Block }
    /** Use the held item on nothing in particular: eat, empty a bucket, draw a bow. */
    | { readonly kind: 'use' }
    | { readonly kind: 'attack'; readonly entity: Entity }
    /** Click a creature, with or without something in hand. */
    | { readonly kind: 'use_on'; readonly entity: Entity };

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
const inAfter = new WeakSet<BrickBot>();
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
    // What a rule does after an act is not followed by rules in turn: a torch put down after a dig calls for no torch.
    if (inAfter.has(bot)) return;
    inAfter.add(bot);
    try {
        for (const rule of rules) {
            try {
                await rule.after?.(bot, act);
            } catch (err) {
                console.warn(`[hands] rule ${rule.name} failed after ${act.kind}:`, err instanceof Error ? err.message : err);
                trace(bot, { type: 'rule_failed', rule: rule.name, act: act.kind, error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
            }
        }
    } finally {
        inAfter.delete(bot);
    }
}

type Method = (...args: never[]) => unknown;

/** What is put down as a seed: not worth a line in the log each. */
const SOWN = /seeds$|^carrot$|^potato$|^sugar_cane$|^nether_wart$|^cocoa_beans$/;

/**
 * Wrap the hands of a bot. Safe to call again: it is done once. From then on every dig,
 * placement, click and blow of this bot passes the rules in force, whoever asks for it.
 */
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
            const act = describe(...args);
            const refused = act ? refusal(bot, act) : null;
            if (refused) return settles ? Promise.reject(refused) : undefined;
            // A block is broken with what it calls for, whoever asks: see tools.ts.
            if (act?.kind === 'dig' && settles) {
                return holding(act.block).then(() => {
                    trace(bot, { type: 'dug', block: act.block.name, at: cellOf(act.block) ?? '?', holding: bot.heldItem?.name ?? 'nothing' });
                    return go(act, args);
                });
            }
            return go(act, args);
        }) as Method;

        const go = (act: Act | null, args: unknown[]): unknown => {
            const result = (original as (...all: unknown[]) => unknown).apply(bot, args);
            if (!act) return result;
            // Every block put down that is not sown, and who asked for it: what changes the world unasked shows up here.
            if (act.kind === 'place' && act.face && !SOWN.test(bot.heldItem?.name ?? '')) {
                const at = act.against.position.plus(act.face);
                const caller = (new Error().stack ?? '').split('\n').slice(2).find(line => !line.includes('hands.ts'))?.trim() ?? '?';
                const was = overwritten?.key === keyOf(at) ? overwritten.was : (bot.blockAt?.(at)?.name ?? '?');
                console.log(`[hand] ${bot.heldItem?.name ?? 'nothing'} put at ${at.x},${at.y},${at.z} (was ${was}), by ${caller}`);
                trace(bot, { type: 'placed', item: bot.heldItem?.name ?? 'nothing', at: `${at.x},${at.y},${at.z}`, was, by: caller });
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
    const goto = finder?.goto;
    if (finder && typeof goto === 'function') {
        finder.goto = async (goal: Parameters<typeof goto>[0]) => {
            const start = Date.now();
            const described = `${goal?.constructor?.name ?? 'goal'} ${cellOf(goal) ?? ''}`.trim();
            try {
                const result = await goto.call(finder, goal);
                trace(bot, { type: 'path', goal: described, ok: true, took: Date.now() - start });
                return result;
            } catch (err) {
                trace(bot, { type: 'path', goal: described, ok: false, took: Date.now() - start, error: err instanceof Error ? err.message : String(err) });
                throw err;
            }
        };
    }
}

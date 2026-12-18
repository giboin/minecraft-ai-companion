// A spawner the bot comes upon: lit until nothing more comes out of it, or broken. Which of the two is the engine's
// decision (threats.ts); how it is done is here.
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, held, isLiquid } from './shared.ts';

/** Where a spawner puts what it makes: up to four blocks away along x and z, and one up or down (the game's spawn range). */
const SPAWN_RANGE = 4;
const SPAWN_HEIGHT = 1;
/** Where a torch may go to light those cells: a little further out than they lie, on the floor around. */
const TORCH_RANGE = SPAWN_RANGE + 1;
const TORCH_HEIGHT = SPAWN_HEIGHT + 1;
/** What a torch gives at its own cell: a level is lost at each block, so it brings the cells this many blocks away (counted along the axes) to `SPAWNER_QUIET`. */
const TORCH_LIGHT = 14;
const TORCH_REACH = TORCH_LIGHT - bricks.SPAWNER_QUIET;
/** Torches put down for one spawner at most: a cave too wide to light from its floor is left as it is. */
const MAX_TORCHES = 12;

const keyOf = (p: Position): string => `${p.x},${p.y},${p.z}`;
const steps = (a: Position, b: Position): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);

/** The cells of a box round a spawner that pass the test, the spawner's own cell left out. */
function around(at: Position, range: number, height: number, test: (p: Position) => boolean): Position[] {
    const cells: Position[] = [];
    for (let dx = -range; dx <= range; dx++) {
        for (let dy = -height; dy <= height; dy++) {
            for (let dz = -range; dz <= range; dz++) {
                const p = { x: at.x + dx, y: at.y + dy, z: at.z + dz };
                if ((dx !== 0 || dy !== 0 || dz !== 0) && test(p)) cells.push(p);
            }
        }
    }
    return cells;
}

/** A cell something could appear in, or a torch go into: one the body walks through, not under a liquid. */
function open(bot: CompanionBot, p: Position): boolean {
    const block = bot.blockAt(new Vec3(p.x, p.y, p.z));
    return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
}

/**
 * A cell what a spawner makes can appear in: its feet there and its head over it in the open, on a full block. A zombie or a
 * skeleton is two blocks tall, and the game puts nothing where it would not stand: counted as dark, every cell of air round
 * the spawner (under an overhang, over a drop) had a torch put in it.
 */
export function spawnsIn(bot: CompanionBot, p: Position): boolean {
    return open(bot, p) && open(bot, { x: p.x, y: p.y + 1, z: p.z }) && bot.blockAt(new Vec3(p.x, p.y - 1, p.z))?.boundingBox === 'block';
}

/** The cells round a spawner where it could still make something: one it can appear in, darker than `SPAWNER_QUIET` by the light of the sources alone. */
export function darkCells(bot: CompanionBot, at: Position): Position[] {
    return around(at, SPAWN_RANGE, SPAWN_HEIGHT, p => spawnsIn(bot, p) && (bricks.lightOf(bot, p)?.block ?? 0) < bricks.SPAWNER_QUIET);
}

/** The torches the bot itself put round a spawner: only those are its to take back. */
export function ownTorches(bot: CompanionBot, at: Position): Position[] {
    const own = bricks.ownBlocksOf(bot);
    return around(at, TORCH_RANGE, TORCH_HEIGHT, p => own.has(keyOf(p)) && /torch$/.test(bot.blockAt(new Vec3(p.x, p.y, p.z))?.name ?? ''));
}

/**
 * Take back the torches put round a spawner, as a player does once the farm built round it is done: lit, it would make
 * nothing for the farm.
 */
export async function unlight(bot: CompanionBot, at: Position): Promise<FailureCode | undefined> {
    let taken = 0;
    for (const torch of ownTorches(bot, at)) {
        if (bot.interrupt_code) return undefined;
        // A walk that fails is a torch out of reach, not the end of the gesture: thrown out of it, the engine never heard it
        // fail and took the torches back again and again, eighty times, from below the current of a farm's room.
        try {
            if (await skills.breakBlockAt(bot, torch.x, torch.y, torch.z)) taken++;
        } catch (err) {
            if (bot.interrupt_code) return undefined;
            skills.log(bot, `Could not get to the torch at ${torch.x} ${torch.y} ${torch.z}: ${(err as Error).message}`);
        }
    }
    if (bot.interrupt_code) return undefined;
    const left = ownTorches(bot, at).length;
    skills.log(bot, `Took back ${taken} torch(es) round the spawner${left > 0 ? `, ${left} out of reach` : ''}.`);
    return left > 0 ? 'unreachable' : undefined;
}

/** Where a torch can stand near a spawner: an open cell over a full block (the spawner's top among them). */
function floors(bot: CompanionBot, at: Position): Position[] {
    return around(at, TORCH_RANGE, TORCH_HEIGHT, p => open(bot, p) && bot.blockAt(new Vec3(p.x, p.y - 1, p.z))?.boundingBox === 'block');
}

/**
 * Where the next torch does the most: the floor cell that brings the most dark cells within a torch's reach, the one
 * nearest the spawner when two do as much. None in reach of any: the floor cell nearest a dark one, which the next
 * reading of the light judges. `skip`: the cells tried already.
 */
export function torchSpot(at: Position, dark: readonly Position[], floor: readonly Position[], skip: ReadonlySet<string>): Position | null {
    let best: { spot: Position; lit: number; near: number } | null = null;
    for (const spot of floor) {
        if (skip.has(keyOf(spot))) continue;
        const lit = dark.filter(cell => steps(cell, spot) <= TORCH_REACH).length;
        const near = lit > 0 ? steps(spot, at) : Math.min(...dark.map(cell => steps(cell, spot)));
        if (!best || lit > best.lit || (lit === best.lit && near < best.near)) best = { spot, lit, near };
    }
    return best?.spot ?? null;
}

/**
 * Deal with the spawner at `at`: break it (`destroy`), or put torches round it until no cell it spawns in is dark enough
 * for it. The light is read again after each torch, by the bot's own light engine.
 */
export async function quell(bot: CompanionBot, at: Position, destroy: boolean): Promise<FailureCode | undefined> {
    const cell = new Vec3(at.x, at.y, at.z);
    if (destroy) {
        await bricks.permitted(bot, bricks.SPAWNER, () => skills.breakBlockAt(bot, at.x, at.y, at.z));
        if (bot.blockAt(cell)?.name === 'spawner') {
            if (!bot.interrupt_code) skills.log(bot, 'Could not break the spawner.');
            return bot.interrupt_code ? undefined : 'unreachable';
        }
        skills.log(bot, 'Broke the spawner.');
        return undefined;
    }
    const tried = new Set<string>();
    let placed = 0;
    while (placed < MAX_TORCHES && !bot.interrupt_code) {
        const dark = darkCells(bot, at);
        if (dark.length === 0) {
            skills.log(bot, `Lit the spawner with ${placed} torch(es): nothing comes out of it any more.`);
            return undefined;
        }
        if (held(bot, 'torch') === 0) {
            skills.log(bot, `Out of torches: ${dark.length} cell(s) round the spawner are still dark.`);
            return 'missing_blocks';
        }
        const spot = torchSpot(at, dark, floors(bot, at), tried);
        if (!spot) break;
        tried.add(keyOf(spot));
        try {
            if (await skills.placeBlock(bot, 'torch', spot.x, spot.y, spot.z, 'bottom')) placed++;
        } catch (err) {
            skills.log(bot, `Could not put a torch at x:${spot.x} y:${spot.y} z:${spot.z}: ${err instanceof Error ? err.message : String(err)}.`);
        }
    }
    if (bot.interrupt_code) return undefined;
    const left = darkCells(bot, at).length;
    if (left === 0) return undefined;
    skills.log(bot, `${left} cell(s) round the spawner are still dark: no floor left to light them from.`);
    return 'unreachable';
}

// ---- trial spawners ----------------------------------------------------------------

/** How far a trial spawner of what is sought is walked to: the loaded chunks of the chambers around. */
const TRIAL_RANGE = 64;
/** Where the bot stands to wake one: the game wakes it for a player within fourteen blocks that it sees; closer, nothing hides it. */
const WAKE_REACH = 3;
/** How long the bot waits by a spawner it woke for the first of its creatures: the game lets one or two seconds go between them. */
const WAKE_WAIT_MS = 8_000;
/** A spawner walked to that sent nothing out is not walked to again for this long: a way that does not get there, a spawner that does not wake. */
const TRIED_MS = 10 * 60_000;
/**
 * The states of the game's trial spawner in which it has been beaten: it gives its reward, then rests (half an hour) before a
 * player near wakes it again. In the others it is ready, or at it already.
 */
const BEATEN = new Set(['waiting_for_reward_ejection', 'ejecting_reward', 'cooldown']);

const tried = new WeakMap<CompanionBot, Map<string, number>>();

/** The trial spawners within range that make one of the creatures, nearest first, and whether each is beaten and resting. */
export function trialSpawners(bot: CompanionBot, mobs: readonly string[], range = TRIAL_RANGE): { at: Position; mob: string; beaten: boolean }[] {
    const id = bot.registry.blocksByName.trial_spawner?.id;
    if (id === undefined) return [];
    return bot.findBlocks({ matching: id, maxDistance: range, count: 32 }).flatMap(found => {
        const block = bot.blockAt(found);
        // What it makes is in its block entity, sent with the chunk so that the client shows it turning inside.
        const named = (block?.blockEntity as { spawn_data?: { entity?: { id?: unknown } } } | undefined)?.spawn_data?.entity?.id;
        const mob = typeof named === 'string' ? named.replace(/^minecraft:/, '') : '';
        if (!block || !mobs.includes(mob)) return [];
        return [{ at: { x: found.x, y: found.y, z: found.z }, mob, beaten: BEATEN.has(String(block.getProperties().trial_spawner_state)) }];
    });
}

/**
 * What a search for a creature made by trial spawners does first: walk up to the nearest one of them that is ready, as a player
 * walks into its room to wake it, and wait there for what it sends. 'went' when it was walked to, 'spent' when every one of them
 * around has been beaten and rests, null when there are none (or none worth walking to again).
 */
export async function wakeTrialSpawner(bot: CompanionBot, mobs: readonly string[], found: () => unknown): Promise<'went' | 'spent' | null> {
    const spawners = trialSpawners(bot, mobs);
    if (spawners.length === 0) return null;
    const now = Date.now();
    const recent = tried.get(bot) ?? new Map<string, number>();
    tried.set(bot, recent);
    const ready = spawners.filter(spawner => !spawner.beaten && now - (recent.get(keyOf(spawner.at)) ?? 0) > TRIED_MS);
    if (ready.length === 0) return spawners.every(spawner => spawner.beaten) ? 'spent' : null;
    const spawner = ready[0]!;
    recent.set(keyOf(spawner.at), now);
    skills.log(bot, `Going to wake the ${spawner.mob} trial spawner at x:${spawner.at.x} y:${spawner.at.y} z:${spawner.at.z}.`);
    await bricks.goTo(bot, { cell: spawner.at, within: WAKE_REACH });
    if (bot.interrupt_code) return 'went';
    for (let waited = 0; waited < WAKE_WAIT_MS && !found() && !bot.interrupt_code; waited += 500) await bot.waitForTicks(10);
    // It sent something: walked to again next time it is ready, whatever the walk cost.
    if (found()) recent.delete(keyOf(spawner.at));
    return 'went';
}

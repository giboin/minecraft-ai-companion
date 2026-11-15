// Gestures the original skill library does not have. They follow its conventions:
// stop as soon as `bot.interrupt_code` is set, and report through `skills.log`.
import type { Bot } from 'mineflayer';
import type { Block } from 'prismarine-block';
import type { Entity } from 'prismarine-entity';
import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import * as skills from '../agent/library/skills.js';
import * as world from '../agent/library/world.js';
import { isHostile, mustCollectManually } from '../utils/mcdata.js';
import type { FillColumn } from './room.ts';
import type { PlannedCell } from './shapes.ts';
import type { BlockName, FailureCode, ItemName, MobName, Position } from './types.ts';

/** The mineflayer bot plus what Mindcraft bolts onto it. */
export type CompanionBot = Bot & {
    interrupt_code: boolean;
    output: string;
    /** Until this time, the item-collecting reflex leaves items on the ground alone. */
    no_pickup_until?: number;
    /** mineflayer-tool, loaded by the collectblock plugin. */
    tool: { equipForBlock(block: Block): Promise<void> };
};

const { goals } = pathfinder;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const SCAN_RANGE = 64;
export const STATION_RANGE = 16;
export const CHEST_RANGE = 32;
const CONTAINERS: readonly BlockName[] = ['chest', 'barrel', 'trapped_chest'];

export function blockInRange(bot: CompanionBot, block: BlockName, range: number): boolean {
    const id = bot.registry.blocksByName[block]?.id;
    if (id === undefined) return false;
    return bot.findBlocks({ matching: id, maxDistance: range, count: 1 }).length > 0;
}

export function containersInRange(bot: CompanionBot) {
    const ids = CONTAINERS.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    return bot.findBlocks({ matching: ids, maxDistance: CHEST_RANGE, count: 8 });
}

// ---- mine ------------------------------------------------------------------------

const MINE_CANDIDATES = 128;
const MAX_MINE_FAILURES = 5;
/** Extra "distance" given to a block buried in rock, and to each level of height difference. */
const BURIED_PENALTY = 4;
const HEIGHT_PENALTY = 3;

/** A block in the column under the bot is the last resort: breaking it means falling. */
const UNDER_FEET_PENALTY = 60;

function held(bot: CompanionBot, item: ItemName): number {
    return bot.inventory.items().reduce((sum, stack) => sum + (stack.name === item ? stack.count : 0), 0);
}

/** True when a face of the block touches something walkable-through: it can be reached without tunnelling. */
function isExposed(bot: CompanionBot, position: Vec3): boolean {
    const faces: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    return faces.some(([dx, dy, dz]) => bot.blockAt(position.offset(dx, dy, dz))?.boundingBox === 'empty');
}

/**
 * Break blocks until `count` more of `item` are held. It stops on the inventory, not on a
 * number of blocks: whatever is picked up on the way (digging down to stone) counts.
 */
export async function mine(bot: CompanionBot, blocks: readonly BlockName[], item: ItemName, count: number): Promise<void> {
    const first = blocks[0];
    if (first !== undefined && mustCollectManually(first)) {
        // Crops, torches and the like need the hand-picking of the original skill.
        await skills.collectBlock(bot, [...blocks], count);
        return;
    }
    const ids = blocks.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    // Digging the floor under the bot is ruled out for all movements, see utils/mcdata.js.
    const movements = new pathfinder.Movements(bot);
    movements.dontMineUnderFallingBlock = false;
    movements.dontCreateFlow = true;
    // The collect plugin walks with its own movement rules: hand it ours.
    bot.collectBlock.movements = movements;
    const start = held(bot, item);
    const skipped = new Set<string>();
    let failures = 0;

    while (held(bot, item) - start < count && !bot.interrupt_code) {
        const here = bot.entity.position;
        let best: { block: Block; score: number } | undefined;
        for (const position of bot.findBlocks({ matching: ids, maxDistance: SCAN_RANGE, count: MINE_CANDIDATES })) {
            if (skipped.has(position.toString())) continue;
            const block = bot.blockAt(position);
            // The pathfinder types this parameter as its own enriched block; a plain block is what it reads.
            if (!block || !movements.safeToBreak(block as unknown as Parameters<typeof movements.safeToBreak>[0])) continue;
            const underFeet =
                position.y < here.y && Math.floor(here.x) === position.x && Math.floor(here.z) === position.z;
            const score =
                position.distanceTo(here) +
                Math.abs(position.y - here.y) * HEIGHT_PENALTY +
                (isExposed(bot, position) ? 0 : BURIED_PENALTY) +
                (underFeet ? UNDER_FEET_PENALTY : 0);
            if (!best || score < best.score) best = { block, score };
        }
        if (!best) {
            skills.log(bot, `No ${blocks.join('/')} nearby to collect.`);
            break;
        }
        console.log(`[mine] ${best.block.name} at ${best.block.position} from ${here.floored()}, score ${best.score.toFixed(1)}, have ${held(bot, item) - start}/${count}`);
        await bot.tool.equipForBlock(best.block);
        if (!best.block.canHarvest(bot.heldItem?.type ?? null)) {
            skills.log(bot, `Don't have right tools to harvest ${best.block.name}.`);
            break;
        }
        // Tunnelling to a block often yields the item on the way: stop as soon as there is enough.
        const enough = setInterval(() => {
            if (held(bot, item) - start >= count) void bot.collectBlock.cancelTask();
        }, 250);
        try {
            await bot.collectBlock.collect(best.block);
        } catch (err) {
            if (held(bot, item) - start >= count) break;
            console.log(`[mine] failed: ${err instanceof Error ? err.message : String(err)}`);
            skipped.add(best.block.position.toString());
            skills.log(bot, `Failed to collect ${best.block.name}: ${err instanceof Error ? err.message : String(err)}.`);
            if (++failures >= MAX_MINE_FAILURES) break;
        } finally {
            clearInterval(enough);
        }
    }
    skills.log(bot, `Collected ${held(bot, item) - start} ${item}.`);
}

// ---- dig -------------------------------------------------------------------------

const NEIGHBOURS: readonly (readonly [number, number, number])[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const isLiquid = (block: Block | null) => block?.name === 'water' || block?.name === 'lava';

/** True for a block that still has to be dug out: solid, and not something that cannot be broken. */
export function isDiggable(bot: CompanionBot, cell: Position): boolean {
    const block = bot.blockAt(new Vec3Class(cell.x, cell.y, cell.z));
    return block !== null && block.boundingBox === 'block' && block.name !== 'bedrock';
}

/**
 * Clear blocks in the given order. Stops at once when water or lava touches the next block:
 * breaking it would flood the room or worse.
 */
export async function dig(bot: CompanionBot, cells: readonly Position[]): Promise<FailureCode | undefined> {
    let dug = 0;
    for (const cell of cells) {
        if (bot.interrupt_code) break;
        if (!isDiggable(bot, cell)) continue;
        const position = new Vec3Class(cell.x, cell.y, cell.z);
        const liquid = NEIGHBOURS.map(([dx, dy, dz]) => bot.blockAt(position.offset(dx, dy, dz))).find(isLiquid);
        if (liquid) {
            skills.log(bot, `Stopped digging: ${liquid.name} next to x:${cell.x} y:${cell.y} z:${cell.z}.`);
            return 'hazard';
        }
        let broken = false;
        try {
            broken = await skills.breakBlockAt(bot, cell.x, cell.y, cell.z);
        } catch (err) {
            skills.log(bot, `Could not dig at x:${cell.x} y:${cell.y} z:${cell.z}: ${err instanceof Error ? err.message : String(err)}.`);
        }
        // No tool for this block, or out of reach: leave it to the next round.
        if (!broken) break;
        dug++;
    }
    console.log(`[dig] ${dug} blocks dug`);
    return undefined;
}

// ---- perception ------------------------------------------------------------------

const ROOF_SEARCH = 8;

/**
 * The enclosed space around a position, as the bot perceives it: the walk-through blocks
 * connected to it that have a roof over them. Out in the open nothing has a roof, so the
 * result is empty; a cave or a room comes back whole. Null when it exceeds `limit` blocks.
 */
export function openSpace(bot: CompanionBot, from: Position, limit: number): Position[] | null {
    const at = (cell: Position) => bot.blockAt(new Vec3Class(cell.x, cell.y, cell.z));
    const walkThrough = (cell: Position) => {
        const block = at(cell);
        return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
    };
    const roofed = (cell: Position) => {
        for (let dy = 1; dy <= ROOF_SEARCH; dy++) {
            if (at({ ...cell, y: cell.y + dy })?.boundingBox === 'block') return true;
        }
        return false;
    };
    const inside = (cell: Position) => walkThrough(cell) && roofed(cell);

    const start = [from, { ...from, y: from.y + 1 }].find(inside);
    if (!start) return [];
    const seen = new Set<string>([`${start.x},${start.y},${start.z}`]);
    const space: Position[] = [start];
    for (let index = 0; index < space.length; index++) {
        const cell = space[index]!;
        for (const [dx, dy, dz] of NEIGHBOURS) {
            const next = { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
            const key = `${next.x},${next.y},${next.z}`;
            if (seen.has(key) || !inside(next)) continue;
            seen.add(key);
            space.push(next);
            if (space.length > limit) return null;
        }
    }
    return space;
}

// ---- build -----------------------------------------------------------------------

/** Carry out planned cells in the given order: dig those marked air, place the others. */
export async function build(bot: CompanionBot, cells: readonly PlannedCell[]): Promise<FailureCode | undefined> {
    let dug = 0;
    let placed = 0;
    for (const cell of cells) {
        if (bot.interrupt_code) break;
        const position = new Vec3Class(cell.x, cell.y, cell.z);
        const present = bot.blockAt(position);
        if (cell.block === 'air') {
            if (!isDiggable(bot, cell)) continue;
            const liquid = NEIGHBOURS.map(([dx, dy, dz]) => bot.blockAt(position.offset(dx, dy, dz))).find(isLiquid);
            if (liquid) {
                skills.log(bot, `Stopped digging: ${liquid.name} next to x:${cell.x} y:${cell.y} z:${cell.z}.`);
                return 'hazard';
            }
            if (!(await skills.breakBlockAt(bot, cell.x, cell.y, cell.z))) break;
            dug++;
            continue;
        }
        if (present?.name === cell.block) continue;
        if (held(bot, cell.block) === 0) {
            skills.log(bot, `Out of ${cell.block}.`);
            break;
        }
        try {
            if (await skills.placeBlock(bot, cell.block, cell.x, cell.y, cell.z, 'bottom')) placed++;
        } catch (err) {
            skills.log(bot, `Could not place ${cell.block} at x:${cell.x} y:${cell.y} z:${cell.z}: ${err instanceof Error ? err.message : String(err)}.`);
        }
    }
    console.log(`[build] ${placed} placed, ${dug} dug`);
    return undefined;
}

// ---- place -----------------------------------------------------------------------

/** Put a torch on each of these floor blocks. Stops when the torches run out. */
export async function placeTorches(bot: CompanionBot, spots: readonly Position[]): Promise<FailureCode | undefined> {
    let placed = 0;
    for (const spot of spots) {
        if (bot.interrupt_code) break;
        if (bot.blockAt(new Vec3Class(spot.x, spot.y, spot.z))?.name.includes('torch')) continue;
        if (held(bot, 'torch') === 0) {
            skills.log(bot, 'Out of torches.');
            return placed > 0 ? undefined : 'missing_blocks';
        }
        if (await skills.placeBlock(bot, 'torch', spot.x, spot.y, spot.z, 'bottom')) placed++;
    }
    console.log(`[light] ${placed} torches placed`);
    return undefined;
}

/**
 * Put blocks back column by column. Before each column the bot walks to its standing spot,
 * closer to the way out, so that it never ends up behind what it just filled.
 */
export async function fill(
    bot: CompanionBot,
    columns: readonly FillColumn[],
    materials: readonly ItemName[],
): Promise<FailureCode | undefined> {
    let placed = 0;
    for (const column of columns) {
        if (bot.interrupt_code) break;
        const todo = column.cells.filter(cell => !isDiggable(bot, cell));
        if (todo.length === 0) continue;
        await skills.goToPosition(bot, column.stand.x, column.stand.y, column.stand.z, 0);
        for (const cell of todo) {
            if (bot.interrupt_code) break;
            // The material carried in the largest quantity, so stacks are used up one after the other.
            const material = [...materials].sort((a, b) => held(bot, b) - held(bot, a))[0];
            if (material === undefined || held(bot, material) === 0) {
                skills.log(bot, 'Out of blocks to fill with.');
                console.log(`[fill] ${placed} blocks placed, out of blocks`);
                return placed > 0 ? undefined : 'missing_blocks';
            }
            if (await skills.placeBlock(bot, material, cell.x, cell.y, cell.z, 'bottom')) placed++;
        }
    }
    console.log(`[fill] ${placed} blocks placed`);
    return undefined;
}

// ---- hunt ------------------------------------------------------------------------

export const HUNT_RANGE = 48;
const MAX_HUNT_FAILURES = 3;

/** Nearest adult animal among `mobs`, or undefined. Babies drop nothing and are left alone. */
export function nearestMob(bot: CompanionBot, mobs: readonly MobName[], range: number, skip?: ReadonlySet<number>) {
    const here = bot.entity.position;
    let best: { entity: Entity; distance: number } | undefined;
    for (const entity of Object.values(bot.entities)) {
        if (!entity.name || !mobs.includes(entity.name) || skip?.has(entity.id)) continue;
        if (entity.metadata[16]) continue; // baby
        const distance = entity.position.distanceTo(here);
        if (distance <= range && (!best || distance < best.distance)) best = { entity, distance };
    }
    return best?.entity;
}

/** How close to get before attacking: the attack skill only tracks its target within 24 blocks. */
const HUNT_APPROACH = 3;
const APPROACH_TIMEOUT_MS = 30_000;

const isAlive = (bot: CompanionBot, entity: Entity) => bot.entities[entity.id] !== undefined;

/** Walk up to an animal, following it as it wanders. False when it could not be reached. */
async function approach(bot: CompanionBot, prey: Entity): Promise<boolean> {
    const started = Date.now();
    const giveUp = setInterval(() => {
        if (Date.now() - started > APPROACH_TIMEOUT_MS || !isAlive(bot, prey)) bot.pathfinder.stop();
    }, 1000);
    try {
        await skills.goToGoal(bot, new goals.GoalFollow(prey, HUNT_APPROACH));
    } catch {
        // Stopped, or no path: the distance check below decides.
    } finally {
        clearInterval(giveUp);
    }
    return isAlive(bot, prey) && prey.position.distanceTo(bot.entity.position) <= HUNT_APPROACH + 3;
}

/** Kill animals and pick up what they drop until `count` more of `item` are held, or none is left around. */
export async function hunt(bot: CompanionBot, mobs: readonly MobName[], item: ItemName, count: number): Promise<void> {
    const start = held(bot, item);
    const skipped = new Set<number>();
    let kills = 0;
    let failures = 0;
    while (held(bot, item) - start < count && !bot.interrupt_code && failures < MAX_HUNT_FAILURES) {
        const prey = nearestMob(bot, mobs, HUNT_RANGE, skipped);
        if (!prey) {
            skills.log(bot, `No ${mobs.join('/')} left nearby.`);
            break;
        }
        console.log(`[hunt] ${prey.name} at ${prey.position.floored()}, have ${held(bot, item) - start}/${count}`);
        let killed = false;
        try {
            if (await approach(bot, prey)) {
                // Kills the animal, then walks over its drops.
                await skills.attackEntity(bot, prey, true);
                killed = !isAlive(bot, prey);
            }
        } catch (err) {
            console.log(`[hunt] failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (bot.interrupt_code) break;
        if (killed) {
            kills++;
            failures = 0;
        } else {
            // Out of reach or it got away: try another one, and never spin on the same animal.
            skipped.add(prey.id);
            failures++;
        }
        await wait(250);
    }
    skills.log(bot, `Killed ${kills} animal(s), collected ${held(bot, item) - start} ${item}.`);
}

// ---- explore ---------------------------------------------------------------------

const HOP = 40;
const HOP_TIMEOUT_MS = 45_000;
/** After this long without exploring, the next search starts a fresh spiral from where the bot stands. */
const SPIRAL_RESET_MS = 120_000;

interface Spiral {
    origin: { x: number; z: number };
    hop: number;
    lastHopAt: number;
}

const spirals = new WeakMap<CompanionBot, Spiral>();

/** Cell of a square spiral: 0 -> (1,0), then counter-clockwise, outward. */
function spiralCell(index: number): { x: number; z: number } {
    let x = 0;
    let z = 0;
    let dx = 1;
    let dz = 0;
    let legLength = 1;
    let walked = 0;
    let legsDone = 0;
    for (let i = 0; i <= index; i++) {
        x += dx;
        z += dz;
        if (++walked === legLength) {
            walked = 0;
            [dx, dz] = [-dz, dx];
            if (++legsDone % 2 === 0) legLength++;
        }
    }
    return { x, z };
}

function isUnderground(bot: CompanionBot): boolean {
    let solid = 0;
    for (let dy = 2; dy <= 24; dy++) {
        const block = bot.blockAt(bot.entity.position.offset(0, dy, 0));
        if (!block || block.boundingBox !== 'block') continue;
        if (block.name.endsWith('_leaves') || block.name.endsWith('_log')) continue;
        if (++solid >= 3) return true;
    }
    return false;
}

const MAX_WATER_SKIPS = 8;

/** True when the ground at this spot is water, as far as the loaded world tells. */
function isWater(bot: CompanionBot, spot: { x: number; z: number }): boolean {
    const top = Math.floor(bot.entity.position.y) + 24;
    for (let y = top; y > top - 64; y--) {
        const block = bot.blockAt(new Vec3Class(Math.floor(spot.x), y, Math.floor(spot.z)));
        if (!block) return false; // not loaded: no reason to rule it out
        if (block.name === 'water' || block.name === 'seagrass' || block.name === 'kelp') return true;
        if (block.boundingBox === 'block' && !block.name.endsWith('_leaves')) return false;
    }
    return false;
}

/** One hop of an outward spiral, cut short as soon as one of the blocks or animals is in range. */
export async function explore(bot: CompanionBot, searchFor: readonly string[], kind: 'blocks' | 'mobs'): Promise<void> {
    const found = () =>
        kind === 'mobs'
            ? nearestMob(bot, searchFor, HUNT_RANGE)?.name
            : searchFor.find(block => blockInRange(bot, block, SCAN_RANGE));
    if (isUnderground(bot)) {
        await skills.goToSurface(bot);
        if (bot.interrupt_code || found()) return;
    }

    const here = bot.entity.position;
    let spiral = spirals.get(bot);
    if (!spiral || Date.now() - spiral.lastHopAt > SPIRAL_RESET_MS) {
        spiral = { origin: { x: here.x, z: here.z }, hop: 0, lastHopAt: 0 };
        spirals.set(bot, spiral);
    }
    // Nothing to find out at sea: skip the hops that would end in water.
    let target = { x: here.x, z: here.z };
    for (let tries = 0; tries < MAX_WATER_SKIPS; tries++) {
        const cell = spiralCell(spiral.hop++);
        target = { x: spiral.origin.x + cell.x * HOP, z: spiral.origin.z + cell.z * HOP };
        if (!isWater(bot, target)) break;
        console.log(`[explore] x:${Math.round(target.x)} z:${Math.round(target.z)} is water, skipped`);
    }
    spiral.lastHopAt = Date.now();

    let sighted: string | undefined;
    const started = Date.now();
    const watcher = setInterval(() => {
        sighted = found();
        if (sighted || Date.now() - started > HOP_TIMEOUT_MS) bot.pathfinder.stop();
    }, 1000);
    try {
        // Looking around leaves no trace: no block broken, none placed to bridge or climb, and no swimming across.
        const movements = new pathfinder.Movements(bot);
        movements.canDig = false;
        movements.allow1by1towers = false;
        movements.scafoldingBlocks = [];
        // In the library, missing from its type declarations.
        (movements as unknown as { liquidCost: number }).liquidCost = 20;
        bot.pathfinder.setMovements(movements);
        await bot.pathfinder.goto(new goals.GoalXZ(target.x, target.z));
    } catch {
        // The pathfinder rejects when stopped or when there is no way: the next hop goes elsewhere.
    } finally {
        clearInterval(watcher);
    }
    sighted ??= found();
    skills.log(bot, sighted ? `Explored and found ${sighted}.` : `Explored to x:${Math.round(bot.entity.position.x)} z:${Math.round(bot.entity.position.z)}, nothing found yet.`);
}

// ---- guard / stay -----------------------------------------------------------------

const GUARD_RADIUS = 8;
const GUARD_FOLLOW_DISTANCE = 3;

/** Follow a player and kill hostile mobs that come close to them. Runs until interrupted. */
export async function guard(bot: CompanionBot, player: string): Promise<FailureCode | undefined> {
    if (!bot.players[player]?.entity) {
        skills.log(bot, `Could not find ${player}.`);
        return 'player_not_found';
    }
    skills.log(bot, `Guarding ${player}.`);
    while (!bot.interrupt_code) {
        const target = bot.players[player]?.entity;
        if (!target) {
            // Out of sight: stand by until the player comes back.
            bot.pathfinder.setGoal(null);
            await wait(1000);
            continue;
        }
        const threat = world.getNearestEntityWhere(
            bot,
            (entity: any) =>
                isHostile(entity) &&
                (entity.position.distanceTo(target.position) <= GUARD_RADIUS ||
                    entity.position.distanceTo(bot.entity.position) <= GUARD_RADIUS),
            GUARD_RADIUS * 3,
        );
        if (threat) {
            bot.pathfinder.setGoal(null);
            await skills.attackEntity(bot, threat, true);
            continue;
        }
        bot.pathfinder.setMovements(new pathfinder.Movements(bot));
        bot.pathfinder.setGoal(new goals.GoalFollow(target, GUARD_FOLLOW_DISTANCE), true);
        await wait(500);
    }
    bot.pathfinder.setGoal(null);
    return undefined;
}

/** Hold position until interrupted. Reflexes stay on: a bot that stays still defends itself. */
export async function stay(bot: CompanionBot): Promise<void> {
    while (!bot.interrupt_code) await wait(500);
}

// ---- store ------------------------------------------------------------------------

/** Put up to `count` of an item into nearby containers, moving on to the next one when one is full. */
export async function store(bot: CompanionBot, item: ItemName, count: number): Promise<FailureCode | undefined> {
    const containers = containersInRange(bot);
    if (containers.length === 0) {
        skills.log(bot, 'Could not find a chest nearby.');
        return 'no_chest';
    }
    let left = count;
    let stored = 0;
    for (const position of containers) {
        if (left <= 0 || bot.interrupt_code) break;
        const block = bot.blockAt(position);
        if (!block) continue;
        await skills.goToPosition(bot, position.x, position.y, position.z, 2);
        if (bot.interrupt_code) break;
        const container = await bot.openContainer(block);
        try {
            for (const stack of bot.inventory.items().filter(s => s.name === item)) {
                if (left <= 0) break;
                const amount = Math.min(stack.count, left);
                try {
                    await container.deposit(stack.type, null, amount);
                } catch {
                    break; // no room left in this container
                }
                left -= amount;
                stored += amount;
            }
        } finally {
            container.close();
        }
    }
    if (stored === 0 && !bot.interrupt_code) {
        skills.log(bot, `No room for ${item} in the nearby chests.`);
        return 'chest_full';
    }
    skills.log(bot, `Stored ${stored} ${item}.`);
    return undefined;
}

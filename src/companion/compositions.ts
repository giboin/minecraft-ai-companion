// Compositions: bricks strung together into the gestures the engine asks for (mine a vein,
// hunt, dig a gallery, explore, build a list of cells, guard). A composition walks to its
// target, picks the tool, tries again, and knows when to stop: everything a brick does not do.
//
// The newer ones are written with the bricks of ./bricks. The older ones still lean on the
// skill library Mindcraft came with (path-finding with door opening, the block-collecting
// plugin, its combat loop); they follow its conventions: stop as soon as
// `bot.interrupt_code` is set, and report through `skills.log`.
import type { Block } from 'prismarine-block';
import type { Entity } from 'prismarine-entity';
import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import * as skills from '../agent/library/skills.js';
import * as world from '../agent/library/world.js';
import { isHostile, mustCollectManually } from '../utils/mcdata.js';
import type { PlannedCell } from './shapes.ts';
import * as bricks from './bricks/index.ts';
import type { BrickBot } from './bricks/types.ts';
import type { BlockName, FailureCode, ItemName, MobName, Position } from './types.ts';

export type CompanionBot = BrickBot;

const { goals } = pathfinder;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const SCAN_RANGE = 64;
export const STATION_RANGE = 16;
export const CHEST_RANGE = 32;
const CONTAINERS: readonly BlockName[] = ['chest', 'barrel', 'trapped_chest'];

/** A block buried in rock is only known of when it is this close: nobody sees ore through fifty blocks of stone. */
const BURIED_SIGHT = 8;
const SIGHT_CANDIDATES = 32;

/** Nearest block of a kind that the bot can be said to see: one with a face in the open, or one right next to it. */
export function nearestInSight(bot: CompanionBot, block: BlockName, range: number): Vec3 | undefined {
    const id = bot.registry.blocksByName[block]?.id;
    if (id === undefined) return undefined;
    const here = bot.entity.position;
    return bot
        .findBlocks({ matching: id, maxDistance: range, count: SIGHT_CANDIDATES })
        .find(position => inSight(bot, position, here) && safeToMine(bot, position));
}

/** How many levels above or below the bot an exposed block still counts as seen: not the bottom of a cave sixty blocks down. */
const SIGHT_HEIGHT = 10;

function inSight(bot: CompanionBot, position: Vec3, here: Vec3): boolean {
    if (position.distanceTo(here) <= BURIED_SIGHT) return true;
    return Math.abs(position.y - here.y) <= SIGHT_HEIGHT && isExposed(bot, position);
}

const miningMovements = new WeakMap<CompanionBot, InstanceType<typeof pathfinder.Movements>>();

/** Movement rules for going after a block: no flood, and water is a last resort. */
function movementsForMining(bot: CompanionBot): InstanceType<typeof pathfinder.Movements> {
    let movements = miningMovements.get(bot);
    if (!movements) {
        movements = new pathfinder.Movements(bot);
        movements.dontMineUnderFallingBlock = false;
        movements.dontCreateFlow = true;
        // In the library, missing from its type declarations.
        (movements as unknown as { liquidCost: number }).liquidCost = 20;
        miningMovements.set(bot, movements);
    }
    return movements;
}

/** False for a block whose breaking would let water or lava in. What the bot sees and what it mines must agree on this. */
function safeToMine(bot: CompanionBot, position: Vec3): boolean {
    const block = bot.blockAt(position);
    const movements = movementsForMining(bot);
    // The pathfinder types this parameter as its own enriched block; a plain block is what it reads.
    return block !== null && movements.safeToBreak(block as unknown as Parameters<typeof movements.safeToBreak>[0]);
}

export function blockInRange(bot: CompanionBot, block: BlockName, range: number): boolean {
    return nearestInSight(bot, block, range) !== undefined;
}

export function containersInRange(bot: CompanionBot) {
    const ids = CONTAINERS.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    return bot.findBlocks({ matching: ids, maxDistance: CHEST_RANGE, count: 8 });
}

// ---- mine ------------------------------------------------------------------------

const MINE_CANDIDATES = 128;
const MAX_PICKING_ROUNDS = 12;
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
    // Open to the air, that is: a block showing at the bottom of a pool is not within reach.
    return faces.some(([dx, dy, dz]) => {
        const beside = bot.blockAt(position.offset(dx, dy, dz));
        return beside !== null && beside.boundingBox === 'empty' && beside.name !== 'water' && beside.name !== 'lava';
    });
}

/**
 * Break blocks until `count` more of `item` are held. It stops on the inventory, not on a
 * number of blocks: whatever is picked up on the way (digging down to stone) counts.
 */
export async function mine(bot: CompanionBot, blocks: readonly BlockName[], item: ItemName, count: number): Promise<void> {
    const first = blocks[0];
    if (first !== undefined && mustCollectManually(first)) {
        // Crops, torches and the like need the hand-picking of the original skill. What they give
        // may be a matter of luck (seeds from grass): keep picking until there is enough.
        const before = held(bot, item);
        for (let round = 0; round < MAX_PICKING_ROUNDS && held(bot, item) - before < count && !bot.interrupt_code; round++) {
            if (!(await skills.collectBlock(bot, [...blocks], Math.max(4, count)))) break;
        }
        return;
    }
    const ids = blocks.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    // Digging the floor under the bot is ruled out for all movements, see utils/mcdata.js.
    const movements = movementsForMining(bot);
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
            // No boring a shaft towards something far below: what is out of sight is looked for properly.
            if (!inSight(bot, position, here) || !safeToMine(bot, position)) continue;
            const block = bot.blockAt(position);
            if (!block) continue;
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
        if (held(bot, cell.with ?? cell.block) === 0) {
            skills.log(bot, `Out of ${cell.with ?? cell.block}.`);
            break;
        }
        if (cell.with !== undefined) {
            // Put down with an item of another name (seeds for wheat): the brick does it, once within reach.
            await bricks.goTo(bot, { cell, within: 3 });
            if (present && present.name !== 'air' && present.boundingBox === 'empty' && !isLiquid(present)) await bricks.breakBlock(bot, cell);
            if ((await bricks.placeBlock(bot, cell.with, cell)).ok) placed++;
            continue;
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
/** Having moved less than this, a hop went nowhere. */
const STUCK_DISTANCE = 4;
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

const CLIMB_STEPS = 8;

/**
 * A staircase up, dug with bare hands: nothing drops, and rock takes its time, but any
 * block gives way in the end. One call climbs a few steps.
 */
async function climbOut(bot: CompanionBot): Promise<void> {
    const dx = -Math.sin(bot.entity.yaw);
    const dz = -Math.cos(bot.entity.yaw);
    let forward = Math.abs(dx) > Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) || 1 };
    const open = async (cell: Position): Promise<boolean> => {
        const position = new Vec3Class(cell.x, cell.y, cell.z);
        const block = bot.blockAt(position);
        if (!block || block.boundingBox !== 'block') return true;
        if (NEIGHBOURS.some(([x, y, z]) => isLiquid(bot.blockAt(position.offset(x, y, z))))) return false;
        try {
            await bot.dig(block, true);
            return true;
        } catch {
            return false;
        }
    };
    let climbed = 0;
    for (let step = 0; step < CLIMB_STEPS && isUnderground(bot) && !bot.interrupt_code; step++) {
        const { x, y, z } = bot.entity.position;
        const here = { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) };
        const target = { x: here.x + forward.x, y: here.y + 1, z: here.z + forward.z };
        // Room to jump, then the step itself: head first, feet last.
        const cells = [{ ...here, y: here.y + 2 }, { ...target, y: target.y + 1 }, target];
        let clear = true;
        for (const cell of cells) clear &&= await open(cell);
        if (!clear) {
            // Water or lava that way: turn and try again.
            forward = { x: -forward.z, z: forward.x };
            continue;
        }
        try {
            await skills.goToPosition(bot, target.x, target.y, target.z, 0);
            climbed++;
        } catch {
            break;
        }
    }
    skills.log(bot, `Climbed ${climbed} step(s) by hand.`);
}

/** One hop of an outward spiral, cut short as soon as one of the blocks or animals is in range. */
export async function explore(bot: CompanionBot, searchFor: readonly string[], kind: 'blocks' | 'mobs'): Promise<void> {
    const found = () =>
        kind === 'mobs'
            ? nearestMob(bot, searchFor, HUNT_RANGE)?.name
            : searchFor.find(block => blockInRange(bot, block, SCAN_RANGE));
    if (isUnderground(bot)) {
        // With no pickaxe left the way up is dug by hand: slow, but it beats staying down there.
        if (bot.inventory.items().some(stack => stack.name.endsWith('_pickaxe'))) await skills.goToSurface(bot);
        else await climbOut(bot);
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
    const from = bot.entity.position.clone();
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
    }
    // Hemmed in (down the pit it has just mined, say): this once, dig or build the way out.
    const stuck = bot.entity.position.distanceTo(from) < STUCK_DISTANCE;
    if (stuck && !sighted && !bot.interrupt_code && Date.now() - started < HOP_TIMEOUT_MS) {
        try {
            await skills.goToGoal(bot, new goals.GoalXZ(target.x, target.z));
        } catch {
            // Stopped by the watcher, or truly no way.
        }
    }
    clearInterval(watcher);
    sighted ??= found();
    skills.log(bot, sighted ? `Explored and found ${sighted}.` : `Explored to x:${Math.round(bot.entity.position.x)} z:${Math.round(bot.entity.position.z)}, nothing found yet.`);
}

/** True when nothing solid stands between the bot's eyes and a point (a mob's feet, raised to its middle). */
export function inLineOfSight(bot: CompanionBot, target: Vec3): boolean {
    const from = bot.entity.position.offset(0, 1.6, 0);
    const to = target.offset(0, 1, 0);
    const distance = from.distanceTo(to);
    const steps = Math.ceil(distance * 2);
    for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const point = new Vec3Class(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t);
        if (bot.blockAt(point)?.boundingBox === 'block') return false;
    }
    return true;
}

// ---- using what is in hand: bricks 4, 7 and 9, with the walk that brings them within reach ----

const at3 = (cell: Position) => new Vec3Class(cell.x, cell.y, cell.z);

/** Use an item on a block: the one in a cell, or the nearest in sight among some kinds. */
export async function useOnBlock(bot: CompanionBot, tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }): Promise<void> {
    let cell: Position | undefined;
    if ('at' in target) cell = target.at;
    else cell = target.kinds.map(kind => nearestInSight(bot, kind, SCAN_RANGE)).find(found => found !== undefined);
    if (!cell) {
        skills.log(bot, 'Nothing in sight to use it on.');
        return;
    }
    const walked = await bricks.goTo(bot, { cell, within: 3 });
    if (!walked.ok && bot.interrupt_code) return;
    // What grows on a block is in the way of working it: grass on the earth to till.
    const above = bot.blockAt(at3(cell).offset(0, 1, 0));
    if (above && above.name !== 'air' && above.boundingBox === 'empty' && !isLiquid(above)) await bricks.breakBlock(bot, { ...cell, y: cell.y + 1 });
    const used = await bricks.useOnBlock(bot, tool, cell);
    // Water takes a moment to spread and do its work.
    await bricks.wait(bot, tool.endsWith('bucket') ? 1500 : 250);
    skills.log(bot, used.ok ? `Used ${tool} on ${bot.blockAt(at3(cell))?.name ?? 'it'}.` : `Could not use ${tool}: ${used.why} ${used.detail}`);
}

/** Use an item on the creatures of a kind around, one after the other, until `count` more of `item` is held. */
export async function useOnEntity(bot: CompanionBot, tool: ItemName, kind: MobName, item: ItemName, count: number): Promise<void> {
    const start = held(bot, item);
    const tried = new Set<number>();
    while (held(bot, item) - start < count && !bot.interrupt_code) {
        const target = nearestMob(bot, [kind], HUNT_RANGE, tried);
        if (!target) break;
        tried.add(target.id);
        const walked = await bricks.goTo(bot, { entity: target, within: 2 });
        if (!walked.ok) continue;
        const used = await bricks.useOnEntity(bot, tool, target);
        if (!used.ok) continue;
        // What it gave fell on the ground.
        await bricks.wait(bot, 600);
        for (let picked = await bricks.pickUp(bot, 6); picked.ok; picked = await bricks.pickUp(bot, 6));
    }
    skills.log(bot, `Used ${tool} on ${tried.size} ${kind}, got ${held(bot, item) - start} ${item}.`);
}

/** Eat or drink one of an item, wherever it is kept. */
export async function consume(bot: CompanionBot, item: ItemName): Promise<void> {
    const taken = await bricks.hold(bot, item);
    const eaten = taken.ok ? await bricks.useItem(bot, 'eat') : taken;
    skills.log(bot, eaten.ok ? `Ate ${item}.` : `Could not eat ${item}: ${eaten.why} ${eaten.detail}`);
}

// ---- surface ---------------------------------------------------------------------

const SWIM_UP_MS = 6000;
const AIR_SEARCH = 12;

/** Get the head out of the water: swim up, and if there is a ceiling, make for the nearest pocket of air. */
export async function surface(bot: CompanionBot): Promise<void> {
    const headUnderWater = () => bot.blockAt(bot.entity.position.offset(0, 1.6, 0))?.name === 'water';
    bot.pathfinder.stop();
    bot.setControlState('jump', true);
    try {
        const started = Date.now();
        while (headUnderWater() && Date.now() - started < SWIM_UP_MS && !bot.interrupt_code) await wait(100);
    } finally {
        bot.setControlState('jump', false);
    }
    if (!headUnderWater() || bot.interrupt_code) {
        skills.log(bot, 'Out of the water.');
        return;
    }
    const air = ['air', 'cave_air'].flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    // Air with air above it: room for the whole body.
    const pocket = bot
        .findBlocks({ matching: air, maxDistance: AIR_SEARCH, count: 64 })
        .find(position => air.includes(bot.blockAt(position.offset(0, 1, 0))?.type ?? -1));
    if (!pocket) {
        skills.log(bot, 'No air within reach.');
        return;
    }
    try {
        await skills.goToPosition(bot, pocket.x, pocket.y, pocket.z, 1);
    } catch {
        // The breath counter decides whether to try again.
    }
}

// ---- tunnel ----------------------------------------------------------------------

const TUNNEL_LEG = 16;
const TUNNEL_SIDE = 3;
/** How far from the gallery an ore is noticed. */
const TUNNEL_SIGHT = 5;
const DESCENT_STEPS = 8;
/** Close enough to the wanted level to stop going down. */
const LEVEL_SLACK = 8;
const STAIR_HEADROOM = 3;
/** Below this light level monsters spawn. */
const DARK = 8;
const MIN_TORCH_SPACING = 3;

interface Gallery {
    forward: { x: number; z: number };
    legs: number;
    lastAt: number;
    /** Cells dug since the last torch. */
    sinceTorch: number;
}

const galleries = new WeakMap<CompanionBot, Gallery>();

/**
 * Look for ore the way a miner does. Above the level where it is found, go down a
 * staircase; once there, dig a gallery two blocks high, in long legs three blocks apart.
 * One call does a stretch of it and returns as soon as one of the blocks is close by.
 */
export async function tunnel(bot: CompanionBot, searchFor: readonly BlockName[], level: number): Promise<FailureCode | undefined> {
    const ids = searchFor.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    const found = () => bot.findBlocks({ matching: ids, maxDistance: TUNNEL_SIGHT, count: 1 })[0];
    const feet = () => {
        const { x, y, z } = bot.entity.position;
        return { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) };
    };
    let gallery = galleries.get(bot);
    if (!gallery || Date.now() - gallery.lastAt > SPIRAL_RESET_MS) {
        const dx = -Math.sin(bot.entity.yaw);
        const dz = -Math.cos(bot.entity.yaw);
        const forward = Math.abs(dx) > Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) || 1 };
        gallery = { forward, legs: 0, lastAt: 0, sinceTorch: MIN_TORCH_SPACING };
        galleries.set(bot, gallery);
    }
    gallery.lastAt = Date.now();
    const right = { x: -gallery.forward.z, z: gallery.forward.x };

    /** Open a cell (with this much room above it) and step into it. False when the stretch has to stop. */
    const advance = async (target: Position, headroom: number): Promise<boolean> => {
        const cells: PlannedCell[] = [];
        for (let dy = headroom; dy >= 0; dy--) cells.push({ ...target, y: target.y + dy, block: 'air' });
        if ((await build(bot, cells)) === 'hazard') {
            // Water or lava behind the wall: leave it alone and carry on in another direction.
            gallery.forward = right;
            return false;
        }
        if (cells.some(cell => isDiggable(bot, cell))) {
            skills.log(bot, 'Could not dig the way through.');
            return false;
        }
        try {
            await skills.goToPosition(bot, target.x, target.y, target.z, 0);
        } catch {
            return false;
        }
        // The next cell is counted from this one: be standing in it, not still on the way down.
        for (let tries = 0; tries < 20 && !bot.interrupt_code; tries++) {
            const now = feet();
            if (bot.entity.onGround && now.x === target.x && now.y === target.y && now.z === target.z) break;
            await wait(100);
        }
        const now = feet();
        if (bot.interrupt_code || now.x !== target.x || now.y !== target.y || now.z !== target.z) return false;
        // A torch whenever it gets dark, as long as there are some: a dark gallery fills with monsters.
        const here = bot.blockAt(bot.entity.position.offset(0, 0.5, 0));
        const dark = here !== null && Math.max(here.light, here.skyLight) < DARK;
        if (++gallery.sinceTorch >= MIN_TORCH_SPACING && dark && held(bot, 'torch') > 0) {
            try {
                if (await skills.placeBlock(bot, 'torch', target.x, target.y, target.z, 'bottom')) gallery.sinceTorch = 0;
            } catch {
                // No wall or floor to hold it here: the next cell will do.
            }
        }
        return true;
    };
    const report = (what: string): undefined => {
        const spotted = found();
        skills.log(bot, spotted ? `Found ${bot.blockAt(spotted)?.name} after ${what}.` : `${what}, nothing found yet (y:${feet().y}).`);
        return undefined;
    };

    if (found()) return report('looking around');
    const start = feet();
    if (start.y > level + LEVEL_SLACK) {
        // One block forward and one block down per step, counted from where the stretch starts.
        const steps = Math.min(DESCENT_STEPS, start.y - level);
        for (let step = 1; step <= steps; step++) {
            const target = { x: start.x + gallery.forward.x * step, y: start.y - step, z: start.z + gallery.forward.z * step };
            if (!(await advance(target, STAIR_HEADROOM)) || found()) break;
        }
        return report('Went down a staircase');
    }
    // A long leg one way, three blocks to the side, and the next call comes back the other way.
    const along = gallery.legs % 2 === 0 ? gallery.forward : { x: -gallery.forward.x, z: -gallery.forward.z };
    gallery.legs++;
    let at = start;
    for (const [dir, length] of [[along, TUNNEL_LEG], [right, TUNNEL_SIDE]] as const) {
        for (let i = 0; i < length; i++) {
            at = { x: at.x + dir.x, y: at.y, z: at.z + dir.z };
            if (!(await advance(at, 1)) || found()) return report('Dug a gallery');
        }
    }
    return report('Dug a gallery');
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

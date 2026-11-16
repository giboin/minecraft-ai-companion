import type { Block } from 'prismarine-block';
import type { Vec3 } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import { type Crop, cropKind, type Stage, stageOf } from '../crops.ts';
import type { BrickBot } from '../bricks/types.ts';
import type { BlockName, ItemName } from '../types.ts';

export type CompanionBot = BrickBot;

export const { goals } = pathfinder;
export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const SCAN_RANGE = 64;
export const STATION_RANGE = 16;
export const CHEST_RANGE = 32;
const CONTAINERS: readonly BlockName[] = ['chest', 'barrel', 'trapped_chest'];

/** A block buried in rock is only known of when it is this close: nobody sees ore through fifty blocks of stone. */
const BURIED_SIGHT = 8;
const SIGHT_CANDIDATES = 32;

/** How old the crop in a cell is, as the game counts it; null when it has no age. */
function ageAt(bot: CompanionBot, position: Vec3): number | null {
    const age = bot.blockAt(position)?.getProperties().age;
    return typeof age === 'number' ? age : typeof age === 'string' ? Number(age) : null;
}

/** A field is many plants of the same block: enough of them are looked at to find the ripe ones among them. */
const FIELD_CANDIDATES = 512;

/** The plants of a crop that are at a given stage, nearest first. */
export function cropsAt(bot: CompanionBot, crop: Crop, stage: Stage, range: number): Vec3[] {
    const id = bot.registry.blocksByName[crop.block]?.id;
    if (id === undefined) return [];
    return bot
        .findBlocks({ matching: id, maxDistance: range, count: FIELD_CANDIDATES })
        .filter(position => stageOf(crop, { age: ageAt(bot, position), onItsOwnKind: bot.blockAt(position.offset(0, -1, 0))?.name === crop.block }) === stage);
}

/** Nearest block of a kind that the bot can be said to see: one with a face in the open, or one right next to it. */
export function nearestInSight(bot: CompanionBot, block: BlockName, range: number): Vec3 | undefined {
    // A crop at a given stage ("wheat:ripe"): the same block, told apart by its age.
    const staged = cropKind(block);
    if (staged) return cropsAt(bot, staged.crop, staged.stage, range)[0];
    const id = bot.registry.blocksByName[block]?.id;
    if (id === undefined) return undefined;
    const here = bot.entity.position;
    return bot
        .findBlocks({ matching: id, maxDistance: range, count: SIGHT_CANDIDATES })
        .find(position => inSight(bot, position, here) && safeToMine(bot, position));
}

/** How many levels above or below the bot an exposed block still counts as seen: not the bottom of a cave sixty blocks down. */
const SIGHT_HEIGHT = 10;

export function inSight(bot: CompanionBot, position: Vec3, here: Vec3): boolean {
    if (position.distanceTo(here) <= BURIED_SIGHT) return true;
    return Math.abs(position.y - here.y) <= SIGHT_HEIGHT && isExposed(bot, position);
}

const miningMovements = new WeakMap<CompanionBot, InstanceType<typeof pathfinder.Movements>>();

/** Movement rules for going after a block: no flood, and water is a last resort. */
export function movementsForMining(bot: CompanionBot): InstanceType<typeof pathfinder.Movements> {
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
export function safeToMine(bot: CompanionBot, position: Vec3): boolean {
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

export function held(bot: CompanionBot, item: ItemName): number {
    return bot.inventory.items().reduce((sum, stack) => sum + (stack.name === item ? stack.count : 0), 0);
}

/** True when a face of the block touches something walkable-through: it can be reached without tunnelling. */
export function isExposed(bot: CompanionBot, position: Vec3): boolean {
    const faces: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    // Open to the air, that is: a block showing at the bottom of a pool is not within reach.
    return faces.some(([dx, dy, dz]) => {
        const beside = bot.blockAt(position.offset(dx, dy, dz));
        return beside !== null && beside.boundingBox === 'empty' && beside.name !== 'water' && beside.name !== 'lava';
    });
}

export const NEIGHBOURS: readonly (readonly [number, number, number])[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
export const isLiquid = (block: Block | null) => block?.name === 'water' || block?.name === 'lava';

import type { Block } from 'prismarine-block';
import { Vec3 as Vec3Class, type Vec3 } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import { type Crop, cropKind, type Stage, stageOf } from '../crops.ts';
import type { BrickBot } from '../bricks/types.ts';
import type { BlockName, ItemName } from '../types.ts';

export type CompanionBot = BrickBot;

export const { goals } = pathfinder;
export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const SCAN_RANGE = 64;
/** How far the crafting and smelting gestures look for their table or furnace (`craftingTableRange` in skills.js): perception asks with the same range. */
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

/** How long a block the bot could not get to stays out of its sight. */
const UNREACHABLE_FOR_MS = 5 * 60_000;
const unreachable = new WeakMap<CompanionBot, Map<string, number>>();

/**
 * A block the bot set out for and could not get to: for a while, it is no longer one it sees. The
 * gestures that pick a block and the perception the planner works from both look through
 * `nearestInSight`, so the next plan and the next gesture go after another one, or look further
 * off, instead of walking at the same one again.
 */
export function markUnreachable(bot: CompanionBot, position: { x: number; y: number; z: number }): void {
    let marks = unreachable.get(bot);
    if (!marks) unreachable.set(bot, (marks = new Map()));
    marks.set(`${Math.floor(position.x)},${Math.floor(position.y)},${Math.floor(position.z)}`, Date.now() + UNREACHABLE_FOR_MS);
}

export function isUnreachable(bot: CompanionBot, position: { x: number; y: number; z: number }): boolean {
    const until = unreachable.get(bot)?.get(`${Math.floor(position.x)},${Math.floor(position.y)},${Math.floor(position.z)}`);
    return until !== undefined && until > Date.now();
}

/** Nearest block of a kind that the bot can be said to see: one with a face in the open, or one right next to it, and not one it failed to get to lately. */
export function nearestInSight(bot: CompanionBot, block: BlockName, range: number): Vec3 | undefined {
    return nearestOfEach(bot, [block], range).get(block);
}

/** Sections of the world, as the chunk columns hold them: what is read off one without making a block of it. */
interface Section {
    readonly palette?: readonly number[];
    readonly data: { get(index: number): number };
}

/**
 * The nearest block of each kind that the bot can be said to see (see `nearestInSight`), in one
 * sweep of the area: the sections nearest first, each one only gone through when its palette
 * holds a kind still looked for, and a kind settled once no section left can hold a nearer one.
 * Asking kind after kind swept the whole area each time, some eighty milliseconds a kind: dozens
 * of kinds held the process up for seconds, and the game dropped the bot.
 */
export function nearestOfEach(bot: CompanionBot, kinds: readonly BlockName[], range: number): Map<BlockName, Vec3> {
    const found = new Map<BlockName, Vec3>();
    const plain: BlockName[] = [];
    for (const kind of kinds) {
        // A crop at a given stage ("wheat:ripe"): the same block, told apart by its age.
        const staged = cropKind(kind);
        if (!staged) plain.push(kind);
        else {
            const crop = cropsAt(bot, staged.crop, staged.stage, range)[0];
            if (crop) found.set(kind, crop);
        }
    }
    const byType = new Map<number, BlockName>();
    for (const kind of plain) {
        const id = bot.registry.blocksByName[kind]?.id;
        if (id !== undefined) byType.set(id, kind);
    }
    if (byType.size === 0) return found;

    const here = bot.entity.position;
    const point = here.floored();
    // In the game state since 1.18, missing from its type declarations.
    const game = bot.game as unknown as { minY: number; height: number };
    const minY = game.minY;
    const sectionsHigh = game.height >> 4;
    const best = new Map<BlockName, { at: Vec3; distance: number; tried: number }>();
    const open = new Set(byType.values());
    // Every section within range, nearest first by the nearest of its blocks.
    const sections: { cx: number; sy: number; cz: number; near: number }[] = [];
    const span = Math.ceil(range / 16);
    const gap = (value: number, low: number) => Math.max(low - value, 0, value - (low + 15));
    for (let cx = (point.x >> 4) - span; cx <= (point.x >> 4) + span; cx++) {
        for (let cz = (point.z >> 4) - span; cz <= (point.z >> 4) + span; cz++) {
            for (let sy = 0; sy < sectionsHigh; sy++) {
                const near = Math.hypot(gap(point.x, cx * 16), gap(point.y, sy * 16 + minY), gap(point.z, cz * 16));
                if (near <= range) sections.push({ cx, sy, cz, near });
            }
        }
    }
    sections.sort((a, b) => a.near - b.near);

    const position = new Vec3Class(0, 0, 0);
    for (const { cx, sy, cz, near } of sections) {
        // Nothing further off can beat what is held, or enough near ones were looked at already.
        for (const kind of open) {
            const held = best.get(kind);
            if (held && (held.distance <= near || held.tried >= SIGHT_CANDIDATES)) open.delete(kind);
        }
        if (open.size === 0) break;
        const column = bot.world.getColumn(cx, cz) as { sections?: (Section | null)[] } | null;
        const section = column?.sections?.[sy];
        if (!section) continue;
        if (section.palette && !section.palette.some(state => open.has(byType.get(bot.registry.blocksByStateId[state]?.id ?? -1) ?? ''))) continue;
        // The blocks of the kinds still looked for, nearest first: the ones looked at are the nearest ones.
        const candidates: { kind: BlockName; x: number; y: number; z: number; distance: number }[] = [];
        for (let index = 0; index < 4096; index++) {
            const kind = byType.get(bot.registry.blocksByStateId[section.data.get(index)]?.id ?? -1);
            if (kind === undefined || !open.has(kind)) continue;
            const x = cx * 16 + (index & 15);
            const y = sy * 16 + minY + (index >> 8);
            const z = cz * 16 + ((index >> 4) & 15);
            const distance = Math.hypot(x - point.x, y - point.y, z - point.z);
            if (distance <= range) candidates.push({ kind, x, y, z, distance });
        }
        candidates.sort((a, b) => a.distance - b.distance);
        for (const { kind, x, y, z, distance } of candidates) {
            const held = best.get(kind) ?? { at: position, distance: Infinity, tried: 0 };
            if (distance >= held.distance || held.tried >= SIGHT_CANDIDATES) continue;
            held.tried++;
            position.set(x, y, z);
            if (!isUnreachable(bot, position) && inSight(bot, position, here) && safeToMine(bot, position)) {
                held.at = position.clone();
                held.distance = distance;
            }
            best.set(kind, held);
        }
    }
    for (const [kind, held] of best) if (held.distance !== Infinity) found.set(kind, held.at);
    return found;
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

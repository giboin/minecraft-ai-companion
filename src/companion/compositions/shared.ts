import type { Block } from 'prismarine-block';
import type { Item } from 'prismarine-item';
import type { Entity } from 'prismarine-entity';
import { Vec3 as Vec3Class, type Vec3 } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import { type Crop, cropKind, footSide, ofPlant, type Stage, stageOf } from '../crops.ts';
import type { BrickBot } from '../bricks/types.ts';
import { rulesInForce } from '../bricks/hands.ts';
import { cutsWayBackAt, fieldWater, letsLiquidIn, stepBesideAt, sweepsWrongly as sweptWrongly } from '../bricks/rules.ts';
export { torchWall } from '../bricks/blocks.ts';
import { enchantmentsOf, kindOf } from '../bricks/items.ts';
import type { BlockName, ItemName, Position } from '../types.ts';

export type CompanionBot = BrickBot;

/** A number of a creature's metadata, by the name the game data gives it (health, the dragon's phase, a cloud's radius); undefined when not told. */
export function metadataOf(bot: CompanionBot, entity: Entity, name: string): number | undefined {
    const keys = (bot.registry.entitiesByName[entity.name ?? ''] as { metadataKeys?: readonly string[] } | undefined)?.metadataKeys;
    const index = keys?.indexOf(name) ?? -1;
    const value = index >= 0 ? (entity.metadata as unknown[] | undefined)?.[index] : undefined;
    return typeof value === 'number' ? value : undefined;
}

/** When each creature was last seen hurt, by bot: see `hurtSince`. */
const hurt = new WeakMap<object, Map<number, number>>();

/**
 * Whether a creature was seen hurt since `since` (ms, `Date.now()`), as a player sees the red flash of a blow or an arrow.
 * The game tells a client the health of a creature once, when it appears, and not as it changes: a hit shows only in
 * the hurt the server sends. The first call starts listening, so a caller asks once before what it waits on.
 */
export function hurtSince(bot: CompanionBot, entity: Entity, since: number): boolean {
    let seen = hurt.get(bot);
    if (!seen) {
        const fresh = new Map<number, number>();
        seen = fresh;
        hurt.set(bot, fresh);
        bot.on('entityHurt', (struck: Entity) => {
            fresh.set(struck.id, Date.now());
        });
    }
    return (seen.get(entity.id) ?? -Infinity) >= since;
}

/**
 * A boss's health as its bar shows it: `max` times what the bar holds, as a player reads it at the top of the screen. Its
 * metadata is no help (`hurtSince`). Undefined with no bar of that creature (too far for the game to show it).
 */
export function bossHealth(bot: CompanionBot, kind: string, max: number): number | undefined {
    const bars = ((bot as unknown as { bossBars?: readonly { title?: unknown; health?: number }[] }).bossBars ?? []);
    const bar = bars.find(one => JSON.stringify(one.title ?? '').includes(`entity.minecraft.${kind}"`));
    return bar?.health !== undefined ? bar.health * max : undefined;
}

export const { goals } = pathfinder;
export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** The world the bot is in. Older servers say "minecraft:overworld", newer ones "overworld": one spelling for both. */
export const dimensionOf = (bot: CompanionBot): string => String(bot.game?.dimension ?? 'overworld').replace(/^minecraft:/, '');

export const SCAN_RANGE = 64;
/** How far the crafting and smelting gestures look for their table or furnace (`craftingTableRange` in skills.js): perception asks with the same range. */
export const STATION_RANGE = 16;
export const CHEST_RANGE = 32;
const CONTAINERS: readonly BlockName[] = ['chest', 'barrel', 'trapped_chest', 'ender_chest'];

/** A block buried in rock is only known of when it is this close: nobody sees ore through fifty blocks of stone. */
const BURIED_SIGHT = 8;
/**
 * And only when it is no deeper (or higher) than this: further up or down it is a shaft, a dozen
 * blocks of sandstone broken by hand, or the bed of a lake dived to with breath held, to get
 * to one block of dirt. What is out of reach is looked for properly instead (explored, tunnelled).
 */
const BURIED_REACH = 3;
/** How high above a block water is looked for to tell it lies under a lake. */
const LAKE_DEPTH = 24;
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
    // A shoot is the plant too, under the name the game gives it while it is one.
    const ids = [crop.block, ...(crop.sprout ? [crop.sprout] : [])].flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    if (ids.length === 0) return [];
    return bot
        .findBlocks({ matching: ids, maxDistance: range, count: FIELD_CANDIDATES })
        // Not one the bot could not get to lately (on a cliff): the next plan goes for another, or for another way.
        .filter(position => !isUnreachable(bot, position))
        .filter(position => stageOf(crop, { age: ageAt(bot, position), onItsOwnKind: ofPlant(crop, bot.blockAt(position.offset(0, footSide(crop), 0))?.name), berries: String(bot.blockAt(position)?.getProperties().berries) === 'true' }) === stage);
}

/** The nearest plant of each crop at its stage ("wheat:ripe", "carrots:growing"), in one search of the world. */
function cropsOfEach(bot: CompanionBot, kinds: readonly BlockName[], range: number): Map<BlockName, Vec3> {
    const found = new Map<BlockName, Vec3>();
    const wanted = new Set(kinds);
    // The crop each block is, under its own name or as a shoot.
    const byId = new Map<number, Crop>();
    for (const kind of kinds) {
        const { crop } = cropKind(kind)!;
        for (const name of [crop.block, ...(crop.sprout ? [crop.sprout] : [])]) {
            const id = bot.registry.blocksByName[name]?.id;
            if (id !== undefined) byId.set(id, crop);
        }
    }
    if (byId.size === 0) return found;
    const crops = new Set(byId.values()).size;
    // Nearest first: the first of each kind and stage is the one kept.
    for (const position of bot.findBlocks({ matching: [...byId.keys()], maxDistance: range, count: FIELD_CANDIDATES * crops })) {
        if (found.size === wanted.size) break;
        const crop = byId.get(bot.blockAt(position)?.type ?? -1);
        if (!crop || isUnreachable(bot, position)) continue;
        const kind = `${crop.block}:${stageOf(crop, { age: ageAt(bot, position), onItsOwnKind: ofPlant(crop, bot.blockAt(position.offset(0, footSide(crop), 0))?.name), berries: String(bot.blockAt(position)?.getProperties().berries) === 'true' })}`;
        if (wanted.has(kind) && !found.has(kind)) found.set(kind, position);
    }
    return found;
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

/** The cells each bot poured water into, as "x,y,z": not to be filled from again unless they come back. */
const poured = new WeakMap<CompanionBot, Set<string>>();
export const pouredWater = (bot: CompanionBot): Set<string> => {
    let cells = poured.get(bot);
    if (!cells) poured.set(bot, (cells = new Set()));
    return cells;
};

/** Holds water that stays: a source, or a plant that stands in it for good (kelp). */
const stillWater = (bot: CompanionBot, cell: Position): boolean => {
    const block = bot.blockAt(new Vec3Class(cell.x, cell.y, cell.z));
    if (!block) return false;
    if (block.name === 'water') return Number(block.getProperties().level ?? 0) === 0;
    return block.name === 'kelp' || block.name === 'kelp_plant' || block.getProperties().waterlogged === true;
};

/** Does a source of water come back once taken: two sources beside it, and something that holds under it (the game's own rule). */
export function comesBack(bot: CompanionBot, cell: Position): boolean {
    const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => stillWater(bot, { x: cell.x + dx!, y: cell.y, z: cell.z + dz! })).length;
    const under = { ...cell, y: cell.y - 1 };
    return beside >= 2 && (bot.blockAt(new Vec3Class(under.x, under.y, under.z))?.boundingBox === 'block' || stillWater(bot, under));
}

/**
 * Water the bot keeps where it is: a source of a field, or one it poured itself, that would not come back once taken. Filled
 * from the very water it had just poured into a pond, the bot would pour it again, and take it back, for ever. Judged as the
 * water stands now, for the gestures and the plans alike: put out of sight for minutes instead, the first source of a channel
 * stayed hidden once a second one beside it made the middle one come back, and the plan walked off to the surface for water.
 */
export function keptWater(bot: CompanionBot, cell: Position): boolean {
    if (comesBack(bot, cell)) return false;
    return pouredWater(bot).has(`${cell.x},${cell.y},${cell.z}`) || fieldWater(bot as unknown as BrickBot, new Vec3Class(cell.x, cell.y, cell.z));
}

/** Nearest block of a kind that the bot can be said to see: one with a face in the open, or one right next to it, and not one it failed to get to lately. */
/** The suffix of a liquid kind that only its sources answer to: `water:source`. */
export const SOURCE = 'source';

/**
 * A kind as it is looked for to be worked: a liquid at its source (lava in the open, see
 * `nearestOfEach`). Running water fills no bucket,
 * and water poured on running lava makes stone, not obsidian.
 */
export const workable = (kind: BlockName): BlockName => (kind === 'water' || kind === 'lava' ? `${kind}:${SOURCE}` : kind);

/**
 * A source is worked from above, a bucket looking down into it: under a lid of stone it cannot be, nor deep in its pool (the
 * one on top is the one filled from). Water in a pocket of the rock had a bucket tried at each of its cells in turn.
 */
export function liddedSource(kind: string, over: { readonly name: string; readonly boundingBox: string } | null): boolean {
    return kind.endsWith(`:${SOURCE}`) && (over?.boundingBox === 'block' || over?.name === kind.split(':')[0]);
}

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
    const plain = kinds.filter(kind => !cropKind(kind));
    // A crop at a given stage ("wheat:ripe"): the same block, told apart by its age. All of them in one search: one each held
    // the process up for seconds, a plan wanting every crop the game has.
    const found = cropsOfEach(bot, kinds.filter(kind => cropKind(kind)), range);
    const byType = new Map<number, BlockName>();
    // A liquid's source alone ("water:source"): the one state of the block a bucket is filled from.
    const byState = new Map<number, BlockName>();
    for (const kind of plain) {
        const [name = kind, part] = kind.split(':');
        const block = bot.registry.blocksByName[name];
        if (!block) continue;
        if (part === SOURCE) byState.set(block.minStateId ?? block.defaultState ?? -1, kind);
        else byType.set(block.id, kind);
    }
    if (byType.size === 0 && byState.size === 0) return found;
    const kindOf = (state: number): BlockName | undefined => byState.get(state) ?? byType.get(bot.registry.blocksByStateId[state]?.id ?? -1);

    const here = bot.entity.position;
    const point = here.floored();
    // In the game state since 1.18, missing from its type declarations.
    const game = bot.game as unknown as { minY: number; height: number };
    const minY = game.minY;
    const sectionsHigh = game.height >> 4;
    const best = new Map<BlockName, { at: Vec3; distance: number; tried: number }>();
    const open = new Set([...byType.values(), ...byState.values()]);
    // Every section within range, nearest first by the nearest of its blocks.
    const sections: { cx: number; sy: number; cz: number; near: number }[] = [];
    const span = Math.ceil(range / 16);
    const gap = (value: number, low: number) => Math.max(low - value, 0, value - (low + 15));
    for (let cx = (point.x >> 4) - span; cx <= (point.x >> 4) + span; cx++) {
        for (let cz = (point.z >> 4) - span; cz <= (point.z >> 4) + span; cz++) {
            for (let sy = 0; sy < sectionsHigh; sy++) {
                // Nothing further up or down than that is ever in sight (inSight): reading those sections, on every
                // kind of block a plan may want, held the process up for seconds while a turn was checked.
                const rise = gap(point.y, sy * 16 + minY);
                if (rise > SIGHT_HEIGHT) continue;
                const near = Math.hypot(gap(point.x, cx * 16), rise, gap(point.z, cz * 16));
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
        if (section.palette && !section.palette.some(state => open.has(kindOf(state) ?? ''))) continue;
        // The blocks of the kinds still looked for, nearest first: the ones looked at are the nearest ones.
        const candidates: { kind: BlockName; x: number; y: number; z: number; distance: number }[] = [];
        for (let index = 0; index < 4096; index++) {
            const kind = kindOf(section.data.get(index));
            if (kind === undefined || !open.has(kind)) continue;
            const x = cx * 16 + (index & 15);
            const y = sy * 16 + minY + (index >> 8);
            if (Math.abs(y - point.y) > SIGHT_HEIGHT) continue;
            const z = cz * 16 + ((index >> 4) & 15);
            const distance = Math.hypot(x - point.x, y - point.y, z - point.z);
            if (distance <= range) candidates.push({ kind, x, y, z, distance });
        }
        candidates.sort((a, b) => a.distance - b.distance);
        for (const { kind, x, y, z, distance } of candidates) {
            const held = best.get(kind) ?? { at: position, distance: Infinity, tried: 0 };
            if (distance >= held.distance || held.tried >= SIGHT_CANDIDATES) continue;
            position.set(x, y, z);
            // Out of sight (buried in the rock further off) is no candidate at all: counted, those
            // used up the tries before the ore right beside the bot was looked at.
            if (!inSight(bot, position, here)) continue;
            held.tried++;
            // A liquid is not mined: what flows around it is no reason to pass it over.
            const liquid = kind === 'water' || kind === 'lava' || kind.endsWith(`:${SOURCE}`);
            const lidded = liddedSource(kind, bot.blockAt(position.offset(0, 1, 0)));
            // What drops nothing is never mined: it is sought to be seen or used (a trial spawner, a vault), and the rules that
            // keep it from being broken are no reason to pass it over. Judged on how it is mined, a trial spawner beside the bot
            // was never in sight, and neither were the chambers.
            const kept = bot.registry.blocksByName[kind.split(':')[0]!]?.drops?.length === 0;
            const ours = kind === workable('water') && keptWater(bot, position);
            if (!isUnreachable(bot, position) && !lidded && !ours && (liquid || kept || safeToMine(bot, position))) {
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

/** Water in the column above a block, up to the height of the bot (and no further than a lake is deep). */
function underWater(bot: CompanionBot, position: Vec3, here: Vec3): boolean {
    const top = Math.min(Math.floor(here.y), position.y + LAKE_DEPTH);
    for (let y = position.y + 1; y <= top; y++) if (bot.blockAt(position.offset(0, y - position.y, 0))?.name === 'water') return true;
    return false;
}

export function inSight(bot: CompanionBot, position: Vec3, here: Vec3): boolean {
    const height = Math.abs(position.y - here.y);
    // Down under a lake, in its bed or in a cave below it that shows through: a dive, breath held,
    // for what is dug out of the water and left behind in it. Clay, sand and gravel of a shallow bed stay in sight.
    if (height > BURIED_REACH && underWater(bot, position, here)) return false;
    if (position.distanceTo(here) <= BURIED_SIGHT && height <= BURIED_REACH) return true;
    return height <= SIGHT_HEIGHT && (isExposed(bot, position) || inShallows(bot, position));
}

/** Lies under no more than a few blocks of water with air above them: a bed that is waded to, not dived for. */
function inShallows(bot: CompanionBot, position: Vec3): boolean {
    for (let up = 1; up <= BURIED_REACH + 1; up++) {
        const above = bot.blockAt(position.offset(0, up, 0));
        if (above?.name === 'water') continue;
        return up > 1 && above !== null && above.boundingBox === 'empty';
    }
    return false;
}

const miningMovements = new WeakMap<CompanionBot, InstanceType<typeof pathfinder.Movements>>();

/**
 * Movement rules for going after a block: no flood. Water is swum at its true price, half the pace
 * of a walk: counted twenty times dearer, as it was when a swim was three times slower, working out
 * a way over a lake took longer than the swim, and anything came cheaper than the water.
 */
export function movementsForMining(bot: CompanionBot): InstanceType<typeof pathfinder.Movements> {
    let movements = miningMovements.get(bot);
    if (!movements) {
        movements = new pathfinder.Movements(bot);
        movements.dontMineUnderFallingBlock = false;
        movements.dontCreateFlow = true;
        // Told by the rules of caution, as the path-finder's own are: what they would refuse to break is no block to mine for.
        for (const rule of rulesInForce()) rule.movements?.(bot, movements);
        miningMovements.set(bot, movements);
    }
    return movements;
}

/**
 * False for a block whose breaking would let a liquid in, in the words of the `flood` rule itself
 * (`letsLiquidIn`), or take the way back up away (the `way back` rule) with no step to dig beside it first
 * (`wayBackStep`): what the bot sees as fit to mine and what its hands agree to break are one answer.
 */
export function safeToMine(bot: CompanionBot, position: Vec3): boolean {
    const block = bot.blockAt(position);
    if (block === null || letsLiquidIn(bot, block) !== null) return false;
    if (cutsWayBackAt(bot, block) !== null && wayBackStep(bot, position) === null) return false;
    const movements = movementsForMining(bot);
    // Liquids are judged above; the rest (what may not be broken, what would fall) is the path-finder's.
    movements.dontCreateFlow = false;
    // The pathfinder types this parameter as its own enriched block; a plain block is what it reads.
    return movements.safeToBreak(block as unknown as Parameters<typeof movements.safeToBreak>[0]);
}

/**
 * The block to dig before this one, when this one would leave a hole too deep to climb out of: a
 * step beside it, which leaves the way back. Null when the block is fine as it is, or when no step
 * would do (and none that the rules would refuse in turn).
 */
export function wayBackStep(bot: CompanionBot, position: Vec3): Vec3 | null {
    const block = bot.blockAt(position);
    if (block === null || cutsWayBackAt(bot, block) === null) return null;
    const step = stepBesideAt(bot, block);
    const stepBlock = step ? bot.blockAt(step) : null;
    return stepBlock && letsLiquidIn(bot, stepBlock) === null ? step : null;
}

export function blockInRange(bot: CompanionBot, block: BlockName, range: number): boolean {
    return nearestInSight(bot, block, range) !== undefined;
}

export function containersInRange(bot: CompanionBot) {
    const ids = CONTAINERS.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    return bot.findBlocks({ matching: ids, maxDistance: CHEST_RANGE, count: 8 });
}

/** The containers within `radius` of a point (the bot when null), nearest first, with their block. */
export function containersNear(bot: CompanionBot, point: Vec3 | null, radius: number, count = 8): { block: string; at: Position }[] {
    const around = point ?? bot.entity.position;
    const ids = CONTAINERS.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    return bot
        .findBlocks({ matching: ids, maxDistance: radius, count, point: around })
        .map(found => ({ block: bot.blockAt(found)?.name ?? '', at: { x: found.x, y: found.y, z: found.z }, away: found.distanceTo(around) }))
        .filter(found => found.block !== '')
        .sort((a, b) => a.away - b.away)
        .map(({ block, at }) => ({ block, at }));
}

/** How many of an item the bags hold: by the game's name, or by the companion's (a potion by what it holds, an explorer map by where it leads). */
export function held(bot: CompanionBot, item: ItemName): number {
    return bot.inventory.items().reduce((sum, stack) => sum + (stack.name === item || kindOf(stack) === item ? stack.count : 0), 0);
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

export function isUnderground(bot: CompanionBot): boolean {
    let solid = 0;
    for (let dy = 2; dy <= 24; dy++) {
        const block = bot.blockAt(bot.entity.position.offset(0, dy, 0));
        if (!block || block.boundingBox !== 'block') continue;
        if (block.name.endsWith('_leaves') || block.name.endsWith('_log')) continue;
        if (++solid >= 3) return true;
    }
    return false;
}

/**
 * Where the last staircase down began, in the open: the way back up. A staircase dug is a path
 * all open, the cheapest there is; the top of the column overhead may be a mountain of rock.
 */
export const entrances = new WeakMap<CompanionBot, Position>();

/** How many blocks in sight are looked at before giving up on finding one to work. */
export const MAX_LOOKS = 12;

/**
 * Where to stand right beside a cell, outside it: on the ground next to it, at its level or a
 * step above, else on the rim two above, with room for the body. Null when there is no such spot
 * (`not` is one to skip).
 */
export function besideCell(bot: CompanionBot, cell: Position, not: Position | null = null): Position | null {
    const free = (p: Position) => {
        const block = bot.blockAt(new Vec3Class(p.x, p.y, p.z));
        return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
    };
    const solid = (p: Position) => bot.blockAt(new Vec3Class(p.x, p.y, p.z))?.boundingBox === 'block';
    // The rim of a hole two deep last (the bottom of a pond): from there the look still goes down into it.
    for (const rise of [[0, 1], [2]]) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            for (const dy of rise) {
                const feet = { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
                if (not && feet.x === not.x && feet.y === not.y && feet.z === not.z) continue;
                if (solid({ ...feet, y: feet.y - 1 }) && free(feet) && free({ ...feet, y: feet.y + 1 })) return feet;
            }
        }
    }
    return null;
}

/** Worst to best: what a blade is made of. */
const BLADE_TIERS = ['wooden', 'golden', 'stone', 'copper', 'iron', 'diamond', 'netherite'];
/**
 * The best blade carried: a sword, else an axe (it hits as hard, but slower), else nothing. A pickaxe or a shovel hits
 * barely harder than a fist and wears out on what it is not made for.
 */
export function bestBlade(bot: CompanionBot): ItemName | null {
    const rank = (name: string) => {
        const found = /^([a-z]+)_(sword|axe)$/.exec(name);
        if (!found) return -1;
        return (found[2] === 'sword' ? 100 : 0) + BLADE_TIERS.indexOf(found[1]!);
    };
    const best = bot.inventory.items().map(stack => stack.name).filter(name => rank(name) >= 0).sort((a, b) => rank(b) - rank(a))[0];
    return best ?? null;
}

/** The level of looting on a stack, 0 for none. */
export const lootingOf = (bot: CompanionBot, stack: Item | null | undefined): number =>
    stack ? (enchantmentsOf(bot.registry, stack).find(on => on.name === 'looting')?.level ?? 0) : 0;

/**
 * The blade a creature is killed with for what it drops: the one with the most looting, as a player takes their looting
 * sword out to farm, the best of those when several have as much. Null when no blade carried has any: the best blade then.
 */
export function lootingBlade(bot: CompanionBot): Item | null {
    const blades = bot.inventory.items().filter(stack => /_(sword|axe)$/.test(stack.name) && lootingOf(bot, stack) > 0);
    const tier = (stack: Item) => (stack.name.endsWith('_sword') ? 100 : 0) + BLADE_TIERS.indexOf(stack.name.split('_')[0]!);
    return blades.sort((a, b) => lootingOf(bot, b) - lootingOf(bot, a) || tier(b) - tier(a))[0] ?? null;
}

/** Ticks a leap is given to come down before its blow is given up: a jump tops out after six. */
const LEAP_TICKS = 14;

/** Would a full blow of `blade` sweep what must not be struck (a calm enderman beside the target, a player)? */
export const sweepsWrongly = (bot: CompanionBot, target: { readonly id: number; readonly position: Vec3; readonly width?: number; readonly height?: number }, blade: string | null): boolean =>
    blade !== null && blade.endsWith('_sword') && sweptWrongly(bot, target, blade) !== undefined;

/**
 * A blow struck on the way down from a jump, as a player strikes when a sword's sweep would catch what must not be struck: in the
 * air the sword does not sweep, and a blow on the way down is a critical one, half as strong again. The legs are the blow's for
 * the moment of it (the path-finder stopped; whoever walks takes it up again). Null when the bot could not leave the ground (a
 * ceiling, water): no blow then.
 */
export async function leap<T>(bot: CompanionBot, blow: () => Promise<T>): Promise<T | null> {
    bot.pathfinder.setGoal(null);
    // A blow on the run knocks back instead of landing a critical one.
    bot.setControlState('sprint', false);
    bot.setControlState('jump', true);
    try {
        for (let tick = 0; tick < LEAP_TICKS && !bot.interrupt_code; tick++) {
            await bot.waitForTicks(1);
            if (bot.entity.onGround) continue;
            bot.setControlState('jump', false);
            if (bot.entity.velocity.y < 0) return await blow();
        }
        return null;
    } finally {
        bot.setControlState('jump', false);
    }
}

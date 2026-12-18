import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { BlockName, ItemName, MobName, Position } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, besideCell, workable, held, isLiquid, markUnreachable, nearestInSight } from './shared.ts';
import { remember } from './sightings.ts';
import { walk } from './sail.ts';
import { HUNT_RANGE, nearestMob } from './hunt.ts';
import { quench } from './quench.ts';
import { handsFree } from './shield.ts';

// ---- using what is in hand: bricks 4, 7 and 9, with the walk that brings them within reach ----

const at3 = (cell: Position) => new Vec3Class(cell.x, cell.y, cell.z);

/** The cells each bot poured water into, as "x,y,z": not to be filled from again unless they come back. */
const poured = new WeakMap<CompanionBot, Set<string>>();
const pouredBy = (bot: CompanionBot): Set<string> => {
    let cells = poured.get(bot);
    if (!cells) poured.set(bot, (cells = new Set()));
    return cells;
};

/** Holds water that stays: a source, or a plant that stands in it for good (kelp). */
const STILL_WATER = (bot: CompanionBot, cell: Position): boolean => {
    const block = bot.blockAt(at3(cell));
    if (!block) return false;
    if (block.name === 'water') return Number(block.getProperties().level ?? 0) === 0;
    return block.name === 'kelp' || block.name === 'kelp_plant' || block.getProperties().waterlogged === true;
};

/** Does a source of water come back once taken: two sources beside it, and something that holds under it (the game's own rule). */
export function comesBack(bot: CompanionBot, cell: Position): boolean {
    const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => STILL_WATER(bot, { x: cell.x + dx!, y: cell.y, z: cell.z + dz! })).length;
    const under = { ...cell, y: cell.y - 1 };
    return beside >= 2 && (bot.blockAt(at3(under))?.boundingBox === 'block' || STILL_WATER(bot, under));
}

/** Nothing grows on it: air over the block. */
const openOnTop = (bot: CompanionBot, cell: Position): boolean => bot.blockAt(at3(cell).offset(0, 1, 0))?.name === 'air';

/** How many blocks of the kind are weighed, and how much further than the nearest one a bare one may be. */
const BARE_LOOKED_AT = 32;
const BARE_DETOUR = 8;

/**
 * A block of the same kind as `cell`, not much further off, with nothing growing on it. What stands on a block is broken to work
 * it (grass on the earth to till): on grass sown with bone meal, that would uproot the very flowers the last bone meal brought up.
 */
function bareNear(bot: CompanionBot, cell: Position): Position | undefined {
    const kind = bot.blockAt(at3(cell));
    if (!kind) return undefined;
    const from = bot.entity.position;
    const reach = from.distanceTo(at3(cell)) + BARE_DETOUR;
    return bot
        .findBlocks({ matching: kind.type, maxDistance: Math.ceil(reach), count: BARE_LOOKED_AT })
        .filter(found => openOnTop(bot, found) && from.distanceTo(found) <= reach)
        .sort((a, b) => from.distanceTo(a) - from.distanceTo(b))[0];
}

/** How many spots are tried before giving up on them. */
const MAX_POUR_STANCES = 3;

/** How far round the cell a spot to pour from is looked for. */
const POUR_STANCE_RANGE = 4;

/**
 * Where to stand to pour a liquid into `into`, best first: on firm ground above the cell, with a solid face of a block round
 * it in reach and in plain sight, the bot not standing on that very block. Above it, never level with it nor below: down in a
 * basin dug for the water, where it is not yet poured, the bot would stand walled in. Beside the cell is often no such spot: at the edge of
 * a pond dug two deep, the one face of the surface is the rim's inner side, which the bot standing on the rim cannot see,
 * and a bucket aimed at the kelp under it is emptied into the kelp and lost. Seen from across the pond, it can.
 */
export function pourStances(bot: CompanionBot, into: Position): Position[] {
    const solid = (p: Position) => bot.blockAt(at3(p))?.boundingBox === 'block';
    const free = (p: Position) => {
        const block = bot.blockAt(at3(p));
        return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
    };
    // Water running over a floor is stood in as a player does: the first bucket of a row runs over the room's floor.
    const wadeable = (p: Position) => {
        const block = bot.blockAt(at3(p));
        return free(p) || (block?.name === 'water' && Number(block.getProperties?.().level ?? 0) > 0);
    };
    const faces = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]
        .map(([dx, dy, dz]) => ({ block: { x: into.x + dx!, y: into.y + dy!, z: into.z + dz! }, normal: new Vec3Class(-dx!, -dy!, -dz!) }))
        .filter(face => solid(face.block));
    const from = bot.entity.position;
    const spots: { feet: Position; far: number }[] = [];
    for (let dx = -POUR_STANCE_RANGE; dx <= POUR_STANCE_RANGE; dx++) {
        for (let dz = -POUR_STANCE_RANGE; dz <= POUR_STANCE_RANGE; dz++) {
            // On the same floor beside it too: water poured on a room's floor from where the bot stands in the room.
            for (let dy = 0; dy <= 2; dy++) {
                if (dy === 0 && dx === 0 && dz === 0) continue;
                const feet = { x: into.x + dx, y: into.y + dy, z: into.z + dz };
                const ground = { ...feet, y: feet.y - 1 };
                if (!solid(ground) || !wadeable(feet) || !free({ ...feet, y: feet.y + 1 })) continue;
                const eye = at3(feet).offset(0.5, 1.62, 0.5);
                const seen = faces.some(face => {
                    if (face.block.x === ground.x && face.block.y === ground.y && face.block.z === ground.z) return false;
                    const centre = at3(face.block).offset(0.5 + face.normal.x * 0.5, 0.5 + face.normal.y * 0.5, 0.5 + face.normal.z * 0.5);
                    const towards = centre.minus(eye);
                    // In front of the face, within reach, and nothing solid before it.
                    if (towards.dot(face.normal) >= 0 || towards.norm() > bricks.REACH - 0.3) return false;
                    const hit = firstSolid(bot, eye, centre);
                    return hit === null || (hit.x === face.block.x && hit.y === face.block.y && hit.z === face.block.z);
                });
                if (seen) spots.push({ feet, far: from.distanceTo(at3(feet)) });
            }
        }
    }
    return spots.sort((a, b) => a.far - b.far).map(spot => spot.feet);
}

/** The first solid block met on the way from `from` to `to`, or null; null too with no ray-casting (a made-up world). */
function firstSolid(bot: CompanionBot, from: InstanceType<typeof Vec3Class>, to: InstanceType<typeof Vec3Class>): Position | null {
    const world = (bot as unknown as { world?: { raycast?: (from: unknown, dir: unknown, range: number, matcher: (block: { boundingBox: string; shapes: unknown; position: unknown }, iter: { intersect(shapes: unknown, at: unknown): unknown }) => boolean) => { position: Position } | null } }).world;
    if (!world?.raycast) return null;
    const hit = world.raycast(from, to.minus(from).normalize(), from.distanceTo(to) + 0.1, (block, iter) => block.boundingBox === 'block' && iter.intersect(block.shapes, block.position) !== null);
    return hit ? hit.position : null;
}

/** Gone after this many water sources the bot poured itself before one that does not is found. */
const MAX_POURED_SKIPS = 8;

/**
 * The water a bucket is filled from: the nearest source in sight, but never one the bot poured itself that would not come
 * back. Filled from the very water it had just poured into a pond, the bot would pour it again, and take it back, for ever.
 * Such a source is out of its sight for a while (`markUnreachable`), and so out of the plans too.
 */
function waterToFill(bot: CompanionBot): Position | undefined {
    for (let skips = 0; skips < MAX_POURED_SKIPS; skips++) {
        const cell = nearestInSight(bot, workable('water'), SCAN_RANGE);
        // Not the water of a field or a pond: taken from one, it runs off the cells beside it, which are poured again. Unless it
        // comes back: the middle of three sources in a row is where a player fills their bucket while they pour the rest.
        const own = cell !== undefined && !comesBack(bot, cell) && (bricks.fieldWater(bot, at3(cell)) || pouredBy(bot).has(`${cell.x},${cell.y},${cell.z}`));
        if (!own) return cell;
        markUnreachable(bot, cell);
    }
    return undefined;
}

/** Use an item on a block: the one in a cell, or the nearest in sight among some kinds. */
export async function useOnBlock(bot: CompanionBot, tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }, leftToRun = false): Promise<void> {
    const emptied = tool.endsWith('bucket') && tool !== 'bucket';
    if (leftToRun && emptied && 'kinds' in target) return quench(bot, tool, target.kinds);
    let cell: Position | undefined;
    if ('at' in target) cell = target.at;
    else if (tool === 'bucket' && target.kinds.includes('water')) cell = waterToFill(bot);
    else cell = target.kinds.map(kind => nearestInSight(bot, workable(kind), SCAN_RANGE)).find(found => found !== undefined);
    // Not a bucket's: a source is what it wants, not whatever water is open to the sky.
    if (cell && !('at' in target) && !tool.endsWith('bucket') && !openOnTop(bot, cell)) cell = bareNear(bot, cell) ?? cell;
    if (!cell) {
        skills.log(bot, 'Nothing in sight to use it on.');
        return;
    }
    // A bucket is emptied or filled from right beside the cell, looking down into it: from further
    // off the look grazes the edge or meets something else, and from inside the cell the bot would
    // stand in the liquid.
    // Emptied: from the first spot of those a face is seen from that the bot gets to.
    if (emptied && 'at' in target) {
        const into = { ...cell, y: cell.y + 1 };
        for (const stance of pourStances(bot, into).slice(0, MAX_POUR_STANCES)) {
            await walk(bot, { cell: stance, within: 0 }, bricks.LIGHT_FOOTED);
            if (bot.interrupt_code) return;
            if (!bot.entity.position.floored().equals(at3(stance))) continue;
            const used = await bricks.useOnBlock(bot, tool, cell);
            if (bot.interrupt_code) return;
            if (!used.ok) continue;
            pouredBy(bot).add(`${into.x},${into.y},${into.z}`);
            await bricks.wait(bot, 1500);
            skills.log(bot, `Used ${tool} on ${bot.blockAt(at3(cell))?.name ?? 'it'}.`);
            return;
        }
    }
    const beside = tool.endsWith('bucket') ? besideCell(bot, { ...cell, y: cell.y + 1 }) : null;
    // On foot first: within arm's length of a block there is rarely a reason to dig or to build,
    // and a way built across a field fills its water in.
    // A liquid seen through the rock is dug a way to when no walk leads there: the rules of
    // caution keep the last wall standing if it holds the liquid back.
    const near = cell;
    const walked = beside
        ? await walk(bot, { cell: beside, within: 0 }, bricks.LIGHT_FOOTED).then(onFoot => (onFoot.ok || bot.interrupt_code || !('kinds' in target) ? onFoot : walk(bot, { cell: beside, within: 0 })))
        : await walk(bot, { cell: near, within: 3 }, bricks.LIGHT_FOOTED).then(onFoot => (onFoot.ok || bot.interrupt_code ? onFoot : walk(bot, { cell: near, within: 3 })));
    if (!walked.ok && bot.interrupt_code) return;
    // What grows on a block is in the way of working it: grass on the earth to till.
    const above = bot.blockAt(at3(cell).offset(0, 1, 0));
    if (above && above.name !== 'air' && above.boundingBox === 'empty' && !isLiquid(above)) await bricks.breakBlock(bot, { ...cell, y: cell.y + 1 });
    const before = bot.blockAt(at3(cell))?.name ?? '';
    let used = await bricks.useOnBlock(bot, tool, cell);
    // Something stood in the line of sight: from another side, if there is one.
    if (!used.ok && used.why === 'hidden' && !bot.interrupt_code) {
        const other = besideCell(bot, { ...cell, y: cell.y + 1 }, beside);
        // Without digging: the path-finder would happily dig away the very block to empty it on.
        const closer = other ? await walk(bot, { cell: other, within: 0 }, bricks.LIGHT_FOOTED) : null;
        if (closer?.ok) used = await bricks.useOnBlock(bot, tool, cell);
    }
    // What was used, chosen among others: where to come back to for more (the river a bucket was filled at).
    if (used.ok && !('at' in target)) remember(bot, workable(before), cell);
    // Water poured into a cell named: remembered, not to be filled from again while it would not come back.
    if (used.ok && emptied && 'at' in target) pouredBy(bot).add(`${cell.x},${cell.y + 1},${cell.z}`);
    // A block picked among others that would not do (out of reach, running water that fills no
    // bucket, hidden from every side): the next look goes past it.
    if (!('at' in target) && !used.ok && !bot.interrupt_code) markUnreachable(bot, cell);
    // Water takes a moment to spread and do its work; nothing to wait for when nothing was poured.
    await bricks.wait(bot, used.ok && tool.endsWith('bucket') ? 1500 : 250);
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
        const walked = await walk(bot, { entity: target, within: 2 });
        if (!walked.ok) continue;
        const used = await bricks.useOnEntity(bot, tool, target);
        if (!used.ok) continue;
        // What it gave fell on the ground.
        await bricks.wait(bot, 600);
        for (let picked = await bricks.pickUp(bot, 6); picked.ok; picked = await bricks.pickUp(bot, 6));
    }
    skills.log(bot, `Used ${tool} on ${tried.size} ${kind}, got ${held(bot, item) - start} ${item}.`);
}

/**
 * Pay villagers of a kind (`villager`, or a trade: `cleric`) `give` for `get`, one after the other (the nearest first), until `count`
 * more of `get` is held; with `bearing`, only for an item bearing these enchantments (a librarian's book of mending). Each has its
 * own offers: one that has none of this kind is left, and the next is tried. When none of them had the offer at all, the engine is
 * told (`not_sold`): it gets the thing some other way, or tells the player. When one had it at more than the bags hold, the
 * cheapest such price is told (`asked`): the engine gathers that much first.
 */
export async function trade(bot: CompanionBot, kind: MobName, give: ItemName, get: ItemName, count: number, bearing: readonly string[] = []): Promise<{ code?: 'not_sold'; asked?: number }> {
    const start = held(bot, get);
    const tried = new Set<number>();
    const why: string[] = [];
    // Whether some villager had the offer, or could not be asked: only when all were asked and none had it is it not sold here.
    let offered = false;
    let asked: number | undefined;
    while (held(bot, get) - start < count && !bot.interrupt_code) {
        const target = nearestMob(bot, [kind], HUNT_RANGE, tried);
        if (!target) break;
        tried.add(target.id);
        const walked = await walk(bot, { entity: target, within: 2 });
        if (!walked.ok) {
            offered = true;
            why.push('one out of reach');
            continue;
        }
        const paid = await bricks.trade(bot, target, give, get, count - (held(bot, get) - start), bearing);
        if (paid.ok || paid.why !== 'no_offer') offered = true;
        if (!paid.ok && paid.why === 'too_low') asked = Math.min(asked ?? Infinity, Number(paid.detail));
        if (!paid.ok) why.push(paid.why === 'too_low' ? `${paid.detail} ${give} asked` : `${paid.why} ${paid.detail}`.trim());
    }
    const got = held(bot, get) - start;
    skills.log(bot, `Traded ${give} with ${tried.size} ${kind}, got ${got} ${get}${got > 0 ? '' : ` (${tried.size === 0 ? 'none in sight' : why.join('; ')})`}.`);
    if (got > 0 || bot.interrupt_code) return {};
    if (asked !== undefined && Number.isFinite(asked)) return { asked };
    return tried.size > 0 && !offered ? { code: 'not_sold' } : {};
}

/** A cake is eaten put down, a slice at a time, while there is room in the hunger bar for one. */
const CAKE = 'cake';
const CAKE_SLICES = 7;
/** What a block put down takes the place of. */
const REPLACEABLE: ReadonlySet<string> = new Set(['short_grass', 'tall_grass', 'fern', 'snow', 'dead_bush']);
const FULL = 20;

/** Slices off the cake at `cell` until the bot is full or the cake is gone. */
async function eatCakeAt(bot: CompanionBot, cell: Vec3Class): Promise<number> {
    let slices = 0;
    while (slices < CAKE_SLICES && bot.food < FULL && bot.blockAt(cell)?.name === CAKE && !bot.interrupt_code) {
        const bitten = await bricks.activateBlock(bot, cell);
        if (!bitten.ok) break;
        slices++;
        await bricks.wait(bot, 250);
    }
    return slices;
}

/** A cake put down by anyone within reach is eaten first; else the one carried is put down beside the bot. */
async function eatCake(bot: CompanionBot): Promise<string> {
    const near = bot.findBlock({ matching: bot.registry.blocksByName[CAKE]!.id, maxDistance: 4 });
    if (near) return `Ate ${await eatCakeAt(bot, near.position)} slice(s) of the cake at hand.`;
    const feet = bot.entity.position.floored();
    // On firm ground, where nothing stands or what stands gives way to a block (grass, a layer of snow), off the bot's own cell.
    const free = (cell: Vec3Class) => {
        const here = bot.blockAt(cell);
        return !!here && (here.name === 'air' || REPLACEABLE.has(here.name)) && bot.blockAt(cell.offset(0, -1, 0))?.boundingBox === 'block';
    };
    const cells: Vec3Class[] = [];
    for (const dy of [0, -1, 1]) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if ((dx !== 0 || dz !== 0) && Math.abs(dx) + Math.abs(dz) <= 3) cells.push(feet.offset(dx, dy, dz));
    const cell = cells.sort((a, b) => a.distanceTo(feet) - b.distanceTo(feet)).find(free);
    if (!cell) return 'No room beside me to put the cake down.';
    const put = await bricks.placeBlock(bot, CAKE, cell);
    if (!put.ok) return `Could not put the cake down: ${put.why} ${put.detail}`;
    return `Put a cake down and ate ${await eatCakeAt(bot, cell)} slice(s) of it.`;
}

/** Eat or drink one of an item, wherever it is kept. */
export async function consume(bot: CompanionBot, item: ItemName): Promise<void> {
    if (item === CAKE) {
        skills.log(bot, await eatCake(bot));
        return;
    }
    const taken = await bricks.hold(bot, item);
    // The hands eat one thing at a time: a shield up (a reflex against what flies, a fight) is the item used instead, and the
    // meal never ends (a bot healing behind its shield from the wither's skulls ate nothing for a minute).
    const eaten = taken.ok ? await handsFree(bot, () => bricks.useItem(bot, 'eat')) : taken;
    skills.log(bot, eaten.ok ? `Ate ${item}.` : `Could not eat ${item}: ${eaten.why} ${eaten.detail}`);
}

/** Things to eat that do harm: never eaten in a fight. */
const HARMFUL = /^(rotten_flesh|spider_eye|poisonous_potato|pufferfish|chorus_fruit|suspicious_stew)$/;

/**
 * Eat the best meal carried when hurt below `below` or short of a full stomach to heal on: a long fight (the dragon, the wither)
 * only heals the bot while it is well fed.
 */
export async function eatIfHurt(bot: CompanionBot, below: number): Promise<void> {
    if (bot.health >= below && bot.food >= 18) return;
    if (bot.food >= 20) return;
    const foods = bot.registry.foodsByName as Record<string, { foodPoints: number } | undefined>;
    const best = bot.inventory
        .items()
        .filter(stack => foods[stack.name] !== undefined && !HARMFUL.test(stack.name))
        .sort((a, b) => (foods[b.name]?.foodPoints ?? 0) - (foods[a.name]?.foodPoints ?? 0))[0];
    if (best) await consume(bot, best.name);
}

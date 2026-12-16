import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import type { PlannedCell } from '../shapes.ts';
import * as bricks from '../bricks/index.ts';
import { cutsWayBackAt } from '../bricks/rules.ts';
import type { BlockName, FailureCode, Position } from '../types.ts';
import { type CompanionBot, dimensionOf, entrances, held, isLiquid, isUnderground, nearestInSight, torchWall, wait, workable } from './shared.ts';
import { isDiggable } from './dig.ts';
import { build } from './build.ts';
import { SPIRAL_RESET_MS } from './explore.ts';
import { FREE_SLOTS, JUNK } from '../junk.ts';

// ---- tunnel ----------------------------------------------------------------------

const TUNNEL_LEG = 16;
const TUNNEL_SIDE = 3;
/** How far from the gallery an ore is noticed. */
const TUNNEL_SIGHT = 5;
const DESCENT_STEPS = 8;
/** Close enough to the wanted level to stop going down. */
const LEVEL_SLACK = 8;
const STAIR_HEADROOM = 3;
const MIN_TORCH_SPACING = 3;

interface Gallery {
    forward: { x: number; z: number };
    legs: number;
    lastAt: number;
    /** Cells dug since the last torch. */
    sinceTorch: number;
    /** Where the way away from water was last chosen: back on that spot, the turns made since stand. */
    awayFrom?: string;
    /** How many stretches have started from that spot since. */
    triesThere?: number;
}

/** Stretches from one spot, every one meeting water, before the bot walks away from it: one for each way but the way up. */
const WET_TRIES = 3;

const galleries = new WeakMap<CompanionBot, Gallery>();

/** The bottom of the staircase dug last, and which way it was going. */
interface Bottom {
    cell: Position;
    forward: { x: number; z: number };
}
const bottoms = new WeakMap<CompanionBot, Bottom>();

/** How far from the old staircase going back down it beats digging a new one. */
const BOTTOM_REACH = 48;

// A gallery yields a stack of rock every few legs: with the bags full, the ore it is dug for would be left on the ground.
// What goes and how much is kept is the junk table (junk.ts).
/** Long enough to walk on from what was dropped without picking it back up. */
const NO_PICKUP_AFTER_DROP_MS = 10_000;

async function dropRubble(bot: CompanionBot): Promise<void> {
    if (bot.inventory.emptySlotCount() >= FREE_SLOTS) return;
    for (const [item, keep] of Object.entries(JUNK)) {
        // One stack per toss.
        for (let extra = held(bot, item) - keep; extra > 0; extra = held(bot, item) - keep) {
            bot.no_pickup_until = Date.now() + NO_PICKUP_AFTER_DROP_MS;
            if (!(await bricks.toss(bot, item, extra)).ok) break;
        }
    }
}

/** What a missing step is made of: the rubble a dig leaves in the bags. */
const FILLERS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'stone', 'deepslate', 'andesite', 'diorite', 'granite', 'tuff'];

/** How far from water or lava a staircase starts, when no dry ground is found to start it from. */
const DRY_DISTANCE = 6;
/** How far round the bot dry ground is looked for: across a lake, to its shore. */
const DRY_RADIUS = 40;
/** And how far up or down from the bot's height: the shore of a lake is above its bottom. */
const DRY_RISE = 16;
const DRY_DROP = 4;

/** How far from any water the ground a staircase starts from lies: a few blocks back from the shore, so that the first steps down do not open into the lake. */
const SHORE_CLEARANCE = 4;

/** Water or lava within `reach` blocks of a cell (two by default), and down to the depth of the first steps. */
function liquidAround(bot: CompanionBot, at: Position, reach = 2): Position | null {
    for (let dy = -3; dy <= 1; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
            for (let dz = -reach; dz <= reach; dz++) {
                const cell = { x: at.x + dx, y: at.y + dy, z: at.z + dz };
                if (isLiquid(bot.blockAt(new Vec3(cell.x, cell.y, cell.z)))) return cell;
            }
        }
    }
    return null;
}

/**
 * The nearest spot to stand on with no water or lava within a few blocks (`SHORE_CLEARANCE`), ring by ring round `from`:
 * the nearest shore, a few steps back from it, where a staircase can start. Null when there is none within reach.
 */
function dryGround(bot: CompanionBot, from: Position): Position | null {
    const standable = (cell: Position) => {
        const at = (dy: number) => bot.blockAt(new Vec3(cell.x, cell.y + dy, cell.z));
        const feetBlock = at(0);
        const head = at(1);
        // Not on a tree: a crown is no ground to start a staircase from, and its leaves are no floor to the first step.
        return at(-1)?.boundingBox === 'block' && !bricks.TREE.test(at(-1)?.name ?? '') && feetBlock?.boundingBox === 'empty' && head?.boundingBox === 'empty' && !isLiquid(feetBlock) && !isLiquid(head);
    };
    for (let ring = 1; ring <= DRY_RADIUS; ring++) {
        let best: { cell: Position; away: number } | null = null;
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dz = -ring; dz <= ring; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
                // The highest standing spot of the column within the band: the ground, not a cave under it.
                for (let y = from.y + DRY_RISE; y >= from.y - DRY_DROP; y--) {
                    const cell = { x: from.x + dx, y, z: from.z + dz };
                    if (!standable(cell)) continue;
                    const away = Math.hypot(dx, dz);
                    if (!liquidAround(bot, cell, SHORE_CLEARANCE) && (!best || away < best.away)) best = { cell, away };
                    break;
                }
            }
        }
        if (best) return best.cell;
    }
    return null;
}

/**
 * Whether that way from the feet is back up the staircase: a step one block up, open with a floor, the one just come down
 * from. Read from the world rather than from the way the staircase was heading, which a turn has changed since.
 */
function upStairs(bot: CompanionBot, feet: Position, dir: { x: number; z: number }): boolean {
    const at = (dy: number) => bot.blockAt(new Vec3(feet.x + dir.x, feet.y + dy, feet.z + dir.z));
    return at(1)?.boundingBox === 'empty' && at(2)?.boundingBox === 'empty' && at(0)?.boundingBox === 'block';
}

/** How far under the feet the ground of a tree is looked for: the tallest trees of the game. */
const TREE_HEIGHT = 32;

/** Where to stand at the foot of the tree the bot is up in, or null when it stands on no tree. */
function treeGround(bot: CompanionBot, feet: Position): Position | null {
    if (!bricks.TREE.test(bot.blockAt(new Vec3(feet.x, feet.y - 1, feet.z))?.name ?? '')) return null;
    for (let y = feet.y - 2; y >= feet.y - TREE_HEIGHT; y--) {
        const block = bot.blockAt(new Vec3(feet.x, y, feet.z));
        if (block?.boundingBox === 'block' && !bricks.TREE.test(block.name)) return { ...feet, y: y + 1 };
    }
    return null;
}

/**
 * Where a torch goes in a gallery: on a side wall at head height, the way a miner lights a corridor, out of the way of the
 * feet and of the next dig ahead. Low on the wall when the head is level with a gap; on the floor when no wall holds one
 * (`build` puts it down, on the floor or whatever wall there is).
 */
function torchSpot(bot: CompanionBot, feet: Position, side: { x: number; z: number }): PlannedCell {
    const sides = [side, { x: -side.x, z: -side.z }];
    for (const dy of [1, 0]) {
        const cell = { ...feet, y: feet.y + dy };
        const here = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
        // Water is no place for a torch: the game washes it off.
        if (here?.boundingBox !== 'empty' || isLiquid(here)) continue;
        const wall = torchWall(bot, cell, sides);
        if (wall && sides.some(s => wall.x - cell.x === s.x && wall.z - cell.z === s.z)) return { ...cell, block: 'torch', against: wall };
    }
    return { ...feet, block: 'torch' };
}

/**
 * Look for ore the way a miner does. Above the level where it is found, go down a
 * staircase; once there, dig a gallery two blocks high, in long legs three blocks apart.
 * One call does a stretch of it and returns as soon as one of the blocks is close by. `toward`: a
 * spot known to lie down there (a portal room under the column the seed gave), which a new
 * staircase heads for instead of the way the bot faces.
 */
export async function tunnel(bot: CompanionBot, searchFor: readonly BlockName[], level: number, toward?: Position): Promise<FailureCode | undefined> {
    // Found means what the engine will see once this returns: a block beside water does not count.
    // Stopping on one the engine then ignores sends it back here at once, for ever.
    const found = () => searchFor.map(name => nearestInSight(bot, workable(name), TUNNEL_SIGHT)).find(spot => spot !== undefined);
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
    // Worked out from the way the gallery goes now: a stretch that takes up its staircase's way, or turns from water, turns its right with it.
    const right = () => ({ x: -gallery!.forward.z, z: gallery!.forward.x });
    /**
     * Another way, when this one is barred (water behind the wall, a refusal, no floor to put down). The staircase's bottom
     * turns with it: the next stretch starts from that last step and goes on its bottom's way, which would ask for the
     * barred cell again, and again.
     */
    const turn = () => {
        const g = gallery!;
        const side = right();
        // Never back under the step just come down from: the rule of the way back refuses it, and asking again and again
        // blocked the task. That way is passed over, still turning the same way: turned back instead, the next turn came
        // back to the first way, and two wet ways took turns for ever while the third was never tried.
        g.forward = upStairs(bot, feet(), side) ? { x: -side.z, z: side.x } : side;
        const bottom = bottoms.get(bot);
        const now = feet();
        if (bottom && bottom.cell.y === now.y && Math.hypot(bottom.cell.x - now.x, bottom.cell.z - now.z) <= 1) bottom.forward = g.forward;
    };

    /** Open a cell (with this much room above it) and step into it. False when the stretch has to stop. */
    const advance = async (target: Position, headroom: number): Promise<boolean> => {
        const cells: PlannedCell[] = [];
        for (let dy = headroom; dy >= 0; dy--) cells.push({ ...target, y: target.y + dy, block: 'air' });
        // A step needs a floor: over a hollow (a cave, an old mineshaft) one is put down first,
        // with the rubble of the dig. Without a block to spare, another way. A short drop (out of a
        // tree, onto a ledge) is no hollow: the bot just steps down it. Short is what the bot climbs
        // back up: a landing no lower than one block under its feet. Two blocks down is a step of a
        // staircase nobody climbs back, which the rule of the way back refuses to open (rightly: the
        // dig left a pit under the next step, again and again); there a block is put down, the way
        // a player keeps every step of their staircase one block high over a cave.
        const from = feet().y;
        const solidBelow = (depth: number) => target.y - depth + 1 >= from - 1 && bot.blockAt(new Vec3(target.x, target.y - depth, target.z))?.boundingBox === 'block';
        const ground = [1, 2].find(solidBelow);
        const hollow = ground === undefined;
        // Where the feet end up: on the step, or at the bottom of the short drop under it.
        const landing = { ...target, y: target.y - ((ground ?? 1) - 1) };
        if (landing.y !== target.y) rebased = true;
        const under = { ...target, y: target.y - 1 };
        const floor = bot.blockAt(new Vec3(under.x, under.y, under.z));
        if (hollow && !isLiquid(floor)) {
            // Nothing to put that floor against, a step down into a wide cave: across it at the feet's level, the floor
            // against the edge of the one under them, and down again on the far side.
            const sides = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]] as const;
            const holds = sides.some(([dx, dy, dz]) => bot.blockAt(new Vec3(under.x + dx, under.y + dy, under.z + dz))?.boundingBox === 'block');
            // The step's own block is already a floor over the hollow: dug, its floor would be put back one block lower
            // (the rule of the chasm refusing the dig first, and the staircase turning to the next way, again and again).
            // Across on it at the feet's level, as over a wide cave.
            const solidStep = bot.blockAt(new Vec3(target.x, target.y, target.z))?.boundingBox === 'block';
            if ((!holds || solidStep) && target.y === from - 1) {
                rebased = true;
                return advance({ ...target, y: from }, headroom);
            }
            const filler = FILLERS.find(item => held(bot, item) > 0);
            if (!filler) {
                skills.log(bot, 'Nothing to put a floor under the next step with.');
                turn();
                return false;
            }
            // The step itself already open (a cave): its floor goes down first, while the rock over it still stands. Dug
            // first, that rock would open a pit two blocks deep or more, and its dig is refused.
            const open = bot.blockAt(new Vec3(target.x, target.y, target.z))?.boundingBox === 'empty';
            if (open) cells.unshift({ ...under, block: filler });
            else cells.push({ ...under, block: filler });
        }
        let outcome: FailureCode | undefined;
        try {
            outcome = await build(bot, cells);
        } catch (err) {
            // Something not to break in the way (a chest, someone's furnace): the same as water.
            if (!(err instanceof bricks.Refused)) throw err;
            skills.log(bot, `Stopped digging: ${err.message}.`);
            outcome = 'hazard';
        }
        if (outcome === 'hazard') {
            // Water or lava behind the wall: leave it alone and carry on in another direction.
            turn();
            return false;
        }
        if (cells.some(cell => isDiggable(bot, cell))) {
            skills.log(bot, 'Could not dig the way through.');
            return false;
        }
        // No floor where one was to be put (nothing to rest it against): no step into the hole, another way.
        if (hollow && !isLiquid(floor) && bot.blockAt(new Vec3(under.x, under.y, under.z))?.boundingBox !== 'block') {
            skills.log(bot, 'Could not put a floor under the next step.');
            turn();
            return false;
        }
        try {
            await skills.goToPosition(bot, landing.x, landing.y, landing.z, 0);
        } catch {
            return false;
        }
        // The next cell is counted from this one: be standing in it, not still on the way down.
        for (let tries = 0; tries < 20 && !bot.interrupt_code; tries++) {
            const now = feet();
            if (bot.entity.onGround && now.x === landing.x && now.y === landing.y && now.z === landing.z) break;
            await wait(100);
        }
        const now = feet();
        if (bot.interrupt_code || now.x !== landing.x || now.y !== landing.y || now.z !== landing.z) return false;
        entered++;
        const bottom = bottoms.get(bot);
        if (!bottom || landing.y <= bottom.cell.y || Math.hypot(landing.x - bottom.cell.x, landing.z - bottom.cell.z) > BOTTOM_REACH) {
            bottoms.set(bot, { cell: landing, forward: gallery.forward });
        }
        // A torch whenever it gets dark, as long as there are some: a dark gallery fills with monsters. In the overworld only:
        // nothing spawns in the nether for want of light, and a torch there lights nothing that matters.
        const light = bricks.lightAround(bot, landing);
        const dark = dimensionOf(bot) === 'overworld' && light !== null && light < bricks.DARK;
        if (++gallery.sinceTorch >= MIN_TORCH_SPACING && dark && held(bot, 'torch') > 0) {
            try {
                const spot = torchSpot(bot, landing, right());
                await build(bot, [spot]);
                if (bot.blockAt(new Vec3(spot.x, spot.y, spot.z))?.name.endsWith('torch')) gallery.sinceTorch = 0;
            } catch {
                // No wall or floor to hold it here: the next cell will do.
            }
        }
        return true;
    };
    // Cells stepped into on this stretch: none, and nothing found, is a stretch that went nowhere.
    let entered = 0;
    // Dropped lower than the step planned: the rest of the stretch is counted from somewhere else.
    let rebased = false;
    const report = (what: string): FailureCode | undefined => {
        const spotted = found();
        skills.log(bot, spotted ? `Found ${bot.blockAt(spotted)?.name} after ${what}.` : `${what}, nothing found yet (y:${feet().y}).`);
        return spotted || entered > 0 || bot.interrupt_code ? undefined : 'unreachable';
    };

    if (found()) return report('looking around');
    await dropRubble(bot);
    let start = feet();
    // The way the staircase goes is kept from one stretch to the next: one that left the water goes on away from it.
    let heading = false;
    // Back from a trip up (wood, food): down the staircase already dug rather than a new one.
    const bottom = bottoms.get(bot);
    if (
        bottom &&
        start.y > level + LEVEL_SLACK &&
        bottom.cell.y < start.y - DESCENT_STEPS &&
        Math.hypot(start.x - bottom.cell.x, start.z - bottom.cell.z) <= BOTTOM_REACH
    ) {
        try {
            await skills.goToPosition(bot, bottom.cell.x, bottom.cell.y, bottom.cell.z, 1);
            gallery.forward = bottom.forward;
            heading = true;
            start = feet();
        } catch {
            // The way down is gone (filled, flooded): a new staircase from here.
        }
        if (start.y > bottom.cell.y + 2) bottoms.delete(bot);
    } else if (bottom && start.y === bottom.cell.y && Math.hypot(start.x - bottom.cell.x, start.z - bottom.cell.z) <= 1) {
        // Standing on the last step of the staircase: the next stretch goes on the same way.
        gallery.forward = bottom.forward;
        heading = true;
    }
    if (start.y > level + LEVEL_SLACK) {
        // Up in a tree (felling it left the bot on its crown): down to the ground under it first, the way it grew. A staircase
        // begun on leaves meets the air at the crown's edge at its first step, with no rubble yet to make a floor of.
        const ground = treeGround(bot, start);
        if (ground && !bot.interrupt_code) {
            await bricks.goTo(bot, { cell: ground, within: 1 });
            start = feet();
        }
        // Going down from the open: remembered as the way back up.
        if (!isUnderground(bot)) entrances.set(bot, start);
        // A staircase started by a pond meets its water on every side: on dry ground first, the
        // nearest there is (the shore, from the bottom of a lake), else a few steps away from the water.
        // Down from there, away from the water: towards a goal across it (a portal room under a lake), the staircase would
        // go under its bed and open into it. The rest of the way is dug level at the bottom, well under the water.
        const wetAt = bot.interrupt_code ? null : liquidAround(bot, start);
        const spot = `${start.x},${start.y},${start.z}`;
        if (wetAt && isUnderground(bot) && gallery.awayFrom === spot && (gallery.triesThere = (gallery.triesThere ?? 0) + 1) < WET_TRIES) {
            // Chosen here already, and that way met water too: `turn` has gone round since, its way stands.
            heading = true;
        } else if (wetAt && isUnderground(bot) && gallery.awayFrom === spot) {
            // Water under every way down from here (a flooded cave): back up what is dug already, away from it, and down from there.
            gallery.awayFrom = undefined;
            await bricks.goTo(bot, { awayFrom: wetAt, distance: DRY_DISTANCE }, bricks.LIGHT_FOOTED);
            start = feet();
            skills.log(bot, `Water under every way down: moved away from it, to x:${start.x} y:${start.y} z:${start.z}.`);
        } else if (wetAt && isUnderground(bot)) {
            gallery.awayFrom = spot;
            gallery.triesThere = 0;
            // Under the rock (on the way down, at the bottom of a staircase): no walking back up to the surface for dry ground,
            // which went to start another staircase into the first one, and back down to the water, again and again. A miner
            // turns away from the water where they stand, never back up their own steps.
            const away = (dir: { x: number; z: number }) => dir.x * (start.x - wetAt.x) + dir.z * (start.z - wetAt.z);
            const side = right();
            const ways = [gallery.forward, side, { x: -side.x, z: -side.z }, { x: -gallery.forward.x, z: -gallery.forward.z }].filter(dir => !upStairs(bot, start, dir));
            if (ways.length > 0) gallery.forward = ways.reduce((a, b) => (away(b) > away(a) ? b : a));
            heading = true;
        } else if (wetAt) {
            const wetStart = start;
            const dry = dryGround(bot, start);
            const walked = dry ? await bricks.goTo(bot, { cell: dry, within: 1 }, bricks.LIGHT_FOOTED) : null;
            const wet = liquidAround(bot, feet());
            if (!walked?.ok && wet && !bot.interrupt_code) await bricks.goTo(bot, { awayFrom: wet, distance: DRY_DISTANCE }, bricks.LIGHT_FOOTED);
            start = feet();
            const dx = start.x - wetStart.x;
            const dz = start.z - wetStart.z;
            if (dx !== 0 || dz !== 0) {
                gallery.forward = Math.abs(dx) > Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) };
                heading = true;
            }
        }
        if (toward && !heading) {
            const dx = toward.x - start.x;
            const dz = toward.z - start.z;
            if (dx !== 0 || dz !== 0) gallery.forward = Math.abs(dx) > Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) };
            // A spot almost straight under the bot: its way may be up the steps just come down, whose floor the rule of the
            // way back keeps. Seventy blocks over an open portal, the bot asked for it again and again and stood still.
            // Another way down, the nearest to the spot's first.
            const barred = (way: { x: number; z: number }) =>
                upStairs(bot, start, way) ||
                [0, 1, 2].some(dy => {
                    const block = bot.blockAt(new Vec3(start.x + way.x, start.y - 1 + dy, start.z + way.z));
                    return block !== null && block.boundingBox === 'block' && cutsWayBackAt(bot, block) !== null;
                });
            if (barred(gallery.forward)) {
                const f = gallery.forward;
                const others = [{ x: f.z, z: f.x }, { x: -f.z, z: -f.x }, { x: -f.x, z: -f.z }];
                others.sort((a, b) => Math.hypot(toward.x - start.x - a.x, toward.z - start.z - a.z) - Math.hypot(toward.x - start.x - b.x, toward.z - start.z - b.z));
                gallery.forward = others.find(way => !barred(way)) ?? f;
            }
        }
        // One block forward and one block down per step, counted from where the stretch starts.
        const steps = Math.min(DESCENT_STEPS, start.y - level);
        for (let step = 1; step <= steps; step++) {
            const target = { x: start.x + gallery.forward.x * step, y: start.y - step, z: start.z + gallery.forward.z * step };
            if (!(await advance(target, STAIR_HEADROOM)) || found() || rebased) break;
        }
        return report('Went down a staircase');
    }
    // A long leg one way, three blocks to the side, and the next call comes back the other way.
    const along = gallery.legs % 2 === 0 ? gallery.forward : { x: -gallery.forward.x, z: -gallery.forward.z };
    gallery.legs++;
    let at = start;
    for (const [dir, length] of [[along, TUNNEL_LEG], [right(), TUNNEL_SIDE]] as const) {
        for (let i = 0; i < length; i++) {
            at = { x: at.x + dir.x, y: at.y, z: at.z + dir.z };
            if (!(await advance(at, 1)) || found() || rebased) return report('Dug a gallery');
        }
    }
    return report('Dug a gallery');
}

import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import type { PlannedCell } from '../shapes.ts';
import * as bricks from '../bricks/index.ts';
import type { BlockName, FailureCode, Position } from '../types.ts';
import { type CompanionBot, dimensionOf, entrances, held, isLiquid, isUnderground, nearestInSight, wait, workable } from './shared.ts';
import { isDiggable } from './dig.ts';
import { build } from './build.ts';
import { SPIRAL_RESET_MS } from './explore.ts';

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
}

const galleries = new WeakMap<CompanionBot, Gallery>();

/** The bottom of the staircase dug last, and which way it was going. */
interface Bottom {
    cell: Position;
    forward: { x: number; z: number };
}
const bottoms = new WeakMap<CompanionBot, Bottom>();

/** The bottom of the staircase dug last and the way it went down, if there is one: the way back up, not to be dug under. */
export function staircaseBottom(bot: CompanionBot): Bottom | undefined {
    return bottoms.get(bot);
}
/** How far from the old staircase going back down it beats digging a new one. */
const BOTTOM_REACH = 48;

/**
 * Rock that digging fills the bags with, and how much of it is worth keeping (to fill a hole,
 * make a furnace). A gallery yields a stack every few legs: with the bags full, the ore it is
 * dug for would be left on the ground.
 */
const RUBBLE: Readonly<Record<string, number>> = {
    cobblestone: 64,
    dirt: 32,
    cobbled_deepslate: 0,
    deepslate: 0,
    stone: 0,
    diorite: 0,
    granite: 0,
    andesite: 0,
    tuff: 0,
    gravel: 0,
    calcite: 0,
    netherrack: 0,
};
/** Below this many free slots, the rubble goes. */
const FREE_SLOTS = 6;
/** Long enough to walk on from what was dropped without picking it back up. */
const NO_PICKUP_AFTER_DROP_MS = 10_000;

async function dropRubble(bot: CompanionBot): Promise<void> {
    if (bot.inventory.emptySlotCount() >= FREE_SLOTS) return;
    for (const [item, keep] of Object.entries(RUBBLE)) {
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
        return at(-1)?.boundingBox === 'block' && feetBlock?.boundingBox === 'empty' && head?.boundingBox === 'empty' && !isLiquid(feetBlock) && !isLiquid(head);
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
    const right = { x: -gallery.forward.z, z: gallery.forward.x };

    /** Open a cell (with this much room above it) and step into it. False when the stretch has to stop. */
    const advance = async (target: Position, headroom: number): Promise<boolean> => {
        const cells: PlannedCell[] = [];
        for (let dy = headroom; dy >= 0; dy--) cells.push({ ...target, y: target.y + dy, block: 'air' });
        // A step needs a floor: over a hollow (a cave, an old mineshaft) one is put down first,
        // with the rubble of the dig. Without a block to spare, another way. A short drop (out of a
        // tree, onto a ledge) is no hollow: the bot just steps down it. Short is what the rule of
        // walking lets it fall, from where it stands: a deeper landing is a walk the path-finder
        // only makes by digging under its own feet, which is refused, again and again.
        const from = feet().y;
        const solidBelow = (depth: number) => from - (target.y - depth) <= bricks.MAX_DROP && bot.blockAt(new Vec3(target.x, target.y - depth, target.z))?.boundingBox === 'block';
        const ground = [1, 2, 3, 4].find(solidBelow);
        const hollow = ground === undefined;
        // Where the feet end up: on the step, or at the bottom of the short drop under it.
        const landing = { ...target, y: target.y - ((ground ?? 1) - 1) };
        if (landing.y !== target.y) rebased = true;
        const floor = bot.blockAt(new Vec3(target.x, target.y - 1, target.z));
        if (hollow && !isLiquid(floor)) {
            const filler = FILLERS.find(item => held(bot, item) > 0);
            if (!filler) {
                gallery.forward = right;
                return false;
            }
            cells.push({ ...target, y: target.y - 1, block: filler });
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
            gallery.forward = right;
            return false;
        }
        if (cells.some(cell => isDiggable(bot, cell))) {
            skills.log(bot, 'Could not dig the way through.');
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
                if (await skills.placeBlock(bot, 'torch', landing.x, landing.y, landing.z, 'bottom')) gallery.sinceTorch = 0;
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
        // Going down from the open: remembered as the way back up.
        if (!isUnderground(bot)) entrances.set(bot, start);
        // A staircase started by a pond meets its water on every side: on dry ground first, the
        // nearest there is (the shore, from the bottom of a lake), else a few steps away from the water.
        // Down from there, away from the water: towards a goal across it (a portal room under a lake), the staircase would
        // go under its bed and open into it. The rest of the way is dug level at the bottom, well under the water.
        if (liquidAround(bot, start) && !bot.interrupt_code) {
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
    for (const [dir, length] of [[along, TUNNEL_LEG], [right, TUNNEL_SIDE]] as const) {
        for (let i = 0; i < length; i++) {
            at = { x: at.x + dir.x, y: at.y, z: at.z + dir.z };
            if (!(await advance(at, 1)) || found() || rebased) return report('Dug a gallery');
        }
    }
    return report('Dug a gallery');
}

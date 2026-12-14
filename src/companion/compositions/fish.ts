// Fishing, as a player does it: from the shore, the rod cast into still water a few blocks out, reeled in as soon as
// the bobber dips, again and again until what was wanted is in the bags. What comes up with it (junk, other fish) is
// kept, as anyone keeps it. A treasure only bites in open water: for one, the bot fishes where the water is wide and
// deep enough, or says there is none.
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { ItemName } from '../types.ts';
import { type CompanionBot, held } from './shared.ts';
import { walk } from './sail.ts';
import { gather, lyingAround } from './gather.ts';

/** How far round the bot water to fish in is looked for. */
const WATER_RANGE = 32;
/** The shore is this far from the water cell aimed at, at least and at most: a rod cast from the eyes lands three or four blocks out. */
const SHORE_NEAR = 2;
const SHORE_FAR = 4;
/** The shore stands no higher than this above the water: cast from a cliff, the bobber lands short, on the bank. */
const SHORE_ABOVE = 3;
/** A bite comes five to thirty seconds after the bobber lands: past this, the water is not biting and the rod is reeled in. */
const BITE_MS = 45_000;
/** A bobber that is not floating on water this long after the cast landed on the bank, or hooked a block. */
const LANDED_MS = 2500;
/** Casts in a row that brought nothing up before the spot is given up. */
const MISSES = 4;
/** What was reeled in flies to the angler in about a second; what falls short is picked up. */
const FLIGHT_MS = 1200;
const ROD = 'fishing_rod';

const at = (bot: CompanionBot, x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z));
const named = (bot: CompanionBot, x: number, y: number, z: number, ...names: string[]) => names.includes(at(bot, x, y, z)?.name ?? '');
/** Water that stays, with air above it: what a bobber floats on. */
function stillWater(bot: CompanionBot, cell: Vec3): boolean {
    const block = at(bot, cell.x, cell.y, cell.z);
    return block?.name === 'water' && Number(block.getProperties().level ?? 0) === 0 && named(bot, cell.x, cell.y + 1, cell.z, 'air');
}

/**
 * Open water, as the game reckons it round a bobber: five by five of water, at its level and the one below, and of air
 * the two above (a lily pad lets it be).
 */
export function openWater(isWater: (x: number, y: number, z: number) => boolean, isAir: (x: number, y: number, z: number) => boolean, cell: { x: number; y: number; z: number }): boolean {
    for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
            const x = cell.x + dx;
            const z = cell.z + dz;
            if (!isWater(x, cell.y, z) || !isWater(x, cell.y - 1, z) || !isAir(x, cell.y + 1, z) || !isAir(x, cell.y + 2, z)) return false;
        }
    }
    return true;
}

/** A cell to stand in on the bank of `water`: firm under the feet, room for the body, dry. */
function shoreOf(bot: CompanionBot, water: Vec3): Vec3 | null {
    let best: { cell: Vec3; score: number } | null = null;
    const here = bot.entity.position;
    for (let dx = -SHORE_FAR; dx <= SHORE_FAR; dx++) {
        for (let dz = -SHORE_FAR; dz <= SHORE_FAR; dz++) {
            const flat = Math.max(Math.abs(dx), Math.abs(dz));
            if (flat < SHORE_NEAR) continue;
            for (let dy = 0; dy <= SHORE_ABOVE; dy++) {
                const cell = water.offset(dx, dy + 1, dz);
                const floor = at(bot, cell.x, cell.y - 1, cell.z);
                if (!floor || floor.boundingBox !== 'block') continue;
                if (!named(bot, cell.x, cell.y, cell.z, 'air', 'short_grass', 'fern') || !named(bot, cell.x, cell.y + 1, cell.z, 'air')) continue;
                // Nearer the bot first, then the middle of the cast's reach.
                const score = cell.distanceTo(here) + Math.abs(flat - 3) * 2 + dy;
                if (!best || score < best.score) best = { cell, score };
            }
        }
    }
    return best?.cell ?? null;
}

/** Water to fish in and where to stand to cast into it, nearest first; open water only when `open`. */
function spots(bot: CompanionBot, open: boolean, skip: ReadonlySet<string>): { water: Vec3; shore: Vec3 }[] {
    const id = bot.registry.blocksByName.water?.id;
    if (id === undefined) return [];
    const isWater = (x: number, y: number, z: number) => named(bot, x, y, z, 'water', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant');
    const isAir = (x: number, y: number, z: number) => named(bot, x, y, z, 'air', 'lily_pad');
    const found: { water: Vec3; shore: Vec3 }[] = [];
    for (const cell of bot.findBlocks({ matching: id, maxDistance: WATER_RANGE, count: 400 })) {
        if (found.length >= 4) break;
        if (skip.has(cell.toString()) || !stillWater(bot, cell)) continue;
        if (open && !openWater(isWater, isAir, cell)) continue;
        const shore = shoreOf(bot, cell);
        if (shore) found.push({ water: cell, shore });
    }
    return found;
}

const bobberOf = (bot: CompanionBot): Entity | undefined =>
    Object.values(bot.entities)
        .filter(entity => entity.name === 'fishing_bobber' && entity.position.distanceTo(bot.entity.position) < 24)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];

/** Reel in the line, whatever is on it: the rod is used again with nothing on the hook. */
async function reelIn(bot: CompanionBot): Promise<void> {
    if (!bobberOf(bot) || bot.heldItem?.name !== ROD) return;
    bot.activateItem();
    await bricks.wait(bot, 300);
}

/**
 * One cast into `water`: true when something bit and was reeled in, false when nothing did, or the bobber did not land
 * on the water.
 */
async function cast(bot: CompanionBot, water: Vec3): Promise<boolean> {
    await bot.lookAt(new Vec3(water.x + 0.5, water.y + 1.5, water.z + 0.5), true);
    // mineflayer casts, watches the bobber for the splash of a bite and reels in at once.
    const bite = (bot as CompanionBot & { fish(): Promise<void> }).fish().then(() => true, () => false);
    let landed = false;
    const watched = (async () => {
        await bricks.wait(bot, LANDED_MS);
        const bobber = bobberOf(bot);
        landed = !!bobber && named(bot, Math.floor(bobber.position.x), Math.floor(bobber.position.y), Math.floor(bobber.position.z), 'water');
        if (!landed) return false;
        const started = Date.now();
        while (Date.now() - started < BITE_MS && !bot.interrupt_code) {
            if (!bobberOf(bot)) return false;
            await bricks.wait(bot, 500);
        }
        return false;
    })();
    const bit = await Promise.race([bite, watched]);
    // Nothing bit, or the bot is wanted elsewhere: the line comes back in, and the bobber with it.
    if (!bit) await reelIn(bot);
    await bite;
    return bit;
}

/**
 * Fish until `count` more of `item` is held. No water to fish in around is no failure either: nothing was caught, and
 * the engine looks for water elsewhere. A rod that broke is no failure: the plan makes another.
 */
export async function fish(bot: CompanionBot, item: ItemName, count: number, open: boolean): Promise<void> {
    const start = held(bot, item);
    const got = () => held(bot, item) - start;
    const shunned = new Set<string>();
    let catches = 0;
    while (got() < count && !bot.interrupt_code) {
        if (held(bot, ROD) === 0) break;
        const spot = spots(bot, open, shunned)[0];
        if (!spot) {
            // No failure: the engine counts a gesture that got nothing, and looks for other water once it has failed twice.
            skills.log(bot, open ? `No open water around to fish ${item} in: it takes five by five of water, two deep.` : 'No still water around to fish in.');
            break;
        }
        const there = bot.entity.position.distanceTo(spot.shore.offset(0.5, 0, 0.5)) <= 1;
        if (!there) {
            const walked = await walk(bot, { cell: spot.shore, within: 0 });
            if (!walked.ok) {
                if (bot.interrupt_code) break;
                shunned.add(spot.water.toString());
                continue;
            }
        }
        const holding = await bricks.hold(bot, ROD);
        if (!holding.ok) break;
        let misses = 0;
        while (misses < MISSES && got() < count && !bot.interrupt_code && bot.heldItem?.name === ROD) {
            if (await cast(bot, spot.water)) {
                catches++;
                misses = 0;
                await bricks.wait(bot, FLIGHT_MS);
                if (lyingAround(bot, [item], 8).length > 0) await gather(bot, item, count - got());
            } else misses++;
        }
        if (misses >= MISSES) shunned.add(spot.water.toString());
    }
    await reelIn(bot);
    skills.log(bot, `Fished ${catches} catch(es), got ${got()} ${item}.`);
}

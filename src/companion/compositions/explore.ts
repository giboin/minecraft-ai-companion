import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import * as bricks from '../bricks/index.ts';
import * as skills from '../../agent/library/skills.js';
import { BIOME_HEIGHTS, inBiome, scarceKind } from '../scarce.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, dimensionOf, NEIGHBOURS, SCAN_RANGE, blockInRange, entrances, goals, isLiquid, isUnderground, nearestOfEach, workable } from './shared.ts';
import { forgetNotable, forgetSeen, lastSeen, lookedOver, NOTABLE, noteLookedOver, rememberedNear } from './sightings.ts';

/** How far off the top of the staircase dug down may be and still be the way back up. */
const ENTRANCE_REACH = 256;
import { HUNT_RANGE, nearestMob } from './hunt.ts';
import { ferry } from './sail.ts';
import { trialSpawners, wakeTrialSpawner } from './spawner.ts';
import { tunnel } from './tunnel.ts';
import { menaceKind, menaceOf } from '../threats.ts';

// ---- explore ---------------------------------------------------------------------

const HOP = 40;
const HOP_TIMEOUT_MS = 45_000;
/** Having moved less than this, a hop went nowhere. */
const STUCK_DISTANCE = 4;
/** After this long without exploring, the next search starts a fresh spiral from where the bot stands. */
export const SPIRAL_RESET_MS = 120_000;

interface Spiral {
    origin: { x: number; z: number };
    dimension: string;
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


const MAX_WATER_SKIPS = 8;
/** Hops skipped at most for ground a search for the same already went over: past it the spiral goes on as it is. */
const MAX_LOOKED_SKIPS = 200;

/** How far above the bot's feet the ground of the nether is looked for: its roof is rock a short way up, and only what is under it matters. */
const NETHER_LOOK_UP = 3;
const NETHER_LOOK_DOWN = 48;

/**
 * True when the ground at this spot is water, or lava in the nether (its lakes and seas are all
 * there is to walk over for a long way), as far as the loaded world tells. The nether has a roof
 * over everything: looking down from high above would only meet it, so there the column is read
 * from just over the bot's own level.
 */
function isWater(bot: CompanionBot, spot: { x: number; z: number }): boolean {
    const nether = dimensionOf(bot) === 'the_nether';
    const top = Math.floor(bot.entity.position.y) + (nether ? NETHER_LOOK_UP : 24);
    for (let y = top; y > top - (nether ? NETHER_LOOK_DOWN : 64); y--) {
        const block = bot.blockAt(new Vec3Class(Math.floor(spot.x), y, Math.floor(spot.z)));
        if (!block) return false; // not loaded: no reason to rule it out
        if (block.name === 'water' || block.name === 'seagrass' || block.name === 'kelp' || (nether && block.name === 'lava')) return true;
        if (block.boundingBox === 'block' && !block.name.endsWith('_leaves')) return false;
    }
    return false;
}

/** The step the way back from a spot at sea is walked in, to its shore. */
const SHORE_STEP = 4;

/**
 * The land nearest a spot at sea, within a hop of it: the shore facing that piece of sea. Along a straight coast, the hops out
 * to sea come back to points along it, and the search walks the coast. Null when there is none loaded.
 */
function shoreToward(bot: CompanionBot, spot: { x: number; z: number }): { x: number; z: number } | null {
    for (let ring = SHORE_STEP; ring <= HOP; ring += SHORE_STEP) {
        let best: { x: number; z: number; far: number } | null = null;
        for (let step = 0; step < 8 * (ring / SHORE_STEP); step++) {
            const angle = (step / (8 * (ring / SHORE_STEP))) * 2 * Math.PI;
            const at = { x: spot.x + ring * Math.cos(angle), z: spot.z + ring * Math.sin(angle) };
            if (bot.blockAt(new Vec3Class(Math.floor(at.x), Math.floor(bot.entity.position.y), Math.floor(at.z))) === null || isWater(bot, at)) continue;
            const far = Math.hypot(at.x - spot.x, at.z - spot.z);
            if (!best || far < best.far) best = { ...at, far };
        }
        if (best) return { x: best.x, z: best.z };
    }
    return null;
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

/** How far round the bot the biomes of the loaded chunks are sampled, and how far apart: a biome is wider than the step. */
const BIOME_SCAN = 160;
const BIOME_GRID = 16;

/** The nearest spot of the loaded chunks whose biome's name holds one of the words, or null. The game tells a biome much further than a block is seen. */
export function biomeNear(bot: CompanionBot, words: readonly string[]): Position | null {
    const { x, z } = bot.entity.position;
    let best: { at: Position; away: number } | null = null;
    for (let dx = -BIOME_SCAN; dx <= BIOME_SCAN; dx += BIOME_GRID) {
        for (let dz = -BIOME_SCAN; dz <= BIOME_SCAN; dz += BIOME_GRID) {
            const away = Math.hypot(dx, dz);
            if (best && away >= best.away) continue;
            for (const y of BIOME_HEIGHTS) {
                const biome = bot.blockAt(new Vec3Class(Math.floor(x + dx), y, Math.floor(z + dz)))?.biome?.name ?? null;
                if (inBiome(biome, words)) {
                    best = { at: { x: Math.floor(x + dx), y, z: Math.floor(z + dz) }, away };
                    break;
                }
            }
        }
    }
    return best?.at ?? null;
}

/** A deliberate walk starts the search afresh: the spiral goes on from where the bot stands, not from where it was. */
export function restartSpiral(bot: CompanionBot): void {
    spirals.delete(bot);
}

/** How far a spot used before is still worth walking back to rather than looking around afresh. */
const REMEMBERED_RANGE = 160;
/** How far a notable block seen before (an anvil in a village passed through) is walked back to: rarer than water, it is worth the trip. */
const NOTABLE_RANGE = 512;
/** Legs of the walk back to a spot, each from where the last one's path ended, and the least ground one has to gain. */
const MAX_LEGS_BACK = 6;
const MIN_LEG_GAIN = 4;
/** Close enough to a spot walked back to to tell whether what was noted there is still there. */
const ARRIVED_BACK = 8;
/** Walks back to a block of note that fell short, before it is given up. */
const MAX_MISSES = 2;
const misses = new WeakMap<CompanionBot, Map<string, number>>();

/**
 * Walk back to the nearest spot where one of the blocks was used, not too far. True when one of them is in sight once there;
 * a spot with nothing of it left is forgotten.
 */
async function backToWhereSeen(bot: CompanionBot, searchFor: readonly string[], found: () => string | undefined): Promise<boolean> {
    const here = bot.entity.position;
    const spots = searchFor
        .map(block => ({ kind: workable(block), at: lastSeen(bot, workable(block)) }))
        .flatMap(({ kind, at }) => (at ? [{ kind, at, far: here.distanceTo(new Vec3Class(at.x, at.y, at.z)) }] : []))
        // Explored for, it is out of sight from here, close or not (water down in a hollow): unless the bot stands on the spot.
        .filter(spot => spot.far > 4 && spot.far <= REMEMBERED_RANGE)
        .sort((a, b) => a.far - b.far);
    // Else one of them seen on the way, even if never used: a block of note, kept as its chunk loaded (sightings.ts).
    const notable = spots[0] ? null : rememberedNear(bot, searchFor, NOTABLE_RANGE);
    const spot = spots[0] ?? (notable && { ...notable, far: here.distanceTo(new Vec3Class(notable.at.x, notable.at.y, notable.at.z)) });
    if (!spot || spot.far <= 4) return false;
    skills.log(bot, notable ? `Going back to the ${spot.kind} I saw.` : `Going back to where I found ${spot.kind.split(':')[0]}.`);
    // A way it knows to be there: dug or built if need be, as any walk with a purpose. A long one ends where the path-finder's
    // search did, short of it (on the surface over trial chambers, 85 blocks above their spawner): walked on from there while it
    // gains ground.
    const target = new Vec3Class(spot.at.x, spot.at.y, spot.at.z);
    let left = here.distanceTo(target);
    for (let leg = 0; leg < MAX_LEGS_BACK; leg++) {
        await bricks.goTo(bot, { cell: spot.at, within: 4 });
        if (bot.interrupt_code) return false;
        let now = bot.entity.position.distanceTo(target);
        if (now <= ARRIVED_BACK) break;
        // The path-finder digs no well under its own feet: over a spawner of trial chambers far below, it went no further than
        // the surface. A staircase is dug down toward it instead, as a miner goes down for ore, and the walk goes on from its foot.
        if (now > left - MIN_LEG_GAIN && target.y < bot.entity.position.y - ARRIVED_BACK) {
            await tunnel(bot, [spot.kind], target.y, spot.at);
            if (bot.interrupt_code) return false;
            now = bot.entity.position.distanceTo(target);
        }
        if (now > left - MIN_LEG_GAIN) break;
        left = now;
    }
    const sighted = found();
    // Gone, or there but no use to this search (out of sight in the rock): not walked back to again. Still there, it is
    // noted again the next time its chunk loads. Not reached, it says nothing of the block: kept.
    const reached = bot.entity.position.distanceTo(target) <= ARRIVED_BACK;
    // Twice not reached, it is out of this bot's way: the spiral goes on elsewhere rather than to it at every hop.
    const key = `${spot.at.x},${spot.at.y},${spot.at.z}`;
    const missed = misses.get(bot) ?? new Map<string, number>();
    misses.set(bot, missed);
    if (notable && !reached) missed.set(key, (missed.get(key) ?? 0) + 1);
    if (!sighted && notable && (reached || (missed.get(key) ?? 0) >= MAX_MISSES)) forgetNotable(bot, notable.kind, notable.at);
    else if (!sighted && !notable) forgetSeen(bot, spot.kind);
    return sighted !== undefined;
}

/** Within this of the walls of a structure seen, the bot is at it: what lives there is looked for from here, or further in. */
const AT_THE_WALLS = 12;
/** A building stands over the trees: seen from further than a block on the ground (a mansion, from the edge of its forest). */
const BUILDING_SIGHT = 128;

/**
 * What lives in a structure (a mansion's evokers, a fortress's blazes) is looked for in it, as a player who sees the building
 * walks up to it: its blocks in sight (`builtOf` of the habitat) on ground this search has not looked over, the bot goes up to the
 * nearest, before any hop of the spiral. Ground looked over is skipped, so that one search after another walks it further in, wing
 * after wing. Seen: a bot in the dark forest, a mansion sixty blocks off, spiralled away from it into a cave.
 */
async function intoStructureSeen(bot: CompanionBot, searchFor: readonly string[], found: () => string | undefined): Promise<boolean> {
    const built = [...new Set(searchFor.flatMap(sought => scarceKind(sought)?.habitat?.builtOf ?? []))].filter(block => !NOTABLE.includes(block) && bot.registry.blocksByName[block] !== undefined);
    if (built.length === 0) return false;
    const here = bot.entity.position;
    const walls = [...nearestOfEach(bot, built, BUILDING_SIGHT).values()].filter(at => !lookedOver(bot, searchFor, at, true)).sort((a, b) => a.distanceTo(here) - b.distanceTo(here));
    const nearest = walls[0];
    if (!nearest || nearest.distanceTo(here) <= AT_THE_WALLS) return false;
    skills.log(bot, `Going up to the ${bot.blockAt(nearest)?.name ?? 'building'} I see: ${searchFor.join(' or ')} live there.`);
    await bricks.goTo(bot, { cell: { x: nearest.x, y: nearest.y, z: nearest.z }, within: 4 });
    if (bot.interrupt_code) return true;
    if (!found()) noteLookedOver(bot, searchFor);
    return true;
}

/**
 * One hop of an outward spiral, cut short as soon as one of the blocks or animals is in range. 'spent' when what is sought
 * only comes out of trial spawners and every one of them around was beaten: nothing comes of them for a while.
 */
export async function explore(bot: CompanionBot, searchFor: readonly string[], kind: 'blocks' | 'mobs'): Promise<FailureCode | undefined> {
    const found = () =>
        kind === 'mobs'
            ? nearestMob(bot, searchFor, HUNT_RANGE)?.name
            // A liquid counts at its source, as the engine sees it: stopping on running water sends it back out.
            : searchFor.find(block => blockInRange(bot, workable(block), SCAN_RANGE));
    // What a trial spawner makes (a breeze) comes when a player walks up to it: the spawner is gone to before any hop.
    if (kind === 'mobs') {
        const woken = await wakeTrialSpawner(bot, searchFor, found);
        if (woken === 'spent') {
            skills.log(bot, `Every trial spawner around that makes ${searchFor.join(' or ')} was beaten, and rests.`);
            return 'spent';
        }
        if (woken === 'went') return undefined;
        // None in the loaded world: one noted before (the spawner of chambers whose chunk loaded on a walk, sightings.ts) is gone
        // back to, dug down to if need be, as for a block. Without the seed, that is how a breeze's chambers are found.
        const homes = searchFor.flatMap(sought => scarceKind(sought)?.habitat?.builtOf ?? []).filter(block => NOTABLE.includes(block));
        if (homes.length > 0 && (await backToWhereSeen(bot, homes, () => (trialSpawners(bot, searchFor).length > 0 ? 'trial_spawner' : undefined)))) return undefined;
        if (await intoStructureSeen(bot, searchFor, found)) return undefined;
    }
    // The nether is all underground by the look of it, and the way is along its caves: nothing to climb out of (its
    // roof is bedrock, and a staircase dug up to it ends in the void above the world).
    const inNether = dimensionOf(bot) === 'the_nether';
    // Nor is the bot taken up out of where what it looks for lives, deep down (the slimes of a slime chunk, trial chambers):
    // a breeze search that climbed to the surface left the chambers it had dug down to.
    const lowest = Math.max(...searchFor.map(sought => scarceKind(sought)?.habitat?.below ?? -Infinity));
    const down = kind === 'mobs' && bot.entity.position.y <= lowest;
    if (!inNether && !down && isUnderground(bot)) {
        // Back up the staircase it came down by, when it knows where that began: a way all open.
        const entrance = entrances.get(bot);
        if (entrance && bot.entity.position.distanceTo(new Vec3Class(entrance.x, entrance.y, entrance.z)) <= ENTRANCE_REACH) {
            await bricks.goTo(bot, { cell: entrance, within: 1 });
            if (bot.interrupt_code || found()) return undefined;
        }
    }
    if (!inNether && !down && isUnderground(bot)) {
        // With no pickaxe left the way up is dug by hand: slow, but it beats staying down there.
        if (bot.inventory.items().some(stack => stack.name.endsWith('_pickaxe'))) await skills.goToSurface(bot);
        else await climbOut(bot);
        if (bot.interrupt_code || found()) return undefined;
    }

    // Back where one of them was used before, now out of sight from here: the river the last bucket was filled at.
    if (kind === 'blocks' && (await backToWhereSeen(bot, searchFor, found))) return undefined;

    const here = bot.entity.position;
    let spiral = spirals.get(bot);
    // Nor one the bot was taken away from (a portal, a death, a teleport): a spiral round where it spawned was walked back to
    // from eight thousand blocks off. Its hops never take the bot further than a couple of them past its last ring.
    const away = spiral && (spiral.dimension !== dimensionOf(bot) || Math.hypot(here.x - spiral.origin.x, here.z - spiral.origin.z) > (Math.sqrt(spiral.hop) + 2) * HOP);
    if (!spiral || away || Date.now() - spiral.lastHopAt > SPIRAL_RESET_MS) {
        spiral = { origin: { x: here.x, z: here.z }, dimension: dimensionOf(bot), hop: 0, lastHopAt: 0 };
        spirals.set(bot, spiral);
    }
    // Nothing to find out at sea: skip the hops that would end in water. Nor on ground a search for the same went over
    // before, this one or one before a restart (Baritone's ExploreProcess): what is wanted is where the bot has not looked.
    let target = { x: here.x, z: here.z };
    let looked = 0;
    const wet = kind === 'mobs' && searchFor.some(sought => menaceOf(menaceKind([sought])).waterbound === true);
    for (let water = 0; water < MAX_WATER_SKIPS; ) {
        const cell = spiralCell(spiral.hop++);
        target = { x: spiral.origin.x + cell.x * HOP, z: spiral.origin.z + cell.z * HOP };
        if (looked < MAX_LOOKED_SKIPS && lookedOver(bot, searchFor, target, kind === 'mobs')) {
            looked++;
            continue;
        }
        if (!isWater(bot, target)) break;
        // What keeps to the water (a drowned) is looked for from the shore facing that piece of sea: from there the eyes reach
        // out over it, and it is drawn up to the shallows. Skipped, the hops of a search for drowned walked it inland.
        const shore = wet ? shoreToward(bot, target) : null;
        if (shore && Math.hypot(shore.x - here.x, shore.z - here.z) >= HOP / 2) {
            target = shore;
            break;
        }
        water++;
        console.log(`[explore] x:${Math.round(target.x)} z:${Math.round(target.z)} is water, skipped`);
    }
    if (looked > 0) console.log(`[explore] ${looked} hop(s) over ground already looked over, skipped`);
    spiral.lastHopAt = Date.now();

    // A lake in the way is rowed across when there is a boat: the hop goes on from the other shore.
    await ferry(bot, target, 0);
    if (bot.interrupt_code) return undefined;

    let sighted: string | undefined;
    const started = Date.now();
    // What the eyes went over on the way, with nothing of it in sight, is not looked over again. Not down a cave: the ground above was not seen.
    const lookingOver = () => {
        if (!sighted && (inNether || !isUnderground(bot))) noteLookedOver(bot, searchFor);
    };
    const watcher = setInterval(() => {
        sighted = found();
        lookingOver();
        if (sighted || Date.now() - started > HOP_TIMEOUT_MS) bot.pathfinder.stop();
    }, 1000);
    const from = bot.entity.position.clone();
    try {
        // Looking around leaves no trace: no block broken, none placed to bridge or climb, and no swimming across. Nor a
        // walk on the bed of the sea, which the walk's own movements make dear: under the ice of a frozen sea it had no
        // way up for air, and it took forty seconds to a hop.
        const movements = bricks.movementsFor(bot, bricks.LIGHT_FOOTED);
        // In the library, missing from its type declarations.
        (movements as unknown as { liquidCost: number }).liquidCost = 20;
        bot.pathfinder.setMovements(movements);
        await bot.pathfinder.goto(new goals.GoalXZ(target.x, target.z));
    } catch {
        // The pathfinder rejects when stopped or when there is no way: the next hop goes elsewhere.
    }
    // Hemmed in (down the pit it has just mined, say): this once, dig or build the way out. Not in the nether: all of
    // it is rock to dig, a hop that went nowhere cost a tunnel of hundreds of blocks and the pickaxe (seen in play),
    // and the next hop starts from elsewhere.
    const stuck = bot.entity.position.distanceTo(from) < STUCK_DISTANCE;
    if (stuck && !inNether && !sighted && !bot.interrupt_code && Date.now() - started < HOP_TIMEOUT_MS) {
        try {
            await skills.goToGoal(bot, new goals.GoalXZ(target.x, target.z));
        } catch {
            // Stopped by the watcher, or truly no way.
        }
    }
    clearInterval(watcher);
    sighted ??= found();
    lookingOver();
    skills.log(bot, sighted ? `Explored and found ${sighted}.` : `Explored to x:${Math.round(bot.entity.position.x)} z:${Math.round(bot.entity.position.z)}, nothing found yet.`);
    // A hop that did not move the bot at all says so: the engine gives the search up after a few of them. Said nothing, a bot
    // respawned on a platform it had no way down from went through a hop every second, each failing at once, for minutes.
    if (!sighted && !bot.interrupt_code && bot.entity.position.distanceTo(from) < STUCK_DISTANCE) return 'unreachable';
    return undefined;
}

/** True when nothing solid stands between the bot's eyes and a point (a mob's feet, raised to its middle). */
export function inLineOfSight(bot: CompanionBot, target: Vec3, height = 2): boolean {
    const from = bot.entity.position.offset(0, 1.6, 0);
    // The middle of the body: a block above the feet of a guardian (less than one high) was in the ceiling of the monument it
    // swam along, and the one shooting the bot was taken for one behind a wall.
    const to = target.offset(0, height / 2, 0);
    const distance = from.distanceTo(to);
    const steps = Math.ceil(distance * 2);
    for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const point = new Vec3Class(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t);
        if (bot.blockAt(point)?.boundingBox === 'block') return false;
    }
    return true;
}

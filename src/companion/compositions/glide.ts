// ---- glide -------------------------------------------------------------------------------
//
// A player who has wings and rockets does not walk a long way: they put the wings on, jump, light a
// rocket and fly, high over the land, and come down where they were going. The bot does the same
// before a long walk, when it carries an elytra that still has the flight in it and the rockets the
// way wants (`FLIGHT` in knowledge.ts): the way through the air is planned in legs (airway.ts, again
// as the world loads ahead), flown by the brick (bricks/fly.ts), and the last leg ends on a block of
// open ground near the goal. A flight left with nobody steering it (an interruption, a restart, the
// rockets run out) is brought down by a reflex of the body, wherever the ground under it is safe.
import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { acrossVoid, FLIGHT, rocketsFor } from '../engine/knowledge.ts';
import { AirMap, type AirPoint, type Airspace, airway } from './airway.ts';
import { type CompanionBot, dimensionOf, wait } from './shared.ts';

/** A leg of the way flown before it is planned again: the world loads ahead as the bot goes. */
const LEG = 160;
/** Legs of one journey at most. */
const MAX_LEGS = 40;
/** Nearer than this to the goal, the block to land on is chosen, and the last leg ends on it. */
const LAND_PLAN = 96;
/** How far round the goal a block to land on is looked for. */
const LAND_ROUND = 12;
/** How high over the block to land on the last leg ends: from there, the parachute (bricks/fly.ts). */
const OVER_LANDING = 12;
/** How high over the highest ground on the way a leg flies. */
const CRUISE_OVER = 24;
/** Time for a way, on the ground and in the air: in flight the physics waits on the search. */
const PLAN_MS_GROUND = 400;
const PLAN_MS_AIR = 40;
/** A landing nobody steers is looked for this far round, and chosen again this often. */
const RESCUE_ROUND = 32;
const RESCUE_EVERY_MS = 3000;
/** How long a landing left to the reflex is waited for. */
const RESCUE_WAIT_MS = 90_000;

/** What nobody lands on: it burns, pricks or gives way, or it is a tree's crown (the walk down from it is a fall). */
const NO_LANDING = /^(lava|fire|soul_fire|magma_block|cactus|sweet_berry_bush|powder_snow|campfire|soul_campfire|wither_rose|pointed_dripstone)$|_leaves$/;

/** The world as the air planner reads it: what stops a body, and how high the bot's world goes. */
function airspaceOf(bot: CompanionBot): Airspace {
    const height = (bot.game as { height?: number; minY?: number } | undefined) ?? {};
    const bottom = height.minY ?? (dimensionOf(bot) === 'overworld' ? -64 : 0);
    // The nether's roof is bedrock at 123 to 127: the body flies under it.
    const top = dimensionOf(bot) === 'the_nether' ? 120 : bottom + (height.height ?? 384);
    const at = new Vec3(0, 0, 0);
    return {
        bottom,
        top,
        solid: (x, y, z) => {
            const block = bot.blockAt(at.set(x, y, z), false);
            if (!block) return null;
            return block.boundingBox === 'block' || block.name === 'lava';
        },
    };
}

/** Where a column's ground is, coming down from `from`: the block a body would land on, or null (rock at `from`, the void, unloaded). */
function groundOf(bot: CompanionBot, x: number, z: number, from: number, bottom: number): { readonly y: number; readonly name: string } | null {
    const at = new Vec3(x, from, z);
    const first = bot.blockAt(at, false);
    if (!first || first.boundingBox === 'block') return null;
    for (let y = from - 1; y >= bottom; y--) {
        const block = bot.blockAt(at.set(x, y, z), false);
        if (!block) return null;
        if (block.boundingBox === 'block' || block.name === 'water' || block.name === 'lava') return { y, name: block.name };
    }
    return null;
}

/**
 * The block to come down on near `to`: open to the air over it from `from` down, dry, nothing that burns or pricks, and not a tree's
 * crown; the nearest to `to` (and, when its height is told, the one nearest that height), water only when nothing else is near.
 */
export function landingNear(bot: CompanionBot, to: { readonly x: number; readonly y?: number; readonly z: number }, from: number, round = LAND_ROUND): bricks.Cell | null {
    const { bottom, top } = airspaceOf(bot);
    const start = Math.min(Math.floor(from), top - 1);
    let best: { cell: bricks.Cell; score: number } | null = null;
    const cx = Math.floor(to.x);
    const cz = Math.floor(to.z);
    for (let dx = -round; dx <= round; dx++) {
        for (let dz = -round; dz <= round; dz++) {
            const far = Math.hypot(dx, dz);
            if (far > round) continue;
            const ground = groundOf(bot, cx + dx, cz + dz, start, bottom);
            if (!ground || NO_LANDING.test(ground.name) || start - ground.y < 4) continue;
            const score = far + (ground.name === 'water' ? 3 * round : 0) + (to.y === undefined ? 0 : Math.abs(ground.y + 1 - to.y) * 0.5);
            if (!best || score < best.score) best = { cell: { x: cx + dx, y: ground.y, z: cz + dz }, score };
        }
    }
    // Only water near a goal on land: dry ground a little further is better, the walk from it is short. A goal out at sea is
    // come down on in the water.
    const wet = (cell: bricks.Cell | undefined) => cell !== undefined && bot.blockAt(new Vec3(cell.x, cell.y, cell.z), false)?.name === 'water';
    if (best && wet(best.cell) && groundOf(bot, cx, cz, start, bottom)?.name !== 'water' && round < LAND_ROUND * 3) return landingNear(bot, to, from, round * 3) ?? best.cell;
    return best?.cell ?? null;
}

/** The height a leg towards a far goal flies at: over the highest ground seen on the straight line, under the world's roof. */
function cruiseHeight(bot: CompanionBot, to: { readonly x: number; readonly z: number }): number {
    const { bottom, top } = airspaceOf(bot);
    const here = bot.entity.position;
    if (dimensionOf(bot) === 'the_nether') return Math.min(top - 8, Math.max(here.y, 40));
    let highest = here.y;
    const length = Math.hypot(to.x - here.x, to.z - here.z);
    for (let along = 0; along <= length; along += 8) {
        const x = Math.floor(here.x + ((to.x - here.x) * along) / (length || 1));
        const z = Math.floor(here.z + ((to.z - here.z) * along) / (length || 1));
        const ground = groundOf(bot, x, z, top - 1, bottom);
        if (ground) highest = Math.max(highest, ground.y);
    }
    return Math.min(top - 8, highest + CRUISE_OVER);
}

/** The pair of wings to fly with: worn, or in the bags, with the flight in it that `seconds` want. */
function wingsFor(bot: CompanionBot, seconds: number) {
    const worn = bot.inventory.slots[6];
    if (worn?.name === FLIGHT.wings && bricks.flightLeft(bot, worn) >= seconds) return worn;
    return bot.inventory.items().find(item => item.name === FLIGHT.wings && bricks.flightLeft(bot, item) >= seconds);
}

/** The points of a way as far as one leg goes. */
function legOf(from: AirPoint, points: readonly AirPoint[]): AirPoint[] {
    const leg: AirPoint[] = [];
    let at = from;
    let flown = 0;
    for (const point of points) {
        flown += Math.hypot(point.x - at.x, point.y - at.y, point.z - at.z);
        leg.push(point);
        at = point;
        if (flown >= LEG) break;
    }
    return leg;
}

/**
 * Before a long walk: with wings that hold out and the rockets the way wants, fly to `to` and come down on open ground near it.
 * True when the bot flew (it may still be short of the goal: the walk goes on from where it landed); false when it did not take
 * off, and the walk goes on as before.
 */
export async function soar(bot: CompanionBot, to: { readonly x: number; readonly y?: number; readonly z: number }, within = 0): Promise<boolean> {
    if (bot.interrupt_code || bricks.airborne(bot) || bot.vehicle) return false;
    const here = bot.entity.position;
    const away = Math.hypot(to.x - here.x, to.z - here.z);
    if (away < Math.max(FLIGHT.from, within)) return false;
    const wings = wingsFor(bot, away / FLIGHT.pace + 30);
    if (!wings) return false;
    const overVoid = dimensionOf(bot) === 'the_end' && acrossVoid(here, to);
    const wanted = rocketsFor(away, overVoid ? 'over_void' : dimensionOf(bot) === 'the_nether' ? 'under_roof' : 'open');
    const rockets = bricks.rocketsOf(bot);
    if (rockets < wanted) {
        console.log(`[glide] ${rockets} rocket(s) for ${away.toFixed(0)} blocks, ${wanted} wanted: on foot`);
        return false;
    }
    if (bot.entity.isInWater) return false;
    if (!bricks.wingsWorn(bot)) {
        try {
            await bot.equip(wings, 'torso');
        } catch (err) {
            console.log(`[glide] the wings did not go on: ${(err as Error).message}`);
            return false;
        }
        if (!bricks.wingsWorn(bot)) return false;
    }
    console.log(`[glide] flying to ${Math.round(to.x)}, ${Math.round(to.z)}: ${away.toFixed(0)} blocks, ${rockets} rockets`);
    const map = new AirMap(airspaceOf(bot));
    let flew = false;
    for (let leg = 0; leg < MAX_LEGS && !bot.interrupt_code; leg++) {
        const from = bot.entity.position.clone();
        const left = Math.hypot(to.x - from.x, to.z - from.z);
        const landing = left < LAND_PLAN ? landingNear(bot, to, Math.max(from.y, (to.y ?? from.y) + OVER_LANDING)) : null;
        const goal: AirPoint = landing ? { x: landing.x + 0.5, y: landing.y + 1 + OVER_LANDING, z: landing.z + 0.5 } : { x: to.x, y: cruiseHeight(bot, to), z: to.z };
        const way = airway(map, from, goal, !landing, bricks.airborne(bot) ? PLAN_MS_AIR : PLAN_MS_GROUND);
        if (!way || way.points.length === 0) {
            console.log(`[glide] no way through the air from ${from.floored()}`);
            break;
        }
        // The last leg: the way reaches the air over the block to land on, and comes down on it.
        const last = landing !== null && way.reached && legOf(from, way.points).length === way.points.length;
        const flown = await bricks.fly(bot, last ? way.points : legOf(from, way.points), last ? landing : null);
        flew ||= flown.ok || bot.entity.position.distanceTo(from) > 8;
        if (!flown.ok || last) break;
    }
    // Still in the air (rockets run out, no way on): the reflex brings it down, and the walk goes on from there. Interrupted, the
    // action ends at once (Mindcraft kills an action that does not stop within seconds) and the reflex lands the bot all the same.
    for (const since = Date.now(); bricks.airborne(bot) && !bot.interrupt_code && Date.now() - since < RESCUE_WAIT_MS; ) await wait(250);
    return flew;
}

const watched = new WeakSet<object>();

/**
 * A flight nobody steers is landed by a reflex of the body: whatever else the bot does (the engine took over from an interrupted
 * flight, the agent restarted in the air, the rockets ran out), on every tick of the physics while it glides and no brick steers,
 * it comes down on the nearest safe ground under it as on a parachute, rockets lit to reach it if need be. Once per bot.
 */
export function watchGlide(bot: CompanionBot): void {
    if (watched.has(bot) || typeof bot.on !== 'function') return;
    watched.add(bot);
    const state = { lastRocket: -Infinity, evading: 0 } as Parameters<typeof bricks.steer>[2];
    let landing: bricks.Cell | null = null;
    let chosen = 0;
    let rescuing = false;
    bot.on('physicsTick', () => {
        if (!bricks.airborne(bot)) {
            if (rescuing) console.log(`[glide] landed by reflex at ${bot.entity.position.floored()}`);
            rescuing = false;
            landing = null;
            return;
        }
        // The brick took the flight back (a new flight begun from the air): the reflex lets go.
        if (bricks.piloted(bot)) {
            rescuing = false;
            return;
        }
        const here = bot.entity.position;
        if (!rescuing) {
            rescuing = true;
            console.log(`[glide] nobody steers the flight at ${here.floored()}: coming down`);
        }
        if (!landing || Date.now() - chosen > RESCUE_EVERY_MS) {
            chosen = Date.now();
            // Ahead of the body, where its speed takes it, rather than behind.
            const ahead = { x: here.x + bot.entity.velocity.x * 20, z: here.z + bot.entity.velocity.z * 20 };
            landing = landingNear(bot, ahead, here.y + 2, RESCUE_ROUND) ?? landing;
        }
        const aim = landing ? { x: landing.x + 0.5, y: landing.y + 1, z: landing.z + 0.5 } : { x: here.x + bot.entity.velocity.x * 40, y: here.y, z: here.z + bot.entity.velocity.z * 40 };
        bricks.steer(bot, { aim, landing }, state, true);
    });
}

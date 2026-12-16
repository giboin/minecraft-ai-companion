// Brick 24: fly, wings worn, through points in the air, and come down on a block.
//
// The game leaves a glider's flight to its client, as it does a walk: mineflayer moves the bot by
// the game's rules of flight (prismarine-physics), and the brick only does what a player's hands do,
// the way the head is turned and when a rocket is lit. Where a look would take the body is worked
// out before it is taken, by running the same physics ahead a second or two: a look that ends in a
// wall is traded for one that does not (Baritone's elytra flight steers the same way, by trying looks
// in a simulation; this is written anew). The way itself is the caller's (compositions/airway.ts).
//
// The game's flight, as measured in its physics: a rocket drives the body along its look at a block
// and a half a tick; without one, looking level glides at about as much, sinking a block every seven;
// looking up bleeds the speed off, and held up a fifth of a right angle the body sinks a block and a
// half a second at a walking pace, which turns where it looks: a parachute, on which it comes down
// without harm, a wall met at that pace included. Looking up half a right angle sinks three times as fast, as softly.
import { createRequire } from 'node:module';
import type { Item } from 'prismarine-item';
import { Vec3 } from 'vec3';
import { trace } from './trace.ts';
import { type BrickBot, type Cell, type Done, done, failed } from './types.ts';

const require = createRequire(import.meta.url);

/** The slot of the chest, where the wings are worn. */
const TORSO = 6;
const DEGREE = Math.PI / 180;

/** How far from a point of the way it counts as passed. */
const PASSED = 6;
/** Points of the way further on looked at each tick, for one already in a straight line of free air. */
const AHEAD = 3;
/** The steepest a body is aimed down and up at a point of the way: steeper down, it goes too fast to turn; up, it stalls. */
const STEEPEST_DOWN = -35 * DEGREE;
const STEEPEST_UP = 45 * DEGREE;
/** Without a rocket, looking up more than this bleeds the speed: a rocket is lit to climb. */
const CLIMBING = 12 * DEGREE;
/** Slower than this, in blocks a tick, a rocket is lit: a glide that slow is falling. */
const SLOW = 1;
/** Between two rockets at least: the server takes a moment to tie the last one to the bot. */
const ROCKET_EVERY_MS = 500;
/** How far ahead, in ticks, a look is tried in the simulation: forty blocks at a rocket's speed. */
const FORESIGHT = 30;
/** The looks tried when the one wanted ends in rock: turns from the way, and pitches, in degrees. */
const TURNS = [0, 45, -45, 90, -90, 180];
const PITCHES = [0, 25, 45, -25];
/** Ticks an evasive look is held before the wanted one is tried again. */
const EVADE_TICKS = 4;
/** Within this, horizontally, of the block it lands on, the body comes down to it. */
const APPROACH = 48;
/** The parachute: high over the block, looking up half a right angle (three and a half blocks a second); near it, a fifth (a block and a half). */
const SINK_FAST = 45 * DEGREE;
const SINK_SOFT = 20 * DEGREE;
const SOFT_BELOW = 10;
/** Landed this near the block it was to come down on is landed on it. */
const LANDED_WITHIN = 4;
/** How long the wings are given to open after a jump, and the server to say so. */
const OPEN_TICKS = 12;
/** How high over the jump the body climbs before it heads along the way, and for how long at most. */
const CLIMB_OUT = 10;
const CLIMB_OUT_MS = 4000;
/** The least it climbs before the way is looked at: a jump's height is still among the grass and the fences. */
const CLIMB_LEAST = 3;
/** Room over the head to open the wings in: a jump and the first stroke. */
const HEADROOM = 3;

// ---- the wings and the rockets ----------------------------------------------------------

/**
 * The game's flag of a body gliding, as the server last told it, out of water: the server leaves the flag up on a body that came
 * down in water, which swims there and glides no more (the physics moves it as a swimmer).
 */
export const airborne = (bot: BrickBot): boolean => (bot.entity as { elytraFlying?: boolean } | undefined)?.elytraFlying === true && bot.entity.isInWater !== true;

/** The wings worn, when they still open: the game will not open a pair with one point of wear left. */
export function wingsWorn(bot: BrickBot): boolean {
    const item = bot.inventory.slots[TORSO];
    return item?.name === 'elytra' && opens(bot, item);
}

/** A pair of wings that still opens, and how many seconds of flight it has left (one point of wear a second). */
export function flightLeft(bot: BrickBot, item: Item): number {
    const max = bot.registry.itemsByName.elytra?.maxDurability ?? 432;
    let used = 0;
    try {
        used = item.durabilityUsed ?? 0;
    } catch {
        used = 0;
    }
    return Math.max(0, max - used - 1);
}

const opens = (bot: BrickBot, item: Item) => flightLeft(bot, item) > 0;

/** A rocket that only pushes. One with stars bursts on whoever lights it, wings or not. */
export function isPlainRocket(item: Item): boolean {
    if (item.name !== 'firework_rocket') return false;
    const components = (item as unknown as { components?: readonly { type?: string; data?: { explosions?: readonly unknown[] } }[] }).components ?? [];
    const fireworks = components.find(component => component.type === 'fireworks');
    return (fireworks?.data?.explosions?.length ?? 0) === 0;
}

/** The plain rockets carried. */
export const rocketsOf = (bot: BrickBot): number => bot.inventory.items().reduce((sum, stack) => sum + (isPlainRocket(stack) ? stack.count : 0), 0);

// ---- choosing the look ---------------------------------------------------------------------

/** The body as prismarine-physics moves it: what a look is tried on. */
export interface SimBody {
    pos: Vec3;
    vel: Vec3;
    yaw: number;
    pitch: number;
    onGround: boolean;
    elytraFlying: boolean;
    isCollidedHorizontally: boolean;
    fireworkRocketDuration: number;
    isInLava?: boolean;
}

/** The world a look is tried in: a copy of the body as it is now, and a tick of the game's physics. */
export interface Sky {
    body(): SimBody;
    step(body: SimBody): void;
}

export interface Look {
    readonly yaw: number;
    readonly pitch: number;
    /** A rocket is lit with it. */
    readonly rocket: boolean;
}

export interface Bearing {
    /** The point flown at. */
    readonly aim: { readonly x: number; readonly y: number; readonly z: number };
    /** The block to come down on, when this is the end of the flight. */
    readonly landing: Cell | null;
    /** Whether a rocket may be lit now: one carried, none burning, the last one long enough ago. */
    readonly canRocket: boolean;
}

/** The game's yaw of a look from one point to another (mineflayer's: 0 is north, a quarter turn west is positive). */
const yawTo = (from: { x: number; z: number }, to: { x: number; z: number }) => Math.atan2(-(to.x - from.x), -(to.z - from.z));

/** Whether a look, held for `FORESIGHT` ticks, keeps out of rock and lava: the tick it would hit something, or null. */
function hitWith(sky: Sky, look: Look, rocketTicks: number): { readonly at: number | null; readonly end: Vec3 } {
    const body = sky.body();
    body.yaw = look.yaw;
    body.pitch = look.pitch;
    if (look.rocket) body.fireworkRocketDuration = Math.max(body.fireworkRocketDuration, rocketTicks);
    for (let tick = 1; tick <= FORESIGHT; tick++) {
        sky.step(body);
        if (body.isCollidedHorizontally || body.onGround || !body.elytraFlying || body.isInLava) return { at: tick, end: body.pos };
    }
    return { at: null, end: body.pos };
}

/** Whether a glide straight at `aim`, with no rocket lit, keeps clear of everything for the simulation's span. */
function wayClear(sky: Sky, aim: { readonly x: number; readonly y: number; readonly z: number }): boolean {
    const here = sky.body().pos;
    const pitch = Math.max(STEEPEST_DOWN, Math.min(STEEPEST_UP, Math.atan2(aim.y - here.y, Math.hypot(aim.x - here.x, aim.z - here.z))));
    return hitWith(sky, { yaw: yawTo(here, aim), pitch, rocket: false }, 0).at === null;
}

/** The ticks a rocket burns for, as mineflayer reckons a plain one: a short flight, the shortest of its random draw. */
const ROCKET_TICKS = 20;

/**
 * Where to look this tick, and whether to light a rocket, to fly at `aim`, or to come down on `landing` once near it. Pure: what
 * the body would do is asked of `sky`. Coming down, the parachute is steered at the block (a wall met at its pace does no harm);
 * on the way, the look at the point is kept when the simulation says it keeps out of rock, else the nearest look that does.
 */
export function chooseLook(sky: Sky, bearing: Bearing): Look {
    const body = sky.body();
    const here = body.pos;
    const { aim, landing } = bearing;
    if (landing) {
        const top = { x: landing.x + 0.5, y: landing.y + 1, z: landing.z + 0.5 };
        const far = Math.hypot(top.x - here.x, top.z - here.z);
        if (far < APPROACH) {
            const over = here.y - top.y;
            // Right over it, the look is not turned round and round: the body sinks where it is.
            const yaw = far < 0.5 ? body.yaw : yawTo(here, top);
            return { yaw, pitch: over > SOFT_BELOW ? SINK_FAST : SINK_SOFT, rocket: false };
        }
    }
    const level = Math.hypot(aim.x - here.x, aim.z - here.z);
    const yaw = yawTo(here, aim);
    const wanted = Math.max(STEEPEST_DOWN, Math.min(STEEPEST_UP, Math.atan2(aim.y - here.y, level)));
    const speed = Math.hypot(body.vel.x, body.vel.z);
    const burning = body.fireworkRocketDuration > 0;
    const rocket = bearing.canRocket && !burning && (speed < SLOW || wanted > CLIMBING);
    // Without a rocket, a look up bleeds the speed that keeps the body up: level, then, until one burns.
    const pitch = burning || rocket ? wanted : Math.min(wanted, bearing.canRocket ? CLIMBING : 0);
    const first: Look = { yaw, pitch, rocket };
    if (hitWith(sky, first, ROCKET_TICKS).at === null) return first;
    // Rock ahead: the looks round the wanted one, with a rocket when one may be lit, the one ending nearest the aim and clear of
    // rock first; all of them ending in rock, the one that hits latest.
    let best: { look: Look; score: number } | null = null;
    for (const turn of TURNS) {
        for (const up of PITCHES) {
            for (const lit of bearing.canRocket && !burning ? [true, false] : [false]) {
                const look: Look = { yaw: yaw + turn * DEGREE, pitch: up * DEGREE, rocket: lit };
                const { at, end } = hitWith(sky, look, ROCKET_TICKS);
                const score = at === null ? end.distanceTo(new Vec3(aim.x, aim.y, aim.z)) : 1e6 - at * 1e3;
                if (!best || score < best.score) best = { look, score };
            }
        }
    }
    return best?.look ?? first;
}

// ---- the brick ----------------------------------------------------------------------------

/** When the brick last steered the bot's flight (or began a take-off): a reflex (compositions/glide.ts) lands a flight nobody steers. */
const steered = new WeakMap<object, number>();
/** A flight the brick has not steered for this long has nobody at the controls. */
const UNSTEERED_MS = 300;
/** Whether the brick steered the bot's flight in the last few ticks: the reflex's own steering does not count. */
export const piloted = (bot: BrickBot): boolean => Date.now() - (steered.get(bot) ?? -Infinity) <= UNSTEERED_MS;

/** The world of the simulation, read from the bot: its own body, and the physics mineflayer moves it by. */
export function skyOf(bot: BrickBot): Sky {
    const { PlayerState } = require('prismarine-physics') as { PlayerState: new (bot: unknown, control: unknown) => SimBody };
    const physics = (bot as unknown as { physics: { simulatePlayer(state: SimBody, world: unknown): void } }).physics;
    const blocks = { getBlock: (pos: Vec3) => bot.blockAt(pos, false) };
    const keys = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false };
    return { body: () => new PlayerState(bot, keys), step: body => physics.simulatePlayer(body, blocks) };
}

/**
 * Steer the bot's flight for one tick: the look chosen turned to at once (a flight goes too fast for a head turned over a few
 * ticks), and a rocket lit when it says so. What a reflex calls each tick to land a flight; the brick, between its points.
 */
export function steer(bot: BrickBot, bearing: Omit<Bearing, 'canRocket'>, state: { lastRocket: number; evading: number; held?: Look }, byReflex = false): Look {
    if (!byReflex) steered.set(bot, Date.now());
    const rocketHeld = bot.heldItem !== null && isPlainRocket(bot.heldItem);
    // The stack in hand used up, the next one carried is taken in hand: a tick or two without.
    if (!rocketHeld && rocketsOf(bot) > 0) void rocketsInHand(bot);
    const canRocket = rocketHeld && Date.now() - state.lastRocket >= ROCKET_EVERY_MS && (bot.fireworkRocketDuration ?? 0) === 0;
    let look: Look;
    if (state.evading > 0 && state.held) {
        state.evading--;
        look = { ...state.held, rocket: false };
    } else {
        look = chooseLook(skyOf(bot), { ...bearing, canRocket });
        const straight = Math.abs(look.yaw - yawTo(bot.entity.position, bearing.aim)) < 1e-6;
        if (!straight && !bearing.landing) {
            state.evading = EVADE_TICKS;
            state.held = look;
        }
    }
    void bot.lookNow(look.yaw, look.pitch);
    if (look.rocket && canRocket) {
        state.lastRocket = Date.now();
        // Through the door of the hands, as every use of an item: a rule may still refuse it.
        try {
            bot.activateItem();
        } catch (err) {
            console.log(`[fly] the rocket was not lit: ${(err as Error).message}`);
        }
    }
    return look;
}

/** The rockets in hand, when some are carried and another item is held: a flight lights them without a free tick to spare. */
export async function rocketsInHand(bot: BrickBot): Promise<boolean> {
    if (bot.heldItem && isPlainRocket(bot.heldItem)) return true;
    const rocket = bot.inventory.items().find(isPlainRocket);
    if (!rocket) return false;
    try {
        await bot.equip(rocket, 'hand');
    } catch (err) {
        console.log(`[fly] no rocket in hand: ${(err as Error).message}`);
    }
    return bot.heldItem !== null && isPlainRocket(bot.heldItem);
}

/** Whether a body standing here has the room over its head to jump and open its wings. */
function roomOverhead(bot: BrickBot): boolean {
    const feet = bot.entity.position.floored();
    for (let up = 2; up < 2 + HEADROOM; up++) {
        const block = bot.blockAt(feet.offset(0, up, 0));
        if (block && block.boundingBox !== 'empty') return false;
    }
    return true;
}

const nextTick = (bot: BrickBot) => new Promise<void>(resolve => bot.once('physicsTick', () => resolve()));

/** From the ground into the air: a jump, and the wings opened at the top of it. True once the server has the bot gliding. */
async function takeOff(bot: BrickBot): Promise<Done> {
    if (bot.entity.isInWater) return failed('refused', 'the wings do not open in water');
    if (bot.vehicle) return failed('refused', 'riding something');
    if (!roomOverhead(bot)) return failed('no_way', 'no room overhead to open the wings');
    bot.setControlState('jump', true);
    try {
        for (let tick = 0; tick < OPEN_TICKS && (bot.entity.onGround || bot.entity.velocity.y > 0); tick++) await nextTick(bot);
    } finally {
        bot.setControlState('jump', false);
    }
    if (bot.entity.onGround) return failed('refused', 'the jump did not leave the ground');
    try {
        await bot.elytraFly();
    } catch (err) {
        return failed('refused', `the wings did not open: ${(err as Error).message}`);
    }
    for (let tick = 0; tick < OPEN_TICKS && !airborne(bot); tick++) await nextTick(bot);
    return airborne(bot) ? done : failed('refused', 'the server did not have the wings open');
}

/**
 * Brick 24: fly through `way`, the wings worn, taking off first when on the ground. With `landing`, the flight ends on that block
 * (the cell of the block stood on), coming down on it as on a parachute; without, it ends at the last point, still in the air, for
 * the caller to go on from. A rocket is lit from the hand to climb or when the glide slows: the brick holds them itself. It does not
 * plan the way and does not choose where to land: it reports when it touched down elsewhere, or could not go on. An interruption
 * leaves the bot in the air, steered by no one: the reflex of `compositions/glide.ts` lands it.
 */
export async function fly(bot: BrickBot, way: readonly { readonly x: number; readonly y: number; readonly z: number }[], landing: Cell | null = null, maxMs = 120_000): Promise<Done> {
    if (!wingsWorn(bot)) return failed('no_item', 'no wings worn, or worn out');
    if (way.length === 0 && !landing) return done;
    await rocketsInHand(bot);
    // Claimed from the jump: the wings open a tick before the first look is steered, and the reflex would take the flight over.
    steered.set(bot, Date.now() + 5000);
    // Just off the ground, the body climbs out first, nose up on a rocket, as a player does: aimed along the way from a jump's
    // height, among trees or under a cliff, the first look ran it back into the ground.
    let climbOut = -Infinity;
    if (!airborne(bot)) {
        const off = await takeOff(bot);
        if (!off.ok) return off;
        climbOut = bot.entity.position.y + CLIMB_OUT;
    }
    const points = way.map(point => new Vec3(point.x, point.y, point.z));
    if (landing) points.push(new Vec3(landing.x + 0.5, landing.y + 1, landing.z + 0.5));
    const started = Date.now();
    const rocketsBefore = rocketsOf(bot);
    const from = bot.entity.position.clone();
    const state = { lastRocket: -Infinity, evading: 0 } as { lastRocket: number; evading: number; held?: Look };
    let at = 0;
    const outcome = await new Promise<Done>(resolve => {
        const onTick = () => {
            const end = (result: Done) => {
                bot.removeListener('physicsTick', onTick);
                resolve(result);
            };
            const here = bot.entity.position;
            if (!airborne(bot)) {
                if (!bot.entity.onGround && !bot.entity.isInWater) return; // the server's word is a tick behind the body's
                const short = landing ? Math.hypot(here.x - (landing.x + 0.5), here.z - (landing.z + 0.5)) : Infinity;
                return end(short <= LANDED_WITHIN ? done : failed('no_way', `came down at ${here.floored()}${landing ? `, ${short.toFixed(0)} blocks from the block to land on` : ''}`));
            }
            if (bot.interrupt_code) return end(failed('interrupted'));
            if (Date.now() - started > maxMs) return end(failed('no_way', 'the flight took too long'));
            // The furthest point among the next few that a straight line of air already reaches is flown at.
            while (at < points.length - 1 && here.distanceTo(points[at]!) < PASSED) at++;
            if (!landing && at === points.length - 1 && here.distanceTo(points[at]!) < PASSED) return end(done);
            // Out of the climb as soon as the look along the way keeps clear of everything: under the nether's roof that is soon.
            if (here.y < climbOut && here.y > climbOut - CLIMB_OUT + CLIMB_LEAST && wayClear(skyOf(bot), points[at]!)) climbOut = -Infinity;
            const climbing = here.y < climbOut && Date.now() - started < CLIMB_OUT_MS;
            const ahead = points[at]!;
            // Climbing out: a point straight up, a little towards the way, so that the climb already heads off.
            const level = Math.hypot(ahead.x - here.x, ahead.z - here.z) || 1;
            const aim = climbing ? new Vec3(here.x + (ahead.x - here.x) / level, climbOut + CLIMB_OUT, here.z + (ahead.z - here.z) / level) : ahead;
            const look = steer(bot, { aim, landing: !climbing && landing && at === points.length - 1 ? landing : null }, state);
            if (climbing && Date.now() - started < 500)
                console.log(`[fly] climbing out at ${here.x.toFixed(1)} ${here.y.toFixed(1)} ${here.z.toFixed(1)}: yaw ${look.yaw.toFixed(2)} pitch ${look.pitch.toFixed(2)}${look.rocket ? ', rocket' : ''}, speed ${bot.entity.velocity.norm().toFixed(2)}`);
            if (!landing && rocketsOf(bot) === 0 && (bot.fireworkRocketDuration ?? 0) === 0 && Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z) < SLOW * 0.6)
                return end(failed('no_item', 'out of rockets'));
        };
        bot.on('physicsTick', onTick);
    });
    // Let go: a leg ended in the air hands over to the next one within a tick; a flight cut short, to the reflex at once.
    steered.set(bot, outcome.ok ? Date.now() : -Infinity);
    trace(bot, {
        type: 'flight',
        ok: outcome.ok,
        from: `${from.floored()}`,
        to: `${bot.entity.position.floored()}`,
        rockets: rocketsBefore - rocketsOf(bot),
        took: Date.now() - started,
        ...(outcome.ok ? {} : { reason: outcome.detail || outcome.why }),
    });
    return outcome;
}

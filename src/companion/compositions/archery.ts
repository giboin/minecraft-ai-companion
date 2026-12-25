import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { handsFree } from './shield.ts';
import type { CompanionBot } from './shared.ts';

// A bow, drawn and loosed at a creature. An arrow falls and slows as it flies: the bow is raised above the
// line of sight by the angle that brings it down on the target, worked out from the game's own rules of
// flight, and ahead of a creature that walks by where it will be when the arrow gets there. The aim is kept
// on it, tick by tick, for the whole draw: the arrow leaves the way the bot looks when the bow is let go.

/** How something loosed flies: the blocks a tick it leaves at, what is left of its speed after each tick, what it falls by. */
export interface Missile {
    readonly speed: number;
    readonly drag: number;
    readonly gravity: number;
    /**
     * Whether a tick pulls it down and slows it before it moves (what is thrown by hand), rather than after (an arrow). Measured in
     * game: the same throw lands a block lower after thirty ticks, enough to miss a crystal with a long lob.
     */
    readonly forcesFirst?: true;
}

/** One tick of flight, in the order the game takes it for that missile: where it is next, and how fast it goes then. */
function onward(m: Missile, x: number, y: number, vx: number, vy: number): [number, number, number, number] {
    if (m.forcesFirst) {
        const [ux, uy] = [vx * m.drag, (vy - m.gravity) * m.drag];
        return [x + ux, y + uy, ux, uy];
    }
    return [x + vx, y + vy, vx * m.drag, vy * m.drag - m.gravity];
}
/** An arrow from a fully drawn bow. */
export const ARROW: Missile = { speed: 3, drag: 0.99, gravity: 0.05 };
/**
 * A snowball or an egg thrown by hand: slower, and falling less. It hurts nothing much, but anything that touches an end
 * crystal sets it off: what a player without a bow throws at one.
 */
export const THROWN: Missile = { speed: 1.5, drag: 0.99, gravity: 0.03, forcesFirst: true };
/** What is thrown at a crystal, by hand, in the order taken. */
export const THROWABLES = ['snowball', 'egg'] as const;
/** An arrow leaves from a little under the eyes. */
const EYE = 1.62 - 0.1;
/** A bow is fully drawn after twenty ticks; a little more, for the server to have counted them. */
export const DRAW_MS = 1150;
/** Past this an arrow is a waste: it spreads and the creature has moved. */
export const BOW_RANGE = 40;
/** What does not move (a crystal on its pillar) is worth an arrow from further off: only the spread is against it. */
export const STILL_RANGE = 60;
/** Ticks a flight is followed for before it is given up on. */
/** A high arc is up and down again: the longest flights take three or four seconds. */
const MAX_FLIGHT = 120;
/** What a bow shoots, in the order it takes them (the game takes the first stack it finds; any will do). */
export const ARROWS = ['arrow', 'spectral_arrow', 'tipped_arrow'] as const;

export interface Aim {
    /** Radians, as mineflayer counts them: 0 looks north (-z), a quarter turn looks west. */
    readonly yaw: number;
    /** Radians above the horizon. */
    readonly pitch: number;
    /** Ticks the arrow takes to get there. */
    readonly ticks: number;
}

/** Height an arrow loosed at `pitch` is at when it has flown `across` blocks, and the ticks it took; null if it falls short. */
function flight(pitch: number, across: number, m: Missile): { height: number; ticks: number } | null {
    let x = 0;
    let y = 0;
    let vx = Math.cos(pitch) * m.speed;
    let vy = Math.sin(pitch) * m.speed;
    for (let tick = 1; tick <= MAX_FLIGHT; tick++) {
        const [px, py] = [x, y];
        [x, y, vx, vy] = onward(m, x, y, vx, vy);
        if (x >= across) {
            const part = (across - px) / (x - px);
            return { height: py + (y - py) * part, ticks: tick - 1 + part };
        }
    }
    return null;
}

/** As steep as a bow is raised: past this the arrow comes straight back down. */
const STEEPEST = 1.5;
const FLATTEST = -Math.PI / 2 + 0.01;

/**
 * The angle that lands an arrow highest at `across` blocks off: where the low arc ends and the high one begins. Flatter or
 * steeper, it lands lower (or never gets that far): the highest is found by narrowing in from both sides.
 */
function crest(across: number, m: Missile): number {
    const height = (pitch: number) => flight(pitch, across, m)?.height ?? -Infinity;
    let [low, up] = [FLATTEST, STEEPEST];
    for (let step = 0; step < 60; step++) {
        const [a, b] = [low + (up - low) / 3, up - (up - low) / 3];
        if (height(a) < height(b)) low = a;
        else up = b;
    }
    return (low + up) / 2;
}

/**
 * The angle that lands an arrow `across` blocks off and `rise` blocks higher (lower when negative). On the low arc by default: the
 * quick one, which a creature has the least time to walk out of. On the high arc when `high`: the arrow goes up and comes down
 * steeply, over an edge that hides what sits behind it (a crystal on top of its pillar, seen from below). Null when out of reach.
 */
export function elevation(across: number, rise: number, high = false, m: Missile = ARROW): { pitch: number; ticks: number } | null {
    const top = crest(across, m);
    const highest = flight(top, across, m);
    if (!highest || highest.height < rise) return null;
    // On the low arc, the higher the bow the higher the arrow lands; on the high arc, the other way round: halve until right.
    let [low, up] = high ? [top, STEEPEST] : [FLATTEST, top];
    for (let step = 0; step < 40; step++) {
        const middle = (low + up) / 2;
        const landed = flight(middle, across, m);
        const over = landed !== null && landed.height >= rise;
        if (over === high) low = middle;
        else up = middle;
    }
    const pitch = high ? low : up;
    const landed = flight(pitch, across, m);
    return landed ? { pitch, ticks: landed.ticks } : null;
}

/**
 * The points an arrow loosed at `pitch` and `yaw` from `eye` passes through, tick by tick, until it has flown `across` blocks:
 * what has to be clear for it to get there.
 */
export function path(eye: Vec3, at: Aim, across: number, m: Missile = ARROW): Vec3[] {
    const points = [eye];
    let [x, y, vx, vy] = [0, 0, Math.cos(at.pitch) * m.speed, Math.sin(at.pitch) * m.speed];
    const [dx, dz] = [-Math.sin(at.yaw), -Math.cos(at.yaw)];
    for (let tick = 1; tick <= MAX_FLIGHT && x < across; tick++) {
        const [px, py] = [x, y];
        [x, y, vx, vy] = onward(m, x, y, vx, vy);
        // The last tick is cut where the arrow has flown far enough, as in its flight.
        const part = x > across ? (across - px) / (x - px) : 1;
        const along = px + (x - px) * part;
        points.push(eye.offset(dx * along, py + (y - py) * part, dz * along));
    }
    return points;
}

/**
 * Where to look to hit `target` from `from` (the bot's feet), a creature drifting by `drift` blocks a
 * tick. The flight time and the lead are worked out together: where it will be depends on how long the
 * arrow takes, and that on how far it is.
 */
export function aim(from: Vec3, target: Vec3, drift: Vec3 = new Vec3(0, 0, 0), flying = false, high = false, m: Missile = ARROW): Aim | null {
    const eye = from.offset(0, EYE, 0);
    let ahead = target;
    let found: { pitch: number; ticks: number } | null = null;
    for (let round = 0; round < 3; round++) {
        const dx = ahead.x - eye.x;
        const dz = ahead.z - eye.z;
        found = elevation(Math.max(Math.hypot(dx, dz), 0.1), ahead.y - eye.y, high, m);
        if (!found) return null;
        // What walks keeps to the ground: only its drift across is followed. What flies (a blaze bobbing) drifts up and down too.
        ahead = target.offset(drift.x * found.ticks, flying ? drift.y * found.ticks : 0, drift.z * found.ticks);
    }
    if (!found) return null;
    return { yaw: Math.atan2(-(ahead.x - eye.x), -(ahead.z - eye.z)), pitch: found.pitch, ticks: found.ticks };
}

/** Nothing solid under it: it flies (a blaze, a phantom) or falls, and its drift up or down is part of where it will be. */
function airborne(bot: CompanionBot, target: Entity): boolean {
    const below = bot.blockAt(target.position.offset(0, -0.5, 0));
    return !below || below.boundingBox !== 'block';
}

/** A bow and something for it to shoot are carried. */
export function canShoot(bot: CompanionBot): boolean {
    const items = bot.inventory.items();
    return items.some(stack => stack.name === 'bow') && items.some(stack => (ARROWS as readonly string[]).includes(stack.name));
}

/** Nothing solid on the straight line from the eyes to the creature: an arrow has a chance. */
export function inSight(bot: CompanionBot, target: Entity): boolean {
    const eye = bot.entity.position.offset(0, 1.62, 0);
    const middle = target.position.offset(0, (target.height ?? 1.8) / 2, 0);
    const line = middle.minus(eye);
    const length = line.norm();
    if (length === 0) return true;
    const world = bot.world as unknown as { raycast?: (from: Vec3, direction: Vec3, range: number) => { position: Vec3 } | null };
    if (!world.raycast) return true;
    return world.raycast(eye, line.scaled(1 / length), length) === null;
}

type Raycast = (from: Vec3, direction: Vec3, range: number) => { position: Vec3 } | null;
/** How far outside a creature's box a block the arrow meets still counts as reaching it. */
const BOX_MARGIN = 0.3;

/**
 * Nothing solid on the way the arrow would fly to the middle of something, on the low arc or the high one (`high`). The flight is
 * followed tick by tick until it meets a block: one at the target's own box is where it lands (the block it stands on), any other
 * one stops the arrow short (the edge of a pillar, the bars of a cage). From where the bot stands, or from `feet`: a stand it
 * could climb to.
 */
export function flightClear(bot: CompanionBot, target: Entity, high: boolean, m: Missile = ARROW, feet: Vec3 = bot.entity.position): boolean {
    const middle = target.position.offset(0, (target.height ?? 1.8) / 2, 0);
    const at = aim(feet, middle, undefined, false, high, m);
    if (!at) return false;
    const world = bot.world as unknown as { raycast?: Raycast };
    if (!world.raycast) return true;
    const eye = feet.offset(0, EYE, 0);
    const half = (target.width ?? 0.6) / 2 + BOX_MARGIN;
    const atTarget = (point: Vec3) =>
        Math.abs(point.x - target.position.x) <= half && Math.abs(point.z - target.position.z) <= half && point.y >= target.position.y - BOX_MARGIN && point.y <= target.position.y + (target.height ?? 1.8) + BOX_MARGIN;
    const points = path(eye, at, Math.hypot(middle.x - eye.x, middle.z - eye.z), m);
    for (let index = 1; index < points.length; index++) {
        const [from, to] = [points[index - 1]!, points[index]!];
        const step = to.minus(from);
        const length = step.norm();
        if (length === 0) continue;
        const hit = world.raycast(from, step.scaled(1 / length), length);
        if (hit) return atTarget(hit.position);
        if (atTarget(to)) return true;
    }
    return true;
}

/** How a shot is taken. */
export interface Shot {
    /** Called on every tick of the draw: when it says so (something came within arm's reach), the string is let go at once. */
    readonly danger?: () => boolean;
    /** Further off than this, no arrow is loosed. */
    readonly range?: number;
    /** On the high arc (see elevation). */
    readonly high?: boolean;
    /** How high up the creature to aim, as a part of its height: the middle by default. */
    readonly aimAt?: number;
}

/**
 * Draw the bow and loose one arrow at a creature. The bow is taken in hand, the shield lowered for the
 * draw, and the aim kept on the creature until the string is let go. `danger` is asked on every tick of
 * the draw: when it says so (something came within arm's reach), the string is let go at once, drawn or
 * not, and the hands are free for a blade.
 */
export async function shoot(bot: CompanionBot, target: Entity, { danger, range = BOW_RANGE, high = false, aimAt = 0.5 }: Shot = {}): Promise<bricks.Done> {
    if (!canShoot(bot)) return bricks.failed('no_item', 'a bow and arrows');
    if (bot.entities[target.id] === undefined) return bricks.failed('no_target');
    // Judged at the point aimed at, as `flightClear` judges it: at the feet, a shot it allowed was refused at the edge of the bow's reach.
    if (target.position.distanceTo(bot.entity.position) > range || !aim(bot.entity.position, target.position.offset(0, (target.height ?? 1.8) * aimAt, 0), undefined, false, high)) return bricks.failed('out_of_reach');
    const held = await bricks.hold(bot, 'bow');
    if (!held.ok) return held;
    // Where it walks to is read from where it was: the server tells positions, not speeds.
    let last = target.position.clone();
    let drift = new Vec3(0, 0, 0);
    let lost = false;
    const cut = new AbortController();
    const follow = () => {
        if (!cut.signal.aborted && danger?.()) cut.abort();
        if (bot.entities[target.id] === undefined) {
            lost = true;
            return;
        }
        const now = target.position;
        drift = drift.scaled(0.7).plus(now.minus(last).scaled(0.3));
        last = now.clone();
        const at = aim(bot.entity.position, now.offset(0, (target.height ?? 1.8) * aimAt, 0), drift, airborne(bot, target), high);
        if (at) void bot.lookNow(at.yaw, at.pitch);
    };
    follow();
    bot.on('physicsTick', follow);
    try {
        const loosed = await handsFree(bot, () => bricks.useItem(bot, 'press', DRAW_MS, cut.signal));
        if (!loosed.ok) return loosed;
    } finally {
        bot.removeListener('physicsTick', follow);
    }
    return lost ? bricks.failed('no_target', 'it went out of sight') : bricks.done;
}

/** Something to throw by hand is carried: its name, or null. */
export function throwable(bot: CompanionBot): string | null {
    const items = bot.inventory.items();
    return THROWABLES.find(item => items.some(stack => stack.name === item)) ?? null;
}

/**
 * Throw a snowball or an egg at something that does not move (a crystal): turned to it on the arc worked out for a throw, and let
 * go at once. Out of a throw's reach (a snowball falls short long before an arrow does), nothing is thrown.
 */
export async function toss(bot: CompanionBot, target: Entity, { high = false }: { readonly high?: boolean } = {}): Promise<bricks.Done> {
    const item = throwable(bot);
    if (!item) return bricks.failed('no_item', 'a snowball or an egg');
    if (bot.entities[target.id] === undefined) return bricks.failed('no_target');
    const at = aim(bot.entity.position, target.position.offset(0, (target.height ?? 1.8) / 2, 0), undefined, false, high, THROWN);
    if (!at) return bricks.failed('out_of_reach');
    const held = await bricks.hold(bot, item);
    if (!held.ok) return held;
    await bot.look(at.yaw, at.pitch, true);
    return handsFree(bot, () => bricks.useItem(bot, 'press', 50));
}

import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { handsFree } from './shield.ts';
import type { CompanionBot } from './shared.ts';

// A bow, drawn and loosed at a creature. An arrow falls and slows as it flies: the bow is raised above the
// line of sight by the angle that brings it down on the target, worked out from the game's own rules of
// flight, and ahead of a creature that walks by where it will be when the arrow gets there. The aim is kept
// on it, tick by tick, for the whole draw: the arrow leaves the way the bot looks when the bow is let go.

/** Blocks a tick an arrow leaves a fully drawn bow at. */
const ARROW_SPEED = 3;
/** What is left of its speed after each tick in the air, and what it falls by. */
const DRAG = 0.99;
const GRAVITY = 0.05;
/** An arrow leaves from a little under the eyes. */
const EYE = 1.62 - 0.1;
/** A bow is fully drawn after twenty ticks; a little more, for the server to have counted them. */
export const DRAW_MS = 1150;
/** Past this an arrow is a waste: it spreads and the creature has moved. */
export const BOW_RANGE = 40;
/** Ticks a flight is followed for before it is given up on. */
const MAX_FLIGHT = 80;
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
function flight(pitch: number, across: number): { height: number; ticks: number } | null {
    let x = 0;
    let y = 0;
    let vx = Math.cos(pitch) * ARROW_SPEED;
    let vy = Math.sin(pitch) * ARROW_SPEED;
    for (let tick = 1; tick <= MAX_FLIGHT; tick++) {
        const [px, py] = [x, y];
        x += vx;
        y += vy;
        vx *= DRAG;
        vy = vy * DRAG - GRAVITY;
        if (x >= across) {
            const part = (across - px) / (x - px);
            return { height: py + (y - py) * part, ticks: tick - 1 + part };
        }
    }
    return null;
}

/**
 * The angle that lands an arrow `across` blocks off and `rise` blocks higher (lower when negative), on the
 * low arc: the quick one, which a creature has the least time to walk out of. Null when out of reach.
 */
export function elevation(across: number, rise: number): { pitch: number; ticks: number } | null {
    let low = -Math.PI / 2 + 0.01;
    let high = Math.PI / 4;
    const top = flight(high, across);
    if (!top || top.height < rise) return null;
    // Higher up the low arc, the arrow lands higher: halve the interval until the height is right.
    for (let step = 0; step < 40; step++) {
        const middle = (low + high) / 2;
        const landed = flight(middle, across);
        if (landed && landed.height >= rise) high = middle;
        else low = middle;
    }
    const landed = flight(high, across);
    return landed ? { pitch: high, ticks: landed.ticks } : null;
}

/**
 * Where to look to hit `target` from `from` (the bot's feet), a creature drifting by `drift` blocks a
 * tick. The flight time and the lead are worked out together: where it will be depends on how long the
 * arrow takes, and that on how far it is.
 */
export function aim(from: Vec3, target: Vec3, drift: Vec3 = new Vec3(0, 0, 0), flying = false): Aim | null {
    const eye = from.offset(0, EYE, 0);
    let ahead = target;
    let found: { pitch: number; ticks: number } | null = null;
    for (let round = 0; round < 3; round++) {
        const dx = ahead.x - eye.x;
        const dz = ahead.z - eye.z;
        found = elevation(Math.max(Math.hypot(dx, dz), 0.1), ahead.y - eye.y);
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

/**
 * Draw the bow and loose one arrow at a creature. The bow is taken in hand, the shield lowered for the
 * draw, and the aim kept on the creature until the string is let go. `danger` is asked on every tick of
 * the draw: when it says so (something came within arm's reach), the string is let go at once, drawn or
 * not, and the hands are free for a blade.
 */
export async function shoot(bot: CompanionBot, target: Entity, danger?: () => boolean): Promise<bricks.Done> {
    if (!canShoot(bot)) return bricks.failed('no_item', 'a bow and arrows');
    if (bot.entities[target.id] === undefined) return bricks.failed('no_target');
    if (target.position.distanceTo(bot.entity.position) > BOW_RANGE || !aim(bot.entity.position, target.position)) return bricks.failed('out_of_reach');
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
        const at = aim(bot.entity.position, now.offset(0, (target.height ?? 1.8) * 0.5, 0), drift, airborne(bot, target));
        if (at) void bot.look(at.yaw, at.pitch, true);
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

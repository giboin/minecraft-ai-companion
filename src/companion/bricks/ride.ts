// Brick 23: ride the creature the bot sits on, in a straight line to a point on the ground.
//
// A horse, like a boat, is moved by the player who rides it: the server takes the position the
// rider's client reports (`vehicle_move`) and does not simulate it. mineflayer does not either, so
// this brick does what the game client would: it works out where the horse is each tick, a
// little further along, on the ground under it, and says so. The server checks little (a horse
// may be sent through the air): keeping to the ground, out of walls, is this brick's own care.
import { Vec3 } from 'vec3';
import { type BrickBot, type Done, done, failed, sleep } from './types.ts';

const TICK_MS = 50;
/**
 * Blocks per tick for one point of the speed attribute: a horse of the usual 0.225 runs nine and a
 * half blocks a second, as the game's own friction on the ground makes it.
 */
const SPEED_PER_POINT = 2.1;
/** When the speed is not told: an ordinary horse. */
const USUAL_SPEED = 0.225;
const SPEED_UP = 0.04;
/** A horse turns faster than a boat: a few ticks for a right angle. */
const TURN = 20;
const FULL_SPEED_WITHIN = 15;
/** Off by more than this, it turns where it stands before it goes on: at a run it would swing a block or two wide, into a trunk. */
const TURN_IN_PLACE = 40;
const SLOW_WITHIN = 3;
const ARRIVED = 0.5;
/** Points are reached exactly (the last step is cut to what is left): passing is being on it. */
const PASSING = 0.05;
/** The game's pull downwards each tick, and what the air takes off a fall. */
const GRAVITY = 0.08;
const DRAG = 0.98;
/**
 * Beyond this, the server put the creature back where it was: it did not follow. What it tells of a creature's place comes
 * every few ticks, a couple of blocks behind at a gallop.
 */
const MAX_LAG = 4;
const LAGGING_FOR_TICKS = 20;
/** What a hair of a block is, so that a top at 1.0 is not taken for one above it. */
const EPSILON = 1e-4;

/** What the rider sees of the creature's size, for the ground under it and the room above it. */
export interface Body {
    /** Half the width of the creature. */
    readonly half: number;
    /** How tall the creature is, the rider's seat on it. */
    readonly height: number;
    /** How far above the creature's back the rider's head reaches. */
    readonly rider: number;
    /** The highest step it walks up without a jump. */
    readonly step: number;
    /** The furthest it drops without the rider being hurt. */
    readonly drop: number;
}

/** Creatures a saddle lets the rider steer, and how high each steps (the camel's legs are longer). */
const STEERED: Readonly<Record<string, number>> = { horse: 1, donkey: 1, mule: 1, camel: 1.5, skeleton_horse: 1, zombie_horse: 1 };
/** From the rider's seat to the top of its head: a player sits a little into the back of the creature. */
const RIDER_ABOVE = 1.2;
const SAFE_DROP = 3;

/** The creature the bot sits on and steers, or null. */
export const mountOf = (bot: BrickBot) => (bot.vehicle && STEERED[bot.vehicle.name ?? ''] !== undefined ? bot.vehicle : null);
/** True for a kind of creature its rider steers once it is saddled. */
export const steered = (kind: string): boolean => STEERED[kind] !== undefined;

/** The size of a kind of creature, as the game data gives it. */
export function bodyOf(bot: BrickBot, kind: string): Body {
    const entity = bot.registry.entitiesByName[kind];
    return {
        half: (entity?.width ?? 1.4) / 2,
        height: entity?.height ?? 1.6,
        rider: RIDER_ABOVE,
        step: STEERED[kind] ?? 1,
        drop: SAFE_DROP,
    };
}

/** What the ground is made of where the creature would stand: the height of its feet, and whether they would be wet or burnt. */
export interface Footing {
    readonly y: number;
    /** Water or a block that hurts (lava, fire, magma, a cactus, berry bushes, powder snow) where its body would be or under its feet. */
    readonly hazard: 'water' | 'harm' | null;
}

const HARMFUL = /^(lava|fire|soul_fire|magma_block|cactus|sweet_berry_bush|powder_snow|campfire|soul_campfire|wither_rose|pointed_dripstone)$/;

/** The solid parts of a block, in its own cell, as [bottom, top] heights: none for air, water or a flower. */
function heights(bot: BrickBot, x: number, y: number, z: number): { readonly bottom: number; readonly top: number; readonly name: string } | null | undefined {
    const block = bot.blockAt(new Vec3(x, y, z));
    if (!block) return undefined;
    const shapes = (block.shapes ?? []) as readonly (readonly number[])[];
    if (shapes.length === 0) return { bottom: 1, top: 0, name: block.name };
    let bottom = 1;
    let top = 0;
    for (const shape of shapes) {
        bottom = Math.min(bottom, shape[1] ?? 0);
        top = Math.max(top, shape[4] ?? 1);
    }
    return { bottom, top, name: block.name };
}

/**
 * Where a creature of this body stands with its middle at (x, z), coming from feet at `fromY`: on the
 * highest top under it that it can step up to, with room for its body and its rider above. Null when
 * it cannot stand there (a wall, a ceiling, a drop that hurts, or the world not loaded).
 */
export function footing(bot: BrickBot, x: number, z: number, fromY: number, body: Body): Footing | null {
    const columns: [number, number][] = [];
    for (let cx = Math.floor(x - body.half); cx <= Math.floor(x + body.half - EPSILON); cx++) {
        for (let cz = Math.floor(z - body.half); cz <= Math.floor(z + body.half - EPSILON); cz++) columns.push([cx, cz]);
    }
    const highest = Math.floor(fromY + body.step);
    const lowest = Math.floor(fromY - body.drop) - 1;
    let floor = -Infinity;
    let hazard: Footing['hazard'] = null;
    for (const [cx, cz] of columns) {
        for (let cy = highest; cy >= lowest; cy--) {
            const cell = heights(bot, cx, cy, cz);
            if (cell === undefined) return null;
            if (cell === null || cell.top <= cell.bottom) {
                if (cell?.name === 'water' || cell?.name === 'lava') {
                    if (cell.name === 'lava') hazard = 'harm';
                    else hazard ??= 'water';
                    // Water to stand in is no ground: what is under it is.
                }
                continue;
            }
            const top = cy + cell.top;
            if (top > fromY + body.step + EPSILON) continue;
            if (top > floor) floor = top;
            if (HARMFUL.test(cell.name)) hazard = 'harm';
            break;
        }
    }
    if (floor === -Infinity || floor < fromY - body.drop - EPSILON) return null;
    // Room for the body over its whole width, and for the rider's head in the middle.
    const clear = (cx: number, cz: number, from: number, to: number): boolean => {
        for (let cy = Math.floor(from); cy <= Math.floor(to - EPSILON); cy++) {
            const cell = heights(bot, cx, cy, cz);
            if (cell === undefined) return false;
            if (cell === null) continue;
            if (cell.name === 'water') hazard ??= 'water';
            if (HARMFUL.test(cell.name)) hazard = 'harm';
            if (cell.top > cell.bottom && cy + cell.top > from + EPSILON && cy + cell.bottom < to - EPSILON) return false;
        }
        return true;
    };
    if (!columns.every(([cx, cz]) => clear(cx, cz, floor, floor + body.height))) return null;
    if (!clear(Math.floor(x), Math.floor(z), floor + body.height, floor + body.height + body.rider)) return null;
    return { y: floor, hazard };
}

const degrees = (radians: number) => (radians * 180) / Math.PI;
const turnBetween = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** How a ride is going between two calls: a leg that is not the last does not stop the creature. */
const going = new WeakMap<object, { speed: number; heading: number; at?: Vec3 }>();

/** The creature's top speed, in blocks a tick, from what the server tells of it. */
function topSpeed(mount: { readonly attributes?: Readonly<Record<string, { readonly value: number }>> }): number {
    const attributes = mount.attributes ?? {};
    const speed = attributes['generic.movement_speed']?.value ?? attributes['minecraft:movement_speed']?.value ?? attributes.movement_speed?.value ?? USUAL_SPEED;
    return speed * SPEED_PER_POINT;
}

/**
 * Brick 23: ride to a point (x, z) on the ground, from the saddle of a creature the bot steers. It
 * does not choose the way: the ground along the line is one the creature walks, or it stops where
 * it is not and reports so. With `last` false it does not stop at the point and goes on to `then`.
 */
export async function ride(bot: BrickBot, to: { readonly x: number; readonly z: number }, last = true, maxMs = 60_000, then?: { readonly x: number; readonly z: number }): Promise<Done> {
    if (bot.vehicle?.name === 'minecart') return roll(bot, bot.vehicle, to, maxMs);
    const seat = mountOf(bot);
    if (!seat) return failed('no_target', 'not riding anything');
    const mount = seat;
    const body = bodyOf(bot, mount.name ?? 'horse');
    const top = topSpeed(mount as never);
    const before = going.get(mount);
    // Where it was sent last, when the server has it about there: what the server echoes is a tick or two behind, and a leg
    // begun from there begins off the line it was checked along.
    let at = before?.at && before.at.distanceTo(mount.position) < MAX_LAG ? before.at.clone() : new Vec3(mount.position.x, mount.position.y, mount.position.z);
    // A move the server would not have, it answers with where the creature is: from there, then.
    const putBack = (packet: { x: number; y: number; z: number }) => {
        at = new Vec3(packet.x, packet.y, packet.z);
    };
    bot._client.on('move_vehicle', putBack);
    try {
        return await steer();
    } finally {
        bot._client.removeListener('move_vehicle', putBack);
    }
    async function steer(): Promise<Done> {
        let heading = before?.heading ?? degrees(Math.atan2(-(to.x - at.x), to.z - at.z));
        let speed = before?.speed ?? 0;
        let fall = 0;
        let lagging = 0;
        const started = Date.now();
        const client = bot._client;
        const sitWhereItIs = () => bot.entity.position.set(at.x, at.y, at.z);
        const stop = () => {
            going.set(mount, { speed: 0, heading, at });
            sitWhereItIs();
        };
        while (Date.now() - started < maxMs) {
            if (bot.interrupt_code) {
                stop();
                return failed('interrupted');
            }
            if (mountOf(bot) !== mount) return failed('refused', 'thrown off');
            const dx = to.x - at.x;
            const dz = to.z - at.z;
            const remaining = Math.hypot(dx, dz);
            if (remaining < (last ? ARRIVED : PASSING) && fall === 0) {
                going.set(mount, { speed: last ? 0 : speed, heading, at });
                return done;
            }
            const wanted = degrees(Math.atan2(-dx, dz));
            const off = turnBetween(heading, wanted);
            heading += Math.max(-TURN, Math.min(TURN, off));
            const ahead = Math.abs(off) <= FULL_SPEED_WITHIN ? 1 : Math.max(0.2, 1 - (Math.abs(off) - FULL_SPEED_WITHIN) / 60);
            const turnAfter = !last && then ? Math.abs(turnBetween(wanted, degrees(Math.atan2(-(then.x - to.x), then.z - to.z)))) : 0;
            const bend = Math.max(0.35, 1 - turnAfter / 120);
            const target = last ? Math.min(top * ahead, top * Math.max(0.25, remaining / SLOW_WITHIN)) : top * ahead * (remaining < SLOW_WITHIN * 1.5 ? bend : 1);
            speed = speed < target ? Math.min(target, speed + SPEED_UP) : target;
            if (Math.abs(off) > TURN_IN_PLACE) speed = 0;
            const run = Math.min(speed, remaining);
            const radians = (heading * Math.PI) / 180;
            // Along the line to the point, which is the ground the way was checked on; the heading only says how fast it may go
            // there and where it looks. Going where it faced, a turn among trees swung it off the line, into a trunk.
            const x = remaining > 0 ? at.x + (dx / remaining) * run : at.x;
            const z = remaining > 0 ? at.z + (dz / remaining) * run : at.z;
            const ground = footing(bot, x, z, at.y, body);
            if (!ground || ground.hazard === 'harm') {
                stop();
                return failed('no_way', `${ground ? 'what is ahead hurts' : 'no ground ahead the creature can step on'} (at ${x.toFixed(2)} ${at.y.toFixed(2)} ${z.toFixed(2)})`);
            }
            // Up a step at once, as the game lifts a creature onto a block; down by falling, a tick at a time.
            let y = at.y;
            if (ground.y >= at.y) {
                y = ground.y;
                fall = 0;
            } else {
                fall = (fall - GRAVITY) * DRAG;
                y = Math.max(ground.y, at.y + fall);
                if (y === ground.y) fall = 0;
            }
            at = new Vec3(x, y, z);
            client.write('vehicle_move', {
                x: at.x,
                y: at.y,
                z: at.z,
                yaw: heading,
                pitch: 0,
                onGround: fall === 0,
            });
            bot.entity.position.set(at.x, at.y, at.z);
            bot.entity.velocity.set(0, 0, 0);
            bot.entity.yaw = Math.PI - radians;
            lagging = Math.hypot(mount.position.x - at.x, mount.position.z - at.z) > MAX_LAG ? lagging + 1 : 0;
            if (lagging > LAGGING_FOR_TICKS) {
                stop();
                return failed('refused', 'the creature does not follow: something is in the way');
            }
            await sleep(TICK_MS);
        }
        stop();
        return failed('no_way', 'it took too long');
    }
}

/** A cart is moved by the server along its rails: the rider only gives it a push, looking the way it is to go. */
const CART_ARRIVED = 1.5;
/** A cart standing this long has come to the end of its rails, or of what drives it. */
const CART_STOPPED_MS = 2500;
const CART_STILL = 0.05;

/**
 * Brick 23, in a minecart: a push towards the point, and the rails take it there (the powered ones drive it). Done when it
 * is there; a failure when it stops short, or goes the other way.
 */
async function roll(bot: BrickBot, cart: NonNullable<BrickBot['vehicle']>, to: { readonly x: number; readonly z: number }, maxMs: number): Promise<Done> {
    const started = Date.now();
    const far = () => Math.hypot(cart.position.x - to.x, cart.position.z - to.z);
    let last = cart.position.clone();
    let stillSince = Date.now();
    let nearest = far();
    while (Date.now() - started < maxMs) {
        if (bot.interrupt_code) return failed('interrupted');
        if (bot.vehicle !== cart) return failed('refused', 'out of the cart');
        // The rider is where the cart is: walks, reach and getting out are worked out from there.
        bot.entity.position.set(cart.position.x, cart.position.y, cart.position.z);
        const left = far();
        if (left < CART_ARRIVED) return done;
        const moved = cart.position.distanceTo(last) > CART_STILL;
        last = cart.position.clone();
        if (moved) stillSince = Date.now();
        // Standing still: a push, looking at the point, as a player presses forward.
        if (!moved) {
            // The way the rider faces, in the game's degrees, sent by hand: mineflayer sends no turn of the head from a seat, and
            // the cart is pushed the way the server thinks the rider looks.
            const yaw = degrees(Math.atan2(-(to.x - cart.position.x), to.z - cart.position.z));
            bot._client.write('look', { yaw, pitch: 0, flags: { onGround: false, hasHorizontalCollision: false } });
            bot.moveVehicle(0, 1);
        } else bot.moveVehicle(0, 0);
        if (Date.now() - stillSince > CART_STOPPED_MS) return failed('no_way', `the cart stopped ${left.toFixed(0)} blocks short`);
        // Going away for good: the push sent it the wrong way, or the rails turn back.
        if (left > nearest + 4) return failed('no_way', 'the cart goes the other way');
        nearest = Math.min(nearest, left);
        await sleep(TICK_MS * 2);
    }
    return failed('no_way', 'it took too long');
}

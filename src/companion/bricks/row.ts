// Brick 18: row the boat the bot sits in, in a straight line to a point on the water.
//
// A boat is steered by the player who sits in it: the server does not move it, it takes the
// position the player's client reports (`vehicle_move`). mineflayer does not simulate a boat, so
// this brick does what the game client would: it works out where the boat is each tick, a little
// further along and turned a little more towards the point, and says so.
import { Vec3 } from 'vec3';
import { type BrickBot, type Done, done, failed, sleep } from './types.ts';

/** The game ticks twenty times a second. */
const TICK_MS = 50;
/** Blocks per tick at full speed: six blocks a second, a little under what an oar can give. */
const TOP_SPEED = 0.3;
/** What the boat gains in speed each tick, so that it does not leap away. */
const SPEED_UP = 0.025;
/** The most it turns in a tick, in degrees, and how far off course it still goes at full speed. */
const TURN = 7;
const FULL_SPEED_WITHIN = 8;
/** Slowing down for the last blocks, so that the rider is not thrown at the shore. */
const SLOW_WITHIN = 4;
const ARRIVED = 0.6;
/** A point on the way is passed within this, turning for the next as the boat goes. */
const PASSING = 0.5;
/** The server puts back a boat that went where it may not: so far behind what was sent, it did not follow. */
const MAX_LAG = 1.5;
const LAGGING_FOR_TICKS = 20;

const degrees = (radians: number) => (radians * 180) / Math.PI;
/** Smallest turn from one heading to another, in degrees, and signed. */
const turnBetween = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** How a boat is going between two calls: a leg that is not the last does not stop it. */
const going = new WeakMap<object, { speed: number; heading: number }>();

/** The boat the bot sits in, or null. */
export const boatOf = (bot: BrickBot) => (bot.vehicle && /(_boat|_raft)$/.test(bot.vehicle.name ?? '') ? bot.vehicle : null);

/**
 * Brick 18: row to a point (x, z) on the water, from the seat of a boat. It does not choose the
 * way: the water along the line is clear, or the server says it is not and it reports so. With
 * `last` false the boat does not stop at the point and goes on to the next, `then`: it slows down
 * for the last blocks only as much as the turn there asks, since a boat at full pace swings a few blocks wide.
 */
export async function row(bot: BrickBot, to: { readonly x: number; readonly z: number }, last = true, maxMs = 60_000, then?: { readonly x: number; readonly z: number }): Promise<Done> {
    const boat = boatOf(bot);
    if (!boat) return failed('no_target', 'not sitting in a boat');
    let at = new Vec3(boat.position.x, boat.position.y, boat.position.z);
    // The heading as the game counts it: degrees, 0 facing south (+z), turning towards the west.
    const before = going.get(boat);
    let heading = before?.heading ?? degrees(Math.atan2(-(to.x - at.x), to.z - at.z));
    let speed = before?.speed ?? 0;
    let lagging = 0;
    const started = Date.now();
    const client = bot._client;
    // The rider is moved ahead of the boat each tick; a boat that stopped must not leave the rider's
    // idea of where it is somewhere else, or reach, walks and getting out are all worked out from there.
    const sitWhereTheBoatIs = () => bot.entity.position.set(boat.position.x, boat.position.y, boat.position.z);
    while (Date.now() - started < maxMs) {
        if (bot.interrupt_code) {
            sitWhereTheBoatIs();
            return failed('interrupted');
        }
        if (boatOf(bot) !== boat) return failed('refused', 'out of the boat');
        const dx = to.x - at.x;
        const dz = to.z - at.z;
        const remaining = Math.hypot(dx, dz);
        if (remaining < (last ? ARRIVED : PASSING)) {
            going.set(boat, { speed: last ? 0 : speed, heading });
            return done;
        }
        const wanted = degrees(Math.atan2(-dx, dz));
        const off = turnBetween(heading, wanted);
        heading += Math.max(-TURN, Math.min(TURN, off));
        const ahead = Math.abs(off) <= FULL_SPEED_WITHIN ? 1 : Math.max(0.25, 1 - (Math.abs(off) - FULL_SPEED_WITHIN) / 60);
        // The turn that waits at the end of this leg: none when it is the last (it stops) or no next point is known.
        const turnAfter = !last && then ? Math.abs(turnBetween(degrees(Math.atan2(-dx, dz)), degrees(Math.atan2(-(then.x - to.x), then.z - to.z)))) : 0;
        const bend = Math.max(0.3, 1 - turnAfter / 120);
        const target = last ? Math.min(TOP_SPEED * ahead, TOP_SPEED * Math.max(0.3, remaining / SLOW_WITHIN)) : TOP_SPEED * ahead * (remaining < SLOW_WITHIN * 1.5 ? bend : 1);
        speed = speed < target ? Math.min(target, speed + SPEED_UP) : target;
        const run = Math.min(speed, remaining);
        const radians = (heading * Math.PI) / 180;
        at = new Vec3(at.x - Math.sin(radians) * run, boat.position.y, at.z + Math.cos(radians) * run);
        client.write('vehicle_move', { x: at.x, y: at.y, z: at.z, yaw: heading, pitch: 0, onGround: false });
        try {
            // The oars turning, for whoever watches the boat: not every version of the game has the packet.
            client.write('steer_boat', { leftPaddle: true, rightPaddle: true });
        } catch {
            // Nothing to say.
        }
        // The rider is where the boat is, and looks where it goes.
        bot.entity.position.set(at.x, at.y, at.z);
        bot.entity.velocity.set(0, 0, 0);
        bot.entity.yaw = Math.PI - radians;
        lagging = Math.hypot(boat.position.x - at.x, boat.position.z - at.z) > MAX_LAG ? lagging + 1 : 0;
        if (lagging > LAGGING_FOR_TICKS) {
            sitWhereTheBoatIs();
            return failed('refused', 'the boat does not follow: something is in the way');
        }
        await sleep(TICK_MS);
    }
    sitWhereTheBoatIs();
    return failed('no_way', 'it took too long');
}

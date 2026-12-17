import { airborne } from '../bricks/fly.ts';
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import { trace } from '../bricks/trace.ts';
import { type CompanionBot, dimensionOf } from './shared.ts';

// A ghast's fireball can be struck: hit with anything, it flies off the way the striker looks, and one sent
// back into a ghast kills it. A blaze's small fireball cannot (the game does not let it be hit): the
// blaze is a ranged mob for `threats.ts` to weigh, and swinging at its balls would only waste the swing. A reflex of the body, not a decision: it runs on every tick of the
// physics, whatever the engine is doing (walking, mining, withdrawing), and does nothing at all
// while no fireball is in the air.

/**
 * A player's arm reaches three blocks in survival, measured to the box of what is struck. The server
 * ignores a blow that is out of reach, at no cost, and where a ball is is only an estimate (it speeds
 * up between two reports of the server): striking from further off is how the ones that pass at the
 * edge of the reach are not missed. Seen in play: at 3.4 one ball in six went by unstruck.
 */
const STRIKE = 6;
/** From here the bot faces the one that shot, so that the blow sends the ball back at it. */
const AIM_FROM = 16;
/**
 * Who shoots which ball, among those that can be struck. A shulker's bullet follows its target round corners and lifts whoever
 * it hits into the air for seconds, a fall that kills in the End: struck once, it bursts, as players do with a blade.
 */
const SHOOTERS: Readonly<Record<string, string>> = { fireball: 'ghast', shulker_bullet: 'shulker' };
/** What follows its target: struck when it comes near, whichever way it heads. */
const HOMING: ReadonlySet<string> = new Set(['shulker_bullet']);
/** The worlds those shooters live in: the reflex costs nothing elsewhere. */
const WORLDS: ReadonlySet<string> = new Set(['the_nether', 'the_end']);
/** The furthest a shooter is looked for. */
const SHOOTER_RANGE = 100;
/**
 * Blocks a tick that a ball sent back flies at: it leaves at one and speeds up as it goes. Only used to
 * guess how far ahead of a drifting shooter to aim.
 */
const RETURN_SPEED = 1.3;
/** Ticks of a shooter's past its drift is read from. */
const DRIFT_TICKS = 20;
/** Ticks after a blow in which the death of the one aimed at is put down to it. */
const KILL_WINDOW = 120;

const installed = new WeakSet<object>();

/** The shooter a ball came from: the one it is flying away from, whose line through the ball passes closest to it. */
function shooterOf(bot: CompanionBot, ball: Entity, heading: Vec3): Entity | null {
    const name = SHOOTERS[ball.name ?? ''];
    const speed = heading.norm();
    if (!name || speed === 0) return null;
    const back = heading.scaled(-1 / speed);
    let best: Entity | null = null;
    let least = Infinity;
    for (const entity of Object.values(bot.entities)) {
        if (entity.name !== name || entity.position.distanceTo(bot.entity.position) > SHOOTER_RANGE) continue;
        const along = entity.position.minus(ball.position);
        const behind = along.dot(back);
        // Off the line the ball came down: how far from it, and nothing that lies ahead of the ball.
        const off = behind > 0 ? along.minus(back.scaled(behind)).norm() : Infinity;
        if (off < least) [best, least] = [entity, off];
    }
    return best;
}

/**
 * A fireball is tracked by the server every ten ticks or so: its position only changes that often,
 * while it covers more than a block a tick. Where it is now is where it was last told to be, plus
 * its velocity (blocks per tick) for the ticks since.
 */
interface Flight {
    from: Vec3;
    updated: number;
    seen: number;
    /** What became of it, for the record: the closest it was predicted to be, the blows dealt, and the health the bot had when it first saw it. */
    closest: number;
    blows: number;
    health: number;
    name: string;
}

/** Where a shooter was, at which tick: its drift is read from two of these, the server gives no velocity for a walk. */
interface Sample {
    at: Vec3;
    tick: number;
    /** Blocks a tick, from the oldest sample still kept. */
    drift: Vec3;
}

/** Strike the fireballs that fly at the bot, back at whoever shot them, and the bullets of shulkers. Once per bot; only in the worlds where they are. */
export function watchFireballs(bot: CompanionBot): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    const flights = new Map<number, Flight>();
    const drifts = new Map<number, Sample[]>();
    /** The shooter last aimed at by a blow, and when: if it dies soon after, the blow killed it. */
    let aimedAt: { id: number; name: string; tick: number } | null = null;
    let tick = 0;
    bot.on('entityGone', (entity: Entity) => {
        drifts.delete(entity.id);
        if (aimedAt?.id === entity.id && tick - aimedAt.tick <= KILL_WINDOW) {
            trace(bot, { type: 'kill', shooter: aimedAt.name, after: tick - aimedAt.tick });
            aimedAt = null;
        }
    });
    /** Where a shooter will be when a ball sent from `from` gets there: its drift, over the flight. */
    const leadOf = (shooter: Entity, from: Vec3): Vec3 => {
        const centre = shooter.position.offset(0, (shooter.height ?? 4) / 2, 0);
        const track = drifts.get(shooter.id);
        const sample = track?.[track.length - 1];
        if (!sample) return centre;
        return centre.plus(sample.drift.scaled(centre.distanceTo(from) / RETURN_SPEED));
    };
    bot.on('physicsTick', () => {
        tick++;
        // In flight the head steers the wings: a blow struck from there would turn it off the way.
        if (!WORLDS.has(dimensionOf(bot)) || airborne(bot)) return;
        // Read how each shooter drifts, from where it was a little while ago.
        for (const entity of Object.values(bot.entities)) {
            if (entity.name !== 'ghast' && entity.name !== 'shulker') continue;
            const track = drifts.get(entity.id) ?? [];
            const last = track[track.length - 1];
            if (last?.at.equals(entity.position)) continue;
            const old = track[0];
            const drift = old && tick > old.tick ? entity.position.minus(old.at).scaled(1 / (tick - old.tick)) : new Vec3(0, 0, 0);
            track.push({ at: entity.position.clone(), tick, drift });
            // A second of history: enough to read a drift, short enough to follow a turn.
            while (track.length > 1 && tick - (track[0]?.tick ?? tick) > DRIFT_TICKS) track.shift();
            drifts.set(entity.id, track);
        }
        const eye = bot.entity.position.offset(0, 1.62, 0);
        for (const ball of Object.values(bot.entities)) {
            if (!ball.name || SHOOTERS[ball.name] === undefined) continue;
            let flight = flights.get(ball.id);
            if (!flight) flights.set(ball.id, (flight = { from: ball.position.clone(), updated: tick, seen: tick, closest: Infinity, blows: 0, health: bot.health, name: ball.name }));
            flight.seen = tick;
            if (!flight.from.equals(ball.position)) [flight.from, flight.updated] = [ball.position.clone(), tick];
            const heading = ball.velocity;
            // A shulker's bullet homes in, slowly and a block at a time: no velocity worth reading (the server sends it none), and
            // whatever way it goes it comes for the bot. Read as a fireball, none was ever struck, and the bot was lifted off every
            // ladder of an End city.
            const homing = HOMING.has(ball.name);
            const now = (homing ? ball.position : flight.from.plus(heading.scaled(tick - flight.updated))).offset(0, (ball.height ?? 1) / 2, 0);
            const away = now.minus(eye);
            // Flying at the bot: it gets closer.
            if (!homing && heading.dot(away) >= 0) continue;
            const distance = away.norm();
            flight.closest = Math.min(flight.closest, distance);
            if (distance > AIM_FROM) continue;
            const shooter = shooterOf(bot, ball, heading);
            if (shooter) {
                // A ball goes the way the bot looks, but from where it is struck, not from the eyes: aim along
                // the line from the ball to where the shooter will be, and look that way from here. Seen from
                // thirty blocks off, the three blocks between eye and ball are a miss.
                const target = leadOf(shooter, now);
                void bot.lookAtNow(eye.plus(target.minus(now)));
            }
            if (distance > STRIKE) continue;
            // A bullet is struck where it is: it bursts, it is sent nowhere.
            if (homing) void bot.lookAtNow(now);
            bot.attack(ball);
            flight.blows++;
            if (shooter) aimedAt = { id: shooter.id, name: shooter.name ?? '', tick };
            trace(bot, { type: 'deflect', ball: ball.name, distance: Math.round(distance * 10) / 10, at: shooter ? `${shooter.name}@${Math.floor(shooter.position.x)},${Math.floor(shooter.position.y)},${Math.floor(shooter.position.z)}` : 'nobody' });
        }
        // A ball that is gone has landed, been struck away or burst: say how it went, once, when it came near.
        for (const [id, flight] of flights) {
            if (tick - flight.seen < 3) continue;
            flights.delete(id);
            if (flight.closest <= AIM_FROM) trace(bot, { type: 'ball', ball: flight.name, closest: Math.round(flight.closest * 10) / 10, blows: flight.blows, lost: Math.round((flight.health - bot.health) * 10) / 10 });
        }
    });
}

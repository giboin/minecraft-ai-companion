import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import { trace } from '../bricks/trace.ts';
import { type CompanionBot, dimensionOf } from './shared.ts';

// A fireball can be struck: hit with anything, it flies off the way the striker looks, and one sent
// back into a ghast kills it. A reflex of the body, not a decision: it runs on every tick of the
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
/** Who shoots which ball. */
const SHOOTERS: Readonly<Record<string, string>> = { fireball: 'ghast', small_fireball: 'blaze' };
/** Ticks before the same ball is struck again: a blow that landed has sent it away, one that did not is worth another. */
const RETRY_TICKS = 4;
/** The furthest a shooter is looked for. */
const SHOOTER_RANGE = 100;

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

/** Strike the fireballs that fly at the bot, back at whoever shot them. Once per bot; only in the nether, where they are. */
export function watchFireballs(bot: CompanionBot): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    const flights = new Map<number, Flight>();
    let tick = 0;
    bot.on('physicsTick', () => {
        tick++;
        if (dimensionOf(bot) !== 'the_nether') return;
        const eye = bot.entity.position.offset(0, 1.62, 0);
        for (const ball of Object.values(bot.entities)) {
            if (!ball.name || SHOOTERS[ball.name] === undefined) continue;
            let flight = flights.get(ball.id);
            if (!flight) flights.set(ball.id, (flight = { from: ball.position.clone(), updated: tick, seen: tick, closest: Infinity, blows: 0, health: bot.health, name: ball.name }));
            flight.seen = tick;
            if (!flight.from.equals(ball.position)) [flight.from, flight.updated] = [ball.position.clone(), tick];
            const heading = ball.velocity;
            const now = flight.from.plus(heading.scaled(tick - flight.updated)).offset(0, (ball.height ?? 1) / 2, 0);
            const away = now.minus(eye);
            // Flying at the bot: it gets closer.
            if (heading.dot(away) >= 0) continue;
            const distance = away.norm();
            flight.closest = Math.min(flight.closest, distance);
            if (distance > AIM_FROM) continue;
            const shooter = shooterOf(bot, ball, heading);
            if (shooter) void bot.lookAt(shooter.position.offset(0, (shooter.height ?? 4) / 2, 0), true);
            if (distance > STRIKE) continue;
            bot.attack(ball);
            flight.blows++;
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

import { airborne } from '../bricks/fly.ts';
import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import { type CompanionBot, dimensionOf, metadataOf } from './shared.ts';

// The dragon's breath: a fireball that bursts into a cloud, or the cloud it breathes onto the fountain when it perches. Both are
// magic and hurt through any armor; a player steps out of them. A reflex of the body, run in the End only.

/** A cloud is left this much wider than it says: it drifts, and the bot's own box is a block wide. */
const CLOUD_MARGIN = 1.5;
/**
 * The same while bottles are filled at its edge on purpose (compositions/bottle.ts): the game hurts whoever's middle is within
 * the radius, and fills a bottle used within two blocks of the cloud's box. With the wider margin, the bot ran from every cloud
 * it stood by to fill one.
 */
const BOTTLING_MARGIN = 0.4;
/** The bots filling bottles at a cloud's edge. */
const bottlers = new WeakSet<CompanionBot>();

/** The bot fills bottles at the edge of the clouds (`on`), or no longer: the reflex keeps it nearer them meanwhile. */
export function fillingAtClouds(bot: CompanionBot, on: boolean): void {
    if (on) bottlers.add(bot);
    else bottlers.delete(bot);
}

/** How near a cloud's middle the bot may stand, beyond its radius, before the reflex takes it away. */
export const cloudMargin = (bot: CompanionBot): number => (bottlers.has(bot) ? BOTTLING_MARGIN : CLOUD_MARGIN);
/** A fireball whose line passes this close to the bot will leave its cloud on it. */
const FIREBALL_MISS = 5;
/** How far ahead a fireball's flight is followed, in ticks. */
const FIREBALL_TICKS = 40;
/** How long one dodge runs for, in ticks of physics: a sprint of four or five blocks. */
const DODGE_TICKS = 12;
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Ticks of the dodge under way, by bot. */
const dodges = new WeakMap<CompanionBot, number>();

/** Where the dragon's breath is, or soon will be, too close to the bot: a cloud it stands in, a fireball whose line passes over it. */
function breathNear(bot: CompanionBot): Vec3 | null {
    const here = bot.entity.position;
    for (const entity of Object.values(bot.entities)) {
        if (entity.name === 'area_effect_cloud') {
            const radius = metadataOf(bot, entity, 'radius') ?? 3;
            if (flat(entity.position, here) < radius + cloudMargin(bot) && Math.abs(entity.position.y - here.y) < 3) return entity.position;
        } else if (entity.name === 'dragon_fireball') {
            const velocity = entity.velocity;
            const speed2 = velocity.dot(velocity);
            const relative = entity.position.minus(here.offset(0, 1, 0));
            const ticks = speed2 > 0 ? Math.max(0, Math.min(FIREBALL_TICKS, -relative.dot(velocity) / speed2)) : 0;
            const closest = relative.plus(velocity.scaled(ticks));
            if (closest.norm() < FIREBALL_MISS && (speed2 > 0 ? ticks < FIREBALL_TICKS : relative.norm() < FIREBALL_MISS)) return here.plus(closest);
        }
    }
    return null;
}

/** The phase of the dragon's mind in which it charges straight at a player (the game's eighth). */
const CHARGING = 8;
/** A charge whose line passes this close to the bot will hit it: the dragon is a dozen blocks wide, its head leads. */
const CHARGE_MISS = 6;
/** How far ahead a charge is followed, in ticks: about as long as a dodge needs to take the bot out of its way. */
const CHARGE_TICKS = 25;
/** Ticks of positions the dragon's speed is worked out from: the server sends none for it. */
const TRACK_TICKS = 5;

/** The dragon's last positions, one per tick of physics, by dragon. */
const tracks = new WeakMap<Entity, Vec3[]>();

/** One more position of each dragon in sight: every tick, a dodge under way or not, so that its speed is never read across a gap. */
function track(bot: CompanionBot): void {
    for (const entity of Object.values(bot.entities)) {
        if (entity.name !== 'ender_dragon') continue;
        const seen = tracks.get(entity) ?? [];
        seen.push(entity.position.clone());
        if (seen.length > TRACK_TICKS) seen.shift();
        tracks.set(entity, seen);
    }
}

/**
 * A charging dragon whose line passes too close to the bot: the way out of it, sideways to its flight (running before it, it
 * catches up), on the side the line leaves the bot. Its speed from its last positions; null when no charge comes.
 */
function chargeNear(bot: CompanionBot): { at: Vec3; out: { x: number; z: number } } | null {
    const here = bot.entity.position.offset(0, 1, 0);
    for (const entity of Object.values(bot.entities)) {
        if (entity.name !== 'ender_dragon') continue;
        const seen = tracks.get(entity) ?? [];
        if (metadataOf(bot, entity, 'phase') !== CHARGING || seen.length < TRACK_TICKS) continue;
        const velocity = entity.position.minus(seen[0]!).scaled(1 / (seen.length - 1));
        const speed2 = velocity.dot(velocity);
        if (speed2 === 0) continue;
        const relative = entity.position.minus(here);
        const ticks = -relative.dot(velocity) / speed2;
        if (ticks < 0 || ticks > CHARGE_TICKS) continue;
        const closest = relative.plus(velocity.scaled(ticks));
        if (closest.norm() >= CHARGE_MISS) continue;
        // Across its flight, away from where its line passes (the line goes by on the bot's left: out to the right).
        const across = { x: velocity.z, z: -velocity.x };
        const side = across.x * -closest.x + across.z * -closest.z >= 0 ? 1 : -1;
        return { at: here.plus(closest), out: { x: across.x * side, z: across.z * side } };
    }
    return null;
}

/** Ground to run on: a block under one of the next few steps that way, so that a dodge never runs off the island. */
function groundAhead(bot: CompanionBot, yaw: number): boolean {
    const here = bot.entity.position;
    for (let step = 2; step <= 5; step++) {
        const at = here.offset(-Math.sin(yaw) * step, 0, -Math.cos(yaw) * step);
        let floor = false;
        for (let down = 1; down <= 4 && !floor; down++) floor = bot.blockAt(at.offset(0, -down, 0))?.boundingBox === 'block';
        if (!floor) return false;
    }
    return true;
}

/**
 * The dragon's fire and its breath are dodged as a player dodges them, by a reflex of the body: on every tick of the physics, in
 * the End, a fireball coming down on the bot or a cloud it stands in sends it sprinting away, whatever the bot was doing (a fight,
 * a walk, nothing at all: an idle bot was killed where it stood). The breath is magic: no armor stops it. Once per bot.
 */
export function watchBreath(bot: CompanionBot): void {
    if (dodges.has(bot)) return;
    dodges.set(bot, 0);
    bot.on('physicsTick', () => {
        // In flight the legs do nothing: the dragon's breath is flown out of, not run from.
        if (airborne(bot)) return;
        if (dimensionOf(bot) === 'the_end') track(bot);
        const left = dodges.get(bot) ?? 0;
        if (left > 0) {
            dodges.set(bot, left - 1);
            if (left === 1) {
                bot.setControlState('forward', false);
                bot.setControlState('sprint', false);
                bot.setControlState('jump', false);
            }
            return;
        }
        if (dimensionOf(bot) !== 'the_end') return;
        const here = bot.entity.position;
        const breath = breathNear(bot);
        const charge = breath ? null : chargeNear(bot);
        const danger = breath ?? charge?.at;
        if (!danger) return;
        // Straight away from the breath, across the flight of a charge; if the island ends that way, a quarter turn either side.
        const away = charge ? Math.atan2(-charge.out.x, -charge.out.z) : Math.atan2(-(here.x - danger.x), -(here.z - danger.z));
        const yaw = [away, away + Math.PI / 2, away - Math.PI / 2].find(candidate => groundAhead(bot, candidate));
        if (yaw === undefined) return;
        bot.pathfinder.setGoal(null);
        // Eyes on the ground ahead: a glance level across the island meets an enderman's, and the dodge would anger it.
        void bot.lookNow(yaw, -0.6);
        bot.setControlState('forward', true);
        bot.setControlState('sprint', true);
        bot.setControlState('jump', true);
        dodges.set(bot, DODGE_TICKS);
        console.log(charge ? `[breath] dodging the dragon's charge, its line ${flat(danger, here).toFixed(1)} blocks off` : `[breath] dodging the dragon's breath ${flat(danger, here).toFixed(1)} blocks off`);
    });
}

/** A dodge is under way: whatever else the bot does leaves its legs alone meanwhile. */
export const dodging = (bot: CompanionBot): boolean => (dodges.get(bot) ?? 0) > 0;


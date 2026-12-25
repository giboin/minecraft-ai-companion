import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode } from '../types.ts';
import { canShoot, inSight, shoot } from './archery.ts';
import { loot } from './fight.ts';
import { consume, eatIfHurt } from './hand.ts';
import { reachTo, STRIKE_REACH } from './shelter.ts';
import { handsFree, lowerShield, missileComing, raiseShield } from './shield.ts';
import { type CompanionBot, bestBlade, bossHealth, goals, metadataOf, wait } from './shared.ts';

// The wither, fought as players fight it, most often two together: it wakes swelling for ten seconds, untouchable, then blows
// up; the bot stands off until then. Above half its health it hovers five blocks over whoever it goes for, out of a blade's reach,
// and is shot with the bow; below half its armor turns arrows aside, and it comes down to its target's height: then the blade.
// Its skulls blow up where they land and wither whoever they hit: the shield is up towards it between two blows or two arrows,
// a bucket of milk is drunk when the withering eats the health, and the bot stands back to eat when it is low. It heals itself
// a point a second: the fight does not pause long. Its nether star falls where it dies, and is picked up.

const WITHER = 'wither';
/** Its health at full: it has its armor (and arrows glance off) from half of it down. */
const FULL = 300;
const ARMORED = FULL / 2;
/** How far it is looked for: it flies about the bot, and a player it goes for may draw it some way off. */
const RANGE = 48;
/** How far the bot stands off while it swells: its waking blast hurts out to twice its power of seven. */
const STAND_OFF = 16;
/** Under this, the bot stands back to eat and heal; back in from the second. A skull takes eight, and the withering more. */
const RETREAT_BELOW = 12;
const HEALED = 18;
/** Healing that brings no health back in this long is given up for the fight. */
const STALLED_HEAL_MS = 8000;
/**
 * After healing that stalled, how long the fight goes on before the bot stands back again: stood back again at once, a withered bot
 * that could not out-heal the withering healed behind its shield for a minute and a half, four arrows loosed, and died there.
 */
const FIGHT_ON_MS = 12_000;
/** Its skulls, met with the shield: a draw of the bow is let go for one on its way. */
const SKULLS: ReadonlySet<string> = new Set(['wither_skull']);
/**
 * A skull this close and coming cuts a draw short. Not further: it shoots one every second or two, and a bot that let go of the
 * string for every skull twelve blocks off loosed no arrow in a minute.
 */
const SKULL_NEAR = 6;
/** Further than this it is walked towards, to have it in the bow's reach again. */
const BOW_REACH = 28;
/** Withered and under this, a bucket of milk carried is drunk: the withering goes on eating the health a point at a time. */
const MILK_BELOW = 14;
/** Eaten between two moves under this: a long fight heals only on a full stomach. */
const EAT_BELOW = 14;
/** The blade's swing, for a sword. */
const SWING_MS = 625;
const TICK_MS = 100;
/** The fight is given up after this long: it heals faster than a bot with nothing that reaches it hurts it. */
const FIGHT_MS = 10 * 60_000;
/** Arrows in a row with no health lost before the bow is put away for the blade, or the bot goes closer. */
const MISSES = 4;

const alive = (bot: CompanionBot, entity: Entity) => bot.entities[entity.id] !== undefined;
const eyes = (bot: CompanionBot) => bot.entity.position.offset(0, 1.62, 0);
const healthOf = (bot: CompanionBot, _wither: Entity) => bossHealth(bot, WITHER, FULL);
/** How long it swells once it is there: two hundred and twenty ticks, and a moment more for the blast. */
const SWELL_MS = 12_000;
/** When each wither was first seen: one just built swells for a while, whatever its metadata says. */
const firstSeen = new Map<number, number>();

/**
 * It still swells, untouchable, before its blast: the ticks its metadata `inv` counts down, or, should the metadata not tell, one
 * seen for less than its swelling and still short of its full health (it grows back to it as it swells). Read wrong, the fight
 * went straight up to it, and the blast took eight health off a bot in iron before the first skull.
 */
function swelling(bot: CompanionBot, wither: Entity): boolean {
    if (!firstSeen.has(wither.id)) firstSeen.set(wither.id, Date.now());
    if ((metadataOf(bot, wither, 'inv') ?? 0) > 0) return true;
    return Date.now() - firstSeen.get(wither.id)! < SWELL_MS && (healthOf(bot, wither) ?? 0) < FULL;
}

const nearestWither = (bot: CompanionBot): Entity | undefined =>
    Object.values(bot.entities)
        .filter(entity => entity.name === WITHER && entity.position.distanceTo(bot.entity.position) <= RANGE)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];

const withered = (bot: CompanionBot): boolean => {
    const id = bot.registry.effectsByName?.Wither?.id;
    return id !== undefined && bot.entity.effects?.[id] !== undefined;
};

/** The shield turned to it, up: a skull hits the side it is held to. */
async function guard(bot: CompanionBot, wither: Entity): Promise<void> {
    await bot.lookAt(wither.position.offset(0, (wither.height ?? 3.5) / 2, 0), true);
    raiseShield(bot, WITHER);
}

/** Drink the milk carried when the withering eats too much of the health: it clears every effect. */
async function cure(bot: CompanionBot): Promise<void> {
    if (!withered(bot) || bot.health >= MILK_BELOW) return;
    if (!bot.inventory.items().some(stack => stack.name === 'milk_bucket')) return;
    lowerShield(bot, WITHER);
    await consume(bot, 'milk_bucket');
}

/**
 * Heal where it stands: milk, a meal, the shield up towards it between two mouthfuls, until health is back. Not a walk away: it
 * flies faster than the bot runs and goes on shooting at its back (a bot that ran twenty blocks from it died of the skulls on the way).
 */
async function standBack(bot: CompanionBot, wither: Entity): Promise<boolean> {
    console.log(`[wither] health ${bot.health}: healing behind the shield`);
    bot.pathfinder.setGoal(null);
    const until = Date.now() + 45_000;
    // Healing goes on a full stomach: with nothing left to eat and no health coming back, the fight is taken up again rather than
    // the wither left to heal itself, a point a second.
    let lastGain = Date.now();
    let best = bot.health;
    while (bot.health < HEALED && Date.now() < until && Date.now() - lastGain < STALLED_HEAL_MS && alive(bot, wither) && !bot.interrupt_code) {
        if (bot.health > best + 0.5) [best, lastGain] = [bot.health, Date.now()];
        lowerShield(bot, WITHER);
        // A skull on its way: the shield up first, the meal after.
        if (!missileComing(bot, SKULLS)) {
            await cure(bot);
            await eatIfHurt(bot, 20);
        }
        await guard(bot, wither);
        await wait(300);
    }
    lowerShield(bot, WITHER);
    return bot.health >= HEALED;
}

/** Strike it as long as it is within the blade's reach, following it about: back to the caller once it is out of reach a while. */
async function strike(bot: CompanionBot, wither: Entity): Promise<number> {
    const blade = bestBlade(bot);
    if (blade) await bricks.hold(bot, blade);
    let blows = 0;
    let lastBlow = Date.now();
    let outOfReach = Date.now();
    bot.pathfinder.setMovements(bricks.movementsFor(bot, bricks.LIGHT_FOOTED));
    bot.pathfinder.setGoal(new goals.GoalFollow(wither, 1.5), true);
    try {
        while (alive(bot, wither) && !bot.interrupt_code && bot.health >= RETREAT_BELOW) {
            const reach = reachTo(eyes(bot), wither);
            if (reach > STRIKE_REACH) {
                // Above half it hovers over the bot's head: no use standing under it with a blade, the bow takes over.
                if (Date.now() - outOfReach > 4000) break;
                raiseShield(bot, WITHER);
            } else {
                outOfReach = Date.now();
                if (Date.now() - lastBlow >= SWING_MS) {
                    if (blade && bot.heldItem?.name !== blade) await bricks.hold(bot, blade);
                    const struck = await handsFree(bot, () => bricks.attack(bot, wither));
                    lastBlow = Date.now();
                    if (struck.ok) blows++;
                } else raiseShield(bot, WITHER);
            }
            await cure(bot);
            await wait(TICK_MS);
        }
    } finally {
        bot.pathfinder.setGoal(null);
        lowerShield(bot, WITHER);
    }
    return blows;
}

/** Further than this from the spot a fight keeps to, the bot goes back to it between two shots. */
const KEPT_TO = 6;

export interface WitherFight {
    /**
     * Where the fight is kept, when it is kept somewhere (among the animals the wither is let kill): the bot stands off its blast on
     * that side, and goes back there between two shots. The wither goes for the bot first: it comes where the bot stands.
     */
    readonly keepTo?: () => Vec3 | null;
}

/**
 * Fight the wither in sight until it dies, alongside whoever else fights it. Resolves to the kills (one or none), with a code when
 * the fight was given up.
 */
export async function slayWither(bot: CompanionBot, options: WitherFight = {}): Promise<{ killed: number; code?: FailureCode }> {
    let wither = nearestWither(bot);
    if (!wither) {
        skills.log(bot, 'No wither in sight to fight.');
        return { killed: 0, code: 'not_found' };
    }
    const started = Date.now();
    let lastHealth = healthOf(bot, wither) ?? FULL;
    let lastSeen: Vec3 = wither.position.clone();
    let misses = 0;
    let fightOnUntil = 0;
    let arrows = 0;
    let blows = 0;
    // Its death is told by the game, not guessed from it being out of sight: one that flew off after a player is still about.
    let died = false;
    const dead = (entity: Entity) => {
        if (entity.name !== WITHER) return;
        died = true;
        lastSeen = entity.position.clone();
    };
    bot.on('entityDead', dead);
    try {
        while (!died && !bot.interrupt_code && Date.now() - started < FIGHT_MS) {
            wither = (wither && alive(bot, wither) ? wither : nearestWither(bot)) ?? undefined;
            if (!wither) break;
            lastSeen = wither.position.clone();
            const health = healthOf(bot, wither) ?? lastHealth;
            if (Math.abs(health - lastHealth) >= 20) console.log(`[wither] its health ${Math.round(health)}, mine ${Math.round(bot.health)}`);
            lastHealth = health;
            if (!firstSeen.has(wither.id)) console.log(`[wither] seen: health ${healthOf(bot, wither)}, inv ${metadataOf(bot, wither, 'inv')}`);
            // Swelling, nothing touches it: out of its blast, the shield towards it.
            if (swelling(bot, wither)) {
                // Out of its blast on the side of the spot the fight keeps to, when that spot is out of it.
                const kept = options.keepTo?.();
                if (kept && kept.distanceTo(wither.position) >= STAND_OFF && kept.distanceTo(bot.entity.position) > KEPT_TO) await bricks.goTo(bot, { cell: { x: kept.x, y: kept.y, z: kept.z }, within: 3 }, bricks.LIGHT_FOOTED);
                else if (wither.position.distanceTo(bot.entity.position) < STAND_OFF) await bricks.goTo(bot, { awayFromEntity: wither, distance: STAND_OFF + 2 }, bricks.LIGHT_FOOTED);
                await guard(bot, wither);
                await wait(TICK_MS * 5);
                continue;
            }
            if (bot.health < RETREAT_BELOW && Date.now() >= fightOnUntil) {
                if (!(await standBack(bot, wither))) fightOnUntil = Date.now() + FIGHT_ON_MS;
                continue;
            }
            await cure(bot);
            await eatIfHurt(bot, EAT_BELOW);
            const armored = health <= ARMORED;
            // Kept among the animals it is let kill: back there between two shots, and it follows.
            const kept = options.keepTo?.();
            if (kept && kept.distanceTo(bot.entity.position) > KEPT_TO) {
                await bricks.goTo(bot, { cell: { x: kept.x, y: kept.y, z: kept.z }, within: 3 }, bricks.LIGHT_FOOTED);
                continue;
            }
            // Above half and a bow: shot. Arrows that do nothing (it is behind something, or its armor is up already) hand it to the blade.
            if (!armored && canShoot(bot) && inSight(bot, wither) && misses < MISSES) {
                lowerShield(bot, WITHER);
                bot.pathfinder.setGoal(null);
                const shot = await shoot(bot, wither, { aimAt: 0.4, danger: () => missileComing(bot, SKULLS, SKULL_NEAR) !== null });
                if (!shot.ok && shot.why === 'interrupted') {
                    await guard(bot, wither);
                    await wait(500);
                    continue;
                }
                await wait(300);
                const after = alive(bot, wither) ? (healthOf(bot, wither) ?? health) : 0;
                if (shot.ok) arrows++;
                misses = shot.ok && after < health ? 0 : misses + 1;
                continue;
            }
            misses = 0;
            const reach = reachTo(eyes(bot), wither);
            if (reach <= STRIKE_REACH + 2 || armored) {
                blows += await strike(bot, wither);
                continue;
            }
            // Out of reach of both: it comes to its target, and is not chased on foot (a chase of twenty seconds under its skulls).
            // Only one gone out of the bow's range is walked towards.
            await guard(bot, wither);
            if (wither.position.distanceTo(bot.entity.position) > BOW_REACH) await bricks.goTo(bot, { entity: wither, within: BOW_REACH / 2 }, bricks.LIGHT_FOOTED);
            else await wait(TICK_MS * 3);
        }
    } finally {
        bot.removeListener('entityDead', dead);
        bot.pathfinder.setGoal(null);
        lowerShield(bot, WITHER);
    }
    skills.log(bot, died ? `The wither is dead: ${blows} blow(s), ${arrows} arrow(s).` : `The wither still stands (health ${Math.round(lastHealth)}): ${blows} blow(s), ${arrows} arrow(s).`);
    if (!died) return { killed: 0 };
    // Its star falls where it died, and does not burn nor blow up.
    await loot(bot, [lastSeen]);
    return { killed: 1 };
}

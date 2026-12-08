import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { menaceOf } from '../threats.ts';
import { canShoot, inSight, shoot } from './archery.ts';
import { reachTo, STRIKE_REACH } from './shelter.ts';
import { handsFree, lowerShield, raiseShield } from './shield.ts';
import { type CompanionBot, bestBlade, goals, wait } from './shared.ts';

// The fight the engine asks for when it decides to stand (defense.ts): the monsters within a range, the
// nearest first, until none is left. As a player fights: what is still far off is shot when a bow is carried,
// what is not to be stood next to (a creeper) is only ever shot, and what comes close is struck with the best
// blade, the shield up between two blows, since a blade only hits hard once it has had time to swing back.

/** Further off than this, a creature is shot rather than walked up to, when there is a bow. */
const SHOOT_FROM = 5;
/** Within this, the shield is up between blows. */
const GUARD_FROM = 5;
/** A creature that gets no nearer in this long is out of reach on foot: the next one is fought. */
const STALL_MS = 8000;
/** Missed arrows in a row before a creature is taken for out of the bow's reach too. */
const MISSES = 4;
const TICK_MS = 50;

/** How long a blade takes to swing back to a full blow: the game's attack speed of each kind. */
function swingMs(blade: string | null): number {
    if (!blade) return 250;
    if (blade.endsWith('_sword')) return 625;
    return /^(wooden|stone)_axe$/.test(blade) ? 1250 : 1000;
}

/** The health of a creature, as its metadata tells it (mineflayer keeps none for anyone but the bot); undefined when unknown. */
function healthOf(bot: CompanionBot, entity: Entity): number | undefined {
    const keys = (bot.registry.entitiesByName[entity.name ?? ''] as { metadataKeys?: readonly string[] } | undefined)?.metadataKeys;
    const index = keys?.indexOf('health') ?? -1;
    const value = index >= 0 ? (entity.metadata as unknown[] | undefined)?.[index] : undefined;
    return typeof value === 'number' ? value : undefined;
}

const alive = (bot: CompanionBot, entity: Entity) => bot.entities[entity.id] !== undefined;
const eyes = (bot: CompanionBot) => bot.entity.position.offset(0, 1.62, 0);

/** The nearest enemy within range that has not been given up on. */
function nearestEnemy(bot: CompanionBot, range: number, isEnemy: (entity: Entity) => boolean, skipped: ReadonlySet<number>): Entity | null {
    const here = bot.entity.position;
    return (
        Object.values(bot.entities)
            .filter(entity => entity !== bot.entity && !skipped.has(entity.id) && isEnemy(entity) && entity.position.distanceTo(here) <= range)
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0] ?? null
    );
}

/** Should this one be shot rather than struck, from where the bot stands? */
function toShoot(bot: CompanionBot, enemy: Entity): boolean {
    const menace = menaceOf(enemy.name ?? '');
    if (menace.arrowproof || !canShoot(bot) || !inSight(bot, enemy)) return false;
    return menace.manner === 'keep_away' || reachTo(eyes(bot), enemy) > SHOOT_FROM;
}

/**
 * Walk up to one creature and strike it until it is dead, the shield up between blows. Ends early when a
 * bow would do better (it backed off), or when it cannot be got near: false then.
 */
async function strike(bot: CompanionBot, enemy: Entity): Promise<{ blows: number; reached: boolean }> {
    const blade = bestBlade(bot);
    if (blade) await bricks.hold(bot, blade);
    const swing = swingMs(blade);
    let blows = 0;
    let lastBlow = 0;
    let closest = Infinity;
    let progress = Date.now();
    bot.pathfinder.setGoal(new goals.GoalFollow(enemy, 1.5), true);
    try {
        while (alive(bot, enemy) && !bot.interrupt_code) {
            const reach = reachTo(eyes(bot), enemy);
            if (reach < closest - 0.5) [closest, progress] = [reach, Date.now()];
            if (reach > STRIKE_REACH && Date.now() - progress > STALL_MS) return { blows, reached: false };
            if (toShoot(bot, enemy)) break;
            if (reach <= GUARD_FROM) raiseShield(bot, 'fight');
            else lowerShield(bot, 'fight');
            if (reach <= STRIKE_REACH && Date.now() - lastBlow >= swing) {
                const struck = await handsFree(bot, () => bricks.attack(bot, enemy));
                lastBlow = Date.now();
                if (struck.ok) blows++;
            }
            await wait(TICK_MS);
        }
    } finally {
        bot.pathfinder.setGoal(null);
        lowerShield(bot, 'fight');
    }
    return { blows, reached: true };
}

/** Fight every enemy within `range`, nearest first, until none is left. */
export async function fight(bot: CompanionBot, range: number, isEnemy: (entity: Entity) => boolean): Promise<void> {
    const skipped = new Set<number>();
    const misses = new Map<number, number>();
    let blows = 0;
    let arrows = 0;
    let fought = 0;
    for (let enemy = nearestEnemy(bot, range, isEnemy, skipped); enemy && !bot.interrupt_code; enemy = nearestEnemy(bot, range, isEnemy, skipped)) {
        if (toShoot(bot, enemy)) {
            bot.pathfinder.setGoal(null);
            const health = healthOf(bot, enemy);
            const shot = await shoot(bot, enemy);
            if (shot.ok) arrows++;
            // A hit shows in its health, when the server tells it; a miss in a row too many and it is left to the blade.
            await wait(300);
            const after = healthOf(bot, enemy);
            const hit = !alive(bot, enemy) || (shot.ok && (after === undefined || health === undefined || after < health));
            const missed = hit ? 0 : (misses.get(enemy.id) ?? 0) + 1;
            misses.set(enemy.id, missed);
            if (!shot.ok || missed >= MISSES) {
                if (menaceOf(enemy.name ?? '').manner === 'keep_away') skipped.add(enemy.id);
                else {
                    const { blows: dealt, reached } = await strike(bot, enemy);
                    blows += dealt;
                    if (!reached) skipped.add(enemy.id);
                }
            }
            if (!alive(bot, enemy)) fought++;
            continue;
        }
        // What blows up or poisons is never walked up to: without a bow it is left to the engine's retreat.
        if (menaceOf(enemy.name ?? '').manner === 'keep_away') {
            skipped.add(enemy.id);
            continue;
        }
        const { blows: dealt, reached } = await strike(bot, enemy);
        blows += dealt;
        if (!reached) skipped.add(enemy.id);
        if (!alive(bot, enemy)) fought++;
    }
    skills.log(bot, blows + arrows === 0 ? 'No enemies nearby to fight.' : `Fought ${fought} enemie(s): ${blows} blow(s), ${arrows} arrow(s).`);
}

import type { Item } from 'prismarine-item';
import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { menaceKind, menaceOf } from '../threats.ts';
import { canShoot, inSight, shoot } from './archery.ts';
import { dodging } from './breath.ts';
import { reachTo, STRIKE_REACH } from './shelter.ts';
import { handsFree, lowerShield, raiseShield } from './shield.ts';
import { type CompanionBot, bestBlade, goals, leap, lootingBlade, lootingOf, metadataOf, sweepsWrongly, wait } from './shared.ts';

// The fight the engine asks for when it decides to stand (defense.ts): the monsters within a range, the
// nearest first, until none is left. As a player fights: what is still far off is shot when a bow is carried,
// what is not to be stood next to (a creeper) is only ever shot, and what comes close is struck with the best
// blade, the shield up between two blows, since a blade only hits hard once it has had time to swing back.

/** Further off than this, a creature is shot rather than walked up to, when there is a bow. */
const SHOOT_FROM = 5;
/**
 * Once at the blade, a creature has to back off this far before the bow is taken again: a blow knocks it back a
 * couple of blocks, and the bot would otherwise change hands after every one.
 */
const BACK_TO_BOW = 9;
/** Something within this while the bow is drawn: the string is let go and the blade taken. */
const TOO_CLOSE = 3.5;
/** Within this, the shield is up between blows. */
const GUARD_FROM = 5;
/** A creature that gets no nearer in this long is out of reach on foot: the next one is fought. */
const STALL_MS = 8000;
/** Missed arrows in a row before a creature is taken for out of the bow's reach too. */
const MISSES = 4;
const TICK_MS = 50;
/** How far one already taken on is still fought. */
const PURSUIT = 24;
/** The loot of the fight: how far from where one fell it is looked for, how many are picked up at most, and the moment it takes to land. */
const LOOT_SPREAD = 4;
/** How far below where one died its loot is looked for: down to the floor under a blaze, not into a ravine. */
const LOOT_DROP = 24;
const MAX_LOOT = 8;
const LOOT_SETTLE_MS = 600;

/** How long a blade takes to swing back to a full blow: the game's attack speed of each kind. */
function swingMs(blade: string | null): number {
    if (!blade) return 250;
    if (blade.endsWith('_sword')) return 625;
    return /^(wooden|stone)_axe$/.test(blade) ? 1250 : 1000;
}

/** The health of a creature, as its metadata tells it (mineflayer keeps none for anyone but the bot); undefined when unknown. */
const healthOf = (bot: CompanionBot, entity: Entity): number | undefined => metadataOf(bot, entity, 'health');

const alive = (bot: CompanionBot, entity: Entity) => bot.entities[entity.id] !== undefined;
const eyes = (bot: CompanionBot) => bot.entity.position.offset(0, 1.62, 0);

/**
 * The nearest enemy within range that has not been given up on. One already taken on is not let go of because it
 * backed off a little: a blaze drifts out of the range the fight started with and goes on shooting from there.
 */
function nearestEnemy(bot: CompanionBot, range: number, isEnemy: (entity: Entity) => boolean, skipped: ReadonlySet<number>, engaged: ReadonlySet<number>): Entity | null {
    const here = bot.entity.position;
    const within = (entity: Entity) => {
        const distance = entity.position.distanceTo(here);
        return distance <= range || (engaged.has(entity.id) && distance <= PURSUIT && (canShoot(bot) ? inSight(bot, entity) : true));
    };
    return (
        Object.values(bot.entities)
            .filter(entity => entity !== bot.entity && !skipped.has(entity.id) && isEnemy(entity) && within(entity))
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0] ?? null
    );
}

/** What shoots at the bot with something a shield stops: not a beam, which is magic. */
const thrower = (bot: CompanionBot, enemy: Entity): boolean => {
    const menace = menaceOf(menaceKind(bricks.kindsOf(bot, enemy)));
    return menace.manner === 'ranged' && menace.throughArmor !== true;
};

/** Never walked up to: what is not to be stood next to (a creeper), and what the reflexes of the body deal with (a ghast, the dragon). */
const keptOff = (enemy: Entity): boolean => ['keep_away', 'deflect'].includes(menaceOf(enemy.name ?? '').manner);

/** Should this one be shot rather than struck, from where the bot stands? */
function toShoot(bot: CompanionBot, enemy: Entity, from = SHOOT_FROM): boolean {
    const menace = menaceOf(enemy.name ?? '');
    if (menace.arrowproof || !canShoot(bot) || !inSight(bot, enemy)) return false;
    return keptOff(enemy) || reachTo(eyes(bot), enemy) > from;
}

/** Some enemy that is not to be kept away from is within arm's reach, or nearly: no time for a bow. */
function pressed(bot: CompanionBot, isEnemy: (entity: Entity) => boolean): boolean {
    const eye = eyes(bot);
    return Object.values(bot.entities).some(entity => entity !== bot.entity && isEnemy(entity) && !keptOff(entity) && reachTo(eye, entity) <= TOO_CLOSE);
}

/**
 * Walk up to one creature and strike it until it is dead, the shield up between blows. Ends early when a
 * bow would do better (it backed off), or when it cannot be got near: false then.
 */
async function strike(bot: CompanionBot, enemy: Entity, isEnemy: (entity: Entity) => boolean, looting: Item | null = null): Promise<{ blows: number; reached: boolean }> {
    const blade = looting?.name ?? bestBlade(bot);
    // In hand: the blade with looting itself, not another of its name.
    const inHand = () => (looting ? bot.heldItem?.name === looting.name && lootingOf(bot, bot.heldItem) === lootingOf(bot, looting) : bot.heldItem?.name === blade);
    // A blade just taken in hand has its swing to make before its first blow is a full one.
    const drawn = blade !== null && !inHand();
    if (looting) await bricks.hold(bot, looting);
    else if (blade) await bricks.hold(bot, blade);
    const swing = swingMs(blade);
    let blows = 0;
    let lastBlow = drawn ? Date.now() : 0;
    let closest = Infinity;
    let progress = Date.now();
    // On foot: a path-finder that bridges or digs its way after the enemy takes a block or a pick in hand for it, and every change
    // of hand leaves the blade's next blow without its strength (measured: eleven blows did not kill an enderman the bot chased
    // across the End with cobblestone in its bags; eight kill it standing).
    bot.pathfinder.setMovements(bricks.movementsFor(bot, bricks.LIGHT_FOOTED));
    const follow = () => bot.pathfinder.setGoal(new goals.GoalFollow(enemy, 1.5), true);
    // What throws at the bot (a drowned's trident) is come up to behind the shield, from as far as it throws: raised once the
    // trident is seen coming, it comes up too late (measured: seven throws met in the shallows with the shield up took nothing,
    // the three that came as the bot swam at it with the shield down took ten).
    const throwsFrom = thrower(bot, enemy) ? (menaceOf(menaceKind(bricks.kindsOf(bot, enemy))).reach ?? 0) + 2 : 0;
    follow();
    try {
        // One that stops being an enemy on the way (calmed, or where the fight may not follow it) is let go.
        while (alive(bot, enemy) && isEnemy(enemy) && !bot.interrupt_code) {
            // A reflex of the body that took the legs (a dodge of the dragon's breath) dropped the chase: taken up again once it is
            // over, or the bot stands where the dodge left it while the enemy hits it.
            if (!bot.pathfinder.goal && !dodging(bot)) follow();
            const reach = reachTo(eyes(bot), enemy);
            if (reach < closest - 0.5) [closest, progress] = [reach, Date.now()];
            if (reach > STRIKE_REACH && Date.now() - progress > STALL_MS) return { blows, reached: false };
            // Back to the bow on the same terms as the fight took it up: not while something presses close.
            if (toShoot(bot, enemy, BACK_TO_BOW) && !pressed(bot, isEnemy)) break;
            if (reach <= GUARD_FROM || reach <= throwsFrom) raiseShield(bot, 'fight');
            else lowerShield(bot, 'fight');
            // Anything else taken in hand meanwhile (a reflex: the bucket of a fall) and the blade back: its swing starts over.
            if (blade && !inHand()) {
                const again = looting ? bot.inventory.items().find(stack => stack.name === looting.name && lootingOf(bot, stack) === lootingOf(bot, looting)) : undefined;
                if ((await bricks.hold(bot, again ?? blade)).ok) lastBlow = Date.now();
            }
            if (reach <= STRIKE_REACH && Date.now() - lastBlow >= swing) {
                // A calm one beside it (an enderman by the dragon): struck from a jump, where the sword does not sweep.
                const struck = sweepsWrongly(bot, enemy, blade) ? await handsFree(bot, () => leap(bot, () => bricks.attack(bot, enemy))) : await handsFree(bot, () => bricks.attack(bot, enemy));
                lastBlow = Date.now();
                if (struck?.ok) blows++;
            }
            await wait(TICK_MS);
        }
    } finally {
        bot.pathfinder.setGoal(null);
        lowerShield(bot, 'fight');
    }
    return { blows, reached: true };
}

/**
 * Walk to what each one dropped and pick it up, as a player walks over the loot once the fight is over: a blaze's rod, a
 * skeleton's bones. Looked for where they fell, not around the bot (a skeleton shot dead fifteen blocks off drops its bones
 * there), and below it too: what dies in the air drops its loot to the ground under it, a blaze's rod to the floor of the room.
 */
export async function loot(bot: CompanionBot, fallen: readonly Vec3[]): Promise<number> {
    await wait(LOOT_SETTLE_MS);
    const under = (item: Entity) =>
        fallen.some(spot => Math.hypot(item.position.x - spot.x, item.position.z - spot.z) <= LOOT_SPREAD && item.position.y <= spot.y + 1 && item.position.y >= spot.y - LOOT_DROP);
    const tried = new Set<number>();
    let picked = 0;
    while (picked < MAX_LOOT && !bot.interrupt_code) {
        const here = bot.entity.position;
        const item = Object.values(bot.entities)
            .filter(entity => entity.name === 'item' && !tried.has(entity.id) && under(entity))
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
        if (!item) break;
        tried.add(item.id);
        // On foot first; what lies down a drop or behind a wall is worth a few blocks dug or put down.
        let walked = await bricks.goTo(bot, { entity: item, within: 0.5 }, bricks.LIGHT_FOOTED);
        if (!walked.ok && !bot.interrupt_code && bot.entities[item.id] !== undefined) walked = await bricks.goTo(bot, { entity: item, within: 0.5 });
        await wait(300);
        if (bot.entities[item.id] === undefined) picked++;
    }
    return picked;
}

/** What a fight came to. */
export interface Fought {
    readonly killed: number;
    readonly picked: number;
}

/**
 * Fight every enemy within `range`, nearest first, until none is left. A hunt fights the same way, for one creature: then
 * `isEnemy` is that one alone.
 */
/**
 * `loot`: the creatures are killed for what they drop (a hunt): struck with the blade with the most looting when one is
 * carried, and not shot when they come to the blade anyway, since looting is the blade's and an arrow's kill drops less.
 */
export async function fight(bot: CompanionBot, range: number, isEnemy: (entity: Entity) => boolean, options: { readonly loot?: boolean } = {}): Promise<Fought> {
    const looting = options.loot ? lootingBlade(bot) : null;
    const skipped = new Set<number>();
    const misses = new Map<number, number>();
    // Every one taken on, and where those that died fell: an arrow in flight kills after the bot has turned to the next.
    const engaged = new Set<number>();
    const fallen: Vec3[] = [];
    const gone = (entity: Entity) => {
        if (engaged.has(entity.id)) fallen.push(entity.position.clone());
    };
    bot.on('entityGone', gone);
    let blows = 0;
    let arrows = 0;
    try {
        for (let enemy = nearestEnemy(bot, range, isEnemy, skipped, engaged); enemy && !bot.interrupt_code; enemy = nearestEnemy(bot, range, isEnemy, skipped, engaged)) {
            engaged.add(enemy.id);
            // Every turn gives the rest of the bot a moment: a turn that does nothing (the bow and the blade each leaving the
            // creature to the other) must not spin without one, or the game drops the bot for not answering.
            await wait(0);
            // What comes to the blade by itself waits for it, when the blade loots.
            const forBlade = looting !== null && menaceOf(enemy.name ?? '').manner === 'melee';
            if (!forBlade && toShoot(bot, enemy) && !pressed(bot, isEnemy)) {
                bot.pathfinder.setGoal(null);
                const health = healthOf(bot, enemy);
                const shot = await shoot(bot, enemy, { danger: () => pressed(bot, isEnemy) });
                // Let go because something came close: the blade, at once, for the nearest.
                if (!shot.ok && shot.why === 'interrupted') continue;
                if (shot.ok) arrows++;
                // A hit shows in its health, when the server tells it; a miss in a row too many and it is left to the blade.
                await wait(300);
                const after = healthOf(bot, enemy);
                const hit = !alive(bot, enemy) || (shot.ok && (after === undefined || health === undefined || after < health));
                console.log(`[fight] arrow at ${enemy.name} ${reachTo(eyes(bot), enemy).toFixed(1)} blocks off: ${shot.ok ? '' : `${shot.why}, `}health ${health ?? '?'} -> ${alive(bot, enemy) ? (after ?? '?') : 'dead'}`);
                const missed = hit ? 0 : (misses.get(enemy.id) ?? 0) + 1;
                misses.set(enemy.id, missed);
                if (!shot.ok || missed >= MISSES) {
                    if (keptOff(enemy)) skipped.add(enemy.id);
                    else {
                        const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting);
                        blows += dealt;
                        if (!reached) skipped.add(enemy.id);
                    }
                }
                continue;
            }
            // What blows up or poisons is never walked up to: without a bow it is left to the engine's retreat.
            if (keptOff(enemy)) {
                skipped.add(enemy.id);
                continue;
            }
            const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting);
            blows += dealt;
            if (!reached) skipped.add(enemy.id);
        }
    } finally {
        bot.removeListener('entityGone', gone);
    }
    const picked = fallen.length > 0 && !bot.interrupt_code ? await loot(bot, fallen) : 0;
    skills.log(bot, blows + arrows === 0 ? 'No enemies nearby to fight.' : `Fought ${engaged.size}, killed ${fallen.length}: ${blows} blow(s), ${arrows} arrow(s)${picked > 0 ? `, picked up ${picked} drop(s)` : ''}.`);
    return { killed: fallen.length, picked };
}

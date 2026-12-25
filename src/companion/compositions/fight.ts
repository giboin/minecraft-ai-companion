import type { Item } from 'prismarine-item';
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { menaceKind, menaceOf } from '../threats.ts';
import { canShoot, flightClear, inSight, shoot } from './archery.ts';
import { dodging } from './breath.ts';
import { reachTo, STRIKE_REACH } from './shelter.ts';
import { handsFree, lowerShield, raiseShield } from './shield.ts';
import { type CompanionBot, bestBlade, goals, hurtSince, leap, lootingBlade, lootingOf, metadataOf, sweepsWrongly, wait } from './shared.ts';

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
/** Climbs up to a shell: one, each try is long under its bullets, and a shell on the outside of a tower is dug and built up to. */
const CLIMBS = 1;
/** How long a shut shell is waited on to open before the bot shoots or strikes it anyway. */
const LID_WAIT_MS = 3000;

/** How long a blade takes to swing back to a full blow: the game's attack speed of each kind. */
function swingMs(blade: string | null): number {
    if (!blade) return 250;
    if (blade.endsWith('_sword')) return 625;
    return /^(wooden|stone)_axe$/.test(blade) ? 1250 : 1000;
}

/** The health of a creature, as its metadata tells it (mineflayer keeps none for anyone but the bot); undefined when unknown. */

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

/** Shut in its shell (a shulker whose `peek` is 0): an arrow glances off it, a blow does a fifth of its harm. */
const shut = (bot: CompanionBot, enemy: Entity): boolean => menaceOf(enemy.name ?? '').shelled === true && (metadataOf(bot, enemy, 'peek') ?? 0) === 0;

/** Wait, up to `ms`, for a shell to open, the shield up: false when it stayed shut, or the one waited on is gone. */
async function lidOpen(bot: CompanionBot, enemy: Entity, ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    raiseShield(bot, 'fight');
    try {
        while (alive(bot, enemy) && shut(bot, enemy) && Date.now() < until && !bot.interrupt_code) await wait(TICK_MS);
    } finally {
        lowerShield(bot, 'fight');
    }
    return alive(bot, enemy) && !shut(bot, enemy);
}

/** Where a stand to shoot a shell from is looked for: this far across from it, every other column, and this far below it. */
const STAND_ACROSS = 18;
const STAND_BELOW = 32;
/** Stands whose arrow's flight is followed, nearest the bot first: each is a few dozen rays, and the thread is the bot's. */
const STAND_TRIES = 120;

/**
 * Somewhere to stand and shoot a shell from, found on the floors around it: the nearest to the bot from which an arrow's flight
 * reaches it. A player in an End city shoots the shulkers of a tower from the roofs and balconies around it, and those in the
 * walls of the hall on top from its floor, up the ladder and the spiral of slabs of the tower's shaft (measured: four killed in
 * ten minutes in one tower, the three of the hall shot from its floor).
 */
function standFor(bot: CompanionBot, enemy: Entity): Vec3 | null {
    const at = enemy.position.floored();
    const here = bot.entity.position;
    const stands: Vec3[] = [];
    const solidAt = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'block';
    const openAt = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty';
    for (let dx = -STAND_ACROSS; dx <= STAND_ACROSS; dx += 2) {
        for (let dz = -STAND_ACROSS; dz <= STAND_ACROSS; dz += 2) {
            if (Math.hypot(dx, dz) > STAND_ACROSS || Math.hypot(dx, dz) < 2) continue;
            const x = at.x + dx;
            const z = at.z + dz;
            // Every floor of the column, from the shell's height down: a balcony as well as the ground.
            for (let y = at.y + 1; y > at.y - STAND_BELOW; y--) {
                if (solidAt(x, y - 1, z) && openAt(x, y, z) && openAt(x, y + 1, z)) stands.push(new Vec3(x + 0.5, y, z + 0.5));
            }
        }
    }
    stands.sort((a, b) => a.distanceTo(here) - b.distanceTo(here));
    return stands.slice(0, STAND_TRIES).find(stand => flightClear(bot, enemy, false, undefined, stand)) ?? null;
}

/** Go to a stand to shoot a shell from, when a bow is carried and none is in sight from here: true once there. */
async function standToShoot(bot: CompanionBot, enemy: Entity): Promise<boolean> {
    if (menaceOf(enemy.name ?? '').shelled !== true || !canShoot(bot) || inSight(bot, enemy)) return false;
    const stand = standFor(bot, enemy);
    if (!stand) return false;
    console.log(`[fight] a stand to shoot the ${enemy.name} at ${enemy.position.floored()} from: ${stand.floored()}`);
    const went = await bricks.goTo(bot, { cell: { x: Math.floor(stand.x), y: Math.floor(stand.y), z: Math.floor(stand.z) }, within: 1 }, bricks.DETERMINED);
    return went.ok && alive(bot, enemy) && inSight(bot, enemy);
}

/**
 * A shell stays where it sits, in a wall or up a tower, out of reach of a walk on foot: it is climbed to the way the path-finder
 * climbs anything, blocks put down and broken, before the blade's chase on foot. Struck from the floor below, a shulker up a
 * tower of an End city was given up on every time, and the hunt went back to it for minutes.
 */
async function climbToShell(bot: CompanionBot, enemy: Entity): Promise<void> {
    if (menaceOf(enemy.name ?? '').shelled !== true) return;
    // To where it sits, not after it: a walk after a creature never ends by itself, and one up a ladder stood there for seven
    // minutes. A bullet's lift and the fall after it cut a climb short (fall.ts takes the legs): it is taken up again.
    for (let tries = 0; tries < CLIMBS && alive(bot, enemy) && reachTo(eyes(bot), enemy) > STRIKE_REACH && !bot.interrupt_code; tries++) {
        const at = enemy.position.floored();
        const climbed = await bricks.goTo(bot, { cell: { x: at.x, y: at.y, z: at.z }, within: 2.5 }, bricks.DETERMINED);
        if (climbed.ok) break;
        await wait(1000);
    }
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
async function strike(bot: CompanionBot, enemy: Entity, isEnemy: (entity: Entity) => boolean, looting: Item | null = null, seek = false): Promise<{ blows: number; reached: boolean }> {
    const blade = looting?.name ?? bestBlade(bot);
    // In hand: the blade with looting itself, not another of its name.
    const inHand = () => (looting ? bot.heldItem?.name === looting.name && lootingOf(bot, bot.heldItem) === lootingOf(bot, looting) : bot.heldItem?.name === blade);
    // A blade just taken in hand has its swing to make before its first blow is a full one.
    // Gone after only by a hunt: a fight of the defense keeps to what comes, and does not take the bot up a tower from the player.
    if (seek) await climbToShell(bot, enemy);
    const drawn = blade !== null && !inHand();
    if (looting) await bricks.hold(bot, looting);
    else if (blade) await bricks.hold(bot, blade);
    const swing = swingMs(blade);
    let blows = 0;
    let lastBlow = drawn ? Date.now() : 0;
    let closest = Infinity;
    let progress = Date.now();
    let closedSince: number | null = null;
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
            // A shut shell takes four fifths of a blow: the blade waits for the lid, a while, the shield up.
            if (shut(bot, enemy)) closedSince ??= Date.now();
            else closedSince = null;
            const lidded = closedSince !== null && Date.now() - closedSince < LID_WAIT_MS;
            if (reach <= STRIKE_REACH && Date.now() - lastBlow >= swing && !lidded) {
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
    const stood = new Set<number>();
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
            // A shell out of sight is shot from a stand found around it, once each, before it is climbed to.
            if (options.loot === true && !stood.has(enemy.id) && !pressed(bot, isEnemy)) {
                stood.add(enemy.id);
                if (await standToShoot(bot, enemy)) continue;
            }
            // What comes to the blade by itself waits for it, when the blade loots.
            const forBlade = looting !== null && menaceOf(enemy.name ?? '').manner === 'melee';
            if (!forBlade && toShoot(bot, enemy) && !pressed(bot, isEnemy)) {
                bot.pathfinder.setGoal(null);
                // An arrow glances off a shut shell: the lid is waited on, and a shell that stays shut is gone up to.
                if (shut(bot, enemy) && !(await lidOpen(bot, enemy, LID_WAIT_MS))) {
                    if (!alive(bot, enemy) || bot.interrupt_code) continue;
                    const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting, options.loot === true);
                    blows += dealt;
                    if (!reached) skipped.add(enemy.id);
                    continue;
                }
                const loosed = Date.now();
                hurtSince(bot, enemy, loosed);
                const shot = await shoot(bot, enemy, { danger: () => pressed(bot, isEnemy) });
                // Let go because something came close: the blade, at once, for the nearest.
                if (!shot.ok && shot.why === 'interrupted') continue;
                if (shot.ok) arrows++;
                // A hit shows as the creature hurt, its health being the server's alone; a miss in a row too many and it
                // is left to the blade. An arrow flies about sixty blocks a second.
                const flight = 300 + (reachTo(eyes(bot), enemy) / 60) * 1000;
                for (const until = Date.now() + flight; shot.ok && Date.now() < until && alive(bot, enemy) && !hurtSince(bot, enemy, loosed); ) await wait(50);
                const hit = !alive(bot, enemy) || (shot.ok && hurtSince(bot, enemy, loosed));
                console.log(`[fight] arrow at ${enemy.name} ${reachTo(eyes(bot), enemy).toFixed(1)} blocks off: ${shot.ok ? '' : `${shot.why}, `}${alive(bot, enemy) ? (hit ? 'hit' : 'missed') : 'dead'}`);
                const missed = hit ? 0 : (misses.get(enemy.id) ?? 0) + 1;
                misses.set(enemy.id, missed);
                if (!shot.ok || missed >= MISSES) {
                    if (keptOff(enemy)) skipped.add(enemy.id);
                    else {
                        const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting, options.loot === true);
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
            const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting, options.loot === true);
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

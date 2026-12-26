import type { Item } from 'prismarine-item';
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import { isHostile } from '../../utils/mcdata.js';
import * as bricks from '../bricks/index.ts';
import { menaceKind, menaceOf } from '../threats.ts';
import { canShoot, flightClear, inSight, shoot } from './archery.ts';
import { dodging } from './breath.ts';
import { breakingFall } from './fall.ts';
import { climbDown, climbTo, scaffoldCarried } from './pillar.ts';
import { reachTo, STRIKE_REACH } from './shelter.ts';
import { appleIfLow } from './hand.ts';
import { handsFree, hasShield, lowerShield, raiseShield, swelling } from './shield.ts';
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
    // What calls up the others (an evoker), in sight, is gone for first and as far as one already taken on: the rest keep coming
    // while it lives.
    const summoner = (entity: Entity) => menaceOf(menaceKind(bricks.kindsOf(bot, entity))).summoner === true && inSight(bot, entity);
    const within = (entity: Entity) => {
        const distance = entity.position.distanceTo(here);
        return distance <= range || ((engaged.has(entity.id) || summoner(entity)) && distance <= PURSUIT && (canShoot(bot) ? inSight(bot, entity) : true));
    };
    const enemies = Object.values(bot.entities).filter(entity => entity !== bot.entity && !skipped.has(entity.id) && isEnemy(entity) && within(entity));
    const first = enemies.filter(summoner);
    return (first.length > 0 ? first : enemies).sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0] ?? null;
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
/** How much higher than far across a shell may be from a stand: steeper, the aim is lost to a step aside. */
const STEEPEST = 2;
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
            const across = Math.hypot(dx, dz);
            if (across > STAND_ACROSS || across < 2) continue;
            const x = at.x + dx;
            const z = at.z + dz;
            // Every floor of the column, from the shell's height down: a balcony as well as the ground. Not from nearly under it: a
            // block off the stand, the bow found no aim thirty blocks straight up.
            for (let y = at.y + 1; y > Math.max(at.y - STAND_BELOW, at.y - across * STEEPEST); y--) {
                if (solidAt(x, y - 1, z) && openAt(x, y, z) && openAt(x, y + 1, z)) stands.push(new Vec3(x + 0.5, y, z + 0.5));
            }
        }
    }
    stands.sort((a, b) => a.distanceTo(here) - b.distanceTo(here));
    return stands.slice(0, STAND_TRIES).find(stand => flightClear(bot, enemy, false, undefined, stand)) ?? null;
}

/**
 * An arrow loosed from here reaches it, on the arc the bow takes. A stand is chosen by the arc: judged by the straight line, a shell
 * up a tower found a stand on the ground below it, was walked to, and never shot from there; and one straight overhead was in sight
 * where the bow could not aim.
 */
const shootable = (bot: CompanionBot, enemy: Entity): boolean => flightClear(bot, enemy, false);

/** Where a column to shoot a shell from is put up: this far across from it at most, and this close at least. */
const COLUMN_ACROSS = 10;
const COLUMN_NEAREST = 3;
/** How far under the shell a column's foot is looked for: the top of a tower stands forty blocks over the island. */
const COLUMN_BELOW = 48;
/** Columns whose arrow's flight is followed, the shortest first. */
const COLUMN_TRIES = 60;
/** Columns whose top was not got to, and until when they are left out: the hunt came back to the same one again and again. */
const unreached = new WeakMap<CompanionBot, Map<string, number>>();
const UNREACHED_MS = 10 * 60_000;
/** How long a creature a fight could not get to is left out of the fights called after it, when the caller keeps count. */
const UNREACHED_ENEMY_MS = 30_000;
/** Under this health, with monsters about, what the dead dropped is not walked to: half the bar, two volleys of a stray. */
const LOOT_HURT = 10;

/** The cells round a column's foot that are ground too. */
const WIDE = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Columns whose foot is walked to before the shell is given up on: the nearest may be up on a roof the bot cannot get onto. */
const COLUMN_WALKS = 3;
/** Blocks spared beyond the column's height: one that did not go down, a step. */
const COLUMN_SPARE = 4;

/**
 * The bots up a column a fight put up: only that one is climbed down by the fight. Broken under the feet whatever stands there, the
 * floor of a build of cobblestone would go the same way.
 */
const columned = new WeakSet<CompanionBot>();
/** The shells a column was put up for: where a column did not do, a climb up the tower's walls to them does not either. */
const towered = new WeakMap<CompanionBot, Set<number>>();

/** How far round the foot of a column its blocks are picked back up, and how many stacks at most. */
const COLUMN_DROPS = 4;
const COLUMN_PICKS = 8;

/**
 * Down the column the fight put up, if the bot went up one: block by block, never a jump, and its blocks picked back up. Left where
 * they fell round its foot, a column of forty cost the next one its blocks.
 */
async function offColumn(bot: CompanionBot): Promise<void> {
    if (!columned.has(bot)) return;
    await climbDown(bot);
    columned.delete(bot);
    for (let picks = 0; picks < COLUMN_PICKS && !bot.interrupt_code; picks++) {
        if (!(await bricks.pickUp(bot, COLUMN_DROPS)).ok) break;
    }
}

/** A column of the bot's own blocks to shoot from: where it stands (its foot) and the cell the feet are in at its top. */
interface Column {
    readonly ground: number;
    readonly feet: Vec3;
}

/**
 * A column to put up and shoot a shell from, when no floor around has it in sight: a shulker on the outside wall of a tower, with
 * nothing but the void or the ground far below round it. A player builds up beside it, level with it, and shoots across. Its foot on
 * the floor under it, the column open from there up, an arrow's flight clear from its top.
 */
function* columnsFor(bot: CompanionBot, enemy: Entity): Generator<Column> {
    const at = enemy.position.floored();
    const here = bot.entity.position;
    const carried = scaffoldCarried(bot);
    const solidAt = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'block';
    const openAt = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty';
    const columns: (Column & { far: number })[] = [];
    for (let dx = -COLUMN_ACROSS; dx <= COLUMN_ACROSS; dx++) {
        for (let dz = -COLUMN_ACROSS; dz <= COLUMN_ACROSS; dz++) {
            const across = Math.hypot(dx, dz);
            if (across > COLUMN_ACROSS || across < COLUMN_NEAREST) continue;
            const x = at.x + dx;
            const z = at.z + dz;
            // Open from the head at the top down to the floor it stands on.
            const top = at.y;
            if (!openAt(x, top, z) || !openAt(x, top + 1, z)) continue;
            let ground: number | null = null;
            for (let y = top - 1; y > top - COLUMN_BELOW; y--) {
                if (bot.blockAt(new Vec3(x, y, z)) === null) break;
                if (solidAt(x, y, z)) {
                    ground = y + 1;
                    break;
                }
                if (!openAt(x, y, z)) break;
            }
            if (ground === null || top - ground + COLUMN_SPARE > carried || top - ground < 1) continue;
            // Ground a few blocks wide, walked onto: not the rim of a tower's ledge, nor a balcony's rail.
            if (!WIDE.every(([sx, sz]) => solidAt(x + sx, ground - 1, z + sz))) continue;
            const feet = new Vec3(x + 0.5, top, z + 0.5);
            columns.push({ ground, feet, far: feet.distanceTo(here) });
        }
    }
    // The lowest ground first, the island's own, walked to round the buildings: the roof of one beside it took a walk through the
    // tower, which fell down its shaft five times over.
    const failed = unreached.get(bot) ?? new Map<string, number>();
    columns.sort((a, b) => a.ground - b.ground || a.far - b.far);
    for (const column of columns.filter(({ feet }) => (failed.get(feet.floored().toString()) ?? 0) < Date.now()).slice(0, COLUMN_TRIES)) {
        if (flightClear(bot, enemy, false, undefined, column.feet)) yield column;
    }
}

/**
 * Go to a stand to shoot a shell from, when a bow is carried and none is in sight from here: true once there. A floor around it
 * first; none, a column put up beside it.
 */
async function standToShoot(bot: CompanionBot, enemy: Entity): Promise<boolean> {
    if (menaceOf(enemy.name ?? '').shelled !== true || !canShoot(bot) || shootable(bot, enemy)) return false;
    // Off the column the last one was shot from, before any walk.
    await offColumn(bot);
    const stand = standFor(bot, enemy);
    if (stand) {
        console.log(`[fight] a stand to shoot the ${enemy.name} at ${enemy.position.floored()} from: ${stand.floored()}`);
        const went = await bricks.goTo(bot, { cell: { x: Math.floor(stand.x), y: Math.floor(stand.y), z: Math.floor(stand.z) }, within: 1 }, bricks.DETERMINED);
        if (went.ok && alive(bot, enemy) && shootable(bot, enemy)) return true;
    }
    let walks = 0;
    for (const column of columnsFor(bot, enemy)) {
        if (!alive(bot, enemy) || bot.interrupt_code || walks++ >= COLUMN_WALKS) return false;
        console.log(`[fight] a column to shoot the ${enemy.name} at ${enemy.position.floored()} from: ${column.feet.floored()}, ${column.feet.y - column.ground} up`);
        columned.add(bot);
        towered.set(bot, (towered.get(bot) ?? new Set<number>()).add(enemy.id));
        if (await climbTo(bot, column.feet, column.ground, () => !alive(bot, enemy))) {
            if (shootable(bot, enemy)) return true;
        } else if (alive(bot, enemy)) {
            const failed = unreached.get(bot) ?? new Map<string, number>();
            unreached.set(bot, failed.set(column.feet.floored().toString(), Date.now() + UNREACHED_MS));
        }
        await offColumn(bot);
    }
    if (walks === 0) console.log(`[fight] no stand nor column to shoot the ${enemy.name} at ${enemy.position.floored()} from (${scaffoldCarried(bot)} blocks carried)`);
    return false;
}

/**
 * A shell stays where it sits, in a wall or up a tower, out of reach of a walk on foot: it is climbed to the way the path-finder
 * climbs anything, blocks put down and broken, before the blade's chase on foot. Struck from the floor below, a shulker up a
 * tower of an End city was given up on every time, and the hunt went back to it for minutes.
 */
async function climbToShell(bot: CompanionBot, enemy: Entity): Promise<void> {
    if (menaceOf(enemy.name ?? '').shelled !== true) return;
    await offColumn(bot);
    // Shot at from a column already: the climb that digs its way up the tower's walls is the one the column is there to save (a
    // shell forty blocks up, after four arrows from the column, was walked at for a minute and a half without a stride).
    if (towered.get(bot)?.has(enemy.id)) return;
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

/** Not to be stood next to, but struck all the same by one with a shield in the off-hand: it meets the blast (`parried`). */
const parriable = (bot: CompanionBot, enemy: Entity): boolean => menaceOf(enemy.name ?? '').parried === true && hasShield(bot);

/** Should this one be shot rather than struck, from where the bot stands? */
function toShoot(bot: CompanionBot, enemy: Entity, from = SHOOT_FROM): boolean {
    const menace = menaceOf(enemy.name ?? '');
    if (menace.arrowproof || !canShoot(bot) || !shootable(bot, enemy)) return false;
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
            // A fall being broken with water: the hands and the head are the reflex's until the water is back in the bucket.
            if (breakingFall(bot)) {
                await wait(TICK_MS);
                continue;
            }
            // A reflex of the body that took the legs (a dodge of the dragon's breath) dropped the chase: taken up again once it is
            // over, or the bot stands where the dodge left it while the enemy hits it.
            if (!bot.pathfinder.goal && !dodging(bot)) follow();
            // Low, a golden apple carried is eaten between two blows; the blade is taken back below.
            if (await appleIfLow(bot)) continue;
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
            // One that swells is not struck: the shield stays turned to it for its blast (the reflex of `watchMissiles`), where a blow
            // would lower it the moment the blast comes.
            const blowingUp = enemy.name === 'creeper' && swelling(bot, enemy);
            if (reach <= STRIKE_REACH && Date.now() - lastBlow >= swing && !lidded && !blowingUp) {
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
export async function fight(bot: CompanionBot, range: number, isEnemy: (entity: Entity) => boolean, options: { readonly loot?: boolean; readonly unreached?: Map<number, number> } = {}): Promise<Fought> {
    const looting = options.loot ? lootingBlade(bot) : null;
    // What a fight before this one could not get to is left out a while: a fight called again and again (the waves of a trial
    // spawner) walked at a blaze five blocks under the floor every fourteen seconds for six minutes.
    const skipped = new Set<number>([...(options.unreached ?? [])].filter(([, until]) => until > Date.now()).map(([id]) => id));
    const unreachable = (id: number) => {
        skipped.add(id);
        options.unreached?.set(id, Date.now() + UNREACHED_ENEMY_MS);
    };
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
            while (breakingFall(bot) && !bot.interrupt_code) await wait(TICK_MS);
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
                    // Up a column put up for it, the lid is waited on again: gone up to instead, the bot came down and dug its way
                    // through the tower's walls under the bullets.
                    const waits = (misses.get(enemy.id) ?? 0) + 1;
                    misses.set(enemy.id, waits);
                    if (columned.has(bot) && waits < MISSES) continue;
                    const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting, options.loot === true);
                    blows += dealt;
                    if (!reached) unreachable(enemy.id);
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
                    if (keptOff(enemy) && !parriable(bot, enemy)) skipped.add(enemy.id);
                    else {
                        const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting, options.loot === true);
                        blows += dealt;
                        if (!reached) unreachable(enemy.id);
                    }
                }
                continue;
            }
            // What blows up or poisons is never walked up to: without a bow it is left to the engine's retreat.
            if (keptOff(enemy) && !parriable(bot, enemy)) {
                skipped.add(enemy.id);
                continue;
            }
            const { blows: dealt, reached } = await strike(bot, enemy, isEnemy, looting, options.loot === true);
            blows += dealt;
            if (!reached) unreachable(enemy.id);
        }
    } finally {
        bot.removeListener('entityGone', gone);
    }
    // Down the column a shell was shot from, before the walk to its loot.
    if (!bot.interrupt_code) await offColumn(bot);
    // Hurt with monsters still about, the drops are left where they fell: a bot at five health walked after a slime's under the
    // arrows of three strays, and was shot dead on the way.
    const pressedHurt = bot.health < LOOT_HURT && Object.values(bot.entities).some(entity => entity !== bot.entity && isHostile(entity) && entity.position.distanceTo(bot.entity.position) <= range);
    const picked = fallen.length > 0 && !bot.interrupt_code && !pressedHurt ? await loot(bot, fallen) : 0;
    skills.log(bot, blows + arrows === 0 ? 'No enemies nearby to fight.' : `Fought ${engaged.size}, killed ${fallen.length}: ${blows} blow(s), ${arrows} arrow(s)${picked > 0 ? `, picked up ${picked} drop(s)` : ''}.`);
    return { killed: fallen.length, picked };
}

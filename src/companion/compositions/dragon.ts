import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { trace } from '../bricks/trace.ts';
import type { FailureCode } from '../types.ts';
import { menaceOf } from '../threats.ts';
import { ARROW, ARROWS, canShoot, flightClear, type Missile, shoot, inSight, STILL_RANGE, THROWN, throwable, toss } from './archery.ts';
import { isAngry } from '../bricks/anger.ts';
import { BED_POWER, blastOn } from '../bricks/blast.ts';
import { dodging } from './breath.ts';
import { fight } from './fight.ts';
import { climbDown, climbTo, scaffoldCarried } from './pillar.ts';
import { consume } from './hand.ts';
import { lowerShield, raiseShield } from './shield.ts';
import { type CompanionBot, bestBlade, dimensionOf, goals, leap, metadataOf, sweepsWrongly, wait } from './shared.ts';

// The dragon of the End, fought as players fight it. Its crystals heal it while it flies near them: those an arrow can reach are
// shot first, from the foot of their pillar. Then the dragon: shot while it flies, when a bow is carried, and struck on the head
// with the blade when it comes down onto the fountain in the middle of the island, where it sits for a while (an arrow glances
// off it there). Its breath, left lying in clouds about the fountain, is stepped out of. It is dead when it is gone.

const DRAGON = 'ender_dragon';
/** What the game tells of the dragon's mind (the "phase" of its metadata): those in which it sits on the fountain, and its death. */
const SITTING: ReadonlySet<number> = new Set([3, 5, 6, 7]);
/**
 * Those in which it is down on the fountain and its head may be struck: not its landing (3) nor its take-off (4), when its head and
 * wings still strike whoever stands in their way, ten points at a blow (a bot by the head as it landed died of it).
 */
const PERCHED: ReadonlySet<number> = new Set([5, 6, 7]);
/** Those in which it is down at the fountain, or on its way down or up again. */
const LOW: ReadonlySet<number> = new Set([3, 4, 5, 6, 7]);
const DYING = 9;
/** The fountain (the exit portal) is always in the middle of the End. */
const FOUNTAIN = { x: 0, z: 0 } as const;
/**
 * How far from it the bot waits for the dragon to come down: outside the bedrock bowl, out of the way of its head as it lands (its
 * neck reaches some eight blocks from the middle), a few steps from where that head will be once it sits.
 */
const WAIT_FROM = 13;
/**
 * Further than this from the fountain, the bot is not yet on the island proper (the platform it arrives on is a hundred blocks
 * off); nearer, it is, the feet of the pillars (some forty blocks out) included.
 */
const ON_ISLAND = 50;
/**
 * How far from the foot of a pillar, towards the fountain, its crystal is shot from: far enough to see over the top, and no
 * further than an arrow carries well: the taller the pillar, the closer.
 */
const CRYSTAL_STAND = { least: 10, most: 20, shot: 40 } as const;
/** The same for a snowball or an egg thrown by hand: it carries much less far, the bot stands closer. */
const THROW_STAND = { least: 6, most: 12, shot: 24 } as const;
const SHOTS_PER_CRYSTAL = 5;
/** Lobs missed from one spot before a column is climbed for a straight shot: a long lob is at the mercy of the smallest error. */
const LOBS_MISSED = 2;
/** The longest an arrow is in the air, lobbed high: a little over the hundred and twenty ticks its flight is followed for. */
const LONGEST_FLIGHT_MS = 6500;
/** How far the head is from the middle of the dragon, along the way it looks. */
const NECK = 6.5;
/** The game lets a blow land on a part within six blocks of the eyes, measured to the part's box, a block wide. */
const PART_REACH = 5.5;
/** The parts the game counts after the dragon's own id: the head is the first. */
const HEAD_PART = 1;
const SWING_MS = 625;
/**
 * The dragon's box is sixteen blocks wide and eight high, but an arrow only lands on its parts: the body, low down in the middle of
 * the box, is what is aimed at, as a part of the box's height.
 */
const BODY_HEIGHT = 0.2;
/** Further off, a flying dragon is not shot at: it turns away before the arrow gets there. */
const DRAGON_SHOT = 30;
/** Arrows kept back from the dragon in flight, for the crystals of the next fight or the next perch. */
const ARROWS_KEPT = 16;
/**
 * The dragon does not come down while it chases a player (another one, a spectator): after this long without a perch, the
 * arrows kept back are spent on it in flight too, all but a few.
 */
const PERCH_PATIENCE_MS = 3 * 60_000;
const ARROWS_KEPT_IMPATIENT = 2;
/** A change of health smaller than this is not worth a line in the log: the crystals heal it one point at a time. */
const HEALTH_STEP = 10;
const TICK_MS = 100;
/** Under this, something is eaten between two moves of the fight. */
const EAT_BELOW = 12;
/** A cloud of breath this close is walked out of. */
const BREATH_REACH = 4;
/** The fight is given up after this long: the player is told how far it went. */
const FIGHT_MS = 25 * 60_000;
/** How long the dying dragon takes to vanish. */
const DEATH_MS = 15_000;

const alive = (bot: CompanionBot, entity: Entity) => bot.entities[entity.id] !== undefined;
const eyes = (bot: CompanionBot) => bot.entity.position.offset(0, 1.62, 0);
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

const phaseOf = (bot: CompanionBot, dragon: Entity) => metadataOf(bot, dragon, 'phase');
const healthOf = (bot: CompanionBot, dragon: Entity) => metadataOf(bot, dragon, 'health');

/**
 * Where the head is: ahead of the middle along the way the dragon looks. The yaw the game sends for the dragon is turned
 * half round from any other creature's (it flies, as it were, backwards): its head lies on the side the yaw points away from.
 */
function headOf(dragon: Entity): Vec3 {
    return dragon.position.offset(Math.sin(dragon.yaw) * NECK, 1.5, Math.cos(dragon.yaw) * NECK);
}

const nearestOf = (bot: CompanionBot, name: string, skip?: ReadonlySet<number>): Entity | undefined =>
    Object.values(bot.entities)
        .filter(entity => entity.name === name && !skip?.has(entity.id))
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];

/** A point on the ground at `distance` from the fountain, on the side of `from`. */
function besideFountain(from: { x: number; z: number }, distance: number): { x: number; z: number } {
    const away = flat(from, FOUNTAIN);
    if (away < 0.5) return { x: FOUNTAIN.x + distance, z: FOUNTAIN.z };
    return { x: Math.round(FOUNTAIN.x + ((from.x - FOUNTAIN.x) / away) * distance), z: Math.round(FOUNTAIN.z + ((from.z - FOUNTAIN.z) / away) * distance) };
}

/**
 * Under this, the bot stands back from the fight and heals before it goes in again; back to it from the second. The breath is magic
 * and takes some six points a breath whatever is worn: two breaths must still leave the bot standing.
 */
const RETREAT_BELOW = 13;
const HEALED = 16;
/** Where it stands back to: far enough from the fountain that a perched dragon's breath does not reach it. */
const RETREAT_FROM = 24;

const arrowsLeft = (bot: CompanionBot) => (canShoot(bot) ? bot.inventory.items().filter(stack => (ARROWS as readonly string[]).includes(stack.name)).reduce((sum, stack) => sum + stack.count, 0) : 0);

/** Eat something when hurt and something is carried: the fight is long, and the bot only heals on a full stomach. */
async function eatIfHurt(bot: CompanionBot): Promise<void> {
    if (bot.health >= EAT_BELOW && bot.food >= 18) return;
    if (bot.food >= 20) return;
    const foods = bot.registry.foodsByName as Record<string, { foodPoints: number } | undefined>;
    const best = bot.inventory
        .items()
        .filter(stack => foods[stack.name] !== undefined && !/^(rotten_flesh|spider_eye|poisonous_potato|pufferfish|chorus_fruit|suspicious_stew)$/.test(stack.name))
        .sort((a, b) => (foods[b.name]?.foodPoints ?? 0) - (foods[a.name]?.foodPoints ?? 0))[0];
    if (best) await consume(bot, best.name);
}

/** Step out of a cloud of the dragon's breath, away from its middle. */
async function outOfBreath(bot: CompanionBot): Promise<void> {
    const here = bot.entity.position;
    const cloud = Object.values(bot.entities).find(entity => entity.name === 'area_effect_cloud' && flat(entity.position, here) <= BREATH_REACH && Math.abs(entity.position.y - here.y) < 3);
    if (!cloud) return;
    const away = flat(here, cloud.position) || 1;
    const to = { x: Math.round(here.x + ((here.x - cloud.position.x) / away) * (BREATH_REACH + 2)), z: Math.round(here.z + ((here.z - cloud.position.z) / away) * (BREATH_REACH + 2)) };
    await bricks.goTo(bot, { column: to, within: 1 }, bricks.LIGHT_FOOTED);
}

/**
 * How far one leg of the way to the island goes. The platform the bot arrives on is a hundred blocks out, often with the void
 * between it and the island: the path-finder is asked for short legs, which it bridges (crouched at the edge, `edgeSafe`), where
 * one walk of a hundred blocks over nothing is a search it gives up on.
 */
const LEG = 16;
const LEGS = 14;

/** How far round the fountain a leg turns after one that failed: the pillar on the straight way is walked round. */
const SIDESTEP = Math.PI / 7;

/** A point at `distance` from the fountain, turned by `turn` radians round it from the side of `from`. */
function roundFountain(from: { x: number; z: number }, distance: number, turn: number): { x: number; z: number } {
    const angle = Math.atan2(from.z - FOUNTAIN.z, from.x - FOUNTAIN.x) + turn;
    return { x: Math.round(FOUNTAIN.x + Math.cos(angle) * distance), z: Math.round(FOUNTAIN.z + Math.sin(angle) * distance) };
}

/**
 * Onto the island: the platform the bot arrives on lies out of the way, under the ground or over the void. The straight way
 * from it runs into the foot of a pillar of obsidian (the one on the platform's side): a leg that fails is followed by one turned
 * aside, one way then the other, as a player walks round what is too slow to dig.
 */
async function reachIsland(bot: CompanionBot): Promise<boolean> {
    let failures = 0;
    for (let leg = 0; leg < LEGS && failures < 4 && !bot.interrupt_code; leg++) {
        const here = bot.entity.position;
        const away = flat(here, FOUNTAIN);
        if (away <= ON_ISLAND) break;
        const turn = failures === 0 ? 0 : (failures % 2 === 1 ? 1 : -1) * SIDESTEP * Math.ceil(failures / 2);
        const went = await bricks.goTo(bot, { column: roundFountain(here, Math.max(WAIT_FROM, away - LEG), turn), within: 3 });
        if (went.ok) failures = 0;
        else {
            failures++;
            console.log(`[dragon] on the way to the fountain (${Math.round(away)} blocks off): ${went.why} ${went.detail ?? ''}`);
        }
    }
    return flat(bot.entity.position, FOUNTAIN) <= ON_ISLAND && (await surface(bot));
}

/** How high over the bot the top of the island is looked for: the arrival platform lies some twenty blocks under its edge. */
const SURFACE_ABOVE = 40;

/**
 * Out onto the top of the island, as a player comes up from the platform: the legs there go by columns, and the path-finder
 * found it cheaper to tunnel under the edge of the island. From the tunnel every crystal was out of reach (the ground round
 * its pillar lay far over the bot's feet), and the fight went on blind under the ground.
 */
async function surface(bot: CompanionBot): Promise<true> {
    const at = bot.entity.position.floored();
    let ground: number | null = null;
    for (let y = at.y + SURFACE_ABOVE; y >= at.y + 2 && ground === null; y--) {
        const cell = new Vec3(at.x, y, at.z);
        if (solid(bot, cell) && free(bot, cell.offset(0, 1, 0)) && free(bot, cell.offset(0, 2, 0))) ground = y + 1;
    }
    if (ground === null) return true;
    const went = await bricks.goTo(bot, { cell: { x: at.x, y: ground, z: at.z }, within: 1 });
    // Not up: the fight goes on from where the bot is, as it did before.
    if (!went.ok) console.log(`[dragon] up onto the island from ${at}: ${went.why} ${went.detail ?? ''}`);
    return true;
}

/** An enderman turns on whoever looks it in the eyes, from as far as this. */
const STARE_RANGE = 64;

/**
 * True when the bot's gaze meets the eyes of an enderman, as the game tells it: the way it looks and the way to the eyes
 * within a narrowing cone, the further the narrower. A carved pumpkin on the head hides the gaze.
 */
export function staresAtEnderman(bot: CompanionBot): boolean {
    if (bot.inventory.slots[5]?.name === 'carved_pumpkin') return false;
    const eye = eyes(bot);
    const look = new Vec3(-Math.sin(bot.entity.yaw) * Math.cos(bot.entity.pitch), Math.sin(bot.entity.pitch), -Math.cos(bot.entity.yaw) * Math.cos(bot.entity.pitch));
    return Object.values(bot.entities).some(entity => {
        if (entity.name !== 'enderman') return false;
        const to = entity.position.offset(0, 2.55, 0).minus(eye);
        const distance = to.norm();
        if (distance === 0 || distance > STARE_RANGE) return false;
        return look.dot(to.scaled(1 / distance)) > 1 - 0.025 / distance;
    });
}

/** Eyes down to the ground, as a player without a pumpkin keeps them with endermen about. */
function eyesDown(bot: CompanionBot): void {
    if (staresAtEnderman(bot)) void bot.look(bot.entity.yaw, -Math.PI / 2 + 0.05, true);
}

/**
 * How close an angry enderman comes before the fight is set aside for it: it hits for seven, and teleports after whoever angered
 * it, so the one further off is soon there too.
 */
const ENDERMAN_REACH = 12;

/** An enderman angry with the bot (or that screams), within reach of setting the fight aside for it. Calm ones are never counted. */
function angryEnderman(bot: CompanionBot): Entity | undefined {
    const here = bot.entity.position;
    return Object.values(bot.entities)
        .filter(entity => entity.name === 'enderman' && isAngry(entity) && entity.position.distanceTo(here) <= ENDERMAN_REACH)
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
}

/**
 * The endermen that turned on the bot (a glance, a blow) are struck down first, with the blade (arrows do not touch them), down
 * from a column if it stands on one: on a column, a blow knocks it off. The calm ones are left alone, the sweep of the sword
 * included (the rule `sweep`); the dragon's breath and charges are dodged meanwhile by reflexes of the body (breath.ts), and the
 * chase taken up again after each. Whether there was one.
 */
async function enderman(bot: CompanionBot): Promise<boolean> {
    const angry = angryEnderman(bot);
    if (!angry) return false;
    // The one seen angry stays the enemy for this fight: whether a scream is meant for the bot is read from where its head turns,
    // which changes from one tick to the next, and a fight that found no one at once came back here at once, for ever, without
    // ever letting the game be answered (the process ran out of memory, cut off from the server).
    const enemies = new Set([angry.id]);
    // Never chased onto the fountain while the dragon comes down to it, sits there or leaves it: its head and wings, and the breath it
    // sits and breathes, took thirteen points of a bot that followed an enderman there. It is let go, to be struck once away from it.
    const dragon = nearestOf(bot, DRAGON);
    const byTheDragon = (entity: Entity) => dragon !== undefined && alive(bot, dragon) && LOW.has(phaseOf(bot, dragon) ?? -1) && flat(entity.position, FOUNTAIN) < WAIT_FROM;
    const enemy = (entity: Entity) => (enemies.has(entity.id) || (entity.name === 'enderman' && isAngry(entity) && enemies.add(entity.id) !== undefined)) && !byTheDragon(entity);
    if (!enemy(angry)) return false;
    console.log(`[dragon] an angry enderman ${Math.round(angry.position.distanceTo(bot.entity.position))} blocks away: struck first`);
    bot.pathfinder.setGoal(null);
    lowerShield(bot, 'dragon');
    await climbDown(bot);
    await fight(bot, ENDERMAN_REACH * 2, enemy);
    await wait(TICK_MS);
    return true;
}

/** The crystals given up on, by bot: a fight cut short (an enderman to strike first) and taken up again does not try them all over. */
const givenUp = new WeakMap<CompanionBot, Set<number>>();

/**
 * Shoot every crystal an arrow can reach, from the foot of its pillar on the fountain's side; with no bow, throw snowballs or eggs at
 * them, which set one off as well. Those neither can reach are left.
 */
async function shootCrystals(bot: CompanionBot, healer: string, crystalFight: CrystalFight): Promise<number> {
    const { dragon, dodging } = crystalFight;
    const skipped = givenUp.get(bot) ?? new Set<number>();
    givenUp.set(bot, skipped);
    // Those whose column is a risk the player is to be asked about: passed over for the others, the player asked once they are done
    // (the nearest crystal, the highest of all, stopped the whole fight while the lower ones were there to be shot).
    const risked = new Set<number>();
    const passed = () => new Set([...skipped, ...risked]);
    let broken = 0;
    const armed = () => canShoot(bot) || throwable(bot) !== null;
    for (let crystal = nearestOf(bot, healer, passed()); crystal && armed() && !bot.interrupt_code && alive(bot, dragon); crystal = nearestOf(bot, healer, passed())) {
        crystalFight.risk = false;
        while (dodging()) await wait(TICK_MS);
        if (bot.health < RETREAT_BELOW) await standBack(bot, dodging);
        await eatIfHurt(bot);
        await enderman(bot);
        const bow = canShoot(bot);
        const reach = bow ? CRYSTAL_STAND : THROW_STAND;
        const rise = crystal.position.y - bot.entity.position.y;
        const back = Math.max(reach.least, Math.min(reach.most, Math.sqrt(Math.max(0, reach.shot ** 2 - rise ** 2))));
        const stand = besideFountain(crystal.position, flat(crystal.position, FOUNTAIN) - back);
        // On the ground there, not under it: a walk that digs, given a column only, ends in a tunnel under a rise of the island.
        const surface = groundUnder(bot, stand.x, stand.z, Math.floor(crystal.position.y), Math.floor(bot.entity.position.y) - GROUND_BELOW);
        const to: bricks.Destination = surface === null ? { column: stand, within: 2 } : { cell: { x: stand.x, y: surface, z: stand.z }, within: 2 };
        const went = await bricks.goTo(bot, to, bricks.LIGHT_FOOTED);
        if (!went.ok && !bot.interrupt_code) await bricks.goTo(bot, { ...to, within: 3 });
        const missile = bow ? ARROW : THROWN;
        let climbed = false;
        let opened = false;
        let climbs = 0;
        // Misses from where the bot stands: a long lob that keeps missing is given up for a column, where the shot is straight.
        let missed = 0;
        for (let shot = 0; shot < SHOTS_PER_CRYSTAL && alive(bot, crystal) && !bot.interrupt_code; ) {
            while (dodging()) await wait(TICK_MS);
            // Seen from below, the top of a pillar hides what stands on it: the arrow is lobbed over the edge and comes down on it.
            const high = !flightClear(bot, crystal, false, missile);
            const lobbedInVain = high && missed >= LOBS_MISSED && !climbed;
            // An enderman that turned on the bot comes before the crystal, down from the column if need be.
            if (await enderman(bot)) {
                climbed = false;
                continue;
            }
            // Up a column with the dragon coming for the bot: down again before it knocks it off, and up once it is calm.
            if (climbed && danger(bot, dragon, bot.entity.position)) {
                console.log(`[dragon] the dragon comes for me on my column: down until it is calm again`);
                await climbDown(bot);
                climbed = false;
                continue;
            }
            // Never set off from where its blast would leave the bot dying (beside the bars of its cage, just broken).
            const tooClose = bot.health - blastOn(bot, crystal.position, CRYSTAL_POWER) < CRYSTAL_SPARE;
            if (tooClose || crystal.position.distanceTo(bot.entity.position) > STILL_RANGE || (high && !flightClear(bot, crystal, true, missile)) || lobbedInVain) {
                // Out of reach from the ground (too high for a throw, or hidden): up a column of blocks to where it is in reach. In a
                // cage, its bars are broken first, from a column beside it.
                if (!climbed && climbs < CLIMBS) {
                    climbs++;
                    const up = await climbToShoot(bot, crystal, missile, crystalFight);
                    if (crystalFight.risk) break;
                    if (up) {
                        climbed = true;
                        missed = 0;
                        continue;
                    }
                }
                // No column to climb: the lob is all there is.
                if (lobbedInVain) {
                    climbed = true;
                    continue;
                }
                if (!opened && (await openCage(bot, crystal, crystalFight))) {
                    opened = true;
                    climbed = false;
                    continue;
                }
                break;
            }
            shot++;
            const loosed = bow ? await shoot(bot, crystal, { range: STILL_RANGE, high }) : await toss(bot, crystal, { high });
            // A lobbed arrow is in the air for seconds: it is waited for before the crystal is judged missed.
            if (loosed.ok) await landed(bot, crystal);
            if (alive(bot, crystal)) missed++;
        }
        // Down the column, if one was climbed: block by block, before walking to the next pillar.
        await climbDown(bot);
        if (bot.interrupt_code) break;
        // Not given up while the player is asked about it (on their word, it is gone after again).
        if (crystalFight.risk) {
            risked.add(crystal.id);
            continue;
        }
        if (alive(bot, crystal)) {
            console.log(`[dragon] crystal at ${crystal.position.floored()} out of ${bow ? "an arrow's" : "a throw's"} reach, from the ground and from any column I could climb: left`);
            skipped.add(crystal.id);
        } else broken++;
    }
    return broken;
}

/** A crystal blows up with this power when anything hits it. */
const CRYSTAL_POWER = 6;
/** Health its blast must leave the bot, standing where it shoots from. */
const CRYSTAL_SPARE = 6;
/** How far from the crystal, across, a column is looked for, and how far round from the fountain's side. */
const COLUMN_FROM = [4, 6, 8, 10, 12, 14, 16] as const;
const COLUMN_TURNS = [0, Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3] as const;
/** How far below its own feet the bot looks for the ground a column would stand on: the island is not flat. */
const GROUND_BELOW = 8;

/** What the pillars are made of, and what their crystals stand on: no ground to walk to. */
const PILLAR = /^(obsidian|bedrock|iron_bars)$/;
/** How far above its own feet the ground of the island may rise where the bot goes on foot. */
const GROUND_ABOVE = 6;

/**
 * The ground under a column: the top of the highest solid block from `top` down, with air above; null over the void, and on top of
 * a pillar. The top of a pillar is no ground: a column of nothing there was the cheapest, and the path-finder towered thirty blocks
 * to get to its foot, out of reach of the checks of a climb, and the bot died up there in the dragon's breath.
 */
function groundUnder(bot: CompanionBot, x: number, z: number, top: number, bottom: number): number | null {
    const highest = Math.min(top, Math.floor(bot.entity.position.y) + GROUND_ABOVE);
    for (let y = top; y >= bottom; y--) {
        const at = new Vec3(x, y, z);
        if (!solid(bot, at) || !free(bot, at.offset(0, 1, 0))) continue;
        if (PILLAR.test(bot.blockAt(at)?.name ?? '') || y > highest) return null;
        return y + 1;
    }
    return null;
}

/**
 * Where to stand, on top of a column of blocks built from the ground, to shoot (or throw at) a crystal out of reach from the
 * ground: the flight clear to it, its blast (blast.ts) leaving the bot standing, with the fewest blocks to climb and the shortest
 * walk. Columns are looked for on the fountain's side of its pillar, then further round. Null when none is in reach.
 */
function columnFor(bot: CompanionBot, crystal: Entity, missile: Missile): { feet: Vec3; ground: number } | null {
    const scaffold = scaffoldCarried(bot);
    const at = crystal.position;
    const toward = Math.atan2(FOUNTAIN.z - at.z, FOUNTAIN.x - at.x);
    const top = Math.floor(at.y) + 3;
    // A straight shot first; a lob over an edge only where no column gives one.
    const why = { void: 0, blocked: 0, hidden: 0, blast: 0 };
    for (const lob of [false, true]) {
        const best = columnWith(bot, crystal, missile, lob, toward, top, scaffold, why);
        if (best) return best;
    }
    console.log(`[dragon] no column for the crystal at ${at.floored()} (${scaffold} blocks to climb with): ${JSON.stringify(why)}`);
    return null;
}

function columnWith(bot: CompanionBot, crystal: Entity, missile: Missile, lob: boolean, toward: number, top: number, scaffold: number, why: Record<'void' | 'blocked' | 'hidden' | 'blast', number>): { feet: Vec3; ground: number } | null {
    const at = crystal.position;
    let best: { feet: Vec3; ground: number; cost: number } | null = null;
    for (const turn of COLUMN_TURNS) {
        for (const away of COLUMN_FROM) {
            const x = Math.floor(at.x + Math.cos(toward + turn) * away);
            const z = Math.floor(at.z + Math.sin(toward + turn) * away);
            const ground = groundUnder(bot, x, z, top, Math.floor(bot.entity.position.y) - GROUND_BELOW);
            if (ground === null) {
                why.void++;
                continue;
            }
            for (let rise = 0; ground + rise <= top && rise <= scaffold; rise++) {
                const feet = new Vec3(x + 0.5, ground + rise, z + 0.5);
                if (!free(bot, feet) || !free(bot, feet.offset(0, 1, 0))) {
                    why.blocked++;
                    break;
                }
                if (!flightClear(bot, crystal, false, missile, feet) && !(lob && flightClear(bot, crystal, true, missile, feet))) {
                    why.hidden++;
                    continue;
                }
                if (bot.health - blastOn(bot, at, CRYSTAL_POWER, feet) < CRYSTAL_SPARE) {
                    why.blast++;
                    continue;
                }
                const cost = rise * 2 + flat(feet, bot.entity.position);
                if (!best || cost < best.cost) best = { feet, ground, cost };
                break;
            }
        }
    }
    return best;
}

/** What the crystals are fought with, and what the player agreed to. */
interface CrystalFight {
    readonly dragon: Entity;
    readonly dodging: () => boolean;
    /** The player said to take the risk of a column over a fall that kills. */
    readonly risky: boolean;
    /** The first risk the player is to be asked about: the fight stops once the other crystals are done. */
    asked: string | null;
    /** Whether the crystal under way met such a risk. */
    risk: boolean;
}

/**
 * The phase of a charge: the dragon flies straight at the bot. Its strafe (phase 1) is no sign: measured in game, it lasts as
 * long as the bot is in sight, the dragon circling the island all the while, so only where it is and where it heads tell.
 */
const CHARGING = 8;
/** Further than this from a column, the dragon leaves the time to climb it and shoot. */
const CALM_FROM = 40;
/** Further than this and flying away, it leaves the time too. */
const AWAY_FROM = 28;
/** Closer than this to the bot up its column and closing in, the dragon is coming for it: a pass knocks it off. */
const COMING_WITHIN = 24;
/** Closer than this, it is on the bot whatever it heads for. */
const ON_TOP = 10;
/** Blocks the dragon must have closed (or opened) in `TREND_MS` to count as coming (or going). */
const TREND = 1.5;
const TREND_MS = 500;
/** How long a calm moment is waited for at the foot of a column before the crystal is left. */
const CALM_WAIT_MS = 2 * 60_000;
/** A fall from the top of a column must leave this much health, or the climb is a risk the player has to agree to. */
const FALL_SPARE = 6;
/** Climbs for one crystal: the dragon may send the bot down again more than once. */
const CLIMBS = 3;
/** Blocks fallen that do not hurt. */
const SAFE_FALL = 3;

/** The dragon's last distances to the bot, to tell whether it comes or goes: the server sends no velocity for it. */
const distances = new WeakMap<Entity, { at: number; d: number }[]>();

/** How much closer the dragon came to `at` over the last `TREND_MS` (negative: it went off). */
function closing(dragon: Entity, at: Vec3): number {
    const d = dragon.position.distanceTo(at);
    const now = Date.now();
    const seen = (distances.get(dragon) ?? []).filter(s => now - s.at <= TREND_MS * 4);
    seen.push({ at: now, d });
    distances.set(dragon, seen);
    const then = seen.find(s => now - s.at >= TREND_MS);
    return then ? then.d - d : 0;
}

/** The dragon leaves the time to climb and shoot: it sits on the fountain, or it is far off, or it flies away. */
function calm(bot: CompanionBot, dragon: Entity, at: Vec3): boolean {
    if (!alive(bot, dragon)) return true;
    const phase = phaseOf(bot, dragon);
    if (phase !== undefined && SITTING.has(phase)) return true;
    if (phase === CHARGING) return false;
    const d = dragon.position.distanceTo(at);
    const trend = closing(dragon, at);
    return d >= CALM_FROM ? trend < TREND : d >= AWAY_FROM && trend <= -TREND;
}

/** The dragon comes for the bot standing at `at`: it charges, or it is close and closing in, or it is on top of it. */
function danger(bot: CompanionBot, dragon: Entity, at: Vec3): boolean {
    if (!alive(bot, dragon)) return false;
    const phase = phaseOf(bot, dragon);
    if (phase !== undefined && SITTING.has(phase)) return false;
    if (phase === CHARGING) return true;
    const d = dragon.position.distanceTo(at);
    const trend = closing(dragon, at);
    return d < ON_TOP || (d < COMING_WITHIN && trend >= TREND);
}

/**
 * Whether a climb to `feet` from `ground` is a risk the player has to agree to: a fall from the top would leave the bot under
 * `FALL_SPARE`, whatever it wears (no armor softens a fall). Said to the player as it is, with the bucket that may break it.
 */
function fallRisk(bot: CompanionBot, feet: Vec3, ground: number, what: string): string | null {
    const height = Math.floor(feet.y) - ground;
    const harm = Math.max(0, height - SAFE_FALL);
    if (bot.health - harm >= FALL_SPARE) return null;
    const bucket = bot.inventory.items().some(stack => stack.name === 'water_bucket');
    const kills = harm >= bot.health;
    return (
        `${what} out of reach from the ground: it means standing ${height} blocks up on a column of blocks, in the open with the dragon about. ` +
        `If it knocks me off, the fall ${kills ? 'kills me' : `takes ${harm} of my ${Math.round(bot.health)} health`}` +
        (bucket ? ', unless the water bucket I carry breaks it in time.' : ', and I carry no water bucket to break it.') +
        ' I only climb if the player says so; otherwise the crystal is left, and it heals the dragon.'
    );
}

/** Wait at the foot of a column for the dragon to leave the time to climb it. Whether it did. */
async function waitForCalm(bot: CompanionBot, fight: CrystalFight, at: Vec3): Promise<boolean> {
    if (calm(bot, fight.dragon, at)) return true;
    console.log(`[dragon] waiting for the dragon to sit, or fly far or away, before climbing (phase ${phaseOf(bot, fight.dragon)}, ${Math.round(fight.dragon.position.distanceTo(at))} blocks off)`);
    const until = Date.now() + CALM_WAIT_MS;
    while (Date.now() < until && !bot.interrupt_code && alive(bot, fight.dragon)) {
        if (calm(bot, fight.dragon, at)) return true;
        if (!fight.dodging()) {
            await eatIfHurt(bot);
            await enderman(bot);
            eyesDown(bot);
        }
        await wait(TICK_MS * 2);
    }
    return calm(bot, fight.dragon, at);
}

/**
 * Up a column to where the crystal is in reach, when the dragon leaves the time for it. A column over a fall that would leave
 * the bot dying is climbed only on the player's word: without it, the risk is put to the player (`asked`). Whether the bot
 * stands up there.
 */
async function climbToShoot(bot: CompanionBot, crystal: Entity, missile: Missile, fight: CrystalFight): Promise<boolean> {
    await climbDown(bot);
    const column = columnFor(bot, crystal, missile);
    if (!column) return false;
    const where = `The crystal at ${crystal.position.floored()} is`;
    const risk = fallRisk(bot, column.feet, column.ground, where);
    if (risk && !fight.risky) {
        fight.asked ??= risk;
        fight.risk = true;
        return false;
    }
    console.log(`[dragon] crystal at ${crystal.position.floored()} out of reach from the ground: up a column to ${column.feet.floored()}`);
    lowerShield(bot, 'dragon');
    const base = { x: Math.floor(column.feet.x), y: column.ground, z: Math.floor(column.feet.z) };
    await bricks.goTo(bot, { cell: base, within: 0 }, bricks.DETERMINED);
    if (!(await waitForCalm(bot, fight, column.feet))) {
        console.log(`[dragon] the dragon never left the time to climb to the crystal at ${crystal.position.floored()}`);
        return false;
    }
    const up = await climbTo(bot, column.feet, column.ground, () => danger(bot, fight.dragon, bot.entity.position) || angryEnderman(bot) !== undefined);
    if (!up) {
        if (danger(bot, fight.dragon, bot.entity.position)) console.log('[dragon] the dragon came for me on the way up: down again');
        else if (angryEnderman(bot)) console.log('[dragon] an angry enderman came for me on the way up: down again');
        await climbDown(bot);
    }
    return up;
}

/** The bars of a cage stand this close round its crystal. */
const CAGE = 3;
/** From the eyes, how far a block is broken. */
const DIG_REACH = 4.5;

/**
 * Open the cage a crystal stands in: up a column beside its bars, on the fountain's side, and break those in reach. Whether a bar
 * was broken. The bot comes back down its column; the crystal is then shot through the gap from further off.
 */
async function openCage(bot: CompanionBot, crystal: Entity, fight: CrystalFight): Promise<boolean> {
    const at = crystal.position.floored();
    const bars: Vec3[] = [];
    for (let dx = -CAGE; dx <= CAGE; dx++) for (let dy = -1; dy <= CAGE; dy++) for (let dz = -CAGE; dz <= CAGE; dz++) if (bot.blockAt(at.offset(dx, dy, dz))?.name === 'iron_bars') bars.push(at.offset(dx, dy, dz));
    if (bars.length === 0) return false;
    await climbDown(bot);
    // Beside the bars at the crystal's height, outside the cage, the nearest to the fountain first.
    const outside = bars
        .filter(bar => bar.y === at.y || bar.y === at.y + 1)
        .flatMap(bar => FACINGS.map(({ dx, dz }) => bar.offset(dx, -1, dz)))
        .filter(feet => Math.max(Math.abs(feet.x - at.x), Math.abs(feet.z - at.z)) > CAGE - 1 && free(bot, feet) && free(bot, feet.offset(0, 1, 0)))
        .flatMap(feet => {
            const ground = groundUnder(bot, feet.x, feet.z, feet.y - 1, Math.floor(bot.entity.position.y) - GROUND_BELOW);
            return ground !== null && feet.y - ground <= scaffoldCarried(bot) ? [{ feet, ground }] : [];
        })
        .sort((a, b) => flat(a.feet, FOUNTAIN) - flat(b.feet, FOUNTAIN));
    const stand = outside[0];
    if (!stand) return false;
    const risk = fallRisk(bot, stand.feet, stand.ground, `The crystal at ${at} stands in a cage,`);
    if (risk && !fight.risky) {
        fight.asked ??= risk;
        fight.risk = true;
        return false;
    }
    await bricks.goTo(bot, { cell: { x: stand.feet.x, y: stand.ground, z: stand.feet.z }, within: 0 }, bricks.DETERMINED);
    if (!(await waitForCalm(bot, fight, stand.feet))) return false;
    console.log(`[dragon] crystal at ${at} in a cage: up a column to ${stand.feet} to break its bars`);
    lowerShield(bot, 'dragon');
    if (!(await climbTo(bot, stand.feet, stand.ground, () => danger(bot, fight.dragon, bot.entity.position) || angryEnderman(bot) !== undefined))) {
        await climbDown(bot);
        return false;
    }
    let broken = 0;
    for (const bar of bars.sort((a, b) => a.distanceTo(eyes(bot)) - b.distanceTo(eyes(bot)))) {
        if (bot.interrupt_code || eyes(bot).distanceTo(bar.offset(0.5, 0.5, 0.5)) > DIG_REACH) continue;
        if ((await bricks.breakBlock(bot, bar)).ok) broken++;
    }
    await climbDown(bot);
    return broken > 0;
}

/** Stand back from the fountain and heal: eat, shield up, step out of the breath, until health is back. */
async function standBack(bot: CompanionBot, dodging: () => boolean): Promise<void> {
    console.log(`[dragon] health ${bot.health}: standing back to heal`);
    bot.pathfinder.setGoal(null);
    lowerShield(bot, 'dragon');
    await bricks.goTo(bot, { column: besideFountain(bot.entity.position, RETREAT_FROM), within: 3 }, bricks.LIGHT_FOOTED);
    const until = Date.now() + 60_000;
    while (bot.health < HEALED && Date.now() < until && !bot.interrupt_code) {
        if (dodging()) {
            await wait(TICK_MS);
            continue;
        }
        // Healing is no time to be struck: an enderman that comes for the bot is fought there and then.
        if (await enderman(bot)) continue;
        lowerShield(bot, 'dragon');
        await eatIfHurt(bot);
        raiseShield(bot, 'dragon');
        await wait(500);
    }
    lowerShield(bot, 'dragon');
}

/** Wait for an arrow to land on a crystal: until it is gone, or for as long as the longest flight. */
async function landed(bot: CompanionBot, crystal: Entity): Promise<void> {
    const until = Date.now() + LONGEST_FLIGHT_MS;
    while (alive(bot, crystal) && Date.now() < until) await wait(TICK_MS);
}

/** How far across from the head, to the side, the bot strikes it from: within reach, out of the breath before its mouth. */
const BESIDE_HEAD = 3;

/** Strike the head of the dragon while it sits on the fountain. */
async function strikeSitting(bot: CompanionBot, dragon: Entity, lastBlow: { at: number }): Promise<void> {
    const head = headOf(dragon);
    const part = { id: dragon.id + HEAD_PART, position: head, width: 1, height: 1 };
    const blade = bestBlade(bot);
    // Taken back in hand (the walk there put a block down with the other hand): its swing starts over, or the blow lands weak.
    if (blade && bot.heldItem?.name !== blade && (await bricks.hold(bot, blade)).ok) lastBlow.at = Date.now();
    // Beside its head, where the blow lands, not under it nor in front: the breath it sits and breathes falls before its mouth,
    // and a bot standing there lost ten points of health in two seconds and died. The side the bot is already on.
    const across = { x: Math.cos(dragon.yaw), z: -Math.sin(dragon.yaw) };
    const here = bot.entity.position;
    const side = (here.x - head.x) * across.x + (here.z - head.z) * across.z >= 0 ? 1 : -1;
    const stand = { x: head.x + across.x * side * BESIDE_HEAD, z: head.z + across.z * side * BESIDE_HEAD };
    bot.pathfinder.setGoal(new goals.GoalNear(stand.x, head.y - 1.5, stand.z, 1), true);
    const reach = eyes(bot).distanceTo(head);
    if (reach <= 5) raiseShield(bot, 'dragon');
    if (reach <= PART_REACH && Date.now() - lastBlow.at >= SWING_MS) {
        lowerShield(bot, 'dragon');
        const blow = () => bricks.attack(bot, dragon, { id: dragon.id + HEAD_PART, at: headOf(dragon) });
        // An enderman by its head (they gather at the fountain): struck from a jump, where the sword does not sweep.
        if (sweepsWrongly(bot, part, blade)) await leap(bot, blow);
        else await blow();
        lastBlow.at = Date.now();
    }
}

/** Health a bed's blast must leave the bot: the same margin as the rule that lets it be set off (`elsewhere`). */
const BED_SPARE = 6;
/** How far from the head, across, the bed may go: its blast still reaches the head with most of its force. */
const BED_FROM_HEAD = 2;
const FACINGS = [
    { facing: 'north', dx: 0, dz: -1 },
    { facing: 'south', dx: 0, dz: 1 },
    { facing: 'east', dx: 1, dz: 0 },
    { facing: 'west', dx: -1, dz: 0 },
] as const;
/** From the eyes, how far a click reaches. */
const CLICK_REACH = 4.4;

const solid = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'block';
const free = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'empty';
/** A cell one can stand in, or put a bed down in: air over solid ground. */
const footing = (bot: CompanionBot, at: Vec3) => free(bot, at) && solid(bot, at.offset(0, -1, 0));

/**
 * Where a bed goes to blow up under the head of the dragon sitting on the fountain, and where the bot stands to set it off: the
 * bed on the ground beneath the head, its head half (where it blows up from) towards it, the bot behind its foot as far back as a
 * click reaches, wherever its blast (blast.ts) leaves the bot the most health. Null when no such place leaves enough.
 */
function bedSpot(bot: CompanionBot, dragon: Entity): { foot: Vec3; head: Vec3; facing: (typeof FACINGS)[number]['facing']; stand: Vec3; harm: number } | null {
    const head = headOf(dragon);
    let best: ReturnType<typeof bedSpot> = null;
    for (let dx = -BED_FROM_HEAD; dx <= BED_FROM_HEAD; dx++) {
        for (let dz = -BED_FROM_HEAD; dz <= BED_FROM_HEAD; dz++) {
            for (let dy = -1; dy >= -6; dy--) {
                const cell = new Vec3(Math.floor(head.x) + dx, Math.floor(head.y) + dy, Math.floor(head.z) + dz);
                if (!footing(bot, cell)) continue;
                for (const { facing, dx: fx, dz: fz } of FACINGS) {
                    const foot = cell.offset(-fx, 0, -fz);
                    if (!footing(bot, foot)) continue;
                    for (let back = 4; back >= 2; back--) {
                        const stand = foot.offset(-fx * back, 0, -fz * back);
                        if (!footing(bot, stand) || !free(bot, stand.offset(0, 1, 0))) continue;
                        const eye = stand.offset(0.5, 1.62, 0.5);
                        if (eye.distanceTo(foot.offset(0.5, 0, 0.5)) > CLICK_REACH || eye.distanceTo(foot.offset(0.5, 0.5, 0.5)) > CLICK_REACH) continue;
                        const harm = blastOn(bot, cell.offset(0.5, 0.5, 0.5), BED_POWER, stand.offset(0.5, 0, 0.5), [cell, foot]);
                        if (bot.health - harm < BED_SPARE || (best && best.harm <= harm)) continue;
                        best = { foot, head: cell, facing, stand, harm };
                    }
                }
                break;
            }
        }
    }
    return best;
}

/**
 * A bed set off under the head of the sitting dragon: it blows up outside the overworld, harder than any blow of a blade. Only
 * where its blast leaves the bot standing (bedSpot); the rule `elsewhere` checks the same again at the click. True when one went off.
 */
async function bedOnHead(bot: CompanionBot, dragon: Entity): Promise<boolean> {
    const bed = bot.inventory.items().find(stack => stack.name.endsWith('_bed'));
    if (!bed) return false;
    const spot = bedSpot(bot, dragon);
    if (!spot) return false;
    lowerShield(bot, 'dragon');
    const went = await bricks.goTo(bot, { cell: spot.stand, within: 0 }, bricks.LIGHT_FOOTED);
    const sitting = () => {
        const phase = phaseOf(bot, dragon);
        return alive(bot, dragon) && phase !== undefined && PERCHED.has(phase);
    };
    if (!went.ok || !sitting()) return false;
    // Put down from behind its foot, looking at the ground it goes on: a bed lies the way its placer looks, here towards the head.
    // A forced look (`facing`) lost against the turns of the fight: the way it came out is read back instead.
    const placed = await bricks.placeBlock(bot, bed.name, spot.foot, undefined, spot.foot.offset(0, -1, 0));
    if (!placed.ok) {
        console.log(`[dragon] the bed could not be put down: ${placed.why} ${placed.detail ?? ''}`);
        return false;
    }
    const before = healthOf(bot, dragon);
    const set = await bricks.activateBlock(bot, spot.foot);
    // The blast lands with the next ticks: its harm is read after them.
    await wait(500);
    console.log(`[dragon] bed under its head (${Math.round(spot.harm)} of my health at stake): ${set.ok ? `health ${before} -> ${healthOf(bot, dragon)}` : `${set.why} ${set.detail ?? ''}`}`);
    // Not set off (refused by the rule, or the dragon flew): the bed is taken back up for the next perch.
    if (!set.ok && bot.blockAt(spot.foot)?.name.endsWith('_bed')) await bricks.breakBlock(bot, spot.foot);
    return set.ok;
}

/** Fight the dragon of the End to its death. Resolves to how many died (one, or none), or a reason it could not be fought. */
export async function slayDragon(bot: CompanionBot, risky = false): Promise<{ killed: number; code?: FailureCode }> {
    // Cut short on the way (a reflex took over): not a way that is missing, the fight is taken up again.
    if (!(await reachIsland(bot))) return bot.interrupt_code ? { killed: 0 } : { killed: 0, code: 'unreachable' };
    const dragon = nearestOf(bot, DRAGON);
    if (!dragon) {
        skills.log(bot, 'No dragon here: it is dead already, or this is not its island.');
        return { killed: 0, code: 'not_found' };
    }
    const { healedBy, lair = 'the_end' } = menaceOf(DRAGON);
    const breath = { dodging: () => dodging(bot) };
    let crystals = 0;
    const started = Date.now();
    const lastBlow = { at: 0 };
    let arrows = 0;
    let lastHealth = healthOf(bot, dragon);
    let perched = Date.now();
    let impatient = false;
    try {
        // On the player's word to take a risk, the crystals left for want of it are gone after again.
        if (risky) givenUp.delete(bot);
        const crystalFight: CrystalFight = { dragon, dodging: breath.dodging, risky, asked: null, risk: false };
        crystals = healedBy ? await shootCrystals(bot, healedBy, crystalFight) : 0;
        // A risk met on the way that the player has to agree to: the fight stops there, and the player is asked.
        if (crystalFight.asked) {
            skills.log(bot, crystalFight.asked);
            return { killed: 0, code: 'risky' };
        }
        while (alive(bot, dragon) && dimensionOf(bot) === lair && !bot.interrupt_code && Date.now() - started < FIGHT_MS) {
            const phase = phaseOf(bot, dragon);
            const health = healthOf(bot, dragon);
            if (health !== undefined && (lastHealth === undefined || Math.abs(health - lastHealth) >= HEALTH_STEP)) {
                console.log(`[dragon] health ${lastHealth} -> ${health} (phase ${phase})`);
                if (lastHealth !== undefined && health < lastHealth) trace(bot, { type: 'wounded', mob: DRAGON, health: Math.round(health) });
                lastHealth = health;
            }
            if (phase === DYING || health === 0) {
                bot.pathfinder.setGoal(null);
                const until = Date.now() + DEATH_MS;
                while (alive(bot, dragon) && Date.now() < until) await wait(500);
                break;
            }
            if (breath.dodging()) {
                await wait(TICK_MS);
                continue;
            }
            if (await enderman(bot)) continue;
            // Hurt: back from the fountain, shield up, until eating has healed the bot. The fight is long; dying in it ends it.
            if (bot.health < RETREAT_BELOW) {
                await standBack(bot, breath.dodging);
                continue;
            }
            const sitting = phase !== undefined && PERCHED.has(phase) && flat(dragon.position, FOUNTAIN) < 8;
            if (sitting) perched = Date.now();
            if (!impatient && Date.now() - perched > PERCH_PATIENCE_MS) {
                impatient = true;
                console.log(`[dragon] no perch for ${Math.round((Date.now() - perched) / 60_000)} min: shooting it in flight with the arrows kept back`);
            }
            if (sitting) {
                if (await bedOnHead(bot, dragon)) continue;
                await strikeSitting(bot, dragon, lastBlow);
                await wait(TICK_MS);
                continue;
            }
            bot.pathfinder.setGoal(null);
            lowerShield(bot, 'dragon');
            await eatIfHurt(bot);
            await outOfBreath(bot);
            // Waiting for it to come down, a few steps from the fountain on the side the bot is on.
            if (Math.abs(flat(bot.entity.position, FOUNTAIN) - WAIT_FROM) > 3) {
                // No walk there (in a hole, behind a rise): one that digs and bridges, rather than the same walk asked again at once.
                const spot = besideFountain(bot.entity.position, WAIT_FROM);
                const went = await bricks.goTo(bot, { column: spot, within: 1 }, bricks.LIGHT_FOOTED);
                if (!went.ok && !bot.interrupt_code && !breath.dodging()) await bricks.goTo(bot, { column: spot, within: 1 });
                continue;
            }
            if (arrowsLeft(bot) > (impatient ? ARROWS_KEPT_IMPATIENT : ARROWS_KEPT) && inSight(bot, dragon) && dragon.position.distanceTo(bot.entity.position) <= DRAGON_SHOT) {
                const shot = await shoot(bot, dragon, {
                    range: DRAGON_SHOT,
                    aimAt: BODY_HEIGHT,
                    danger: () => {
                        const now = phaseOf(bot, dragon);
                        return now !== undefined && SITTING.has(now);
                    },
                });
                if (shot.ok) arrows++;
                continue;
            }
            eyesDown(bot);
            await wait(TICK_MS * 2);
        }
    } finally {
        bot.pathfinder.setGoal(null);
        lowerShield(bot, 'dragon');
    }
    // Out of the End (through its exit portal, or dead and back at the spawn), the dragon is out of sight, not dead.
    if (dimensionOf(bot) !== lair) {
        skills.log(bot, `I am out of the End: the dragon still lives. ${crystals} crystal(s) broken, ${arrows} arrow(s) loosed.`);
        return { killed: 0, code: 'unreachable' };
    }
    const dead = !alive(bot, dragon);
    skills.log(bot, `${dead ? 'The dragon is dead' : `The dragon still lives (health ${healthOf(bot, dragon) ?? '?'})`}: ${crystals} crystal(s) broken, ${arrows} arrow(s) loosed.`);
    return { killed: dead ? 1 : 0 };
}

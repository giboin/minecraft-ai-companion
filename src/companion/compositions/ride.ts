import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { MOUNTS, PETS } from '../engine/knowledge.ts';
import type { FailureCode, MobName } from '../types.ts';
import { befriend } from './pet.ts';
import { type CompanionBot, metadataOf, wait } from './shared.ts';

// ---- ride ------------------------------------------------------------------------
//
// A horse runs nine blocks a second, twice what the bot sprints. A player who tamed and saddled one
// rides it whenever the way is long, and leaves it where the work begins: the bot does the same with
// the creatures it tamed itself (they are its own, remembered by the game's id of the creature,
// which a restart does not change). A creature of somebody else's is never ridden.

/** A journey shorter than this is walked. */
const RIDE_FROM = 40;
/** A mount further off than this is not fetched: the walk there eats what the ride saves. */
const FETCH = 24;
/** What the ride must save, the walk to the mount counted, to be worth getting on. */
const WORTH_RIDING = 24;
/** Rides of the same journey: what lies further loads as the creature goes. */
const ROUNDS = 8;
const WORTH_ANOTHER = 4;
/** The ground searched for a way: the most spots looked at, and how far off the straight line they may be. */
const MAX_SPOTS = 25_000;
const DETOUR = 32;
/** A line is ridden in legs of this length: the ground ahead is looked at again before each. */
const LEG = 16;
/** Riding up to the goal is riding up to this near: the last blocks are walked, the creature left outside. */
const DISMOUNT_WITHIN = 4;
/** How long the game takes to seat the rider, or to let it down. */
const SEAT_MS = 1500;

/** The slot the game wears a saddle in (since 1.21.5 it is a piece of equipment, like armor). */
const SADDLE_SLOT = 7;

// ---- the creatures the bot owns ----------------------------------------------------

/** A creature the bot tamed, by the game's id of it, and what the bot put in its pack. */
export interface MountRecord {
    readonly id: string;
    readonly pack?: Readonly<Record<string, number>>;
}

/** Where the creatures the bot tamed are kept: a restart would otherwise forget which horse is its own, and what its donkey carries. */
export interface MountStore {
    load(): readonly MountRecord[];
    save(records: readonly MountRecord[]): void;
}

const owned = new WeakMap<CompanionBot, { records: Map<string, MountRecord>; store: MountStore | null }>();
const ownedOf = (bot: CompanionBot) => {
    let own = owned.get(bot);
    if (!own) owned.set(bot, (own = { records: new Map(), store: null }));
    return own;
};

export function keepMounts(bot: CompanionBot, store: MountStore): void {
    const own = ownedOf(bot);
    for (const record of store.load()) own.records.set(record.id, record);
    own.store = store;
}

function remember(bot: CompanionBot, record: MountRecord): void {
    const mine = ownedOf(bot);
    mine.records.set(record.id, record);
    mine.store?.save([...mine.records.values()]);
}

function own(bot: CompanionBot, creature: Entity): void {
    if (creature.uuid && !ownedOf(bot).records.has(creature.uuid)) remember(bot, { id: creature.uuid });
}

/** True for a creature the bot tamed (or saddled, for one tamed by nobody: a camel). */
export const isOwn = (bot: CompanionBot, creature: Entity): boolean => creature.uuid !== undefined && ownedOf(bot).records.has(creature.uuid);

export const isTame = (bot: CompanionBot, creature: Entity): boolean => ((metadataOf(bot, creature, 'flags') ?? 0) & 0x02) !== 0;
export const isSaddled = (creature: Entity): boolean => (creature as Entity & { equipment?: readonly ({ name: string } | null | undefined)[] }).equipment?.[SADDLE_SLOT]?.name === 'saddle';
const hasChest = (bot: CompanionBot, creature: Entity): boolean => {
    const keys = (bot.registry.entitiesByName[creature.name ?? ''] as { metadataKeys?: readonly string[] } | undefined)?.metadataKeys;
    const index = keys?.indexOf('chest') ?? -1;
    return index >= 0 && (creature.metadata as unknown[] | undefined)?.[index] === true;
};

/** The bot's own creatures in sight, nearest first. */
export function ownMounts(bot: CompanionBot, within = FETCH): Entity[] {
    const here = bot.entity.position;
    return Object.values(bot.entities)
        .filter(entity => isOwn(bot, entity) && entity.position.distanceTo(here) <= within)
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here));
}

// ---- the way over land ----------------------------------------------------------------

type Spot = { readonly x: number; readonly z: number };
/** A spot where the creature stands, and the height of its feet there. */
type Stand = Spot & { readonly y: number };

/** A line of points to ride along, from where the creature stands to the spot nearest the goal it can get to. */
export interface Trail {
    readonly waypoints: readonly Stand[];
    readonly end: Stand;
}

/**
 * The way over the ground from the creature to the spot nearest `goal`: a search through the corners
 * of blocks (a horse is wider than a block, so it fits between two blocks' corners, never along a
 * lane one block wide), on ground it steps on, dry and harmless, then straightened to the few points
 * it is ridden between.
 */
export function landTrail(bot: CompanionBot, from: Stand, goal: Spot, body: bricks.Body): Trail | null {
    // The corner nearest the creature it can stand on: the nearest may be in a trunk beside it.
    const corners = [Math.floor(from.x), Math.ceil(from.x)].flatMap(x => [Math.floor(from.z), Math.ceil(from.z)].map(z => ({ x, z })));
    corners.sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
    const firsts = corners.map(corner => ({
        corner,
        ground: bricks.footing(bot, corner.x, corner.z, from.y, body),
    }));
    const found = firsts.find(({ ground }) => ground !== null && ground.hazard === null);
    if (!found) return null;
    const start: Stand = { ...found.corner, y: found.ground!.y };
    const first = found.ground!;
    const index = (spot: Spot) => `${spot.x},${spot.z}`;
    const far = (spot: Spot) => Math.hypot(spot.x - goal.x, spot.z - goal.z);
    const reach = far(start) + DETOUR;
    const parent = new Map<string, string | null>();
    const stands = new Map<string, Stand>();
    const walked = new Map<string, number>();
    const open: { id: string; f: number }[] = [];
    const push = (stand: Stand, from: string | null, g: number) => {
        const id = index(stand);
        const known = walked.get(id);
        if (known !== undefined && known <= g) return;
        walked.set(id, g);
        parent.set(id, from);
        stands.set(id, stand);
        // Leaning on the distance left: the way found is a little longer than the shortest, and found much sooner.
        open.push({ id, f: g + 1.5 * far(stand) });
    };
    push({ ...start, y: first.y }, null, 0);
    let best = start as Stand;
    let looked = 0;
    while (open.length > 0 && looked++ < MAX_SPOTS) {
        let pick = 0;
        for (let i = 1; i < open.length; i++) if (open[i]!.f < open[pick]!.f) pick = i;
        const { id } = open[pick]!;
        open[pick] = open[open.length - 1]!;
        open.pop();
        const at = stands.get(id)!;
        if (far(at) < far(best)) best = at;
        if (far(at) < 1) break;
        const g = walked.get(id)!;
        for (const [dx, dz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ] as const) {
            const next = { x: at.x + dx, z: at.z + dz };
            if (far(next) > reach) continue;
            const ground = bricks.footing(bot, next.x, next.z, at.y, body);
            if (!ground || ground.hazard) continue;
            // Up or down a step costs a little: a flat way round is as good as a climb.
            push({ ...next, y: ground.y }, id, g + 1 + Math.abs(ground.y - at.y) * 0.5);
        }
    }
    const way: Stand[] = [];
    for (let id: string | null = index(best); id !== null; id = parent.get(id) ?? null) {
        const stand = stands.get(id);
        if (!stand) break;
        way.unshift(stand);
    }
    if (way.length < 2) return null;
    // A line is good when every point along it, a quarter of a block apart, is ground the creature stands on from the one before.
    const straight = (a: Stand, b: Stand): boolean => {
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        let y = a.y;
        for (let step = 1; step <= Math.ceil(length * 4); step++) {
            const t = step / Math.ceil(length * 4);
            const ground = bricks.footing(bot, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, y, body);
            if (!ground || ground.hazard) return false;
            y = ground.y;
        }
        return true;
    };
    const waypoints: Stand[] = [];
    let at = 0;
    while (at < way.length - 1) {
        let to = way.length - 1;
        while (to > at + 1 && !straight(way[at]!, way[to]!)) to--;
        waypoints.push(way[to]!);
        at = to;
    }
    return { waypoints, end: way[way.length - 1]! };
}

// ---- getting on and off ------------------------------------------------------------------

/** Climb on a creature within reach (walking to it first): true once seated. */
async function climbOn(bot: CompanionBot, creature: Entity): Promise<boolean> {
    if (bot.vehicle === creature) return true;
    if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5) {
        const walked = await bricks.goTo(bot, { entity: creature, within: 2 });
        if (!walked.ok || bot.interrupt_code) return false;
    }
    const used = await bricks.useOnEntity(bot, null, creature);
    for (let waited = 0; waited < SEAT_MS && bot.vehicle !== creature; waited += 100) await wait(100);
    return used.ok || bot.vehicle === creature ? bot.vehicle === creature : false;
}

/** Off whatever the bot sits on: the sneak key, as a player gets out. */
export async function getOff(bot: CompanionBot): Promise<void> {
    if (!bot.vehicle) return;
    bot.setControlState('sneak', true);
    for (let waited = 0; waited < SEAT_MS * 2 && bot.vehicle; waited += 100) await wait(100);
    bot.setControlState('sneak', false);
}

// ---- riding a journey ---------------------------------------------------------------------

/** The bot's own creature it can ride now: saddled, of a kind a rider steers, near enough to fetch. */
function mountToRide(bot: CompanionBot): Entity | undefined {
    const seat = bricks.mountOf(bot);
    if (seat && isOwn(bot, seat)) return seat;
    return ownMounts(bot).find(creature => bricks.steered(creature.name ?? '') && isSaddled(creature) && !bricks.isYoung(bot, creature));
}

/**
 * Before a long walk: with a saddled creature of its own close by, the bot gets on it, rides over
 * the ground towards `to` as far as the creature goes (to the shore of a lake, the foot of a cliff,
 * or near the goal), and gets off to walk the rest. Does nothing when there is nothing to ride or
 * when the ride would not save the walk to the creature: the walk then goes on as before.
 */
export async function gallop(bot: CompanionBot, to: { readonly x: number; readonly y?: number; readonly z: number }, within = 0): Promise<boolean> {
    if (bot.interrupt_code) return false;
    const goal = { x: to.x, z: to.z };
    const here = bot.entity.position;
    const away = Math.hypot(here.x - goal.x, here.z - goal.z);
    if (away < RIDE_FROM) return false;
    const creature = mountToRide(bot);
    if (!creature) {
        if (ownMounts(bot, Infinity).length > 0)
            console.log(
                `[ride] none of my own to ride within ${FETCH} blocks: ${ownMounts(bot, Infinity)
                    .map(mount => `${mount.name} ${mount.position.distanceTo(here).toFixed(0)} away${isSaddled(mount) ? '' : ', no saddle'}`)
                    .join('; ')}`,
            );
        return false;
    }
    const body = bricks.bodyOf(bot, creature.name ?? 'horse');
    const from = { x: creature.position.x, y: creature.position.y, z: creature.position.z };
    let trail = landTrail(bot, from, goal, body);
    if (!trail) {
        console.log(`[ride] no way over the ground for the ${creature.name} from ${from.x.toFixed(1)} ${from.y.toFixed(1)} ${from.z.toFixed(1)}`);
        return false;
    }
    const fetch = bot.vehicle === creature ? 0 : creature.position.distanceTo(here);
    const saved = away - Math.hypot(trail.end.x - goal.x, trail.end.z - goal.z) - fetch;
    if (saved < WORTH_RIDING) {
        console.log(`[ride] not worth it: ${saved.toFixed(0)} blocks saved, the ${creature.name} ${fetch.toFixed(0)} away`);
        return false;
    }
    console.log(`[ride] on the ${creature.name} towards ${Math.round(goal.x)}, ${Math.round(goal.z)}: ${trail.waypoints.length} leg(s), ${away.toFixed(0)} blocks away`);
    if (!(await climbOn(bot, creature))) return false;
    let rode = false;
    for (let round = 0; round < ROUNDS && trail && !bot.interrupt_code; round++) {
        const roundFrom = bot.entity.position.clone();
        // Legs of a long line, each its own point: the creature goes through them without stopping.
        const points: Stand[] = [];
        let at: Spot = bot.entity.position;
        for (const waypoint of trail.waypoints) {
            const length = Math.hypot(waypoint.x - at.x, waypoint.z - at.z);
            const legs = Math.max(1, Math.ceil(length / LEG));
            for (let leg = 1; leg <= legs; leg++)
                points.push(
                    leg === legs
                        ? waypoint
                        : {
                              x: at.x + ((waypoint.x - at.x) * leg) / legs,
                              z: at.z + ((waypoint.z - at.z) * leg) / legs,
                              y: waypoint.y,
                          },
                );
            at = waypoint;
        }
        let ok = true;
        for (let i = 0; i < points.length && ok; i++) {
            const point = points[i]!;
            const ridden = await bricks.ride(bot, point, i === points.length - 1, undefined, points[i + 1]);
            ok = ridden.ok;
            rode ||= ridden.ok;
            if (!ridden.ok && ridden.why !== 'no_way') {
                await getOff(bot);
                return rode;
            }
        }
        const left = Math.hypot(bot.entity.position.x - goal.x, bot.entity.position.z - goal.z);
        if (left <= Math.max(DISMOUNT_WITHIN, within)) break;
        // Stopped where it started the round: the way is no better from here.
        if (!ok && bot.entity.position.distanceTo(roundFrom) < 1) break;
        // Further on, more of the world is loaded; or a leg met what the way did not foresee (the creature off its line in a
        // turn, a block put down since): a way on from where the creature stands, if it gets nearer.
        const seat = bricks.mountOf(bot);
        if (!seat) break;
        const next = landTrail(
            bot,
            {
                x: bot.entity.position.x,
                y: seat.position.y,
                z: bot.entity.position.z,
            },
            goal,
            body,
        );
        trail = next && left - Math.hypot(next.end.x - goal.x, next.end.z - goal.z) >= WORTH_ANOTHER ? next : null;
    }
    await getOff(bot);
    return rode;
}

// ---- taming --------------------------------------------------------------------------

/** How many times the bot climbs back on a creature that threw it, before it gives that one up. */
const TRIES = 20;
/** How long a creature is given to accept its rider, or throw it. */
const BUCK_MS = 12_000;
const TAME_RANGE = 48;

/**
 * Tame `count` creatures of a kind, the way the game wants it: climb on a wild one, again each time
 * it throws the bot off, until it takes to it (a camel needs no taming). Then what is carried for it
 * goes on: a saddle on one that is ridden, a chest on one that carries when `chest` is asked. The
 * creature is the bot's own from then on (`isOwn`). A pet is fed instead (`pet.ts`). Resolves to how many were tamed.
 */
export async function tame(bot: CompanionBot, kind: MobName, count: number, chest = false): Promise<{ tamed: number; code?: FailureCode }> {
    if (PETS[kind]) return befriend(bot, kind, count);
    const facts = MOUNTS[kind];
    if (!facts) return { tamed: 0, code: 'refused' };
    let tamed = 0;
    const tried = new Set<number>();
    while (tamed < count && !bot.interrupt_code) {
        const here = bot.entity.position;
        // One of the bot's own that still lacks what it was asked to carry first: a saddle or a chest put on is the work.
        const creature = Object.values(bot.entities)
            .filter(entity => entity.name === kind && !tried.has(entity.id) && !bricks.isYoung(bot, entity) && entity.position.distanceTo(here) <= TAME_RANGE)
            .filter(entity => !(facts.tamed && isTame(bot, entity)) || isOwn(bot, entity))
            .filter(entity => !isOwn(bot, entity) || (facts.saddle && !isSaddled(entity)) || (chest && facts.chest && !hasChest(bot, entity)))
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
        if (!creature) break;
        tried.add(creature.id);
        if (facts.tamed && !isTame(bot, creature)) {
            let throws = 0;
            while (!isTame(bot, creature) && throws < TRIES && !bot.interrupt_code && bot.entities[creature.id]) {
                if (!(await climbOn(bot, creature))) break;
                for (let waited = 0; waited < BUCK_MS && bot.vehicle === creature && !isTame(bot, creature); waited += 200) await wait(200);
                if (!isTame(bot, creature)) throws++;
            }
            await getOff(bot);
            if (!isTame(bot, creature)) {
                skills.log(bot, `The ${kind} threw me off ${throws} times and is still wild.`);
                continue;
            }
            skills.log(bot, `The ${kind} is tame${throws > 0 ? ` after throwing me off ${throws} time(s)` : ''}.`);
        }
        own(bot, creature);
        // What goes on it is used on it from beside it.
        const fit = async (item: string) => {
            if (!bot.inventory.items().some(stack => stack.name === item)) return;
            if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5) await bricks.goTo(bot, { entity: creature, within: 2 });
            await bricks.useOnEntity(bot, item, creature);
            await wait(500);
        };
        if (facts.saddle && !isSaddled(creature)) await fit('saddle');
        if (chest && facts.chest && !hasChest(bot, creature)) await fit('chest');
        tamed++;
    }
    if (tamed === 0 && !bot.interrupt_code) skills.log(bot, `No wild ${kind} within reach to tame.`);
    // Cut short (a threat, the player) is no proof that none is left: the engine takes it back.
    return { tamed, ...(tamed < count && !bot.interrupt_code ? { code: 'not_found' as const } : {}) };
}

// ---- the pack ----------------------------------------------------------------------------

/** How far a pack animal is fetched to unload into it. */
const PACK_REACH = 32;
/** How far a pack animal wanders from where the plan saw it, and is still the one meant. */
const PACK_WANDERS = 12;

/** The bot's own creature with a chest on its back nearest to it, for the pack. */
export function packAnimal(bot: CompanionBot, within = PACK_REACH): Entity | undefined {
    return ownMounts(bot, within).find(creature => hasChest(bot, creature));
}

/**
 * Bags full far from home: what the work does not need goes into the pack of the bot's own donkey (or mule, or llama) close
 * by, and stays with it. What is kept on the bot: `keep` (what the work under way names), food, and what does not stack (tools,
 * weapons, armor, buckets), which is never cargo.
 */
export async function loadPack(bot: CompanionBot, keep: readonly string[]): Promise<FailureCode | undefined> {
    const creature = packAnimal(bot);
    if (!creature) return 'not_found';
    const foods = new Set(Object.keys((bot.registry as { foodsByName?: Record<string, unknown> }).foodsByName ?? {}));
    const cargo = [...new Set(bot.inventory.items().filter(stack => stack.stackSize > 1 && !foods.has(stack.name) && !keep.includes(stack.name) && stack.name !== 'torch').map(stack => stack.name))];
    if (cargo.length === 0) return 'not_found';
    if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5) {
        const walked = await bricks.goTo(bot, { entity: creature, within: 2 });
        if (!walked.ok) return 'unreachable';
    }
    const before = carried(bot);
    const moved = await bricks.moveItems(bot, creature, cargo.map(item => ({ item, count: 64 * 36, way: 'in' as const })));
    const loaded = notePack(bot, creature, before);
    const told = Object.entries(loaded).map(([item, n]) => `${n} ${item}`).join(', ');
    skills.log(bot, told ? `Put ${told} in the pack of my ${creature.name}.` : `Nothing went into the pack of my ${creature.name}${moved.ok ? '' : `: ${moved.detail}`}.`);
    return told ? undefined : 'chest_full';
}

/** What the bags hold, by item. */
function carried(bot: CompanionBot): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const stack of bot.inventory.items()) counts[stack.name] = (counts[stack.name] ?? 0) + stack.count;
    return counts;
}

/**
 * What left the bags since `before` went into the pack, and what came into them came out of it: the pack's record follows.
 * The window of a pack tells what the game did ill (mineflayer guesses where a shift-click lands), the bags tell it right.
 */
function notePack(bot: CompanionBot, creature: Entity, before: Record<string, number>): Record<string, number> {
    if (!creature.uuid) return {};
    const after = carried(bot);
    const pack: Record<string, number> = { ...(ownedOf(bot).records.get(creature.uuid)?.pack ?? {}) };
    const into: Record<string, number> = {};
    for (const item of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const gone = (before[item] ?? 0) - (after[item] ?? 0);
        if (gone === 0) continue;
        pack[item] = Math.max(0, (pack[item] ?? 0) + gone);
        if (pack[item] === 0) delete pack[item];
        if (gone > 0) into[item] = gone;
    }
    remember(bot, { id: creature.uuid, pack });
    return into;
}

/** The packs of the bot's own creatures in sight, with what each holds: where the planner may take from, as from a chest. */
export function packsInSight(bot: CompanionBot): { readonly at: { x: number; y: number; z: number }; readonly items: Readonly<Record<string, number>> }[] {
    return ownMounts(bot, PACK_REACH).flatMap(creature => {
        const pack = creature.uuid ? ownedOf(bot).records.get(creature.uuid)?.pack : undefined;
        if (!pack || Object.keys(pack).length === 0 || !hasChest(bot, creature)) return [];
        const { x, y, z } = creature.position.floored();
        return [{ at: { x, y, z }, items: pack }];
    });
}

/**
 * Take `count` of an item out of the pack of the bot's own creature standing about `at` (where it stood when the plan was
 * made: it wanders). Null when no such creature is there; otherwise what went wrong, or undefined.
 */
export async function takeFromPack(bot: CompanionBot, item: string, count: number, at: { readonly x: number; readonly y: number; readonly z: number }): Promise<FailureCode | undefined | null> {
    const spot = new Vec3(at.x, at.y, at.z);
    const creature = ownMounts(bot, PACK_REACH).find(mount => hasChest(bot, mount) && mount.position.distanceTo(spot) <= PACK_WANDERS);
    if (!creature) return null;
    if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5) {
        const walked = await bricks.goTo(bot, { entity: creature, within: 2 });
        if (!walked.ok) return 'unreachable';
    }
    const before = carried(bot);
    const moved = await bricks.moveItems(bot, creature, [{ item, count, way: 'out' }]);
    notePack(bot, creature, before);
    const taken = (carried(bot)[item] ?? 0) - (before[item] ?? 0);
    skills.log(bot, taken > 0 ? `Took ${taken} ${item} out of the pack of my ${creature.name}.` : `There was no ${item} in the pack of my ${creature.name}${moved.ok ? '' : `: ${moved.detail}`}.`);
    return taken > 0 ? undefined : 'not_in_chest';
}

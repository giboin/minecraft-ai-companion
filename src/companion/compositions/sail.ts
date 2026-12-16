import { onGateway, stockBridge, throughGateway } from './gateway.ts';
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { Position } from '../types.ts';
import { rideRails } from './rail.ts';
import { soar } from './glide.ts';
import { gallop } from './ride.ts';
import { stairDown } from './skyway.ts';
import { type CompanionBot, goals, wait } from './shared.ts';

// ---- sail ------------------------------------------------------------------------
//
// Sprint-swimming is three blocks a second, a boat six. A player with a boat in the pack sets it down
// where a long stretch of water begins and rows across; the bot does the same, then walks on.
// Nothing here makes the bot want a boat: it uses the one it carries.

/** Fewer blocks of deep water than this are swum: setting the boat down and taking it back costs more. */
export const SAIL_FROM = 36;
/** A destination nearer than this is no journey. */
const JOURNEY = 30;
/** Lakes on the way, one after the other. */
const MAX_CROSSINGS = 6;
/** Rows of the same crossing: what lies further comes into view as the boat goes. */
const ROUNDS = 6;
/** A round that gets this much nearer is worth rowing. */
const WORTH_ROWING = 3;
const LOOKS = 4;
/** A line is rowed in legs of this many blocks, a look at what floats ahead before each. */
const LEG = 12;
/** Ways round creatures, per crossing: more would be a boat going round and round. */
const DETOURS = 6;
const LOOK_MS = 700;
/** How far off the bot a boat can be set on the water. */
const LAUNCH_REACH = 3.5;
/** The water searched for a way across: the most cells looked at, and how far off the straight line they may be. */
const MAX_CELLS = 30_000;
const DETOUR = 24;
/**
 * A boat holds its damage for a moment only: it wears off by one a tick. A blow is ten (a bare
 * hand's one, times ten), so they must come faster than that: one every five ticks, the pace
 * the arm can strike at full strength, and it takes a dozen of them by hand. A blade or an axe
 * does it in one or two.
 */
const BLOW_MS = 250;
const BLOWS = 20;
/** Making a boat for the way is worth it from this far saved. */
const BOAT_WORTH = 100;
const THINKING_MS = 2000;
/** Cells looked at, from where a given-up path ends, to see whether water lies ahead. */
const AHEAD = 6;

const { Movements } = pathfinder;
const boatPattern = /(_boat|_raft)$/;

/** A boat in the pack, not one that carries a chest. */
export const boatIn = (bot: CompanionBot) => bot.inventory.items().find(stack => boatPattern.test(stack.name) && !stack.name.includes('chest'));

/** A point on the water, in blocks. A boat is rowed between cells as well as along their middles: a river two wide is only passed down its middle line. */
type Spot = { readonly x: number; readonly z: number };

/** Spots are looked at every half block. */
const STEP = 0.5;
/**
 * What must be clear of rock on each side of a spot: the hull is 0.69 each side, and the rest is
 * what a boat swings off its line by (it turns a few blocks wide, and passes a point within a block).
 * A river two blocks wide is still rowed down its middle line.
 */
const HULL = 1;
/** What is wanted round a point where the boat turns: its hull and the sweep of a turn. */
const ROOM = 1.75;

/** Something afloat that a boat cannot go through, and how far from its middle the boat's middle must stay. */
export interface Blocker extends Spot {
    readonly reach: number;
}

/** Entities that are no obstacle: what lies on the water without being in the way. */
const NOT_IN_THE_WAY = /^(item|experience_orb|arrow|spectral_arrow|trident|snowball|egg|ender_pearl|fireball|small_fireball|potion|falling_block|area_effect_cloud|marker|item_display|text_display|block_display)$/;

/**
 * Every creature near enough to matter, as a thing a boat cannot go through. Whether one is to be
 * fought, hidden from or left alone is for `defense.ts` to say, and is not asked here: for a hull a
 * squid and a zombie are the same lump in the water.
 */
export function creaturesAfloat(bot: CompanionBot, within = 40): Blocker[] {
    const own = bricks.boatOf(bot);
    const here = bot.entity.position;
    return Object.values(bot.entities)
        // Only what is at the height of the hull: a cod down in the deep or a player flying by is no obstacle.
        .filter(entity => entity !== bot.entity && entity !== own && !NOT_IN_THE_WAY.test(entity.name ?? '') && entity.position.distanceTo(here) <= within && entity.position.y >= here.y - 1.5 && entity.position.y <= here.y + 2)
        .map(entity => ({ x: entity.position.x, z: entity.position.z, reach: (entity.width ?? 0.6) / 2 + HULL + 0.25 }));
}

/** True when a line from one spot to another passes within reach of one of them. */
export function onTheWay(blockers: readonly Blocker[], from: Spot, to: Spot): Blocker | undefined {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length2 = dx * dx + dz * dz;
    return blockers.find(blocker => {
        const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((blocker.x - from.x) * dx + (blocker.z - from.z) * dz) / length2));
        return Math.hypot(from.x + dx * t - blocker.x, from.z + dz * t - blocker.z) < blocker.reach;
    });
}

/** Where a boat can float: every cell its hull touches is water, with room above, and nothing afloat is in it. */
function clearWater(bot: CompanionBot, x: number, y: number, z: number, blockers: readonly Blocker[], cache: Map<string, boolean>, hull = HULL): boolean {
    const key = `${Math.round(x / STEP)},${Math.round(z / STEP)},${hull}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    let clear = !blockers.some(blocker => Math.hypot(x - blocker.x, z - blocker.z) < blocker.reach);
    for (let cx = Math.floor(x - hull); cx <= Math.floor(x + hull - 1e-6) && clear; cx++) {
        for (let cz = Math.floor(z - hull); cz <= Math.floor(z + hull - 1e-6) && clear; cz++) {
            const water = bot.blockAt(new Vec3(cx, y, cz));
            const above = bot.blockAt(new Vec3(cx, y + 1, cz));
            clear = water?.name === 'water' && above !== null && above.boundingBox !== 'block' && above.name !== 'water';
        }
    }
    cache.set(key, clear);
    return clear;
}

/** A line of spots to row along, from one of the spots it can be launched from to the one that gets nearest the goal. */
export interface Route {
    readonly level: number;
    readonly launch: Spot;
    readonly waypoints: readonly Spot[];
    readonly landing: Spot;
}

class Heap {
    private readonly items: { key: number; value: number }[] = [];
    get size() {
        return this.items.length;
    }
    push(value: number, key: number) {
        const items = this.items;
        items.push({ key, value });
        let i = items.length - 1;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (items[parent]!.key <= items[i]!.key) break;
            [items[parent], items[i]] = [items[i]!, items[parent]!];
            i = parent;
        }
    }
    pop(): number {
        const items = this.items;
        const top = items[0]!;
        const last = items.pop()!;
        if (items.length > 0) {
            items[0] = last;
            let i = 0;
            for (;;) {
                const left = 2 * i + 1;
                const right = left + 1;
                let least = i;
                if (left < items.length && items[left]!.key < items[least]!.key) least = left;
                if (right < items.length && items[right]!.key < items[least]!.key) least = right;
                if (least === i) break;
                [items[least], items[i]] = [items[i]!, items[least]!];
                i = least;
            }
        }
        return top.value;
    }
}

/**
 * The way over the water from where the bot stands to the clear water nearest `goal`: best-first
 * through the cells a boat floats in, then straightened to the few points it is rowed between.
 * Null when there is no stretch of water by the bot to launch from.
 */
export function waterRoute(bot: CompanionBot, goal: Spot, blockers: readonly Blocker[] = []): Route | null {
    const feet = bot.entity.position;
    for (const level of [Math.floor(feet.y) - 1, Math.floor(feet.y), Math.floor(feet.y) + 1, Math.floor(feet.y) - 2]) {
        // What is clear is clear at one height only.
        const cache = new Map<string, boolean>();
        const launches: Spot[] = [];
        const span = Math.ceil(LAUNCH_REACH / STEP);
        for (let di = -span; di <= span; di++) {
            for (let dj = -span; dj <= span; dj++) {
                const x = Math.round(feet.x / STEP + di) * STEP;
                const z = Math.round(feet.z / STEP + dj) * STEP;
                if (Math.hypot(x - feet.x, z - feet.z) > LAUNCH_REACH) continue;
                if (clearWater(bot, x, level, z, blockers, cache)) launches.push({ x, z });
            }
        }
        if (launches.length === 0) continue;
        const index = (spot: Spot) => `${Math.round(spot.x / STEP)},${Math.round(spot.z / STEP)}`;
        const spots = new Map<string, Spot>();
        const parent = new Map<string, string | null>();
        const far = (spot: Spot) => Math.hypot(spot.x - goal.x, spot.z - goal.z);
        const heap = new Heap();
        const order: Spot[] = [];
        const toHeap = (spot: Spot, from: string | null) => {
            const id = index(spot);
            if (parent.has(id)) return;
            parent.set(id, from);
            spots.set(id, spot);
            order.push(spot);
            heap.push(order.length - 1, far(spot));
        };
        for (const launch of launches) toHeap(launch, null);
        const start = launches.reduce((best, spot) => (far(spot) < far(best) ? spot : best));
        const reach = far(start) + DETOUR;
        let best: Spot = start;
        let looked = 0;
        while (heap.size > 0 && looked++ < MAX_CELLS) {
            const at = order[heap.pop()]!;
            if (far(at) < far(best)) best = at;
            if (far(at) < 2) break;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const next = { x: at.x + dx * STEP, z: at.z + dz * STEP };
                if (far(next) > reach || parent.has(index(next))) continue;
                if (clearWater(bot, next.x, level, next.z, blockers, cache)) toHeap(next, index(at));
            }
        }
        // Back from the spot nearest the goal to where the boat is set down.
        const way: Spot[] = [];
        for (let id: string | null = index(best); id !== null; id = parent.get(id) ?? null) {
            const spot = spots.get(id);
            if (!spot) break;
            way.unshift(spot);
        }
        const straight = (from: Spot, to: Spot): boolean => {
            // Samples are taken on the grid: the line itself must clear what floats, to the hair.
            if (onTheWay(blockers, from, to)) return false;
            const length = Math.hypot(to.x - from.x, to.z - from.z);
            for (let step = 0; step <= length * 4; step++) {
                const t = length === 0 ? 0 : step / (length * 4);
                // Exact spots, not the grid's: a line may clip the corner of a cell that the nearest grid spot clears.
                if (!clearWater(bot, from.x + (to.x - from.x) * t, level, from.z + (to.z - from.z) * t, blockers, new Map())) return false;
            }
            return true;
        };
        const waypoints: Spot[] = [];
        let from = 0;
        while (from < way.length - 1) {
            let to = way.length - 1;
            while (to > from + 1 && !straight(way[from]!, way[to]!)) to--;
            // A corner is turned at the boat's pace, a few blocks wide: the point to turn at has room round it
            // when there is any (a river two blocks wide has none, and is rowed straight).
            const corner = to;
            while (to > from + 1 && to < way.length - 1 && !(straight(way[from]!, way[to]!) && clearWater(bot, way[to]!.x, level, way[to]!.z, blockers, cache, ROOM))) to--;
            if (to < way.length - 1 && !(straight(way[from]!, way[to]!) && clearWater(bot, way[to]!.x, level, way[to]!.z, blockers, cache, ROOM))) to = corner;
            waypoints.push(way[to]!);
            from = to;
        }
        return { level, launch: way[0]!, waypoints, landing: way[way.length - 1]! };
    }
    return null;
}

/** The way of a route, from the spot it starts at, which the boat is taken to first when it is not already there. */
function withLaunch(bot: CompanionBot, route: Route): readonly Spot[] {
    const here = bot.entity.position;
    return Math.hypot(route.launch.x - here.x, route.launch.z - here.z) > 0.5 ? [route.launch, ...route.waypoints] : route.waypoints;
}

/** The one boat entity within reach that was not there a moment ago, or whichever is nearest. */
function boatsNear(bot: CompanionBot) {
    return Object.values(bot.entities)
        .filter(entity => boatPattern.test(entity.name ?? '') && entity.position.distanceTo(bot.entity.position) <= 6)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
}

/**
 * Set the boat in the pack down on the water, sit in it, row to the water nearest `goal`, step
 * out and take the boat back. True when it got there; on any failure the boat is left where it
 * is and the bot out of it, to swim or walk the rest.
 */
export async function sail(bot: CompanionBot, goal: Position): Promise<boolean> {
    let route = waterRoute(bot, goal);
    if (!route) return false;
    const gain = bot.entity.position.distanceTo(new Vec3(goal.x, bot.entity.position.y, goal.z)) - Math.hypot(route.landing.x - goal.x, route.landing.z - goal.z);
    if (gain < SAIL_FROM) return false;
    // No boat in the pack: one is made when the way saved is long enough to pay for it, and what it takes is at hand.
    if (!boatIn(bot)) {
        if (gain < BOAT_WORTH || !(await makeBoat(bot))) return false;
        // Making it (a table put down and taken back, logs felled) moved the bot: the water to set it on is looked for again from here.
        route = waterRoute(bot, goal);
        if (!route) return false;
    }
    const boat = boatIn(bot);
    if (!boat) return false;

    const known = new Set(boatsNear(bot).map(entity => entity.id));
    const held = await bricks.hold(bot, boat.name);
    if (!held.ok) return false;
    await bot.lookAt(new Vec3(route.launch.x, route.level + 0.9, route.launch.z), true);
    await bricks.useItem(bot, 'press', 250);
    let afloat: Entity | undefined;
    for (let waited = 0; waited < 1500 && !afloat; waited += 100) {
        await wait(100);
        afloat = boatsNear(bot).find(entity => !known.has(entity.id));
    }
    if (!afloat) return false;
    const seated = await bricks.useOnEntity(bot, null, afloat);
    for (let waited = 0; waited < 1500 && !bricks.boatOf(bot); waited += 100) await wait(100);
    if (!seated.ok && !bricks.boatOf(bot)) return false;

    let rowed = true;
    let next: Route | null = route;
    let detours = 0;
    // Rock the boat clipped: kept for the rest of the crossing, so that the next way round does not lead back to it.
    const clipped: Blocker[] = [];
    const around = () => [...creaturesAfloat(bot), ...clipped];
    for (let round = 0; round < ROUNDS && next && rowed; round++) {
        // From where the boat is to the spot the route starts at, then along it.
        let waypoints = withLaunch(bot, next);
        // A long line is rowed in legs, and a look is taken at what floats ahead before each: a creature
        // swims into the way as often as it was there to begin with.
        const queue: Spot[] = [];
        const refill = (from: Spot) => {
            queue.length = 0;
            let at = from;
            for (const waypoint of waypoints) {
                const length = Math.hypot(waypoint.x - at.x, waypoint.z - at.z);
                const legs = Math.max(1, Math.ceil(length / LEG));
                for (let leg = 1; leg <= legs; leg++) {
                    queue.push(leg === legs ? waypoint : { x: at.x + ((waypoint.x - at.x) * leg) / legs, z: at.z + ((waypoint.z - at.z) * leg) / legs });
                }
                at = waypoint;
            }
        };
        refill(bot.entity.position);
        while (queue.length > 0 && rowed) {
            const target = queue[0]!;
            const obstacles = detours < DETOURS ? around() : [];
            const blocking = onTheWay(obstacles, bot.entity.position, target);
            const detour = blocking ? waterRoute(bot, goal, obstacles) : null;
            if (detour) {
                detours++;
                next = detour;
                waypoints = withLaunch(bot, detour);
                refill(bot.entity.position);
                continue;
            }
            queue.shift();
            const result = await bricks.row(bot, target, queue.length === 0, undefined, queue[0]);
            if (result.ok) continue;
            // The boat felt something before it was seen (a creature come up behind a wave): round it, if there is a way.
            if (result.why === 'refused' && detours < DETOURS) {
                // Whatever it is, it is just ahead of the boat, on the line it was rowing: a lump there for the next route.
                const from = bot.entity.position;
                const length = Math.hypot(target.x - from.x, target.z - from.z) || 1;
                clipped.push({ x: from.x + ((target.x - from.x) / length) * 1.3, z: from.z + ((target.z - from.z) / length) * 1.3, reach: 1.3 });
            }
            const felt = result.why === 'refused' && detours < DETOURS ? waterRoute(bot, goal, around()) : null;
            if (!felt) {
                rowed = false;
                break;
            }
            detours++;
            next = felt;
            waypoints = withLaunch(bot, felt);
            refill(bot.entity.position);
        }
        // Not there yet, and more of the water in view from where the boat is: on, without getting out.
        const left = Math.hypot(next.landing.x - goal.x, next.landing.z - goal.z);
        if (!rowed || left < SAIL_FROM / 4) break;
        // What lies past the edge of the loaded world comes in as the boat nears it: a moment's wait, a few times, before giving up.
        next = null;
        for (let attempt = 0; attempt < LOOKS && !next; attempt++) {
            if (attempt > 0) await wait(LOOK_MS);
            const further = waterRoute(bot, goal, around());
            if (further && left - Math.hypot(further.landing.x - goal.x, further.landing.z - goal.z) >= WORTH_ROWING) next = further;
        }
    }
    // Out of the boat, from where it floats (the game puts the rider on the nearest shore).
    if (bricks.boatOf(bot)) {
        // Since 1.21.2 the way out of a boat is the sneak key, not jumping.
        bot.setControlState('sneak', true);
        for (let waited = 0; waited < 2000 && bricks.boatOf(bot); waited += 100) await wait(100);
        bot.setControlState('sneak', false);
    }
    // The boat back in the pack: blows till it breaks, then the item it drops.
    const left = bot.entities[afloat.id];
    if (left && !bot.interrupt_code) {
        // A blade, an axe or a pick breaks it sooner than a bare hand.
        const tool = ['_sword', '_axe', '_pickaxe', '_shovel'].flatMap(kind => bot.inventory.items().filter(stack => stack.name.endsWith(kind)))[0];
        if (tool) await bricks.hold(bot, tool.name);
        // A boat is broken by blows that follow each other closely: a bare hand too, a dozen times.
        for (let blow = 0; blow < BLOWS && bot.entities[afloat.id] && !bot.interrupt_code; blow++) {
            if (!(await bricks.attack(bot, left)).ok) break;
            await wait(BLOW_MS);
        }
        // The drop takes a moment to show, and floats a little way off.
        await wait(500);
        if (!boatIn(bot)) await bricks.pickUp(bot, 8);
    }
    return rowed;
}

/**
 * Before a long walk: flown on wings when the bot has them and the rockets (glide.ts); else in a cart along a line of rails that goes that way (rail.ts), or on the bot's own saddled horse when one is close by, over the ground as far as
 * it goes (ride.ts); then, where the way would swim a long stretch and a boat is in the pack, walk to
 * the shore, row across, and let the walk go on from the other side. Does nothing without a mount or
 * a boat, and nothing wrong when it cannot: the walk then goes on foot, or swims.
 */
export async function ferry(bot: CompanionBot, to: { readonly x: number; readonly y?: number; readonly z: number }, within: number): Promise<void> {
    // With wings and the rockets the way wants, flown: over land, water and the End's void alike. The walk goes on from where it landed.
    if ((await soar(bot, to, within)) && Math.hypot(bot.entity.position.x - to.x, bot.entity.position.z - to.z) < JOURNEY) return;
    // In the End, from the main island to the outer ones or back: through a gateway, a pearl thrown in.
    await throughGateway(bot, to);
    // The gateway leaves whoever comes through it on its top, high over the ground: down a stair of blocks first. The path-finder
    // drops a few blocks at most, and bridged on at that height to stand over the goal, twelve blocks up.
    if (onGateway(bot)) await stairDown(bot, new Vec3(to.x, bot.entity.position.y, to.z));
    // Out there, the gaps between islands are bridged: blocks first, dug out of the island underfoot.
    await stockBridge(bot, to);
    // A line of rails going that way, else the bot's own horse.
    if (!(await rideRails(bot, to))) await gallop(bot, to, within);
    for (let crossing = 0; crossing < MAX_CROSSINGS; crossing++) {
        if (bot.interrupt_code || !(boatIn(bot) || canMakeBoat(bot))) return;
        if (Math.hypot(bot.entity.position.x - to.x, bot.entity.position.z - to.z) < JOURNEY) return;
        const stretch = longSwim(bot, to, within);
        if (!stretch) return;
        const shore = new Vec3(stretch.entry.x, stretch.entry.y, stretch.entry.z);
        if (bot.entity.position.distanceTo(shore) > 2) {
            const walked = await bricks.goTo(bot, { cell: stretch.entry, within: 1 });
            if (!walked.ok) return;
        }
        const from = Math.hypot(bot.entity.position.x - to.x, bot.entity.position.z - to.z);
        const rowed = await sail(bot, stretch.exit);
        // A boat that was stopped halfway (a corner of rock it clipped) has still brought the bot nearer: from there, another go.
        if (!rowed && from - Math.hypot(bot.entity.position.x - to.x, bot.entity.position.z - to.z) < WORTH_ROWING * 2) return;
    }
}

/** A walk, rowing across the water on the way when there is a boat to row (see `ferry`). */
export async function walk(bot: CompanionBot, to: bricks.Destination, gait?: bricks.Gait): Promise<bricks.Done> {
    const target = 'cell' in to ? to.cell : 'column' in to ? to.column : 'entity' in to ? to.entity.position : null;
    if (target) await ferry(bot, target, 'within' in to ? (to.within ?? 0) : 0);
    if (bot.interrupt_code) return bricks.failed('interrupted');
    return bricks.goTo(bot, to, gait);
}

/** Planks in one boat, and what a log gives. */
const BOAT_PLANKS = 5;
const PLANKS_PER_LOG = 4;
/** How far from the bot logs are looked for, and how many are counted: two logs are more than a boat takes. */
const WOOD_REACH = 20;
const LOGS_COUNTED = 2;

const woodOf = (name: string) => /^(.+)_(planks|log)$/.exec(name)?.[1];
const stacksOf = (bot: CompanionBot, kind: 'planks' | 'log') => bot.inventory.items().filter(stack => stack.name.endsWith(`_${kind}`));

/** The logs standing within reach, by block, nearest first. */
function logsNear(bot: CompanionBot): Vec3[] {
    const ids = Object.values(bot.registry.blocksByName).filter(block => block.name.endsWith('_log') && !block.name.startsWith('stripped_')).map(block => block.id);
    return bot.findBlocks({ matching: ids, maxDistance: WOOD_REACH, count: LOGS_COUNTED });
}

/** What the wood on the bot, or standing near it, adds up to, in planks. */
function planksWithin(bot: CompanionBot): number {
    const carried = stacksOf(bot, 'planks').reduce((sum, stack) => sum + stack.count, 0) + PLANKS_PER_LOG * stacksOf(bot, 'log').reduce((sum, stack) => sum + stack.count, 0);
    return carried >= BOAT_PLANKS ? carried : carried + PLANKS_PER_LOG * logsNear(bot).length;
}

/** The boat the wood in the pack (or the first log in sight) makes: oak planks, an oak boat. */
export function boatItemFor(bot: CompanionBot): string | undefined {
    const tableCarried = bot.inventory.items().some(stack => stack.name === 'crafting_table');
    const tableId = bot.registry.blocksByName.crafting_table?.id;
    const tableNear = tableId !== undefined && bot.findBlock({ matching: tableId, maxDistance: 16 }) !== null;
    if (!tableCarried && !tableNear) return undefined;
    if (planksWithin(bot) < BOAT_PLANKS) return undefined;
    const wood = [...stacksOf(bot, 'planks'), ...stacksOf(bot, 'log')].map(stack => woodOf(stack.name)).find(Boolean) ?? woodOf(bot.blockAt(logsNear(bot)[0] ?? bot.entity.position)?.name ?? '');
    const boat = wood === 'bamboo' ? 'bamboo_raft' : `${wood}_boat`;
    return wood && bot.registry.itemsByName[boat] ? boat : undefined;
}

const canMakeBoat = (bot: CompanionBot) => boatItemFor(bot) !== undefined;

/**
 * Make the boat the wood allows, at the table carried or near: planks from the logs carried, or from
 * logs felled close by when the pack has too few. True when there is a boat in the pack after.
 */
async function makeBoat(bot: CompanionBot): Promise<boolean> {
    const name = boatItemFor(bot);
    if (!name) return false;
    const wood = name === 'bamboo_raft' ? 'bamboo' : name.replace(/_boat$/, '');
    const planks = () => stacksOf(bot, 'planks').reduce((sum, stack) => sum + stack.count, 0);
    if (planks() < BOAT_PLANKS) {
        // Logs near and none in the pack: felled first (the logs of the tree in sight, whatever its kind: planks are one wood).
        if (stacksOf(bot, 'log').length === 0) {
            const near = logsNear(bot).map(position => bot.blockAt(position)?.name).filter((log): log is string => log !== undefined);
            if (near.length === 0 || !(await skills.collectBlock(bot, [...new Set(near)], LOGS_COUNTED))) return false;
        }
        const log = stacksOf(bot, 'log')[0];
        const woodOfLog = log ? woodOf(log.name) : wood;
        if (!woodOfLog || !(await skills.craftRecipe(bot, `${woodOfLog}_planks`, Math.ceil((BOAT_PLANKS - planks()) / PLANKS_PER_LOG)))) return false;
    }
    const boat = stacksOf(bot, 'planks')[0] ? `${woodOf(stacksOf(bot, 'planks')[0]!.name)}_boat` : name;
    const crafted = await skills.craftRecipe(bot, bot.registry.itemsByName[boat] ? boat : name, 1);
    return crafted && boatIn(bot) !== undefined;
}

/** Where the way to `to` first swims at least `SAIL_FROM` blocks in deep water: the last step before it and the first after. */
function longSwim(bot: CompanionBot, to: { readonly x: number; readonly y?: number; readonly z: number }, within: number): { entry: Position; exit: Position } | null {
    const movements = new Movements(bot);
    movements.canDig = false;
    movements.allow1by1towers = false;
    movements.scafoldingBlocks = [];
    bot.pathfinder.setMovements(movements);
    const result = bot.pathfinder.getPathTo(movements, to.y === undefined ? new goals.GoalXZ(to.x, to.z) : new goals.GoalNear(to.x, to.y, to.z, Math.max(within, 1)), THINKING_MS);
    const path = result.path;
    const deep = (node: Position) => bot.blockAt(new Vec3(node.x, node.y, node.z))?.name === 'water' && bot.blockAt(new Vec3(node.x, node.y - 1, node.z))?.name === 'water';
    const goal = (before: Position): Position => ({ x: to.x, y: to.y ?? before.y, z: to.z });
    let swum = 0;
    let first = -1;
    for (let i = 0; i < path.length; i++) {
        if (!deep(path[i]!)) continue;
        let end = i;
        while (end + 1 < path.length && deep(path[end + 1]!)) end++;
        if (first < 0) first = i;
        swum += end - i + 1;
        // A path given up on halfway that ends in the water goes on swimming past its end: how far is for the route over the water to say.
        const goesOn = result.status !== 'success' && end === path.length - 1;
        if (end - i + 1 >= (goesOn ? 1 : SAIL_FROM)) {
            const before = path[Math.max(0, i - 1)]!;
            const after = path[end + 1] ?? goal(before);
            return { entry: { x: before.x, y: before.y, z: before.z }, exit: { x: after.x, y: after.y, z: after.z } };
        }
        i = end;
    }
    // A path given up on at the shore, with water lying ahead towards the goal: the water is the way.
    const last = path[path.length - 1];
    if (result.status !== 'success' && last && !deep(last)) {
        const length = Math.hypot(to.x - last.x, to.z - last.z);
        let wet = 0;
        for (let step = 1; step <= AHEAD && length > 0; step++) {
            const x = Math.floor(last.x + ((to.x - last.x) / length) * step);
            const z = Math.floor(last.z + ((to.z - last.z) / length) * step);
            for (let y = Math.floor(last.y); y >= Math.floor(last.y) - 3; y--) {
                const here = bot.blockAt(new Vec3(x, y, z))?.name;
                if (here === 'water') {
                    wet++;
                    break;
                }
                if (here !== 'air') break;
            }
        }
        if (wet >= AHEAD) return { entry: { x: last.x, y: last.y, z: last.z }, exit: goal(last) };
    }
    // Islands close together: short swims one after the other, as long as one stretch. The boat goes round them, to the goal.
    if (swum >= SAIL_FROM) {
        const before = path[Math.max(0, first - 1)]!;
        return { entry: { x: before.x, y: before.y, z: before.z }, exit: goal(before) };
    }
    return null;
}

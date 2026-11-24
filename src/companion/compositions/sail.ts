import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import pathfinder from 'mineflayer-pathfinder';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { Position } from '../types.ts';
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

type Cell = { readonly x: number; readonly z: number };

/** Where a boat can float: the cell and the eight around it are water, with room above, so that its width clears the shore. */
function clearWater(bot: CompanionBot, x: number, y: number, z: number, cache: Map<string, boolean>): boolean {
    const key = `${x},${z}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    let clear = true;
    for (let dx = -1; dx <= 1 && clear; dx++) {
        for (let dz = -1; dz <= 1 && clear; dz++) {
            const water = bot.blockAt(new Vec3(x + dx, y, z + dz));
            const above = bot.blockAt(new Vec3(x + dx, y + 1, z + dz));
            clear = water?.name === 'water' && above !== null && above.boundingBox !== 'block' && above.name !== 'water';
        }
    }
    cache.set(key, clear);
    return clear;
}

/** A line of water cells to row along, from one of the cells it can be launched from to the one that gets nearest the goal. */
export interface Route {
    readonly level: number;
    readonly launch: Cell;
    readonly waypoints: readonly Cell[];
    readonly landing: Cell;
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
export function waterRoute(bot: CompanionBot, goal: Cell): Route | null {
    const feet = bot.entity.position;
    for (const level of [Math.floor(feet.y) - 1, Math.floor(feet.y), Math.floor(feet.y) + 1, Math.floor(feet.y) - 2]) {
        // What is clear is clear at one height only.
        const cache = new Map<string, boolean>();
        const launches: Cell[] = [];
        for (let dx = -3; dx <= 3; dx++) {
            for (let dz = -3; dz <= 3; dz++) {
                const x = Math.floor(feet.x) + dx;
                const z = Math.floor(feet.z) + dz;
                if (Math.hypot(x + 0.5 - feet.x, z + 0.5 - feet.z) > LAUNCH_REACH) continue;
                if (clearWater(bot, x, level, z, cache)) launches.push({ x, z });
            }
        }
        if (launches.length === 0) continue;
        const index = (cell: Cell) => `${cell.x},${cell.z}`;
        const cells = new Map<string, Cell>();
        const parent = new Map<string, string | null>();
        const far = (cell: Cell) => Math.hypot(cell.x + 0.5 - goal.x, cell.z + 0.5 - goal.z);
        const heap = new Heap();
        const order: Cell[] = [];
        const toHeap = (cell: Cell, from: string | null) => {
            const id = index(cell);
            if (parent.has(id)) return;
            parent.set(id, from);
            cells.set(id, cell);
            order.push(cell);
            heap.push(order.length - 1, far(cell));
        };
        for (const launch of launches) toHeap(launch, null);
        const start = launches.reduce((best, cell) => (far(cell) < far(best) ? cell : best));
        const reach = far(start) + DETOUR;
        let best: Cell = start;
        let looked = 0;
        while (heap.size > 0 && looked++ < MAX_CELLS) {
            const at = order[heap.pop()]!;
            if (far(at) < far(best)) best = at;
            if (far(at) < 2) break;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const next = { x: at.x + dx, z: at.z + dz };
                if (far(next) > reach || parent.has(index(next))) continue;
                if (clearWater(bot, next.x, level, next.z, cache)) toHeap(next, index(at));
            }
        }
        // Back from the cell nearest the goal to where the boat is set down.
        const way: Cell[] = [];
        for (let id: string | null = index(best); id !== null; id = parent.get(id) ?? null) {
            const cell = cells.get(id);
            if (!cell) break;
            way.unshift(cell);
        }
        const centre = (cell: Cell): Cell => ({ x: cell.x + 0.5, z: cell.z + 0.5 });
        const straight = (from: Cell, to: Cell): boolean => {
            const length = Math.hypot(to.x - from.x, to.z - from.z);
            for (let step = 0; step <= length * 2; step++) {
                const t = length === 0 ? 0 : step / (length * 2);
                if (!clearWater(bot, Math.floor(from.x + (to.x - from.x) * t), level, Math.floor(from.z + (to.z - from.z) * t), cache)) return false;
            }
            return true;
        };
        const waypoints: Cell[] = [];
        let from = 0;
        while (from < way.length - 1) {
            let to = way.length - 1;
            while (to > from + 1 && !straight(centre(way[from]!), centre(way[to]!))) to--;
            waypoints.push(centre(way[to]!));
            from = to;
        }
        return { level, launch: way[0]!, waypoints, landing: way[way.length - 1]! };
    }
    return null;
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
    const route = waterRoute(bot, goal);
    if (!route) return false;
    const gain = bot.entity.position.distanceTo(new Vec3(goal.x, bot.entity.position.y, goal.z)) - Math.hypot(route.landing.x + 0.5 - goal.x, route.landing.z + 0.5 - goal.z);
    if (gain < SAIL_FROM) return false;
    // No boat in the pack: one is made when the way saved is long enough to pay for it, and what it takes is at hand.
    if (!boatIn(bot) && (gain < BOAT_WORTH || !(await makeBoat(bot)))) return false;
    const boat = boatIn(bot);
    if (!boat) return false;

    const known = new Set(boatsNear(bot).map(entity => entity.id));
    const held = await bricks.hold(bot, boat.name);
    if (!held.ok) return false;
    await bot.lookAt(new Vec3(route.launch.x + 0.5, route.level + 0.9, route.launch.z + 0.5), true);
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
    for (let round = 0; round < ROUNDS && next && rowed; round++) {
        for (const [index, waypoint] of next.waypoints.entries()) {
            if (!(await bricks.row(bot, waypoint, index === next.waypoints.length - 1)).ok) {
                rowed = false;
                break;
            }
        }
        // Not there yet, and more of the water in view from where the boat is: on, without getting out.
        const left = Math.hypot(next.landing.x + 0.5 - goal.x, next.landing.z + 0.5 - goal.z);
        if (!rowed || left < SAIL_FROM / 4) break;
        // What lies past the edge of the loaded world comes in as the boat nears it: a moment's wait, a few times, before giving up.
        next = null;
        for (let attempt = 0; attempt < LOOKS && !next; attempt++) {
            if (attempt > 0) await wait(LOOK_MS);
            const further = waterRoute(bot, goal);
            if (further && left - Math.hypot(further.landing.x + 0.5 - goal.x, further.landing.z + 0.5 - goal.z) >= WORTH_ROWING) next = further;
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
 * Before a long walk: where the way would swim a long stretch and a boat is in the pack, walk to
 * the shore, row across, and let the walk go on from the other side. Does nothing without a boat,
 * and nothing wrong when it cannot: the walk then swims.
 */
export async function ferry(bot: CompanionBot, to: { readonly x: number; readonly y?: number; readonly z: number }, within: number): Promise<void> {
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
    if (target) await ferry(bot, target, 'within' in to ? to.within : 0);
    if (bot.interrupt_code) return bricks.failed('interrupted');
    return bricks.goTo(bot, to, gait);
}

/** The boat a pack holds the planks for, when a crafting table is carried or stands near. */
function boatItemFor(bot: CompanionBot): string | undefined {
    const tableCarried = bot.inventory.items().some(stack => stack.name === 'crafting_table');
    const tableId = bot.registry.blocksByName.crafting_table?.id;
    const tableNear = tableId !== undefined && bot.findBlock({ matching: tableId, maxDistance: 16 }) !== null;
    if (!tableCarried && !tableNear) return undefined;
    return Object.keys(bot.registry.itemsByName).find(name => boatPattern.test(name) && !name.includes('chest') && bot.recipesFor(bot.registry.itemsByName[name]!.id, null, 1, true).length > 0);
}

const canMakeBoat = (bot: CompanionBot) => boatItemFor(bot) !== undefined;

/** Craft the boat the pack allows, at the table carried or near. True when there is one in the pack after. */
async function makeBoat(bot: CompanionBot): Promise<boolean> {
    const name = boatItemFor(bot);
    if (!name) return false;
    const crafted = await skills.craftRecipe(bot, name, 1);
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

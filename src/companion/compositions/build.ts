import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import type { PlannedCell } from '../shapes.ts';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, NEIGHBOURS, held, isLiquid, torchWall } from './shared.ts';
import { isDiggable } from './dig.ts';
import { FALLS } from '../bricks/rules.ts';
import { climbDown, climbTo, SCAFFOLD, scaffoldCarried, towerUp } from './pillar.ts';
import { bridgeAnchor, bridgeBack, bridgeTo, creep } from './skyway.ts';

// ---- build -----------------------------------------------------------------------

/** True when the cell holds the block that carries the bot. */
function standsOn(bot: CompanionBot, cell: Position): boolean {
    const { x, y, z } = bot.entity.position;
    if (!bot.entity.onGround) return false;
    // The block under its middle, or the last one under its edge: the bot on the end of a block of its bridge, its middle over the
    // one dug before, dug that one too and fell.
    return (Math.floor(x) === cell.x && Math.floor(z) === cell.z && Math.floor(y - 0.01) === cell.y) || bricks.lastCarrier(bot, new Vec3Class(cell.x, cell.y, cell.z));
}

/** What a cell holds, as far as standing in it goes. */
type CellView = (cell: Position) => { readonly name: string; readonly boundingBox: string } | null;

/**
 * Where to stand instead of the cell at `feet`: beside it, on ground that is not about to be dug
 * first. A step up or down will do when there is none level: at the bottom of a stairway, the
 * way aside is the last step, a block higher. Empty when there is nowhere to go.
 */
export function spotsAside(at: CellView, feet: Position, toDig: ReadonlySet<string>): Position[] {
    const open = (cell: Position) => {
        const block = at(cell);
        return block !== null && block.boundingBox === 'empty' && block.name !== 'water' && block.name !== 'lava';
    };
    // A step up needs room for the jump above the head.
    const rises = [0, ...(open({ ...feet, y: feet.y + 2 }) ? [1] : []), -1];
    const spots = rises
        .flatMap(dy => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([dx, dz]) => ({ x: feet.x + dx!, y: feet.y + dy, z: feet.z + dz! })))
        // Diagonally, a step up or down would be a jump past a corner: only straight ones.
        .filter(spot => spot.y === feet.y || spot.x === feet.x || spot.z === feet.z)
        // Water to the knees is stood in, as a player wades into the pool round its block: the head stays out of it.
        .filter(spot => at({ ...spot, y: spot.y - 1 })?.boundingBox === 'block' && (open(spot) || at(spot)?.name === 'water') && open({ ...spot, y: spot.y + 1 }));
    const lasting = spots.filter(spot => !toDig.has(`${spot.x},${spot.y - 1},${spot.z}`));
    return [...lasting, ...spots.filter(spot => !lasting.includes(spot))];
}

/** What a cell holds, for a column climbed beside a cell: whether it is open, and whether it is a whole block one towers up from. */
type ClimbView = (cell: Position) => { readonly open: boolean; readonly whole: boolean } | null;

/** Open cells under the block stood on past which it is no ground but a perch: a fall from there hurts. */
const MAX_DROP_UNDER = 3;

/** The eyes over the feet, from where a block is reached. */
const EYES = 1.62;

/**
 * Whether the bot reaches `cell` from where it stands: its eyes to the middle of the cell, as every check of a build measures it.
 * A column chosen by one measure and checked by another (the feet to the corner) was turned down from its top though it reached.
 */
function reaches(bot: CompanionBot, cell: Position): boolean {
    return bot.entity.position.offset(0, EYES, 0).distanceTo(new Vec3Class(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5)) <= PLACE_REACH;
}

/**
 * A bridge of its own over a drop that no column of its own holds, taken up as a player takes theirs: walked to from the floor it
 * was laid off (without putting down or breaking anything on the way), then stepped onto crouched and taken up back to that floor.
 * True once back there.
 */
async function takeUpBridge(bot: CompanionBot, cell: Vec3Class): Promise<boolean> {
    const ours = (at: Vec3Class) => bricks.ownBlocksOf(bot).has(`${at.x},${at.y},${at.z}`) && SCAFFOLD.includes(bot.blockAt(at)?.name ?? '');
    const empty = (at: Vec3Class) => bot.blockAt(at)?.boundingBox === 'empty';
    const floor = (at: Vec3Class) => bot.blockAt(at)?.boundingBox === 'block' && empty(at.offset(0, 1, 0)) && empty(at.offset(0, 2, 0));
    const anchor = bridgeAnchor(cell, ours, floor, bot.entity.position.floored());
    if (!anchor) return false;
    await bricks.goTo(bot, { cell: anchor.offset(0, 1, 0), within: 0 }, bricks.LIGHT_FOOTED);
    const { x, y, z } = bot.entity.position;
    if (Math.floor(x) !== anchor.x || Math.floor(z) !== anchor.z || Math.floor(y - 0.01) !== anchor.y || bot.interrupt_code) return false;
    // Each block broken from the one beside it, a floor over the drop within a step of the feet: what the rule `chasm` refuses,
    // and let through for its own bridge as for its own column.
    return bricks.permitted(bot, bricks.DESCENT, () => bridgeBack(bot, anchor.offset(0, 1, 0), ours));
}

/**
 * Whether every cell round the feet (`feet`, the cell over the floor) has a floor under it or a block in it: a platform, where a
 * step any way lands on something, rather than a row a block wide, with a drop either side.
 */
export function floorAllRound(box: (at: Position) => string | null, feet: Position): boolean {
    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            if (dx === 0 && dz === 0) continue;
            const at = { x: feet.x + dx, y: feet.y, z: feet.z + dz };
            if (box({ ...at, y: at.y - 1 }) !== 'block' && box(at) !== 'block') return false;
        }
    }
    return true;
}

/** Whether a block has a drop under it that hurts: more open cells than `MAX_DROP_UNDER` straight down. */
function overDropOf(bot: CompanionBot, cell: Position): boolean {
    for (let under = 1; under <= MAX_DROP_UNDER + 1; under++) {
        if (bot.blockAt(new Vec3Class(cell.x, cell.y - under, cell.z))?.boundingBox !== 'empty') return false;
    }
    return true;
}

/** How far round a cell too high to reach a column is looked for, and how far down its foot. */
const CLIMB_AROUND = 4;
const CLIMB_DEPTH = 64;
/** What a foot on a ledge counts as further off than it is. */
const LEDGE = 10;
/** The feet this far under a cell put up from a column: the eyes level with it, the arm over it. */
const CLIMB_UNDER = 2;

/**
 * The columns to climb to put down `cell`, too high to reach from the ground: beside it, open from a whole block (a slab is no foot:
 * a jump from it does not lift the feet out of the cell above) up to the head on top, through no cell the build still has to fill
 * (`planned`), and within `reach` of the cell from the top. The one the bot stands on first, then the nearest the cell.
 */
export function climbColumns(at: ClimbView, cell: Position, from: Position, planned: ReadonlySet<string>, reach: number): { readonly x: number; readonly z: number; readonly ground: number; readonly feet: number }[] {
    const feet = cell.y - CLIMB_UNDER;
    const found: { x: number; z: number; ground: number; feet: number; far: number }[] = [];
    for (let dx = -CLIMB_AROUND; dx <= CLIMB_AROUND; dx++) {
        for (let dz = -CLIMB_AROUND; dz <= CLIMB_AROUND; dz++) {
            if (dx === 0 && dz === 0) continue;
            const x = cell.x + dx;
            const z = cell.z + dz;
            if (Math.hypot(dx, feet + EYES - (cell.y + 0.5), dz) > reach) continue;
            let ground: number | null = null;
            for (let y = feet + 1; y > feet - CLIMB_DEPTH; y--) {
                const held = at({ x, y, z });
                if (held === null) break;
                if (held.open) continue;
                ground = held.whole ? y + 1 : null;
                break;
            }
            if (ground === null || ground > feet) continue;
            let clear = true;
            for (let y = ground; y <= feet + 1 && clear; y++) clear = !planned.has(`${x},${y},${z}`);
            if (!clear) continue;
            const mine = Math.floor(from.x) === x && Math.floor(from.z) === z && Math.floor(from.y) >= ground;
            // A foot on a ledge, a drop beside it (the top of a wall a block thick), comes after the others: climbed onto, the bot
            // stepped off it into the pit of an enderman farm, and could not get out.
            const ledge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([sx, sz]) => at({ x: x + sx!, y: ground - 1, z: z + sz! })?.open && at({ x: x + sx!, y: ground - 2, z: z + sz! })?.open);
            found.push({ x, z, ground, feet, far: mine ? -1 : Math.hypot(dx, dz) + (ledge ? LEDGE : 0) });
        }
    }
    return found.sort((a, b) => a.far - b.far).map(({ x, z, ground, feet }) => ({ x, z, ground, feet }));
}

/**
 * Up a column of scaffolding beside a cell too high to reach, as a player builds a tower: from the ground beside it, or on from the
 * top of the column the bot already stands on. Whether the bot stands within reach of the cell.
 */
async function climbFor(bot: CompanionBot, cell: Position, planned: ReadonlySet<string>): Promise<boolean> {
    const view: ClimbView = at => {
        const block = bot.blockAt(new Vec3Class(at.x, at.y, at.z));
        if (!block) return null;
        const shapes = (block as unknown as { shapes?: number[][] }).shapes ?? [];
        const whole = shapes.length === 1 && shapes[0]!.join() === '0,0,0,1,1,1';
        return { open: block.boundingBox === 'empty' && !isLiquid(block), whole };
    };
    // Up a column of its own already, high enough: along a bridge laid at that height to a spot within reach of the cell, as a
    // player does, rather than down and up another column for every few blocks of a row.
    if (await bridgeFor(bot, cell, planned)) return true;
    const columns = climbColumns(view, cell, bot.entity.position, planned, PLACE_REACH);
    // A foot that cannot be walked to (a block left in the air) is passed over for the next column: one such, left by an earlier
    // try, held the tower of an enderman farm up.
    for (const column of columns) {
        if (bot.interrupt_code) return false;
        const here = bot.entity.position.floored();
        const on = here.x === column.x && here.z === column.z && here.y >= column.ground;
        const needed = column.feet - (on ? here.y : column.ground);
        if (scaffoldCarried(bot) < needed) {
            skills.log(bot, `Out of ${SCAFFOLD.join(' or ')} to climb ${needed} blocks to x:${cell.x} y:${cell.y} z:${cell.z}.`);
            return false;
        }
        if (on) await towerUp(bot, needed);
        else {
            // Up another column of its own: down it first. Walked from its top to the next one, the bot went along the rows of an
            // enderman farm, forty blocks up, and fell off.
            await climbDown(bot);
            await climbTo(bot, { x: column.x, y: column.feet, z: column.z }, column.ground);
        }
        if (reaches(bot, cell)) return true;
    }
    skills.log(bot, `Nowhere beside x:${cell.x} y:${cell.y} z:${cell.z} to put up a column and reach it from.`);
    return false;
}

/** How far a bridge from the top of a column goes at most, in steps. */
const BRIDGE_STEPS = 16;

/**
 * Where to stand, level with the feet, to reach `cell`, and the way there along one axis then the other: through open cells only,
 * none the build still has to fill, over nothing it has to fill either. The nearest first.
 */
export function bridgeSpots(open: (cell: Position) => boolean, whole: (cell: Position) => boolean, from: Position, cell: Position, planned: ReadonlySet<string>, reach: number): Position[] {
    const feet = { x: Math.floor(from.x), y: Math.floor(from.y), z: Math.floor(from.z) };
    // Under each step a block to lay, or one to stand on whole: an open trapdoor is neither.
    const free = (x: number, z: number) =>
        [0, 1].every(up => open({ x, y: feet.y + up, z }) && !planned.has(`${x},${feet.y + up},${z}`)) &&
        !planned.has(`${x},${feet.y - 1},${z}`) &&
        (open({ x, y: feet.y - 1, z }) || whole({ x, y: feet.y - 1, z }));
    const spots: { spot: Position; steps: number }[] = [];
    for (let dx = -BRIDGE_STEPS; dx <= BRIDGE_STEPS; dx++) {
        for (let dz = -BRIDGE_STEPS; dz <= BRIDGE_STEPS; dz++) {
            const steps = Math.abs(dx) + Math.abs(dz);
            if (steps === 0 || steps > BRIDGE_STEPS) continue;
            const spot = { x: feet.x + dx, y: feet.y, z: feet.z + dz };
            if (Math.hypot(spot.x - cell.x, spot.y + EYES - (cell.y + 0.5), spot.z - cell.z) > reach) continue;
            // The way: along x, then along z, as `bridgeTo` lays it.
            let clear = true;
            for (let x = feet.x; clear && x !== spot.x; ) {
                x += Math.sign(dx);
                clear = free(x, feet.z);
            }
            for (let z = feet.z; clear && z !== spot.z; ) {
                z += Math.sign(dz);
                clear = free(spot.x, z);
            }
            if (clear) spots.push({ spot, steps });
        }
    }
    return spots.sort((a, b) => a.steps - b.steps).map(({ spot }) => spot);
}

/** On top of a column of its own, a bridge laid at that height to a spot within reach of `cell`. Whether the bot got there. */
async function bridgeFor(bot: CompanionBot, cell: Position, planned: ReadonlySet<string>): Promise<boolean> {
    const feet = bot.entity.position.floored();
    const under = `${feet.x},${feet.y - 1},${feet.z}`;
    if (!bricks.ownBlocksOf(bot).has(under) || !SCAFFOLD.includes(bot.blockAt(feet.offset(0, -1, 0))?.name ?? '')) return false;
    const open = (at: Position) => {
        const block = bot.blockAt(new Vec3Class(at.x, at.y, at.z));
        return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
    };
    const whole = (at: Position) => {
        const shapes = (bot.blockAt(new Vec3Class(at.x, at.y, at.z)) as unknown as { shapes?: number[][] } | null)?.shapes ?? [];
        return shapes.length === 1 && shapes[0]!.join() === '0,0,0,1,1,1';
    };
    const [spot] = bridgeSpots(open, whole, bot.entity.position, cell, planned, PLACE_REACH);
    if (!spot) return false;
    const steps = Math.abs(spot.x - feet.x) + Math.abs(spot.z - feet.z);
    if (scaffoldCarried(bot) < steps) return false;
    await bridgeTo(bot, new Vec3Class(spot.x + 0.5, spot.y, spot.z + 0.5), 0.3);
    return reaches(bot, cell);
}

/** Step off the block the bot stands on (see `spotsAside`). False when there is nowhere to go. */
/**
 * What the place brick is told of a cell: the block and its state when it is put down with an item of another name or in
 * a state, else the way it faces. Told only "west" and handed a redstone torch, the brick knew of no way a torch faces and
 * stood it on the floor, where the plan had it on a wall.
 */
export function shapeOf(cell: PlannedCell): PlannedCell['facing'] | { readonly block: string; readonly state: Readonly<Record<string, string>> } {
    if (!cell.state && (cell.with === undefined || cell.with === cell.block)) return cell.facing;
    return { block: cell.block, state: { ...(cell.facing ? { facing: cell.facing } : {}), ...cell.state } };
}

/**
 * The state a planned cell is to stand in, the way it faces among it; undefined when the plan says nothing of it. A piston the
 * plan turned east, standing west, was taken as it should stand, for only its state was looked at: a look over the farm found it
 * and the build left it so.
 */
export function wantedState(cell: PlannedCell): Readonly<Record<string, string>> | undefined {
    if (!cell.state && !cell.facing) return undefined;
    return { ...(cell.facing && !cell.state?.facing ? { facing: cell.facing } : {}), ...cell.state };
}

/** How far from the feet a block is put down without a walk first, as Mindcraft's placing measures it. */
const PLACE_REACH = 4.5;

/** How far from a block under the feet a walk out of the way may end: within a hand's reach of it still. */
const OUT_OF_THE_WAY = 4;

/** Along what is open already: no block broken nor put down, water swum across. */
const BY_THE_WAYS: bricks.Gait = { dig: false, build: false, swim: true };

/** Out of a hole without breaking what stands round it (the walls of a farm): up on blocks put down, taken back after. */
const CLIMBING: bricks.Gait = { dig: false, build: true, swim: true };

async function stepOff(bot: CompanionBot, toDig: ReadonlySet<string>): Promise<boolean> {
    const { x, y, z } = bot.entity.position;
    const feet = { x: Math.floor(x), y: Math.floor(y + 0.01), z: Math.floor(z) };
    const spots = spotsAside(cell => bot.blockAt(new Vec3Class(cell.x, cell.y, cell.z)), feet, toDig);
    // Without breaking anything first; then through what is in the way: off a pillar under a tree,
    // the step down passes through its leaves.
    for (const gait of [bricks.LIGHT_FOOTED, bricks.DETERMINED]) {
        for (const spot of spots) {
            await bricks.goTo(bot, { cell: spot, within: 0 }, gait);
            const now = bot.entity.position;
            if (Math.floor(now.x) !== feet.x || Math.floor(now.z) !== feet.z) return true;
            if (bot.interrupt_code) return false;
        }
    }
    // Nothing beside it to step to (the bottom of a shaft one block wide, where a walk to the block under it ended): out by
    // any way, to where that block is still in reach. Stopped there, the farm's hopper under its pit was never put down.
    const under = { x: feet.x, y: feet.y - 1, z: feet.z };
    await bricks.goTo(bot, { beside: under, within: OUT_OF_THE_WAY }, CLIMBING);
    const now = bot.entity.position;
    return Math.floor(now.x) !== feet.x || Math.floor(now.z) !== feet.z;
}

/**
 * Set by clicks what is wrong with a block standing in its cell, when clicks set all of it (a repeater's delay, a
 * comparator's mode, a lever thrown, a door shut). False when something else is wrong, or the clicks did not do it.
 */
async function clickInto(bot: CompanionBot, cell: PlannedCell, state: Readonly<Record<string, string>>): Promise<boolean> {
    const position = new Vec3Class(cell.x, cell.y, cell.z);
    const has = () => bot.blockAt(position)?.getProperties() ?? {};
    const clicks = Object.entries(bricks.settable(state, cell.block)).map(([key, value]) => [key, String(has()[key]) === value ? 0 : bricks.clicksTo(cell.block, key, String(has()[key]), value)] as const);
    if (clicks.some(([, count]) => count === null)) return false;
    for (const [key, count] of clicks) {
        if (count === 0) continue;
        await bricks.goTo(bot, { cell, within: 3 });
        for (let click = 0; click < count!; click++) {
            if (!(await bricks.activateBlock(bot, cell)).ok) return false;
            await bricks.wait(bot, 150);
        }
        if (String(has()[key]) !== state[key]) return false;
    }
    return bricks.unlike(state, has(), cell.block).length === 0;
}

/** How long a falling block takes to land in the cell under it, and how many to dig out in a row. */
const SETTLE_MS = 600;
/** How long running water is given to dry before a cell beside it is dug. */
const DRYING_MS = 3000;
const MAX_REFILLS = 8;

function fallsInto(bot: CompanionBot, position: Vec3Class): boolean {
    const above = bot.blockAt(position.offset(0, 1, 0));
    return above !== null && FALLS.test(above.name);
}

/**
 * Its own blocks standing as a build begins. A cell of its own another hand emptied is no block standing: a walk that put one there
 * again had it counted as there before, and a bridge forty blocks up an enderman farm was left standing. A cell out of the loaded
 * world (no name) is taken at its word.
 */
export function standingOwn(own: Iterable<string>, nameAt: (at: Position) => string | null): Set<string> {
    return new Set([...own].filter(key => {
        const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
        const name = nameAt({ x, y, z });
        return name === null || !/(^|_)air$/.test(name);
    }));
}

/**
 * Carry out planned cells in the given order: dig those marked air, place the others. While it runs, the walks between
 * cells leave what stands whole (the rule `work`). What a walk put down to climb on, outside the cells, is pushed into
 * `props`: the engine takes it down once the build stands, with its own props. The rock of the `site` a walk had to dig
 * through goes into `breaches`, for the engine to shut.
 */
export async function build(
    bot: CompanionBot,
    cells: readonly PlannedCell[],
    props?: Position[],
    space?: ReadonlySet<string>,
    site?: { readonly min: Position; readonly max: Position },
    breaches?: (Position & { readonly block: string })[],
): Promise<FailureCode | undefined> {
    const before = standingOwn(bricks.ownBlocksOf(bot), at => bot.blockAt(new Vec3Class(at.x, at.y, at.z))?.name ?? null);
    const breachedBefore = new Set(bricks.breachesOf(bot).keys());
    const inCells = new Set(cells.map(cell => `${cell.x},${cell.y},${cell.z}`));
    bricks.building(bot, cells, site);
    try {
        return await lay(bot, cells, space);
    } finally {
        bricks.building(bot, null);
        for (const key of bricks.ownBlocksOf(bot)) {
            if (before.has(key) || inCells.has(key)) continue;
            const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
            const block = bot.blockAt(new Vec3Class(x, y, z));
            if (block && block.name !== 'air' && block.boundingBox === 'block') props?.push({ x, y, z });
        }
        // The rock of the site its walks dug through, still open: the engine shuts it once the build stands.
        for (const [key, was] of bricks.breachesOf(bot)) {
            if (breachedBefore.has(key)) continue;
            bricks.breachesOf(bot).delete(key);
            const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
            if (bot.blockAt(new Vec3Class(x, y, z))?.boundingBox === 'empty') breaches?.push({ x, y, z, block: was });
        }
    }
}

/**
 * The liquid beside a cell to dig that would flow somewhere new, if any. Water already in the space being left open flows
 * only into more of that space: no flood. A farm asked for again stopped at digging its pit's mouth wider beside the pit's
 * own water, and at a step its walk had put down in it. Lava is never let in.
 */
export function floodingFrom(cell: Position, liquid: (at: Position) => string | null, open: ReadonlySet<string>): Position | undefined {
    return NEIGHBOURS.map(([dx, dy, dz]) => ({ x: cell.x + dx, y: cell.y + dy, z: cell.z + dz })).find(around => {
        const what = liquid(around);
        return what !== null && !(what === 'water' && open.has(`${around.x},${around.y},${around.z}`));
    });
}

const DROP_SETTLE_MS = 400;
const DROP_RANGE = 5;

/** What shuts a hole a walk dug, when the block that stood there is not carried. */
const FILLERS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'stone', 'deepslate', 'netherrack'];

/**
 * The floor under a cell, when a walk dug it away and the build does not want it open: put back before the cell, as a player
 * patches the hole before laying on it. A walk to the far end of a farm's circuit dug the floor under two of its wires, and
 * they did not take: dust wants a floor, and the hole was only to be shut once the build stood.
 */
async function refloor(bot: CompanionBot, cell: Position, toDig: ReadonlySet<string>): Promise<void> {
    const under = { x: cell.x, y: cell.y - 1, z: cell.z };
    const key = `${under.x},${under.y},${under.z}`;
    const was = bricks.breachesOf(bot).get(key);
    if (was === undefined || toDig.has(key) || bot.blockAt(new Vec3Class(under.x, under.y, under.z))?.boundingBox === 'block') return;
    const carried = (item: string) => bot.inventory.items().some(stack => stack.name === item);
    const item = carried(was) ? was : FILLERS.find(carried);
    if (!item) return;
    try {
        if (await skills.placeBlock(bot, item, under.x, under.y, under.z, 'bottom')) bricks.breachesOf(bot).delete(key);
    } catch {
        // Left open: the cell is tried as it is, and the hole shut once the build stands.
    }
}

async function lay(bot: CompanionBot, cells: readonly PlannedCell[], space?: ReadonlySet<string>): Promise<FailureCode | undefined> {
    bricks.trace(bot, { type: 'laying', dimension: bot.game.dimension.replace(/^minecraft:/, ''), cells: cells.map(cell => `${cell.x},${cell.y},${cell.z} ${cell.block}`) });
    let dug = 0;
    let placed = 0;
    const toDig = new Set(cells.filter(cell => cell.block === 'air').map(cell => `${cell.x},${cell.y},${cell.z}`));
    const open = space ? new Set([...toDig, ...space]) : toDig;
    // The walk up to a cell does not end on one the build still has to dig or put down: at the bottom of a farm's pit one
    // block wide, standing on the hopper still to be put under it, there was no stepping aside and the build stopped.
    const ahead = (index: number, near: Position): Position[] =>
        cells.slice(index + 1).filter(other => Math.abs(other.x - near.x) <= 4 && Math.abs(other.y - near.y) <= 4 && Math.abs(other.z - near.z) <= 4 && bot.blockAt(new Vec3Class(other.x, other.y, other.z))?.name !== other.block);
    // By the ways there are first, as a player walks round by the stairs before cutting a new way: the walks of a farm's water
    // dug up from its circuit to the room of its spawner, under the room's floor, and were left there, where the gate was open.
    const reach = async (index: number, cell: Position) => {
        const target = { cell, within: 3, notOn: [cell, ...ahead(index, cell)] };
        const onFoot = await bricks.goTo(bot, target, BY_THE_WAYS);
        return onFoot.ok || bot.interrupt_code ? onFoot : bricks.goTo(bot, target);
    };
    // Too high to reach from the ground, a cell is put down from a column climbed beside it: the walk that does anything to get
    // there bridged out over the void beside an enderman farm's tower, and fell.
    // The ground the bot walks on: under its feet, or the foot of the column of its own it stands on. A cell well above it is put
    // down from a column. Measured from the cells left to put down, a pillar half up was taken for low, and walked at.
    const overDrop = (cell: Position) => overDropOf(bot, cell);
    const walkedOn = (): number => {
        const { x, y, z } = bot.entity.position.floored();
        let ground = y;
        const own = bricks.ownBlocksOf(bot);
        while (own.has(`${x},${ground - 1},${z}`) && SCAFFOLD.includes(bot.blockAt(new Vec3Class(x, ground - 1, z))?.name ?? '')) ground--;
        // On a bridge of its own, over a drop: no ground here, and nothing is low. Taken for the ground, the bridge made the string
        // of an enderman farm's rows low, walked to, and the bot fell into a pit.
        if (ground < y && bot.blockAt(new Vec3Class(x, ground - 1, z))?.boundingBox !== 'block') return Number.NEGATIVE_INFINITY;
        // On a block with a long drop under it (the row of an enderman farm, forty blocks up): no ground either. Taken for ground,
        // the row was walked along to put the dust on its pistons, the bot's feet in the string set them off, and they pushed it
        // into the pit as they would an enderman.
        let under = 1;
        while (under <= MAX_DROP_UNDER && bot.blockAt(new Vec3Class(x, ground - 1 - under, z))?.boundingBox === 'empty') under++;
        // A floor wide all round is ground all the same, over the void as well: the corridor of an enderman farm, laid out in the
        // sky. Taken for a row, its walls were out of reach from it, and the build stopped.
        if (under > MAX_DROP_UNDER && !floorAllRound(at => bot.blockAt(new Vec3Class(at.x, at.y, at.z))?.boundingBox ?? null, { x, y: ground, z })) return Number.NEGATIVE_INFINITY;
        return ground;
    };
    const approach = async (index: number, cell: Position): Promise<boolean> => {
        if (reaches(bot, cell)) return true;
        // Low is low over the ground, not under the bot: level with a bot up a column, a cell high over the ground is still reached
        // from a column of its own, never by a walk along what stands up there (the rows of an enderman farm, forty blocks up: the
        // bot fell off them). A floor laid out over the void is low, and walked out on as it is laid.
        // What is under the feet is laid from where the bot stands, a floor out over the void as well.
        if (cell.y < Math.floor(bot.entity.position.y) || cell.y - walkedOn() <= CLIMB_UNDER + 1) {
            // Up a column of its own over the ground, the cell further down: down the column first. No walk finds a way off it, and
            // the ladder of an enderman farm was walked to from the top of one, fourteen seconds a rung, for nothing.
            const ground = walkedOn();
            if (ground !== Number.NEGATIVE_INFINITY && Math.floor(bot.entity.position.y) > ground + 1 && cell.y < Math.floor(bot.entity.position.y) - 1) {
                await climbDown(bot);
                if (reaches(bot, cell)) return true;
            }
            await reach(index, cell);
            return true;
        }
        const planned = new Set(cells.slice(index).filter(other => bot.blockAt(new Vec3Class(other.x, other.y, other.z))?.name !== other.block).map(other => `${other.x},${other.y},${other.z}`));
        return climbFor(bot, cell, planned);
    };
    // Too high and no column to reach it from: the build stops there and says so. Left to Mindcraft's placing, the walk it tried put
    // a block down at the foot of the tower and broke it again, for minutes.
    // Cut short (the engine took the bot away to eat, halfway up a column), the build is not out of reach: it ends as interrupted,
    // and is taken up again. Told unreachable, it was dropped, and the bot left up its column.
    const outOfReach = (cell: Position): 'unreachable' | undefined => {
        if (bot.interrupt_code) return undefined;
        skills.log(bot, `Could not get within reach of x:${cell.x} y:${cell.y} z:${cell.z}.`);
        return 'unreachable';
    };
    for (const [index, cell] of cells.entries()) {
        if (bot.interrupt_code) break;
        const position = new Vec3Class(cell.x, cell.y, cell.z);
        const present = bot.blockAt(position);
        if (cell.block !== 'air') await refloor(bot, cell, toDig);
        if (cell.block === 'air') {
            if (!isDiggable(bot, cell)) continue;
            // Its own scaffolding over a drop (a bridge forty blocks up an enderman farm), as a player takes theirs down: from the
            // bridge itself, all of it back to the column and down that, else only what is in reach from where it stands. Walked up
            // to one block at a time like any other, the bridge was stepped off twice, into a pit.
            if (bricks.ownBlocksOf(bot).has(`${cell.x},${cell.y},${cell.z}`) && SCAFFOLD.includes(present?.name ?? '') && overDrop(cell)) {
                if (walkedOn() === Number.NEGATIVE_INFINITY) await climbDown(bot);
                if (bot.blockAt(position)?.boundingBox === 'empty') {
                    dug++;
                    continue;
                }
                if (walkedOn() !== Number.NEGATIVE_INFINITY && reaches(bot, cell) && (await bricks.breakBlock(bot, cell)).ok) dug++;
                else if ((await takeUpBridge(bot, position)) && bot.blockAt(position)?.boundingBox === 'empty') dug++;
                else skills.log(bot, `Left x:${cell.x} y:${cell.y} z:${cell.z} standing: a block of mine high over a drop, out of reach.`);
                continue;
            }
            // Running water that nothing feeds any more (the side that let it in was just filled) dries in a moment: waited out.
            const wet = () => {
                const at = floodingFrom(cell, around => {
                    const block = bot.blockAt(new Vec3Class(around.x, around.y, around.z));
                    return isLiquid(block) ? block!.name : null;
                }, open);
                return at ? bot.blockAt(new Vec3Class(at.x, at.y, at.z)) : undefined;
            };
            for (let waited = 0; waited < DRYING_MS && wet() && wet()!.name === 'water' && Number(wet()!.getProperties().level ?? 0) > 0; waited += 250) await bricks.wait(bot, 250);
            const liquid = wet();
            if (liquid) {
                skills.log(bot, `Stopped digging: ${liquid.name} next to x:${cell.x} y:${cell.y} z:${cell.z}.`);
                return 'hazard';
            }
            // The block one stands on is not dug from under one's feet: step off it first. Walking up to a
            // far cell may end on top of it; the rule then refuses, and the same answer applies.
            const nowhere = (): 'unsafe' => {
                skills.log(bot, `Stopped digging: x:${cell.x} y:${cell.y} z:${cell.z} is under my feet and there is nowhere to step aside.`);
                return 'unsafe';
            };
            // Perched on a column of its own blocks: down it, as a player comes down their pillar, block by block from under the
            // feet. Taking down its props, a farm's build was left on top of one in its kill spot; and stepping aside first, off the
            // top of the column an enderman farm's tower was put up from, the walk put a block down in the air to stand on, and left it
            // there, thirty blocks up, out of reach.
            const scaffold = bricks.ownBlocksOf(bot).has(`${cell.x},${cell.y},${cell.z}`) && SCAFFOLD.includes(present?.name ?? '');
            if (standsOn(bot, cell) && scaffold) {
                // On its edge only: onto its middle first, crouched, for the way down goes from the block under the middle.
                const { x, z } = bot.entity.position;
                if (Math.floor(x) !== cell.x || Math.floor(z) !== cell.z) await creep(bot, new Vec3Class(cell.x, cell.y + 1, cell.z));
                await climbDown(bot);
                if (bot.blockAt(position)?.boundingBox !== 'empty') return nowhere();
                dug++;
                continue;
            }
            if (standsOn(bot, cell) && !(await stepOff(bot, toDig))) return nowhere();
            // Sand or gravel resting on the cell comes down into it once it is open.
            const loose = fallsInto(bot, position);
            let broken: boolean;
            try {
                broken = await skills.breakBlockAt(bot, cell.x, cell.y, cell.z);
            } catch (err) {
                if (!(err instanceof bricks.Refused) || (err.rule !== 'footing' && err.rule !== 'chasm')) throw err;
                if (err.rule === 'footing' && !(await stepOff(bot, toDig))) return nowhere();
                // A floor over a drop is dug from a step further back, as a player takes up the end of their bridge over the
                // void: from beside it, the slab of an enderman farm that was to replace its last block was refused for ever.
                if (err.rule === 'chasm' && !(await bricks.goTo(bot, { beside: cell, within: OUT_OF_THE_WAY, clear: true })).ok) {
                    skills.log(bot, `Stopped digging: x:${cell.x} y:${cell.y} z:${cell.z} is a floor over a drop, and there is nowhere a step off it to dig it from.`);
                    return 'unsafe';
                }
                broken = await skills.breakBlockAt(bot, cell.x, cell.y, cell.z);
            }
            if (!broken) break;
            dug++;
            // What came down is let land, and dug out again, as long as more keeps coming.
            for (let refills = 0; loose && refills < MAX_REFILLS && !bot.interrupt_code; refills++) {
                await bricks.wait(bot, SETTLE_MS);
                if (!isDiggable(bot, cell)) break;
                if (!(await skills.breakBlockAt(bot, cell.x, cell.y, cell.z))) break;
            }
            continue;
        }
        // In its place already, and as it should stand: a block of that name in another state (stairs upside down) is broken
        // and put back, unless clicks on it set what is wrong (a repeater's delay, a lever thrown).
        const want = wantedState(cell);
        const wrong = present?.name === cell.block && want ? bricks.unlike(want, present.getProperties(), cell.block) : [];
        if (present?.name === cell.block && wrong.length === 0) continue;
        if (present?.name === cell.block && want && (await clickInto(bot, cell, want))) continue;
        if (wrong.length > 0) {
            // Climbed to like any cell too high: the walk that does anything to get there dug up through an enderman farm's tower
            // to turn a trapdoor at its top.
            if (!(await approach(index, cell))) return outOfReach(cell);
            if (!(await skills.breakBlockAt(bot, cell.x, cell.y, cell.z))) continue;
            // What it dropped is put back the right way: a farm's piston turned the wrong way was broken, and the bot was out of pistons.
            await bricks.wait(bot, DROP_SETTLE_MS);
            await bricks.pickUp(bot, DROP_RANGE);
        }
        if (held(bot, cell.with ?? cell.block) === 0) {
            skills.log(bot, `Out of ${cell.with ?? cell.block}.`);
            break;
        }
        // A torch with no hold named hangs on a wall beside it when there is one: a player lights a gallery from its walls.
        const wall = cell.block === 'torch' && cell.against === undefined && cell.facing === undefined && cell.state === undefined ? torchWall(bot, cell) : null;
        if (wall) {
            await reach(index, cell);
            if ((await bricks.placeBlock(bot, cell.block, cell, undefined, wall)).ok) {
                placed++;
                continue;
            }
            // Refused by the game (the wall's face out of sight): on the floor as before.
        }
        if (cell.with !== undefined || cell.facing !== undefined || cell.state !== undefined || cell.against !== undefined) {
            // Put down with an item of another name (seeds for wheat), facing a given way (a gate) or in a state (stairs upside down):
            // the brick does it, once within reach.
            if (!(await approach(index, cell))) return outOfReach(cell);
            if (present && present.name !== 'air' && present.boundingBox === 'empty' && !isLiquid(present)) await bricks.breakBlock(bot, cell);
            const shape = shapeOf(cell);
            const put = await bricks.placeBlock(bot, cell.with ?? cell.block, cell, shape, cell.against);
            if (put.ok) placed++;
            else skills.log(bot, `Could not put ${cell.block} at x:${cell.x} y:${cell.y} z:${cell.z}: ${put.why}${put.detail ? ` ${put.detail}` : ''}.`);
            // Come in another state, it was taken back: what it dropped is picked up, or the last of a kind is missing. A farm's
            // repeater came facing the wrong way, was broken and left on the floor, and the bot went off to make another.
            if (!put.ok && put.detail?.startsWith(bricks.TAKEN_BACK)) {
                await bricks.wait(bot, DROP_SETTLE_MS);
                await bricks.pickUp(bot, DROP_RANGE);
            }
            continue;
        }
        // Out of reach, the build's own way there comes first: Mindcraft's walk gives up its search after a second, and a tower over
        // the void stopped eight blocks up, its top out of reach from the floor.
        if (!(await approach(index, cell))) return outOfReach(cell);
        // Up a column or on a bridge, the brick alone: Mindcraft's placing walks off on its own when it finds the cell out of its
        // reach, and it walked a bot off its bridge over the void. On the ground, it still has the last word.
        if (walkedOn() !== Math.floor(bot.entity.position.y)) {
            // What stands in the cell is broken first, as Mindcraft's placing does: the dust left on an enderman farm's pistons,
            // where the line of blocks under the new dust goes, was clicked against for ever.
            if (present && present.name !== 'air' && !isLiquid(present)) await bricks.breakBlock(bot, cell);
            const put = await bricks.placeBlock(bot, cell.with ?? cell.block, cell, shapeOf(cell));
            if (put.ok) placed++;
            else skills.log(bot, `Could not put ${cell.block} at x:${cell.x} y:${cell.y} z:${cell.z}: ${put.why}${put.detail ? ` ${put.detail}` : ''}.`);
            continue;
        }
        try {
            if (await skills.placeBlock(bot, cell.block, cell.x, cell.y, cell.z, 'bottom')) placed++;
        } catch (err) {
            skills.log(bot, `Could not place ${cell.block} at x:${cell.x} y:${cell.y} z:${cell.z}: ${err instanceof Error ? err.message : String(err)}.`);
        }
    }
    console.log(`[build] ${placed} placed, ${dug} dug`);
    return undefined;
}

import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import type { PlannedCell } from '../shapes.ts';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, NEIGHBOURS, held, isLiquid, torchWall } from './shared.ts';
import { isDiggable } from './dig.ts';
import { FALLS } from '../bricks/rules.ts';
import { climbDown, SCAFFOLD } from './pillar.ts';

// ---- build -----------------------------------------------------------------------

/** True when the cell holds the block that carries the bot. */
function standsOn(bot: CompanionBot, cell: Position): boolean {
    const { x, y, z } = bot.entity.position;
    return bot.entity.onGround && Math.floor(x) === cell.x && Math.floor(z) === cell.z && Math.floor(y - 0.01) === cell.y;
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
    const before = new Set(bricks.ownBlocksOf(bot));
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
    for (const [index, cell] of cells.entries()) {
        if (bot.interrupt_code) break;
        const position = new Vec3Class(cell.x, cell.y, cell.z);
        const present = bot.blockAt(position);
        if (cell.block !== 'air') await refloor(bot, cell, toDig);
        if (cell.block === 'air') {
            if (!isDiggable(bot, cell)) continue;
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
            if (standsOn(bot, cell) && !(await stepOff(bot, toDig))) {
                // Perched on a column of its own blocks with nowhere to step: down it, as a player comes down their pillar, block
                // by block from under the feet. Taking down its props, a farm's build was left on top of one in its kill spot.
                if (!bricks.ownBlocksOf(bot).has(`${cell.x},${cell.y},${cell.z}`) || !SCAFFOLD.includes(present?.name ?? '')) return nowhere();
                await climbDown(bot);
                if (bot.blockAt(position)?.boundingBox !== 'empty') return nowhere();
                dug++;
                continue;
            }
            // Sand or gravel resting on the cell comes down into it once it is open.
            const loose = fallsInto(bot, position);
            let broken: boolean;
            try {
                broken = await skills.breakBlockAt(bot, cell.x, cell.y, cell.z);
            } catch (err) {
                if (!(err instanceof bricks.Refused) || err.rule !== 'footing') throw err;
                if (!(await stepOff(bot, toDig))) return nowhere();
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
            await reach(index, cell);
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
            await reach(index, cell);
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
        try {
            if (await skills.placeBlock(bot, cell.block, cell.x, cell.y, cell.z, 'bottom')) placed++;
        } catch (err) {
            skills.log(bot, `Could not place ${cell.block} at x:${cell.x} y:${cell.y} z:${cell.z}: ${err instanceof Error ? err.message : String(err)}.`);
        }
    }
    console.log(`[build] ${placed} placed, ${dug} dug`);
    return undefined;
}

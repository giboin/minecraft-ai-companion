import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { dodging } from './breath.ts';
import { breakingFall, breaksFalls } from './fall.ts';
import { bridgeBack, creep } from './skyway.ts';
import type { Cell } from '../bricks/types.ts';
import type { CompanionBot } from './shared.ts';

// Up a column of one's own blocks and down it again, as a player reaches what is too high from the ground (the top of a tree,
// a crystal on its pillar): the path-finder towers up (a jump, a block under the feet), and the way down is the column itself,
// broken block by block from the top, never a jump off it.

/** What a column is built of: what the path-finder towers up with (bricks/move.ts leaves it its defaults). */
export const SCAFFOLD: readonly string[] = ['dirt', 'cobblestone', 'end_stone'];

/** Scaffolding carried. */
export const scaffoldCarried = (bot: CompanionBot): number =>
    bot.inventory
        .items()
        .filter(stack => SCAFFOLD.includes(stack.name))
        .reduce((sum, stack) => sum + stack.count, 0);

/** Jumps tried for one block before the tower is given up. */
const JUMPS_PER_BLOCK = 5;
/** How high over the block the feet are before it is put down: near the top of a jump (a block and a quarter). */
const CLEAR = 1.15;

/** Off the middle of its block by more than this, the bot steps back to it before it towers up. */
const OFF_CENTRE = 0.15;

/** Step to the middle of the block the bot stands on, a few ticks of walking at most. */
async function centre(bot: CompanionBot): Promise<void> {
    const middle = bot.entity.position.floored().offset(0.5, 0, 0.5);
    const until = Date.now() + 1000;
    bot.clearControlStates();
    while (Date.now() < until && !bot.interrupt_code) {
        const off = middle.minus(bot.entity.position);
        if (Math.hypot(off.x, off.z) <= OFF_CENTRE) break;
        await bot.look(Math.atan2(-off.x, -off.z), 0, true);
        bot.setControlState('sneak', true);
        bot.setControlState('forward', true);
        await bricks.sleep(50);
    }
    bot.clearControlStates();
    bot.entity.velocity.x = 0;
    bot.entity.velocity.z = 0;
}

/**
 * How long a jump is given to lift the feet a block clear, before the block goes under them: a held jump key jumps again ten ticks
 * after the last jump, and the rise takes four more.
 */
const JUMP_MS = 1500;

/**
 * Tower up where the bot stands: jump, and put a block of scaffolding under the feet once they are clear of it, as many times as
 * `blocks`. Stops at a ceiling (a block over the head), when a block could not go down, or when `stop` says so (a danger). How many
 * went down.
 */
export async function towerUp(bot: CompanionBot, blocks: number, stop: () => boolean = () => false): Promise<number> {
    let built = 0;
    const column = bot.entity.position.floored();
    await centre(bot);
    await bot.look(bot.entity.yaw, -Math.PI / 2, true);
    // The jump key is held the whole way up, as a player towers: each landing on the new block is the next jump.
    try {
        for (; built < blocks && !bot.interrupt_code && !stop(); built++) {
            const item = bot.inventory.items().find(stack => SCAFFOLD.includes(stack.name))?.name;
            const base = column.y + built;
            const here = bot.entity.position.floored();
            // Off its column (a push, a slip), or under a ceiling: the tower ends there.
            if (!item || here.x !== column.x || here.z !== column.z) {
                console.log(`[pillar] off the column at ${bot.entity.position} (column ${column}), or nothing to tower with (${item})`);
                break;
            }
            if (bot.blockAt(new Vec3(column.x, base + 2, column.z))?.boundingBox !== 'empty') {
                console.log(`[pillar] a ceiling at ${base + 2}`);
                break;
            }
            // Straight up: whatever way the last steps were going is lost, or each jump carries the bot a little further off.
            bot.entity.velocity.x = 0;
            bot.entity.velocity.z = 0;
            const cell = { x: column.x, y: base, z: column.z };
            let placed = false;
            // The server reads the feet from the position sent last, and refuses a block in a cell they are still in: the block goes
            // down near the top of the jump, and a jump that was too early for it is followed by another.
            for (let jump = 0; jump < JUMPS_PER_BLOCK && !placed && !bot.interrupt_code; jump++) {
                // Pressed again each time: putting a block down lets go of the keys.
                bot.setControlState('jump', true);
                const until = Date.now() + JUMP_MS;
                while (bot.entity.position.y < base + CLEAR && Date.now() < until) await bot.waitForTicks(1);
                if (bot.entity.position.y < base + CLEAR) {
                    console.log(`[pillar] the jump did not lift the feet over ${base + 1} (at ${bot.entity.position}, on ground ${bot.entity.onGround})`);
                    break;
                }
                const done = await bricks.placeBlock(bot, item, cell, undefined, { ...cell, y: base - 1 });
                placed = done.ok;
                if (!done.ok) console.log(`[pillar] the block at ${base} did not go down (${done.detail}): once more`);
            }
            if (!placed) break;
        }
    } finally {
        bot.setControlState('jump', false);
    }
    // Landed on the last block before anything else is done up there.
    const landed = Date.now() + JUMP_MS * 2;
    while (!bot.entity.onGround && Date.now() < landed) await bot.waitForTicks(1);
    return built;
}

/** How long the walk to the foot of a column is taken up again after the reflexes that cut it short. */
const FOOT_PATIENCE_MS = 60_000;

/**
 * Stand on the cell `feet`: walked to the ground under it, then towered up to it, unless `stop` says otherwise on the way. Whether the
 * bot stands there.
 */
export async function climbTo(bot: CompanionBot, feet: { x: number; y: number; z: number }, ground: number, stop: () => boolean = () => false): Promise<boolean> {
    const cell = { x: Math.floor(feet.x), y: Math.floor(feet.y), z: Math.floor(feet.z) };
    // A walk cut short (a reflex that took the legs for a moment) is taken up again once the reflex is done, for as long as it takes:
    // in the End the dodges of the dragon's breath come every few seconds, and three tries left a crystal for want of its column.
    // One with no way is not.
    // A foot up on something the bot does not walk onto (the roof of a corridor): climbed onto from a column beside it. The walk that
    // does anything to get there went round the end of the corridor, out over the void, and fell.
    const walked = bot.entity.position.floored().y;
    if (bot.entity.onGround && ground > walked + 1 && !(await ontoLedge(bot, { x: cell.x, y: ground, z: cell.z }))) {
        console.log(`[pillar] no way up onto ${cell.x},${ground},${cell.z} from ${walked}`);
        return false;
    }
    const until = Date.now() + FOOT_PATIENCE_MS;
    while (!bot.interrupt_code && Date.now() < until) {
        // A fall being broken with water too: the walk taken up again at once put a pick in hand before the pour, and the bot died.
        while (dodging(bot) || breakingFall(bot)) await bot.waitForTicks(1);
        const went = await bricks.goTo(bot, { cell: { ...cell, y: ground }, within: 0 }, bricks.DETERMINED);
        if (went.ok || !/goal was changed|interrupted/i.test(`${went.why} ${went.detail}`)) break;
    }
    const at = bot.entity.position.floored();
    if (at.x !== cell.x || at.z !== cell.z) {
        console.log(`[pillar] the foot of the column at ${cell.x},${ground},${cell.z} not reached (at ${at})`);
        return false;
    }
    await towerUp(bot, cell.y - at.y, stop);
    return bot.entity.position.floored().y === cell.y;
}

/** How far from a foot up on a ledge the place to climb onto it is looked for. */
const LEDGE_AROUND = 16;
/** How many places to climb from are walked to before giving up: the nearest may be down a pit. */
const LEDGE_TRIES = 8;

/**
 * Onto the ledge `feet` stands on, as a player climbs onto a roof: a column put up from the ground the bot walks on, beside an edge
 * of it, then a crouched step across, and a walk on it to `feet`. Whether the bot stands on `feet`.
 */
async function ontoLedge(bot: CompanionBot, feet: { x: number; y: number; z: number }): Promise<boolean> {
    const open = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty';
    // Whole blocks: a slab at the bottom of a pit is no foot for a column (a jump from it does not lift the feet out of the cell).
    const solid = (x: number, y: number, z: number) => {
        const shapes = (bot.blockAt(new Vec3(x, y, z)) as unknown as { shapes?: number[][] } | null)?.shapes ?? [];
        return shapes.length === 1 && shapes[0]!.join() === '0,0,0,1,1,1';
    };
    const walked = bot.entity.position.floored().y;
    const here = bot.entity.position;
    const ways: { from: Vec3; onto: Vec3; far: number }[] = [];
    for (let dx = -LEDGE_AROUND; dx <= LEDGE_AROUND; dx++) {
        for (let dz = -LEDGE_AROUND; dz <= LEDGE_AROUND; dz++) {
            const x = feet.x + dx, z = feet.z + dz;
            // The column: its foot on the ground the bot walks on, open up to the head once level with the ledge.
            if (!solid(x, walked - 1, z)) continue;
            let clear = true;
            for (let y = walked; y <= feet.y + 1 && clear; y++) clear = open(x, y, z);
            if (!clear) continue;
            for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const ox = x + sx, oz = z + sz;
                if (!solid(ox, feet.y - 1, oz) || !open(ox, feet.y, oz) || !open(ox, feet.y + 1, oz)) continue;
                ways.push({ from: new Vec3(x, walked, z), onto: new Vec3(ox, feet.y, oz), far: here.distanceTo(new Vec3(x, walked, z)) });
            }
        }
    }
    ways.sort((a, b) => a.far - b.far);
    for (const way of ways.slice(0, LEDGE_TRIES)) {
        if (bot.interrupt_code) return false;
        if (!(await bricks.goTo(bot, { cell: way.from, within: 0 }, bricks.LIGHT_FOOTED)).ok) continue;
        await towerUp(bot, feet.y - way.from.y);
        if (bot.entity.position.floored().y !== feet.y || !(await creep(bot, way.onto))) return false;
        bot.setControlState('sneak', false);
        await bricks.goTo(bot, { cell: feet, within: 0 }, bricks.LIGHT_FOOTED);
        const at = bot.entity.position.floored();
        return at.x === feet.x && at.y === feet.y && at.z === feet.z;
    }
    return false;
}

/** Blocks a fall takes before it hurts (a point of health a block after that), and the health it is to leave. */
const SAFE_FALL = 3;
const FALL_SPARE = 4;
/** How far down the ground under a column is looked for. */
const GROUND_BELOW = 96;

/** How many tenths of a second a body in the air is given to land, before what it stands on is read. */
const LANDING_WAITS = 15;

/** How far the bot falls once `under` is broken: down to the next solid block. Null over the void. */
function dropUnder(bot: CompanionBot, under: { x: number; y: number; z: number }): number | null {
    for (let y = under.y - 1; y >= under.y - GROUND_BELOW; y--) if (bot.blockAt(new Vec3(under.x, y, under.z))?.boundingBox === 'block') return under.y - y;
    return null;
}

/** How far along a bridge of its own the top of the column it came off is looked for. */
const BRIDGED = 16;

/** The top of one of the bot's own columns, level with the block it stands on, nearest first: one of its own blocks on another. */
function columnTop(under: Cell, ours: (x: number, y: number, z: number) => boolean): Cell | undefined {
    let best: Cell | undefined;
    for (let dx = -BRIDGED; dx <= BRIDGED; dx++) {
        for (let dz = -BRIDGED; dz <= BRIDGED; dz++) {
            const x = under.x + dx, z = under.z + dz;
            if (!ours(x, under.y, z) || !ours(x, under.y - 1, z)) continue;
            if (!best || Math.abs(dx) + Math.abs(dz) < Math.abs(best.x - under.x) + Math.abs(best.z - under.z)) best = { x, y: under.y, z };
        }
    }
    return best;
}

/**
 * Down the column the bot stands on, block by block, as long as what is under the feet is one of its own scaffolding blocks
 * (and not one of `before`, put down for something else).
 */
export async function climbDown(bot: CompanionBot, before: ReadonlySet<string> = new Set()): Promise<void> {
    const ours = (x: number, y: number, z: number) => !before.has(`${x},${y},${z}`) && bricks.ownBlocksOf(bot).has(`${x},${y},${z}`) && SCAFFOLD.includes(bot.blockAt(new Vec3(x, y, z))?.name ?? '');
    // What is dug is the column alone, the block under the feet: the ways it cuts (a column against a wall, or a cage) are its own.
    await bricks.permitted(bot, bricks.DESCENT, async () => {
        for (let down = 0; down < 64 && !bot.interrupt_code; down++) {
            // Still dropping onto it (off the last block broken, or off a walk cut short): what is under the feet is read once landed.
            // Read in the air, a bot that had just come onto its pillar was taken for one beside it, and the pillar was then broken
            // from its foot up, under the bot, which was left on its top block in the air.
            for (let wait = 0; wait < LANDING_WAITS && !bot.entity.onGround; wait++) await bricks.sleep(100);
            const { x, y, z } = bot.entity.position;
            const under = { x: Math.floor(x), y: Math.floor(y - 0.01), z: Math.floor(z) };
            // A block of scaffolding on top of one of the column's own is the column too, recorded or not: the path-finder towered
            // one more onto it while it went after a drop, and the bot, perched on that one, broke the column from under itself.
            const topped = SCAFFOLD.includes(bot.blockAt(new Vec3(under.x, under.y, under.z))?.name ?? '') && ours(under.x, under.y - 1, under.z);
            if (!bot.entity.onGround || !(ours(under.x, under.y, under.z) || topped)) return;
            // The foot of the column may be gone under it (the dragon flies through blocks, and left a bot on a block in the air for
            // so long that it bridged its way out across the sky, in its breath): the block is broken all the same when the fall is
            // one the bot lives through, or one the water bucket breaks. Over the void, never.
            // On a bridge of its own laid off the column's top, or on the top with one laid off it: the bridge taken up first, back
            // to the top, and down from there.
            if (down === 0) {
                const top = ours(under.x, under.y - 1, under.z) ? under : columnTop(under, ours);
                if (top && (await bridgeBack(bot, new Vec3(top.x, top.y + 1, top.z), cell => ours(cell.x, cell.y, cell.z))) && top !== under) continue;
            }
            const height = dropUnder(bot, under);
            if (height === null || (height - SAFE_FALL >= bot.health - FALL_SPARE && !breaksFalls(bot))) return;
            if (!(await bricks.breakBlock(bot, under)).ok) return;
            await bricks.sleep(500);
        }
    });
}

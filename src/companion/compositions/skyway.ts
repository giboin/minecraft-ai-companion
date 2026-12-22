import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { SCAFFOLD } from './pillar.ts';
import type { CompanionBot } from './shared.ts';

// Ways across the sky and down from it, as a player walks them: crouched along a bridge of its own blocks, down a stair put down
// step by step. The path-finder bridges at one height and drops a few blocks at most: high over the void (an End ship, the top of
// a gateway) it turned on itself in the air and fell, or stood still where every way off was a long drop.

const solid = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'block';
const clear = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'empty';
const scaffold = (bot: CompanionBot) => SCAFFOLD.find(name => bot.inventory.items().some(stack => stack.name === name));

/** Blocks a bridge goes at most along one axis: a ship is some thirty blocks from the nearest ground. */
const MAX_BRIDGE = 64;
/** How long one step along the bridge is given. */
const STEP_MS = 3000;
/** Close enough to the middle of the next block to put the next one down. */
const CENTRED = 0.2;

/** One block forward, crouched: a crouched body does not walk off an edge, whatever the lag. True when it got there. */
export async function creep(bot: CompanionBot, cell: Vec3): Promise<boolean> {
    const until = Date.now() + STEP_MS;
    try {
        while (Date.now() < until && !bot.interrupt_code) {
            // Every tick: the reflex at edges lets go of the key when it sees no drop ahead, and this walk is crouched all along.
            bot.setControlState('sneak', true);
            const off = cell.offset(0.5, 0, 0.5).minus(bot.entity.position);
            if (Math.hypot(off.x, off.z) <= CENTRED) return true;
            await bot.look(Math.atan2(-off.x, -off.z), 0, true);
            bot.setControlState('forward', true);
            await bricks.sleep(50);
        }
        return false;
    } finally {
        bot.setControlState('forward', false);
    }
}

/**
 * A bridge across the sky, as a player builds one: crouched all the way, along one axis then the other, a block put down before
 * the feet and then a step onto it; what stands in the way at the feet or the head (a ship's hull) is dug through. The path-finder
 * bridges too, but turns on itself in the air as its way changes, and a bot a hundred blocks up fell off its own bridge so. True once
 * within `within` of `to`.
 */
export async function bridgeTo(bot: CompanionBot, to: Vec3, within: number): Promise<boolean> {
    try {
        for (const axis of ['x', 'z'] as const) {
            for (let step = 0; step < MAX_BRIDGE && !bot.interrupt_code; step++) {
                if (bot.entity.position.distanceTo(to) <= within) return true;
                const here = bot.entity.position.floored();
                const delta = Math.floor(to[axis]) - here[axis];
                if (delta === 0) break;
                const next = here.offset(axis === 'x' ? Math.sign(delta) : 0, 0, axis === 'z' ? Math.sign(delta) : 0);
                for (const up of [1, 0]) {
                    const cell = next.offset(0, up, 0);
                    if (!clear(bot, cell) && !(await bricks.breakBlock(bot, cell)).ok) return false;
                }
                const floor = next.offset(0, -1, 0);
                if (!solid(bot, floor)) {
                    const item = scaffold(bot);
                    if (!item || !(await bricks.placeBlock(bot, item, floor)).ok) return false;
                }
                if (!(await creep(bot, next))) return false;
            }
        }
        return bot.entity.position.distanceTo(to) <= within;
    } finally {
        bot.setControlState('sneak', false);
    }
}


/**
 * Back along a bridge of its own to `to` (the top of the column it was laid from), crouched, each block of it broken once stepped
 * off, as a player takes their bridge up behind them: left in the air, it waited for a column of its own to be taken down from.
 * Along one axis then the other, the reverse of `bridgeTo`. True once on `to`.
 */
export async function bridgeBack(bot: CompanionBot, to: Vec3, ours: (cell: Vec3) => boolean): Promise<boolean> {
    try {
        for (const axis of ['z', 'x'] as const) {
            for (let step = 0; step < MAX_BRIDGE && !bot.interrupt_code; step++) {
                const here = bot.entity.position.floored();
                const delta = Math.floor(to[axis]) - here[axis];
                if (delta === 0) break;
                const next = here.offset(axis === 'x' ? Math.sign(delta) : 0, 0, axis === 'z' ? Math.sign(delta) : 0);
                if (!solid(bot, next.offset(0, -1, 0)) || !(await creep(bot, next))) return false;
                const left = here.offset(0, -1, 0);
                if (ours(left)) await bricks.breakBlock(bot, left);
            }
        }
        const here = bot.entity.position.floored();
        return here.x === Math.floor(to.x) && here.z === Math.floor(to.z);
    } finally {
        bot.setControlState('sneak', false);
    }
}

/** A drop the feet take without harm. */
const SAFE_DROP = 3;
/** The ground is looked for this far under the feet. */
const GROUND_BELOW = 96;
/** Steps a stair goes down at most. */
const MAX_STAIR = 48;

/** What is solid but no ground to come down onto: the bedrock round a gateway, a block or two wide over the drop. */
const NOT_GROUND = new Set(['bedrock']);

/** Blocks from this cell down to the ground under it, null when there is none within reach (the void). */
function dropAt(bot: CompanionBot, cell: Vec3): number | null {
    for (let depth = 1; depth <= GROUND_BELOW; depth++) {
        const block = bot.blockAt(cell.offset(0, -depth, 0));
        if (block?.boundingBox === 'block' && !NOT_GROUND.has(block.name)) return depth - 1;
    }
    return null;
}

/** Ground somewhere under the way from `from` along `step`, within a stair's length. */
function groundAhead(bot: CompanionBot, from: Vec3, step: Vec3): boolean {
    for (let far = 1; far <= MAX_STAIR; far++) if (dropAt(bot, from.plus(step.scaled(far))) !== null) return true;
    return false;
}

/** One block forward and down, walking: a crouched body does not step off even a block. True when it got there. */
async function stepDown(bot: CompanionBot, cell: Vec3): Promise<boolean> {
    const until = Date.now() + STEP_MS;
    bot.setControlState('sneak', false);
    try {
        while (Date.now() < until && !bot.interrupt_code) {
            const off = cell.offset(0.5, 0, 0.5).minus(bot.entity.position);
            if (Math.hypot(off.x, off.z) <= CENTRED && bot.entity.onGround && Math.floor(bot.entity.position.y) === cell.y) return true;
            await bot.look(Math.atan2(-off.x, -off.z), 0, true);
            bot.setControlState('forward', Math.hypot(off.x, off.z) > CENTRED);
            await bricks.sleep(50);
        }
        return false;
    } finally {
        bot.setControlState('forward', false);
    }
}

/**
 * Down from a height where every way off is a long drop (the top of a gateway, which leaves whoever comes through it standing
 * on its bedrock, the void on one side): a stair towards `to`, a block under the next step and one under the feet to put it
 * against, each step a block down, until the way on is a drop taken without harm. True once there.
 */
export async function stairDown(bot: CompanionBot, to: Vec3): Promise<boolean> {
    for (let step = 0; step < MAX_STAIR && !bot.interrupt_code; step++) {
        const here = bot.entity.position.floored();
        const dx = to.x - here.x;
        const dz = to.z - here.z;
        const next = Math.abs(dx) >= Math.abs(dz) ? here.offset(Math.sign(dx), 0, 0) : here.offset(0, 0, Math.sign(dz));
        // What the feet stand on says nothing (the gateway's top is solid): the way off it, the next block towards `to`, does.
        const drop = dropAt(bot, next);
        if (drop !== null && drop <= SAFE_DROP) return true;
        // Never a stair out over the void: ground ahead, under the way it goes.
        if (!groundAhead(bot, here, next.minus(here))) return false;
        // Where the body goes through: the next block at the head's height, at the feet's, and a block down.
        for (const up of [1, 0, -1]) {
            const cell = next.offset(0, up, 0);
            if (!clear(bot, cell) && !(await bricks.breakBlock(bot, cell)).ok) return false;
        }
        const floor = next.offset(0, -2, 0);
        if (!solid(bot, floor)) {
            // A block hangs from no air: the one under the floor the feet stand on holds the step's.
            const under = here.offset(0, -2, 0);
            for (const cell of [under, floor]) {
                if (solid(bot, cell)) continue;
                const item = scaffold(bot);
                if (!item || !(await bricks.placeBlock(bot, item, cell)).ok) return false;
            }
        }
        if (!(await stepDown(bot, next.offset(0, -1, 0)))) return false;
    }
    return false;
}

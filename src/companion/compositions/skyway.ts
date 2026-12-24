import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { SCAFFOLD } from './pillar.ts';
import type { CompanionBot } from './shared.ts';

// Ways across the sky and down from it, as a player walks them: crouched along a bridge of its own blocks, down a stair put down
// step by step. The path-finder bridges at one height and drops a few blocks at most: high over the void (an End ship, the top of
// a gateway) it turned on itself in the air and fell, or stood still where every way off was a long drop.

/**
 * A floor a body stands on: a whole block. An open trapdoor has a box too, a thin one on its side: taken for a floor, a bridge
 * stepped onto one forty blocks up an enderman farm, and the bot fell through.
 */
const solid = (bot: CompanionBot, at: Vec3) => {
    const block = bot.blockAt(at);
    const shapes = (block as unknown as { shapes?: number[][] } | null)?.shapes ?? [];
    return block?.boundingBox === 'block' && shapes.length === 1 && shapes[0]!.join() === '0,0,0,1,1,1';
};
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
 * A bridge of its own taken up, as a player takes theirs up behind them, crouched, back to `to` (the top of the column it was laid
 * from): from the block the bot stands on, every block of it joined to it at that height, branches too, each broken once stepped
 * off, the far ends first. Several bridges laid one from the end of another wind about: gone back along a straight line, the bot
 * left most of them in the air. True once on `to`.
 */
export async function bridgeBack(bot: CompanionBot, to: Vec3, ours: (cell: Vec3) => boolean): Promise<boolean> {
    const key = (cell: Vec3) => `${cell.x},${cell.z}`;
    const top = new Vec3(Math.floor(to.x), Math.floor(to.y) - 1, Math.floor(to.z));
    const sides = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
    try {
        // A walk and a block broken for each block of the bridge, at most.
        for (let step = 0; step < MAX_BRIDGE * 8 * 2 && !bot.interrupt_code; step++) {
            const under = bot.entity.position.floored().offset(0, -1, 0);
            // The bridge as it stands: its blocks joined to the one under the feet, the column's top left out.
            const bridge = new Map<string, Vec3>();
            const queue = [under, ...sides.map(side => top.plus(side))].filter(cell => ours(cell) && cell.y === top.y && key(cell) !== key(top));
            while (queue.length > 0) {
                const cell = queue.shift()!;
                if (bridge.has(key(cell)) || bridge.size > MAX_BRIDGE * 4) continue;
                bridge.set(key(cell), cell);
                for (const side of sides) {
                    const next = cell.plus(side);
                    if (key(next) !== key(top) && ours(next) && !bridge.has(key(next))) queue.push(next);
                }
            }
            if (bridge.size === 0) break;
            const joined = (cell: Vec3) => sides.map(side => cell.plus(side)).filter(next => bridge.has(key(next)) || key(next) === key(top));
            // How far each block is from the column's top, along the bridge. The farthest one goes first, from the block it is
            // joined to nearer the top: taken away, it cuts none of the others off from the column. Ends alone were taken first
            // before, and two lines of bridge joined in many places, which has none, were walked round for minutes.
            const steps = new Map<string, { cell: Vec3; far: number; back: Vec3 | null }>([[key(top), { cell: top, far: 0, back: null }]]);
            const queue2 = [top];
            while (queue2.length > 0) {
                const cell = queue2.shift()!;
                for (const next of joined(cell)) {
                    if (steps.has(key(next))) continue;
                    steps.set(key(next), { cell: next, far: steps.get(key(cell))!.far + 1, back: cell });
                    queue2.push(next);
                }
            }
            const reached = [...bridge.values()].filter(cell => steps.has(key(cell)));
            if (reached.length === 0) break;
            const farthest = Math.max(...reached.map(cell => steps.get(key(cell))!.far));
            const here = steps.get(key(under));
            if (key(under) !== key(top) && here && here.far === farthest) {
                if (!here.back || !(await creep(bot, here.back.offset(0, 1, 0)))) return false;
                // Refused (a rule of caution): given up, or the bot went back and forth between that block and the one before.
                if (!(await bricks.breakBlock(bot, under)).ok) return false;
                continue;
            }
            // Else on to the nearest of the farthest, by the bridge, over the column's top if need be: left out of the way, the
            // bot went to and fro on the side of the top away from them.
            const from = key(under) === key(top) || !here ? top : under;
            const path = farthestEnd(from, cell => joined(cell), key, new Map([...reached, top].map(cell => [key(cell), cell])), cell => steps.get(key(cell))?.far === farthest);
            if (!path || path.length === 0) break;
            for (const cell of path) if (!(await creep(bot, cell.offset(0, 1, 0)))) return false;
        }
        if (key(bot.entity.position.floored()) !== key(top) && !(await creep(bot, top.offset(0, 1, 0)))) return false;
        return key(bot.entity.position.floored()) === key(top);
    } finally {
        bot.setControlState('sneak', false);
    }
}

/**
 * Where a bridge of its own high over a drop is taken up from when no column of its own holds it: a floor beside it at its height
 * that is no block of the bridge (the walkway at the top of a farm's ladder, which the path-finder bridged off), the nearest to `from`.
 * A player walks back onto their bridge from where they laid it; walked up to block by block, it was out of reach from below, and a
 * bridge forty blocks up an enderman farm was left in the air.
 */
export function bridgeAnchor(cell: Vec3, ours: (cell: Vec3) => boolean, floor: (cell: Vec3) => boolean, from: Vec3): Vec3 | null {
    const key = (at: Vec3) => `${at.x},${at.z}`;
    const sides = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
    const bridge = new Map<string, Vec3>();
    const queue = [cell];
    while (queue.length > 0 && bridge.size <= MAX_BRIDGE * 4) {
        const at = queue.shift()!;
        if (bridge.has(key(at)) || !ours(at)) continue;
        bridge.set(key(at), at);
        for (const side of sides) queue.push(at.plus(side));
    }
    let best: Vec3 | null = null;
    for (const at of bridge.values()) {
        for (const side of sides) {
            const next = at.plus(side);
            if (bridge.has(key(next)) || ours(next) || !floor(next)) continue;
            if (!best || next.distanceTo(from) < best.distanceTo(from)) best = next;
        }
    }
    return best;
}

/** The way along the bridge from `from` to the end of it farthest by the bridge: the cells stepped onto, in order. */
function farthestEnd(from: Vec3, joined: (cell: Vec3) => Vec3[], key: (cell: Vec3) => string, bridge: Map<string, Vec3>, goal?: (cell: Vec3) => boolean): Vec3[] | null {
    const came = new Map<string, Vec3 | null>([[key(from), null]]);
    const queue = [from];
    let last = from;
    while (queue.length > 0) {
        const cell = queue.shift()!;
        last = cell;
        // A goal named: the nearest cell that meets it, rather than the farthest of all.
        if (goal && key(cell) !== key(from) && goal(cell)) break;
        for (const next of joined(cell)) {
            if (came.has(key(next)) || !bridge.has(key(next))) continue;
            came.set(key(next), cell);
            queue.push(next);
        }
    }
    if (key(last) === key(from) || (goal && !goal(last))) return null;
    const path: Vec3[] = [];
    for (let cell: Vec3 | null = last; cell && key(cell) !== key(from); cell = came.get(key(cell)) ?? null) path.unshift(cell);
    return path;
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

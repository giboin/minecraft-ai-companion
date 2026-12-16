// A walk that looks like a player's. The path-finder walks from the centre of one block to the
// centre of the next, slowing down to land on each, and zigzags along a diagonal: no player
// walks like that. Its own shortcut is off as soon as a rule puts a price on a step (they all
// do), since a straight line could cut across what the rule keeps the walk off.
//
// Ported from Azalea's simulation executor (MIT, azalea-rs/azalea, `pathfinder/execute/simulation.rs`):
// at each node reached, the bot's own physics is run ahead, holding one heading with the sprint
// and the jump keys, towards a node of the path as far ahead as it goes (20, 15, 10... nodes).
// A run that hits a wall, falls hard, gets wet or burns is no good; one that gets there must
// also be able to go on to the node after, so that it does not arrive too fast to turn. The
// quickest good run is held until its node is reached. Here a run is also kept on cells a rule
// lets the walk onto: off the path, every cell the body overlaps is weighed as the path-finder
// weighs a step (`exclusionStep`, the blocks to avoid), and the ground stays between the heights
// of the nodes it skips.
import { createRequire } from 'node:module';
import type { Vec3 } from 'vec3';
import { CAN_SPRINT_ABOVE } from './breath.ts';
import type { Movements } from './hands.ts';
import type { BrickBot } from './types.ts';

const require = createRequire(import.meta.url);

/** A node of the path, as the path-finder keeps it: where to stand, the block it is in, what it breaks or puts down. */
export interface PathNode {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly hash: string;
    readonly toBreak: readonly unknown[];
    readonly toPlace: readonly unknown[];
}

/** The keys held by a simulated body: prismarine-physics' `PlayerState` has these and more. */
export interface SimBody {
    readonly pos: Vec3;
    readonly vel: Vec3;
    readonly onGround: boolean;
    readonly isInWater: boolean;
    readonly isInLava: boolean;
    readonly isCollidedHorizontally: boolean;
    yaw: number;
    readonly control: { forward: boolean; sprint: boolean; jump: boolean };
}

/** What a stride is worked out over: the bot's physics, and the rules on where it may step. */
export interface StrideWorld {
    /** A body as the bot's is now, with no key held. */
    body(): SimBody;
    /** One tick of the game's physics. */
    step(body: SimBody): void;
    /** Whether the body may be in this cell off the path: feet and head pass, nothing a rule keeps it off, a floor that does not hurt. */
    open(x: number, y: number, z: number): boolean;
}

/** The keys to hold towards a node ahead: a fixed heading, the sprint, and a jump pressed between two distances. */
export interface Stride {
    /** Index in the path of the node aimed at. */
    readonly at: number;
    readonly yaw: number;
    readonly sprint: boolean;
    readonly jump: boolean;
    /** The jump is held while the target is further away than this, in blocks... */
    readonly jumpUntil: number;
    /** ...and once the body is this far from the centre of the block it started in. */
    readonly jumpAfter: number;
    /** Ticks the run took in the simulation: how long it may take for real before it is given up. */
    readonly ticks: number;
}

/** How far ahead a stride aims, the furthest first. The last node is never aimed at: arriving there is the path-finder's to check. */
const AHEAD = [20, 15, 10, 5, 4, 3, 2, 1];
/** The jumps tried: none, or held until 1 or 3 blocks from the target, from the start or once half a block from it (Azalea's). */
const JUMPS = [
    { jump: false, jumpUntil: 0, jumpAfter: 0 },
    { jump: true, jumpUntil: 1, jumpAfter: 0 },
    { jump: true, jumpUntil: 1, jumpAfter: 0.5 },
    { jump: true, jumpUntil: 3, jumpAfter: 0 },
    { jump: true, jumpUntil: 3, jumpAfter: 0.5 },
] as const;
/** Downward speed past which a fall is not one a player walks into on purpose (Azalea's), in blocks a tick: about three blocks of drop. */
const HARD_FALL = -0.7;
/** Ticks given to get on to the node after the one aimed at. */
const FOLLOW_UP = 30;
/** A jump is charged as two ticks (Baritone's jump penalty): a sprint-jump only wins when it really is quicker, it costs food. */
const JUMP_PRICE = 2;
/** Time the search may take at one node, in ms: past it the path-finder walks on node by node. A physics tick is 50 ms. */
const BUDGET_MS = 12;
/** A cell off the path with no floor this far under it is a drop a stride does not cross. */
const FLOOR_BELOW = 3;
/** Half the width of a player. */
const HALF_WIDTH = 0.3;

const cellOf = (x: number, y: number, z: number) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;

/** The body is in the block of this node (Azalea's test): crossed, even in the air or off its centre. */
function reached(pos: Vec3, node: PathNode): boolean {
    return Math.floor(pos.x) === Math.floor(node.x) && Math.floor(pos.z) === Math.floor(node.z) && Math.floor(pos.y) === Math.floor(node.y);
}

function horizontal(pos: Vec3, x: number, z: number): number {
    return Math.hypot(pos.x - x, pos.z - z);
}

interface Lane {
    /** Cells of the nodes skipped and of the start: the path-finder already weighed them. */
    readonly cells: ReadonlySet<string>;
    /** Lowest and highest ground among them: off the path, the body stands nowhere else. */
    readonly low: number;
    readonly high: number;
}

/** Faster than this in blocks a tick, on any axis, is no body the game moves: the terminal speed of a fall is under four. */
const WILD = 5;
let toldWild = false;

/**
 * A body the physics can step: finite and within the game's speeds. The physics looks at every block the body could sweep in a
 * tick, and a body off the scale (seen on the top of an End gateway) made it look through the whole world, the process held
 * up for minutes with the bot on a block over the void.
 */
function sane(body: SimBody): boolean {
    const ok = [body.pos.x, body.pos.y, body.pos.z].every(Number.isFinite) && [body.vel.x, body.vel.y, body.vel.z].every(v => Number.isFinite(v) && Math.abs(v) < WILD);
    if (!ok && !toldWild) {
        toldWild = true;
        console.warn(`[stride] a body off the scale, not simulated: at ${body.pos}, moving ${body.vel}`);
    }
    return ok;
}

/** A tick the run cannot go on from: a wall, a hard fall, water or lava, or a cell a rule keeps the walk off. */
function spoilt(world: StrideWorld, body: SimBody, lane: Lane): boolean {
    if (!sane(body)) return true;
    if (body.isCollidedHorizontally || body.isInLava || body.isInWater) return true;
    if (body.vel.y < HARD_FALL) return true;
    const { x, y, z } = body.pos;
    const feet = Math.floor(y);
    // Every cell the body overlaps: half a player's width either side, a corner cut included.
    for (const cx of new Set([Math.floor(x - HALF_WIDTH), Math.floor(x + HALF_WIDTH)])) {
        for (const cz of new Set([Math.floor(z - HALF_WIDTH), Math.floor(z + HALF_WIDTH)])) {
            if (lane.cells.has(`${cx},${feet},${cz}`)) continue;
            if (!world.open(cx, feet, cz)) return true;
            if (body.onGround && (feet < lane.low || feet > lane.high)) return true;
        }
    }
    return false;
}

/** Ticks a run takes to the node `at` and on to the next one, or null when it cannot. */
function run(world: StrideWorld, path: readonly PathNode[], at: number, keys: Omit<Stride, 'at' | 'ticks'>, limit: number, lane: Lane): number | null {
    const body = world.body();
    const target = path[at]!;
    const startX = Math.floor(body.pos.x) + 0.5;
    const startZ = Math.floor(body.pos.z) + 0.5;
    let ticks = 0;
    for (;;) {
        if (ticks === 0 ? !sane(body) : spoilt(world, body, lane)) return null;
        if (reached(body.pos, target)) break;
        if (++ticks > limit) return null;
        body.yaw = keys.yaw;
        body.control.forward = true;
        body.control.sprint = keys.sprint;
        body.control.jump = keys.jump && horizontal(body.pos, target.x, target.z) > keys.jumpUntil && horizontal(body.pos, startX, startZ) > keys.jumpAfter;
        world.step(body);
    }
    // Then on to the next node, as the path-finder would take it: the way it lies, the jump held
    // when it is higher up. Arriving too fast to turn, or off an edge, spoils the whole run.
    const next = path[at + 1]!;
    const onward: Lane = { ...lane, cells: new Set([...lane.cells, next.hash]) };
    for (let more = 0; more < FOLLOW_UP; more++) {
        ticks++;
        body.yaw = Math.atan2(-(next.x - body.pos.x), -(next.z - body.pos.z));
        body.control.forward = true;
        body.control.sprint = keys.sprint;
        body.control.jump = next.y - body.pos.y > 0.5;
        world.step(body);
        if (spoilt(world, body, onward)) return null;
        if (reached(body.pos, next)) return ticks;
    }
    return null;
}

/**
 * The quickest stride from where the bot is along this path, or null when none beats walking
 * node by node. Only over plain nodes: a node that breaks or puts down a block is walked to.
 */
export function planStride(world: StrideWorld, path: readonly PathNode[], sprint: boolean, now: () => number = () => performance.now()): Stride | null {
    const started = now();
    let plain = 0;
    while (plain < path.length && path[plain]!.toBreak.length === 0 && path[plain]!.toPlace.length === 0) plain++;
    const here = world.body().pos;
    for (const at of AHEAD) {
        // Not to the last node, and not past a node with work to do: the node after the one aimed at is walked to as well.
        if (at + 1 >= path.length || at + 1 >= plain) continue;
        if (now() - started > BUDGET_MS) return null;
        const skipped = path.slice(0, at + 1);
        const heights = skipped.map(node => Math.floor(node.y));
        const lane: Lane = {
            cells: new Set([cellOf(here.x, here.y, here.z), ...skipped.map(node => node.hash)]),
            low: Math.min(Math.floor(here.y), ...heights),
            high: Math.max(Math.floor(here.y), ...heights),
        };
        const target = path[at]!;
        const yaw = Math.atan2(-(target.x - here.x), -(target.z - here.z));
        // Sprinting covers a block in four ticks, walking in about five: the run is given that and a margin.
        const limit = at * (sprint ? 4 : 6) + 20;
        let best: { stride: Stride; price: number } | null = null;
        for (const jump of JUMPS) {
            const keys = { yaw, sprint, ...jump };
            const ticks = run(world, path, at, keys, limit, lane);
            if (ticks === null) continue;
            const price = ticks + (jump.jump ? JUMP_PRICE : 0);
            if (!best || price < best.price) best = { stride: { at, ticks, ...keys }, price };
        }
        if (best) return best.stride;
    }
    return null;
}

/** The world a stride is worked out over, read from the bot and the rules of movement the path-finder walks by. */
function strideWorld(bot: BrickBot, movements: Movements): StrideWorld {
    // prismarine-physics is what mineflayer moves the bot with: the simulation is the game's own reckoning.
    const { PlayerState } = require('prismarine-physics') as { PlayerState: new (bot: unknown, control: unknown) => SimBody };
    const blocks = { getBlock: (pos: Vec3) => bot.blockAt(pos, false) };
    const physics = (bot as unknown as { physics: { simulatePlayer(state: SimBody, world: unknown): void } }).physics;
    type Weighed = { safe?: boolean; liquid?: boolean; physical?: boolean; type?: number };
    const at = (x: number, y: number, z: number) => movements.getBlock({ x, y, z } as Vec3, 0, 0, 0) as unknown as Weighed;
    return {
        body: () => new PlayerState(bot, { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false }),
        step: body => physics.simulatePlayer(body, blocks),
        open: (x, y, z) => {
            const feet = at(x, y, z);
            const head = at(x, y + 1, z);
            const floor = at(x, y - 1, z);
            if (!feet.safe || !head.safe || feet.liquid || head.liquid) return false;
            if (floor.type !== undefined && movements.blocksToAvoid.has(floor.type)) return false;
            // Off the path over nothing (the void beside a bridge in the End, a ravine): a stride that cut that corner, a jump on a
            // bridge a block wide, landed beside it in the simulation's reckoning and off it in the game's, a hundred blocks down.
            let ground = false;
            for (let depth = 1; depth <= FLOOR_BELOW && !ground; depth++) ground = at(x, y - depth, z).physical === true;
            if (!ground) return false;
            return movements.exclusionStep(feet as never) === 0 && movements.exclusionStep(head as never) === 0;
        },
    };
}

/** Hands the path-finder its strides: it asks at each node reached on land (patches/mineflayer-pathfinder). */
export function installStride(bot: BrickBot): void {
    const finder = bot.pathfinder as (typeof bot.pathfinder & { stride?: (path: readonly PathNode[]) => Stride | null }) | undefined;
    if (!finder) return;
    finder.stride = path => {
        const movements = finder.movements;
        if (!movements) return null;
        const sprint = movements.allowSprinting && bot.food > CAN_SPRINT_ABOVE;
        return planStride(strideWorld(bot, movements), path, sprint);
    };
}

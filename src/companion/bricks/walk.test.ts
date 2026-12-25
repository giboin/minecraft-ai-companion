// The path-finder as the bot walks with it (mineflayer-pathfinder and patches/), on a stand-in for
// the bot in a flat world of stone, moved tick by tick by the game's physics: strides along the
// way, and a path that holds or is mended when a block changes near it instead of thought out again.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import pathfinder from 'mineflayer-pathfinder';
import prismarineBlock from 'prismarine-block';
import { Vec3 } from 'vec3';
import { installHands } from './hands.ts';
import { enforceCaution } from './rules.ts';
import { installStride } from './stride.ts';
import type { BrickBot } from './types.ts';

const require = createRequire(import.meta.url);
const { Physics, PlayerState } = require('prismarine-physics');

const VERSION = '1.21.6';
const data = minecraftData(VERSION);
const Block = prismarineBlock(VERSION);
const GROUND = 64;
const STONE = data.blocksByName.stone!.id;
const AIR = data.blocksByName.air!.id;

/** A stand-in for mineflayer's bot: what the path-finder reads and the keys it presses, over a world it can change. */
class StandIn extends EventEmitter {
    readonly registry = data;
    readonly version = VERSION;
    readonly game = { minY: 0 };
    readonly entities = {};
    readonly food = 20;
    readonly oxygenLevel = 20;
    readonly inventory = { items: () => [], slots: [] };
    readonly controlState: Record<string, boolean> = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false };
    readonly entity = { position: new Vec3(0.5, GROUND, 0.5), velocity: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: true, elytraFlying: false, yaw: 0, pitch: 0, effects: {}, height: 1.8, width: 0.6 };
    jumpTicks = 0;
    jumpQueued = false;
    fireworkRocketDuration = 0;
    readonly placed = new Map<string, number>();
    /** The state of a block beside its kind, where it matters: the level of flowing water. */
    readonly metadata = new Map<string, number>();
    readonly world = { getBlock: (pos: Vec3) => this.blockAt(pos), setBlockStateId: () => {} };
    readonly physics = Physics(data, this.world);
    declare pathfinder: BrickBot['pathfinder'] & { stride?: unknown };

    blockAt(pos: Vec3): InstanceType<typeof Block> {
        const cell = pos.floored();
        const type = this.placed.get(cell.toString()) ?? (cell.y < GROUND ? STONE : AIR);
        const block = new Block(type, 0, this.metadata.get(cell.toString()) ?? 0);
        block.position = cell;
        return block;
    }
    /** Puts a block down (or air), and tells whoever listens, as the server would. */
    set(cell: Vec3, type: number): void {
        const old = this.blockAt(cell);
        this.placed.set(cell.toString(), type);
        this.emit('blockUpdate', old, this.blockAt(cell));
    }
    setControlState(key: string, on: boolean): void {
        this.controlState[key] = on;
    }
    getControlState(key: string): boolean {
        return this.controlState[key] ?? false;
    }
    clearControlStates(): void {
        for (const key of Object.keys(this.controlState)) this.controlState[key] = false;
    }
    look(yaw: number, pitch: number): Promise<void> {
        this.entity.yaw = yaw;
        this.entity.pitch = pitch;
        return Promise.resolve();
    }
    lookAt(): Promise<void> {
        return Promise.resolve();
    }
    equip(): Promise<void> {
        return Promise.resolve();
    }
    dig(block: { position: Vec3 }): Promise<void> {
        this.set(block.position, AIR);
        return Promise.resolve();
    }
    stopDigging(): void {}
}

interface Walk {
    readonly bot: StandIn;
    readonly resets: string[];
    /** Turns of the heading by more than a few degrees: a zigzag shows as many. */
    turns: number;
    /** Ticks to the goal, or null when not reached in time. */
    readonly ticks: number | null;
    /** Ticks with the bot not pressing forward: standing still to think. */
    idle: number;
}

/** Walks to a cell, a tick at a time; `during` is called at each tick, to change the world on the way. */
async function walk(
    goal: Vec3 | InstanceType<typeof pathfinder.goals.Goal>,
    options: { stride: boolean; rules?: boolean; at?: Vec3; during?: (bot: StandIn, tick: number) => void; setup?: (bot: StandIn) => void; limit?: number; pathfinder?: Record<string, unknown>; movements?: Record<string, unknown> },
): Promise<Walk> {
    const bot = new StandIn();
    if (options.at) bot.entity.position = options.at.clone();
    options.setup?.(bot);
    pathfinder.pathfinder(bot as never);
    Object.assign(bot.pathfinder, options.pathfinder ?? {});
    if (options.stride) installStride(bot as unknown as BrickBot);
    // The rules of caution, as in game: the hands they are told to, and the path-finder's movements through them.
    if (options.rules) {
        enforceCaution();
        installHands(bot as unknown as BrickBot);
    }
    bot.pathfinder.setMovements(Object.assign(new pathfinder.Movements(bot as never), options.movements ?? {}));
    const resets: string[] = [];
    bot.on('path_reset', (reason: string) => resets.push(reason));
    let reached = false;
    bot.once('goal_reached', () => {
        reached = true;
    });
    bot.pathfinder.setGoal(goal instanceof Vec3 ? new pathfinder.goals.GoalBlock(goal.x, goal.y, goal.z) : goal);
    const result = { bot, resets, turns: 0, ticks: null as number | null, idle: 0 };
    let yaw = bot.entity.yaw;
    for (let tick = 0; tick < (options.limit ?? 600); tick++) {
        options.during?.(bot, tick);
        bot.physics.simulatePlayer(new PlayerState(bot, bot.controlState), bot.world).apply(bot);
        bot.emit('physicsTick');
        // The dig and the equip are promises: let them settle as the event loop of the game would.
        await Promise.resolve();
        if (!bot.controlState.forward) result.idle++;
        if (bot.controlState.forward && Math.abs(bot.entity.yaw - yaw) > 0.2) result.turns++;
        yaw = bot.entity.yaw;
        if (reached) {
            result.ticks = tick;
            break;
        }
    }
    return result;
}

test('a slanting walk goes in strides, quicker and without the zigzag', async () => {
    // Twenty blocks north for eight east: the nodes go straight and diagonal by turns.
    const goal = new Vec3(8, GROUND, -20);
    const nodeByNode = await walk(goal, { stride: false });
    const strides = await walk(goal, { stride: true });
    assert.ok(nodeByNode.ticks !== null && strides.ticks !== null, `reached: ${nodeByNode.ticks}, ${strides.ticks}`);
    assert.ok(strides.ticks < nodeByNode.ticks * 0.9, `${strides.ticks} ticks in strides against ${nodeByNode.ticks}`);
    assert.ok(strides.turns < nodeByNode.turns / 2, `${strides.turns} turns against ${nodeByNode.turns}`);
});

test('a long way thought out in stretches is walked on without a stop at the end of each', async () => {
    // Little time to think: each search gives a short stretch of the way (a timeout), as a walk of hundreds of blocks does in game.
    const goal = new Vec3(0, GROUND, -80);
    const options = { stride: false, limit: 1500, pathfinder: { thinkTimeout: 1, tickTimeout: 1 } };
    const stopping = await walk(goal, { ...options, pathfinder: { ...options.pathfinder, planAhead: false } });
    const ahead = await walk(goal, options);
    assert.ok(stopping.ticks !== null && ahead.ticks !== null, `reached: ${stopping.ticks}, ${ahead.ticks}`);
    assert.ok(ahead.idle < stopping.idle / 2, `${ahead.idle} ticks standing against ${stopping.idle}`);
});

test('against a wall at a position the server sent (z 32.3), a jump onto it does not go into it', async () => {
    // 32.3 - 0.3 is 31.999999999999996: without the game's margin the wall counted as entered already, and the body went into it.
    const wall = new Vec3(0, GROUND, 31);
    let entered = 0;
    const result = await walk(new Vec3(0, GROUND + 1, 31), {
        stride: false,
        at: new Vec3(0.5, GROUND, 32.3),
        setup: bot => bot.set(wall, STONE),
        during: bot => {
            const { y, z } = bot.entity.position;
            if (y < GROUND + 1 && z - 0.3 < wall.z + 1 - 1e-6) entered++;
        },
    });
    assert.ok(result.ticks !== null, 'reached');
    assert.equal(entered, 0, 'the body went into the wall');
});

test('a block put down beside the path leaves it as it was', async () => {
    const result = await walk(new Vec3(0, GROUND, -20), {
        stride: false,
        during: (bot, tick) => {
            if (tick === 10) bot.set(new Vec3(1, GROUND, -12), STONE);
        },
    });
    assert.ok(result.ticks !== null, 'reached');
    assert.deepEqual(result.resets, []);
});

test('a block put down on the path ahead is gone round without thinking the whole way out again', async () => {
    const result = await walk(new Vec3(0, GROUND, -30), {
        stride: false,
        during: (bot, tick) => {
            if (tick === 10) {
                bot.set(new Vec3(0, GROUND, -16), STONE);
                bot.set(new Vec3(0, GROUND + 1, -16), STONE);
            }
        },
    });
    assert.ok(result.ticks !== null, 'reached');
    assert.deepEqual(result.resets, []);
    assert.equal(result.bot.blockAt(new Vec3(0, GROUND, -16)).type, STONE, 'gone round, not dug through');
});

test('blocks dug on the way do not make the path-finder think the way out again', async () => {
    // A wall of stone across a tunnel: the way is through it.
    const result = await walk(new Vec3(0, GROUND, -12), {
        stride: false,
        setup: bot => {
            for (let z = -14; z <= 2; z++) {
                for (const x of [-1, 1]) for (const y of [GROUND, GROUND + 1]) bot.placed.set(new Vec3(x, y, z).toString(), STONE);
                bot.placed.set(new Vec3(0, GROUND + 2, z).toString(), STONE);
            }
            // Shut at both ends, and a wall across the middle.
            for (const z of [-14, 2, -6]) for (const y of [GROUND, GROUND + 1]) bot.placed.set(new Vec3(0, y, z).toString(), STONE);
        },
    });
    assert.ok(result.ticks !== null, 'reached');
    assert.equal(result.bot.blockAt(new Vec3(0, GROUND, -6)).type, AIR, 'dug through');
    assert.deepEqual(result.resets, []);
});

/** A spruce as the game grows one: a trunk of nine logs on dirt, and layers of leaves narrowing to a tip, with gaps between. */
function spruce(bot: StandIn): void {
    const log = data.blocksByName.spruce_log!.id;
    const leaves = data.blocksByName.spruce_leaves!.id;
    const put = (x: number, y: number, z: number, type: number) => bot.placed.set(new Vec3(x, y, z).toString(), type);
    for (let y = GROUND; y <= GROUND + 8; y++) put(0, y, 0, log);
    // Radius of each layer of leaves, from the tip down; a square without its corners.
    const layers: Record<number, number> = { 75: 0, 74: 1, 73: 2, 72: 1, 71: 2, 70: 3, 69: 1, 68: 2, 67: 3 };
    for (const [y, radius] of Object.entries(layers)) {
        for (let x = -radius; x <= radius; x++) {
            for (let z = -radius; z <= radius; z++) {
                if (radius > 0 && Math.abs(x) === radius && Math.abs(z) === radius) continue;
                if (x === 0 && z === 0 && Number(y) <= GROUND + 8) continue;
                put(x, Number(y), z, leaves);
            }
        }
    }
}

test('from the top of a spruce, the bot finds its way down to the foot', async () => {
    // Where a session of 2026-12-09 left it: on the leaves two blocks from the trunk, ten above its foot.
    const result = await walk(new pathfinder.goals.GoalNear(0, GROUND, 0, 2), { stride: false, rules: true, at: new Vec3(2.5, 74, 0.5), setup: spruce, limit: 1200 });
    assert.ok(result.ticks !== null, `stuck at ${result.bot.entity.position}, resets: ${result.resets.join(', ')}`);
});

test('from the top of a pillar of earth it put down itself, the bot comes down and walks off', async () => {
    const dirt = data.blocksByName.dirt!.id;
    const result = await walk(new Vec3(12, GROUND, -30), {
        stride: false,
        rules: true,
        at: new Vec3(0.5, GROUND + 3, 0.5),
        setup: bot => {
            for (let y = GROUND; y < GROUND + 3; y++) bot.placed.set(new Vec3(0, y, 0).toString(), dirt);
        },
    });
    assert.ok(result.ticks !== null, `stuck at ${result.bot.entity.position}, resets: ${result.resets.join(', ')}`);
});

test('a walk to a spot far under the feet never plans to dig the block the body stands on', async () => {
    // At the bottom of a short staircase in rock, the spot seventy blocks straight down: the search went on from the step
    // beside, and a step forward and down from there asked for the floor under the body, refusal after refusal.
    const { refusals } = await import('./hands.ts');
    const stone = data.blocksByName.stone!.id;
    const air = data.blocksByName.air!.id;
    const result = await walk(new pathfinder.goals.GoalNear(0, GROUND - 70, 1, 1), {
        stride: true,
        rules: true,
        at: new Vec3(0.5, GROUND - 8, 0.5),
        limit: 200,
        setup: bot => {
            for (let y = GROUND - 8; y < GROUND; y++) for (let x = -3; x <= 3; x++) for (let z = -3; z <= 4; z++) bot.placed.set(new Vec3(x, y, z).toString(), stone);
            const open: [number, number, number][] = [[0, -8, 0], [0, -7, 0], [0, -8, 1], [0, -7, 1], [0, -7, 2]];
            for (const [x, y, z] of open) bot.placed.set(new Vec3(x, GROUND + y, z).toString(), air);
        },
    });
    assert.equal(refusals(result.bot as never).count, 0);
});

test('out of shallow water onto a bank, past a wall at the corner, the bot climbs out square and walks on', async () => {
    // A lake shore: the body in the shallow edge of the water, where it flows towards a wall of sand three blocks high,
    // and the bank one block up past the wall's corner. Climbed out on the diagonal, the body stayed pressed against the
    // corner, the current holding it there, and never got over (seen in play). So did a swim on the diagonal past a block
    // at head height.
    const water = data.blocksByName.water!.id;
    const result = await walk(new Vec3(4, GROUND, -4), {
        stride: false,
        at: new Vec3(0.3, GROUND - 1, 0.3),
        limit: 400,
        setup: bot => {
            for (let x = -3; x <= 1; x++) for (let z = -3; z <= 3; z++) bot.placed.set(new Vec3(x, GROUND - 1, z).toString(), water);
            for (let x = -3; x <= 0; x++) for (let z = -3; z <= 3; z++) bot.metadata.set(new Vec3(x, GROUND - 1, z).toString(), 1);
            for (let y = GROUND - 1; y <= GROUND + 1; y++) bot.placed.set(new Vec3(0, y, -1).toString(), STONE);
            bot.placed.set(new Vec3(1, GROUND - 1, -1).toString(), STONE);
        },
    });
    assert.notEqual(result.ticks, null, `stood at ${result.bot.entity.position}`);
});

test('caught in a lava fall, the bot walks out of it by the shortest way', async () => {
    // Lava falling down a cliff, onto the bot: every step out of it is beside lava, and the rule that keeps a walk off lava
    // left no way at all. The bot stood in the fall.
    const lava = data.blocksByName.lava!.id;
    const result = await walk(new pathfinder.goals.GoalNear(6, GROUND, 0, 1), {
        stride: false,
        rules: true,
        limit: 400,
        setup: bot => {
            for (let y = GROUND; y <= GROUND + 3; y++) for (const z of [0, 1]) {
                bot.placed.set(new Vec3(0, y, z).toString(), lava);
                bot.metadata.set(new Vec3(0, y, z).toString(), 8);
            }
            for (let y = GROUND; y <= GROUND + 3; y++) for (let z = -1; z <= 2; z++) bot.placed.set(new Vec3(-1, y, z).toString(), STONE);
        },
    });
    assert.notEqual(result.ticks, null, `stood at ${result.bot.entity.position}`);
});

test('a way down a cliff never lands at the foot of a lava fall', async () => {
    // From the top of a cliff two blocks high, the short way down is a drop beside the foot of a fall of lava; any other
    // drop along the cliff is clear. Where a drop lands is seen by no step cost: it took the bot into the lava (seen in play).
    const lava = data.blocksByName.lava!.id;
    const air = data.blocksByName.air!.id;
    let burnt = false;
    const result = await walk(new pathfinder.goals.GoalBlock(2, GROUND - 2, 0), {
        stride: false,
        rules: true,
        at: new Vec3(-0.5, GROUND, 0.5),
        limit: 600,
        setup: bot => {
            // The low ground east of x 0, two blocks down; the lava at the cliff's foot, at z 1.
            for (let x = 0; x <= 6; x++) for (let z = -6; z <= 6; z++) for (let y = GROUND - 2; y < GROUND; y++) bot.placed.set(new Vec3(x, y, z).toString(), air);
            bot.placed.set(new Vec3(0, GROUND - 2, 1).toString(), lava);
            bot.metadata.set(new Vec3(0, GROUND - 2, 1).toString(), 8);
        },
        during: bot => {
            const feet = bot.entity.position.floored();
            const sides = [new Vec3(0, 0, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
            if ([0, 1].some(dy => sides.some(side => bot.blockAt(feet.offset(side.x, dy, side.z)).name === 'lava'))) burnt = true;
        },
    });
    assert.equal(burnt, false);
    assert.notEqual(result.ticks, null, `stood at ${result.bot.entity.position}`);
});

test('a fall costs the time the body hangs in the air: a drop dearer than a step, three blocks dearer than one', () => {
    // Off a ledge to the east, the ground one block down; to the west, three blocks down. A drop cost one step
    // whatever its height, and four blocks down came as cheap as a step on the flat.
    const bot = new StandIn();
    const air = data.blocksByName.air!.id;
    for (let z = -1; z <= 1; z++) {
        bot.placed.set(new Vec3(1, GROUND - 1, z).toString(), air);
        for (let y = GROUND - 3; y < GROUND; y++) bot.placed.set(new Vec3(-1, y, z).toString(), air);
    }
    pathfinder.pathfinder(bot as never);
    const movements = new pathfinder.Movements(bot as never);
    const moves = (movements as unknown as { getNeighbors(node: object): { x: number; y: number; z: number; cost: number }[] }).getNeighbors({ x: 0, y: GROUND, z: 0, remainingBlocks: 0 });
    const cost = (x: number, y: number, z = 0) => moves.find(move => move.x === x && move.y === y && move.z === z)?.cost;
    const step = cost(0, GROUND, 1);
    const one = cost(1, GROUND - 1);
    const three = cost(-1, GROUND - 3);
    assert.ok(step !== undefined && one !== undefined && three !== undefined, JSON.stringify(moves));
    assert.ok(one > step, `one block down ${one}, a step ${step}`);
    assert.ok(three > one, `three blocks down ${three}, one ${one}`);
});

/** The state of a block of the given kind, by its properties: a ladder's facing, a slab's half. */
function stateOf(name: string, properties: Record<string, string | boolean>): { type: number; metadata: number } {
    const block = Block.fromProperties(name, properties, 0);
    return { type: block.type, metadata: block.metadata };
}

/**
 * The tower of an End city, as it stands in the game (measured in one): a room whose ladder, against the wall to its east,
 * goes up through the floor of a shaft three blocks wide; in the shaft a bottom slab a block higher at each level, each
 * one diagonal from the one before it, round and round; the room on top floored a level above the last slab but one.
 */
function endTower(bot: StandIn): void {
    const put = (x: number, y: number, z: number, block: { type: number; metadata: number }) => {
        bot.placed.set(new Vec3(x, y, z).toString(), block.type);
        bot.metadata.set(new Vec3(x, y, z).toString(), block.metadata);
    };
    const stone = { type: STONE, metadata: 0 };
    const air = { type: AIR, metadata: 0 };
    const ladder = stateOf('ladder', { facing: 'west', waterlogged: false });
    const slab = stateOf('purpur_slab', { type: 'bottom', waterlogged: false });
    const inside = (x: number, z: number) => Math.abs(x) <= 1 && Math.abs(z) <= 1;
    // The room: its floor is the stone under GROUND, the ladder at (1, 0) against stone to the east and the north.
    for (let y = GROUND; y < GROUND + 3; y++) {
        put(1, y, 0, ladder);
        put(2, y, 0, stone);
        put(1, y, -1, stone);
    }
    // The floor of the shaft, the walls round it, and the floor of the room on top, each open over the shaft.
    const top = GROUND + 15;
    for (let x = -4; x <= 4; x++) {
        for (let z = -4; z <= 4; z++) {
            if (!inside(x, z)) put(x, GROUND + 3, z, stone);
            if (!inside(x, z)) put(x, top, z, stone);
            if (Math.max(Math.abs(x), Math.abs(z)) === 2) for (let y = GROUND + 4; y < top; y++) put(x, y, z, stone);
        }
    }
    // The spiral: south, west, north, east, a level up each time, and the last two stacked under the room on top.
    const round = [new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(0, 0, -1), new Vec3(1, 0, 0)];
    for (let level = 0; level < 12; level++) put(round[level % 4].x, GROUND + 3 + level, round[level % 4].z, slab);
    put(1, top, 0, slab);
    void air;
}

test.skip('DEBUG up the ladder of an End city tower from beside it', async () => {
    for (const at of [new Vec3(1.5, GROUND, 0.5), new Vec3(1.5, GROUND, 1.5), new Vec3(2.5, GROUND, 1.5), new Vec3(0.5, GROUND, 0.5)]) {
        const result = await walk(new pathfinder.goals.GoalBlock(1, GROUND + 3, 0), { stride: true, at, setup: endTower, limit: 400, movements: { canDig: false, allow1by1towers: false } });
        console.log('from', at.toString(), 'ticks', result.ticks, 'at', result.bot.entity.position.toString(), result.resets.join(','));
    }
});

test('DEBUG up the spiral of an End city tower', async () => {
    let last = '';
    const result = await walk(new pathfinder.goals.GoalBlock(0, GROUND + 15, -1), { stride: true, at: new Vec3(1.5, GROUND, 0.5), setup: endTower, limit: 300, movements: { canDig: false, allow1by1towers: false },
        during: (bot, tick) => {
            if (tick === 0) bot.on('path_update', (r: { status: string; path: { x: number; y: number; z: number }[] }) => console.log('path', r.status, r.path.map(n => `${n.x},${n.y},${n.z}`).join(' ')));
            const line = `${bot.entity.position.x.toFixed(2)},${bot.entity.position.y.toFixed(2)},${bot.entity.position.z.toFixed(2)} ${Object.entries(bot.controlState).filter(([, v]) => v).map(([k]) => k).join('+')}`;
            if (line !== last && tick % 5 === 0) console.log(tick, line);
            last = line;
        } });
    console.log('spiral ticks', result.ticks, 'at', result.bot.entity.position.toString(), result.resets.join(','));
});

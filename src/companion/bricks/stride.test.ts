// A walk that looks like a player's: strides worked out in the physics the bot walks by, over a
// flat world of stone, along paths shaped as the path-finder gives them.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import prismarineBlock from 'prismarine-block';
import { Vec3 } from 'vec3';
import { type PathNode, planStride, type SimBody, type StrideWorld } from './stride.ts';

const require = createRequire(import.meta.url);
const { Physics, PlayerState } = require('prismarine-physics');

const VERSION = '1.21.6';
const data = minecraftData(VERSION);
const Block = prismarineBlock(VERSION);
const GROUND = 64;

/** Stone under the ground level, air above; `walls` are columns of stone standing on it. */
function flat(walls: ReadonlySet<string> = new Set()) {
    return {
        getBlock: (position: Vec3) => {
            const { x, y, z } = position.floored();
            const stone = y < GROUND || (y < GROUND + 2 && walls.has(`${x},${z}`));
            const block = new Block(data.blocksByName[stone ? 'stone' : 'air']!.id, 0, 0);
            block.position = position.floored();
            return block;
        },
    };
}

/** A world to stride over: a player standing still at `at`, and cells a rule keeps the walk off. */
function world(at: Vec3, keptOff: ReadonlySet<string> = new Set(), walls: ReadonlySet<string> = new Set()): StrideWorld & { ticks: number } {
    const blocks = flat(walls);
    const physics = Physics(data, blocks);
    const player = {
        entity: { position: at, velocity: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: true, elytraFlying: false, yaw: 0, pitch: 0, effects: {} },
        jumpTicks: 0,
        jumpQueued: false,
        fireworkRocketDuration: 0,
        version: VERSION,
        inventory: { slots: [] },
    };
    const stats = {
        ticks: 0,
        body: (): SimBody => new PlayerState(player, { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false }),
        step: (body: SimBody) => {
            stats.ticks++;
            physics.simulatePlayer(body, blocks);
        },
        open: (x: number, y: number, z: number) => y === GROUND && !walls.has(`${x},${z}`) && !keptOff.has(`${x},${z}`),
    };
    return stats;
}

/** Path nodes over the ground, at the centre of each block, as the path-finder leaves them. */
function path(cells: readonly (readonly [number, number])[]): PathNode[] {
    return cells.map(([x, z]) => ({ x: x + 0.5, y: GROUND, z: z + 0.5, hash: `${x},${GROUND},${z}`, toBreak: [], toPlace: [] }));
}

const START = new Vec3(0.5, GROUND, 0.5);
const line = (length: number) => Array.from({ length }, (_, i) => [0, -(i + 1)] as const);
/** The path-finder's way along a diagonal: a step east, a step north, and so on. */
const staircase = (length: number) => Array.from({ length }, (_, i) => [Math.ceil((i + 1) / 2), -Math.floor((i + 1) / 2)] as const);
/** Six blocks east, then north. */
const corner = [...Array.from({ length: 6 }, (_, i) => [i + 1, 0] as const), ...Array.from({ length: 6 }, (_, i) => [6, -(i + 1)] as const)];

test('down a straight way, the stride aims far ahead and sprints', () => {
    const stride = planStride(world(START), path(line(24)), true);
    assert.ok(stride, 'a stride');
    assert.equal(stride.at, 20);
    assert.equal(stride.sprint, true);
});

test('a diagonal is crossed in one line, not by the zigzag of the nodes', () => {
    const stride = planStride(world(START), path(staircase(16)), true);
    assert.ok(stride && stride.at >= 10, `aimed at ${stride?.at}`);
    // The heading is the diagonal's, half way between east and north.
    assert.ok(Math.abs(stride.yaw - Math.atan2(-1, 1)) < 0.2, `yaw ${stride.yaw}`);
});

test('a corner is cut only where the rules let the walk go', () => {
    const free = planStride(world(START), path(corner), true);
    assert.ok(free && free.at > 6, `free ground: aimed at ${free?.at}`);
    // The inside of the corner is kept off (a field, say): the stride goes no further than the corner itself.
    const inside = new Set<string>();
    for (let x = 1; x <= 6; x++) for (let z = -6; z <= -1; z++) inside.add(`${x},${z}`);
    const kept = planStride(world(START, inside), path(corner), true);
    assert.ok(kept && kept.at <= 5, `kept off the inside: aimed at ${kept?.at}`);
});

test('a wall inside the corner is gone round by the path, not run into', () => {
    // Stone inside the corner, a block in from its edges: a line to a node past the second one north runs into it.
    const walls = new Set<string>();
    for (let x = 2; x <= 5; x++) for (let z = -5; z <= -2; z++) walls.add(`${x},${z}`);
    const stride = planStride(world(START, new Set(), walls), path(corner), true);
    assert.ok(stride && stride.at >= 5 && stride.at <= 7, `aimed at ${stride?.at}`);
});

test('hungry, the stride walks', () => {
    const stride = planStride(world(START), path(line(12)), false);
    assert.ok(stride && !stride.sprint);
});

test('the last node and nodes with work to do are left to the path-finder', () => {
    assert.equal(planStride(world(START), path(line(1)), true), null);
    const dig = path(line(12)).map((node, i) => (i === 2 ? { ...node, toBreak: [{}] } : node));
    const stride = planStride(world(START), dig, true);
    assert.ok(!stride || stride.at < 2, `aimed at ${stride?.at}`);
});

test('the search stays within a tick', () => {
    const w = world(START);
    const started = performance.now();
    planStride(w, path(staircase(30)), true);
    const took = performance.now() - started;
    assert.ok(took < 50, `${took.toFixed(1)} ms for ${w.ticks} ticks simulated`);
});

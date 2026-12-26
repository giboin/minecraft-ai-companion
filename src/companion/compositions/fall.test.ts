import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { pourAt, takeBack, wallToPut, wetsLanding } from './fall.ts';
import type { CompanionBot } from './shared.ts';

test('the water poured under a fall is taken back once the look has reached the server, and checked gone', async () => {
    const cell = new Vec3(4, 34, 144);
    let water = true;
    // The look the server knows: sent with the tick after a turn of the head.
    let turned = false;
    let sent = false;
    const bot = {
        inventory: { items: () => [{ name: 'bucket' }] },
        heldItem: { name: 'bucket' },
        equip: async () => {},
        lookAtNow: async () => {
            turned = true;
            sent = false;
        },
        waitForTicks: async () => {
            if (turned) sent = true;
        },
        activateItem: () => {
            if (sent) water = false;
        },
        blockAt: () => ({ name: water ? 'water' : 'air' }),
    } as unknown as CompanionBot;
    await takeBack(bot, cell);
    assert.equal(water, false);
});

test('the walk under way is stopped before the water is taken back: its look would be the one the server gets', async () => {
    let water = true;
    // A walk turns the head to its way every tick while it has a goal.
    let goal: unknown = { walking: true };
    let looking = false;
    const bot = {
        inventory: { items: () => [{ name: 'bucket' }] },
        heldItem: { name: 'bucket' },
        pathfinder: { setGoal: (next: unknown) => void (goal = next) },
        clearControlStates: () => {},
        equip: async () => {},
        lookAtNow: async () => void (looking = true),
        waitForTicks: async () => {
            if (goal) looking = false;
        },
        activateItem: () => {
            if (looking) water = false;
        },
        blockAt: () => ({ name: water ? 'water' : 'air' }),
    } as unknown as CompanionBot;
    await takeBack(bot, new Vec3(4, 30, 144));
    assert.equal(water, false);
    assert.equal(goal, null);
});

test('the water is taken back from its source beside where it was poured, not from the stream it left under the fall', async () => {
    const poured = new Vec3(4, 34, 144);
    const source = poured.offset(1, 0, 0);
    let water = true;
    let looked: Vec3 | null = null;
    const bot = {
        inventory: { items: () => [{ name: 'bucket' }] },
        heldItem: { name: 'bucket' },
        equip: async () => {},
        lookAtNow: async (at: Vec3) => void (looked = at),
        waitForTicks: async () => {},
        activateItem: () => {
            if (looked && looked.floored().equals(source)) water = false;
        },
        blockAt: (at: Vec3) => {
            if (!water) return { name: 'air', getProperties: () => ({}) };
            if (at.equals(source)) return { name: 'water', getProperties: () => ({ level: 0 }) };
            if (at.equals(poured)) return { name: 'water', getProperties: () => ({ level: 1 }) };
            return { name: 'air', getProperties: () => ({}) };
        },
    } as unknown as CompanionBot;
    await takeBack(bot, poured);
    assert.equal(water, false);
});

const full = [[0, 0, 0, 1, 1, 1]];
const stair = (waterlogged = false) => ({ name: 'purpur_stairs', boundingBox: 'block', shapes: [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 1, 1, 0.5]], getProperties: () => ({ waterlogged }) });
const purpur = { name: 'purpur_block', boundingBox: 'block', shapes: full, getProperties: () => ({}) };
const air = { name: 'air', boundingBox: 'empty', shapes: [], getProperties: () => ({}) };
const world = (blocks: Record<string, object>) => ({ blockAt: (at: Vec3) => blocks[`${at.x},${at.y},${at.z}`] ?? air }) as unknown as CompanionBot;

test('water poured on a stair goes into it, under the feet, and one already full takes none: a block low enough under it takes it round them', () => {
    assert.equal(wetsLanding(stair()), false);
    assert.equal(wetsLanding(stair(true)), false);
    assert.equal(wetsLanding(purpur), true);
    assert.equal(wetsLanding({ name: 'purpur_slab', boundingBox: 'block', shapes: [[0, 0, 0, 1, 0.5, 1]], getProperties: () => ({ waterlogged: false }) }), true);
    assert.equal(wetsLanding(air), false);
});

test('a fall coming down on the edge of a stair pours on the block beside it that the body also stands over', () => {
    const bot = world({ '10,73,5': stair(), '11,73,5': purpur });
    const pour = pourAt(bot, new Vec3(10.8, 76, 5.5), 74);
    assert.ok(pour);
    assert.deepEqual(pour.water, new Vec3(11, 74, 5));
    assert.equal(Math.floor(pour.aim.x), 11);
    assert.equal(pour.aim.y, 74);
});

test('a fall onto a stair with nothing beside it to pour on aims at a wall where the feet come down, the water going in front of it', () => {
    const bot = world({ '10,73,5': stair(), '10,74,4': purpur });
    const pour = pourAt(bot, new Vec3(10.5, 76, 5.5), 74);
    assert.ok(pour);
    assert.deepEqual(pour.water, new Vec3(10, 74, 5));
    assert.deepEqual(pour.aim, new Vec3(10.5, 74.5, 5));
});

test('a fall onto a stair alone has nowhere to pour that wets the feet', () => {
    assert.equal(pourAt(world({ '10,73,5': stair() }), new Vec3(10.5, 76, 5.5), 74), null);
});

test('a fall onto a roof of stairs puts a wall down on a stair the body is not over, and pours against its side', () => {
    const blocks: Record<string, object> = {};
    for (let x = 8; x <= 12; x++) for (let z = 3; z <= 7; z++) blocks[`${x},73,${z}`] = stair();
    const bot = world(blocks);
    const at = new Vec3(10.5, 76, 5.5);
    assert.equal(pourAt(bot, at, 74), null);
    const put = wallToPut(bot, at, 74);
    assert.ok(put);
    assert.deepEqual(put.water, new Vec3(10, 74, 5));
    assert.equal(put.against.y, 73);
    assert.equal(Math.abs(put.against.x - 10) + Math.abs(put.against.z - 5), 1);
});

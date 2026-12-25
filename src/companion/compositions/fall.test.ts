import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { takeBack } from './fall.ts';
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

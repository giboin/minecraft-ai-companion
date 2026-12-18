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

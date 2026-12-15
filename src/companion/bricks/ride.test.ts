// The ground under a horse: where it stands, steps up and drops, on blocks given by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyOf, footing } from './ride.ts';
import type { BrickBot } from './types.ts';

const FULL = [[0, 0, 0, 1, 1, 1]];
const FENCE = [[0.375, 0, 0.375, 0.625, 1.5, 0.625]];

/** A world of stone at y 63 and below, with `blocks` ("x,y,z" -> name and shapes) on top. */
function world(blocks: Record<string, { name: string; shapes: number[][] }> = {}): BrickBot {
    return {
        registry: { entitiesByName: { horse: { width: 1.3964844, height: 1.6 } } },
        blockAt: (at: { x: number; y: number; z: number }) => blocks[`${at.x},${at.y},${at.z}`] ?? (at.y <= 63 ? { name: 'stone', shapes: FULL } : { name: 'air', shapes: [] }),
    } as unknown as BrickBot;
}
const horse = (bot: BrickBot) => bodyOf(bot, 'horse');

test('a horse stands on the ground, steps up a block, and drops down a few', () => {
    const flat = world();
    assert.deepEqual(footing(flat, 0, 0, 64, horse(flat)), { y: 64, hazard: null });
    const step = world({ '0,64,0': { name: 'stone', shapes: FULL } });
    // Wider than a block: one corner of it on the step is standing on the step.
    assert.equal(footing(step, 0, 0, 64, horse(step))?.y, 65);
    const ledge = world();
    assert.equal(footing(ledge, 0, 0, 66, horse(ledge))?.y, 64);
    assert.equal(footing(ledge, 0, 0, 70, horse(ledge)), null);
});

test('a wall two high, a fence and a low ceiling stop it; water is told', () => {
    const wall = world({ '0,64,0': { name: 'stone', shapes: FULL }, '0,65,0': { name: 'stone', shapes: FULL } });
    assert.equal(footing(wall, 0, 0, 64, horse(wall)), null);
    const fence = world({ '0,64,0': { name: 'oak_fence', shapes: FENCE } });
    assert.equal(footing(fence, 0, 0, 64, horse(fence)), null);
    // Room for the horse, none for the head of its rider.
    const low = world({ '0,66,0': { name: 'stone', shapes: FULL } });
    assert.equal(footing(low, 0.5, 0.5, 64, horse(low)), null);
    const pond = world({ '0,63,0': { name: 'water', shapes: [] }, '0,62,0': { name: 'water', shapes: [] } });
    assert.equal(footing(pond, 0, 0, 64, horse(pond))?.hazard, 'water');
});

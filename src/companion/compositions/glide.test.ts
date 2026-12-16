// The block a flight comes down on: open ground near the goal, never a tree's crown or lava, and dry ground a little further
// rather than water, unless the goal is out at sea.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { landingNear } from './glide.ts';
import type { CompanionBot } from './shared.ts';

/** Ground at y 63 everywhere, of `ground(x, z)`, air above. */
function land(ground: (x: number, z: number) => string): CompanionBot {
    return {
        game: { dimension: 'overworld', minY: -64, height: 384 },
        blockAt: (at: Vec3) => {
            const name = at.y === 63 ? ground(at.x, at.z) : at.y < 63 ? 'stone' : 'air';
            return { name, boundingBox: name === 'air' || name === 'water' || name === 'lava' ? 'empty' : 'block' };
        },
    } as unknown as CompanionBot;
}

test('the goal itself, on open grass', () => {
    assert.deepEqual(landingNear(land(() => 'grass_block'), { x: 10.5, z: 20.5 }, 100), { x: 10, y: 63, z: 20 });
});

test('a tree crown or lava at the goal: the nearest ground beside it', () => {
    const cell = landingNear(land((x, z) => (Math.abs(x - 10) <= 2 && Math.abs(z - 20) <= 2 ? (x === 10 ? 'lava' : 'oak_leaves') : 'grass_block')), { x: 10.5, z: 20.5 }, 100);
    assert.ok(cell);
    assert.ok(Math.max(Math.abs(cell.x - 10), Math.abs(cell.z - 20)) === 3);
});

test('only water near a goal on land: dry ground further off; a goal at sea: the water', () => {
    // A tree on an islet in a pond thirteen blocks wide: its crown is no landing, the water round it is the last resort.
    const pond = landingNear(land((x, z) => (x === 10 && z === 20 ? 'oak_leaves' : Math.hypot(x - 10, z - 20) < 13 ? 'water' : 'grass_block')), { x: 10.5, z: 20.5 }, 100);
    assert.ok(pond && Math.hypot(pond.x - 10, pond.z - 20) >= 13);
    const sea = landingNear(land((x, z) => (Math.hypot(x - 10, z - 20) < 30 ? 'water' : 'grass_block')), { x: 10.5, z: 20.5 }, 100);
    assert.deepEqual(sea, { x: 10, y: 63, z: 20 });
});

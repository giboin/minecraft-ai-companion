// What the bot takes for seen when it looks for a block to mine: enough that it never goes for
// a block through a shaft of rock or a dive, and that exploring and mining agree on it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { inSight, type CompanionBot } from './shared.ts';

/** A world of stone, with the cells named by "x,y,z" set to something else. */
function bot(cells: Record<string, string>): CompanionBot {
    const empty = new Set(['air', 'water', 'lava']);
    return {
        blockAt(at: Vec3) {
            const name = cells[`${at.x},${at.y},${at.z}`] ?? 'stone';
            return { name, boundingBox: empty.has(name) ? 'empty' : 'block' };
        },
    } as unknown as CompanionBot;
}

const here = new Vec3(0, 64, 0);

test('a buried block is seen close by and level, not eight blocks down at the end of a shaft', () => {
    assert.equal(inSight(bot({}), new Vec3(2, 63, 0), here), true);
    assert.equal(inSight(bot({}), new Vec3(0, 61, 0), here), true);
    assert.equal(inSight(bot({}), new Vec3(0, 56, 0), here), false);
});

test('an exposed block is seen from further, down to the height of a cave', () => {
    assert.equal(inSight(bot({ '0,57,0': 'air' }), new Vec3(0, 56, 0), here), true);
    assert.equal(inSight(bot({ '20,64,0': 'air' }), new Vec3(20, 63, 0), here), true);
});

test('what lies under a lake is not seen, in its bed or in a cave below it, unless the water is shallow', () => {
    // A cave floor 8 blocks down, under a column of water: exposed, but a dive away.
    const lake = bot({ '0,57,0': 'air', '0,58,0': 'water', '0,59,0': 'water', '0,60,0': 'water', '0,61,0': 'water', '0,62,0': 'water', '0,63,0': 'water' });
    assert.equal(inSight(lake, new Vec3(0, 56, 0), here), false);
    // The bed of a shallow pool, clay and sand and gravel: within a few blocks.
    const pool = bot({ '2,63,0': 'water', '2,64,0': 'air' });
    assert.equal(inSight(pool, new Vec3(2, 62, 0), here), true);
});

test('a bed under a few blocks of water is seen from afar, one under a deep lake is not', () => {
    const far = new Vec3(20, 98, 0);
    const up = new Vec3(0, 100, 0);
    // Clay a metre down in a pool: waded to, whatever the distance.
    assert.equal(inSight(bot({ '20,99,0': 'water', '20,100,0': 'air' }), far, up), true);
    // Eight blocks of water over it: a dive.
    const deep = Object.fromEntries([99, 100, 101, 102, 103, 104, 105, 106].map(y => [`20,${y},0`, 'water']));
    assert.equal(inSight(bot({ ...deep, '20,107,0': 'air' }), far, up), false);
});

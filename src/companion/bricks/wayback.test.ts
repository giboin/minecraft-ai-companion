// The way back up against small worlds of blocks: what it lets the bot dig, and what it keeps.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type CellView, cutsWayBack, stepBeside } from './wayback.ts';

type Box = readonly [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];

/** A world of air with these boxes of stone in it, and the cells to dig out of them. */
function world(...stone: Box[]) {
    const solid = new Set<string>();
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    for (const [x0, x1, y0, y1, z0, z1] of stone) {
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) solid.add(key(x, y, z));
    }
    const view: CellView = (x, y, z) => (solid.has(key(x, y, z)) ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' });
    const carve = (x: number, y: number, z: number) => void solid.delete(key(x, y, z));
    const cuts = (x: number, y: number, z: number) => cutsWayBack(view, { x, y, z });
    return { view, carve, cuts };
}

test('way back: a hole one block deep is dug, a second block under it is not, unless a step is dug beside it first', () => {
    const field = world([-8, 8, 55, 63, -8, 8]);
    assert.equal(field.cuts(0, 63, 0), null);
    field.carve(0, 63, 0);
    assert.match(field.cuts(0, 62, 0) ?? '', /could not be climbed out of|get back up/);
    const step = stepBeside(field.view, { x: 0, y: 62, z: 0 });
    assert.ok(step);
    assert.equal(step.y, 63);
    field.carve(step.x, step.y, step.z);
    assert.equal(field.cuts(0, 62, 0), null);
});

test('way back: the steps of a staircase are not dug under, its next step is dug, and a way beside it is', () => {
    const ground = world([-4, 14, 40, 70, -4, 4]);
    // Down to the east, a block lower each step, three high.
    for (let k = 0; k <= 8; k++) for (let dy = 0; dy < 3; dy++) ground.carve(k, 71 - k + dy, 0);
    // Under the fourth step, its floor.
    assert.match(ground.cuts(4, 66, 0) ?? '', /floor of the way/);
    // The next step down: the cells over its floor first, then the block in front of the feet.
    ground.carve(9, 64, 0);
    ground.carve(9, 63, 0);
    assert.equal(ground.cuts(9, 62, 0), null);
    // Back west under the stairs, one block to the side: rock under rock.
    assert.equal(ground.cuts(4, 63, 1), null);
    assert.equal(ground.cuts(4, 64, 1), null);
});

test('way back: a bridge one block wide is not cut, a gallery is dug ahead, a pillar is taken down from its top', () => {
    // Two cliffs and a bridge between them, over a void.
    const gap = world([-8, -3, 50, 63, -3, 3], [3, 8, 50, 63, -3, 3], [-2, 2, 63, 63, 0, 0]);
    assert.match(gap.cuts(0, 63, 0) ?? '', /floor of the way/);
    // A gallery two high in the rock: the block in front of the feet, its head cell already open.
    const rock = world([-8, 8, 50, 70, -8, 8]);
    for (let x = -3; x <= 0; x++) for (const y of [60, 61]) rock.carve(x, y, 0);
    rock.carve(1, 61, 0);
    assert.equal(rock.cuts(1, 60, 0), null);
    // Alone on the ground, three high: coming down it block by block.
    const pillar = world([-6, 6, 55, 63, -6, 6], [0, 0, 64, 66, 0, 0]);
    assert.equal(pillar.cuts(0, 66, 0), null);
    assert.equal(pillar.cuts(0, 64, 0), null);
});

test('way back: the thin roof of a cave in the open is no way of its own, the walk goes round the hole', () => {
    const roofed = world([-8, 8, 63, 63, -8, 8], [-8, 8, 40, 50, -8, 8]);
    assert.equal(roofed.cuts(0, 63, 0), null);
});

test('way back: up in a tree, the bot comes down it, the crown no way back anyone needs', () => {
    const leaves = new Set(['0,73,0', '1,73,0', '-1,73,0', '0,73,1', '0,73,-1', '0,72,0', '0,71,0']);
    const view: CellView = (x, y, z) =>
        leaves.has(`${x},${y},${z}`) ? { name: 'spruce_leaves', boundingBox: 'block' } : y < 64 ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' };
    leaves.delete('0,73,0');
    assert.equal(cutsWayBack(view, { x: 0, y: 72, z: 0 }), null);
});

test('way back: the first step of a staircase at the foot of a tree is dug, its crown no way back', () => {
    // Ground at 63, a tree beside the spot: leaves at 65 a block off, a crown one stands on.
    const leaves = new Set(['2,65,0', '2,65,1', '1,65,1']);
    const view: CellView = (x, y, z) =>
        leaves.has(`${x},${y},${z}`) ? { name: 'oak_leaves', boundingBox: 'block' } : y <= 63 ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' };
    assert.equal(cutsWayBack(view, { x: 1, y: 63, z: 0 }), null);
});

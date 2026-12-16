import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { type LookAssets, structureLooks } from './block_looks.ts';

const assets = createRequire(import.meta.url)('minecraft-assets')('26.1') as LookAssets;
const named = (name: string) => (name === 'fence' ? 'oak_fence' : name);

test('a fence joins the fences beside it and stands alone elsewhere', () => {
    const { cells } = structureLooks(assets, [
        { x: 0, y: 0, z: 0, block: 'fence' },
        { x: 1, y: 0, z: 0, block: 'fence' },
        { x: 5, y: 0, z: 0, block: 'fence' },
    ], named);
    assert.equal(cells[0], 'oak_fence[east=true,north=false,south=false,west=false]');
    assert.equal(cells[2], 'oak_fence[east=false,north=false,south=false,west=false]');
});

test('a stair turns the way the pattern faces it, forward being north', () => {
    const { cells } = structureLooks(assets, [{ x: 0, y: 0, z: 0, block: 'oak_stairs', facing: 'forward' }], named);
    assert.equal(cells[0], 'oak_stairs[facing=north]');
});

test('a full block hides the faces against it, air has no look', () => {
    const { looks, cells } = structureLooks(assets, [
        { x: 0, y: 0, z: 0, block: 'stone' },
        { x: 1, y: 0, z: 0, block: 'air' },
    ], named);
    const stone = looks[cells[0] ?? ''];
    assert.equal(stone?.full, true);
    assert.equal(stone?.faces.length, 6);
    assert.deepEqual(new Set(stone?.faces.map(face => face.hiddenBy)), new Set(['up', 'down', 'left', 'right', 'forward', 'back']));
    assert.equal(cells[1], null);
});

test('a face takes its corners in the cell and its texture by name', () => {
    const { looks, cells } = structureLooks(assets, [{ x: 0, y: 0, z: 0, block: 'grass_block' }], named);
    const top = looks[cells[0] ?? '']?.faces.find(face => face.texture === 'block/grass_block_top');
    assert.ok(top);
    assert.ok(top.corners.every(([, up]) => up === 1));
    assert.equal(top.tint, '#91bd59');
});

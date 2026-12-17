// Which source a bucket is filled from: the top of its pool, open above.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liddedSource, workable } from './shared.ts';

test('a source under stone or under more of its water is not filled from, the top of a pool is', () => {
    const water = workable('water');
    assert.equal(liddedSource(water, { name: 'air', boundingBox: 'empty' }), false);
    assert.equal(liddedSource(water, { name: 'stone', boundingBox: 'block' }), true);
    assert.equal(liddedSource(water, { name: 'water', boundingBox: 'empty' }), true);
    assert.equal(liddedSource(workable('lava'), { name: 'stone', boundingBox: 'block' }), true);
    // Ore is no source: nothing it has above matters.
    assert.equal(liddedSource('iron_ore', { name: 'stone', boundingBox: 'block' }), false);
});

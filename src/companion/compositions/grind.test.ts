import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atCrusher, bladeFor } from './grind.ts';

test('at a crusher, what it weakened is finished by hand, the blade for one that stands up to the fist, the rest wait for the button', () => {
    const none = new Map<number, number>();
    // Nothing crushed yet: the button, never the blade on what the crusher brings down for free.
    assert.deepEqual(atCrusher([1, 2], new Set(), none), { act: 'press' });
    // One was in it during the crushing: struck first, or the next crushing kills it and nothing drops.
    assert.deepEqual(atCrusher([1, 2], new Set([2]), none), { act: 'fist', id: 2 });
    // It stood up to the blows a weakened one dies of (a baby zombie, its head under the block): the blade.
    assert.deepEqual(atCrusher([3, 4], new Set([4]), new Map([[4, 4]])), { act: 'blade', id: 4 });
    assert.deepEqual(atCrusher([], new Set(), none), { act: 'wait' });
});

test('the blade comes out for a mob that stood up to four fist blows: the game does not tell how hurt a mob is', () => {
    assert.deepEqual([0, 3, 4].map(bladeFor), [false, false, true]);
});

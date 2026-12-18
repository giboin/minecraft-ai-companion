import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bladeFor } from './grind.ts';

test('the blade comes out for a mob that stood up to four fist blows: the game does not tell how hurt a mob is', () => {
    assert.deepEqual([0, 3, 4].map(bladeFor), [false, false, true]);
});

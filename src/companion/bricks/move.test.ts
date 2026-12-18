import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goalFor } from './move.ts';

test('a walk beside a block ends within reach of it, never in its column: on it, it cannot be dug', () => {
    const goal = goalFor({ beside: { x: 5, y: 10, z: 5 }, within: 4 });
    // Standing on it, at the bottom of a shaft one block wide: not there yet.
    assert.equal(goal.isEnd({ x: 5, y: 11, z: 5 } as never), false);
    assert.equal(goal.isEnd({ x: 5, y: 11, z: 7 } as never), true);
    assert.equal(goal.isEnd({ x: 5, y: 11, z: 12 } as never), false);
});

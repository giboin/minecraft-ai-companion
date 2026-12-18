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

test('a walk up to a cell does not end on the cells named: a block still to put down under the feet', () => {
    const goal = goalFor({ cell: { x: 4, y: 33, z: 145 }, within: 3, notOn: [{ x: 4, y: 33, z: 144 }] });
    // In the pit above the hopper still to come: not there.
    assert.equal(goal.isEnd({ x: 4, y: 34, z: 144 } as never), false);
    assert.equal(goal.isEnd({ x: 4, y: 34, z: 146 } as never), true);
});

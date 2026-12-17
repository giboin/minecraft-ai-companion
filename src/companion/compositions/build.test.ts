// Stepping aside before digging the block under one's feet, in the rock of the fake game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from '../fake_game.ts';
import type { Position } from '../types.ts';
import { floodingFrom, spotsAside } from './build.ts';

/**
 * The fake game's rock, with cells dug out of it. Its bot stands far away: the fake game keeps
 * a cell open beside it, which would be a way aside here.
 */
function rock(dug: readonly Position[]) {
    const game = new FakeGame();
    game.here = { x: 100, y: 64, z: 100 };
    for (const cell of dug) game.dug.add(`${cell.x},${cell.y},${cell.z}`);
    return (cell: Position) => {
        const name = game.blockAt(cell);
        return { name, boundingBox: data.isWalkThrough(name) ? 'empty' : 'block' };
    };
}

/**
 * A stairway going north, one block wide, as a room is reached from the surface: each step a
 * block lower than the one before. The bot stands at its bottom, on the block to dig next.
 */
const STAIRWAY: Position[] = [
    { x: 0, y: 64, z: 0 }, { x: 0, y: 65, z: 0 },
    { x: 0, y: 63, z: -1 }, { x: 0, y: 64, z: -1 },
    { x: 0, y: 62, z: -2 }, { x: 0, y: 63, z: -2 }, { x: 0, y: 64, z: -2 },
];
const BOTTOM = { x: 0, y: 62, z: -2 };

test('at the bottom of a stairway, the way aside is the last step, a block higher', () => {
    assert.deepEqual(spotsAside(rock(STAIRWAY), BOTTOM, new Set()), [{ x: 0, y: 63, z: -1 }]);
});

test('a step up needs room for the jump above the head', () => {
    const low = STAIRWAY.filter(cell => !(cell.z === -2 && cell.y === 64));
    assert.deepEqual(spotsAside(rock(low), BOTTOM, new Set()), []);
});

test('a spot level with the feet comes before a step, and ground about to be dug comes last', () => {
    const level = { x: 1, y: 62, z: -2 };
    const dug = [...STAIRWAY, level, { ...level, y: 63 }];
    assert.deepEqual(spotsAside(rock(dug), BOTTOM, new Set()), [level, { x: 0, y: 63, z: -1 }]);
    assert.deepEqual(spotsAside(rock(dug), BOTTOM, new Set(['1,61,-2'])), [{ x: 0, y: 63, z: -1 }, level]);
});

test('no step up or down past a corner', () => {
    const corner = [...STAIRWAY, { x: 1, y: 63, z: -1 }, { x: 1, y: 64, z: -1 }];
    assert.ok(!spotsAside(rock(corner), BOTTOM, new Set()).some(spot => spot.x === 1));
});

test('a step of its own in the water of the room being dug is dug, water elsewhere stops the dig', () => {
    const cell = { x: 0, y: 64, z: 0 };
    const room = new Set(['0,64,0', '1,64,0']);
    const wetRoom = (at: Position) => at.x === 1 && at.y === 64 && at.z === 0;
    assert.equal(floodingFrom(cell, wetRoom, room, true), undefined);
    // The same water beside a block that was there before: the rule of the dig holds.
    assert.deepEqual(floodingFrom(cell, wetRoom, room, false), { x: 1, y: 64, z: 0 });
    // Water outside the room, beside a step of its own: it would come in.
    const wetRock = (at: Position) => at.x === -1 && at.y === 64 && at.z === 0;
    assert.deepEqual(floodingFrom(cell, wetRock, room, true), { x: -1, y: 64, z: 0 });
});

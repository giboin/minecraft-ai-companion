// Stepping aside before digging the block under one's feet, in the rock of the fake game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from '../fake_game.ts';
import type { Position } from '../types.ts';
import { bridgeSpots, climbColumns, floodingFrom, floorAllRound, shapeOf, spotsAside, standingOwn, wantedState } from './build.ts';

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

test('water already in the space dug lets it be dug on, water or lava elsewhere stops the dig', () => {
    const cell = { x: 0, y: 64, z: 0 };
    const room = new Set(['0,64,0', '1,64,0']);
    const at = (x: number, name: string) => (p: Position) => (p.x === x && p.y === 64 && p.z === 0 ? name : null);
    assert.equal(floodingFrom(cell, at(1, 'water'), room), undefined);
    assert.deepEqual(floodingFrom(cell, at(-1, 'water'), room), { x: -1, y: 64, z: 0 });
    assert.deepEqual(floodingFrom(cell, at(1, 'lava'), room), { x: 1, y: 64, z: 0 });
});

test('in a pool a block deep, the way aside is the water beside, the head out of it', () => {
    const game = new FakeGame();
    game.here = { x: 100, y: 64, z: 100 };
    // Rock below y 64, water on it at y 64, air above; the bot stands on a block of its own in the water.
    const at = (cell: Position) => {
        const name = cell.y < 64 ? 'stone' : cell.y === 64 && !(cell.x === 0 && cell.z === 0) ? 'water' : cell.y === 64 ? 'cobblestone' : 'air';
        return { name, boundingBox: name === 'water' || name === 'air' ? 'empty' : 'block' };
    };
    const spots = spotsAside(at, { x: 0, y: 65, z: 0 }, new Set());
    assert.ok(spots.some(spot => spot.y === 64), JSON.stringify(spots));
    // Water over the head is no spot to stand in.
    const deep = (cell: Position) => (cell.y < 64 ? { name: 'stone', boundingBox: 'block' } : cell.x === 0 && cell.z === 0 && cell.y === 64 ? { name: 'cobblestone', boundingBox: 'block' } : { name: 'water', boundingBox: 'empty' });
    assert.ok(!spotsAside(deep, { x: 0, y: 65, z: 0 }, new Set()).some(spot => spot.y === 64));
});

test('a block put down with an item of another name is told to the brick by its own name: a torch on a wall is no torch on the floor', () => {
    const at = { x: 0, y: 64, z: 0 };
    assert.deepEqual(shapeOf({ ...at, block: 'redstone_wall_torch', with: 'redstone_torch', facing: 'west' }), { block: 'redstone_wall_torch', state: { facing: 'west' } });
    // Its own item, facing a way: the way is enough.
    assert.equal(shapeOf({ ...at, block: 'oak_fence_gate', facing: 'east' }), 'east');
});

test('the way a cell faces is a part of the state it stands in, the state given winning', () => {
    const at = { x: 0, y: 64, z: 0 };
    assert.deepEqual(wantedState({ ...at, block: 'sticky_piston', facing: 'east' }), { facing: 'east' });
    assert.deepEqual(wantedState({ ...at, block: 'repeater', facing: 'east', state: { delay: '4' } }), { facing: 'east', delay: '4' });
    assert.deepEqual(wantedState({ ...at, block: 'stone_button', facing: 'east', state: { facing: 'north', face: 'floor' } }), { facing: 'north', face: 'floor' });
    assert.equal(wantedState({ ...at, block: 'cobblestone' }), undefined);
});

test('a cell too high to reach is put down from a column climbed from a whole block beside it, never from a slab', () => {
    // An enderman farm: a floor of slabs round the bot, one whole block in it, and the tower going up over the bot's head.
    const at = (cell: { x: number; y: number; z: number }) => {
        if (cell.y === -1 && Math.abs(cell.x) <= 3 && Math.abs(cell.z) <= 3) return { open: false, whole: cell.x === 2 && cell.z === 0 };
        if (cell.x === 0 && cell.z === 0 && cell.y >= 2 && cell.y < 20) return { open: false, whole: true };
        return { open: true, whole: false };
    };
    const tower = new Set(['0,20,0', '0,21,0']);
    assert.deepEqual(climbColumns(at, { x: 0, y: 20, z: 0 }, { x: 0.5, y: -0.5, z: 0.5 }, tower, 4.5), [{ x: 2, z: 0, ground: 0, feet: 18 }]);
    // Up there already: on from the top of its own column, whatever the nearer ones.
    const pillar = (cell: { x: number; y: number; z: number }) => (cell.x === 1 && cell.z === 1 && cell.y >= 0 && cell.y < 18 ? { open: false, whole: true } : at(cell));
    assert.deepEqual(climbColumns(pillar, { x: 0, y: 21, z: 0 }, { x: 1.5, y: 18, z: 1.5 }, tower, 4.5)[0], { x: 1, z: 1, ground: 18, feet: 19 });
    // The top of a wall a block thick, a pit beside it, comes after the floor of the corridor, though nearer the cell.
    const walled = (cell: { x: number; y: number; z: number }) => {
        if (cell.y === -1 && cell.x <= 2) return { open: false, whole: true };
        if (cell.x === 2 && cell.y >= 0 && cell.y <= 1) return { open: false, whole: true };
        return { open: true, whole: false };
    };
    assert.deepEqual(climbColumns(walled, { x: 4, y: 5, z: 0 }, { x: -2.5, y: 0, z: 0.5 }, new Set(), 4.5)[0], { x: 1, z: 0, ground: 0, feet: 3 });
    // Nothing whole to stand on: no column.
    assert.deepEqual(climbColumns(cell => (cell.y === -1 ? { open: false, whole: false } : { open: true, whole: false }), { x: 0, y: 20, z: 0 }, { x: 0.5, y: 0, z: 0.5 }, tower, 4.5), []);
});

test('up a column, a row out of reach is reached along a bridge at that height, never through what the build has to fill', () => {
    // The top of a column at x 1, the feet at 18; a row at y 20 along x 4, from z -8 to 8, with its trapdoors at x 3.
    const row = new Set<string>();
    for (let z = -8; z <= 8; z++) row.add(`4,20,${z}`).add(`3,20,${z}`);
    const spots = bridgeSpots(() => true, () => false, { x: 1.5, y: 18, z: 0.5 }, { x: 4, y: 20, z: 7 }, row, 4.5);
    assert.deepEqual(spots[0], { x: 1, y: 18, z: 4 });
    // A spot whose way crosses a cell to fill is not offered.
    const wall = new Set([...row, '1,18,2']);
    assert.ok(bridgeSpots(() => true, () => false, { x: 1.5, y: 18, z: 0.5 }, { x: 4, y: 20, z: 7 }, wall, 4.5).every(spot => spot.x !== 1 || spot.z < 2));
    // Nor one over an open trapdoor (neither open nor whole): a body falls through it.
    const trapdoors = (cell: { x: number; y: number; z: number }) => !(cell.x === 3 && cell.y === 17);
    assert.ok(bridgeSpots(trapdoors, () => false, { x: 1.5, y: 18, z: 0.5 }, { x: 4, y: 20, z: 7 }, row, 4.5).every(spot => spot.x < 3));
});

test('a cell of its own another hand emptied is no block standing before a build: the bridge a walk put there again is taken down', () => {
    const names: Record<string, string> = { '0,101,0': 'cobblestone', '0,101,1': 'air' };
    const before = standingOwn(['0,101,0', '0,101,1', '9,64,9'], at => names[`${at.x},${at.y},${at.z}`] ?? null);
    assert.deepEqual([...before].sort(), ['0,101,0', '9,64,9']);
});

test('a floor wide all round is ground over the void too, a row a block wide is not', () => {
    // A corridor five wide at y 59 from x -2 to 2, the rest the void; the row is the line x = 4 alone.
    const corridor = (at: Position) => (at.y === 59 && Math.abs(at.x) <= 2 ? 'block' : 'empty');
    assert.equal(floorAllRound(corridor, { x: 0, y: 60, z: 0 }), true);
    const row = (at: Position) => (at.y === 59 && at.x === 4 ? 'block' : 'empty');
    assert.equal(floorAllRound(row, { x: 4, y: 60, z: 0 }), false);
});

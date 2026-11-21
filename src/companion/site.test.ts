import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseSite, type Footprint, type Ground, terrainCells } from './site.ts';
import type { Position } from './types.ts';

/** Flat ground at level 63, with whatever is put on it. */
function ground(things: Record<string, string> = {}, loaded: (position: Position) => boolean = () => true): Ground {
    return {
        blockAt: position => (!loaded(position) ? null : (things[`${position.x},${position.y},${position.z}`] ?? (position.y >= 64 ? 'air' : 'stone'))),
        isWalkThrough: block => block === 'air' || block === 'short_grass' || block === 'water',
    };
}

const start = { x: 0, y: 64, z: 0 };
/** Three wide, three deep, two high, one block ahead: facing north it covers x -1..1, z -3..-1. */
const footprint: Footprint = { min: [-1, 0, 1], max: [1, 1, 3] };

test('clear, level ground: the build goes right where the bot stands', () => {
    assert.deepEqual(chooseSite(ground(), start, 'north', footprint), start);
    // Grass is not in the way.
    assert.deepEqual(chooseSite(ground({ '0,64,-2': 'short_grass' }), start, 'north', footprint), start);
});

test('something in the way: the nearest spot where everything fits, margin included', () => {
    // A block on the far edge of the margin (z -4): two steps back clear it, nothing nearer does.
    const moved = chooseSite(ground({ '0,64,-4': 'cobblestone' }), start, 'north', footprint)!;
    assert.equal(Math.hypot(moved.x, moved.z), 1);
    assert.deepEqual(moved, { x: 0, y: 64, z: 1 });
    // A tree trunk in the middle of it: aside, by the shortest way.
    const aside = chooseSite(ground({ '0,64,-2': 'oak_log', '0,65,-2': 'oak_log' }), start, 'north', footprint)!;
    assert.equal(Math.hypot(aside.x, aside.z), 3);
});

test('a hole, water or an unloaded area are not ground to build on', () => {
    assert.notDeepEqual(chooseSite(ground({ '1,63,-2': 'air' }), start, 'north', footprint), start);
    assert.notDeepEqual(chooseSite(ground({ '1,63,-2': 'water' }), start, 'north', footprint), start);
    assert.notDeepEqual(chooseSite(ground({ '1,64,-2': 'water' }), start, 'north', footprint), start);
    // A tree top is solid, but no ground: nothing down there reaches it.
    assert.notDeepEqual(chooseSite(ground({ '1,63,-2': 'birch_leaves' }), start, 'north', footprint), start);
    // Nothing is known beyond z -4, where the margin reaches: one step back.
    const edge = chooseSite(ground({}, position => position.z > -4), start, 'north', footprint);
    assert.deepEqual(edge, { x: 0, y: 64, z: 1 });
});

test('up a tree: the build goes down to the ground, beside the trunk, not onto the canopy', () => {
    const tree: Record<string, string> = {};
    for (let y = 64; y <= 69; y++) tree[`0,${y},0`] = 'oak_log';
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) if (x !== 0 || z !== 0) tree[`${x},69,${z}`] = 'oak_leaves';
    const top = { x: 0, y: 70, z: 0 };
    const site = chooseSite(ground(tree), top, 'north', footprint)!;
    assert.equal(site.y, 64);
    // Under the leaves there is room enough: the trunk is all that stands in the way.
    assert.ok(Math.hypot(site.x, site.z) <= 3, JSON.stringify(site));
});

test('a field is taken ground: nothing is built over it', () => {
    assert.notDeepEqual(chooseSite(ground({ '0,63,-2': 'farmland', '0,64,-2': 'wheat' }), start, 'north', footprint), start);
    assert.notDeepEqual(chooseSite(ground({ '1,63,-3': 'farmland' }), start, 'north', footprint), start);
});

test('the footprint turns with the way the build faces', () => {
    // Something to the east only bothers a build that faces east.
    const things = { '3,64,0': 'cobblestone' };
    assert.deepEqual(chooseSite(ground(things), start, 'north', footprint), start);
    assert.notDeepEqual(chooseSite(ground(things), start, 'east', footprint), start);
});

test('nowhere clear: the spot with the least in the way, the starting point when all are alike', () => {
    const rock: Ground = { blockAt: () => 'stone', isWalkThrough: () => false };
    assert.deepEqual(chooseSite(rock, start, 'north', footprint), start);
});

test('making room: what stands in the footprint goes, what the build decides on stays its own', () => {
    const frame = { origin: start, facing: 'north' } as const;
    const things = { '0,64,-2': 'oak_log', '0,65,-2': 'oak_log', '0,66,-2': 'oak_leaves', '1,64,-1': 'short_grass', '-1,64,-3': 'cobblestone', '5,64,-2': 'cobblestone' };
    // The cell at right -1, up 0, forward 3 is one the build writes itself.
    const cleared = terrainCells(ground(things), frame, footprint, new Set(['-1,0,3']), 'clear');
    // Up to the top of the footprint (two high): the leaves above and the block outside are not its business.
    assert.deepEqual(cleared, [
        { x: 0, y: 64, z: -2, block: 'air' },
        { x: 0, y: 65, z: -2, block: 'air' },
    ]);
});

test('levelling: holes and water under the footprint are filled, the ground that is there is kept', () => {
    const frame = { origin: start, facing: 'north' } as const;
    const levelled = terrainCells(ground({ '1,63,-1': 'air', '0,63,-2': 'water', '0,64,-1': 'cobblestone' }), frame, footprint, new Set(), 'level');
    assert.deepEqual(levelled, [
        { x: 0, y: 63, z: -2, block: 'dirt' },
        { x: 1, y: 63, z: -1, block: 'dirt' },
        { x: 0, y: 64, z: -1, block: 'air' },
    ].sort((a, b) => a.x - b.x || b.z - a.z || a.y - b.y));
    // Nothing can be said of ground that is not loaded.
    assert.equal(terrainCells(ground({}, position => position.z > -3), frame, footprint, new Set(), 'clear'), null);
});

test('a field goes on earth: bare rock around the bot is passed over for the nearest grass', () => {
    // Stone everywhere, but a patch of grass to the east.
    const things: Record<string, string> = {};
    for (let x = 6; x <= 14; x++) for (let z = -8; z <= 4; z++) things[`${x},63,${z}`] = 'grass_block';
    const soil = new Set(['farmland', 'dirt', 'grass_block']);
    const site = chooseSite(ground(things), start, 'north', footprint, undefined, soil)!;
    assert.ok(site.x >= 7 && site.x <= 13, JSON.stringify(site));
    // Without a soil to prefer, the rock where the bot stands will do.
    assert.deepEqual(chooseSite(ground(things), start, 'north', footprint), start);
});

test('open water every way: there is no site, which is said instead of building on the lake', () => {
    const lake: Ground = { blockAt: position => (position.y >= 63 ? 'air' : position.y >= 50 ? 'water' : 'gravel'), isWalkThrough: block => block === 'air' || block === 'water' };
    assert.equal(chooseSite(lake, { x: 0, y: 62, z: 0 }, 'north', footprint), null);
    // Kelp from the bed to the surface is water all the same: no site at the bottom of the lake.
    const weeds: Ground = { blockAt: position => (position.x === 3 && position.y < 63 && position.y >= 50 ? 'kelp_plant' : lake.blockAt(position)), isWalkThrough: block => block !== 'gravel' };
    assert.equal(chooseSite(weeds, { x: 0, y: 62, z: 0 }, 'north', footprint), null);
    // A shore within reach is a site like any other.
    const shore: Ground = { blockAt: position => (position.x >= 6 ? (position.y >= 63 ? 'air' : 'grass_block') : lake.blockAt(position)), isWalkThrough: lake.isWalkThrough };
    assert.equal(chooseSite(shore, { x: 0, y: 62, z: 0 }, 'north', footprint)?.y, 63);
});

test('under a low ceiling the floor of the room is the ground, not the land outside', () => {
    // A room three high around the start, closed over at 67, on the flat ground of the helper.
    const room: Ground = { blockAt: position => (position.y === 67 && Math.abs(position.x) <= 5 && Math.abs(position.z) <= 5 ? 'stone' : position.y >= 64 ? 'air' : 'stone'), isWalkThrough: block => block === 'air' };
    assert.deepEqual(chooseSite(room, start, 'north', footprint), start);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeed, isSlimeChunk } from './seed.ts';
import { openWorld } from './seed_wasm.ts';

const world = (seed: bigint, version = '1.21.1') => {
    const opened = openWorld(seed, version);
    assert.ok(opened, `a world of version ${version}`);
    return opened;
};

test('the slime chunks worked out in JS are those of cubiomes, for any seed', () => {
    for (const seed of [0n, 42n, -1n, 123456789012345n, -4172144997902289642n, 9223372036854775807n]) {
        const tools = world(seed);
        for (let x = -60; x < 60; x++) {
            for (let z = -60; z < 60; z++) assert.equal(isSlimeChunk(seed, x, z), tools.slime(x, z), `seed ${seed}, chunk ${x} ${z}`);
        }
    }
});

test('a world knows the structures of its version of the game', () => {
    const names = (version: string) => world(42n, version).kinds.map(kind => kind.name);
    for (const kind of ['village', 'mineshaft', 'ocean_monument', 'woodland_mansion', 'ancient_city', 'nether_fortress', 'bastion_remnant', 'end_city', 'trial_chambers']) {
        assert.ok(names('1.21.1').includes(kind), kind);
    }
    // What came with a version is not in the ones before it.
    assert.ok(names('1.20.4').includes('trail_ruins'));
    assert.ok(!names('1.19.2').includes('trail_ruins'));
    assert.ok(!names('1.20.4').includes('trial_chambers'));
    const dimension = (name: string) => world(42n).kinds.find(kind => kind.name === name)?.dimension;
    assert.equal(dimension('village'), 'overworld');
    assert.equal(dimension('nether_fortress'), 'the_nether');
    assert.equal(dimension('end_city'), 'the_end');
});

test('a version older than the library knows opens no world', () => {
    assert.equal(openWorld(42n, '1.8.9'), null);
    assert.equal(openWorld(42n, '1.12.2'), null);
});

test('the nearest village is within the radius, the same every time, and the nearest of those asked from its own place', () => {
    const tools = world(42n);
    const found = tools.locate('village', 0, 0, 4000);
    assert.ok(found);
    assert.ok(Math.hypot(found.x, found.z) <= 4000);
    assert.deepEqual(tools.locate('village', 0, 0, 4000), found);
    assert.deepEqual(tools.locate('village', found.x, found.z, 200), found);
    assert.equal(tools.locate('village', 0, 0, 0), null, 'a radius of nothing holds nothing, unless the spot is on one');
    assert.equal(tools.locate('not_a_structure', 0, 0, 4000), null);
});

test('the strongholds: the nearest of the 128, found the first time and then at once', () => {
    const tools = world(42n);
    assert.equal(tools.kinds.find(kind => kind.name === 'stronghold')?.dimension, 'overworld');
    const started = Date.now();
    const first = tools.locate('stronghold', 0, 0, 5000);
    const worked = Date.now() - started;
    assert.ok(first);
    // The first ring: three strongholds 1280 to 2816 blocks out, give or take the search for a biome.
    const away = Math.hypot(first.x, first.z);
    assert.ok(away >= 1280 - 130 && away <= 2816 + 130, `${away} blocks from the origin`);
    const again = Date.now();
    assert.deepEqual(tools.locate('stronghold', 0, 0, 5000), first);
    assert.ok(Date.now() - again < 50, 'the second time is only a measure');
    // Far out, the nearest is another one.
    const far = tools.locate('stronghold', 6000, 6000, 20000)!;
    assert.ok(far && Math.hypot(far.x - 6000, far.z - 6000) < Math.hypot(first.x - 6000, first.z - 6000) + 1);
    console.log(`strongholds of a world worked out in ${worked} ms`);
});

test('another seed, another map', () => {
    const here = world(42n).locate('village', 0, 0, 4000);
    const there = world(43n).locate('village', 0, 0, 4000);
    assert.notDeepEqual(here, there);
});

test('through the port: slime chunks and structures alike, the nether in its own coordinates', () => {
    const tools = createSeed(42n, world(42n));
    assert.deepEqual(tools.kinds().slice(0, 2), ['slime_chunk', 'village']);
    const village = tools.locate('village', { x: 100, z: -100 }, 4000)!;
    assert.equal(village.dimension, 'overworld');
    const fortress = tools.locate('nether_fortress', { x: 800, z: 800 }, 4000)!;
    assert.equal(fortress.dimension, 'the_nether');
    // The nether is searched around one eighth of the spot: the fortress is within 4000 / 8 blocks of (100, 100).
    assert.ok(Math.hypot(fortress.x - 100, fortress.z - 100) <= 500);
    assert.ok(fortress.away <= 4000 + 8);
    assert.equal(tools.locate('slime_chunk', { x: 0, z: 0 }, 500)?.dimension, 'overworld');
    // Without the rules, only the slime chunks are told of.
    assert.deepEqual(createSeed(42n).kinds(), ['slime_chunk']);
    assert.equal(createSeed(42n).locate('village', { x: 0, z: 0 }, 4000), null);
});

test('the monster room attempts are those of the game: the spawners of a real world are among them', () => {
    // Spawners read out of the loaded chunks of a world of seed 889631183908453648, version 26.1, around (753, 1189):
    // each is the centre of a monster room, and each is one of the attempts worked out here, late ones included.
    const tools = world(889631183908453648n, '26.1');
    const spawners = [[807, 1, 1202], [661, -46, 1102], [617, 13, 1063], [899, -6, 1313]] as const;
    for (const [x, y, z] of spawners) {
        const attempts = tools.dungeonAttempts(Math.floor(x / 16), Math.floor(z / 16));
        assert.ok(attempts?.some(attempt => attempt.x === x && attempt.y === y && attempt.z === z), `a room at ${x} ${y} ${z}`);
    }
    // Fourteen tries a chunk: most of them come to nothing, since the terrain has to fit.
    assert.equal(tools.dungeonAttempts(0, 0)?.length, 14);
    assert.equal(tools.dungeonAttempts(0, 0)?.filter(attempt => attempt.deep).length, 4);
    // Not offered for a version whose order of features was not read from the game.
    assert.equal(world(889631183908453648n, '1.21.1').dungeonAttempts(0, 0), null);
});

test('mineshafts: found within a few chunks, and the same every time', () => {
    const tools = world(889631183908453648n, '26.1');
    const found = tools.locate('mineshaft', 935, 1713, 3000);
    assert.ok(found);
    assert.ok(Math.hypot(found.x - 935, found.z - 1713) < 600);
    assert.deepEqual(tools.locate('mineshaft', 935, 1713, 3000), found);
    // Confirmed by the game for eight spots of this world: it answers "0 blocks away" from each.
    assert.deepEqual(found, { x: 944, z: 1824 });
});

test('a dungeon is found from the terrain of the seed: the real one in reach is the nearest, and only 26.x has them', () => {
    const tools = world(889631183908453648n, '26.1');
    assert.equal(tools.kinds.find(kind => kind.name === 'dungeon')?.dimension, 'overworld');
    assert.ok(!world(889631183908453648n, '1.21.1').kinds.some(kind => kind.name === 'dungeon'));
    // A real monster room of this world, read out of the game: from beside it, it is the nearest the test of the terrain keeps.
    assert.deepEqual(tools.locate('dungeon', 663, 1100, 200), { x: 661, y: -46, z: 1102 });
    // And a place with none near enough answers none, not something far.
    assert.equal(tools.locate('dungeon', 663, 1100, 1), null);
    // The search is bounded: it never keeps the bot waiting long.
    const started = Date.now();
    tools.locate('dungeon', -20000, 20000, 6000);
    assert.ok(Date.now() - started < 15_000, `${Date.now() - started} ms`);
});

test('the structures of the nether and the end are those the game confirmed, in their own coordinates', () => {
    const tools = world(889631183908453648n, '26.1');
    // Asked of the game from each of these spots, in its own dimension: "0 blocks away".
    assert.deepEqual(tools.locate('nether_fortress', 0, 0, 4000), { x: -304, z: 64 });
    assert.deepEqual(tools.locate('nether_fortress', 900, -700, 4000), { x: 896, z: -592 });
    assert.deepEqual(tools.locate('bastion_remnant', -600, 500, 4000), { x: -640, z: 496 });
    // An end city needs a surface high enough as well as the biome: without that test, the three first answers here were over the void.
    assert.deepEqual(tools.locate('end_city', 1200, 300, 4000), { x: 1936, z: -256 });
    assert.deepEqual(tools.locate('end_city', -2000, 1500, 4000), { x: -1568, z: 1696 });
});

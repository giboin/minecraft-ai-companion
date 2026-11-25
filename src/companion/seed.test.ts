import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compass, createSeed, isSlimeChunk, JavaRandom, nearestSlimeChunk, parseSeed, stringHash } from './seed.ts';

test('java.util.Random: the first int the language itself gives', () => {
    // Known from Java: new Random(0).nextInt() and new Random(42).nextInt().
    assert.equal(new JavaRandom(0n).nextInt(), -1155484576);
    assert.equal(new JavaRandom(42n).nextInt(), -1170105035);
    // With a bound it is the same draw cut down: 1562431130 is that of seed 42, shifted by one bit.
    assert.equal(new JavaRandom(42n).nextInt(100), 30);
    assert.equal(new JavaRandom(42n).nextInt(10), 0);
});

test('words typed as a seed are taken by their hash, as the game does', () => {
    assert.equal(stringHash(''), 0);
    assert.equal(stringHash('a'), 97);
    assert.equal(stringHash('Hello'), 69609650);
    assert.equal(parseSeed('Hello'), 69609650n);
    assert.equal(parseSeed(' -1234567890123 '), -1234567890123n);
    assert.equal(parseSeed(''), null);
    assert.equal(parseSeed('   '), null);
});

test('about one chunk in ten is a slime chunk, and the answer does not change', () => {
    const seed = 123456789n;
    let slimes = 0;
    const total = 200 * 200;
    for (let x = -100; x < 100; x++) for (let z = -100; z < 100; z++) if (isSlimeChunk(seed, x, z)) slimes++;
    assert.ok(Math.abs(slimes / total - 0.1) < 0.01, `${slimes} of ${total}`);
    assert.equal(isSlimeChunk(seed, 7, -3), isSlimeChunk(seed, 7, -3));
    // Another seed, another map.
    let differ = 0;
    for (let x = 0; x < 50; x++) if (isSlimeChunk(seed, x, 0) !== isSlimeChunk(987654321n, x, 0)) differ++;
    assert.ok(differ > 0);
});

test('the nearest slime chunk is the nearest of all, not only the first found', () => {
    const seed = -4172144997902289642n;
    const near = { x: 37, z: -250 };
    const found = nearestSlimeChunk(seed, near, 400)!;
    assert.ok(found);
    // Brute force over the same area.
    let best = Infinity;
    for (let cx = -40; cx <= 40; cx++) {
        for (let cz = -60; cz <= 20; cz++) {
            if (isSlimeChunk(seed, cx, cz)) best = Math.min(best, Math.hypot(cx * 16 + 8 - near.x, cz * 16 + 8 - near.z));
        }
    }
    assert.equal(found.away, Math.round(best));
    assert.equal(isSlimeChunk(seed, Math.floor(found.x / 16), Math.floor(found.z / 16)), true);
});

test('nothing within a radius too small: none, not a far one', () => {
    const seed = 42n;
    // A radius of less than one chunk may hold none, and must then say so.
    const spots = Array.from({ length: 40 }, (_, index) => nearestSlimeChunk(seed, { x: index * 160, z: 0 }, 3));
    assert.ok(spots.some(spot => spot === null));
    for (const spot of spots) if (spot) assert.ok(spot.away <= 3);
});

test('the seed tools know only what they can find', () => {
    const tools = createSeed(42n);
    assert.deepEqual(tools.kinds(), ['slime_chunk']);
    assert.equal(tools.locate('village', { x: 0, z: 0 }, 1000), null);
    assert.equal(tools.locate('slime_chunk', { x: 0, z: 0 }, 1000)?.kind, 'slime_chunk');
});

test('the way to go, as a player says it: north is towards smaller z, east towards larger x', () => {
    assert.equal(compass(100, 0), 'east');
    assert.equal(compass(-100, 0), 'west');
    assert.equal(compass(0, -100), 'north');
    assert.equal(compass(0, 100), 'south');
    assert.equal(compass(100, -100), 'north-east');
    assert.equal(compass(-100, 100), 'south-west');
    // The village of the test: from (935, 1713) to (752, 1184), mostly north, a little west.
    assert.equal(compass(752 - 935, 1184 - 1713), 'north');
    assert.equal(compass(-183, -300), 'north-west');
});

test('a structure the module traps on is dropped, not thrown: the player is told nothing was found', () => {
    const broken = {
        kinds: [{ name: 'stronghold', dimension: 'overworld' }],
        locate: () => { throw new RangeError('memory access out of bounds'); },
    } as unknown as Parameters<typeof createSeed>[1];
    const tools = createSeed(42n, broken);
    assert.equal(tools.locate('stronghold', { x: 0, z: 0 }, 1000), null);
    assert.ok(!tools.kinds().includes('stronghold'));
});

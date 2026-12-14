import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crossRays, strongholdNear } from './stronghold.ts';

const ray = (x: number, z: number, toX: number, toZ: number) => {
    const away = Math.hypot(toX - x, toZ - z);
    return { from: { x, z }, toward: { x: (toX - x) / away, z: (toZ - z) / away } };
};

test('two eyes thrown from places apart cross over the stronghold', () => {
    const at = { x: 1200, z: -700 };
    assert.deepEqual(crossRays(ray(0, 0, at.x, at.z), ray(40, 30, at.x, at.z)), at);
});

test('lines side by side, or meeting behind a throw, tell nothing', () => {
    assert.equal(crossRays(ray(0, 0, 100, 0), ray(0, 5, 100, 5)), null);
    // The second eye flew away from where the first line goes: they meet behind it.
    assert.equal(crossRays(ray(0, 0, 100, 0), ray(50, 10, 50, 60)), null);
});

test('the seed comes first, then the last place the eyes pointed at', () => {
    const marks = [{ x: 10, z: 10 }, { x: 30, z: -5 }];
    const known = () => marks;
    assert.deepEqual(strongholdNear({ x: 0, y: 64, z: 0 }, null, known), { x: 30, y: 64, z: -5 });
    const seed = { kinds: () => ['stronghold'], locate: () => ({ kind: 'stronghold', x: 900, z: 0, dimension: 'overworld', away: 900 }), biome: () => null };
    assert.deepEqual(strongholdNear({ x: 0, y: 64, z: 0 }, seed, known), { x: 900, y: 64, z: 0 });
    assert.equal(strongholdNear({ x: 0, y: 64, z: 0 }, null, () => []), null);
});

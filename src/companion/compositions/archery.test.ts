// The aim of a bow: the angle that brings an arrow down on its target, worked out from the rules of its flight.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { aim, ARROW, elevation, path, THROWN } from './archery.ts';

test('close and level, the bow is held nearly straight; further off it is raised, and quickly out of nothing but reach', () => {
    const near = elevation(5, 0)!;
    const far = elevation(30, 0)!;
    assert.ok(near.pitch > 0 && near.pitch < 0.05, `near ${near.pitch}`);
    assert.ok(far.pitch > near.pitch && far.pitch < 0.3, `far ${far.pitch}`);
    assert.ok(far.ticks > near.ticks);
    // A target well above is aimed above it; one below, below the horizon.
    assert.ok(elevation(10, 6)!.pitch > Math.atan2(6, 10));
    assert.ok(elevation(10, -6)!.pitch < 0);
    assert.equal(elevation(500, 0), null);
});

test('the bow faces the target, and leads one that walks across', () => {
    const north = aim(new Vec3(0, 64, 0), new Vec3(0, 65, -20))!;
    assert.ok(Math.abs(north.yaw) < 1e-9, `yaw ${north.yaw}`);
    const west = aim(new Vec3(0, 64, 0), new Vec3(-20, 65, 0))!;
    assert.ok(Math.abs(west.yaw - Math.PI / 2) < 1e-9, `yaw ${west.yaw}`);
    // Walking east at a tenth of a block a tick, while the arrow flies north: aimed east of it.
    const led = aim(new Vec3(0, 64, 0), new Vec3(0, 65, -20), new Vec3(0.1, 0, 0))!;
    assert.ok(led.yaw < 0, `yaw ${led.yaw}`);
});

test('lobbed, the arrow goes up steeply and comes down on what sits on top of a pillar, past the edge that hides it from below', () => {
    const low = elevation(15, 25)!;
    const high = elevation(15, 25, true)!;
    assert.ok(high.pitch > low.pitch && high.pitch < 1.5, `high ${high.pitch}, low ${low.pitch}`);
    assert.ok(high.ticks > low.ticks);
    // Followed tick by tick, the lobbed flight ends where it was aimed, coming down: it peaks above the target first.
    const eye = new Vec3(0, 0, 0);
    const lob = aim(new Vec3(0, -1.52, 0), new Vec3(0, 25, -15), undefined, false, true)!;
    const points = path(eye, lob, 15);
    const end = points.at(-1)!;
    assert.ok(Math.abs(end.z + 15) < 0.01 && Math.abs(end.y - 25) < 0.5, `ends at ${end}`);
    assert.ok(Math.max(...points.map(point => point.y)) > 27);
    assert.ok(points.at(-1)!.y < points.at(-2)!.y, 'coming down at the end');
    // Out of reach on either arc.
    assert.equal(elevation(15, 200, true), null);
});

test('a snowball thrown by hand carries much less far than an arrow: a low crystal is in reach, a tall pillar\'s is not', () => {
    assert.ok(elevation(10, 20, true, THROWN));
    assert.equal(elevation(10, 45, true, THROWN), null);
    assert.ok(elevation(10, 45, true), 'an arrow gets there');
    // Slower, it is longer in the air for the same throw.
    assert.ok(elevation(15, 0, false, THROWN)!.ticks > elevation(15, 0)!.ticks);
});

test('a snowball flies as measured in game: pulled down and slowed before each move, an arrow after', () => {
    // A snowball summoned with a motion of one block a tick up and one along: where the game put it after 10, 20 and 30 ticks.
    const thrown = path(new Vec3(0, 0, 0), { yaw: Math.PI, pitch: Math.PI / 4, ticks: 0 }, 40, { ...THROWN, speed: Math.SQRT2 });
    for (const [ticks, height, along] of [[10, 7.881, 9.466], [20, 12.168, 18.027], [30, 13.206, 25.77]] as const) {
        assert.ok(Math.abs(thrown[ticks]!.y - height) < 0.01 && Math.abs(thrown[ticks]!.z - along) < 0.01, `${ticks}: ${thrown[ticks]}`);
    }
    // The same for an arrow, after 20 ticks.
    const shot = path(new Vec3(0, 0, 0), { yaw: Math.PI, pitch: Math.PI / 4, ticks: 0 }, 40, { ...ARROW, speed: Math.SQRT2 });
    assert.ok(Math.abs(shot[20]!.y - 9.256) < 0.01 && Math.abs(shot[20]!.z - 18.209) < 0.01, `${shot[20]}`);
});

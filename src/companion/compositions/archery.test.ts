// The aim of a bow: the angle that brings an arrow down on its target, worked out from the rules of its flight.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { aim, elevation } from './archery.ts';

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

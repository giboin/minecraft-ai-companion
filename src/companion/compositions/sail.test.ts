// The way over the water a boat is rowed along, and the brick that rows it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { row } from '../bricks/row.ts';
import type { BrickBot } from '../bricks/types.ts';
import { waterRoute } from './sail.ts';
import type { CompanionBot } from './shared.ts';

/**
 * A sea at height 62 (water in the cells up to it, air above) between x = 0 and x = 60, with
 * what is named by "x,y,z" set to something else. Stone before and after.
 */
function sea(cells: Record<string, string> = {}, at = new Vec3(3.5, 64, 10.5)): CompanionBot {
    return {
        entity: { position: at },
        blockAt(position: Vec3) {
            const named = cells[`${position.x},${position.y},${position.z}`];
            const inSea = position.x >= 4 && position.x <= 60 && position.z >= 0 && position.z <= 20;
            const name = named ?? (position.y <= 61 ? 'stone' : position.y === 62 && inSea ? 'water' : position.y === 62 ? 'stone' : 'air');
            return { name, boundingBox: name === 'air' || name === 'water' ? 'empty' : 'block' };
        },
    } as unknown as CompanionBot;
}

test('the route runs from the shore to the water nearest the goal', () => {
    const route = waterRoute(sea(), { x: 64, z: 10 });
    assert.ok(route);
    assert.equal(route.level, 62);
    assert.ok(route.landing.x >= 57, `landing at ${route.landing.x}`);
    assert.ok(route.waypoints.length >= 1);
});

test('a bank of rock in the way is gone round, not through', () => {
    const wall: Record<string, string> = {};
    for (let z = 0; z <= 14; z++) for (const x of [30, 31]) wall[`${x},62,${z}`] = 'stone';
    const route = waterRoute(sea(wall), { x: 64, z: 10 });
    assert.ok(route);
    assert.ok(route.landing.x >= 57);
    assert.ok(route.waypoints.some(waypoint => waypoint.z > 16), 'the route passes beyond the end of the wall');
});

test('water too narrow for a boat is not a way', () => {
    // A channel one cell wide: the boat is wider than that.
    const sand: Record<string, string> = {};
    for (let x = 4; x <= 60; x++) for (let z = 0; z <= 20; z++) if (z !== 10) sand[`${x},62,${z}`] = 'sand';
    assert.equal(waterRoute(sea(sand), { x: 64, z: 10 }), null);
});

test('no water by the bot, no route', () => {
    assert.equal(waterRoute(sea({}, new Vec3(-30.5, 64, 10.5)), { x: 64, z: 10 }), null);
});

test('rowing needs a boat to sit in', async () => {
    const result = await row({ vehicle: null } as unknown as BrickBot, { x: 10, z: 10 });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.why, 'no_target');
});

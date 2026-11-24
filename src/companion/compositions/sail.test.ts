// The way over the water a boat is rowed along, and the brick that rows it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { row } from '../bricks/row.ts';
import type { BrickBot } from '../bricks/types.ts';
import { boatItemFor, onTheWay, waterRoute } from './sail.ts';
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
    assert.ok(route.waypoints.some(waypoint => waypoint.z > 15.5), 'the route passes beyond the end of the wall');
});

test('water one block wide is no way for a boat', () => {
    // A channel one cell wide: the boat is wider than that.
    const sand: Record<string, string> = {};
    for (let x = 4; x <= 60; x++) for (let z = 0; z <= 20; z++) if (z !== 10) sand[`${x},62,${z}`] = 'sand';
    assert.equal(waterRoute(sea(sand), { x: 64, z: 10 }), null);
});

/** A river of the given width, running east to west along z = 10, with sand on both sides, the bot on its bank. */
function river(width: number): CompanionBot {
    const sand: Record<string, string> = {};
    for (let x = 4; x <= 60; x++) for (let z = 0; z <= 20; z++) if (z < 10 || z >= 10 + width) sand[`${x},62,${z}`] = 'sand';
    return sea(sand, new Vec3(3.5, 64, 10.5));
}

test('a river two blocks wide is rowed down its middle line, one block wide is not', () => {
    const route = waterRoute(river(2), { x: 64, z: 11 });
    assert.ok(route, 'two blocks of water are wide enough, rowed along the line between the cells');
    assert.ok(route.landing.x >= 57, `landing at ${route.landing.x}`);
    assert.ok(route.waypoints.every(waypoint => Math.abs(waypoint.z - 11) < 0.01), 'down the line between the two rows of water');
    assert.equal(waterRoute(river(1), { x: 64, z: 10 }), null);
});

test('a creature in the water is gone round, whatever it is', () => {
    const open = waterRoute(sea(), { x: 64, z: 10 })!;
    const lump = [{ x: 30, z: 10, reach: 1.5 }];
    // On the way: the straight line is blocked...
    assert.ok(onTheWay(lump, { x: 6, z: 10 }, { x: 58, z: 10 }));
    // ...and the route found with it avoids it by more than its reach.
    const round = waterRoute(sea(), { x: 64, z: 10 }, lump)!;
    assert.ok(round.landing.x >= 57);
    assert.equal(onTheWay(lump, open.launch, round.waypoints[0]!) !== undefined && round.waypoints.length === 1, false, 'not a straight line through it');
    let at = round.launch;
    for (const waypoint of round.waypoints) {
        assert.equal(onTheWay(lump, at, waypoint), undefined, 'no leg of the way passes through it');
        at = waypoint;
    }
});

test('no water by the bot, no route', () => {
    assert.equal(waterRoute(sea({}, new Vec3(-30.5, 64, 10.5)), { x: 64, z: 10 }), null);
});

test('rowing needs a boat to sit in', async () => {
    const result = await row({ vehicle: null } as unknown as BrickBot, { x: 10, z: 10 });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.why, 'no_target');
});

/** A bot with what is named in its pack, a table or not, and logs standing at the given distances. */
function carpenter(pack: Record<string, number>, options: { table?: boolean; logs?: number } = {}): CompanionBot {
    return {
        entity: { position: new Vec3(0, 64, 0) },
        inventory: { items: () => Object.entries(pack).map(([name, count]) => ({ name, count })) },
        registry: { blocksByName: { crafting_table: { id: 1, name: 'crafting_table' }, oak_log: { id: 2, name: 'oak_log' } }, itemsByName: { oak_boat: {}, birch_boat: {}, bamboo_raft: {} } },
        findBlock: () => (options.table ? {} : null),
        findBlocks: () => Array.from({ length: options.logs ?? 0 }, (_, i) => new Vec3(5 + i, 64, 0)),
        blockAt: () => ({ name: 'oak_log' }),
    } as unknown as CompanionBot;
}

test('a boat is made only from wood on the bot or standing close by, and at a table', () => {
    // Planks and a table carried.
    assert.equal(boatItemFor(carpenter({ oak_planks: 5, crafting_table: 1 })), 'oak_boat');
    // Two logs in the pack are eight planks; one is four, one short.
    assert.equal(boatItemFor(carpenter({ birch_log: 2, crafting_table: 1 })), 'birch_boat');
    assert.equal(boatItemFor(carpenter({ birch_log: 1, crafting_table: 1 })), undefined);
    // No wood on it, but trees close by: enough.
    assert.equal(boatItemFor(carpenter({ crafting_table: 1 }, { logs: 2 })), 'oak_boat');
    // Too little of it, and no tree in sight: no boat, however long the way saved.
    assert.equal(boatItemFor(carpenter({ oak_planks: 3, crafting_table: 1 })), undefined);
    // No table carried or near.
    assert.equal(boatItemFor(carpenter({ oak_planks: 9 })), undefined);
    assert.equal(boatItemFor(carpenter({ oak_planks: 9 }, { table: true })), 'oak_boat');
});

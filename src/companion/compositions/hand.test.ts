import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { comesBack, pourStances } from './hand.ts';
import type { CompanionBot } from './shared.ts';

test('water is poured on a room\'s floor from the floor beside it, standing in what the first bucket left running', () => {
    // A floor at y 38, the room's air above it, water running over the cells west of x 2.
    const blockAt = (p: Vec3) => {
        if (p.y <= 38) return { name: 'stone', boundingBox: 'block', getProperties: () => ({}) };
        if (p.y === 39 && p.x < 2) return { name: 'water', boundingBox: 'empty', getProperties: () => ({ level: 3 }) };
        return { name: 'air', boundingBox: 'empty', getProperties: () => ({}) };
    };
    const bot = { blockAt, entity: { position: new Vec3(0.5, 39, 0.5) } } as unknown as CompanionBot;
    const stances = pourStances(bot, { x: 2, y: 39, z: 0 });
    assert.ok(stances.length > 0);
    // The nearest: where the bot stands, on the floor, in the running water.
    assert.deepEqual(stances[0], { x: 0, y: 39, z: 0 });
});

test('the middle of three sources over a floor comes back when a bucket is filled at it, the ends do not', () => {
    const blockAt = (p: Vec3) => {
        if (p.y <= 38) return { name: 'stone', boundingBox: 'block', getProperties: () => ({}) };
        if (p.y === 39 && p.z === 0 && p.x >= 0 && p.x <= 2) return { name: 'water', boundingBox: 'empty', getProperties: () => ({ level: 0 }) };
        return { name: 'air', boundingBox: 'empty', getProperties: () => ({}) };
    };
    const bot = { blockAt } as unknown as CompanionBot;
    assert.equal(comesBack(bot, { x: 1, y: 39, z: 0 }), true);
    assert.equal(comesBack(bot, { x: 0, y: 39, z: 0 }), false);
});

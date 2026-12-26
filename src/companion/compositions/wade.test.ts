// The water's edge: where a bot gets out of the reach of what keeps to the water.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import type { CompanionBot } from './shared.ts';
import { dryLand } from './wade.ts';

/** A sea west of x = 0, its water at the level of the feet, and flat land east of it. */
function shore(): CompanionBot {
    const blockAt = (cell: Vec3) => {
        if (cell.x < 0) return cell.y <= 64 && cell.y >= 60 ? { name: 'water', boundingBox: 'empty' } : cell.y < 60 ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' };
        return cell.y <= 63 ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' };
    };
    return { entity: { position: new Vec3(1.5, 64, 0.5) }, blockAt } as unknown as CompanionBot;
}

test('out of the water, the land kept to is out of a throw from the water itself, not only from where they are now', () => {
    const bot = shore();
    // The drowned is twenty blocks up the shore: a bank a few blocks from the bot is far from it, and it swims there in seconds.
    const land = dryLand(bot, [new Vec3(-3, 62, 20)]);
    assert.ok(land);
    assert.ok(land.x - -1 >= 13, `kept to ${land.x}, ${land.z}: within a throw of the water`);
});

test('on an iceberg, its top is out of a throw from the water round it', () => {
    // Ice four blocks wide, x and z in -2..2, rising to y 75 in the middle; the sea all round at y 60..62.
    const blockAt = (cell: Vec3) => {
        const r = Math.max(Math.abs(cell.x), Math.abs(cell.z));
        const height = r <= 2 ? 75 - r * 5 : 0;
        if (r <= 2 && cell.y <= height) return { name: 'packed_ice', boundingBox: 'block' };
        if (cell.y <= 62 && cell.y >= 58) return { name: 'water', boundingBox: 'empty' };
        if (cell.y < 58) return { name: 'stone', boundingBox: 'block' };
        return { name: 'air', boundingBox: 'empty' };
    };
    const bot = { entity: { position: new Vec3(1.5, 71, 0.5) }, blockAt } as unknown as CompanionBot;
    const land = dryLand(bot, [new Vec3(6, 61, 0)]);
    assert.deepEqual(land && [land.x, land.y, land.z], [0, 76, 0]);
});

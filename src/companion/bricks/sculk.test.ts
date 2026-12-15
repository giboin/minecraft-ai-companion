// The deep dark is crossed crouched, and nothing is broken or put down where it would be heard.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { deepDarkNear, heardAt } from './sculk.ts';
import { hush } from './rules.ts';
import type { Act } from './hands.ts';
import type { BrickBot } from './types.ts';

const IDS: Record<string, number> = { stone: 1, sculk_sensor: 2, calibrated_sculk_sensor: 3, sculk_shrieker: 4 };

/** A world of a few blocks round the bot, by cell; shriekers that can summon unless said otherwise. */
function botIn(blocks: Record<string, string>, tame = new Set<string>()): BrickBot {
    const nameAt = (at: Vec3) => blocks[`${at.x},${at.y},${at.z}`] ?? 'air';
    return {
        entity: { position: new Vec3(0.5, 64, 0.5) },
        registry: { blocksByName: Object.fromEntries(Object.entries(IDS).map(([name, id]) => [name, { id }])) },
        blockAt: (at: Vec3) => {
            const name = nameAt(at.floored());
            return { name, position: at.floored(), getProperties: () => (name === 'sculk_shrieker' ? { can_summon: !tame.has(`${at.x},${at.y},${at.z}`) } : {}) };
        },
        findBlocks: ({ point, matching, maxDistance }: { point: Vec3; matching: number[]; maxDistance: number }) =>
            Object.entries(blocks)
                .filter(([, name]) => matching.includes(IDS[name] ?? -1))
                .map(([key]) => new Vec3(...(key.split(',').map(Number) as [number, number, number])))
                .filter(at => at.distanceTo(point) <= maxDistance),
    } as unknown as BrickBot;
}

const dig = (bot: BrickBot, x: number, y: number, z: number): Act => ({ kind: 'dig', block: bot.blockAt(new Vec3(x, y, z))! });

test('a sensor beside a shrieker that can summon hears eight blocks round it, and the rule keeps the pick away there', () => {
    const bot = botIn({ '5,63,0': 'sculk_sensor', '7,63,0': 'sculk_shrieker' });
    assert.equal(deepDarkNear(bot), true);
    assert.equal(heardAt(bot, new Vec3(0, 64, 0)), true);
    assert.equal(heardAt(bot, new Vec3(-10, 64, 0)), false);
    assert.match(hush.before!(bot, dig(bot, 1, 63, 0)) ?? '', /deep dark/);
    assert.equal(hush.before!(bot, dig(bot, -10, 63, 0)), null);
});

test('a shrieker a player put down summons nothing: its sensors are no reason to keep quiet', () => {
    const bot = botIn({ '5,63,0': 'sculk_sensor', '7,63,0': 'sculk_shrieker' }, new Set(['7,63,0']));
    assert.equal(deepDarkNear(bot), false);
    assert.equal(hush.before!(bot, dig(bot, 1, 63, 0)), null);
});

test('a sensor with no shrieker near only works redstone: not the deep dark', () => {
    const bot = botIn({ '5,63,0': 'sculk_sensor', '30,63,0': 'sculk_shrieker' });
    assert.equal(heardAt(bot, new Vec3(0, 64, 0)), false);
});

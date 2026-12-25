// Where bottles are filled with the dragon's breath: a stub bot, clouds with a radius, a dragon perched or flying.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import type { Entity } from 'prismarine-entity';
import type { CompanionBot } from './shared.ts';
import { atEdge, cloudsNear } from './bottle.ts';
import { fillingAtClouds } from './breath.ts';

function stage(at: Vec3) {
    const bot = {
        entity: { position: at },
        entities: {} as Record<number, unknown>,
        registry: { entitiesByName: { area_effect_cloud: { metadataKeys: ['radius'] }, ender_dragon: { metadataKeys: ['phase'] } } },
    } as unknown as CompanionBot;
    const cloud = (id: number, x: number, z: number, radius: number) => {
        const entity = { id, name: 'area_effect_cloud', position: new Vec3(x, 64, z), metadata: [radius] };
        (bot.entities as Record<number, unknown>)[id] = entity;
        return entity as unknown as Entity;
    };
    const dragon = (x: number, z: number, phase: number) => {
        (bot.entities as Record<number, unknown>)[99] = { id: 99, name: 'ender_dragon', position: new Vec3(x, 66, z), metadata: [phase] };
    };
    return { bot, cloud, dragon };
}

test('a bottle fills at the edge of a cloud, out of its breath and within the two blocks the game fills from', () => {
    const { bot, cloud } = stage(new Vec3(25, 64, 0));
    fillingAtClouds(bot, true);
    const near = cloud(1, 21, 0, 3);
    assert.ok(atEdge(bot, near), 'four blocks from the middle of a cloud of three');
    bot.entity.position = new Vec3(23, 64, 0);
    assert.ok(!atEdge(bot, near), 'two blocks from its middle: in the breath');
    bot.entity.position = new Vec3(27, 64, 0);
    assert.ok(!atEdge(bot, near), 'six blocks off: out of reach');
    fillingAtClouds(bot, false);
});

test("the breath on the fountain under the perched dragon is left alone; a fireball's cloud far from it is gone to", () => {
    const { bot, cloud, dragon } = stage(new Vec3(20, 64, 0));
    cloud(1, 2, 0, 5);
    cloud(2, 28, 10, 3);
    cloud(3, 18, 0, 0.5);
    dragon(0, 0, 6);
    assert.deepEqual(cloudsNear(bot, new Set()).map(entity => entity.id), [2], 'the perched breath and a cloud about to go are left');
    dragon(60, 60, 0);
    assert.deepEqual(cloudsNear(bot, new Set()).map(entity => entity.id), [2, 1], 'the dragon flying: the nearer first');
    assert.deepEqual(cloudsNear(bot, new Set([1])).map(entity => entity.id), [2]);
});

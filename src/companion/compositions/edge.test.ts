// The reflex at edges: a stub bot walking a bridge, in any world.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { guardEdges } from './fall.ts';
import type { CompanionBot } from './shared.ts';

/** A bridge one block wide along x at y 63, over `under` (null: nothing, the void), the bot on it walking along `velocity`. */
function stage(dimension: string, under: { y: number; name: string } | null, velocity: Vec3) {
    const sneak: boolean[] = [];
    let held = false;
    const bot = Object.assign(new EventEmitter(), {
        game: { dimension },
        entity: { position: new Vec3(0.5, 64, 0.5), velocity, onGround: true, isInWater: false },
        blockAt(at: Vec3) {
            if (at.y === 63 && at.z === 0) return { name: 'cobblestone', boundingBox: 'block' };
            if (under && at.y === under.y) return { name: under.name, boundingBox: under.name === 'lava' || under.name === 'water' ? 'empty' : 'block' };
            return { name: 'air', boundingBox: 'empty' };
        },
        getControlState: () => held,
        setControlState(key: string, on: boolean) {
            if (key !== 'sneak') return;
            held = on;
            sneak.push(on);
        },
    });
    guardEdges(bot as unknown as CompanionBot);
    return { bot, sneak, held: () => held };
}

test('walking along a bridge over a deep drop, the bot does not crouch', () => {
    const { bot, held } = stage('overworld', { y: 40, name: 'stone' }, new Vec3(0.2, 0, 0));
    bot.emit('physicsTick');
    assert.equal(held(), false);
});

test('heading off the side of a bridge over a ravine, the bot crouches, in the overworld as in the End', () => {
    for (const dimension of ['overworld', 'the_nether', 'the_end']) {
        const { bot, held } = stage(dimension, { y: 40, name: 'stone' }, new Vec3(0, 0, 0.25));
        bot.emit('physicsTick');
        assert.equal(held(), true, dimension);
    }
});

test('over the void or lava the bot crouches, over a short drop or water it does not', () => {
    const cases: [{ y: number; name: string } | null, boolean][] = [
        [null, true],
        [{ y: 62, name: 'lava' }, true],
        [{ y: 61, name: 'stone' }, false],
        [{ y: 50, name: 'water' }, false],
    ];
    for (const [under, crouches] of cases) {
        const { bot, held } = stage('overworld', under, new Vec3(0, 0, 0.25));
        bot.emit('physicsTick');
        assert.equal(held(), crouches, JSON.stringify(under));
    }
});

test('a drop the path-finder means to take is no edge, and the key is let go once past the danger', () => {
    const { bot, held } = stage('overworld', { y: 40, name: 'stone' }, new Vec3(0, 0, 0.25));
    bot.emit('path_update', { path: [{ x: 0.5, y: 41, z: 1.5 }] });
    bot.emit('physicsTick');
    assert.equal(held(), false);
    bot.emit('path_reset');
    bot.emit('physicsTick');
    assert.equal(held(), true);
    bot.entity.velocity = new Vec3(0.2, 0, 0);
    bot.emit('physicsTick');
    assert.equal(held(), false);
});

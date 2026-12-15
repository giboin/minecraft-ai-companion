// The reflex that strikes a fireball back: a stub bot, a ball that is only told of every ten ticks.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import type { CompanionBot } from './shared.ts';
import { watchFireballs } from './deflect.ts';

function stage(dimension = 'the_nether') {
    const bot = Object.assign(new EventEmitter(), {
        game: { dimension },
        entity: { position: new Vec3(0, 64, 0), height: 1.8 },
        entities: {} as Record<number, unknown>,
        struck: [] as { tick: number; id: number }[],
        aimed: [] as Vec3[],
        attack(ball: { id: number }) {
            bot.struck.push({ tick, id: ball.id });
        },
        lookAtNow(at: Vec3) {
            bot.aimed.push(at);
            return Promise.resolve();
        },
    });
    let tick = 0;
    watchFireballs(bot as unknown as CompanionBot);
    const ghast = { id: 1, name: 'ghast', position: new Vec3(0, 70, 40), height: 4 };
    // Flying at the bot down the z axis from z 30, at 1.2 blocks a tick, its position told every ten ticks.
    const ball = { id: 2, name: 'fireball', position: new Vec3(0, 65, 30), velocity: new Vec3(0, 0, -1.2), height: 1 };
    bot.entities[1] = ghast;
    bot.entities[2] = ball;
    const run = (ticks: number) => {
        for (let i = 0; i < ticks; i++) {
            tick++;
            // The server's own idea of where the ball is: it moves every tick, the bot hears of it every tenth.
            const real = new Vec3(0, 65, 30 - 1.2 * tick);
            if (tick % 10 === 1) ball.position = real;
            bot.emit('physicsTick');
        }
    };
    return { bot, ball, run };
}

test('a ball flying at the bot is struck when it comes within reach, the bot facing what shot it', () => {
    const { bot, run } = stage();
    run(30);
    assert.ok(bot.struck.length >= 1, 'the ball was struck');
    // Struck while still in front of the bot, not after it had gone through.
    assert.ok(bot.struck.every(({ tick }) => tick >= 19 && tick <= 26), `struck at ticks ${bot.struck.map(s => s.tick)}`);
    assert.ok(bot.aimed.length > 0 && bot.aimed.every(at => at.z > 0 && at.y > 65 && Math.abs(at.x) < 1e-6), 'faces the ghast, along the line from the ball to it');
});

test('nothing is struck in the overworld, nor a ball flying away', () => {
    const overworld = stage('overworld');
    overworld.run(30);
    assert.equal(overworld.bot.struck.length, 0);
    const away = stage();
    away.ball.velocity = new Vec3(0, 0, 1.2);
    away.run(30);
    assert.equal(away.bot.struck.length, 0);
});

test('a blaze\'s small fireball is not struck at: the game lets none be hit', () => {
    const { bot, ball, run } = stage();
    ball.name = 'small_fireball';
    run(30);
    assert.equal(bot.struck.length, 0);
});

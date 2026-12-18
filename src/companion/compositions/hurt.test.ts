import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Entity } from 'prismarine-entity';
import { type CompanionBot, bossHealth, hurtSince } from './shared.ts';

test('a creature is seen hit by the hurt the server sends, its health never changing on the client', () => {
    const bot = new EventEmitter() as unknown as CompanionBot;
    const zombie = { id: 7 } as Entity;
    const before = Date.now();
    assert.equal(hurtSince(bot, zombie, before), false);
    (bot as unknown as EventEmitter).emit('entityHurt', zombie);
    assert.equal(hurtSince(bot, zombie, before), true);
    // A hurt before the arrow was loosed is no hit of it.
    assert.equal(hurtSince(bot, zombie, Date.now() + 1), false);
    assert.equal(hurtSince(bot, { id: 8 } as Entity, before), false);
});

test("a boss's health is read off its bar, a raid's bar or another boss's being none of it", () => {
    const bar = (translate: string, health: number) => ({ title: { json: { translate }, translate }, health });
    const bot = { bossBars: [bar('event.minecraft.raid', 0.9), bar('entity.minecraft.wither', 0.5)] } as unknown as CompanionBot;
    assert.equal(bossHealth(bot, 'wither', 300), 150);
    assert.equal(bossHealth(bot, 'ender_dragon', 200), undefined);
    // The wither skeleton's name begins as the wither's does: not its bar.
    assert.equal(bossHealth({ bossBars: [bar('entity.minecraft.wither_skeleton', 1)] } as unknown as CompanionBot, 'wither', 300), undefined);
});

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Entity } from 'prismarine-entity';
import { type CompanionBot, hurtSince } from './shared.ts';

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

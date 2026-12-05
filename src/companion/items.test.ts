// Names as the model or a player writes them, turned into items of the game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data } from './fake_game.ts';
import { resolveItem } from './items.ts';

test('a word every object answers to is an item nobody knows', () => {
    // The tables these names are looked up in are objects, which inherit "constructor" and "__proto__".
    for (const word of ['constructor', 'Constructor', '__proto__']) {
        assert.deepEqual(resolveItem(word, data), { ok: false, suggestions: [] }, word);
        assert.deepEqual([data.hasItem(word), data.isBlock(word), data.isWalkThrough(word), data.stackSize(word), data.smeltInputs(word)], [false, false, false, 64, []], word);
    }
});

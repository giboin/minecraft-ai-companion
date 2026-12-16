// Names as the model or a player writes them, turned into items of the game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data } from './fake_game.ts';
import { armorPieces, itemVocabulary, ladderLabel, resolveItem } from './items.ts';

test('a word every object answers to is an item nobody knows', () => {
    // The tables these names are looked up in are objects, which inherit "constructor" and "__proto__".
    for (const word of ['constructor', 'Constructor', '__proto__']) {
        assert.deepEqual(resolveItem(word, data), { ok: false, suggestions: [] }, word);
        assert.deepEqual([data.hasItem(word), data.isBlock(word), data.isWalkThrough(word), data.stackSize(word), data.smeltInputs(word)], [false, false, false, 64, []], word);
    }
});

test('a tier and up: "iron_chestplate or better" is any chestplate from iron up, and reads back so', () => {
    const items = (name: string) => {
        const resolved = resolveItem(name, data);
        return resolved.ok ? resolved.items : null;
    };
    const iron = items('iron_chestplate or better');
    assert.deepEqual(iron?.slice(0, 3), ['iron_chestplate', 'diamond_chestplate', 'netherite_chestplate']);
    assert.deepEqual(items('at least iron helmet')?.[0], 'iron_helmet');
    assert.ok(items('stone pickaxe or better')?.includes('diamond_pickaxe'));
    assert.equal(items('stone pickaxe or better')?.includes('wooden_pickaxe'), false);
    // Something that comes in no tiers has no "better".
    assert.equal(items('dirt or better'), null);
    assert.equal(ladderLabel(iron!), 'iron_chestplate or better');
    assert.equal(ladderLabel(['oak_log', 'birch_log']), null);
});

test('a whole armor is four pieces, each written the way "obtain" takes it', () => {
    assert.deepEqual(armorPieces('iron armor'), ['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots']);
    assert.deepEqual(armorPieces('at least diamond armor'), ['diamond_helmet or better', 'diamond_chestplate or better', 'diamond_leggings or better', 'diamond_boots or better']);
    assert.equal(armorPieces('leather_horse_armor'), null);
    assert.equal(armorPieces('iron_chestplate'), null);
});

test('every name the vocabulary offers is read back as the items it says it stands for', () => {
    const vocabulary = itemVocabulary(data);
    assert.ok(vocabulary.items.some(item => item.name === 'oak_planks' && item.block));
    assert.ok(vocabulary.items.some(item => item.name === 'stick' && !item.block && item.look === null));
    assert.deepEqual(vocabulary.items.find(item => item.name === 'splash_potion_of_long_fire_resistance')?.look, { bottle: 'splash_potion', tint: '#FF9900' });
    for (const word of ['wood', 'bed', 'iron_chestplate or better']) assert.ok(vocabulary.many.some(entry => entry.name === word), word);
    for (const entry of vocabulary.many) assert.deepEqual(resolveItem(entry.name, data), { ok: true, items: entry.items }, entry.name);
});

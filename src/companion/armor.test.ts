import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextPiece } from './armor.ts';

test('a piece carried goes on when the slot is bare, or when it is better than what is worn', () => {
    assert.deepEqual(nextPiece({ iron_helmet: 1 }, {}, false), { item: 'iron_helmet', slot: 'head' });
    assert.deepEqual(nextPiece({ diamond_boots: 1, iron_boots: 1 }, {}, false), { item: 'diamond_boots', slot: 'feet' });
    assert.deepEqual(nextPiece({ diamond_chestplate: 1 }, { iron_chestplate: 1 }, false), { item: 'diamond_chestplate', slot: 'torso' });
    assert.equal(nextPiece({ leather_boots: 1 }, { iron_boots: 1 }, false), null);
    assert.equal(nextPiece({}, { iron_boots: 1 }, false), null);
});

test('in the nether a golden piece goes on first, boots before the rest, though iron is better', () => {
    const carried = { golden_helmet: 1, golden_boots: 1, iron_boots: 1, iron_helmet: 1 };
    assert.deepEqual(nextPiece(carried, {}, true), { item: 'golden_boots', slot: 'feet' });
    // Out of the nether, gold is only another armor.
    assert.deepEqual(nextPiece(carried, {}, false), { item: 'iron_boots', slot: 'feet' });
});

test('the gold that is worn stays on: it is not traded for iron in its slot', () => {
    assert.equal(nextPiece({ iron_boots: 1 }, { golden_boots: 1 }, true), null);
    // But the other slots are dressed, and a second piece of gold is no longer special.
    assert.deepEqual(nextPiece({ iron_boots: 1, iron_helmet: 1 }, { golden_boots: 1 }, true), { item: 'iron_helmet', slot: 'head' });
    assert.deepEqual(nextPiece({ iron_boots: 1 }, { golden_boots: 1 }, false), { item: 'iron_boots', slot: 'feet' });
});

test('a shield carried goes to the off-hand, once', () => {
    assert.deepEqual(nextPiece({ shield: 1 }, {}, false), { item: 'shield', slot: 'off-hand' });
    assert.equal(nextPiece({ shield: 1 }, { shield: 1 }, false), null);
});

test('in the End a carved pumpkin carried goes on the head, before a helmet, and stays on', () => {
    assert.deepEqual(nextPiece({ carved_pumpkin: 1, diamond_helmet: 1 }, {}, false, true), { item: 'carved_pumpkin', slot: 'head' });
    assert.deepEqual(nextPiece({ carved_pumpkin: 1 }, { diamond_helmet: 1 }, false, true), { item: 'carved_pumpkin', slot: 'head' });
    assert.equal(nextPiece({ diamond_helmet: 1 }, { carved_pumpkin: 1 }, false, true), null);
    // Out of the End, the helmet is worn again.
    assert.deepEqual(nextPiece({ diamond_helmet: 1 }, { carved_pumpkin: 1 }, false, false), { item: 'diamond_helmet', slot: 'head' });
});

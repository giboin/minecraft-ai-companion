import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containerId, itemsOf, MAX_CONTAINERS, mayTake, otherHalf, withOpened, withPlaced } from './chests.ts';
import type { AccessRule, ContainerRecord, Position } from './types.ts';

const at = (x: number, z: number, y = 64) => ({ x, y, z });
const chest = (x: number, z: number, block = 'chest') => ({ block, at: at(x, z), dimension: 'overworld' });
const nothing = new Set<string>();
const ruleFor = (item: string | null, area: { dimension: string; at: Position; radius: number } | null, allowed: boolean): AccessRule => ({ item, area, allowed });

test('open by default: everything may be taken, unless a rule says no', () => {
    assert.equal(mayTake([], true, nothing, chest(0, 0), 'diamond'), true);
    assert.equal(mayTake([ruleFor('diamond', null, false)], true, nothing, chest(0, 0), 'diamond'), false);
    assert.equal(mayTake([ruleFor('diamond', null, false)], true, nothing, chest(0, 0), 'cobblestone'), true);
});

test('closed by default: only what the bot put down, and what a rule opens', () => {
    assert.equal(mayTake([], false, nothing, chest(0, 0), 'cobblestone'), false);
    assert.equal(mayTake([], false, new Set(['0,64,0']), chest(0, 0), 'cobblestone'), true);
    const opened = ruleFor(null, { dimension: 'overworld', at: at(0, 0), radius: 8 }, true);
    assert.equal(mayTake([opened], false, nothing, chest(3, 0), 'cobblestone'), true);
    assert.equal(mayTake([opened], false, nothing, chest(30, 0), 'cobblestone'), false);
});

test('an ender chest is the bot\'s own: open whatever the setting, but a rule still speaks', () => {
    assert.equal(mayTake([], false, nothing, chest(0, 0, 'ender_chest'), 'diamond'), true);
    assert.equal(mayTake([ruleFor('diamond', null, false)], false, nothing, chest(0, 0, 'ender_chest'), 'diamond'), false);
});

test('an area is a dimension and a radius', () => {
    const rule = ruleFor(null, { dimension: 'overworld', at: at(0, 0), radius: 3 }, false);
    assert.equal(mayTake([rule], true, nothing, chest(2, 0), 'bread'), false);
    assert.equal(mayTake([rule], true, nothing, chest(10, 0), 'bread'), true);
    assert.equal(mayTake([rule], true, nothing, { block: 'chest', at: at(0, 0), dimension: 'the_nether' }, 'bread'), true);
});

test('the latest rule that fits wins', () => {
    const rules = [ruleFor('diamond', null, false), ruleFor(null, { dimension: 'overworld', at: at(0, 0), radius: 8 }, true)];
    assert.equal(mayTake(rules, true, nothing, chest(2, 0), 'diamond'), true, 'told later that the chest at home is free');
    assert.equal(mayTake(rules, true, nothing, chest(40, 0), 'diamond'), false);
});

test('the two halves of a double chest are one container', () => {
    const seen = (x: number, items: Record<string, number>) => ({ block: 'chest', at: at(x, 0), dimension: 'overworld', items });
    assert.equal(otherHalf(chest(0, 0), chest(1, 0)), true);
    assert.equal(otherHalf(chest(0, 0), chest(2, 0)), false);
    assert.equal(otherHalf(chest(0, 0, 'barrel'), chest(1, 0, 'barrel')), false);
    let records = withOpened([], seen(0, { oak_log: 4 }), 'a');
    records = withOpened(records, seen(1, { oak_log: 4 }), 'b');
    assert.equal(records.length, 1, 'counted once, not twice');
    assert.equal(records[0]?.id, containerId('overworld', at(1, 0)));
    // The same block opened again is the same record.
    assert.equal(withOpened(records, seen(1, { oak_log: 9 }), 'c').length, 1);
});

test('an ender chest keeps nothing of its own: it reads the one inventory', () => {
    const records = withOpened([], { block: 'ender_chest', at: at(0, 0), dimension: 'overworld', items: { diamond: 3 } }, 'a');
    assert.deepEqual(records[0]?.items, {});
    assert.deepEqual(itemsOf(records[0]!, { diamond: 3 }), { diamond: 3 });
});

test('a chest put down is known before it is opened, and not twice', () => {
    const once = withPlaced([], 'chest', at(5, 5), 'overworld');
    assert.equal(once[0]?.seen, null);
    assert.equal(withPlaced(once, 'chest', at(5, 5), 'overworld').length, 1);
});

test('the oldest are forgotten past the cap, those never opened first', () => {
    let records: ContainerRecord[] = [];
    for (let index = 0; index < MAX_CONTAINERS; index++) records = withOpened(records, { block: 'chest', at: at(index * 5, 0), dimension: 'overworld', items: {} }, `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}`);
    records = withPlaced(records, 'chest', at(9999, 0), 'overworld');
    assert.equal(records.length, MAX_CONTAINERS);
    assert.equal(records.some(record => record.at.x === 9999), false, 'the one never opened went first');
});

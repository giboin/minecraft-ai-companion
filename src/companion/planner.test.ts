import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGameData } from './game_data.ts';
import { resolveItem } from './items.ts';
import { plan } from './planner.ts';
import type { Goal, Inventory, ItemName, Step } from './types.ts';

const data = createGameData('1.21.1');

function run(goals: Goal[], inventory: Inventory = {}, nearby: string[] = []): Step[] {
    const result = plan(goals, inventory, around(nearby), data);
    assert.ok(result.ok, `expected a plan, got ${JSON.stringify(result)}`);
    return [...result.steps];
}

const around = (blocks: string[], mobs: string[] = []) => ({
    nearbyBlocks: new Set(blocks),
    stations: new Set(blocks),
    nearbyMobs: new Set(mobs),
});
const one = (item: ItemName, count = 1): Goal => ({ items: [item], count });
const summary = (steps: Step[]) =>
    steps.map(step => `${step.kind} ${step.item} x${step.kind === 'craft' ? step.times : step.count}`);

/** Apply a plan to an inventory, failing if a craft lacks an ingredient: the plan must be executable in order. */
function execute(steps: Step[], start: Inventory = {}): Record<ItemName, number> {
    const inv: Record<ItemName, number> = { ...start };
    for (const step of steps) {
        if (step.kind === 'mine' || step.kind === 'hunt') {
            inv[step.item] = (inv[step.item] ?? 0) + step.count;
        } else if (step.kind === 'craft') {
            const recipe = data
                .recipes(step.item)
                .find(r => Object.entries(r.ingredients).every(([name, n]) => (inv[name] ?? 0) >= n * step.times));
            assert.ok(recipe, `cannot craft ${step.item} x${step.times} with ${JSON.stringify(inv)}`);
            if (recipe.needsTable) assert.ok((inv.crafting_table ?? 0) >= 1, `no crafting table for ${step.item}`);
            for (const [name, n] of Object.entries(recipe.ingredients)) inv[name] = (inv[name] ?? 0) - n * step.times;
            inv[step.item] = (inv[step.item] ?? 0) + recipe.resultCount * step.times;
        } else {
            assert.ok((inv[step.input] ?? 0) >= step.count, `not enough ${step.input} to smelt`);
            inv[step.input] = (inv[step.input] ?? 0) - step.count;
            inv[step.item] = (inv[step.item] ?? 0) + step.count;
        }
    }
    return inv;
}

test('stone pickaxe from nothing aggregates the demand in planks', () => {
    const steps = run([one('stone_pickaxe')], {}, ['oak_log', 'stone']);
    assert.deepEqual(summary(steps), [
        'mine oak_log x3',
        'craft oak_planks x3',
        'craft crafting_table x1',
        'craft stick x1',
        'craft wooden_pickaxe x1',
        'mine cobblestone x3',
        'craft stone_pickaxe x1',
    ]);
    const inv = execute(steps);
    assert.equal(inv.stone_pickaxe, 1);
});

test('uses the wood that is in sight', () => {
    const steps = run([one('stone_pickaxe')], {}, ['birch_log', 'stone']);
    assert.equal(steps[0]?.item, 'birch_log');
    assert.ok(steps.every(step => !step.item.startsWith('oak')));
    execute(steps);
});

test('uses the wood already in the inventory', () => {
    const steps = run([one('stone_pickaxe')], { birch_log: 3 }, ['oak_log', 'stone']);
    assert.deepEqual(summary(steps).slice(0, 2), ['craft birch_planks x3', 'craft crafting_table x1']);
    execute(steps, { birch_log: 3 });
});

test('a crafting table nearby is not rebuilt', () => {
    const steps = run([one('stone_pickaxe')], {}, ['oak_log', 'stone', 'crafting_table']);
    assert.ok(!steps.some(step => step.item === 'crafting_table'));
    assert.equal(steps[0]?.kind === 'mine' ? steps[0].count : 0, 2);
});

test('a goal already reached gives an empty plan', () => {
    assert.deepEqual(run([one('stone_pickaxe')], { stone_pickaxe: 1 }), []);
});

test('only the missing part is planned', () => {
    const steps = run([one('oak_log', 10)], { oak_log: 4 }, ['oak_log']);
    assert.deepEqual(summary(steps), ['mine oak_log x6']);
});

test('nothing in sight: the mine step asks to explore for any variant', () => {
    const steps = run([{ items: resolveItemOk('wood'), count: 5 }]);
    const first = steps[0];
    assert.ok(first?.kind === 'mine');
    assert.equal(first.visible, false);
    assert.ok(first.searchFor.includes('oak_log') && first.searchFor.includes('birch_log'));
});

test('a group goal counts every variant held', () => {
    assert.deepEqual(run([{ items: resolveItemOk('wood'), count: 5 }], { oak_log: 2, birch_log: 3 }), []);
});

test('successive goals do not consume each other', () => {
    const steps = run([one('oak_planks', 4), one('crafting_table')], {}, ['oak_log']);
    const inv = execute(steps);
    assert.ok((inv.oak_planks ?? 0) >= 4);
    assert.equal(inv.crafting_table, 1);
});

test('iron ingot goes through a stone pickaxe, a furnace and fuel', () => {
    const steps = run([one('iron_ingot')], {}, ['oak_log', 'stone', 'iron_ore']);
    const kinds = summary(steps);
    assert.ok(kinds.includes('craft stone_pickaxe x1'));
    assert.ok(kinds.includes('craft furnace x1'));
    assert.ok(kinds.includes('mine raw_iron x1'));
    assert.equal(kinds.at(-1), 'smelt iron_ingot x1');
    execute(steps);
});

test('placed blocks are never mined to get one', () => {
    for (const item of ['chest', 'crafting_table', 'oak_planks']) {
        const steps = run([one(item)], {}, [item, 'oak_log']);
        assert.ok(!steps.some(step => step.kind === 'mine' && step.item === item), item);
    }
});

test('leaves are not a source of sticks', () => {
    const steps = run([one('stick', 4)], {}, ['oak_leaves', 'oak_log']);
    assert.deepEqual(summary(steps), ['mine oak_log x1', 'craft oak_planks x1', 'craft stick x1']);
});

test('unknown item', () => {
    const result = plan([one('stone_pikaxe')], {}, around([]), data);
    assert.deepEqual(result, { ok: false, reason: 'unknown_item', item: 'stone_pikaxe' });
});

test('items without a supported source are refused', () => {
    for (const item of ['ender_pearl', 'blaze_rod', 'gunpowder']) {
        const result = plan([one(item)], {}, around([]), data);
        assert.deepEqual(result, { ok: false, reason: 'unsupported', item }, item);
    }
});

test('planning stays fast', () => {
    const start = performance.now();
    run([one('diamond_pickaxe'), one('iron_chestplate'), one('bookshelf')], {}, ['oak_log']);
    assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`);
});

function resolveItemOk(name: string): readonly ItemName[] {
    const resolved = resolveItem(name, data);
    assert.ok(resolved.ok);
    return resolved.items;
}

test('item names', () => {
    assert.deepEqual(resolveItem('Stone Pickaxe', data), { ok: true, items: ['stone_pickaxe'] });
    assert.deepEqual(resolveItem('sticks', data), { ok: true, items: ['stick'] });
    assert.deepEqual(resolveItem('stone', data), { ok: true, items: ['cobblestone'] });
    assert.ok(resolveItemOk('wood').includes('cherry_log'));
    assert.ok(!resolveItemOk('wood').includes('stripped_oak_log'));
    const typo = resolveItem('stone_pikaxe', data);
    assert.ok(!typo.ok && typo.suggestions[0] === 'stone_pickaxe');
});

test('meat comes from the animal in sight', () => {
    const meat = resolveItemOk('food');
    assert.deepEqual([...meat].sort(), ['beef', 'chicken', 'mutton', 'porkchop', 'rabbit']);
    const result = plan([{ items: meat, count: 3 }], {}, around([], ['pig']), data);
    assert.ok(result.ok);
    const [step] = result.steps;
    assert.ok(step?.kind === 'hunt' && step.item === 'porkchop' && step.count === 3 && step.visible);
    assert.deepEqual(step.mobs, ['pig']);
});

test('no animal in sight: explore for any of them', () => {
    const result = plan([{ items: ['beef'], count: 2 }], {}, around([]), data);
    assert.ok(result.ok);
    const [step] = result.steps;
    assert.ok(step?.kind === 'hunt' && !step.visible);
    assert.deepEqual(step.mobs.slice().sort(), ['cow', 'mooshroom']);
    assert.ok(step.searchFor.includes('pig') && step.searchFor.includes('chicken'));
});

test('cooked food is hunted then smelted', () => {
    const result = plan([{ items: ['cooked_beef'], count: 2 }], {}, around(['oak_log', 'stone'], ['cow']), data);
    assert.ok(result.ok);
    const kinds = result.steps.map(step => `${step.kind} ${step.item}`);
    assert.ok(kinds.includes('hunt beef') && kinds.includes('craft furnace'));
    assert.equal(kinds.at(-1), 'smelt cooked_beef');
});

test('leather and feathers are hunted, rare drops are not', () => {
    assert.ok(plan([{ items: ['leather'], count: 1 }], {}, around([], ['cow']), data).ok);
    assert.ok(plan([{ items: ['feather'], count: 1 }], {}, around([], ['chicken']), data).ok);
    assert.deepEqual(plan([{ items: ['rabbit_foot'], count: 1 }], {}, around([], ['rabbit']), data), {
        ok: false,
        reason: 'unsupported',
        item: 'rabbit_foot',
    });
});

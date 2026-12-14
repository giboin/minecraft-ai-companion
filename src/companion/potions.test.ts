import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from './engine/engine.ts';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { resolveItem } from './items.ts';
import { BREWS, kindOfStack } from './potions.ts';
import type { Turn } from './schema.ts';
import type { ExecutorEvent, Task, TaskReport } from './types.ts';
import { validateTurn } from './validate.ts';

function setup(inventory: Record<string, number> = {}, visible: string[] = []) {
    const game = new FakeGame();
    game.inv = inventory;
    for (const kind of visible) game.visible.add(kind);
    const reports: TaskReport[] = [];
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places: new Map(),
        rooms: { last: () => undefined, save: () => {} },
        containers: new FakeContainers(),
        emit: (event: ExecutorEvent) => void (event.type === 'task_finished' && reports.push(event.report)),
        persist: () => {},
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const run = async (...tasks: Task[]) => {
        await executor.submit('replace', tasks);
        await executor.settled();
        return reports.map(report => (report.outcome === 'done' ? 'done' : report.reason));
    };
    return { game, run };
}

const obtain = (item: string, count = 1): Task => ({ type: 'obtain', items: [item], count });
const turn = (...tasks: Turn['tasks']): Turn => ({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' });

test('a potion is named by what it holds, as its label reads', () => {
    const potion = (name: string, potionId: number) => ({ name, components: [{ type: 'potion_contents', data: { potionId } }] });
    assert.equal(kindOfStack(potion('potion', 0)), 'water_bottle');
    assert.equal(kindOfStack(potion('potion', 3)), 'awkward_potion');
    assert.equal(kindOfStack(potion('potion', 11)), 'potion_of_fire_resistance');
    assert.equal(kindOfStack(potion('splash_potion', 14)), 'splash_potion_of_long_swiftness');
    // Nothing the registry names: the item's own name.
    assert.equal(kindOfStack(potion('potion', 999)), 'potion');
    assert.equal(kindOfStack({ name: 'glass_bottle' }), 'glass_bottle');
});

test('a potion as players say it resolves to its name', () => {
    for (const said of ['fire resistance potion', 'potion of fire resistance', 'potions of fire resistance', 'Fire Resistance Potions']) {
        assert.deepEqual(resolveItem(said, data), { ok: true, items: ['potion_of_fire_resistance'] }, said);
    }
    assert.deepEqual(resolveItem('long swiftness splash potion', data), { ok: true, items: ['splash_potion_of_long_swiftness'] });
    assert.deepEqual(resolveItem('water bottles', data), { ok: true, items: ['water_bottle'] });
    assert.deepEqual(resolveItem('awkward potion', data), { ok: true, items: ['awkward_potion'] });
});

test('every brewing is of items the game knows', () => {
    for (const brew of BREWS) for (const item of [brew.from, brew.with, brew.gives]) assert.ok(data.hasItem(item), `${item} in ${JSON.stringify(brew)}`);
});

test('fire resistance brewed from glass bottles: filled at water, nether wart then magma cream, on one powder at a stand made for it', async () => {
    // One rod for the stand, one for the powder that fuels it.
    const { game, run } = setup({ glass_bottle: 3, nether_wart: 1, magma_cream: 1, blaze_rod: 2, cobblestone: 3, crafting_table: 1, stone_pickaxe: 1 }, ['water']);
    assert.deepEqual(await run(obtain('potion_of_fire_resistance', 3)), ['done']);
    assert.equal(game.inv.potion_of_fire_resistance, 3);
    const calls = game.calls.filter(call => /^(use|brew|craft)/.test(call));
    assert.deepEqual(calls.filter(call => call.startsWith('use')), ['use glass_bottle', 'use glass_bottle', 'use glass_bottle']);
    // Both steps on one powder, one after the other at the stand.
    assert.ok(calls.includes('brew water_bottle nether_wart magma_cream'), game.calls.join(', '));
    assert.equal(game.inv.blaze_powder, 1);
});

test('awkward potions carried are brewed on, without going back to water', async () => {
    const { game, run } = setup({ awkward_potion: 2, magma_cream: 1, blaze_powder: 1, brewing_stand: 1 });
    assert.deepEqual(await run(obtain('potion_of_fire_resistance', 2)), ['done']);
    assert.equal(game.inv.potion_of_fire_resistance, 2);
    assert.ok(game.calls.includes('brew awkward_potion magma_cream'), game.calls.join(', '));
});

test('a potion is promised only when it can be brewed: the validator says what stands in the way', () => {
    const game = new FakeGame();
    // Without a blaze rod, nothing fuels the stand: the rod lies beyond (the Nether).
    game.inv = { awkward_potion: 1, magma_cream: 1, brewing_stand: 1 };
    const refused = validateTurn(turn({ type: 'obtain', item: 'fire resistance potion', count: 1 } as Turn['tasks'][number]), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!refused.ok);
    if (!refused.ok) assert.match(refused.errors.join(' '), /blaze/);
    game.inv.blaze_powder = 1;
    const ok = validateTurn(turn({ type: 'obtain', item: 'fire resistance potion', count: 1 } as Turn['tasks'][number]), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(ok.ok, JSON.stringify(ok));
    if (ok.ok) assert.deepEqual(ok.tasks, [obtain('potion_of_fire_resistance')]);
});

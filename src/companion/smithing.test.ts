import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from './engine/engine.ts';
import { knowledgeOf } from './engine/knowledge.ts';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import type { Turn } from './schema.ts';
import type { ExecutorEvent, Task, TaskReport } from './types.ts';
import { validateTurn } from './validate.ts';

const TEMPLATE = 'netherite_upgrade_smithing_template';

function setup(inventory: Record<string, number> = {}) {
    const game = new FakeGame();
    game.inv = inventory;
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
        return reports;
    };
    return { game, run };
}

const obtain = (item: string, count = 1): Task => ({ type: 'obtain', items: [item], count });
const turn = (...tasks: Turn['tasks']): Turn => ({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' });

test('every diamond tool, weapon and piece of armor upgrades to its netherite one, and no block does', () => {
    const smithing = knowledgeOf(data).smithing ?? [];
    for (const base of ['diamond_pickaxe', 'diamond_sword', 'diamond_chestplate', 'diamond_boots']) {
        assert.deepEqual(smithing.find(way => way.base === base), { base, addition: 'netherite_ingot', template: TEMPLATE, gives: base.replace('diamond', 'netherite') });
    }
    assert.ok(!smithing.some(way => way.base === 'diamond_block'));
});

test('a diamond pickaxe upgraded at a smithing table made for it: the ingot crafted of scrap and gold, what it bore kept', async () => {
    const { game, run } = setup({ diamond_pickaxe: 1, [TEMPLATE]: 1, netherite_scrap: 4, gold_ingot: 4, iron_ingot: 2, oak_planks: 4, crafting_table: 1 });
    game.gearList.push({ item: 'diamond_pickaxe', enchantments: ['efficiency'], wear: 0 });
    const reports = await run(obtain('netherite_pickaxe'));
    assert.deepEqual(reports.map(report => report.outcome), ['done'], JSON.stringify(reports));
    assert.equal(game.inv.netherite_pickaxe, 1);
    assert.equal(game.inv.diamond_pickaxe ?? 0, 0);
    assert.equal(game.inv[TEMPLATE] ?? 0, 0);
    assert.ok(game.calls.includes('smith diamond_pickaxe with netherite_ingot'), game.calls.join(', '));
    // The report reads what the upgrade bears in the bags.
    assert.match(JSON.stringify(reports[0]), /netherite pickaxe bears efficiency/);
});

test('scrap is smelted of ancient debris carried', async () => {
    const { game, run } = setup({ ancient_debris: 4, coal: 2, furnace: 1 });
    const reports = await run(obtain('netherite_scrap', 4));
    assert.deepEqual(reports.map(report => report.outcome), ['done'], JSON.stringify(reports));
    assert.equal(game.inv.netherite_scrap, 4);
});

test('a second template is copied of the one carried, with diamonds and netherrack', async () => {
    const { game, run } = setup({ [TEMPLATE]: 1, diamond: 7, netherrack: 1, crafting_table: 1 });
    const reports = await run(obtain(TEMPLATE, 2));
    assert.deepEqual(reports.map(report => report.outcome), ['done'], JSON.stringify(reports));
    assert.equal(game.inv[TEMPLATE], 2);
});

test('without a template, the validator says where one is found instead of promising the upgrade', () => {
    const game = new FakeGame();
    game.inv = { diamond_pickaxe: 1, netherite_ingot: 1, smithing_table: 1 };
    const refused = validateTurn(turn({ type: 'obtain', item: 'netherite pickaxe', count: 1 } as Turn['tasks'][number]), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!refused.ok);
    if (!refused.ok) assert.match(refused.errors.join(' '), /bastion/);
    game.inv[TEMPLATE] = 1;
    const ok = validateTurn(turn({ type: 'obtain', item: 'netherite pickaxe', count: 1 } as Turn['tasks'][number]), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(ok.ok, JSON.stringify(ok));
});

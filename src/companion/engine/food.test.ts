import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from '../fake_game.ts';
import type { ExecutorEvent, ItemName, Task } from '../types.ts';
import { openWater } from '../compositions/fish.ts';
import { validateTurn } from '../validate.ts';
import { Engine } from './engine.ts';
import { knowledgeOf } from './knowledge.ts';

function setup() {
    const game = new FakeGame();
    const events: ExecutorEvent[] = [];
    const said = () => events.filter(event => event.type === 'foraging').length;
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places: new Map(),
        rooms: { last: () => undefined, save: () => {} },
        containers: new FakeContainers(),
        emit: event => events.push(event),
        persist: () => {},
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const reports = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report] : []));
    return { game, executor, reports, said };
}

const obtain = (item: ItemName, count = 1): Task => ({ type: 'obtain', items: [item], count });

test('fish are caught with the rod carried, in the water in sight, and cooked', async () => {
    const { game, executor, reports } = setup();
    game.inv = { fishing_rod: 1, furnace: 1, coal: 2 };
    game.visible.add('water');
    await executor.submit('replace', [obtain('cooked_cod', 2)]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.ok(game.calls.includes('fish cod'));
    assert.equal(game.inv.cooked_cod, 2);
});

test('without a rod, one is made of sticks and string before fishing', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stick: 3, string: 2, crafting_table: 1 };
    game.visible.add('water');
    await executor.submit('replace', [obtain('salmon', 1)]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    const fished = game.calls.indexOf('fish salmon');
    assert.ok(fished > 0 && game.calls.slice(0, fished).some(call => call.includes('fishing_rod')), game.calls.join(', '));
});

test('a name tag is fished for in open water, what else bites is kept', async () => {
    const { game, executor, reports } = setup();
    game.inv = { fishing_rod: 1 };
    game.visible.add('water');
    game.catches = ['cod', 'lily_pad', 'name_tag'];
    await executor.submit('replace', [obtain('name_tag', 1)]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.deepEqual(game.calls, ['fish name_tag in open water']);
    assert.equal(game.inv.cod, 1);
});

test('no open water in sight for a treasure: other water is looked for', async () => {
    const { game, executor, reports } = setup();
    game.inv = { fishing_rod: 1 };
    game.visible.add('water');
    game.openWaterAfter = 1;
    await executor.submit('replace', [obtain('saddle', 1)]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.deepEqual(game.calls, ['fish saddle in open water', 'fish saddle in open water', 'explore', 'fish saddle in open water']);
});

test('no open water anywhere: the player is told what was not found', async () => {
    const { game, executor, reports } = setup();
    game.inv = { fishing_rod: 1 };
    game.visible.add('water');
    game.openWaterAfter = 1000;
    await executor.submit('replace', [obtain('name_tag', 1)]);
    await executor.settled();
    assert.deepEqual(reports().map(r => (r.outcome === 'blocked' ? [r.reason, r.subject] : [r.outcome])), [['not_found', 'name_tag']]);
});

test('a hungry bot eats the fish it carries, and the stews', async () => {
    for (const food of ['cooked_salmon', 'mushroom_stew', 'pumpkin_pie', 'golden_carrot']) {
        const { game, executor } = setup();
        game.visible.add('oak_log');
        game.hunger = 6;
        game.inv = { [food]: 2 };
        await executor.submit('replace', [obtain('oak_log', 1)]);
        await executor.settled();
        assert.equal(game.calls[0], `eat ${food}`, food);
        assert.equal(game.calls.at(-1), 'mine oak_log', food);
    }
});

test('a food that would not be eaten twice in a row is left for another', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.hunger = 6;
    game.inv = { cake: 1, cooked_cod: 2 };
    game.uneatable.add('cake');
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls.slice(0, 3), ['eat cake', 'eat cake', 'eat cooked_cod']);
    assert.equal(game.calls.at(-1), 'mine oak_log');
});

test('a hungry bot with nothing to eat does not spend its gold on golden carrots', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.hunger = 6;
    game.inv = { gold_ingot: 9, carrot: 4, crafting_table: 1 };
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.ok(game.calls[0]?.startsWith('eat carrot'), game.calls.join(', '));
});

test('what is poisonous or a draw is never eaten, and what bites only in open water is a treasure', () => {
    const know = knowledgeOf(data);
    for (const item of ['pufferfish', 'rotten_flesh', 'spider_eye', 'chicken', 'suspicious_stew', 'chorus_fruit', 'golden_apple']) assert.equal(know.foods[item], undefined, item);
    // A meal to take along fills three points, cooked or as it is: a berry is no meal, a raw cod is.
    for (const item of ['cooked_cod', 'mutton', 'cod', 'bread', 'rabbit_stew']) assert.ok(know.meals.includes(item), item);
    for (const item of ['sweet_berries', 'cookie', 'melon_slice', 'dried_kelp']) assert.ok(!know.meals.includes(item), item);
    assert.equal(know.caught.name_tag?.open, true);
    assert.equal(know.caught.cod?.open, undefined);
});

test('open water is five by five of water, two deep, under two of air', () => {
    const pond = (x: number, y: number, z: number) => Math.abs(x) <= 2 && Math.abs(z) <= 2 && y <= 0 && y >= -1;
    const air = (x: number, y: number, z: number) => !pond(x, y, z) && y > 0;
    assert.equal(openWater(pond, air, { x: 0, y: 0, z: 0 }), true);
    assert.equal(openWater(pond, air, { x: 1, y: 0, z: 0 }), false);
    const shallow = (x: number, y: number, z: number) => pond(x, y, z) && y === 0;
    assert.equal(openWater(shallow, air, { x: 0, y: 0, z: 0 }), false);
});

test('what takes long to fish for is told to the player, and only sent once they answered', () => {
    const game = new FakeGame();
    game.inv = { fishing_rod: 1 };
    game.visible.add('water');
    const told = new Set<string>();
    const answered = new Set<string>();
    const searches = { agreed: (item: string) => answered.has(item), offered: (item: string) => void told.add(item) };
    const ask = (item: string) => validateTurn({ queue: 'replace', tasks: [{ type: 'obtain', item, count: 1 }], stance: 'keep', remember: [], reply: '' }, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    const first = ask('nautilus_shell');
    assert.equal(first.ok, false);
    assert.match(first.ok ? '' : first.errors.join(' '), /about 50 minutes in all of fishing.*ask whether to go ahead/);
    assert.deepEqual([...told], ['long:nautilus_shell']);
    answered.add('long:nautilus_shell');
    assert.equal(ask('nautilus_shell').ok, true);
    // A few fish are quick: nothing to ask.
    assert.equal(ask('cod').ok, true);
});

test('a hungry bot with nothing to eat picks the ripe berries in sight, without looking elsewhere for them', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.visible.add('sweet_berry_bush:ripe');
    game.hunger = 6;
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.ok(!game.calls.some(call => call.startsWith('explore')), game.calls.join(', '));
    assert.ok(game.calls.includes('mine sweet_berries'), game.calls.join(', '));
    assert.ok(game.calls.includes('eat sweet_berries'), game.calls.join(', '));
});

test('a hungry bot with nothing to eat says it goes off for food, once, and not when it eats what it carries', async () => {
    const off = setup();
    off.game.visible.add('oak_log');
    off.game.visible.add('sweet_berry_bush:ripe');
    off.game.hunger = 2;
    await off.executor.submit('replace', [obtain('oak_log', 1)]);
    await off.executor.settled();
    assert.equal(off.said(), 1);

    const fed = setup();
    fed.game.visible.add('oak_log');
    fed.game.inv = { bread: 3 };
    fed.game.hunger = 6;
    await fed.executor.submit('replace', [obtain('oak_log', 1)]);
    await fed.executor.settled();
    assert.equal(fed.said(), 0);
});

test('a bot gone off for food is cut short by a monster it meets on the way, and deals with it first', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.visible.add('sweet_berry_bush:ripe');
    game.hunger = 6;
    // The first picking meets a zombie and goes on until it is stopped; unwatched, it would end on its own after three seconds.
    let release: ((outcome: { interrupted: boolean; log: string }) => void) | null = null;
    const mine = game.mine.bind(game);
    let picks = 0;
    game.mine = (...args: Parameters<typeof mine>) => {
        if (!args[0].some(block => block.startsWith('sweet_berry_bush')) || picks++ > 0) return mine(...args);
        game.calls.push('mine sweet_berries');
        game.monsters.push({ id: 1, kind: 'zombie', position: { x: 2, y: 64, z: 0 } });
        return new Promise(resolve => {
            release = resolve;
            setTimeout(() => resolve({ interrupted: false, log: 'never stopped' }), 3000).unref();
        });
    };
    const stop = game.stop.bind(game);
    game.stop = () => {
        release?.({ interrupted: true, log: '' });
        release = null;
        return stop();
    };
    const started = Date.now();
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.ok(Date.now() - started < 2500, `the picking ran on with the zombie at its side: ${game.calls.join(', ')}`);
    const first = game.calls.indexOf('mine sweet_berries');
    assert.ok(game.calls.slice(first + 1).some(call => call === 'shelter' || call.startsWith('fight')), game.calls.join(', '));
});

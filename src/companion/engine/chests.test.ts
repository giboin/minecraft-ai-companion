import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from '../fake_game.ts';
import { validateTurn } from '../validate.ts';
import { checkPattern } from '../patterns/check.ts';
import type { TaskRequest, Turn } from '../schema.ts';
import type { ExecutorEvent, ItemName, Position, Task } from '../types.ts';
import { Engine } from './engine.ts';

const home: Position = { x: 12, y: 64, z: 0 };
const farChest: Position = { x: 40, y: 64, z: 0 };

function setup(open = true) {
    const game = new FakeGame();
    const containers = new FakeContainers(open);
    game.hooks = { seen: seen => containers.opened(seen), gone: (at, dimension) => containers.gone(at, dimension), may: (container, item) => containers.mayTake(container, item) };
    const events: ExecutorEvent[] = [];
    const places = new Map<string, Position>();
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places,
        rooms: { last: () => undefined, save: () => {} },
        containers,
        emit: event => events.push(event),
        persist: () => {},
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const outcomes = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report.outcome] : []));
    /** A chest the bot has opened before: it knows what it held, and it stands there. */
    const remember = (at: Position, items: Record<ItemName, number>, block = 'chest', real: Record<ItemName, number> = items) => {
        game.vaults.set(`${at.x},${at.y},${at.z}`, { block, items: { ...real } });
        containers.opened({ block, at, dimension: 'overworld', items });
    };
    return { game, containers, executor, events, outcomes, remember, places };
}

const obtain = (item: ItemName, count = 1): Task => ({ type: 'obtain', items: [item], count });
/** A turn of one task, as the model writes it: typed, so that a field the schema does not have is not sent unseen. */
const turnOf = (task: TaskRequest): Turn => ({ queue: 'replace', tasks: [task], stance: 'keep', remember: [], reply: '' });

test('what was seen in a chest is fetched when it is needed', async () => {
    const { game, executor, outcomes, remember } = setup();
    remember(home, { oak_planks: 8 });
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.equal(game.inv.oak_planks, 4);
    assert.deepEqual(game.calls.filter(call => call !== 'goTo'), ['take oak_planks']);
    assert.deepEqual(outcomes(), ['done']);
});

test('what is made of what is in the chest: the planks come out of it for the sticks', async () => {
    const { game, executor, remember } = setup();
    remember(home, { oak_planks: 8 });
    await executor.submit('replace', [obtain('stick', 4)]);
    await executor.settled();
    assert.equal(game.inv.stick, 4);
    assert.ok(game.calls.includes('take oak_planks'));
    assert.ok(!game.calls.includes('mine oak_log'));
});

test('an item forbidden by a rule is not taken, and nothing else gives it', async () => {
    const { game, containers, executor, outcomes, remember } = setup();
    remember(home, { oak_planks: 8 });
    containers.addRule({ item: 'oak_planks', area: null, allowed: false });
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.ok(!game.calls.some(call => call.startsWith('take')));
    assert.equal(game.inv.oak_planks, undefined);
    assert.notDeepEqual(outcomes(), ['done']);
});

test('with the chests closed, only the ones the bot put down are used', async () => {
    const { game, containers, executor, remember } = setup(false);
    remember(home, { oak_planks: 8 });
    remember({ x: 20, y: 64, z: 0 }, { oak_planks: 8 });
    containers.own.add('20,64,0');
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.equal(game.inv.oak_planks, 4);
    assert.equal(game.here.x, 20, 'went to its own chest, not the other one');
});

test('a chest holding less than was remembered is read again, not insisted on', async () => {
    const { game, containers, executor, remember } = setup();
    // The player took most of it since: the bot remembers 8, there are 2.
    remember(home, { oak_planks: 8 }, 'chest', { oak_planks: 2 });
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.equal(game.inv.oak_planks, 2);
    assert.equal(containers.containers('overworld')[0]?.items.oak_planks, 0, 'what the chest holds now is known');
});

test('a chest that is gone is forgotten', async () => {
    const { game, containers, executor, remember } = setup();
    remember(home, { oak_planks: 8 });
    game.vaults.delete(`${home.x},${home.y},${home.z}`);
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.equal(containers.containers('overworld').length, 0);
});

test('stored in a chest remembered from before, when none is close', async () => {
    const { game, containers, executor, outcomes, remember } = setup();
    remember(farChest, {});
    game.inv = { oak_log: 4 };
    await executor.submit('replace', [{ type: 'store', items: ['oak_log'], count: 4, into: null, player: null }]);
    await executor.settled();
    assert.equal(game.inv.oak_log, undefined);
    assert.deepEqual(game.vaults.get('40,64,0')?.items, { oak_log: 4 });
    assert.deepEqual(containers.containers('overworld')[0]?.items, { oak_log: 4 }, 'and now it knows what is in there');
    assert.deepEqual(outcomes(), ['done']);
});

test('stored in an ender chest, which every other one then shows', async () => {
    const { game, containers, executor, remember } = setup();
    remember(farChest, {}, 'ender_chest');
    remember({ x: 90, y: 64, z: 0 }, {}, 'ender_chest');
    game.inv = { diamond: 3 };
    await executor.submit('replace', [{ type: 'store', items: ['diamond'], count: 3, into: null, player: null }]);
    await executor.settled();
    assert.deepEqual(containers.ender, { diamond: 3 });
    assert.deepEqual(containers.containers('overworld').map(record => record.items), [{ diamond: 3 }, { diamond: 3 }]);
});

test('fetched from an ender chest, wherever it was filled', async () => {
    const { game, containers, executor, remember } = setup();
    remember(farChest, { diamond: 3 }, 'ender_chest');
    game.vaults.get('40,64,0')!.items = { diamond: 3 };
    containers.ender = { diamond: 3 };
    await executor.submit('replace', [obtain('diamond', 2)]);
    await executor.settled();
    assert.equal(game.inv.diamond, 2);
});

test('no chest known and none close: refused as before', async () => {
    const { game, executor, outcomes } = setup();
    game.inv = { oak_log: 4 };
    await executor.submit('replace', [{ type: 'store', items: ['oak_log'], count: 4, into: null, player: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
});

test('a reserve task writes the rule: an item anywhere, or the chests around a place', async () => {
    const { game, containers, executor, outcomes } = setup();
    game.playerAt = { x: 5, y: 64, z: 5 };
    await executor.submit('replace', [
        { type: 'reserve', item: 'diamond', place: null, allowed: false, player: 'louis' },
        { type: 'reserve', item: null, place: 'player', allowed: false, player: 'louis' },
    ]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done', 'done']);
    assert.deepEqual(containers.rules[0], { item: 'diamond', area: null, allowed: false });
    assert.deepEqual(containers.rules[1]?.area, { dimension: 'overworld', at: { x: 5, y: 64, z: 5 }, radius: 3 });
});

test('the model may send reserve, with an item or a place, and is told when it names neither', () => {
    const game = new FakeGame();
    const check = (task: TaskRequest) => validateTurn(turnOf(task), { data, world: game, player: 'louis', knownPlaces: ['home'], hasRoom: false });
    const fine = check({ type: 'reserve', item: 'diamond', place: null, allowed: false });
    assert.equal(fine.ok, true);
    assert.deepEqual(fine.ok && fine.tasks[0], { type: 'reserve', item: 'diamond', place: null, allowed: false, player: 'louis' });
    assert.equal(check({ type: 'reserve', item: null, place: 'home', allowed: true }).ok, true);
    assert.equal(check({ type: 'reserve', item: null, place: 'player', allowed: false }).ok, true);
    const empty = check({ type: 'reserve', item: null, place: null, allowed: false });
    assert.equal(empty.ok, false);
    assert.equal(check({ type: 'reserve', item: 'unobtainium', place: null, allowed: false }).ok, false);
    assert.equal(check({ type: 'reserve', item: null, place: 'nowhere_known', allowed: false }).ok, false);
});

test('a chest the bot puts down is a place to store into from then on', async () => {
    const { game, containers, executor, outcomes } = setup();
    game.inv = { chest: 1 };
    game.groundLevel = 64;
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'chest', where: { kind: 'here' }, direction: null, cells: null } as Task]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    const known = containers.containers('overworld');
    assert.equal(known.length, 1);
    assert.equal(known[0]?.block, 'chest');
    assert.equal(known[0]?.seen, null, 'never looked into');
});

// ---- a chest the player points at ------------------------------------------------

/** A chest the bot has never seen: it is there in the world, and nowhere in the bot's memory. */
const unseen = (game: FakeGame, at: Position, items: Record<ItemName, number>, block = 'chest') => game.vaults.set(`${at.x},${at.y},${at.z}`, { block, items: { ...items } });
const takeTask = (items: ItemName[] | null, place: string | null, count: number | null = null): Task => ({ type: 'take', items, count, place, player: 'louis' });

test('the player points at a chest never seen: the bot takes what was asked and tells what is left', async () => {
    const { game, containers, executor, events } = setup();
    game.playerAt = { x: 30, y: 64, z: 30 };
    unseen(game, { x: 31, y: 64, z: 30 }, { diamond: 5, bread: 9 });
    await executor.submit('replace', [takeTask(['diamond'], 'player', 2)]);
    await executor.settled();
    assert.equal(game.inv.diamond, 2);
    assert.ok(events.map(event => JSON.stringify(event)).some(event => event.includes('chest_opened') && event.includes('"diamond":3') && event.includes('"bread":9')));
    assert.deepEqual(containers.containers('overworld')[0]?.items, { diamond: 3, bread: 9 }, 'known from now on');
});

test('asked in person, the chest is opened to the bot whatever the rules say', async () => {
    const { game, containers, executor, outcomes } = setup(false);
    containers.addRule({ item: 'diamond', area: null, allowed: false });
    game.playerAt = { x: 30, y: 64, z: 30 };
    unseen(game, { x: 31, y: 64, z: 30 }, { diamond: 5 });
    await executor.submit('replace', [takeTask(['diamond'], 'player')]);
    await executor.settled();
    assert.equal(game.inv.diamond, 5);
    assert.deepEqual(outcomes(), ['done']);
});

test('looking only: nothing is taken, and the chest is known afterwards', async () => {
    const { game, containers, executor, outcomes } = setup();
    unseen(game, { x: 5, y: 64, z: 0 }, { oak_log: 40 });
    await executor.submit('replace', [takeTask(null, null)]);
    await executor.settled();
    assert.equal(game.inv.oak_log, undefined);
    assert.deepEqual(containers.containers('overworld')[0]?.items, { oak_log: 40 });
    assert.deepEqual(outcomes(), ['done']);
});

test('what the chest does not hold is said, and what it holds is known all the same', async () => {
    const { game, containers, executor, outcomes } = setup();
    unseen(game, { x: 5, y: 64, z: 0 }, { oak_log: 40 });
    await executor.submit('replace', [takeTask(['diamond'], null)]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
    assert.deepEqual(containers.containers('overworld')[0]?.items, { oak_log: 40 });
});

test('no chest where the player points: refused, not invented', async () => {
    const { game, executor, outcomes } = setup();
    game.playerAt = { x: 30, y: 64, z: 30 };
    await executor.submit('replace', [takeTask(['diamond'], 'player')]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
});

test('the model may send take, and a pattern may not', () => {
    const game = new FakeGame();
    const check = (task: TaskRequest) => validateTurn(turnOf(task), { data, world: game, player: 'louis', knownPlaces: ['home'], hasRoom: false });
    assert.equal(check({ type: 'take', item: 'diamond', count: 3, place: 'home' }).ok, true);
    assert.equal(check({ type: 'take', item: null, count: null, place: 'player' }).ok, true);
    assert.equal(check({ type: 'take', item: 'diamond', count: 0, place: null }).ok, false);
    assert.equal(check({ type: 'take', item: 'diamond', count: 1, place: 'nowhere_known' }).ok, false);
    // What may be taken out of chests is the player's word: a pattern has no such step, nor one that changes the rules.
    const steps = (step: object) => checkPattern({ format: 1, name: 'raid', doc: 'Empties a chest.', steps: [step] }, { data }).map(problem => `${problem.path}: ${problem.message}`);
    for (const step of [{ type: 'take', item: 'diamond', count: 3, place: 'home' }, { type: 'reserve', item: 'diamond', place: null, allowed: true }]) {
        assert.deepEqual(steps(step), [`/steps/0/type: "${step.type}" is not a kind of step; it is one of: obtain, give, store, come, goto, mark, tend, check, locate, explore, sleep, search, breed, kill, herd, tame, pet, enchant, combine, build, do, dig, structure, script`]);
    }
});

test('"the chest at the player\'s side" is refused when the player is not in sight, and says what to send instead', () => {
    const game = new FakeGame();
    game.player = null;
    const check = (task: TaskRequest) => validateTurn(turnOf(task), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    const reserve = check({ type: 'reserve', item: null, place: 'player', allowed: false });
    assert.ok(!reserve.ok && reserve.errors.join(' ').includes('"item"'));
    assert.ok(!check({ type: 'take', item: 'diamond', count: null, place: 'player' }).ok);
    // With the item, nothing about a place is needed.
    assert.ok(check({ type: 'reserve', item: 'diamond', place: null, allowed: false }).ok);
});

test('what only a chest can give is promised when the bot knows the chest, and refused when it does not', () => {
    const game = new FakeGame();
    const ask = (containers?: FakeContainers) =>
        validateTurn(turnOf({ type: 'obtain', item: 'heart_of_the_sea', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, ...(containers ? { containers } : {}) });
    // A heart of the sea is found, not made: nothing but a chest can hand one over.
    assert.equal(ask().ok, false);
    const known = new FakeContainers();
    known.opened({ block: 'chest', at: { x: 5, y: 64, z: 5 }, dimension: 'overworld', items: { heart_of_the_sea: 1 } });
    assert.equal(ask(known).ok, true);
    // And not when a rule keeps it out of reach.
    known.addRule({ item: 'heart_of_the_sea', area: null, allowed: false });
    assert.equal(ask(known).ok, false);
});

// ---- a chest chosen to store into -------------------------------------------------

const storeInto = (into: string | null, item: ItemName, count: number): Task => ({ type: 'store', items: [item], count, into, player: 'louis' });

test('stored into the ender chest asked for, not into the ordinary chest that is nearer', async () => {
    const { game, containers, executor, outcomes, remember } = setup();
    game.chest = {}; // an ordinary chest right by the bot
    remember(farChest, {}, 'ender_chest');
    game.inv = { diamond: 3 };
    await executor.submit('replace', [storeInto('ender', 'diamond', 3)]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.deepEqual(game.chest, {}, 'the chest at hand is left alone');
    assert.deepEqual(containers.ender, { diamond: 3 });
    assert.equal(game.inv.diamond, undefined);
});

test('no ender chest known: refused, and the ordinary one is not used instead', async () => {
    const { game, executor, outcomes } = setup();
    game.chest = {};
    game.inv = { diamond: 3 };
    await executor.submit('replace', [storeInto('ender', 'diamond', 3)]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
    assert.deepEqual(game.chest, {});
    assert.equal(game.inv.diamond, 3);
});

test('stored into the chest nearest to a place that was named', async () => {
    const { game, executor, outcomes, places, remember } = setup();
    places.set('home', { x: 200, y: 64, z: 200 });
    remember({ x: 203, y: 64, z: 201 }, {});
    remember({ x: 40, y: 64, z: 0 }, {});
    game.inv = { oak_log: 5 };
    await executor.submit('replace', [storeInto('home', 'oak_log', 5)]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.deepEqual(game.vaults.get('203,64,201')?.items, { oak_log: 5 });
    assert.deepEqual(game.vaults.get('40,64,0')?.items, {});
});

test('the model is told when the chest it names is not one the bot knows', () => {
    const game = new FakeGame();
    const ask = (into: string | null, containers?: FakeContainers, known: string[] = []) =>
        validateTurn(turnOf({ type: 'store', item: 'diamond', count: 2, into }), { data, world: game, player: 'louis', knownPlaces: known, hasRoom: false, ...(containers ? { containers } : {}) });
    const none = new FakeContainers();
    const refused = ask('ender', none);
    assert.ok(!refused.ok && refused.errors.join(' ').includes('ender chest'));
    const knows = new FakeContainers();
    knows.opened({ block: 'ender_chest', at: { x: 1, y: 64, z: 1 }, dimension: 'overworld', items: {} });
    const fine = ask('Ender Chest', knows);
    assert.ok(fine.ok && fine.tasks[0]?.type === 'store' && fine.tasks[0].into === 'ender');
    assert.ok(ask(null, none).ok, 'an ordinary chest needs nothing known');
    assert.ok(!ask('nowhere_known', none).ok);
    assert.ok(ask('home', none, ['home']).ok);
});

test('an ender chest in sight is looked into by name, and is known afterwards', async () => {
    const { game, containers, executor, outcomes } = setup();
    game.chest = {};
    game.vaults.set('4,64,0', { block: 'ender_chest', items: {} });
    game.vaults.set('3,64,0', { block: 'chest', items: { bread: 2 } });
    await executor.submit('replace', [{ type: 'take', items: null, count: null, place: 'ender', player: 'louis' }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    // The ordinary chest, nearer, was not the one opened.
    assert.deepEqual(containers.containers('overworld').map(record => record.block), ['ender_chest']);
});

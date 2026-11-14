import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Executor } from './executor.ts';
import { data, FakeGame } from './fake_game.ts';
import type { ExecutorEvent, ExecutorState, ItemName, Position, Task } from './types.ts';

function setup() {
    const game = new FakeGame();
    const events: ExecutorEvent[] = [];
    const places = new Map<string, Position>();
    let saved: ExecutorState = { queue: [], stance: { kind: 'free' } };
    const executor = new Executor({
        data,
        world: game,
        skills: game,
        places,
        emit: event => events.push(event),
        persist: state => {
            saved = state;
        },
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const reports = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report] : []));
    return { game, events, places, executor, reports, saved: () => saved };
}

const obtain = (item: ItemName, count = 1): Task => ({ type: 'obtain', items: [item], count });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test('stone pickaxe from nothing, trees out of sight', async () => {
    const { game, executor, events, reports } = setup();
    game.hidden.set('oak_log', 2);
    game.visible.add('stone');
    await executor.submit('replace', [obtain('stone_pickaxe')]);
    await executor.settled();
    assert.equal(game.inv.stone_pickaxe, 1);
    assert.equal(game.hops, 2);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.equal(events.at(-1)?.type, 'queue_empty');
    assert.deepEqual(game.calls.filter(call => call !== 'explore'), [
        'mine oak_log',
        'craft oak_planks',
        'craft crafting_table',
        'craft stick',
        'craft wooden_pickaxe',
        'mine cobblestone',
        'craft stone_pickaxe',
    ]);
});

test('a gesture interrupted by a reflex is replayed', async () => {
    const { game, executor, events, reports } = setup();
    game.visible.add('oak_log').add('stone');
    game.interruptOnce.add('mine cobblestone');
    await executor.submit('replace', [obtain('stone_pickaxe')]);
    await executor.settled();
    assert.equal(game.inv.stone_pickaxe, 1);
    assert.equal(game.calls.filter(call => call === 'mine cobblestone').length, 2);
    assert.ok(events.some(event => event.type === 'interrupted'));
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('gives up when the resource is nowhere to be found', async () => {
    const { executor, reports, game } = setup();
    await executor.submit('replace', [obtain('oak_log', 3)]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'not_found' && report.subject === 'oak_log');
    assert.equal(game.hops, 8);
});

test('a step that keeps failing blocks the task and drops what depended on it', async () => {
    const { game, executor, events } = setup();
    game.inv.oak_log = 1;
    game.broken.add('craft oak_planks');
    await executor.submit('replace', [obtain('oak_planks', 4), { type: 'give', items: ['oak_planks'], count: null, player: 'louis' }]);
    await executor.settled();
    const finished = events.find(event => event.type === 'task_finished');
    assert.ok(finished?.type === 'task_finished' && finished.report.outcome === 'blocked');
    assert.equal(finished.report.reason, 'step_failed');
    assert.equal(finished.dropped.length, 1);
    assert.equal(game.calls.length, 3);
    assert.deepEqual(executor.state().queue, []);
});

test('unsupported item is refused without a gesture', async () => {
    const { game, executor, reports } = setup();
    await executor.submit('replace', [obtain('ender_pearl')]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'unsupported');
    assert.deepEqual(game.calls, []);
});

test('obtain then give', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('oak_log');
    await executor.submit('replace', [obtain('oak_log', 5), { type: 'give', items: ['oak_log'], count: 5, player: 'louis' }]);
    await executor.settled();
    assert.equal(game.given.oak_log, 5);
    assert.equal(game.inv.oak_log, undefined);
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
});

test('give all empties the inventory', async () => {
    const { game, executor } = setup();
    game.inv = { oak_log: 7, stick: 2, wooden_pickaxe: 1 };
    await executor.submit('replace', [{ type: 'give', items: 'all', count: null, player: 'louis' }]);
    await executor.settled();
    assert.deepEqual(game.inv, {});
    assert.deepEqual(game.given, { oak_log: 7, stick: 2, wooden_pickaxe: 1 });
});

test('give to an absent player, store without a chest, give nothing', async () => {
    const { game, executor, reports } = setup();
    game.inv = { oak_log: 2 };
    await executor.submit('replace', [{ type: 'give', items: ['oak_log'], count: null, player: 'nobody' }]);
    await executor.settled();
    await executor.submit('replace', [{ type: 'store', items: 'all', count: null }]);
    await executor.settled();
    await executor.submit('replace', [{ type: 'give', items: ['stick'], count: null, player: 'louis' }]);
    await executor.settled();
    assert.deepEqual(
        reports().map(r => (r.outcome === 'blocked' ? r.reason : r.outcome)),
        ['player_not_found', 'no_chest', 'nothing_to_give'],
    );
    assert.equal(game.inv.oak_log, 2);
});

test('a toss the player did not catch is not reported as given', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1 };
    game.playerCatches = false;
    await executor.submit('replace', [{ type: 'give', items: ['stone_pickaxe'], count: 1, player: 'louis' }]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'not_received');
    assert.equal(game.calls.length, 1);
});

test('hunting explores until an animal shows up, then gives the meat', async () => {
    const { game, executor, reports } = setup();
    game.hiddenMobs.set('sheep', 3);
    const meat = ['beef', 'porkchop', 'mutton', 'chicken', 'rabbit'];
    await executor.submit('replace', [
        { type: 'obtain', items: meat, count: 4 },
        { type: 'give', items: meat, count: null, player: 'louis' },
    ]);
    await executor.settled();
    assert.equal(game.hops, 3);
    assert.deepEqual(game.given, { mutton: 4 });
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
});

const room = { width: 3, length: 4, height: 2, depth: 2 };

test('digging a room gets a pickaxe first, then digs in rounds until nothing is left', async () => {
    const { game, executor, reports, events } = setup();
    game.visible.add('oak_log').add('stone');
    game.digPerGesture = 10;
    await executor.submit('replace', [{ type: 'dig', room, where: { kind: 'here' }, direction: null, site: null }]);
    await executor.settled();
    assert.equal(game.inv.stone_pickaxe, 1);
    assert.equal(game.dug.size, 2 * 4 + 3 * 4 * 2);
    assert.equal(game.calls.filter(call => call === 'dig').length, 4);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.ok(events.some(event => event.type === 'digging' && event.remaining === 32));
});

test('the dig site is fixed when the task starts and survives a restart', async () => {
    const first = setup();
    first.game.inv.stone_pickaxe = 1;
    first.game.here = { x: 7, y: 70, z: -3 };
    first.game.way = 'west';
    first.game.digPerGesture = 5;
    first.game.broken.add('dig');
    await first.executor.submit('replace', [{ type: 'dig', room, where: { kind: 'here' }, direction: null, site: null }]);
    const saved = first.saved();
    await first.executor.submit('replace', []);
    assert.deepEqual(saved.queue, [
        { type: 'dig', room, where: { kind: 'here' }, direction: null, site: { origin: { x: 7, y: 70, z: -3 }, facing: 'west' } },
    ]);

    // The bot restarts somewhere else: it still digs the room it started.
    const second = setup();
    second.game.inv.stone_pickaxe = 1;
    second.game.here = { x: 50, y: 64, z: 50 };
    second.executor.restore(saved);
    await second.executor.settled();
    assert.ok(second.game.dug.has('6,71,-3') && !second.game.dug.has('50,65,49'));
});

test('a room can be dug where the player stands, in a given direction', async () => {
    const { game, executor, reports } = setup();
    game.inv.stone_pickaxe = 1;
    game.way = 'north';
    await executor.submit('replace', [
        { type: 'dig', room: { width: 1, length: 2, height: 2, depth: 0 }, where: { kind: 'player', player: 'louis' }, direction: 'east', site: null },
    ]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.deepEqual(game.here, game.playerAt);
    // From the player's spot (30, 64, 30), two blocks towards the east, two high.
    assert.deepEqual([...game.dug].sort(), ['31,64,30', '31,65,30', '32,64,30', '32,65,30']);
});

test('a room next to the nearest tree, and the cases where the spot cannot be found', async () => {
    const { game, executor, reports } = setup();
    game.inv.stone_pickaxe = 1;
    game.visible.add('spruce_log');
    const small = { width: 1, length: 1, height: 2, depth: 0 };
    await executor.submit('replace', [{ type: 'dig', room: small, where: { kind: 'block', blocks: ['spruce_log'] }, direction: null, site: null }]);
    await executor.settled();
    assert.deepEqual(game.here, game.blockAt);
    for (const where of [
        { kind: 'block', blocks: ['cherry_log'] },
        { kind: 'player', player: 'nobody' },
        { kind: 'place', place: 'nowhere' },
    ] as const) {
        await executor.submit('replace', [{ type: 'dig', room: small, where, direction: null, site: null }]);
        await executor.settled();
    }
    assert.deepEqual(
        reports().map(r => (r.outcome === 'blocked' ? r.reason : r.outcome)),
        ['done', 'not_found', 'player_not_found', 'unknown_place'],
    );
});

test('lava in the way stops the digging', async () => {
    const { game, executor, reports } = setup();
    game.inv.stone_pickaxe = 1;
    game.lavaAhead = true;
    await executor.submit('replace', [{ type: 'dig', room, where: { kind: 'here' }, direction: null, site: null }]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'hazard');
    assert.equal(game.calls.length, 1);
});

test('store puts items in the chest', async () => {
    const { game, executor } = setup();
    game.inv = { oak_log: 7, stick: 2 };
    game.chest = {};
    await executor.submit('replace', [{ type: 'store', items: ['oak_log'], count: 4 }]);
    await executor.settled();
    assert.deepEqual(game.chest, { oak_log: 4 });
    assert.deepEqual(game.inv, { oak_log: 3, stick: 2 });
});

test('mark then goto, and an unknown place', async () => {
    const { game, executor, reports, places } = setup();
    game.here = { x: 10, y: 70, z: -5 };
    await executor.submit('replace', [{ type: 'mark', place: 'base' }]);
    await executor.settled();
    game.here = { x: 200, y: 64, z: 200 };
    await executor.submit('replace', [{ type: 'goto', place: 'base' }, { type: 'goto', place: 'mine' }]);
    await executor.settled();
    assert.deepEqual(places.get('base'), { x: 10, y: 70, z: -5 });
    assert.deepEqual(game.here, { x: 10, y: 70, z: -5 });
    const last = reports().at(-1);
    assert.ok(last?.outcome === 'blocked' && last.reason === 'unknown_place' && last.subject === 'mine');
});

test('come walks to the player', async () => {
    const { game, executor, reports } = setup();
    await executor.submit('replace', [{ type: 'come', player: 'louis' }]);
    await executor.settled();
    assert.equal(game.player?.distance, 2);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('a stance is held when idle, suspended by a task, then resumed', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    await executor.setStance({ kind: 'guard', player: 'louis' });
    await tick();
    assert.deepEqual(game.calls, ['guard']);
    await executor.submit('append', [obtain('oak_log', 2)]);
    await tick();
    assert.deepEqual(game.calls, ['guard', 'mine oak_log', 'guard']);
    await executor.setStance({ kind: 'free' });
    await executor.settled();
    assert.equal(game.inv.oak_log, 2);
});

test('a stance set just before a replace does not swallow the stop request', async () => {
    const { game, executor } = setup();
    await executor.setStance({ kind: 'follow', player: 'louis' });
    // No pause in between: the follow gesture has not started yet when the replace asks it to stop.
    await executor.submit('replace', [{ type: 'come', player: 'louis' }]);
    await tick();
    assert.deepEqual(game.calls, ['follow', 'goToPlayer', 'follow']);
    await executor.setStance({ kind: 'free' });
    await executor.settled();
});

test('replace cancels the running task, an empty replace stops everything', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('stone');
    // No tree anywhere: the first task would explore for a long time.
    await executor.submit('replace', [obtain('stone_pickaxe')]);
    game.inv.oak_log = 1;
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.equal(game.inv.oak_planks, 4);
    assert.equal(game.inv.stone_pickaxe, undefined);
    assert.deepEqual(reports().map(r => r.task), [obtain('oak_planks', 4)]);

    await executor.submit('replace', [obtain('stone_pickaxe')]);
    await executor.submit('replace', []);
    await executor.settled();
    assert.deepEqual(executor.state().queue, []);
});

test('the queue is persisted and a new executor resumes it', async () => {
    const first = setup();
    await first.executor.submit('replace', [obtain('stone_pickaxe')]);
    const saved = first.saved();
    assert.deepEqual(saved.queue, [obtain('stone_pickaxe')]);
    await first.executor.submit('replace', []);

    const second = setup();
    second.game.visible.add('oak_log').add('stone');
    second.game.inv = { ...first.game.inv, oak_planks: 4 };
    second.executor.restore(saved);
    await second.executor.settled();
    assert.equal(second.game.inv.stone_pickaxe, 1);
});

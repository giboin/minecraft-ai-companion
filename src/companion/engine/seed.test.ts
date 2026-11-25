import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeed } from '../seed.ts';
import { openWorld } from '../seed_wasm.ts';
import { data, FakeContainers, FakeGame } from '../fake_game.ts';
import type { Turn } from '../schema.ts';
import type { ExecutorEvent, Position, Seed } from '../types.ts';
import { validateTurn } from '../validate.ts';
import { Engine } from './engine.ts';

const seedOf = (): Seed => createSeed(42n, openWorld(42n, '1.21.1'));

function setup(seed: Seed | null) {
    const game = new FakeGame();
    const events: ExecutorEvent[] = [];
    const places = new Map<string, Position>();
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed, emit: event => events.push(event), persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    const outcomes = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report.outcome] : []));
    return { game, events, places, executor, outcomes };
}

test('the nearest village is told, and remembered as a place of its own', async () => {
    const { game, events, places, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: false }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    const located = events.find(event => event.type === 'located');
    assert.ok(located && located.type === 'located');
    assert.equal(located.spot.kind, 'village');
    assert.equal(located.spot.dimension, 'overworld');
    assert.equal(located.place, 'nearest_village');
    assert.deepEqual(places.get('nearest_village'), { x: located.spot.x, y: 70, z: located.spot.z });
});

test('a place the player named "village" is never overwritten', async () => {
    const { places, executor } = setup(seedOf());
    places.set('village', { x: 1, y: 64, z: 1 });
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: false }]);
    await executor.settled();
    assert.deepEqual(places.get('village'), { x: 1, y: 64, z: 1 });
});

test('a fortress is told in the coordinates of the nether', async () => {
    const { game, events, executor } = setup(seedOf());
    game.here = { x: 800, y: 64, z: 800 };
    await executor.submit('replace', [{ type: 'locate', what: 'nether_fortress', go: false }]);
    await executor.settled();
    const located = events.find(event => event.type === 'located');
    assert.ok(located && located.type === 'located');
    assert.equal(located.spot.dimension, 'the_nether');
    assert.ok(Math.hypot(located.spot.x - 100, located.spot.z - 100) <= 800, 'around one eighth of where the bot is');
});

test('slime chunks need no structure rules', async () => {
    const { events, executor, outcomes } = setup(createSeed(42n));
    await executor.submit('replace', [{ type: 'locate', what: 'slime_chunk', go: false }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.ok(events.some(event => event.type === 'located'));
});

test('without the seed tools, nothing is found', async () => {
    const { executor, outcomes, events } = setup(null);
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: false }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
    assert.ok(!events.some(event => event.type === 'located'));
});

test('the model is told why it cannot, and what it can ask for', () => {
    const game = new FakeGame();
    const check = (what: string, seed: Seed | null) =>
        validateTurn({ queue: 'replace', tasks: [{ type: 'locate', what, go: false }], stance: 'keep', remember: [], reply: '' } as unknown as Turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, seed });
    const off = check('village', null);
    assert.ok(!off.ok && off.errors.join(' ').includes('seed_tools'));
    const seed = seedOf();
    const fine = check('Ocean Monument', seed);
    assert.ok(fine.ok && JSON.stringify(fine.tasks[0]) === '{"type":"locate","what":"ocean_monument","go":false}');
    // A word that ends one kind only is that kind.
    const short = check('monument', seed);
    assert.ok(short.ok && JSON.stringify(short.tasks[0]) === '{"type":"locate","what":"ocean_monument","go":false}');
    const unknown = check('unicorn_stable', seed);
    assert.ok(!unknown.ok && unknown.errors.join(' ').includes('village'));
});

test('a place the seed is asked for may be gone to in the same turn', () => {
    const game = new FakeGame();
    const check = (tasks: object[]) => validateTurn({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' } as unknown as Turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, seed: seedOf() });
    const both = check([{ type: 'locate', what: 'village', go: false }, { type: 'goto', place: 'nearest_village' }]);
    assert.ok(both.ok, 'locate then goto');
    // Not before it, nor for what was not asked for.
    assert.ok(!check([{ type: 'goto', place: 'nearest_village' }]).ok);
    assert.ok(!check([{ type: 'locate', what: 'village', go: false }, { type: 'goto', place: 'nearest_igloo' }]).ok);
});

test('asked to go there, the bot walks to the spot as well', async () => {
    const { game, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: true }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.ok(game.calls.includes('goTo'));
    const village = seedOf().locate('village', { x: 100, z: -100 }, 6000)!;
    assert.ok(Math.hypot(game.here.x - village.x, game.here.z - village.z) <= 4, 'stands at the village');
});

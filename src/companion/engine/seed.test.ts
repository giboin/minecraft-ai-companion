import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeed } from '../seed.ts';
import { SCARCE } from '../scarce.ts';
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

test('the nearest village is told, and nothing is made up of its height', async () => {
    const { game, events, places, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: false, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    const located = events.find(event => event.type === 'located');
    assert.ok(located && located.type === 'located');
    assert.equal(located.spot.kind, 'village');
    assert.equal(located.spot.dimension, 'overworld');
    // No walk, and no place: where the ground is up there nobody knows, so nothing is remembered of it yet.
    assert.ok(!game.calls.some(call => call.startsWith('goTo')));
    assert.equal(places.size, 0);
});

test('a place the player named "village" is never overwritten', async () => {
    const { places, executor } = setup(seedOf());
    places.set('village', { x: 1, y: 64, z: 1 });
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: true, y: null }]);
    await executor.settled();
    assert.deepEqual(places.get('village'), { x: 1, y: 64, z: 1 });
    assert.ok(places.has('nearest_village'));
});

test('a fortress is told in the coordinates of the nether', async () => {
    const { game, events, executor } = setup(seedOf());
    game.here = { x: 800, y: 64, z: 800 };
    await executor.submit('replace', [{ type: 'locate', what: 'nether_fortress', go: false, y: null }]);
    await executor.settled();
    const located = events.find(event => event.type === 'located');
    assert.ok(located && located.type === 'located');
    assert.equal(located.spot.dimension, 'the_nether');
    assert.ok(Math.hypot(located.spot.x - 100, located.spot.z - 100) <= 800, 'around one eighth of where the bot is');
});

test('slime chunks need no structure rules', async () => {
    const { events, executor, outcomes } = setup(createSeed(42n));
    await executor.submit('replace', [{ type: 'locate', what: 'slime_chunk', go: false, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.ok(events.some(event => event.type === 'located'));
});

test('without the seed tools, nothing is found', async () => {
    const { executor, outcomes, events } = setup(null);
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: false, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
    assert.ok(!events.some(event => event.type === 'located'));
});

test('the model is told why it cannot, and what it can ask for', () => {
    const game = new FakeGame();
    const check = (what: string, seed: Seed | null) =>
        validateTurn({ queue: 'replace', tasks: [{ type: 'locate', what, go: false, y: null }], stance: 'keep', remember: [], reply: '' } as unknown as Turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, seed });
    const off = check('village', null);
    assert.ok(!off.ok && off.errors.join(' ').includes('seed_tools'));
    const seed = seedOf();
    const fine = check('Ocean Monument', seed);
    assert.ok(fine.ok && JSON.stringify(fine.tasks[0]) === '{"type":"locate","what":"ocean_monument","go":false,"y":null}');
    // A word that ends one kind only is that kind.
    const short = check('monument', seed);
    assert.ok(short.ok && JSON.stringify(short.tasks[0]) === '{"type":"locate","what":"ocean_monument","go":false,"y":null}');
    const unknown = check('unicorn_stable', seed);
    assert.ok(!unknown.ok && unknown.errors.join(' ').includes('village'));
});

const village = () => seedOf().locate('village', { x: 100, z: -100 }, 6000)!;
const horizontally = (game: FakeGame, spot: { x: number; z: number }) => Math.hypot(game.here.x - spot.x, game.here.z - spot.z);

test('asked to go there, the bot walks to the column, whatever the height, and remembers the place on arrival', async () => {
    const { game, places, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: true, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    // The walk is to a column: no height is ever given to it, so none can be the wrong one.
    assert.ok(game.calls.includes('goToColumn'));
    assert.ok(!game.calls.includes('goTo'));
    assert.ok(horizontally(game, village()) <= 6, 'stands at the village');
    assert.deepEqual(places.get('nearest_village'), game.here);
});

test('a long way is walked in legs, as far as the world is loaded each time', async () => {
    const { game, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    game.columnLeg = 150;
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: true, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.ok(game.calls.filter(call => call === 'goToColumn').length > 1, 'several legs');
    assert.ok(horizontally(game, village()) <= 6);
});

test('legs that gain nothing end the walk as unreachable, and no place is made up', async () => {
    const { game, places, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    game.columnLeg = 0;
    await executor.submit('replace', [{ type: 'locate', what: 'village', go: true, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
    assert.equal(game.calls.filter(call => call === 'goToColumn').length, 3, 'three legs, then given up');
    assert.equal(places.size, 0);
});

test('a structure of another dimension is told of, not walked to', async () => {
    const { game, executor, outcomes } = setup(seedOf());
    await executor.submit('replace', [{ type: 'locate', what: 'nether_fortress', go: true, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.ok(!game.calls.includes('goToColumn'));
});

test('given a height, the bot goes down to it once in the column: what lies underground is entered that way', async () => {
    const { game, places, executor, outcomes } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    await executor.submit('replace', [{ type: 'locate', what: 'stronghold', go: true, y: -30 }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    // First the column, whatever the height there is; then, from the column, the height asked for.
    const walks = game.calls.filter(call => call === 'goToColumn' || call === 'goTo');
    assert.deepEqual([walks[0], walks.at(-1)], ['goToColumn', 'goTo']);
    assert.equal(game.here.y, -30);
    const stronghold = seedOf().locate('stronghold', { x: 100, z: -100 }, 6000)!;
    assert.ok(horizontally(game, stronghold) <= 8);
    assert.deepEqual(places.get('nearest_stronghold'), game.here, 'the place is where the bot ended, at its real height');
});

test('without a height the bot stays on the ground', async () => {
    const { game, executor } = setup(seedOf());
    game.here = { x: 100, y: 70, z: -100 };
    await executor.submit('replace', [{ type: 'locate', what: 'stronghold', go: true, y: null }]);
    await executor.settled();
    assert.equal(game.here.y, 70);
    assert.ok(!game.calls.includes('goTo'));
});

test('a height is a height of the world, and implies the walk', () => {
    const game = new FakeGame();
    const check = (task: object) => validateTurn({ queue: 'replace', tasks: [task], stance: 'keep', remember: [], reply: '' } as unknown as Turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, seed: seedOf() });
    const fine = check({ type: 'locate', what: 'ancient_city', go: false, y: -51 });
    assert.ok(fine.ok && JSON.stringify(fine.tasks[0]) === '{"type":"locate","what":"ancient_city","go":true,"y":-51}', 'a height asks to go');
    assert.ok(!check({ type: 'locate', what: 'ancient_city', go: true, y: 900 }).ok);
    assert.ok(!check({ type: 'locate', what: 'ancient_city', go: true, y: -200 }).ok);
});

const dungeonSeed = (): Seed => createSeed(889631183908453648n, openWorld(889631183908453648n, '26.1'));

test('a dungeon comes with its depth and the words that it is an estimate; going there stays on the ground unless asked to go down', async () => {
    const { game, events, executor, outcomes } = setup(dungeonSeed());
    game.here = { x: 663, y: 70, z: 1100 };
    await executor.submit('replace', [{ type: 'locate', what: 'dungeon', go: true, y: null }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    const located = events.find(event => event.type === 'located');
    assert.ok(located && located.type === 'located');
    assert.deepEqual([located.spot.x, located.spot.y, located.spot.z], [661, -46, 1102]);
    assert.ok(located.spot.estimate, 'told as not certain');
    // The seed knows how deep it is, but digging down is not done on a guess: only a height asked for is gone down to.
    assert.equal(game.here.y, 70);
    assert.ok(!game.calls.includes('goTo'));
});

test('given its height, the bot goes down to the dungeon', async () => {
    const { game, executor, outcomes } = setup(dungeonSeed());
    game.here = { x: 663, y: 70, z: 1100 };
    await executor.submit('replace', [{ type: 'locate', what: 'dungeon', go: true, y: -46 }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.equal(game.here.y, -46);
});

test('what is certain is not marked an estimate', () => {
    const village = dungeonSeed().locate('village', { x: 0, z: 0 }, 6000)!;
    assert.equal(village.estimate, undefined);
    assert.equal(village.y, undefined);
});

// ---- a far search heads for where what it looks for lives ----

const searchFor = (items: string[]): Extract<Turn['tasks'][number], { type: 'search' }> | never => ({ type: 'search', items, count: 1 }) as never;

test('with the seed, a search for a slime goes to the nearest slime chunk, and down under it', async () => {
    const seed = seedOf();
    const { game, events, executor, outcomes } = setup(seed);
    game.inv = { wooden_sword: 1 };
    game.hiddenMobs.set('slime', 3);
    const chunk = seed.locate('slime_chunk', { x: 0, z: 0 }, 3000);
    assert.ok(chunk, 'a slime chunk within 3000 blocks of the origin');
    await executor.submit('replace', [searchFor(['slime_ball']) as never]);
    await executor.settled();
    const heading = events.find(event => event.type === 'heading');
    // A chunk at the bot's feet is no heading; else it is told how far it is.
    if (chunk.away > 60) {
        assert.ok(heading && heading.type === 'heading');
        assert.equal(heading.what, 'slime_chunk');
        assert.equal(heading.source, 'seed');
        assert.equal(heading.away, chunk.away);
        assert.ok(game.calls.includes('goToColumn'));
        assert.ok(Math.hypot(game.here.x - chunk.x, game.here.z - chunk.z) <= 20);
        assert.ok(game.here.y <= 30, `went down to the slimes' height, stands at ${game.here.y}`);
    }
    assert.deepEqual(outcomes(), ['done'], JSON.stringify(events.filter(event => event.type === 'task_finished')));
});

test('with the seed, a search for a carrot heads for the nearest village', async () => {
    const { game, events, executor } = setup(seedOf());
    game.hidden.set('carrots:ripe', 3);
    await executor.submit('replace', [searchFor(['carrot']) as never]);
    await executor.settled();
    const heading = events.find(event => event.type === 'heading');
    assert.ok(heading && heading.type === 'heading');
    assert.equal(heading.what, 'village');
});

test('without the seed, a search heads for a biome the loaded land shows, and only then', async () => {
    const { game, events, executor, outcomes } = setup(null);
    game.hidden.set('melon', 3);
    await executor.submit('replace', [searchFor(['melon_slice']) as never]);
    await executor.settled();
    // Nothing loaded shows a jungle: the blind spiral, no heading.
    assert.ok(!events.some(event => event.type === 'heading'));
    assert.ok(game.hops >= 3);
    assert.deepEqual(outcomes(), ['done']);

    const loaded = setup(null);
    loaded.game.hidden.set('melon', 3);
    loaded.game.biomes = [{ name: 'sparse_jungle', at: { x: 300, y: 70, z: 0 } }];
    await loaded.executor.submit('replace', [searchFor(['melon_slice']) as never]);
    await loaded.executor.settled();
    const heading = loaded.events.find(event => event.type === 'heading');
    assert.ok(heading && heading.type === 'heading');
    assert.equal(heading.source, 'chunks');
    assert.ok(loaded.game.calls.includes('goToColumn'));
});

test('without the seed, an explorer map carried leads a search for breezes to its trial chambers, and down to them', async () => {
    const { game, events, executor } = setup(null);
    game.inv = { iron_sword: 1, trial_explorer_map: 1 };
    game.charts = { trial_chambers: { x: 640, z: -320 } };
    await executor.submit('replace', [searchFor(['breeze_rod']) as never]);
    await executor.settled();
    const heading = events.find(event => event.type === 'heading');
    assert.ok(heading && heading.type === 'heading', JSON.stringify(events.map(event => event.type)));
    assert.equal(heading.source, 'map');
    assert.equal(heading.what, 'trial_chambers');
    assert.ok(Math.hypot(game.here.x - 640, game.here.z + 320) <= 20, `walked to the map's mark, stands at ${JSON.stringify(game.here)}`);
    assert.ok(game.here.y <= -20, `dug down to the chambers, stands at ${game.here.y}`);
});

test('in the Nether, a search for ender pearls heads for a warped forest; in this world, for no biome', async () => {
    const nether = setup(null);
    nether.game.dimension = 'the_nether';
    nether.game.biome = 'nether_wastes';
    nether.game.inv = { iron_sword: 1 };
    nether.game.hiddenMobs.set('enderman', 3);
    nether.game.biomes = [{ name: 'warped_forest', at: { x: 300, y: 70, z: 0 } }];
    await nether.executor.submit('replace', [searchFor(['ender_pearl']) as never]);
    await nether.executor.settled();
    const heading = nether.events.find(event => event.type === 'heading');
    assert.ok(heading && heading.type === 'heading', JSON.stringify(nether.events.map(event => event.type)));
    assert.equal(heading.what, 'warped_forest');

    // Out here they are anywhere: a warped forest of the loaded land (none can be, but say one were) is not headed for.
    const here = setup(null);
    here.game.inv = { iron_sword: 1 };
    here.game.hiddenMobs.set('enderman', 3);
    here.game.biomes = [{ name: 'warped_forest', at: { x: 300, y: 70, z: 0 } }];
    await here.executor.submit('replace', [searchFor(['ender_pearl']) as never]);
    await here.executor.settled();
    assert.ok(!here.events.some(event => event.type === 'heading'));
});

test('a biome that is already around the bot is no heading: the search starts where it stands', async () => {
    const { game, events, executor } = setup(null);
    game.hidden.set('melon', 3);
    game.biome = 'jungle';
    await executor.submit('replace', [searchFor(['melon_slice']) as never]);
    await executor.settled();
    assert.ok(!events.some(event => event.type === 'heading'));
});

test('the nearest biome of the seed is one, at the spot it gives', () => {
    const tools = openWorld(42n, '1.21.1')!;
    const seed = createSeed(42n, tools);
    for (const word of ['swamp', 'jungle', 'desert']) {
        const spot = seed.biome([word], { x: 0, z: 0 }, 3000);
        assert.ok(spot, word);
        assert.ok(spot.kind.includes(word), spot.kind);
        assert.ok([64, 140].some(y => tools.biomeAt(spot.x, y, spot.z)?.includes(word)));
    }
    // A radius too small for any: none, not a far one.
    assert.equal(seed.biome(['mushroom'], { x: 0, z: 0 }, 100), null);
});

test('every biome word of a habitat is part of the name of some biome of the game', () => {
    const tools = openWorld(42n, '1.21.1')!;
    // Every biome the library knows, found by sampling a wide grid of the world: a word that matches none is a typo.
    const names = new Set<string>();
    for (let x = -6000; x <= 6000; x += 250) for (let z = -6000; z <= 6000; z += 250) for (const y of [64, 140]) names.add(tools.biomeAt(x, y, z) ?? '');
    const nether = new Set<string>();
    for (let x = -3000; x <= 3000; x += 100) for (let z = -3000; z <= 3000; z += 100) nether.add(tools.biomeAt(x, 64, z, 'the_nether') ?? '');
    for (const rare of SCARCE) {
        for (const other of rare.also ?? []) for (const word of other.habitat?.biomes ?? []) {
            const names = other.world === 'the_nether' ? nether : new Set<string>();
            assert.ok([...names].some(name => name.includes(word)), `${rare.kind}: no biome of ${other.world} called like "${word}"`);
        }
        for (const word of rare.habitat?.biomes ?? []) {
            if (rare.world === 'the_nether') {
                assert.ok([...nether].some(name => name.includes(word)), `${rare.kind}: no biome of the Nether called like "${word}" (saw ${[...nether].join(', ')})`);
                continue;
            }
            // Old names (mountains, extreme_hills) are for versions before 1.18: they match nothing in the newer ones, and are there on purpose.
            if (['mountains', 'extreme_hills'].includes(word)) continue;
            assert.ok([...names].some(name => name.includes(word)), `${rare.kind}: no biome called like "${word}" (saw ${[...names].join(', ')})`);
        }
        const structure = rare.habitat?.structure;
        if (structure) assert.ok(createSeed(42n, tools).kinds().includes(structure), `${rare.kind}: no structure "${structure}"`);
    }
});

test('the nether has biomes of its own, read at its own coordinates, and a nether block lives in one of them', () => {
    const tools = openWorld(42n, '1.21.1')!;
    const seed = createSeed(42n, tools);
    for (const word of ['crimson', 'warped', 'soul_sand', 'basalt']) {
        const spot = seed.biome([word], { x: 0, z: 0 }, 3000, 'the_nether');
        assert.ok(spot, word);
        assert.equal(spot.dimension, 'the_nether');
        assert.ok(tools.biomeAt(spot.x, 64, spot.z, 'the_nether')?.includes(word), spot.kind);
    }
    // The overworld has none of them.
    assert.equal(seed.biome(['crimson'], { x: 0, z: 0 }, 500), null);
    const rare = SCARCE.find(entry => entry.kind === 'crimson_nylium')!;
    assert.deepEqual(rare.habitat?.biomes, ['crimson']);
});

test('already over the slime chunk (a "locate" brought it there), the search still goes down to where the slimes live', async () => {
    const seed = seedOf();
    const { game, executor, outcomes } = setup(seed);
    game.inv = { wooden_sword: 1 };
    game.hiddenMobs.set('slime', 3);
    const chunk = seed.locate('slime_chunk', { x: 0, z: 0 }, 3000)!;
    game.here = { x: chunk.x, y: 70, z: chunk.z };
    await executor.submit('replace', [searchFor(['slime_ball']) as never]);
    await executor.settled();
    assert.ok(game.here.y <= 30, `went down to the slimes' height, stands at ${game.here.y}`);
    assert.deepEqual(outcomes(), ['done']);
});

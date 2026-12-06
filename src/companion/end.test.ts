// Going to the End: the portal of a stronghold, found from the seed, opened with eyes of ender. And the spawners met on
// the way: lit, or broken for silverfish.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { dryRun } from './engine/dry_run.ts';
import { Engine } from './engine/engine.ts';
import { endPortalOf } from './engine/spots.ts';
import { torchSpot } from './compositions/spawner.ts';
import { respond } from './defense.ts';
import type { Turn } from './schema.ts';
import type { ExecutorEvent, Position, Seed, Task } from './types.ts';
import { validateTurn } from './validate.ts';

const STRONGHOLD = { x: 800, z: 300 };

/** A seed that knows one stronghold, and nothing else. */
const seed: Seed = {
    kinds: () => ['stronghold'],
    locate: (kind, near) => (kind === 'stronghold' ? { kind, x: STRONGHOLD.x, z: STRONGHOLD.z, dimension: 'overworld', away: Math.round(Math.hypot(STRONGHOLD.x - near.x, STRONGHOLD.z - near.z)) } : null),
    biome: () => null,
};

/** What a bot given blaze powder carries: the pearls, a pickaxe and a few meals besides. */
const KIT = { blaze_powder: 12, ender_pearl: 12, stone_pickaxe: 1, cooked_beef: 8 };

const toTheEnd: Turn = { queue: 'replace', tasks: [{ type: 'goto', place: 'the end' }], stance: 'keep', remember: [], reply: '' };

function check(game: FakeGame, withSeed: Seed | null, agreed: readonly string[] = []): { ok: true; tasks: readonly Task[] } | { ok: false; error: string } {
    const places = { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] };
    const searches = { agreed: (item: string) => agreed.includes(item), offered: () => {} };
    const validation = validateTurn(toTheEnd, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed: withSeed, searches });
    return validation.ok ? { ok: true, tasks: validation.tasks } : { ok: false, error: validation.errors.join(' ') };
}

test('the frames nearest the bot make a portal when they are twelve: its middle, and the eyes it lacks', () => {
    const game = new FakeGame();
    game.endPortalAt({ x: 10, y: -20, z: 4 }, 9);
    assert.deepEqual(endPortalOf(game.endFrames(160), 12), { at: { x: 10, y: -20, z: 4 }, missing: 3 });
    // A frame broken out of the ring: never a portal the game opens.
    assert.equal(endPortalOf(game.endFrames(160).slice(1), 12), null);
    assert.equal(endPortalOf([], 12), null);
});

test('with the seed, the way to the End is to make the eyes, find the stronghold, fill its frame and step in', () => {
    const game = new FakeGame();
    game.inv = { ...KIT };
    const plan = dryRun({ kind: 'in', dimension: 'the_end' }, game, data, false, undefined, undefined, seed).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    const ops = plan.actions.map(action => action.op);
    assert.deepEqual(ops.slice(-3), ['delve', 'fill', 'cross']);
    assert.ok(ops.indexOf('craft') < ops.indexOf('delve'), 'the eyes are made before the long walk');
    // Without the seed, no stronghold is known: no way at all.
    assert.equal(dryRun({ kind: 'in', dimension: 'the_end' }, game, data, false).result.ok, false);
});

test('a frame in sight asks only for the eyes it lacks', () => {
    const game = new FakeGame();
    game.inv = { ender_eye: 2 };
    game.endPortalAt({ x: 10, y: 64, z: 4 }, 10);
    const plan = dryRun({ kind: 'in', dimension: 'the_end' }, game, data, false).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    assert.deepEqual(
        plan.actions.map(action => action.op),
        ['fill', 'move', 'cross'],
    );
    const fill = plan.actions[0];
    assert.equal(fill?.op === 'fill' && fill.eyes, 2);
});

test('"the end" is checked before it is promised: the seed tools, then the eyes', () => {
    const noSeed = check(new FakeGame(), null);
    assert.match(!noSeed.ok ? noSeed.error : '', /stronghold.*seed tools/);

    const powderOnly = new FakeGame();
    powderOnly.inv = { blaze_powder: 12, stone_pickaxe: 1, cooked_beef: 8 };
    const short = check(powderOnly, seed);
    assert.match(!short.ok ? short.error : '', /ender_pearl.*endermen|ender_pearl, which only comes from/);

    const ready = new FakeGame();
    ready.inv = { ...KIT };
    assert.deepEqual(check(ready, seed), { ok: true, tasks: [{ type: 'travel', dimension: 'the_end' }] });
    for (const name of ['the_end', 'End']) assert.equal(validateTurn({ ...toTheEnd, tasks: [{ type: 'goto', place: name }] }, { data, world: ready, player: 'louis', knownPlaces: [], hasRoom: false, places: { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] }, seed }).ok, true);
});

test('a search for pearls the player agreed to makes the way to the End one that goes looking for them', () => {
    const game = new FakeGame();
    game.inv = { blaze_powder: 12, stone_pickaxe: 1, cooked_beef: 8 };
    assert.deepEqual(check(game, seed, ['ender_pearl']), { ok: true, tasks: [{ type: 'travel', dimension: 'the_end', far: true }] });
});

function engine(game: FakeGame) {
    const events: ExecutorEvent[] = [];
    const places = new Map<string, Position>();
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed, emit: event => events.push(event), persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    const outcomes = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report.outcome] : []));
    return { events, executor, outcomes };
}

test('given the blaze powder, the bot walks to the stronghold, fills the frame and comes out in the End', async () => {
    const game = new FakeGame();
    game.inv = { ...KIT };
    game.visible.add('crafting_table');
    // The portal room lies under the column the seed gives, and is only in the loaded world once the bot is there.
    game.endPortalAt({ x: STRONGHOLD.x + 30, y: -20, z: STRONGHOLD.z - 20 }, 4);
    game.framesSeenWithin = 120;
    game.columnLeg = 400;
    const { events, executor, outcomes } = engine(game);
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_end' }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.equal(game.dimension, 'the_end');
    assert.ok(game.calls.filter(call => call === 'goToColumn').length >= 2, 'a long walk, in legs');
    assert.ok(game.calls.indexOf('fill') < game.calls.indexOf('cross'));
    // Eight eyes went into the frame: the rest of what was made is still carried.
    assert.equal(game.inv.ender_eye, 4);
    assert.ok(events.some(event => event.type === 'heading' && event.what === 'stronghold'));
});

test('the seed was wrong: arrived over the stronghold with no portal room in sight, the task says so', async () => {
    const game = new FakeGame();
    game.inv = { ...KIT, ender_eye: 12 };
    const { events, executor, outcomes } = engine(game);
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_end' }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['blocked']);
    const finished = events.find(event => event.type === 'task_finished');
    assert.ok(finished?.type === 'task_finished' && finished.report.outcome === 'blocked' && finished.report.reason === 'not_found');
});

test('a spawner near is lit when torches are carried, a silverfish one broken, one already lit left as it is', async () => {
    const game = new FakeGame();
    game.inv = { torch: 10, dirt: 1 };
    game.spawnerList = [
        { at: { x: 3, y: 60, z: 2 }, mob: 'zombie', dark: 0 },
        { at: { x: 5, y: 60, z: 2 }, mob: 'skeleton', dark: 14 },
        { at: { x: -4, y: 58, z: 7 }, mob: 'silverfish', dark: 0 },
    ];
    const { executor } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    assert.deepEqual(
        game.calls.filter(call => call.endsWith('spawner')),
        ['light spawner', 'break spawner'],
    );
    assert.deepEqual(
        game.spawnerList.map(found => [found.mob, found.dark]),
        [
            ['zombie', 0],
            ['skeleton', 0],
        ],
    );
});

test('without torches a dark spawner is left be; a silverfish one is broken all the same', async () => {
    const game = new FakeGame();
    game.inv = { dirt: 1 };
    game.spawnerList = [
        { at: { x: 5, y: 60, z: 2 }, mob: 'zombie', dark: 14 },
        { at: { x: -4, y: 58, z: 7 }, mob: 'silverfish', dark: 14 },
    ];
    const { executor } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => call.endsWith('spawner')), ['break spawner']);
    assert.deepEqual(game.spawnerList.map(found => found.mob), ['zombie']);
});

test('the next torch goes where it lights the most dark cells round the spawner', () => {
    const at = { x: 0, y: 0, z: 0 };
    const dark = [
        { x: 3, y: 0, z: 0 },
        { x: 4, y: 0, z: 0 },
        { x: 3, y: 0, z: 1 },
        { x: -4, y: 0, z: 0 },
    ];
    const floor = [
        { x: 3, y: 0, z: 0 },
        { x: -3, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
    ];
    assert.deepEqual(torchSpot(at, dark, floor, new Set()), { x: 3, y: 0, z: 0 });
    // Tried already: the next best.
    assert.deepEqual(torchSpot(at, dark, floor, new Set(['3,0,0'])), { x: -3, y: 0, z: 0 });
    assert.equal(torchSpot(at, dark, [], new Set()), null);
});

test('an enderman the bot is hunting is no danger to hide from while the bot is healthy', () => {
    const angry = { health: 20, armor: 0, weapon: 6, threats: [{ kind: 'enderman', distance: 3, angry: true }], niche: true };
    assert.equal(respond({ ...angry, hunting: ['enderman'] }).do, 'nothing');
    assert.notEqual(respond(angry).do, 'nothing');
    // Hurt, the hunt gives way.
    assert.notEqual(respond({ ...angry, health: 6, hunting: ['enderman'] }).do, 'nothing');
});

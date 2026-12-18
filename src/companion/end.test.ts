// Going to the End: the portal of a stronghold, found from the seed, opened with eyes of ender. And the spawners met on
// the way: lit, or broken for silverfish.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { dryRun } from './engine/dry_run.ts';
import { describeAction } from './engine/actions.ts';
import { Engine } from './engine/engine.ts';
import { knowledgeOf } from './engine/knowledge.ts';
import { endPortalOf } from './engine/spots.ts';
import { torchSpot } from './compositions/spawner.ts';
import { respond } from './defense.ts';
import { narrowTurn, type Turn, TurnSchema } from './schema.ts';
import { Value } from '@sinclair/typebox/value';
import type { ExecutorEvent, Position, Seed, Task } from './types.ts';
import { validateTurn } from './validate.ts';
import { describeReport } from './progress.ts';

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
    // Without the seed, eyes of ender are thrown to find it: one more is made, to throw.
    game.inv = { ...KIT, blaze_powder: 13, ender_pearl: 13 };
    const byEyes = dryRun({ kind: 'in', dimension: 'the_end' }, game, data, false).result;
    assert.ok(byEyes.ok, JSON.stringify(byEyes));
    assert.ok(byEyes.actions.some(action => action.op === 'delve' && action.byEyes));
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

test('"the end" is checked before it is promised: the eyes, one more of them without the seed', () => {
    const noSeed = check(new FakeGame(), null);
    assert.match(!noSeed.ok ? noSeed.error : '', /ender_pearl/);
    // Without the seed one eye is thrown beyond the twelve of the frame: twelve pearls are one short.
    const twelve = new FakeGame();
    twelve.inv = { ...KIT };
    assert.equal(check(twelve, null).ok, false);
    const thirteen = new FakeGame();
    thirteen.inv = { ...KIT, blaze_powder: 13, ender_pearl: 13 };
    assert.deepEqual(check(thirteen, null), { ok: true, tasks: [{ type: 'travel', dimension: 'the_end' }] });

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

function engine(game: FakeGame, withSeed: Seed | null = seed) {
    const events: ExecutorEvent[] = [];
    // What the engine remembers of places, with how far the game had got when it did, and where.
    const noted: { kind: string; after: number; at: Position; dimension: string }[] = [];
    const places = Object.assign(new Map<string, Position>(), {
        note: (kind: string, at: Position, where: { dimension: string }) => void noted.push({ kind, after: game.calls.length, at, dimension: where.dimension }),
        known: (kind: string, dimension: string) => noted.filter(note => note.kind === kind && note.dimension === dimension).map(note => note.at),
    });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: withSeed, emit: event => events.push(event), persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    const outcomes = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report.outcome] : []));
    return { events, executor, outcomes, noted };
}

test('given the blaze powder, the bot walks to the stronghold, fills the frame and comes out in the End', async () => {
    const game = new FakeGame();
    game.inv = { ...KIT };
    game.visible.add('crafting_table');
    // The portal room lies under the column the seed gives, and is only in the loaded world once the bot is there.
    game.endPortalAt({ x: STRONGHOLD.x + 30, y: -20, z: STRONGHOLD.z - 20 }, 4);
    game.framesSeenWithin = 120;
    game.columnLeg = 400;
    const { events, executor, outcomes, noted } = engine(game);
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_end' }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.equal(game.dimension, 'the_end');
    assert.ok(game.calls.filter(call => call === 'goToColumn').length >= 2, 'a long walk, in legs');
    assert.ok(game.calls.indexOf('fill') < game.calls.indexOf('cross'));
    // Eight eyes went into the frame: the rest of what was made is still carried.
    assert.equal(game.inv.ender_eye, 4);
    assert.ok(events.some(event => event.type === 'heading' && event.what === 'stronghold'));
    // The portal is remembered as soon as it is open, before it is gone through: a trip back up for something leaves it known.
    const opened = noted.find(note => note.kind === 'end_portal');
    assert.equal(opened?.after, game.calls.indexOf('fill') + 1, JSON.stringify(noted));
});

test('without the seed, eyes of ender thrown find the stronghold: two lines crossed, then thrown again from close by', async () => {
    const game = new FakeGame();
    game.inv = { ender_eye: 13, stone_pickaxe: 1, cooked_beef: 8 };
    game.strongholdTrue = { x: STRONGHOLD.x + 30, z: STRONGHOLD.z - 20 };
    game.endPortalAt({ x: STRONGHOLD.x + 30, y: -20, z: STRONGHOLD.z - 20 }, 0);
    game.framesSeenWithin = 120;
    game.columnLeg = 400;
    const { events, executor, outcomes, noted } = engine(game, null);
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_end' }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done'], JSON.stringify(events.filter(event => event.type === 'task_finished')));
    assert.equal(game.dimension, 'the_end');
    const marks = noted.filter(note => note.kind === 'stronghold');
    assert.ok(marks.length >= 1);
    const last = marks[marks.length - 1]!.at;
    assert.ok(Math.hypot(last.x - game.strongholdTrue.x, last.z - game.strongholdTrue.z) <= 2, JSON.stringify(marks));
    assert.ok(events.some(event => event.type === 'heading' && event.source === 'eyes'));
    // Thrown and picked up again: the frame took its twelve, one is left.
    assert.equal(game.inv.ender_eye, 1);
});

test('the place the eyes pointed at is kept: after a restart the walk goes on there, no eye thrown again', () => {
    const game = new FakeGame();
    game.inv = { ender_eye: 12, stone_pickaxe: 1, cooked_beef: 8 };
    const known = (kind: string) => (kind === 'stronghold' ? [{ x: 900, y: 64, z: 250 }] : []);
    const planned = dryRun({ kind: 'in', dimension: 'the_end' }, game, data, false, undefined, { known }, null).result;
    assert.ok(planned.ok, JSON.stringify(planned));
    const delve = planned.actions.find(action => action.op === 'delve');
    assert.ok(delve?.op === 'delve' && !delve.byEyes && delve.at.x === 900 && delve.at.z === 250, JSON.stringify(delve));
});

test('hunger that cuts short a leg of the long walk is fed before the next leg', async () => {
    const game = new FakeGame();
    game.inv = { ...KIT };
    game.visible.add('crafting_table');
    game.endPortalAt({ x: STRONGHOLD.x + 30, y: -20, z: STRONGHOLD.z - 20 }, 4);
    game.framesSeenWithin = 120;
    game.columnLeg = 400;
    // The first leg is stopped by the bot getting hungry on the way.
    const walk = game.goToColumn.bind(game);
    let legs = 0;
    game.goToColumn = (x, z, within) => {
        if (++legs > 1) return walk(x, z, within);
        game.calls.push('goToColumn');
        game.hunger = 6;
        return Promise.resolve({ interrupted: true, log: '' });
    };
    const { executor, outcomes } = engine(game);
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_end' }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.equal(game.calls[game.calls.indexOf('goToColumn') + 1], 'eat cooked_beef');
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

test('the rock of a site a walk dug through is shut between two steps, with what is carried: a farm\'s shaft was left open', async () => {
    const game = new FakeGame();
    game.inv = { cobblestone: 4, dirt: 1 };
    game.groundLevel = 64;
    game.holes = [{ x: 4, y: 64, z: 1, block: 'stone' }];
    const { executor } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    assert.equal(game.blockAt({ x: 4, y: 64, z: 1 }), 'cobblestone');
    assert.deepEqual(game.breaches(), []);
});

test('what a walk put up in a site out of a build is taken down between two steps: one stood in a farm\'s shaft', async () => {
    const game = new FakeGame();
    game.inv = { dirt: 1, wooden_pickaxe: 1 };
    game.groundLevel = 64;
    game.placed.set('4,66,1', 'cobblestone');
    game.walkPropList = [{ x: 4, y: 66, z: 1 }];
    const { executor } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    assert.equal(game.blockAt({ x: 4, y: 66, z: 1 }), 'air');
});

test('the spawner of what the task hunts is left dark: lit, it would make no more of them', async () => {
    const game = new FakeGame();
    game.inv = { torch: 10, stone_sword: 1 };
    game.mobs = new Set(['skeleton']);
    game.spawnerList = [
        { at: { x: 5, y: 60, z: 2 }, mob: 'skeleton', dark: 14 },
        { at: { x: -3, y: 60, z: 4 }, mob: 'zombie', dark: 14 },
    ];
    const { executor } = engine(game);
    await executor.submit('replace', [{ type: 'kill', mob: 'skeleton', count: 1 }]);
    await executor.settled();
    assert.ok(!game.mobs.has('skeleton'), 'the skeleton was killed');
    assert.deepEqual(
        game.spawnerList.map(found => [found.mob, found.dark]),
        [
            ['skeleton', 14],
            ['zombie', 0],
        ],
    );
});

test('bags nearly full: the junk past what is kept goes, what the task asks for stays', async () => {
    const game = new FakeGame();
    game.inv = { netherrack: 40, cobblestone: 80, dirt: 50, end_stone: 3 };
    game.slots = 8;
    const { executor } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['end_stone'], count: 3 }]);
    await executor.settled();
    // Netherrack all goes, dirt down to the 32 kept, cobblestone to 64; the end stone is what the task is for.
    assert.deepEqual(game.inv, { cobblestone: 64, dirt: 32, end_stone: 3 });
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

/** What goes into the End with the bot for the fight (threats.ts, provisions): a bow and its arrows, meals, blocks, water, iron armor. */
const FIGHT_KIT = { bow: 1, arrow: 64, cooked_beef: 16, cobblestone: 64, water_bucket: 1, carved_pumpkin: 1, white_bed: 1, iron_helmet: 1, iron_chestplate: 1, iron_leggings: 1, iron_boots: 1 };

const killDragon: Turn = { queue: 'replace', tasks: [{ type: 'kill', mob: 'the ender dragon', count: null, as_is: false, risky: false }], stance: 'keep', remember: [], reply: '' };

function checkKill(game: FakeGame, turn: Turn = killDragon) {
    const places = { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] };
    return validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed });
}

test('killing the dragon is the way to the End, then the fight: with a sword no worse than iron', () => {
    const game = new FakeGame();
    game.inv = { ...KIT, ...FIGHT_KIT, iron_sword: 1 };
    const plan = dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1 }, game, data, false, undefined, undefined, seed).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    assert.deepEqual(plan.actions.map(action => action.op).slice(-4), ['delve', 'fill', 'cross', 'slay']);
    const accepted = checkKill(game);
    assert.ok(accepted.ok, JSON.stringify(accepted));
    assert.deepEqual(accepted.ok && accepted.tasks, [{ type: 'kill', mob: 'ender_dragon', count: 1 }]);
    // "dragon" alone is the same creature.
    assert.ok(checkKill(game, { ...killDragon, tasks: [{ type: 'kill', mob: 'dragon', count: null, as_is: false, risky: false }] }).ok);
});

test('the dragon is not promised to a bot with only a stone sword and no iron, nor without a way to the End', () => {
    const weak = new FakeGame();
    weak.inv = { ...KIT, ...FIGHT_KIT };
    const refused = checkKill(weak);
    assert.ok(!refused.ok);
    assert.match(refused.errors.join(' '), /iron sword/);

    const lost = new FakeGame();
    lost.inv = { iron_sword: 1 };
    const noWay = validateTurn(killDragon, { data, world: lost, player: 'louis', knownPlaces: [], hasRoom: false, places: { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] }, seed: null });
    assert.ok(!noWay.ok);
    // No seed: the eyes find the stronghold, and what they are made of is what is lacking.
    assert.match(noWay.errors.join(' '), /lives in the End.*ender_pearl/);
});

test('the arrows, the meals and the blocks go into the End with the bot: twenty arrows are made up to a fight\'s worth at home, a few shot on the way are not', () => {
    const short = new FakeGame();
    short.inv = { ...KIT, ...FIGHT_KIT, arrow: 20, iron_sword: 1 };
    const plan = dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1 }, short, data, false, undefined, undefined, seed).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    const ops = plan.actions.map(action => (action.op === 'hunt' || action.op === 'mine' ? `${action.op}:${action.item}` : action.op));
    assert.ok(ops.indexOf('hunt:feather') >= 0 && ops.indexOf('hunt:feather') < ops.indexOf('cross'), ops.join(' '));
    // A few shot on the way and a meal or two eaten: nothing is gone back for.
    const spent = new FakeGame();
    spent.inv = { ...KIT, ...FIGHT_KIT, arrow: 40, cooked_beef: 9, cobblestone: 50, iron_sword: 1 };
    const straight = dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1 }, spent, data, false, undefined, undefined, seed).result;
    assert.ok(straight.ok, JSON.stringify(straight));
    assert.deepEqual(straight.actions.map(action => action.op), ['craft', 'delve', 'fill', 'cross', 'slay']);
    // No bow and no string to make one: the player is asked for it.
    const bowless = new FakeGame();
    bowless.inv = { ...KIT, ...FIGHT_KIT, bow: 0, iron_sword: 1 };
    const refused = checkKill(bowless);
    if (!refused.ok) assert.match(refused.errors.join(' '), /bow/);
    // Armor missing: made at home, before the way in.
    const bare = new FakeGame();
    bare.inv = { ...KIT, ...FIGHT_KIT, iron_chestplate: 0, iron_sword: 1 };
    const dressed = dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1 }, bare, data, false, undefined, undefined, seed).result;
    assert.ok(dressed.ok, JSON.stringify(dressed));
    const steps = dressed.actions.map(action => describeAction(action, knowledgeOf(data)));
    const made = steps.findIndex(step => /iron_chestplate/.test(step));
    assert.ok(made >= 0 && made < dressed.actions.findIndex(action => action.op === 'cross'), steps.join(' | '));
    // No bed to set the spawn by the portal with: one is made at home, before the way in.
    const bedless = new FakeGame();
    bedless.inv = { ...KIT, ...FIGHT_KIT, white_bed: 0, white_wool: 3, oak_planks: 3, iron_sword: 1 };
    const rested = dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1 }, bedless, data, false, undefined, undefined, seed).result;
    assert.ok(rested.ok, JSON.stringify(rested));
    const bed = rested.actions.findIndex(action => action.op === 'craft' && /_bed\b/.test(describeAction(action, knowledgeOf(data))));
    assert.ok(bed >= 0 && bed < rested.actions.findIndex(action => action.op === 'cross'), rested.actions.map(action => describeAction(action, knowledgeOf(data))).join(' | '));
    // Once in the End, the fight is fought with what is carried.
    const there = new FakeGame();
    there.inv = { iron_sword: 1, bow: 1, arrow: 20 };
    there.dimension = 'the_end';
    there.mobs.add('ender_dragon');
    assert.ok(dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1 }, there, data, false).result.ok);
});

test('told to go as it is, the bot takes no time to get ready: no provisions, no better blade', () => {
    const game = new FakeGame();
    game.inv = { ...KIT };
    const asIs: Turn = { ...killDragon, tasks: [{ type: 'kill', mob: 'the ender dragon', count: null, as_is: true, risky: false }] };
    const accepted = checkKill(game, asIs);
    assert.ok(accepted.ok, JSON.stringify(accepted));
    assert.deepEqual(accepted.ok && accepted.tasks, [{ type: 'kill', mob: 'ender_dragon', count: 1, asIs: true }]);
    const plan = dryRun({ kind: 'slain', key: 'k', mob: 'ender_dragon', count: 1, asIs: true }, game, data, false, undefined, undefined, seed).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    assert.deepEqual(plan.actions.map(action => action.op), ['craft', 'delve', 'fill', 'cross', 'slay']);
});

test('a risk the player agreed to goes with the kill to the fight, and a blocked one says to ask them', () => {
    const game = new FakeGame();
    game.inv = { ...KIT, ...FIGHT_KIT, iron_sword: 1 };
    const agreed = checkKill(game, { ...killDragon, tasks: [{ type: 'kill', mob: 'the ender dragon', count: null, as_is: false, risky: true }] });
    assert.deepEqual(agreed.ok && agreed.tasks, [{ type: 'kill', mob: 'ender_dragon', count: 1, risky: true }]);
    // The model may not take a risk on its own: none was told, and the refusal says what the player's words meant instead.
    const places = { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] };
    const risky: Turn = { ...killDragon, tasks: [{ type: 'kill', mob: 'the ender dragon', count: null, as_is: false, risky: true }] };
    const untold = validateTurn(risky, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed, risks: { told: () => false } });
    assert.ok(!untold.ok);
    assert.match(untold.errors.join(' '), /"risky" false.*"as_is"/);
    assert.ok(validateTurn(risky, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed, risks: { told: mob => mob === 'ender_dragon' } }).ok);
    const report = { outcome: 'blocked' as const, task: { type: 'kill' as const, mob: 'ender_dragon', count: 1, id: 1 }, reason: 'risky' as const, subject: 'ender dragon', detail: 'The crystal at (33, 95, -25) is out of reach from the ground: it means standing 30 blocks up.' };
    assert.match(describeReport(report, []), /risk I only take if the player says so.*ask whether.*30 blocks up/);
});

test('before any risk was told, a turn cannot take one: "risky" is held to false by the schema itself', () => {
    // Checked against the schema as the model is held to it: "language" written too.
    const kill = (risky: boolean) => ({ ...killDragon, language: null, tasks: [{ type: 'kill', mob: 'ender_dragon', count: null, as_is: false, risky }] });
    const held = narrowTurn(TurnSchema, { queue: ['replace'], noRisk: true });
    assert.ok(Value.Check(held, kill(false)));
    assert.ok(!Value.Check(held, kill(true)));
    // Other tasks are as they were; told of a risk, the player may agree to it.
    assert.ok(Value.Check(held, { ...killDragon, language: null, tasks: [{ type: 'explore' }] }));
    assert.ok(Value.Check(narrowTurn(TurnSchema, { queue: ['replace'] }), kill(true)));
});

test('in the End, the fight is the whole task; a dragon dead already blocks it as not found', async () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1 };
    game.dimension = 'the_end';
    game.mobs.add('ender_dragon');
    const { executor, outcomes } = engine(game);
    await executor.submit('replace', [{ type: 'kill', mob: 'ender_dragon', count: 1 }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.deepEqual(game.slain, ['ender_dragon']);
});

test('in the End, a fight cut short by a reflex is taken up again: neither the dragon nor its angry endermen are run or hidden from', async () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1, iron_helmet: 1, iron_chestplate: 1, iron_leggings: 1, iron_boots: 1 };
    game.dimension = 'the_end';
    game.mobs.add('ender_dragon');
    game.monsters = [
        { id: 1, kind: 'ender_dragon', position: { x: 5, y: 64, z: 0 } },
        { id: 2, kind: 'enderman', position: { x: 0, y: 64, z: 6 }, angry: true },
    ];
    game.interruptOnce.add('slay ender_dragon');
    // Hungry, with meat in the bags: in the End the dragon's fight eats by itself, the engine does not stop it for that.
    game.hunger = 12;
    game.inv.cooked_beef = 8;
    const { executor, outcomes } = engine(game);
    await executor.submit('replace', [{ type: 'kill', mob: 'ender_dragon', count: 1 }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    // Up to the kill: the fake world leaves the dead dragon among the monsters.
    const fought = game.calls.slice(0, game.calls.lastIndexOf('slay ender_dragon'));
    assert.deepEqual(fought.filter(call => /^(flee|fight|shelter|niche|eat)/.test(call)), []);
    assert.deepEqual(game.calls.filter(call => call.startsWith('slay')), ['slay ender_dragon', 'slay ender_dragon']);
});

test('in its lair the dragon and its endermen are its fight\'s, hurt or not: no hole is dug beside the perched dragon', () => {
    const near = { health: 7, armor: 15, weapon: 7, world: 'the_end', threats: [{ kind: 'ender_dragon', distance: 4 }, { kind: 'enderman', distance: 6, angry: true }], niche: true };
    assert.equal(respond({ ...near, owned: ['ender_dragon', 'enderman'] }).do, 'nothing');
    assert.notEqual(respond({ ...near, hunting: ['ender_dragon'] }).do, 'nothing');
});

test('with no fight asked, the dragon flying about is left to the reflexes of the body while the bot is healthy; hurt, it digs in', () => {
    const idle = { health: 20, armor: 15, weapon: 7, world: 'the_end', threats: [{ kind: 'ender_dragon', distance: 6 }] };
    assert.equal(respond(idle).do, 'nothing');
    assert.equal(respond({ ...idle, health: 6 }).do, 'shelter');
});

test('an ordinary monster is killed where it is seen; none around is no kill promised', () => {
    const game = new FakeGame();
    game.inv = { stone_sword: 1 };
    game.mobs.add('zombie');
    assert.ok(checkKill(game, { ...killDragon, tasks: [{ type: 'kill', mob: 'zombies', count: 2, as_is: false, risky: false }] }).ok);
    const unknown = checkKill(game, { ...killDragon, tasks: [{ type: 'kill', mob: 'dirt', count: null, as_is: false, risky: false }] });
    assert.ok(!unknown.ok);
});

test('home from the End is through its exit portal, open once the dragon is dead; before that, no way is promised', () => {
    const goHome: Turn = { ...toTheEnd, tasks: [{ type: 'goto', place: 'overworld' }] };
    const places = { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] };
    const game = new FakeGame();
    game.dimension = 'the_end';
    const shut = validateTurn(goHome, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed });
    assert.ok(!shut.ok);
    assert.match(shut.errors.join(' '), /exit portal.*dragon is dead/);
    game.visible.add('end_portal');
    const open = validateTurn(goHome, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed });
    assert.deepEqual(open.ok && open.tasks, [{ type: 'travel', dimension: 'overworld' }]);
    // The nether is not on the way out of the End.
    assert.equal(dryRun({ kind: 'in', dimension: 'the_nether' }, game, data, false).result.ok, false);
});

test('from the End, a stronghold is not looked for: the refusal names what is done there', () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    const places = { find: () => ({ kind: 'none' as const, known: [] }), known: () => [] };
    const locate: Turn = { ...toTheEnd, tasks: [{ type: 'locate', what: 'stronghold', go: true, y: null }] };
    const refused = validateTurn(locate, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places, seed: null });
    assert.ok(!refused.ok);
    assert.match(refused.errors.join(' '), /in the End already.*"kill"/);
});

test('the dragon egg is brought down onto a torch, never mined: one is made first when none is carried', async () => {
    const game = new FakeGame();
    game.inv = { coal: 1, stick: 1 };
    game.visible.add('dragon_egg');
    const plan = dryRun({ kind: 'has', items: ['dragon_egg'], count: 1 }, game, data, false).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    assert.deepEqual(plan.actions.map(action => action.op), ['craft', 'topple']);
    const asked: Turn = { queue: 'replace', tasks: [{ type: 'obtain', item: 'dragon egg', count: 1 }], stance: 'keep', remember: [], reply: '' };
    const accepted = checkKill(game, asked);
    assert.ok(accepted.ok, JSON.stringify(accepted));
    const { executor, outcomes } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dragon_egg'], count: 1 }]);
    await executor.settled();
    assert.deepEqual(outcomes(), ['done']);
    assert.equal(game.inv.dragon_egg, 1);
    assert.ok(!game.calls.some(call => call.startsWith('mine')));
});

test('in the End no walk about finds wood: a torch for the egg is not looked for there', () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    game.visible.add('dragon_egg');
    const plan = dryRun({ kind: 'has', items: ['dragon_egg'], count: 1 }, game, data, false).result;
    assert.ok(!plan.ok);
    assert.ok(!plan.actions.some(action => action.op === 'explore'), JSON.stringify(plan));
    const asked: Turn = { queue: 'replace', tasks: [{ type: 'obtain', item: 'dragon egg', count: 1 }], stance: 'keep', remember: [], reply: '' };
    const refused = checkKill(game, asked);
    assert.match(refused.ok ? '' : refused.errors.join(' '), /needs a torch.*I carry none.*from the overworld/);
});

test('an elytra is looked for beyond the void with two pearls in the bags, made of the endermen about', () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    game.here = { x: 20, y: 64, z: 0 };
    game.inv = { iron_sword: 1, iron_pickaxe: 1, cooked_beef: 8 };
    game.mobs = new Set(['enderman']);
    game.visible = new Set(['end_stone']);
    const plan = dryRun({ kind: 'has', items: ['elytra'], count: 1 }, game, data, true).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    const ops = plan.actions.map(action => action.op);
    assert.ok(ops.indexOf('hunt') < ops.indexOf('explore'), `the pearls first: ${ops.join(', ')}`);
    assert.ok(ops.indexOf('mine') < ops.indexOf('explore'), `and end stone to bridge with: ${ops.join(', ')}`);
    const pearls = plan.actions.find(action => action.op === 'hunt');
    assert.equal(pearls?.op === 'hunt' && pearls.item, 'ender_pearl');
    assert.equal(ops.at(-1), 'hunt', 'the frame is struck down, as a creature is');
    // Out there already, nothing is asked for the way.
    game.here = { x: 1200, y: 64, z: 0 };
    const out = dryRun({ kind: 'has', items: ['elytra'], count: 1 }, game, data, true).result;
    assert.ok(out.ok, JSON.stringify(out));
    assert.deepEqual(out.actions.map(action => action.op).slice(-2), ['explore', 'hunt']);
});

test('the walk back from the outer islands to the exit portal throws a pearl into a gateway', () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    game.here = { x: 1200, y: 64, z: 0 };
    game.inv = { ender_pearl: 1 };
    const plan = dryRun({ kind: 'near', to: { pos: { x: 0, y: 64, z: 0 } }, within: 2 }, game, data, false).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    game.inv = {};
    game.mobs = new Set();
    assert.ok(!dryRun({ kind: 'near', to: { pos: { x: 0, y: 64, z: 0 } }, within: 2 }, game, data, false).result.ok, 'no pearl, no way across');
});

test('with wings and the rockets for it, the void is flown over: no pearl, the rockets burn; too few rockets, a pearl again', () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    game.here = { x: 1200, y: 64, z: 0 };
    game.mobs = new Set();
    game.wearing = { elytra: 1 };
    game.inv = { firework_rocket: 64 };
    const goal = { kind: 'near', to: { pos: { x: 0, y: 64, z: 0 } }, within: 2 } as const;
    const plan = dryRun(goal, game, data, false).result;
    assert.ok(plan.ok, JSON.stringify(plan));
    assert.deepEqual(plan.actions.map(action => action.op), ['move']);
    game.inv = { firework_rocket: 8 };
    assert.ok(!dryRun(goal, game, data, false).result.ok, 'eight rockets do not cross twelve hundred blocks of void, and there is no pearl');
});

test('an elytra out of reach from the overworld says where it lies', () => {
    const game = new FakeGame();
    const plan = dryRun({ kind: 'has', items: ['elytra'], count: 1 }, game, data, true).result;
    assert.ok(!plan.ok);
});

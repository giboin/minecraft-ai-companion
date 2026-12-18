// A room is promised only where it can be dug: under ground, and away from water and lava.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from './fake_game.ts';
import type { Turn } from './schema.ts';
import type { Task } from './types.ts';
import { coordinatesIn, HIT_FRESH_MS, validateTurn } from './validate.ts';

const dig = (depth: number, direction: 'north' | 'south' | 'east' | 'west' | null = null): Turn => ({
    queue: 'replace',
    tasks: [{ type: 'dig', width: 3, length: 4, height: 3, depth, at: null, direction }],
    stance: 'keep',
    remember: [],
    reply: '',
});

function check(game: FakeGame, turn: Turn): string {
    const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    return validation.ok ? 'ok' : validation.errors.join(' ');
}

test('a room at the surface would be a trench under the sky: the depth that puts it under ground is given', () => {
    const game = new FakeGame();
    game.groundLevel = 64;
    game.here = { x: 0, y: 64, z: 0 };
    assert.match(check(game, dig(0)), /would not be under ground: 100% of its ceiling would be open .* With "depth": \d+ it is\./);
    assert.equal(check(game, dig(5)), 'ok');
});

test('water beside the room is seen before digging, and a way without any is offered', () => {
    const game = new FakeGame();
    game.here = { x: 0, y: 40, z: 0 };
    game.way = 'north';
    // A pocket of water just past the far end of a room dug north (its last slice is at z -4).
    game.placed.set('0,40,-5', 'water');
    assert.match(check(game, dig(0, 'north')), /^water lies right beside where the room would be dug north \(at 0 40 -5\).*send "direction": "east"/);
    assert.equal(check(game, dig(0, 'east')), 'ok');
});

test('the canopy of a tree is no ceiling: a pit under the leaves is still in the open', () => {
    const game = new FakeGame();
    game.groundLevel = 64;
    game.here = { x: 0, y: 70, z: 0 };
    // Standing on a mound, the room six blocks down would be level with the ground, under a roof of leaves.
    for (let x = -3; x <= 3; x++) for (let z = -12; z <= 0; z++) game.placed.set(`${x},67,${z}`, 'birch_leaves');
    assert.match(check(game, dig(6, 'north')), /would not be under ground/);
});

const digAt = (at: string): Turn => ({ queue: 'replace', tasks: [{ type: 'dig', width: 1, length: 2, height: 2, depth: 0, at, direction: null }], stance: 'keep', remember: [], reply: '' });

function resolved(game: FakeGame, turn: Turn, numbered: readonly Task[] = []): readonly Task[] | string {
    const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, numbered });
    return validation.ok ? validation.tasks : validation.errors.join(' ');
}

test('the block the player hit is where a room starts: on top of it, the way they looked', () => {
    const game = new FakeGame();
    game.here = { x: 0, y: 40, z: 0 };
    // Nothing shown yet: the model is told to ask for it, and how.
    assert.match(String(resolved(game, digAt('hit'))), /louis has not shown me any block\. Send no task for it: ask them to hit the block they mean: start breaking it and stop before it breaks/);
    game.hits.set('louis', { at: { x: 3, y: 39, z: 4 }, facing: 'east', ago: 1000 });
    const [task] = resolved(game, digAt('hit')) as Task[];
    assert.deepEqual(task?.type === 'dig' && task.where, { kind: 'spot', at: { x: 3, y: 40, z: 4 }, facing: 'east' });
    // Shown long ago, it names nothing now.
    game.hits.set('louis', { at: { x: 3, y: 39, z: 4 }, facing: 'east', ago: HIT_FRESH_MS + 60_000 });
    assert.match(String(resolved(game, digAt('hit'))), /too long to be the one they mean now/);
});

test('coordinates are a spot, however the player writes them', () => {
    assert.deepEqual(coordinatesIn('120 64 -30'), { x: 120, y: 64, z: -30 });
    assert.deepEqual(coordinatesIn('120, 64, -30'), { x: 120, y: 64, z: -30 });
    assert.deepEqual(coordinatesIn('x:120 y:64 z:-30'), { x: 120, y: 64, z: -30 });
    assert.equal(coordinatesIn('home'), null);
    assert.equal(coordinatesIn('12 64'), null);
    const game = new FakeGame();
    game.here = { x: 0, y: 40, z: 0 };
    const [task] = resolved(game, digAt('2 40 3')) as Task[];
    assert.deepEqual(task?.type === 'dig' && task.where, { kind: 'spot', at: { x: 2, y: 40, z: 3 }, facing: null });
});

test('a mark names a spot as it is now: where the player stands, a block hit, coordinates', () => {
    const game = new FakeGame();
    const mark = (at: string | null): Turn => ({ queue: 'append', tasks: [{ type: 'mark', place: 'well', at, kind: null }], stance: 'keep', remember: [], reply: '' });
    assert.deepEqual(resolved(game, mark(null)), [{ type: 'mark', place: 'well' }]);
    assert.deepEqual(resolved(game, mark('player')), [{ type: 'mark', place: 'well', at: game.playerAt }]);
    assert.deepEqual(resolved(game, mark('5 70 -8')), [{ type: 'mark', place: 'well', at: { x: 5, y: 70, z: -8 } }]);
    assert.match(String(resolved(game, mark('chest'))), /"at" of a mark is null/);
});

test('a task is taken back by its number, as it stands; a number that names none says which there are', () => {
    const game = new FakeGame();
    const started: Task = { type: 'dig', room: { width: 3, length: 3, height: 2, depth: 0 }, where: { kind: 'here' }, direction: null, site: { origin: { x: 7, y: 40, z: 2 }, facing: 'west' }, id: 4 };
    const resume = (task: number): Turn => ({ queue: 'replace', tasks: [{ type: 'resume', task }], stance: 'keep', remember: [], reply: '' });
    assert.deepEqual(resolved(game, resume(4), [started]), [started]);
    assert.match(String(resolved(game, resume(9), [started])), /There is no task #9 in progress or put aside\. Those there are: #4 dig a 3x3x2 room\./);
});

test('a room sent again on the spot of one begun is refused, and the way to go on with it is said', () => {
    const game = new FakeGame();
    game.here = { x: 0, y: 40, z: 0 };
    game.hits.set('louis', { at: { x: 3, y: 39, z: 4 }, facing: 'east', ago: 1000 });
    const begun: Task = { type: 'dig', room: { width: 1, length: 2, height: 2, depth: 0 }, where: { kind: 'spot', at: { x: 3, y: 40, z: 4 }, facing: 'east' }, direction: null, site: { origin: { x: 3, y: 40, z: 4 }, facing: 'east' }, id: 1 };
    assert.match(String(resolved(game, digAt('hit'), [begun])), /^#1 dig a 1x2x2 room from 3 40 4 is already there, begun or waiting: .* send \{"type":"resume","task":1\} in its place, and the rest of the answer as it was\.$/);
    // Elsewhere, it is another room.
    assert.equal(typeof resolved(game, digAt('2 40 -3'), [begun]), 'object');
});

test('a build at a mark of a pattern whose steps are put aside is refused, and their resumes are said', () => {
    const game = new FakeGame();
    game.inv = { torch: 16 };
    const purpose = { pattern: 'spawner_xp_farm', part: 'spawner_xp_farm_parts', asked: 'make an xp farm', by: 'louis', nth: 10, of: 13 };
    // The steps of a pattern are laid out in its frame, not at a mark.
    const lights: Task = { type: 'build', shape: { kind: 'single' }, block: 'torch', where: { kind: 'here' }, direction: null, cells: [], purpose, id: 10 };
    const water: Task = { ...lights, block: 'water', purpose: { ...purpose, nth: 11 }, id: 11 };
    const torch: Turn = { queue: 'replace', tasks: [{ type: 'build', shape: 'single', block: 'torch', width: 1, length: 1, height: 1, at: 'spawner_xp_farm_parts.kill', direction: null, boxes: [] } as never], stance: 'keep', remember: [], reply: '' };
    const validation = validateTurn(torch, { data, world: game, player: 'louis', knownPlaces: ['spawner_xp_farm_parts.kill'], hasRoom: false, numbered: [lights, water] });
    // Asked to go on with the farm, the model put a torch at its kill spot and said the farm was ready.
    assert.equal(validation.ok, false);
    assert.match(validation.ok ? '' : validation.errors.join(' '), /spawner_xp_farm_parts\.kill is a mark of spawner_xp_farm, whose steps are waiting, put aside: #10 .*; #11 .*\. To go on with it, send \{"type":"resume","task":10\}, \{"type":"resume","task":11\} in its place, in that order/);
});

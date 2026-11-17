// A room is promised only where it can be dug: under ground, and away from water and lava.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from './fake_game.ts';
import type { Turn } from './schema.ts';
import { validateTurn } from './validate.ts';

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

// Back where the bot died: a spot a player sends a friend back to, though nothing stands there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from './fake_game.ts';
import { meansDeathSpot } from './places.ts';
import type { Turn } from './schema.ts';
import type { DeathSpot } from './types.ts';
import { validateTurn } from './validate.ts';

const goto = (place: string): Turn => ({ queue: 'replace', tasks: [{ type: 'goto', place }], stance: 'keep', remember: [], reply: '' });
const none = { find: () => ({ kind: 'none' as const, known: [] }) };

function check(place: string, lastDeath: DeathSpot | null) {
    return validateTurn(goto(place), { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, places: none, lastDeath });
}

test('the words for where the bot died, in the languages it is spoken to in', () => {
    for (const name of ['death', 'where I died', 'là où tu es mort', 'ta tombe', 'lieu de décès']) assert.ok(meansDeathSpot(name), name);
    for (const name of ['home', 'la base', 'the mine']) assert.ok(!meansDeathSpot(name), name);
});

test('a goto to where the bot died is the walk that picks up what still lies there', () => {
    const at = { x: 40, y: 30, z: -12 };
    const sent = check('death', { at, dimension: 'overworld', since: 0 });
    assert.ok(sent.ok);
    assert.deepEqual(sent.tasks, [{ type: 'recover', at }]);
    // Never dead: nothing to go back to, and the model is told so.
    const never = check('là où tu es mort', null);
    assert.ok(!never.ok);
    assert.match(never.errors.join(' '), /have not died/);
});

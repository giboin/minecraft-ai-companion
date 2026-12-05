// Going to another world: how a turn asking for it is checked, the rule on what does not work there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from './fake_game.ts';
import { dryRun } from './engine/dry_run.ts';
import { has } from './engine/model.ts';
import type { Turn } from './schema.ts';
import type { Task } from './types.ts';
import { validateTurn } from './validate.ts';

const goto = (place: string): Turn => ({ queue: 'replace', tasks: [{ type: 'goto', place }], stance: 'keep', remember: [], reply: '' });

function check(game: FakeGame, place: string, known: readonly { x: number; y: number; z: number }[] = []): { ok: true; tasks: readonly Task[] } | { ok: false; error: string } {
    const places = { find: () => ({ kind: 'none' as const, known: [] }), known: (kind: string, dimension: string) => (kind === 'nether_portal' && dimension === game.dimension ? known : []) };
    const validation = validateTurn(goto(place), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, places });
    return validation.ok ? { ok: true, tasks: validation.tasks } : { ok: false, error: validation.errors.join(' ') };
}

test('"the nether" is a world to go to, however the player writes it, when a portal is in sight or remembered', () => {
    const game = new FakeGame();
    game.visible.add('nether_portal');
    for (const name of ['the nether', 'nether', 'The_Nether']) assert.deepEqual(check(game, name), { ok: true, tasks: [{ type: 'travel', dimension: 'the_nether' }] });
    const remembered = new FakeGame();
    assert.deepEqual(check(remembered, 'nether', [{ x: 50, y: 64, z: 50 }]), { ok: true, tasks: [{ type: 'travel', dimension: 'the_nether' }] });
});

test('no portal known: the model is told to say so, not to guess', () => {
    const result = check(new FakeGame(), 'the nether');
    assert.equal(result.ok, false);
    assert.match(!result.ok ? result.error : '', /know of no portal to the nether/);
});

test('already there: nothing to do, and the model is told', () => {
    const game = new FakeGame();
    game.dimension = 'the_nether';
    const result = check(game, 'the nether');
    assert.match(!result.ok ? result.error : '', /already in the nether/);
});

test('a place called like what every object has is a place nobody knows, not a world', () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
        const result = check(new FakeGame(), name);
        assert.match(!result.ok ? result.error : '', new RegExp(`^I do not know a place called "${name}"\\.`));
    }
});

test('ancient debris is dug for at its height in the nether, with the pickaxe carried; from the overworld it is out of reach', () => {
    const nether = new FakeGame();
    nether.dimension = 'the_nether';
    nether.inv = { diamond_pickaxe: 1, cooked_beef: 10 } as never;
    const plan = dryRun(has(['ancient_debris'], 1), nether, data, false).result;
    assert.ok(plan.ok);
    assert.deepEqual(plan.ok && plan.actions.map(action => action.op), ['prospect', 'mine']);
    const overworld = new FakeGame();
    overworld.inv = { diamond_pickaxe: 1, cooked_beef: 10 } as never;
    assert.equal(dryRun(has(['ancient_debris'], 1), overworld, data, false).result.ok, false);
});

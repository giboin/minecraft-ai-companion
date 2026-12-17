import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dryRun } from './engine/dry_run.ts';
import { data, FakeGame } from './fake_game.ts';
import { QUESTS } from './quests.ts';
import type { Turn } from './schema.ts';
import { validateTurn } from './validate.ts';

const turn = (...tasks: Turn['tasks']): Turn => ({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' });
const refusal = (game: FakeGame, ...tasks: Turn['tasks']) => {
    const result = validateTurn(turn(...tasks), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!result.ok);
    return result.ok ? '' : result.errors.join(' ');
};

test('every quest is of things the game has', () => {
    for (const quest of QUESTS) assert.ok(data.hasItem(quest.item), quest.item);
});

test("a shulker box is a quest to the End's cities: the steps, long and dangerous alone, and what the bot can start with", () => {
    const said = refusal(new FakeGame(), { type: 'obtain', item: 'shulker_box', count: 1 });
    assert.match(said, /quest.*shulker_shell comes from the shulker/);
    assert.match(said, /End city/);
    assert.match(said, /long .* dangerous for me alone/);
    assert.match(said, /kill the ender_dragon \(I can do this step\)/);
});

test("a beacon takes the wither's star: the skulls are offered as a start", () => {
    const said = refusal(new FakeGame(), { type: 'obtain', item: 'beacon', count: 1 });
    assert.match(said, /nether_star comes from the wither/);
    assert.match(said, /three wither_skeleton_skull.*\(I can do this step\)/);
});

test('the wither asked to be killed is its quest', () => {
    const said = refusal(new FakeGame(), { type: 'kill', mob: 'wither', count: 1, as_is: false, risky: false });
    assert.match(said, /nether_star/);
});

test('a totem: the mansion is offered as a "locate" only when the seed knows it', () => {
    assert.match(refusal(new FakeGame(), { type: 'obtain', item: 'totem_of_undying', count: 1 }), /woodland mansion, in a dark forest[^(]*;/);
});

test('an elytra asked from the overworld is the quest that leads to it', () => {
    const said = refusal(new FakeGame(), { type: 'obtain', item: 'elytra', count: 1 });
    assert.match(said, /quest/);
    assert.match(said, /go to the End.*\(I can do this step\)/);
});

test('no exploration is promised for what the world never lays down loose', () => {
    for (const item of ['sponge', 'wet_sponge', 'heavy_core', 'wither_rose']) {
        assert.ok(!dryRun({ kind: 'has', items: [item], count: 1 }, new FakeGame(), data, false).result.ok, item);
    }
    assert.match(refusal(new FakeGame(), { type: 'obtain', item: 'sponge', count: 1 }), /ocean monument/);
});

test('a mansion located for a totem tells the quest first, and is located once the player has answered', () => {
    const game = new FakeGame();
    const told = new Set<string>();
    const agreed = new Set<string>();
    const seed = { kinds: () => ['woodland_mansion'], locate: () => null } as never;
    const context = { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, seed, searches: { agreed: (item: string) => agreed.has(item), offered: (item: string) => void told.add(item) } };
    const asked = validateTurn(turn({ type: 'locate', what: 'woodland_mansion', go: true, y: null }), context);
    assert.match(asked.ok ? '' : asked.errors.join(' '), /totem_of_undying.*\(I can do this step\).*"type":"locate","what":"woodland_mansion"/);
    told.forEach(item => agreed.add(item));
    assert.ok(validateTurn(turn({ type: 'locate', what: 'woodland_mansion', go: true, y: null }), context).ok);
});

test("breeze rods are a quest to trial chambers, whose search is offered for the count asked, and sent once agreed to", () => {
    const game = new FakeGame();
    const told = new Set<string>();
    const agreed = new Set<string>();
    const context = { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches: { agreed: (item: string) => agreed.has(item), offered: (item: string) => void told.add(item) } };
    const asked = validateTurn(turn({ type: 'obtain', item: 'breeze_rod', count: 4 }), context);
    const said = asked.ok ? '' : asked.errors.join(' ');
    assert.match(said, /quest.*breeze_rod comes from the breeze/);
    assert.match(said, /long .* dangerous for me alone/);
    assert.match(said, /"type":"search","item":"breeze_rod","count":4/);
    told.forEach(item => agreed.add(item));
    const seed = { kinds: () => ['trial_chambers'], locate: () => null } as never;
    assert.ok(validateTurn(turn({ type: 'locate', what: 'trial_chambers', go: true, y: null }, { type: 'search', item: 'breeze_rod', count: 4 }), { ...context, seed }).ok);
});

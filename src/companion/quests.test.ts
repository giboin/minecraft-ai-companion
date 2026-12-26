import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dryRun } from './engine/dry_run.ts';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { Engine } from './engine/engine.ts';
import type { ExecutorEvent } from './types.ts';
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

test('carrying its skulls and soul sand, the wither asked to be killed is told as its quest, then built and fought on the yes', () => {
    const game = new FakeGame();
    game.inv = { wither_skeleton_skull: 3, soul_sand: 4, iron_sword: 1 };
    const kill = turn({ type: 'kill', mob: 'wither', count: 1, as_is: false, risky: false });
    // Told as the quest first: the fight is no fight for the bot alone, and its blast hurts whoever stands by.
    const told = validateTurn(kill, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!told.ok && /quest.*dangerous for me alone/.test(told.errors.join(' ')));
    // What it carries is said done, and only the fight is offered.
    assert.match(told.ok ? '' : told.errors.join(' '), /It takes: 1\) build the wither[^.]*\(I already carry the wither_skeleton_skull and the soul_sand it takes\)/);
    assert.doesNotMatch(told.ok ? '' : told.errors.join(' '), /fortress/);
    assert.match(told.ok ? '' : told.errors.join(' '), /tasks for them are: \{"type":"kill","mob":"wither"[^,]*,[^,]*,[^,]*,[^}]*\}\.$/);
    const searches = { agreed: (item: string) => item === 'quest:nether_star', offered: () => {} };
    const result = validateTurn(kill, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'kill', mob: 'wither', count: 1 }]);
    const { result: plan } = dryRun({ kind: 'slain', key: 'kill', mob: 'wither', count: 1 }, game, data, false);
    assert.deepEqual(plan.ok && plan.actions.map(action => action.op), ['summon', 'slay']);
});

test('the wither is built where the bot stands, the player warned first, then fought', async () => {
    const game = new FakeGame();
    game.inv = { wither_skeleton_skull: 3, soul_sand: 4, iron_sword: 1 };
    const events: ExecutorEvent[] = [];
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: null, emit: event => events.push(event), persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await executor.submit('replace', [{ type: 'kill', mob: 'wither', count: 1 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => /wither/.test(call)), ['summon wither', 'slay wither']);
    assert.ok(events.some(event => event.type === 'summoning' && event.mob === 'wither'));
    assert.equal(game.inv.wither_skeleton_skull, undefined);
});

test('the wither drawn as a build is refused for the kill, which builds it', () => {
    const game = new FakeGame();
    game.inv = { wither_skeleton_skull: 3, soul_sand: 4, iron_sword: 1 };
    const said = refusal(
        game,
        { type: 'build', shape: 'boxes', block: null, width: null, length: null, height: null, at: null, direction: null, boxes: [{ block: 'soul_sand', from: [0, 0, 0], to: [2, 0, 0] }] } as never,
        { type: 'build', shape: 'boxes', block: null, width: null, length: null, height: null, at: null, direction: null, boxes: [{ block: 'wither_skeleton_skull', from: [0, 1, 0], to: [2, 1, 0] }] } as never,
        { type: 'kill', mob: 'wither', count: 1, as_is: false, risky: false },
    );
    assert.match(said, /send only \{"type":"kill","mob":"wither"/);
    // Its soul sand alone, the skulls left for a later turn: the same.
    const base = { type: 'build', shape: 'boxes', block: null, width: null, length: null, height: null, at: null, direction: null, boxes: [{ block: 'soul_sand', from: [0, 0, 0], to: [3, 0, 0] }] };
    assert.match(refusal(game, base as never), /send only \{"type":"kill","mob":"wither"/);
});

test('the wither in sight is fought as it is, built of nothing', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    game.mobs = new Set(['wither']);
    game.monsters = [{ id: 1, kind: 'wither', position: { x: 10, y: 64, z: 0 } }];
    const result = validateTurn(turn({ type: 'kill', mob: 'wither', count: 1, as_is: false, risky: false }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'kill', mob: 'wither', count: 1 }]);
});

test('the summoning of the wither is offered among its steps, the skulls first', () => {
    const said = refusal(new FakeGame(), { type: 'kill', mob: 'wither', count: 1, as_is: false, risky: false });
    assert.match(said, /tasks for them are: \{"type":"obtain","item":"wither_skeleton_skull".*\{"type":"kill","mob":"wither"/);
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
    for (const item of ['sponge', 'wet_sponge', 'heavy_core']) {
        assert.ok(!dryRun({ kind: 'has', items: [item], count: 1 }, new FakeGame(), data, false).result.ok, item);
    }
    // A wither rose is had from the wither let loose among animals, never from a walk.
    const rose = dryRun({ kind: 'has', items: ['wither_rose'], count: 1 }, new FakeGame(), data, false).result;
    assert.ok(!rose.ok || (rose.actions.some(action => action.op === 'loose') && !rose.actions.some(action => action.op === 'explore' && action.what.includes('wither_rose'))));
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
    // The seed places the mansion: no word of a blind search's poor odds.
    assert.doesNotMatch(asked.ok ? '' : asked.errors.join(' '), /most likely find none/);
    told.forEach(item => agreed.add(item));
    // The walk alone would leave the bot at the door: the search of its rooms goes with it.
    const alone = validateTurn(turn({ type: 'locate', what: 'woodland_mansion', go: true, y: null }), context);
    assert.match(alone.ok ? '' : alone.errors.join(' '), /only its first step\. Send its tasks together/);
    const both = validateTurn(turn({ type: 'locate', what: 'woodland_mansion', go: true, y: null }, { type: 'search', item: 'totem_of_undying', count: 1 }), context);
    assert.deepEqual(both.ok && both.tasks.map(task => task.type), ['locate', 'search'], both.ok ? '' : both.errors.join(' '));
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

test('trial chambers located for nothing told yet are asked what for: the way to a breeze rod and a heavy core alike', () => {
    const game = new FakeGame();
    const told = new Set<string>();
    const context = { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches: { agreed: () => false, offered: (item: string) => void told.add(item), told: (item: string) => told.has(item) } };
    const locate = turn({ type: 'locate', what: 'trial_chambers', go: true, y: null });
    const asked = validateTurn(locate, context);
    assert.match(asked.ok ? '' : asked.errors.join(' '), /more than one thing.*for breeze_rod, \{"type":"obtain","item":"breeze_rod","count":1\}; for heavy_core/);
    // The heavy core's quest told, a locate of the chambers is its way there, not the breeze's.
    told.add('quest:heavy_core');
    const again = validateTurn(locate, context);
    assert.match(again.ok ? '' : again.errors.join(' '), /heavy_core comes from the ominous_vault/);
    // The player's yes answered with the locate again, with no seed: its task is pointed to, not the quest told twice.
    const agreed = validateTurn(locate, { ...context, searches: { ...context.searches, agreed: (item: string) => item === 'quest:heavy_core' } });
    assert.match(agreed.ok ? '' : agreed.errors.join(' '), /agreed to the quest for heavy_core: send its tasks instead: \{"type":"obtain","item":"heavy_core","count":1\}/);
});

test('a trident is a quest to the water, its search offered and sent once agreed; a drowned holding one in sight is farmed', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    const told = new Set<string>();
    const agreed = new Set<string>();
    const context = { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches: { agreed: (item: string) => agreed.has(item), offered: (item: string) => void told.add(item) } };
    const asked = validateTurn(turn({ type: 'obtain', item: 'trident', count: 1 }), context);
    const said = asked.ok ? '' : asked.errors.join(' ');
    assert.match(said, /quest.*trident comes from the drowned/);
    assert.match(said, /"type":"search","item":"trident","count":1/);
    told.forEach(item => agreed.add(item));
    assert.ok(validateTurn(turn({ type: 'search', item: 'trident', count: 1 }), context).ok);
    // One in sight: killed for it there, a kill at a time, as the skulls are.
    game.mobs.add('drowned_with_trident');
    const { result } = dryRun({ kind: 'has', items: ['trident'], count: 1 }, game, data);
    assert.ok(result.ok, JSON.stringify(result));
    assert.ok(result.actions.some(action => action.op === 'hunt' && JSON.stringify(action).includes('drowned_with_trident')), JSON.stringify(result.actions));
});

test('a totem asked for with an ominous bottle among villagers: the raid is told as its quest, then called and fought on the yes', async () => {
    const game = new FakeGame();
    game.inv = { ominous_bottle: 1, iron_sword: 1 };
    game.mobs.add('villager');
    const obtain = turn({ type: 'obtain', item: 'totem_of_undying', count: 1 });
    const told = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!told.ok && /quest.*raid it brings to its end[^.]*\(I can do this step right here, now\)/.test(told.errors.join(' ')));
    assert.match(told.ok ? '' : told.errors.join(' '), /tasks for them are: \{"type":"obtain","item":"totem_of_undying","count":1\}\.$/);
    const searches = { agreed: (item: string) => item === 'quest:totem_of_undying', offered: () => {} };
    const result = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'obtain', items: ['totem_of_undying'], count: 1 }]);
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: null, emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await executor.submit('replace', [{ type: 'obtain', items: ['totem_of_undying'], count: 1 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => /raid/.test(call)), ['raid'], game.calls.join(' / '));
    assert.equal(game.inv.totem_of_undying, 1);
});

test('the quest for a totem agreed to, with no bottle: the mansion is searched for its evokers', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    game.mobs.add('villager');
    const searches = { agreed: (item: string) => item === 'quest:totem_of_undying', offered: () => {} };
    const result = validateTurn(turn({ type: 'obtain', item: 'totem_of_undying', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'search', items: ['totem_of_undying'], count: 1 }]);
});

test('a totem asked for far from any village: the quest offers the search of a mansion, then the yes walks its rooms for an evoker', async () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    const told = validateTurn(turn({ type: 'obtain', item: 'totem_of_undying', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.match(told.ok ? '' : told.errors.join(' '), /woodland mansion.*tasks for them are: \{"type":"search","item":"totem_of_undying","count":1\}\.$/);
    // Without the seed, the search is a wander round the nearest dark forest: the player hears its odds, and of the seed tools.
    assert.match(told.ok ? '' : told.errors.join(' '), /my poor chances.*most likely find none.*seed_tools/);
    const searches = { agreed: (item: string) => item === 'quest:totem_of_undying' || item === 'totem_of_undying', offered: () => {} };
    const sent = validateTurn(turn({ type: 'search', item: 'totem_of_undying', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(sent.ok && sent.tasks, [{ type: 'search', items: ['totem_of_undying'], count: 1 }]);
    // At the mansion (its planks in sight) with an evoker in a room: it is fought, and the totem it drops picked up.
    game.visible.add('dark_oak_planks');
    game.mobs.add('evoker');
    const { result } = dryRun({ kind: 'has', items: ['totem_of_undying'], count: 1 }, game, data, false);
    assert.ok(result.ok && result.actions.some(action => action.op === 'hunt'), JSON.stringify(result));
});

test('a raid on already, its bottle drunk, is fought for the totem without another', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    game.raidOn = { raiders: [{ kind: 'pillager', distance: 30 }] };
    const { result } = dryRun({ kind: 'has', items: ['totem_of_undying'], count: 1 }, game, data, false);
    assert.deepEqual(result.ok && result.actions.map(action => action.op), ['raid']);
});

test('the mansion asked for, among villagers with a bottle: the raid is told as the step to start right here', () => {
    const game = new FakeGame();
    game.inv = { ominous_bottle: 1, iron_sword: 1 };
    game.mobs.add('villager');
    assert.match(refusal(game, { type: 'locate', what: 'woodland_mansion', go: true, y: null }), /raid it brings to its end[^.]*\(I can do this step right here, now\)/);
    game.mobs.delete('villager');
    assert.doesNotMatch(refusal(game, { type: 'locate', what: 'woodland_mansion', go: true, y: null }), /right here/);
});

test('a heavy core asked for in trial chambers with a bottle: told as its quest, the chambers left out, then fought for on the yes', async () => {
    const game = new FakeGame();
    game.inv = { ominous_bottle: 1, iron_sword: 1 };
    game.visible.add('trial_spawner');
    const obtain = turn({ type: 'obtain', item: 'heavy_core', count: 1 });
    const told = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    const said = told.ok ? '' : told.errors.join(' ');
    assert.match(said, /quest.*ominous_vault.*pillager captains\) \(I can do this step right here, now\)/);
    assert.doesNotMatch(said, /find trial chambers/);
    const searches = { agreed: (item: string) => item === 'quest:heavy_core', offered: () => {} };
    const result = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'obtain', items: ['heavy_core'], count: 1 }]);
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: null, emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await executor.submit('replace', [{ type: 'obtain', items: ['heavy_core'], count: 1 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => /trial/.test(call)), ['trial'], game.calls.join(' / '));
    assert.equal(game.inv.heavy_core, 1);
    assert.equal(game.inv.ominous_bottle ?? 0, 0);
});

test('a heavy core away from the chambers: the way there is told, not a walk on the surface', () => {
    const game = new FakeGame();
    game.inv = { ominous_bottle: 1, iron_sword: 1 };
    const said = refusal(game, { type: 'obtain', item: 'heavy_core', count: 1 });
    assert.match(said, /find trial chambers/);
    assert.doesNotMatch(said, /right here/);
    const { result } = dryRun({ kind: 'has', items: ['heavy_core'], count: 1 }, game, data, false);
    assert.ok(!result.ok);
});

test('a heavy core far from the chambers, no seed: the yes sends the obtain, which looks for their spawners far and wide', () => {
    const game = new FakeGame();
    game.inv = { ominous_bottle: 1, iron_sword: 1 };
    const told = validateTurn(turn({ type: 'obtain', item: 'heavy_core', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches: { agreed: () => false, offered: () => {} } });
    assert.match(told.ok ? '' : told.errors.join(' '), /heavy_core comes from the ominous_vault.*find trial chambers, deep underground \(I can do this step: the next step's task looks for it\)/);
    const searches = { agreed: (item: string) => item === 'quest:heavy_core', offered: () => {} };
    const result = validateTurn(turn({ type: 'obtain', item: 'heavy_core', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'search', items: ['heavy_core'], count: 1 }]);
    const { result: plan } = dryRun({ kind: 'has', items: ['heavy_core'], count: 1 }, game, data, true);
    assert.deepEqual(plan.ok && plan.actions.map(action => action.op), ['explore', 'trial']);
});

test("the player's omen on, ominous spawners about: keys are fought for without a bottle", () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    game.visible.add('trial_spawner');
    game.omenOn = true;
    const { result } = dryRun({ kind: 'has', items: ['ominous_trial_key'], count: 2 }, game, data, false);
    assert.deepEqual(result.ok && result.actions.map(action => action.op), ['trial']);
});

test('the yes to a quest answered with an obtain of what its step uses, carried already: the quest\'s own task is asked for', () => {
    const game = new FakeGame();
    game.inv = { ominous_bottle: 1, iron_sword: 1 };
    game.visible.add('trial_spawner');
    const searches = { agreed: (item: string) => item === 'quest:heavy_core', offered: () => {} };
    const result = validateTurn(turn({ type: 'obtain', item: 'ominous_bottle', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.match(result.ok ? '' : result.errors.join(' '), /already carry 1 ominous_bottle.*\{"type":"obtain","item":"heavy_core","count":1\}/);
});

test('shulker shells: from the main island the quest offers the search beyond the void, sent on the yes; in a city, the shulkers are fought at once', () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    game.here = { x: 20, y: 64, z: 0 };
    game.inv = { iron_sword: 1, iron_pickaxe: 1, cooked_beef: 8, ender_pearl: 2 };
    game.mobs = new Set(['enderman']);
    game.visible = new Set(['end_stone']);
    const told = new Set<string>();
    const agreed = new Set<string>();
    const context = { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches: { agreed: (item: string) => agreed.has(item), offered: (item: string) => void told.add(item) } };
    const asked = validateTurn(turn({ type: 'obtain', item: 'shulker_shell', count: 2 }), context);
    const said = asked.ok ? '' : asked.errors.join(' ');
    assert.match(said, /quest.*shulker_shell comes from the shulker/);
    assert.doesNotMatch(said, /go to the End/, 'the bot is in the End already');
    assert.match(said, /kill the ender_dragon/);
    assert.match(said, /"type":"search","item":"shulker_shell","count":2/);
    told.forEach(item => agreed.add(item));
    assert.ok(validateTurn(turn({ type: 'search', item: 'shulker_shell', count: 2 }), context).ok);
    // In a city, its purpur in sight and a shulker on a tower: no quest to tell, the fight is the task.
    const city = new FakeGame();
    city.dimension = 'the_end';
    city.here = { x: 1200, y: 64, z: 0 };
    city.inv = { iron_sword: 1, bow: 1, arrow: 32 };
    city.mobs = new Set(['shulker']);
    city.visible = new Set(['end_stone', 'purpur_block']);
    const plan = dryRun({ kind: 'has', items: ['shulker_shell'], count: 2 }, city, data, false).result;
    assert.deepEqual(plan.ok && plan.actions.map(action => action.op), ['hunt']);
    assert.ok(validateTurn(turn({ type: 'obtain', item: 'shulker_shell', count: 2 }), { ...context, world: city }).ok);
});

test("dragon's breath asked for in the End: told as its quest, the bottles filled on the yes", async () => {
    const game = new FakeGame();
    game.dimension = 'the_end';
    game.here = { x: 20, y: 64, z: 0 };
    game.inv = { glass_bottle: 3, iron_sword: 1 };
    game.visible = new Set(['end_stone']);
    const obtain = turn({ type: 'obtain', item: 'dragon_breath', count: 3 });
    const told = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    const said = told.ok ? '' : told.errors.join(' ');
    assert.match(said, /quest.*dragon_breath comes from the ender_dragon/);
    assert.doesNotMatch(said, /go to the End/, 'the bot is in the End already');
    assert.match(said, /fill a glass_bottle.*\(I can do this step right here, now\)/);
    assert.doesNotMatch(said, /ender_eye|It is long/, 'the trip to the End is behind: nothing about it is told');
    const searches = { agreed: (item: string) => item === 'quest:dragon_breath', offered: () => {} };
    const result = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'obtain', items: ['dragon_breath'], count: 3 }]);
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: null, emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await executor.submit('replace', [{ type: 'obtain', items: ['dragon_breath'], count: 3 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => /bottle/.test(call)), ['bottle'], game.calls.join(' / '));
    assert.equal(game.inv.dragon_breath, 3);
    assert.equal(game.inv.glass_bottle ?? 0, 0);
});

test("dragon's breath in the overworld: the way to the End comes first, and the bottles are carried along", () => {
    const game = new FakeGame();
    game.inv = { glass_bottle: 2 };
    const said = refusal(game, { type: 'obtain', item: 'dragon_breath', count: 2 });
    assert.match(said, /go to the End/);
    assert.doesNotMatch(said, /right here/);
    const { result } = dryRun({ kind: 'has', items: ['dragon_breath'], count: 2 }, game, data, false);
    assert.ok(!result.ok || result.actions.some(action => action.op === 'cross'));
});

test('wither roses: told as their quest, then the wither built among the cows and fought on the yes', async () => {
    const game = new FakeGame();
    game.inv = { wither_skeleton_skull: 3, soul_sand: 4, diamond_sword: 1 };
    game.mobs = new Set(['cow']);
    const obtain = turn({ type: 'obtain', item: 'wither_rose', count: 2 });
    const told = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    const said = told.ok ? '' : told.errors.join(' ');
    assert.match(said, /quest.*wither_rose comes from the wither/);
    assert.match(said, /among animals.*\(I can do this step right here, now\)/);
    const searches = { agreed: (item: string) => item === 'quest:wither_rose', offered: () => {} };
    const result = validateTurn(obtain, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches });
    assert.deepEqual(result.ok && result.tasks, [{ type: 'obtain', items: ['wither_rose'], count: 2 }]);
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: null, emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await executor.submit('replace', [{ type: 'obtain', items: ['wither_rose'], count: 2 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => /summon|loose/.test(call)), ['summon wither', 'loose wither'], game.calls.join(' / '));
    assert.equal(game.inv.wither_rose, 2);
});

test('wither roses with no skulls: the skulls come first in the quest, nothing starts here', () => {
    const said = refusal(new FakeGame(), { type: 'obtain', item: 'wither_rose', count: 1 });
    assert.match(said, /wither_rose comes from the wither/);
    assert.doesNotMatch(said, /among animals.*right here/);
});

test('a structure made up round the wither is no structure: its roses and its star are had with "obtain"', () => {
    const said = refusal(new FakeGame(), { type: 'locate', what: 'wither_summon_spawner', go: true, y: null });
    assert.match(said, /If it is for nether_star or wither_rose, send \{"type":"obtain"/);
});

test('the wither woken for its roses is the fight of the task, not a monster to run from', async () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1, cooked_beef: 8 };
    game.mobs = new Set(['cow', 'wither']);
    game.monsters = [{ id: 1, kind: 'wither', position: { x: 3, y: 66, z: 0 } }];
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), seed: null, emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await executor.submit('replace', [{ type: 'obtain', items: ['wither_rose'], count: 1 }]);
    await executor.settled();
    assert.ok(game.calls.includes('loose wither'), game.calls.join(' / '));
    assert.ok(!game.calls.some(call => /flee|shelter|cover|niche/.test(call)), game.calls.join(' / '));
});

test('beside an "obtain" of wither roses, a "kill" or a "build" of the wither is left to the obtain', () => {
    const game = new FakeGame();
    game.inv = { wither_skeleton_skull: 3, soul_sand: 4, diamond_sword: 1 };
    game.mobs = new Set(['cow']);
    const kill = refusal(game, { type: 'kill', mob: 'wither', count: 1, as_is: false, risky: false }, { type: 'obtain', item: 'wither_rose', count: 2 });
    assert.match(kill, /Leave this "kill" out: the "obtain" of wither_rose/);
    const build = refusal(game, { type: 'build', shape: 'single', block: 'soul_sand', at: 'player', boxes: [] } as never, { type: 'obtain', item: 'wither_rose', count: 2 });
    assert.match(build, /Send only the "obtain" of wither_rose/);
});

test('the wither awake with no animal left about is fought where it is, not left to look for cows', () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1 };
    game.mobs = new Set(['wither']);
    const { result } = dryRun({ kind: 'has', items: ['wither_rose'], count: 1 }, game, data, false);
    assert.deepEqual(result.ok && result.actions.map(action => action.op), ['loose']);
});

test('roses lying about while their wither is awake are left to its fight, and picked up on their own once it is gone', () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1 };
    game.mobs = new Set(['wither', 'cow']);
    game.lyingItems = { wither_rose: 2 };
    const awake = dryRun({ kind: 'has', items: ['wither_rose'], count: 2 }, game, data, false).result;
    assert.deepEqual(awake.ok && awake.actions.map(action => action.op), ['loose']);
    game.mobs.delete('wither');
    const gone = dryRun({ kind: 'has', items: ['wither_rose'], count: 2 }, game, data, false).result;
    assert.deepEqual(gone.ok && gone.actions.map(action => action.op), ['gather']);
});

test('the quest for a totem agreed to: the walk to the mansion sent alone is refused, with the search that goes with it', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    const searches = { agreed: (item: string) => item === 'quest:totem_of_undying', offered: () => {} };
    const seed = { kinds: () => ['woodland_mansion'], locate: () => null } as never;
    const result = validateTurn(turn({ type: 'locate', what: 'woodland_mansion', go: true, y: null }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches, seed });
    assert.match(result.ok ? '' : result.errors.join(' '), /only its first step\. Send its tasks together, in this order: \{"type":"locate","what":"woodland_mansion","go":true,"y":null\}, \{"type":"search","item":"totem_of_undying","count":1\}\.$/);
});

test('a totem asked for at the door of a mansion: finding it is no step any more, the search of its rooms is', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    game.visible.add('dark_oak_planks');
    const told = validateTurn(turn({ type: 'locate', what: 'woodland_mansion', go: true, y: null }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    const said = told.ok ? '' : told.errors.join(' ');
    assert.doesNotMatch(said, /find a woodland mansion/);
    assert.match(said, /It takes: 1\) walk its rooms and kill an evoker/);
});

test('without the seed, a quest to trial chambers tells of the cartographer\'s map, or of the one carried', () => {
    const game = new FakeGame();
    game.inv = { iron_sword: 1 };
    const told = validateTurn(turn({ type: 'obtain', item: 'heavy_core', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.match(told.ok ? '' : told.errors.join(' '), /A trial_explorer_map would show me where the trial_chambers lies: a cartographer villager of journeyman level sells one for 12 emeralds and a compass/);
    game.inv.trial_explorer_map = 1;
    game.charts = { trial_chambers: { x: 900, z: 40 } };
    const carried = validateTurn(turn({ type: 'obtain', item: 'heavy_core', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.match(carried.ok ? '' : carried.errors.join(' '), /The trial_explorer_map I carry shows where the trial_chambers lies/);
});

test('a cartographer in sight sells the explorer map for emeralds and a compass', () => {
    const game = new FakeGame();
    game.inv = { emerald: 12, compass: 1 };
    game.mobs.add('cartographer');
    const { result } = dryRun({ kind: 'has', items: ['trial_explorer_map'], count: 1 }, game, data, false);
    assert.ok(result.ok, JSON.stringify(result));
});

test('a filled_map asked for is pointed at the explorer maps by their names', () => {
    const game = new FakeGame();
    const told = validateTurn(turn({ type: 'obtain', item: 'filled_map', count: 1 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.match(told.ok ? '' : told.errors.join(' '), /trial_explorer_map \(to a trial_chambers, sold by a cartographer of journeyman level\)/);
});

test('without the seed, a stronghold located for a thing asked for is sent back to its obtain', () => {
    const game = new FakeGame();
    const told = validateTurn(turn({ type: 'locate', what: 'stronghold', go: true, y: null }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.match(told.ok ? '' : told.errors.join(' '), /If the player asked for a thing, send \{"type":"obtain"/);
});

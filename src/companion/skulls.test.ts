import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slowPart } from './engine/actions.ts';
import { Engine } from './engine/engine.ts';
import { dropChance, knowledgeOf } from './engine/knowledge.ts';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import type { Turn } from './schema.ts';
import type { ExecutorEvent, Task, TaskReport } from './types.ts';
import { validateTurn } from './validate.ts';

const turn = (...tasks: Turn['tasks']): Turn => ({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' });
const SKULL = 'wither_skeleton_skull';

function answered() {
    const told = new Set<string>();
    const agreed = new Set<string>();
    return { agreed: (item: string) => agreed.has(item), offered: (item: string) => void told.add(item), speak: () => told.forEach(item => agreed.add(item)) };
}

test('a wither skeleton drops its skull one kill in forty, one more in a hundred for each level of looting', () => {
    const skeleton = knowledgeOf(data).mobs.wither_skeleton!;
    assert.equal(dropChance(skeleton, SKULL), 0.025);
    assert.equal(dropChance(skeleton, SKULL, 3), 0.055);
    // The kills it takes are what a hunt for it costs.
    const hunt = { op: 'hunt' as const, mob: 'wither_skeleton', item: SKULL, count: 3, weapon: null };
    const bare = slowPart([hunt], knowledgeOf(data));
    const looted = slowPart([hunt], knowledgeOf(data), 3);
    assert.ok(bare && looted && looted.minutes < bare.minutes, JSON.stringify({ bare, looted }));
});

test('skulls asked for in the overworld: fetched from a fortress of the Nether, and the player is asked about looting', () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1 };
    game.gearList.push({ item: 'diamond_sword', enchantments: ['sharpness'], levels: { sharpness: 3 }, wear: 0 });
    const refused = validateTurn(turn({ type: 'obtain', item: SKULL, count: 3 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!refused.ok);
    const said = refused.ok ? '' : refused.errors.join(' ');
    assert.match(said, /fortress in the Nether/);
    assert.match(said, /looting III/);
    assert.match(said, /"type":"enchant","item":"diamond_sword"/);
});

test('in sight of wither skeletons, the farm is long: the player says yes first, told what looting would save', () => {
    const game = new FakeGame();
    game.dimension = 'the_nether';
    game.mobs.add('wither_skeleton');
    game.inv = { diamond_sword: 1 };
    const searches = answered();
    const context = { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches };
    const asked = validateTurn(turn({ type: 'obtain', item: SKULL, count: 3 }), context);
    assert.ok(!asked.ok);
    assert.match(asked.ok ? '' : asked.errors.join(' '), /minutes of hunting wither skeletons.*no looting/);
    searches.speak();
    assert.ok(validateTurn(turn({ type: 'obtain', item: SKULL, count: 3 }), context).ok);
});

test('a blade that already has looting III: nothing to ask about it', () => {
    const game = new FakeGame();
    game.dimension = 'the_nether';
    game.mobs.add('wither_skeleton');
    game.inv = { diamond_sword: 1 };
    game.gearList.push({ item: 'diamond_sword', enchantments: ['looting'], levels: { looting: 3 }, wear: 0 });
    const asked = validateTurn(turn({ type: 'obtain', item: SKULL, count: 3 }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, searches: answered() });
    const said = asked.ok ? '' : asked.errors.join(' ');
    assert.match(said, /the most there is/);
    assert.doesNotMatch(said, /"type":"enchant"/);
});

test('looting V does not exist: nothing is promised, the player is asked whether III will do', () => {
    const game = new FakeGame();
    game.inv = { diamond_sword: 1, enchanting_table: 1, lapis_lazuli: 3 };
    for (const written of ['looting 5', 'looting_v', 'Looting V']) {
        const refused = validateTurn(turn({ type: 'enchant', item: 'diamond_sword', count: 1, enchantments: [written], level: null, spend: null }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
        assert.ok(!refused.ok, written);
        assert.match(refused.ok ? '' : refused.errors.join(' '), /no higher than III.*whether looting III/, written);
    }
    const book = validateTurn(turn({ type: 'combine', item: 'diamond_sword', with: 'enchanted_book', enchantments: ['looting 4'] }), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.match(book.ok ? '' : book.errors.join(' '), /no higher than III/);
});

test('in the Nether, a search for skulls goes far until wither skeletons are in sight, and hunts them', async () => {
    const game = new FakeGame();
    game.dimension = 'the_nether';
    game.inv = { iron_sword: 1 };
    game.hiddenMobs.set('wither_skeleton', 12);
    const reports: TaskReport[] = [];
    const engine = new Engine({
        data,
        world: game,
        skills: game,
        places: new Map(),
        rooms: { last: () => undefined, save: () => {} },
        containers: new FakeContainers(),
        emit: (event: ExecutorEvent) => void (event.type === 'task_finished' && reports.push(event.report)),
        persist: () => {},
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const search: Task = { type: 'search', items: [SKULL], count: 2 };
    await engine.submit('replace', [search]);
    await engine.settled();
    assert.deepEqual(reports.map(report => report.outcome), ['done'], JSON.stringify(reports));
    assert.equal(game.inv[SKULL], 2);
    assert.equal(game.hops, 12);
});

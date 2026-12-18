// Farming: what is ripe is harvested, what is growing is left alone and said so, what was
// never sown is said so too. Against the fake game for the engine and the turn, against a
// stub of the game for the rules.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { installHands, permitted, Refused } from './bricks/hands.ts';
import { CLEARING, enforceCaution } from './bricks/rules.ts';
import type { BrickBot } from './bricks/types.ts';
import { cropKind, cropNamed } from './crops.ts';
import { Engine } from './engine/engine.ts';
import { knowledgeOf } from './engine/knowledge.ts';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { describeReport, describeTask } from './progress.ts';
import { shapeCells } from './shapes.ts';
import type { Turn } from './schema.ts';
import type { ExecutorEvent, Task, TaskReport } from './types.ts';
import { validateTurn } from './validate.ts';

enforceCaution();

function setup(inventory: Record<string, number> = {}, visible: string[] = []) {
    const game = new FakeGame();
    game.inv = inventory;
    for (const kind of visible) game.visible.add(kind);
    const reports: TaskReport[] = [];
    const executor = new Engine({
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
    const run = async (...tasks: Task[]) => {
        await executor.submit('replace', tasks);
        await executor.settled();
        return reports.map(report => (report.outcome === 'done' ? 'done' : report.reason));
    };
    return { game, run, reports };
}

const obtain = (item: string, count = 1): Task => ({ type: 'obtain', items: [item], count });
const turn = (...tasks: Turn['tasks']): Turn => ({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' });
const field = (block: string): Turn['tasks'][number] => ({ type: 'build', shape: 'floor', block, width: 3, length: 3, height: null, at: null, direction: null, boxes: [] });

test('the table of crops: a kind names a plant and its stage, a word names a crop', () => {
    assert.deepEqual([cropKind('wheat:ripe')?.crop.gives, cropKind('wheat:ripe')?.stage], ['wheat', 'ripe']);
    assert.equal(cropKind('wheat'), null);
    assert.equal(cropKind('stone:ripe'), null);
    assert.deepEqual(['carrot', 'carrots', 'potatoes', 'wheat_seeds', 'beetroot'].map(word => cropNamed(word)?.block), ['carrots', 'carrots', 'potatoes', 'wheat', 'beetroots']);
});

test('ripe wheat in sight: it is harvested, and bread is made of it', async () => {
    const { game, run } = setup({ crafting_table: 1 }, ['wheat:ripe']);
    assert.deepEqual(await run(obtain('bread', 2)), ['done']);
    assert.equal(game.inv.bread, 2);
    assert.ok(game.calls.includes('mine wheat'), game.calls.join(', '));
    // Nobody went walking about for it.
    assert.equal(game.hops, 0);
});

test('a hay bale in sight is wheat: nine of it, and bread is made of it', async () => {
    const { game, run } = setup({ crafting_table: 1 }, ['hay_block']);
    assert.deepEqual(await run(obtain('bread', 3)), ['done']);
    assert.equal(game.inv.bread, 3);
    assert.ok(game.calls.includes('mine hay_block'), game.calls.join(', '));
    assert.equal(game.hops, 0);
});

test('what lies on the ground is picked up first: the wheat fallen there, though the rest of the field is still growing', async () => {
    const { game, run } = setup({}, ['wheat:growing']);
    game.lyingItems = { wheat: 3 };
    assert.deepEqual(await run(obtain('wheat', 3)), ['done']);
    assert.equal(game.inv.wheat, 3);
    assert.ok(game.calls.includes('gather wheat'), game.calls.join(', '));
    // Flowers fallen when the earth under them was dug: picked up rather than bone meal spent on more.
    const flowers = setup({ bone_meal: 4 }, ['grass_block']);
    flowers.game.lyingItems = { poppy: 2 };
    assert.deepEqual(await flowers.run(obtain('poppy', 2)), ['done']);
    assert.equal(flowers.game.inv.bone_meal, 4);
});

test('sown and still growing: nothing to do for now, and it is said as such', async () => {
    const { game, run, reports } = setup({}, ['wheat:growing']);
    assert.deepEqual(await run(obtain('wheat', 3), obtain('oak_log', 1)), ['not_ready']);
    assert.equal(game.hops, 0);
    assert.deepEqual(game.calls, []);
    const [report] = reports;
    assert.ok(report);
    assert.equal(
        describeReport(report, [obtain('oak_log', 1)]),
        'TASK WAITING: obtain 3 wheat. the wheat is sown and still growing; there is nothing I can do about it for now. Nothing went wrong: tell the player to ask again later. Left for later with it: obtain 1 oak_log.',
    );
});

test('never sown: said so, without wandering off to look for a field', async () => {
    const { game, run, reports } = setup();
    assert.deepEqual(await run(obtain('bread', 1)), ['not_sown']);
    assert.equal(game.hops, 0);
    assert.match(describeReport(reports[0]!, []), /^TASK BLOCKED: obtain 1 bread\. Reason: no wheat is growing around here; a field of it has to be sown first/);
});

test('what grows is not a way to anything else: food for a trip underground still comes from hunting', async () => {
    const { game, run } = setup({ stone_pickaxe: 1, crafting_table: 1, furnace: 1, coal: 4, stick: 4 }, ['iron_ore', 'stone']);
    game.mobs.add('cow');
    await run(obtain('iron_pickaxe', 1));
    assert.ok(!game.calls.includes('mine wheat'));
    assert.equal(game.inv.iron_pickaxe, 1);
});

test('asked too early, the model is told before it promises anything', () => {
    const check = (visible: string[], ...tasks: Turn['tasks']) => {
        const game = new FakeGame();
        game.inv = { wooden_hoe: 1, wheat_seeds: 9, water_bucket: 1, carrot: 9 };
        game.groundLevel = 64;
        for (const kind of visible) game.visible.add(kind);
        const validation = validateTurn(turn(...tasks), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
        return validation.ok ? validation.tasks.map(task => task.type) : validation.errors;
    };
    const bread: Turn['tasks'][number] = { type: 'obtain', item: 'bread', count: 1 };
    // Ripe: go.
    assert.deepEqual(check(['wheat:ripe'], bread), ['obtain']);
    // Growing: nothing to do for now.
    assert.deepEqual(check(['wheat:growing'], bread), [
        'Nothing to do for now for bread (it takes wheat): the wheat around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later.',
    ]);
    // Nothing sown: a field first.
    assert.match(check([], bread)[0] ?? '', /^No wheat is growing around here, so there is none to harvest for bread \(it takes wheat\)\. A field has to be sown first \(\{"type":"build","shape":"floor","block":"wheat",\.\.\.\}\)/);
    // The field and its harvest in the same breath: the field alone.
    assert.deepEqual(check([], field('wheat'), bread), ['The wheat sown in this turn needs time to grow: drop the task asking for bread (it takes wheat), keep the other tasks, and tell the player to ask for it later.']);
    // The field alone is fine, and so is one named after what it gives.
    assert.deepEqual(check([], field('wheat')), ['build']);
    assert.deepEqual(check([], field('carrot')), ['build']);
    assert.deepEqual(check([], field('sugar cane')), ['build']);
    assert.deepEqual(check([], field('nether_wart')), ['build']);
});

test('a first carrot is far to seek: said so, with where it comes from, and nobody wanders off unasked', async () => {
    const { game, run, reports } = setup();
    game.hidden.set('carrots:ripe', 3);
    assert.deepEqual(await run(obtain('carrot', 4)), ['scarce']);
    assert.equal(game.hops, 0);
    assert.equal(
        describeReport(reports[0]!, []),
        'TASK BLOCKED: obtain 4 carrot. Reason: getting carrot, which only comes from the fields of a village means a long search far from here, which I am not good at yet: it can take long and find nothing. The player has to say whether to go looking anyway.',
    );
});

test('a search that was agreed to goes far, and harvests what it finds', async () => {
    const { game, run } = setup();
    // Further than an ordinary look around ever goes.
    game.hidden.set('carrots:ripe', 20);
    assert.deepEqual(await run({ type: 'search', items: ['carrot'], count: 4 }), ['done']);
    assert.equal(game.hops, 20);
    assert.equal(game.inv.carrot, 4);
});

test('a search comes back empty-handed after a long while, not for ever', async () => {
    const { game, run } = setup();
    assert.deepEqual(await run({ type: 'search', items: ['carrot'], count: 4 }), ['not_found']);
    assert.equal(game.hops, 60);
});

test('with a carrot in the bags there is nothing to search for: it is sown', async () => {
    const { run } = setup({ carrot: 1 });
    assert.deepEqual(await run(obtain('carrot', 8)), ['not_sown']);
});

test('the same goes for a creature: a slime ball is far to seek, and found by a search', async () => {
    const asked = setup({ wooden_sword: 1 });
    asked.game.hiddenMobs.set('slime', 2);
    assert.deepEqual(await asked.run(obtain('slime_ball', 1)), ['scarce']);
    assert.equal(asked.game.hops, 0);

    const agreed = setup({ wooden_sword: 1 });
    agreed.game.hiddenMobs.set('slime', 15);
    assert.deepEqual(await agreed.run({ type: 'search', items: ['slime_ball'], count: 1 }), ['done']);
    assert.equal(agreed.game.inv.slime_ball, 1);
    // And something made of it says what is missing behind it.
    const made = setup({ wooden_sword: 1, crafting_table: 1 });
    assert.deepEqual(await made.run(obtain('slime_block', 1)), ['scarce']);
});

test('what lies where the bot cannot go is said to be out of reach, search or not', async () => {
    const { game, run, reports } = setup();
    assert.deepEqual(await run(obtain('nether_wart', 1)), ['beyond']);
    assert.equal(game.hops, 0);
    assert.match(describeReport(reports[0]!, []), /Reason: there is no way for me to get nether wart: it only comes from a fortress in the Nether, and I am in the overworld, not the Nether, and I only cross a portal when the player asks me to\./);
});

test('in the nether, what only the nether holds is a long search like any other, and what is of the overworld is out of reach', async () => {
    const { game, run, reports } = setup();
    game.dimension = 'the_nether';
    assert.deepEqual(await run(obtain('nether_wart', 1)), ['scarce']);
    assert.equal(game.hops, 0);
    assert.deepEqual(await run(obtain('carrot', 1)), ['scarce', 'beyond']);
    assert.match(describeReport(reports[1]!, []), /I am in the Nether, not the overworld/);
});

test('wild sugar cane is looked for by walking around, like anything found in the open', async () => {
    const { game, run } = setup();
    game.hidden.set('sugar_cane:ripe', 2);
    assert.deepEqual(await run(obtain('sugar_cane', 3)), ['done']);
    assert.equal(game.hops, 2);
    assert.equal(game.inv.sugar_cane, 3);
});

test('giving everything away keeps enough seed to sow again; asking for the seed by name gives it all', async () => {
    const all = setup({ wheat_seeds: 20, carrot: 5, cobblestone: 10 });
    all.game.player = { name: 'louis', distance: 2 };
    await all.run({ type: 'give', items: 'all', count: null, player: 'louis' });
    assert.deepEqual(all.game.inv, { wheat_seeds: 8, carrot: 5 });

    const named = setup({ wheat_seeds: 20 });
    named.game.player = { name: 'louis', distance: 2 };
    await named.run({ type: 'give', items: ['wheat_seeds'], count: null, player: 'louis' });
    assert.deepEqual(named.game.inv, {});
});

test('the turn: what is far to seek is said before anything is promised, and searched only once agreed', () => {
    const check = (...tasks: Turn['tasks']) => {
        const game = new FakeGame();
        const validation = validateTurn(turn(...tasks), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
        return validation.ok ? validation.tasks.map(task => task.type) : validation.errors;
    };
    assert.deepEqual(check({ type: 'obtain', item: 'carrot', count: 4 }), [
        'Getting carrot means a long search: carrot only comes from the fields of a village, and none is in sight. I am not good at long searches yet: it can take a long time and find nothing. Send no task. Tell the player so and ask whether to go looking anyway; only if they then say yes, send {"type":"search","item":"carrot","count":...}.',
    ]);
    assert.match(check({ type: 'obtain', item: 'slime_block', count: 1 })[0] ?? '', /^Getting slime_block \(it takes slime_ball\) means a long search: slime_ball only comes from a swamp at night/);
    assert.deepEqual(check({ type: 'search', item: 'carrot', count: 4 }), ['search']);
    assert.deepEqual(check({ type: 'search', item: 'slime_ball', count: null }), ['search']);
    // With the player in the loop: a search nobody agreed to is refused, and counts as telling them.
    const offers = new Map<string, number>();
    let playerTurn = 1;
    const asked = (...tasks: Turn['tasks']) => {
        const validation = validateTurn(turn(...tasks), {
            data,
            world: new FakeGame(),
            player: 'louis',
            knownPlaces: [],
            hasRoom: false,
            searches: { agreed: item => (offers.get(item) ?? Infinity) < playerTurn, offered: item => void (offers.has(item) || offers.set(item, playerTurn)) },
        });
        return validation.ok ? validation.tasks.map(task => task.type) : validation.errors;
    };
    assert.match(asked({ type: 'search', item: 'slime_ball', count: 1 })[0] ?? '', /^The player has not agreed to a search yet\. slime_ball only comes from a swamp at night/);
    // Answering again in the same turn does not make it agreed.
    assert.match(asked({ type: 'search', item: 'slime_ball', count: 1 })[0] ?? '', /^The player has not agreed/);
    // The player speaks again: now it is.
    playerTurn = 2;
    assert.deepEqual(asked({ type: 'search', item: 'slime_ball', count: 1 }), ['search']);
    // Agreeing to one search is not agreeing to another.
    assert.match(asked({ type: 'search', item: 'carrot', count: 1 })[0] ?? '', /^The player has not agreed/);
    // Not a way round an ordinary "obtain", nor round what cannot be reached.
    assert.deepEqual(check({ type: 'search', item: 'oak_log', count: 4 }), ['"search" is only for what is not found around here and takes a long search far away. For "oak_log", use {"type":"obtain","item":"oak_log",...}.']);
    assert.match(check({ type: 'search', item: 'nether_wart', count: 1 })[0] ?? '', /^There is no way to get nether_wart from here: nether_wart only comes from a fortress in the Nether/);
    // What only another dimension holds is not looked for in this one, nor is what is made of it. The End's is a quest (quests.ts).
    assert.match(check({ type: 'obtain', item: 'dragon_egg', count: 1 })[0] ?? '', /^Getting dragon_egg is a quest, not a gathering: dragon_egg comes from the ender_dragon/);
    assert.match(check({ type: 'obtain', item: 'comparator', count: 1 })[0] ?? '', /^There is no way to get comparator \(it takes quartz\) from here: quartz only comes from the Nether/);
    assert.match(check({ type: 'obtain', item: 'netherite_ingot', count: 1 })[0] ?? '', /\(it takes ancient_debris\) from here: ancient_debris only comes from the Nether, and I am in the overworld, not the Nether/);
    // A Nether ore gives gold nuggets too: those of this world are still made.
    assert.deepEqual(check({ type: 'obtain', item: 'gold_nugget', count: 1 }), ['obtain']);
    // What "obtain" would refuse as well is not sent there: the one refusal is obtain's (a dragon egg's quest).
    assert.match(check({ type: 'search', item: 'dragon_egg', count: 1 })[0] ?? '', /^Getting dragon_egg is a quest, not a gathering/);
    // What a villager sells, none of its trade in sight: who sells it is said.
    assert.match(check({ type: 'obtain', item: 'experience_bottle', count: 1 })[0] ?? '', /^I have no way to obtain "experience_bottle" here: a cleric villager sells it, for about 3 emeralds/);
    // A word of a longer name is that name before anything spelt alike.
    assert.match(check({ type: 'obtain', item: 'milk', count: 1 })[0] ?? '', /^"milk" is not an item\. Closest names: milk_bucket/);
    assert.match(check({ type: 'obtain', item: 'nether_wart', count: 1 })[0] ?? '', /^There is no way to get nether_wart from here: nether_wart only comes from a fortress in the Nether, and I am in the overworld, not the Nether, and I only cross a portal when the player asks me to\. Send no task/);
});

const plot = (block: string, width: number, length: number): Task => ({ type: 'build', shape: { kind: 'floor', width, length }, block, where: { kind: 'here' }, direction: 'north', cells: null });

test('the plan of a plantation of sugar cane: a channel every third column, a row on either side', () => {
    const cells = shapeCells({ kind: 'floor', width: 4, length: 9 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'sugar_cane', true);
    const at = (x: number, y: number, z: number) => cells.find(cell => cell.x === x && cell.y === y && cell.z === z);
    // Four wide, centred: x -1..2. The second column (x 0) is the channel.
    assert.equal(at(0, 63, -1)?.block, 'water');
    // Water runs eight blocks: the channel is only dug, until it needs more.
    assert.deepEqual([2, 3, 8].map(along => at(0, 63, -along)?.block), ['air', 'air', 'air']);
    assert.equal(at(0, 63, -9)?.block, 'water');
    assert.equal(at(0, 64, -1), undefined);
    // Cane on either side, on ground that may stay what it is.
    assert.equal(at(-1, 64, -1)?.block, 'sugar_cane');
    assert.equal(at(1, 64, -1)?.block, 'sugar_cane');
    assert.equal(at(2, 64, -1)?.block, 'sugar_cane');
    assert.equal(at(-1, 63, -1)?.block, 'dirt');
    assert.ok(at(-1, 63, -1)?.accept?.includes('sand') && at(-1, 63, -1)?.accept?.includes('grass_block'));
    assert.equal(cells.filter(cell => cell.block === 'sugar_cane').length, 27);
    // One column asked for: two are taken, there is no cane without water beside it.
    const narrow = shapeCells({ kind: 'floor', width: 1, length: 3 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'sugar_cane', true);
    assert.deepEqual([narrow.filter(cell => cell.block === 'sugar_cane').length, narrow.filter(cell => cell.block === 'water').length], [3, 1]);
});

test('a plantation of sugar cane: the channel is dug and filled, earth is brought in over rock, the cane is planted', async () => {
    // (A pickaxe to dig the channel in rock, and what the engine likes to have at hand to make a spare.)
    const { game, run } = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, dirt: 8, sugar_cane: 8, water_bucket: 1 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('sugar_cane', 3, 4)), ['done']);
    const placed = [...game.placed.values()];
    assert.equal(placed.filter(block => block === 'sugar_cane').length, 8);
    assert.equal(placed.filter(block => block === 'water').length, 1);
    assert.equal(placed.filter(block => block === 'dirt').length, 8);
    assert.equal(game.inv.sugar_cane, undefined);
    assert.equal(game.inv.bucket, 1);
    // The rest of the channel was dug out for the water to run down.
    assert.equal(game.blockAt({ x: 0, y: 63, z: -3 }), 'air');
});

test('a bed of nether wart: soul sand under every plant, no water', async () => {
    const { game, run } = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, soul_sand: 6, nether_wart: 6 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('nether_wart', 3, 2)), ['done']);
    const placed = [...game.placed.values()];
    assert.deepEqual([placed.filter(block => block === 'soul_sand').length, placed.filter(block => block === 'nether_wart').length, placed.filter(block => block === 'water').length], [6, 6, 0]);
});

test('no soul sand, no wart: both come from the Nether, and that is what is said', async () => {
    const short = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, nether_wart: 6 });
    short.game.groundLevel = 64;
    assert.deepEqual(await short.run(plot('nether_wart', 3, 2)), ['beyond']);
    assert.match(describeReport(short.reports[0]!, []), /there is no way for me to get soul sand: it only comes from the Nether/);
    assert.equal(short.game.hops, 0);
});

test('ripe sugar cane nearby is cut; with none planted and none growing wild, it is looked for on foot', async () => {
    const near = setup({}, ['sugar_cane:ripe']);
    assert.deepEqual(await near.run(obtain('sugar_cane', 4)), ['done']);
    assert.equal(near.game.hops, 0);
    // Planted but not grown yet: nothing to do for now.
    const young = setup({}, ['sugar_cane:growing']);
    assert.deepEqual(await young.run(obtain('paper', 3)), ['not_ready']);
});

// ---- the rules, against a stub of the game ----------------------------------------------

function farm(blocks: Record<string, { name: string; age?: number }>) {
    const calls: string[] = [];
    const map = new Map(Object.entries(blocks));
    const keyOf = (p: Vec3) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
    const blockAt = (p: Vec3) => {
        const found = map.get(keyOf(p)) ?? { name: 'air' };
        return { name: found.name, position: p.floored(), boundingBox: ['air', 'wheat', 'carrots'].includes(found.name) ? 'empty' : 'block', light: 15, skyLight: 15, getProperties: () => (found.age === undefined ? {} : { age: found.age }) };
    };
    const items: { name: string; count: number }[] = [];
    const bot = {
        interrupt_code: false,
        output: '',
        entity: { position: new Vec3(5.5, 64, 5.5), onGround: true },
        heldItem: null as { name: string } | null,
        registry: { blocksByName: {} },
        inventory: { items: () => items },
        blockAt,
        equip: async (stack: { name: string }) => {
            bot.heldItem = stack;
        },
        dig: async (block: { name: string; position: Vec3 }) => {
            calls.push(`dig ${block.name}`);
            map.set(keyOf(block.position), { name: 'air' });
        },
        placeBlock: async (against: { position: Vec3 }, face: Vec3) => {
            calls.push(`sow ${bot.heldItem?.name}`);
            map.set(keyOf(against.position.plus(face)), { name: bot.heldItem?.name === 'wheat_seeds' ? 'wheat' : 'carrots', age: 0 });
        },
        pathfinder: { setMovements() {} },
    };
    const typed = bot as unknown as BrickBot & typeof bot;
    installHands(typed);
    const dig = async (x: number, y: number, z: number): Promise<string | null> => {
        try {
            // From an arm's length away when it is further than that: the walk up to a block is not what these are about.
            const stood = typed.entity.position;
            if (Math.hypot(x + 0.5 - stood.x, z + 0.5 - stood.z) > 4) typed.entity.position = new Vec3(x - 1.5, stood.y, z + 0.5);
            try {
                await typed.dig(blockAt(new Vec3(x, y, z)) as never);
            } finally {
                typed.entity.position = stood;
            }
            return null;
        } catch (err) {
            assert.ok(err instanceof Refused, String(err));
            return err.message;
        }
    };
    return { bot: typed, calls, map, items, dig };
}

test('the foot of a sugar cane is left to grow back, and so is the stem of a pumpkin', async () => {
    const { dig, calls } = farm({ '0,63,0': { name: 'sand' }, '0,64,0': { name: 'sugar_cane' }, '0,65,0': { name: 'sugar_cane' }, '3,64,0': { name: 'pumpkin_stem' }, '4,64,0': { name: 'pumpkin' } });
    assert.equal(await dig(0, 64, 0), 'unripe: that is the foot of the sugar_cane, it grows back from it');
    assert.equal(await dig(3, 64, 0), 'unripe: that pumpkin_stem is what the fruit grows from');
    assert.equal(await dig(0, 65, 0), null);
    assert.equal(await dig(4, 64, 0), null);
    assert.deepEqual(calls, ['dig sugar_cane', 'dig pumpkin']);
});

test('a plant that is still growing is left to grow; a ripe one is harvested and sown again', async () => {
    const { dig, items, calls, map, bot } = farm({ '0,63,0': { name: 'farmland' }, '0,64,0': { name: 'wheat', age: 3 }, '1,63,0': { name: 'farmland' }, '1,64,0': { name: 'wheat', age: 7 } });
    items.push({ name: 'wheat_seeds', count: 2 });
    bot.heldItem = { name: 'iron_hoe' } as never;
    assert.equal(await dig(0, 64, 0), 'unripe: that wheat is still growing');
    assert.equal(await dig(1, 64, 0), null);
    assert.deepEqual(calls, ['dig wheat', 'sow wheat_seeds']);
    assert.deepEqual(map.get('1,64,0'), { name: 'wheat', age: 0 });
    // What was in hand is back in hand.
    assert.equal((bot.heldItem as { name: string } | null)?.name, 'iron_hoe');
});

test('no seed in the bags: the spot stays empty, and nothing fails', async () => {
    const { dig, calls } = farm({ '1,63,0': { name: 'farmland' }, '1,64,0': { name: 'carrots', age: 7 } });
    assert.equal(await dig(1, 64, 0), null);
    assert.deepEqual(calls, ['dig carrots']);
});

test('clearing the ground where something was asked for takes the plants with it, ripe or not, and sows nothing back', async () => {
    const { dig, items, calls, bot } = farm({ '0,63,0': { name: 'farmland' }, '0,64,0': { name: 'wheat', age: 3 } });
    items.push({ name: 'wheat_seeds', count: 2 });
    await permitted(bot, CLEARING, async () => {
        assert.equal(await dig(0, 64, 0), null);
    });
    assert.deepEqual(calls, ['dig wheat']);
});

test('tilled earth is walked on, never jumped or dropped on, and its water is no bridge', () => {
    const { bot } = farm({ '2,63,2': { name: 'farmland' }, '3,63,2': { name: 'dirt' }, '4,63,2': { name: 'water' }, '4,63,3': { name: 'farmland' } });
    type Neighbour = { x: number; y: number; z: number };
    const movements = {
        maxDropDown: 4,
        infiniteLiquidDropdownDistance: true,
        allowParkour: true,
        blocksToAvoid: new Set<number>(),
        blocksCantBreak: new Set<number>(),
        exclusionAreasStep: [] as ((block: { position: Vec3 }) => number)[],
        exclusionAreasPlace: [] as ((block: { position: Vec3 }) => number)[],
        // A jump up that would land on the tilled earth, and one that lands on the dirt.
        getMoveJumpUp: (_node: unknown, _dir: unknown, neighbors: Neighbour[]) => void neighbors.push({ x: 2, y: 64, z: 2 }, { x: 3, y: 64, z: 2 }),
    };
    bot.pathfinder.setMovements(movements as never);
    const once = movements.exclusionAreasStep.length;
    bot.pathfinder.setMovements(movements as never);
    // Added once, however often the rules of walking are handed over. The field's comes first (other rules add their own).
    assert.equal(movements.exclusionAreasStep.length, once);
    const cost = movements.exclusionAreasStep[0]!;
    // A little dearer than plain ground, so that a way round of the same length is taken, no more.
    assert.equal(cost({ position: new Vec3(2, 64, 2) }), 1);
    assert.equal(cost({ position: new Vec3(3, 64, 2) }), 0);
    // Nor is its water stepped into.
    assert.ok(cost({ position: new Vec3(4, 63, 2) }) >= 100);
    const landed: Neighbour[] = [];
    movements.getMoveJumpUp(null, null, landed);
    assert.deepEqual(landed, [{ x: 3, y: 64, z: 2 }]);
    // The water of a field is never filled in.
    // (Together with whatever else a block put there costs: the rules are not in a set order.)
    const placing = (position: Vec3) => movements.exclusionAreasPlace.reduce((sum, place) => sum + place({ position }), 0);
    assert.ok(placing(new Vec3(4, 63, 2)) >= 100);
    assert.equal(placing(new Vec3(3, 63, 2)), 0);
});

test('sowing a field: the grass its seeds come from is looked at', async () => {
    const { knowledgeOf } = await import('./engine/knowledge.ts');
    const { relevantKinds } = await import('./engine/perception.ts');
    const relevant = relevantKinds([{ kind: 'block', at: { x: 0, y: 64, z: 0 }, blocks: ['wheat'] }], knowledgeOf(data));
    assert.ok(relevant.blocks.includes('short_grass'), relevant.blocks.join(', '));
});

test('tilling earth that is not there: the earth it is made from is looked at, and the water of the field too', async () => {
    const { knowledgeOf } = await import('./engine/knowledge.ts');
    const { relevantKinds } = await import('./engine/perception.ts');
    const at = { x: 0, y: 63, z: 0 };
    const relevant = relevantKinds([{ kind: 'block', at, blocks: ['farmland'] }, { kind: 'block', at: { ...at, x: 1 }, blocks: ['water'] }], knowledgeOf(data));
    for (const block of ['grass_block', 'dirt', 'water']) assert.ok(relevant.blocks.includes(block), `${block} missing from ${relevant.blocks.join(', ')}`);
});

test('a field on rock: the earth around its water is down before the water, nothing being dug beside a liquid', async () => {
    const { game, run } = setup({ wheat_seeds: 8, dirt: 9, water_bucket: 1, iron_hoe: 1, iron_pickaxe: 1, stick: 4, crafting_table: 1 });
    game.groundLevel = 64;
    let around: string[] = [];
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        if (tool === 'water_bucket' && 'at' in target) {
            const { x, y, z } = target.at;
            around = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => game.placed.get(`${x + dx!},${y + 1},${z + dz!}`) ?? 'rock');
        }
        return pour(tool, target);
    };
    assert.deepEqual(await run(plot('wheat', 3, 3)), ['done']);
    assert.deepEqual(around, ['dirt', 'dirt', 'dirt', 'dirt']);
});

test('the hole for the water of a field is open to the sky before the water is poured into it', async () => {
    const { game, run } = setup({ wheat_seeds: 8, dirt: 9, water_bucket: 1, iron_hoe: 1, iron_pickaxe: 1, stick: 4, crafting_table: 1 });
    // Rock up to the plants' level: over the water, where nothing is sown, a block stays unless it is dug.
    game.groundLevel = 65;
    let covered: boolean | null = null;
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        if (tool === 'water_bucket' && 'at' in target) covered = !game.dug.has(`${target.at.x},${target.at.y + 2},${target.at.z}`);
        return pour(tool, target);
    };
    assert.deepEqual(await run(plot('wheat', 3, 3)), ['done']);
    assert.equal(covered, false);
});

test('nor is the water of a field poured down a shaft: the plants\' level around the hole is cleared first', async () => {
    const { game, run } = setup({ wheat_seeds: 8, dirt: 9, water_bucket: 1, iron_hoe: 1, iron_pickaxe: 1, stick: 4, crafting_table: 1 });
    game.groundLevel = 66;
    let rims: boolean[] = [];
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        if (tool === 'water_bucket' && 'at' in target) {
            const { x, y, z } = target.at;
            rims = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => game.dug.has(`${x + dx!},${y + 2},${z + dz!}`));
        }
        return pour(tool, target);
    };
    assert.deepEqual(await run(plot('wheat', 3, 3)), ['done']);
    assert.deepEqual(rims, [true, true, true, true]);
});

// ---- stems: the fruit grows beside the plant, as a block of its own ----------------------

test('melons and pumpkins are grown under their plural name; the fruit alone stays a block to build with', () => {
    assert.deepEqual(['melons', 'melon_seeds', 'melon_slice', 'pumpkins', 'Pumpkin Seeds'].map(word => cropNamed(word)?.block), ['melon_stem', 'melon_stem', 'melon_stem', 'pumpkin_stem', 'pumpkin_stem']);
    assert.deepEqual(['melon', 'pumpkin'].map(word => cropNamed(word)), [undefined, undefined]);
});

test('no word at all names no crop', () => {
    assert.deepEqual(['', '   '].map(word => cropNamed(word)), [undefined, undefined]);
});

test('the plan of a field of pumpkins: a row of stems, a bare row for the fruit, water in the middle', () => {
    const cells = shapeCells({ kind: 'floor', width: 5, length: 3 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'pumpkin_stem', true);
    const at = (x: number, y: number, z: number) => cells.find(cell => cell.x === x && cell.y === y && cell.z === z);
    // Five wide, centred: x -2..2. Stems on x -2, 0 and 2, the water in place of the middle one.
    assert.deepEqual([-2, 0, 2].map(x => at(x, 64, -1)?.block), ['pumpkin_stem', 'pumpkin_stem', 'pumpkin_stem']);
    assert.equal(at(0, 63, -2)?.block, 'water');
    assert.equal(cells.filter(cell => cell.block === 'pumpkin_stem').length, 8);
    assert.equal(cells.filter(cell => cell.block === 'farmland').length, 8);
    // Between them, ground that may stay what it is, and nothing standing on it but a fruit.
    assert.equal(at(-1, 63, -1)?.block, 'dirt');
    assert.ok(at(-1, 63, -1)?.accept?.includes('grass_block'));
    assert.deepEqual(at(-1, 64, -1)?.accept, ['air', 'pumpkin']);
});

test('a field of melons is tilled, watered and sown, every other row left bare', async () => {
    const { game, run } = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, dirt: 14, wooden_hoe: 1, melon_seeds: 8, water_bucket: 1 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('melon_stem', 5, 3)), ['done']);
    const placed = [...game.placed.values()];
    assert.deepEqual([placed.filter(block => block === 'melon_stem').length, placed.filter(block => block === 'water').length], [8, 1]);
    assert.equal(game.inv.melon_seeds, undefined);
});

test('a melon in sight is taken like any block; stems without fruit are waited for; with neither, melons are far to seek', async () => {
    const near = setup({}, ['melon']);
    assert.deepEqual(await near.run(obtain('melon_slice', 1)), ['done']);
    assert.ok(near.game.calls.includes('mine melon_slice'), near.game.calls.join(', '));
    const young = setup({}, ['melon_stem:growing']);
    assert.deepEqual(await young.run(obtain('melon_slice', 1)), ['not_ready']);
    assert.equal(young.game.hops, 0);
    const none = setup();
    assert.deepEqual(await none.run(obtain('melon_slice', 1)), ['scarce']);
    assert.equal(none.game.hops, 0);
});

test('pumpkins lie about in the open: looked for on foot, unless stems are growing right here', async () => {
    const wild = setup();
    wild.game.hidden.set('pumpkin', 2);
    assert.deepEqual(await wild.run(obtain('pumpkin', 1)), ['done']);
    assert.ok(wild.game.hops > 0);
    const young = setup({}, ['pumpkin_stem:growing']);
    assert.deepEqual(await young.run(obtain('pumpkin', 1)), ['not_ready']);
    assert.equal(young.game.hops, 0);
});

test('the turn: a field of melons is accepted, and its harvest asked too early is told to wait', () => {
    const game = new FakeGame();
    game.inv = { wooden_hoe: 1, melon_seeds: 9, water_bucket: 1 };
    game.groundLevel = 64;
    const check = (...tasks: Turn['tasks']) => {
        const validation = validateTurn(turn(...tasks), { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
        return validation.ok ? validation.tasks.map(task => task.type) : validation.errors;
    };
    assert.deepEqual(check(field('melons')), ['build']);
    assert.deepEqual(check(field('melons'), { type: 'obtain', item: 'melon_slice', count: 1 }), [
        'The melon sown in this turn needs time to grow: drop the task asking for melon_slice (it takes melon), keep the other tasks, and tell the player to ask for it later.',
    ]);
    // Pumpkins also lie about in the open, but nobody is sent looking for them while some are growing right here.
    game.visible.add('pumpkin_stem:growing');
    assert.deepEqual(check({ type: 'obtain', item: 'pumpkin', count: 2 }), [
        'Nothing to do for now for pumpkin: the pumpkin around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later.',
    ]);
});

// ---- cocoa: it hangs on the side of a jungle log ------------------------------------------

test('the plan of a cocoa plantation: a post of jungle log two blocks tall, a pod on each of its sides', () => {
    const cells = shapeCells({ kind: 'floor', width: 3, length: 3 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'cocoa', true);
    const at = (x: number, y: number, z: number) => cells.find(cell => cell.x === x && cell.y === y && cell.z === z);
    // Three wide, centred: x -1..1, z -1..-3. The post stands in the middle.
    assert.deepEqual([at(0, 64, -2)?.block, at(0, 65, -2)?.block], ['jungle_log', 'jungle_log']);
    assert.ok(at(0, 64, -2)?.accept?.includes('stripped_jungle_log'));
    assert.deepEqual([at(-1, 64, -2), at(1, 65, -2), at(0, 64, -1), at(0, 65, -3)].map(cell => cell?.block), ['cocoa', 'cocoa', 'cocoa', 'cocoa']);
    assert.equal(cells.filter(cell => cell.block === 'cocoa').length, 8);
    // The corners stay free to walk round it.
    assert.equal(at(-1, 64, -1), undefined);
});

test('a cocoa plantation: the post goes up first, then the beans against it', async () => {
    const { game, run } = setup({ jungle_log: 2, cocoa_beans: 8 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('cocoa', 3, 3)), ['done']);
    const placed = [...game.placed.values()];
    assert.deepEqual([placed.filter(block => block === 'jungle_log').length, placed.filter(block => block === 'cocoa').length], [2, 8]);
    // No pod was asked for before the log it hangs on.
    assert.ok(placed.indexOf('jungle_log') < placed.indexOf('cocoa'), placed.join(', '));
    assert.equal(game.inv.cocoa_beans, undefined);
});

test('ripe cocoa is harvested; with beans in the bags and none growing, a plantation is what is missing', async () => {
    const ripe = setup({}, ['cocoa:ripe']);
    assert.deepEqual(await ripe.run(obtain('cocoa_beans', 2)), ['done']);
    const young = setup({}, ['cocoa:growing']);
    assert.deepEqual(await young.run(obtain('cocoa_beans', 2)), ['not_ready']);
});

// ---- bamboo, cactus, sweet berries: lines of the table --------------------------------------

test('a cactus stands alone: a field of it is a checkerboard on sand', () => {
    const cells = shapeCells({ kind: 'floor', width: 3, length: 3 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'cactus', true);
    const cacti = cells.filter(cell => cell.block === 'cactus');
    assert.equal(cacti.length, 5);
    // No two side by side.
    assert.ok(cacti.every(a => !cacti.some(b => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1)));
    assert.equal(cells.filter(cell => cell.block === 'sand').length, 5);
});

test('bamboo is planted as a shoot, and a shoot in the cell is as good as the plant', async () => {
    const cells = shapeCells({ kind: 'floor', width: 2, length: 2 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'bamboo', true);
    assert.deepEqual(cells.find(cell => cell.block === 'bamboo')?.accept, ['bamboo', 'bamboo_sapling']);
    const { game, run } = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, dirt: 4, bamboo: 4 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('bamboo', 2, 2)), ['done']);
    assert.equal([...game.placed.values()].filter(block => block === 'bamboo').length, 4);
});

test('fields of cactus and of sweet berries are laid out and sown; what is ripe is taken, what is growing waited for', async () => {
    const sand = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, sand: 5, cactus: 5 });
    sand.game.groundLevel = 64;
    assert.deepEqual(await sand.run(plot('cactus', 3, 3)), ['done']);
    const bushes = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, dirt: 4, sweet_berries: 4 });
    bushes.game.groundLevel = 64;
    assert.deepEqual(await bushes.run(plot('sweet_berry_bush', 2, 2)), ['done']);
    assert.equal(cropNamed('sweet berries')?.block, 'sweet_berry_bush');
    for (const [kind, item] of [['cactus', 'cactus'], ['bamboo', 'bamboo'], ['sweet_berry_bush', 'sweet_berries']] as const) {
        const ripe = setup({}, [`${kind}:ripe`]);
        assert.deepEqual(await ripe.run(obtain(item, 2)), ['done'], kind);
        const young = setup({}, [`${kind}:growing`]);
        assert.deepEqual(await young.run(obtain(item, 2)), ['not_ready'], kind);
        assert.equal(young.game.hops, 0, kind);
    }
});

// ---- trees: a sapling is planted, the tree it becomes is felled like any other ---------------

test('a plantation of saplings: one every third cell each way, on earth; "sapling" names any of them', async () => {
    const cells = shapeCells({ kind: 'floor', width: 7, length: 4 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'birch_sapling', true);
    assert.equal(cells.filter(cell => cell.block === 'birch_sapling').length, 6);
    assert.equal(cells.filter(cell => cell.block === 'dirt').length, 6);
    const { game, run } = setup({ stone_pickaxe: 1, stick: 2, crafting_table: 1, dirt: 6, birch_sapling: 6 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('birch_sapling', 7, 4)), ['done']);
    assert.equal([...game.placed.values()].filter(block => block === 'birch_sapling').length, 6);
    // A log is still a log: naming it plants nothing.
    assert.equal(cropNamed('oak_log'), undefined);
    assert.equal(cropNamed('oak sapling')?.block, 'oak_sapling');
});

test('a sapling is left to grow, and a log cut is just a log cut: the foot is sown back by whoever fells the whole tree', async () => {
    const { dig, calls, items } = farm({ '0,63,0': { name: 'dirt' }, '0,64,0': { name: 'oak_log' }, '0,65,0': { name: 'oak_log' }, '6,63,0': { name: 'dirt' }, '6,64,0': { name: 'oak_sapling' } });
    items.push({ name: 'oak_sapling', count: 2 });
    assert.equal(await dig(6, 64, 0), 'unripe: that oak_sapling is still growing');
    assert.equal(await dig(0, 64, 0), null);
    assert.deepEqual(calls, ['dig oak_log']);
});

test('the tree a log belongs to: every log that touches it, corners included, of the same wood; a giant is nobody\'s to finish', async () => {
    const { treeFrom } = await import('./compositions/mine.ts');
    const blocks = new Map<string, string>();
    // A trunk four high, a branch off its top corner, and a birch right beside it.
    for (let y = 64; y <= 67; y++) blocks.set(`0,${y},0`, 'acacia_log');
    blocks.set('1,68,1', 'acacia_log');
    blocks.set('1,64,0', 'birch_log');
    const nameAt = (x: number, y: number, z: number) => blocks.get(`${x},${y},${z}`) ?? null;
    assert.equal(treeFrom(nameAt, { x: 0, y: 65, z: 0 })?.length, 5);
    assert.equal(treeFrom(nameAt, { x: 1, y: 64, z: 0 })?.length, 1);
    assert.equal(treeFrom(nameAt, { x: 0, y: 65, z: 0 }, 3), null);
});

test('a dark oak only grows from four saplings: a plantation of whole squares, and a foot of four sown back or not at all', async () => {
    const frame = { origin: { x: 0, y: 64, z: 0 }, facing: 'north' } as const;
    const saplings = (width: number, length: number) => shapeCells({ kind: 'floor', width, length }, frame, 'dark_oak_sapling', true).filter(cell => cell.block === 'dark_oak_sapling');
    // Two squares side by side with three cells between them; the eighth column would start a third one and cannot finish it.
    assert.equal(saplings(8, 2).length, 8);
    assert.equal(saplings(7, 3).length, 8);
    assert.equal(saplings(1, 5).length, 0);
    const { feetOf } = await import('./compositions/mine.ts');
    const blocks = new Map<string, string>();
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        blocks.set(`${x},63,${z}`, 'dirt');
        for (let y = 64; y <= 66; y++) blocks.set(`${x},${y},${z}`, 'dark_oak_log');
    }
    const nameAt = (x: number, y: number, z: number) => blocks.get(`${x},${y},${z}`) ?? null;
    const logs = [...blocks].filter(([, name]) => name === 'dark_oak_log').map(([key]) => { const [x, y, z] = key.split(',').map(Number); return { x: x!, y: y!, z: z! }; });
    const [dark, oak] = [cropNamed('dark_oak_sapling')!, cropNamed('oak_sapling')!];
    assert.deepEqual(feetOf(logs, dark, nameAt).map(foot => foot.y), [64, 64, 64, 64]);
    // The same trunk as a plain tree takes one sapling; with a corner over rock, the square is not whole.
    assert.equal(feetOf(logs, oak, nameAt).length, 1);
    blocks.set('1,63,1', 'stone');
    assert.deepEqual(feetOf(logs, dark, nameAt), []);
});

test('trees felled to be sown back: trees are counted, each one sown back from the leaves before the next', async () => {
    const plain = setup({}, ['oak_log']);
    assert.deepEqual(await plain.run(obtain('oak_log', 2)), ['done']);
    assert.equal(plain.game.placed.size, 0);
    const sown = setup({}, ['oak_log', 'oak_leaves']);
    sown.game.groundLevel = 64;
    sown.game.placed.set('3,63,3', 'dirt');
    assert.deepEqual(await sown.run({ type: 'obtain', items: ['oak_log'], count: 2, trees: 2 }), ['done']);
    // The tree, then its sapling out of the leaves and back at its foot, and only then the next tree.
    assert.deepEqual(sown.game.calls, ['mine oak_log', 'mine oak_sapling', 'build', 'mine oak_log']);
    assert.equal(sown.game.blockAt(sown.game.stump), 'oak_sapling');
    // Two trees, whatever logs they gave: five each here, where a count of logs would have stopped at one tree.
    assert.equal(sown.game.inv.oak_log, 10);
    assert.deepEqual(sown.reports.map(report => [describeTask(report.task), 'stumps' in report.task]), [['fell 2 trees and sow them back', false]]);
    const { inCrown } = await import('./compositions/mine.ts');
    const trunk = [0, 1, 2, 3].map(up => ({ x: 0, y: 64 + up, z: 0 }));
    assert.deepEqual([inCrown({ x: 2, y: 69, z: -3 }, trunk), inCrown({ x: 4, y: 66, z: 0 }, trunk)], [true, false]);
});

test('a sapling is looked for in the leaves of its tree', async () => {
    const { game, run } = setup({}, ['oak_leaves']);
    assert.deepEqual(await run(obtain('oak_sapling', 1)), ['done']);
    assert.ok(game.calls.includes('mine oak_sapling'), game.calls.join(', '));
});

// ---- mushrooms: out of the light, taken as they are -----------------------------------------

test('mushrooms are planted with gaps, on the ground as it is; in daylight it is said to be too bright', async () => {
    const cells = shapeCells({ kind: 'floor', width: 5, length: 5 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'brown_mushroom', true);
    assert.deepEqual([cells.length, cells.every(cell => cell.block === 'brown_mushroom')], [4, true]);
    // The fake game is dark until told otherwise: a cave.
    const cave = setup({ brown_mushroom: 4 });
    cave.game.groundLevel = 64;
    assert.deepEqual(await cave.run(plot('brown_mushroom', 5, 5)), ['done']);
    assert.equal([...cave.game.placed.values()].filter(block => block === 'brown_mushroom').length, 4);
    const day = setup({ brown_mushroom: 4 });
    day.game.groundLevel = 64;
    day.game.ambient = 15;
    assert.deepEqual(await day.run(plot('brown_mushroom', 5, 5)), ['too_bright']);
    assert.match(describeReport(day.reports[0]!, []), /too bright here: mushrooms only hold in the dark/);
    assert.equal(day.game.placed.size, 0);
});

test('a mushroom in sight is picked; none around, they are looked for on foot', async () => {
    const near = setup({}, ['red_mushroom:ripe']);
    assert.deepEqual(await near.run(obtain('red_mushroom', 2)), ['done']);
    const far = setup();
    far.game.hidden.set('red_mushroom:ripe', 2);
    assert.deepEqual(await far.run(obtain('red_mushroom', 1)), ['done']);
    assert.ok(far.game.hops > 0);
});

// ---- glow berries: a vine under a beam, picked by hand ---------------------------------------

test('a trellis of glow berries: a post, a beam two blocks up, a vine under each block of it', async () => {
    const cells = shapeCells({ kind: 'floor', width: 3, length: 4 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'cave_vines', true);
    const at = (x: number, y: number, z: number) => cells.find(cell => cell.x === x && cell.y === y && cell.z === z);
    // Three wide, centred: the beam runs down the middle column, z -1..-4, at y 66.
    assert.deepEqual([at(0, 64, -1)?.block, at(0, 65, -1)?.block, at(0, 66, -1)?.block, at(0, 66, -4)?.block], ['cobblestone', 'cobblestone', 'cobblestone', 'cobblestone']);
    assert.deepEqual([at(0, 65, -2)?.block, at(0, 65, -4)?.block], ['cave_vines', 'cave_vines']);
    assert.deepEqual(at(0, 65, -2)?.accept, ['cave_vines', 'cave_vines_plant']);
    assert.equal(cells.filter(cell => cell.block === 'cave_vines').length, 3);
    assert.equal(cropNamed('glow berries')?.block, 'cave_vines');
    const { game, run } = setup({ cobblestone: 6, glow_berries: 3 });
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('cave_vines', 3, 4)), ['done']);
    const placed = [...game.placed.values()];
    assert.deepEqual([placed.filter(block => block === 'cobblestone').length, placed.filter(block => block === 'cave_vines').length], [6, 3]);
    // The beam was up before anything was hung under it.
    assert.ok(placed.lastIndexOf('cobblestone') < placed.lastIndexOf('cave_vines') && placed.indexOf('cobblestone') < placed.indexOf('cave_vines'), placed.join(', '));
});

test('a vine bearing berries is picked; one that bears none yet is waited for; none planted, they are far to seek', async () => {
    const ripe = setup({}, ['cave_vines:ripe']);
    assert.deepEqual(await ripe.run(obtain('glow_berries', 2)), ['done']);
    const young = setup({}, ['cave_vines:growing']);
    assert.deepEqual(await young.run(obtain('glow_berries', 2)), ['not_ready']);
    const none = setup();
    assert.deepEqual(await none.run(obtain('glow_berries', 2)), ['scarce']);
});

// ---- the crops of the sea, the Nether, the End and the sniffer ---------------------------------

test('the newer crops by name: a torchflower only names its crop in the plural, like a pumpkin', () => {
    assert.deepEqual(
        ['kelp', 'weeping vines', 'twisting_vines', 'crimson_fungus', 'chorus_flower', 'pitcher_plants', 'pitcher_pod', 'torchflowers', 'torchflower_seeds'].map(word => cropNamed(word)?.block),
        ['kelp', 'weeping_vines', 'twisting_vines', 'crimson_fungus', 'chorus_flower', 'pitcher_crop', 'pitcher_crop', 'torchflower_crop', 'torchflower_crop'],
    );
    assert.equal(cropNamed('torchflower'), undefined);
});

test('what a sniffer\'s seeds grow into gives no seed back; a chorus tree gives its flowers back, a huge fungus nothing', () => {
    const know = knowledgeOf(data);
    const from = (block: string) => know.drops.filter(drop => drop.block === block).map(drop => drop.item);
    assert.deepEqual(from('pitcher_crop:ripe'), ['pitcher_plant']);
    assert.deepEqual([from('torchflower_crop:ripe'), from('torchflower_crop')], [[], []]);
    assert.ok(from('chorus_plant').includes('chorus_flower') && from('chorus_plant').includes('chorus_fruit'), from('chorus_plant').join());
    assert.ok(!know.drops.some(drop => drop.item === 'crimson_fungus' && drop.block !== 'crimson_fungus:ripe'), 'a fungus only comes from a fungus');
    assert.deepEqual(know.sownBack.crimson_stem, { seed: 'crimson_fungus', count: 1 });
});

test('a stack is cut above its foot, whichever way it grows: kelp up from the sea floor, weeping vines down from the ceiling', async () => {
    const { dig, calls } = farm({
        '0,62,0': { name: 'sand' },
        '0,63,0': { name: 'kelp_plant' },
        '0,64,0': { name: 'kelp' },
        '3,66,0': { name: 'netherrack' },
        '3,65,0': { name: 'weeping_vines_plant' },
        '3,64,0': { name: 'weeping_vines' },
    });
    assert.equal(await dig(0, 63, 0), 'unripe: that is the foot of the kelp, it grows back from it');
    assert.equal(await dig(3, 65, 0), 'unripe: that is the foot of the weeping_vines, it grows back from it');
    assert.equal(await dig(0, 64, 0), null);
    assert.equal(await dig(3, 64, 0), null);
    assert.deepEqual(calls, ['dig kelp', 'dig weeping_vines']);
});

test('kelp is cut where it grows; none in sight, it lies at the bottom of the sea, far to seek', async () => {
    const near = setup({}, ['kelp:ripe']);
    assert.deepEqual(await near.run(obtain('kelp', 3)), ['done']);
    const none = setup();
    assert.deepEqual(await none.run(obtain('kelp', 3)), ['scarce']);
});

test('weeping vines hang under a beam, as glow berries do', () => {
    const cells = shapeCells({ kind: 'floor', width: 3, length: 4 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'weeping_vines', true);
    assert.deepEqual(cells.find(cell => cell.x === 0 && cell.y === 66 && cell.z === -2)?.block, 'netherrack');
    assert.deepEqual(cells.find(cell => cell.x === 0 && cell.y === 65 && cell.z === -2)?.accept, ['weeping_vines', 'weeping_vines_plant']);
});

test('bone meal: a fungus in sight grows into a huge one for its stems, and nylium sprouts the fungus', async () => {
    const stems = setup({ bone_meal: 2 }, ['crimson_fungus:ripe']);
    assert.deepEqual(await stems.run(obtain('crimson_stem', 4)), ['done']);
    assert.equal(stems.game.inv.bone_meal, 1);
    const fungi = setup({ bone_meal: 2 }, ['warped_nylium']);
    assert.deepEqual(await fungi.run(obtain('warped_fungus', 1)), ['done']);
});

// ---- a pond of kelp; bone meal on grass and on moss ---------------------------------------------

test('the plan of a pond of kelp: a basin two deep, kelp on its bottom, water over it', () => {
    const cells = shapeCells({ kind: 'floor', width: 3, length: 3 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, 'kelp', true);
    assert.equal(cells.filter(cell => cell.y === 62 && cell.block === 'kelp').length, 9);
    assert.equal(cells.filter(cell => cell.y === 63 && cell.block === 'water').length, 9);
    assert.deepEqual(cells.find(cell => cell.block === 'water')?.accept, ['water', 'kelp', 'kelp_plant']);
    // Its sides, at both levels, firm: on a slope the downhill side is filled in, or the water would run out.
    const rim = cells.filter(cell => cell.y >= 62 && cell.block !== 'kelp' && cell.block !== 'water');
    assert.equal(rim.length, 2 * 16);
    assert.ok(rim.every(cell => cell.accept?.includes('stone') && !cell.accept.includes('air') && !cell.accept.includes('water')));
    // A firm floor under the kelp: a pond dug into the ice of a frozen lake would have water under it.
    const floor = cells.filter(cell => cell.y === 61);
    assert.equal(floor.length, 9);
    assert.ok(floor.every(cell => cell.accept?.includes('stone') && cell.accept.includes('sand') && !cell.accept.includes('ice') && !cell.accept.includes('water')));
});

test('a pond of kelp dug in rock: dug out whole before any water, kelp sown in water, the water over it last', async () => {
    const { game, run } = setup({ kelp: 9, water_bucket: 1, iron_pickaxe: 1, stick: 4, crafting_table: 1 }, ['water']);
    game.groundLevel = 64;
    const pit = (x: number, y: number, z: number) => y >= 62 && y <= 63 && Math.abs(x) <= 1 && z <= -1 && z >= -3;
    const rockLeft: number[] = [];
    const order: string[] = [];
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        if (tool === 'water_bucket' && 'at' in target) {
            const { x, y, z } = target.at;
            const cells = [62, 63].flatMap(level => [-1, 0, 1].flatMap(dx => [-1, -2, -3].map(dz => ({ x: dx, y: level, z: dz }))));
            rockLeft.push(cells.filter(cell => pit(cell.x, cell.y, cell.z) && game.blockAt(cell) === 'stone').length);
            order.push(`water ${y + 1} over ${game.blockAt({ x, y, z })}`);
        }
        return pour(tool, target);
    };
    assert.deepEqual(await run(plot('kelp', 3, 3)), ['done']);
    assert.ok(rockLeft.every(left => left === 0), rockLeft.join());
    const placed = [...game.placed.entries()];
    assert.equal(placed.filter(([cell, block]) => block === 'kelp' && cell.split(',')[1] === '62').length, 9);
    // Each water of the top is poured onto its kelp.
    assert.ok(order.filter(line => line.startsWith('water 63')).every(line => line.endsWith('over kelp')), order.join('; '));
});

test('a pond with kelp in sight: the water over the kelp is poured, no kelp gathered for it', async () => {
    const { game, run } = setup({ kelp: 9, water_bucket: 1, iron_pickaxe: 1, stick: 4, crafting_table: 1 }, ['water', 'kelp:ripe']);
    game.groundLevel = 64;
    assert.deepEqual(await run(plot('kelp', 3, 3)), ['done']);
    assert.ok(!game.calls.some(call => call.startsWith('mine')), game.calls.filter(call => call.startsWith('mine')).join());
});

test('a wide pond: poured at a few cells, the rest waits for two sources beside it, the surface from its corners', async () => {
    const { game, run } = setup({ kelp: 49, water_bucket: 1, iron_pickaxe: 1, stick: 4, crafting_table: 1 }, ['water']);
    game.groundLevel = 64;
    const poured: string[] = [];
    // On the bottom: how many of its neighbours already had their kelp when a cell was poured.
    const bottom: number[] = [];
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        if (tool === 'water_bucket' && 'at' in target && target.at.y === 62) poured.push(`${target.at.x},${target.at.z}`);
        if (tool === 'water_bucket' && 'at' in target && target.at.y === 61) {
            const { x, z } = target.at;
            bottom.push([[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx = 0, dz = 0]) => game.placed.get(`${x + dx},62,${z + dz}`) === 'kelp').length);
        }
        return pour(tool, target);
    };
    assert.deepEqual(await run(plot('kelp', 7, 7)), ['done']);
    // The bottom too fills by itself but for one diagonal: seven cells poured with nothing beside them, the rest after two.
    assert.equal(bottom.length, 49);
    assert.ok(bottom.filter(beside => beside < 2).length <= 7, bottom.join());
    assert.equal(poured.length, 49);
    const xs = poured.map(cell => Number(cell.split(',')[0]));
    const zs = poured.map(cell => Number(cell.split(',')[1]));
    const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const midX = (minX + maxX) / 2;
    const midZ = (minZ + maxZ) / 2;
    // The middle of each side and of the middle row: out of reach from every rim, two sources beside them first.
    for (const [x, z] of [[midX, minZ], [midX, maxZ], [minX, midZ], [maxX, midZ], [midX, midZ]] as const) {
        const index = poured.indexOf(`${x},${z}`);
        const before = new Set(poured.slice(0, index));
        const beside = [`${x + 1},${z}`, `${x - 1},${z}`, `${x},${z + 1}`, `${x},${z - 1}`].filter(side => before.has(side));
        assert.ok(beside.length >= 2, `${x},${z} poured with ${beside.length} source beside it`);
    }
});

test('a pond on a slope: the side that is missing is filled in before the water of its level', async () => {
    const { game, run } = setup({ kelp: 9, water_bucket: 1, iron_pickaxe: 1, dirt: 8, stick: 4, crafting_table: 1 }, ['water']);
    game.groundLevel = 64;
    // Downhill: the ground beside the basin is open at the level of its water.
    game.dug.add('2,63,-2');
    let filled = -1;
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        // The water of the surface, on the level of the gap: emptied against the kelp's cell under it.
        if (tool === 'water_bucket' && 'at' in target && target.at.y === 62 && filled < 0) filled = game.placed.get('2,63,-2') === 'dirt' ? 1 : 0;
        return pour(tool, target);
    };
    assert.deepEqual(await run(plot('kelp', 3, 3)), ['done']);
    assert.equal(game.placed.get('2,63,-2'), 'dirt');
    assert.equal(filled, 1, 'the side was still open when the water of its level was poured');
});

test('a pond against a river: the side in the water is filled in before the basin beside it is dug', async () => {
    const { game, run } = setup({ kelp: 9, water_bucket: 1, iron_pickaxe: 1, dirt: 8, stick: 4, crafting_table: 1 }, ['water']);
    game.groundLevel = 64;
    game.placed.set('2,62,-2', 'water');
    const order: string[] = [];
    const build = game.build.bind(game);
    game.build = cells => {
        for (const cell of cells) if ((cell.x === 2 || cell.x === 1) && cell.y === 62 && cell.z === -2) order.push(`${cell.block}@${cell.x}`);
        return build(cells);
    };
    assert.deepEqual(await run(plot('kelp', 3, 3)), ['done']);
    assert.equal(game.placed.get('2,62,-2'), 'dirt');
    assert.ok(order.indexOf('dirt@2') >= 0 && order.indexOf('dirt@2') < order.indexOf('air@1'), order.join());
});

test('running water in a cell of the pond is no water put down yet: it is poured', async () => {
    const { knowledgeOf: know } = await import('./engine/knowledge.ts');
    const { perceive } = await import('./engine/perception.ts');
    const game = new FakeGame();
    game.placed.set('0,63,-1', 'water');
    game.running.add('0,63,-1');
    const state = perceive([{ kind: 'block', at: { x: 0, y: 63, z: -1 }, blocks: ['water'] }], { world: game, know: know(data) } as never);
    assert.equal(state.cells['0,63,-1'], 'air');
});

test('bone meal on grass brings up the flowers of the biome, and only there', async () => {
    const plains = setup({ bone_meal: 4 }, ['grass_block']);
    plains.game.flowersOnGrass = ['cornflower'];
    assert.deepEqual(await plains.run(obtain('cornflower', 1)), ['done']);
    assert.ok(plains.game.calls.includes('use bone_meal'));
    // A swamp's grass only ever gives blue orchids: a cornflower is looked for on foot instead.
    const swamp = setup({ bone_meal: 4 }, ['grass_block']);
    swamp.game.biome = 'swamp';
    await swamp.run(obtain('cornflower', 1));
    assert.ok(!swamp.game.calls.includes('use bone_meal'), swamp.game.calls.join());
});

test('bone meal by luck: tried a few times on the grass in sight, then given up, not used up to the last', async () => {
    const { game, run } = setup({ bone_meal: 10 }, ['grass_block']);
    // This spot of the plains only gives tulips.
    game.flowersOnGrass = ['red_tulip'];
    assert.deepEqual(await run(obtain('cornflower', 1)), ['step_failed']);
    assert.equal(game.calls.filter(call => call === 'use bone_meal').length, 4);
});

test('moss is made plenty of with bone meal before it is taken: the last block taken, there is none to spread', async () => {
    const { game, run } = setup({ bone_meal: 3, iron_hoe: 1 }, ['moss_block']);
    assert.deepEqual(await run(obtain('moss_block', 16)), ['done']);
    assert.equal(game.calls.filter(call => call === 'use bone_meal').length, 2);
    assert.ok(game.calls.indexOf('use bone_meal') < game.calls.findIndex(call => call.startsWith('mine')), game.calls.join());
    // Plenty in sight already: no bone meal.
    const cave = setup({ bone_meal: 3 }, ['moss_block']);
    cave.game.counts.moss_block = 40;
    assert.deepEqual(await cave.run(obtain('moss_block', 16)), ['done']);
    assert.ok(!cave.game.calls.includes('use bone_meal'));
});

test('a row of water one block wide: every other cell poured first, the ones between after their two sources', async () => {
    const { game, run } = setup({ water_bucket: 1 }, ['water']);
    game.groundLevel = 64;
    game.infiniteWater = true;
    const order: string[] = [];
    const pour = game.useOnBlock.bind(game);
    game.useOnBlock = (tool, target) => {
        if (tool === 'water_bucket' && 'at' in target) {
            const { x, y, z } = target.at;
            const beside = [[1, 0], [-1, 0]].filter(([dx = 0]) => game.placed.get(`${x + dx},${y + 1},${z}`) === 'water').length;
            order.push(`${x}:${beside}`);
        }
        return pour(tool, target);
    };
    const row: Task = { type: 'build', shape: { kind: 'boxes', boxes: [{ block: 'water', from: [0, 0, 0], to: [8, 0, 0] }] }, block: null, where: { kind: 'here' }, direction: 'north', cells: null };
    assert.deepEqual(await run(row), ['done']);
    // Five poured, the four between filled by the game: one bucket, refilled where the water comes back.
    assert.equal(order.length, 5, order.join(' '));
    assert.equal([...game.placed.values()].filter(block => block === 'water').length, 9);
});

// The planner on the real game data, with states written by hand: no world, no gesture.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGameData } from '../game_data.ts';
import { describeAction, keepCourse, waterFirst } from './actions.ts';
import { knowledgeOf } from './knowledge.ts';
import { type Action, AIR, all, type Atom, type Condition, has, type Pos, type State } from './model.ts';
import { pairsFirst } from './operators.ts';
import { plan } from './planner.ts';

const know = knowledgeOf(createGameData('1.21.1'));
const at = (x: number, z: number, y = 64): Pos => ({ x, y, z });
const cellKey = (p: Pos) => `${p.x},${p.y},${p.z}`;

function state(partial: Partial<State> = {}): State {
    return {
        at: at(0, 0),
        health: 20,
        air: 20,
        food: 20,
        light: 15,
        inventory: {},
        cells: {},
        visible: {},
        stations: [],
        placed: [],
        threats: [],
        players: {},
        chest: false,
        stocks: [],
        depots: [],
        ledger: {},
        lastResort: false,
        assumed: [],
        herds: {},
        animals: {},
        wanted: {},
        dimension: 'overworld',
        portals: [],
        ...partial,
    };
}

function steps(goal: Condition, from: State, knowledge = know): string[] {
    const result = plan(goal, from, knowledge);
    assert.ok(result.ok, `no plan: ${JSON.stringify(result.ok ? null : result.stuck)}`);
    return result.actions.map(action => describeAction(action, knowledge));
}

const block = (p: Pos, name: string): Atom => ({ kind: 'block', at: p, blocks: [name] });
const ground = (...cells: Pos[]): Record<string, string> => Object.fromEntries(cells.map(p => [cellKey({ ...p, y: p.y - 1 }), 'stone']));

test('stone pickaxe from nothing: one trip to the trees, the planks counted for everything they go into', () => {
    assert.deepEqual(steps(has(['stone_pickaxe'], 1), state({ visible: { oak_log: 5, stone: 5 } })), [
        'mine oak_log x3',
        'craft oak_planks x3',
        'craft stick x1',
        'craft crafting_table x1',
        'place crafting_table',
        'craft wooden_pickaxe x1',
        // The table goes along to the stone: it is part of what a miner carries.
        'take back crafting_table',
        'mine cobblestone x3',
        'place crafting_table',
        'craft stone_pickaxe x1',
    ]);
});

test('what is carried or already standing is not made again', () => {
    const from = state({ inventory: { cobblestone: 3, stick: 2 }, stations: ['crafting_table'] });
    assert.deepEqual(steps(has(['stone_pickaxe'], 1), from), ['craft stone_pickaxe x1']);
    assert.deepEqual(steps(has(['stone_pickaxe'], 1), state({ inventory: { stone_pickaxe: 1, stick: 2, crafting_table: 1 } })), []);
});

test('nothing in sight: the plan starts by exploring, and brings a few logs back from the trip', () => {
    const planned = steps(has(['oak_planks'], 4), state());
    assert.equal(planned[0], 'explore for oak_log');
    assert.deepEqual(planned.slice(1), ['mine oak_log x4', 'craft oak_planks x1']);
});

test('any variant will do, and the one in sight is taken', () => {
    const logs = ['oak_log', 'birch_log', 'spruce_log'];
    assert.deepEqual(steps(has(logs, 5), state({ inventory: { oak_log: 2 }, visible: { birch_log: 4 } })), ['mine birch_log x3']);
});

test('between two blocks in sight, the nearer one is mined', () => {
    const near = steps(has(['stone_sword'], 1), state({ inventory: { stick: 3, crafting_table: 1, wooden_pickaxe: 1 }, visible: { stone: 6, deepslate: 230 } }));
    assert.deepEqual(near, ['mine cobblestone x2', 'place crafting_table', 'craft stone_sword x1']);
});

test('between two trees in sight, the one whose saplings are carried is felled: it will be sown back', () => {
    const forest = { visible: { oak_log: 4, birch_log: 12 } };
    const wood = has(['oak_log', 'birch_log'], 4);
    assert.deepEqual(steps(wood, state(forest)), ['mine oak_log x4']);
    assert.deepEqual(steps(wood, state({ ...forest, inventory: { birch_sapling: 1 } })), ['mine birch_log x4']);
    // Not at any price: a tree far off is left for the one at hand.
    assert.deepEqual(steps(wood, state({ visible: { oak_log: 4, birch_log: 40 }, inventory: { birch_sapling: 1 } })), ['mine oak_log x4']);
    // A dark oak takes four: three of its saplings sow nothing back.
    const dark = has(['oak_log', 'dark_oak_log'], 4);
    assert.deepEqual(steps(dark, state({ visible: { oak_log: 4, dark_oak_log: 12 }, inventory: { dark_oak_sapling: 3 } })), ['mine oak_log x4']);
    assert.deepEqual(steps(dark, state({ visible: { oak_log: 4, dark_oak_log: 12 }, inventory: { dark_oak_sapling: 4 } })), ['mine dark_oak_log x4']);
});

test('the tool made to harvest a block is the easiest to get, not the first of the list', () => {
    // In 26.1 the weakest pickaxe able to mine iron is the copper one, which itself needs a pickaxe.
    const recent = knowledgeOf(createGameData('26.1.2'));
    const planned = steps(has(['raw_iron'], 1), state({ inventory: { cobblestone: 3, stick: 4, crafting_table: 1 }, visible: { iron_ore: 10 } }), recent);
    assert.deepEqual(planned, ['place crafting_table', 'craft stone_pickaxe x1', 'take back crafting_table', 'mine raw_iron x1']);
});

test('carrying enough of something to turn it into a block and back is not a way to get more of it', () => {
    const from = state({ inventory: { raw_iron: 10, stone_pickaxe: 1, oak_planks: 8, stick: 4, crafting_table: 1, bread: 3 }, visible: { stone: 1 } });
    assert.deepEqual(steps(has(['raw_iron'], 14), from), ['dig for iron_ore', 'mine raw_iron x4']);
});

test('going down for ore takes a pickaxe that lasts, made before the first step', () => {
    const from = state({ inventory: { cobblestone: 3, stick: 6, crafting_table: 1, bread: 3 }, visible: { stone: 1 } });
    // The table put down to make the pickaxe is taken back: it goes down with the bot.
    assert.deepEqual(steps(has(['raw_iron'], 1), from), [
        'place crafting_table',
        'craft stone_pickaxe x1',
        'take back crafting_table',
        'dig for iron_ore',
        'mine raw_iron x1',
    ]);
    // Without spare sticks for the next pickaxe, they are made before going down.
    const short = state({ inventory: { stone_pickaxe: 1, oak_planks: 6, bread: 3 }, visible: { stone: 1 } });
    assert.deepEqual(steps(has(['raw_iron'], 1), short), ['craft stick x1', 'craft crafting_table x1', 'dig for iron_ore', 'mine raw_iron x1']);
    // Rock itself is reached with whatever pickaxe there is.
    assert.deepEqual(steps(has(['cobblestone'], 2), state({ inventory: { wooden_pickaxe: 1, stick: 2, crafting_table: 1 } })), ['dig for stone', 'mine cobblestone x2']);
    // A better pickaxe carried, and no stone and sticks for a stone one: it is the one that goes down. Deep under ground
    // with a diamond pickaxe, the bot went looking for wood to make one of stone, and died on the way.
    const better = state({ inventory: { diamond_pickaxe: 1, cobblestone: 40, bread: 3 }, visible: { stone: 1 } });
    assert.deepEqual(steps(has(['raw_gold'], 1), better), ['dig for gold_ore', 'mine raw_gold x1']);
    // Stone, sticks and a table at hand: the stone one is made all the same, the better one spared.
    const kit = state({ inventory: { diamond_pickaxe: 1, cobblestone: 40, stick: 4, crafting_table: 1, bread: 3 }, visible: { stone: 1 } });
    assert.ok(steps(has(['raw_gold'], 1), kit).includes('craft stone_pickaxe x1'));
    // From nothing, the stone under the grass is preferred to anything fancier.
    assert.ok(steps(has(['stone_pickaxe'], 1), state({ visible: { oak_log: 3 } })).includes('mine cobblestone x3'));
});

test('iron ingots: furnace, fuel and pickaxe are worked out', () => {
    const from = state({ inventory: { cobblestone: 11, stick: 4, crafting_table: 1 }, visible: { iron_ore: 10, oak_log: 4 } });
    assert.deepEqual(steps(has(['iron_ingot'], 2), from), [
        'place crafting_table',
        'craft stone_pickaxe x1',
        'take back crafting_table',
        'mine raw_iron x2',
        'mine oak_log x2',
        'place crafting_table',
        'craft furnace x1',
        'place furnace',
        'smelt iron_ingot x2',
    ]);
});

test('meat: any animal in sight, and a sword only when there is enough to kill', () => {
    const meat = ['beef', 'porkchop', 'mutton'];
    assert.deepEqual(steps(has(meat, 1), state({ visible: { sheep: 0 } })), ['hunt mutton x1']);
    const many = steps(has(meat, 8), state({ inventory: { oak_planks: 2, stick: 1, crafting_table: 1 }, visible: { cow: 0 } }));
    assert.deepEqual(many, ['place crafting_table', 'craft wooden_sword x1', 'hunt beef x8']);
});

test('what nothing gives is reported with the missing piece', () => {
    const result = plan(has(['heart_of_the_sea'], 1), state(), know);
    assert.deepEqual(result.ok ? null : result.stuck, has(['heart_of_the_sea'], 1));
});

test('building: materials first and in one go, what is in the way dug out, bottom layer before the top', () => {
    const low = at(1, 2);
    const high = at(1, 2, 65);
    const taken = at(3, 2);
    const from = state({
        inventory: { cobblestone: 1, stone_pickaxe: 1, stick: 2, crafting_table: 1 },
        visible: { stone: 4 },
        cells: { ...ground(low, taken), [cellKey(taken)]: 'dirt' },
    });
    // Asked top first: the block with nothing under it waits for the one below.
    const planned = plan(all([block(high, 'cobblestone'), block(low, 'cobblestone'), block(taken, 'cobblestone')]), from, know);
    assert.ok(planned.ok);
    assert.deepEqual(
        planned.actions.map(action => (action.op === 'place' || action.op === 'dig' ? `${action.op} ${action.at.x},${action.at.y}` : describeAction(action, know))),
        ['mine cobblestone x2', 'place 1,64', 'dig 3,64', 'place 3,64', 'place 1,65'],
    );
});

test('a skull beside another stands on the block under it, not against its neighbour, or it comes out on the wall', () => {
    const [first, second] = [at(1, 2, 65), at(2, 2, 65)];
    const from = state({ inventory: { wither_skeleton_skull: 2, dirt: 2 }, cells: { [cellKey(at(1, 2, 64))]: 'soul_sand' } });
    const result = plan(all([block(first, 'wither_skeleton_skull'), block(second, 'wither_skeleton_skull')]), from, know);
    assert.ok(result.ok);
    assert.deepEqual(
        result.actions.map(action => (action.op === 'place' ? `${action.block} ${action.at.x},${action.at.y}` : action.op)),
        ['wither_skeleton_skull 1,65', 'dirt 2,64', 'wither_skeleton_skull 2,65'],
    );
});

test('a block in mid-air that never gets a neighbour is reported', () => {
    const result = plan(block(at(1, 2, 70), 'cobblestone'), state({ inventory: { cobblestone: 1 } }), know);
    assert.deepEqual(result.ok ? null : result.stuck, { kind: 'support', cell: at(1, 2, 70) });
});

test('over a drop, a set of blocks with nothing to rest on is shored up from the ground', () => {
    // Two blocks side by side, two levels above the ground: neither can wait for the other.
    const [a, b] = [at(1, 2, 66), at(2, 2, 66)];
    const from = state({ inventory: { cobblestone: 2, dirt: 3 }, cells: { [cellKey(at(1, 2, 63))]: 'stone' } });
    const result = plan(all([block(a, 'cobblestone'), block(b, 'cobblestone')]), from, know);
    assert.ok(result.ok);
    assert.deepEqual(
        result.actions.map(action => (action.op === 'place' ? `${action.block} ${action.at.x},${action.at.y}` : action.op)),
        ['dirt 1,64', 'dirt 1,65', 'cobblestone 1,66', 'cobblestone 2,66'],
    );
});

test('a block whose state asks for a side rests on that side: stairs upside down are shored up beside, not from the ground', () => {
    // Floor all round at 64: the right way up, the stair rests on it; upside down, it wants a block beside it at its height.
    const cells = Object.fromEntries([-1, 0, 1].flatMap(x => [-1, 0, 1].map(z => [cellKey(at(x, z, 64)), 'stone'])));
    const stair = at(0, 0, 65);
    const from = (shape: Record<string, string>) => state({ inventory: { oak_stairs: 1, dirt: 3 }, cells, shapes: { [cellKey(stair)]: shape } });
    const placed = (shape: Record<string, string>) => {
        const result = plan(all([block(stair, 'oak_stairs')]), from(shape), know);
        return result.ok ? result.actions.filter(action => action.op === 'place').map(action => (action.op === 'place' ? `${action.block} ${action.at.x},${action.at.y},${action.at.z}` : '')) : result.stuck;
    };
    assert.deepEqual(placed({ facing: 'north', half: 'bottom' }), ['oak_stairs 0,65,0']);
    const upsideDown = placed({ facing: 'north', half: 'top' });
    assert.ok(Array.isArray(upsideDown) && upsideDown.length === 2 && upsideDown[1] === 'oak_stairs 0,65,0', JSON.stringify(upsideDown));
    assert.match(upsideDown[0]!, /^dirt (-1|1),65,0$|^dirt 0,65,(-1|1)$/);
    // A log lying along x rests on a block to its east or west, never on the floor under it.
    const log = state({ inventory: { oak_log: 1, dirt: 3 }, cells, shapes: { [cellKey(stair)]: { axis: 'x' } } });
    const result = plan(all([block(stair, 'oak_log')]), log, know);
    assert.ok(result.ok);
    assert.match(result.actions.flatMap(action => (action.op === 'place' ? [`${action.block} ${action.at.x},${action.at.y},${action.at.z}`] : [])).join(' '), /^dirt (-1|1),65,0 oak_log 0,65,0$/);
});

test('an observer is put down after the block its face looks at, but two that look at each other in any order', () => {
    const cells = Object.fromEntries([-1, 0, 1, 2].flatMap(x => [-1, 0, 1].map(z => [cellKey(at(x, z, 64)), 'stone'])));
    const eye = at(0, 1, 65);
    const front = at(1, 1, 65);
    const order = (wanted: Record<string, string>, shapes: State['shapes']) => {
        const goal = all(Object.entries(wanted).map(([where, name]) => block({ x: Number(where.split(',')[0]), y: Number(where.split(',')[1]), z: Number(where.split(',')[2]) }, name)));
        const result = plan(goal, state({ at: at(-1, -1), inventory: { observer: 2, stone: 1 }, cells, shapes, wanted: Object.fromEntries(Object.entries(wanted).map(([where, name]) => [where, [name]])) }), know);
        assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.stuck));
        return result.actions.flatMap(action => (action.op === 'place' ? [`${action.block} ${action.at.x}`] : []));
    };
    assert.deepEqual(order({ [cellKey(eye)]: 'observer', [cellKey(front)]: 'stone' }, { [cellKey(eye)]: { facing: 'east' } }), ['stone 1', 'observer 0']);
    // Facing away, it watches nothing of the build: the working order stands.
    assert.deepEqual(order({ [cellKey(eye)]: 'observer', [cellKey(front)]: 'stone' }, { [cellKey(eye)]: { facing: 'west' } }), ['observer 0', 'stone 1']);
    assert.deepEqual(order({ [cellKey(eye)]: 'observer', [cellKey(front)]: 'observer' }, { [cellKey(eye)]: { facing: 'east' }, [cellKey(front)]: { facing: 'west' } }), ['observer 0', 'observer 1']);
});

test('filling the cell the bot stands in: it steps out first, unless it is a torch', () => {
    const here = at(0, 0);
    const cells = ground(here, at(1, 0), at(-1, 0), at(0, 1), at(0, -1));
    assert.deepEqual(steps(block(here, 'cobblestone'), state({ inventory: { cobblestone: 1 }, cells })), ['move', 'place cobblestone']);
    // Not onto water or into a hole: the bot would sink there, and stand in the way all the same.
    const pond = { ...ground(here, at(1, 0)), [cellKey(at(1, 0, 63))]: 'water' };
    assert.ok(!plan(block(here, 'cobblestone'), state({ inventory: { cobblestone: 1 }, cells: pond }), know).ok);
    assert.deepEqual(steps(block(here, 'torch'), state({ inventory: { torch: 1 }, cells })), ['place torch']);
    // Nor a seed: sowing at one's feet takes a jump, and the landing tramples the tilled earth.
    const field = { ...cells, [cellKey({ ...here, y: 63 })]: 'farmland' };
    assert.deepEqual(steps(block(here, 'wheat'), state({ inventory: { wheat_seeds: 1 }, cells: field })), ['move', 'place wheat']);
});

test('walled in by its own work: everything else is still planned', () => {
    const here = at(0, 0);
    const beside = at(1, 0);
    // Rock on every side but one: once that one is filled there is nowhere to step out to, not
    // even up onto it, the rock closing over it.
    const walls = Object.fromEntries(
        [at(-1, 0), at(0, 1), at(0, -1), at(-1, 0, 65), at(0, 1, 65), at(0, -1, 65), at(1, 0, 66)].map(p => [cellKey(p), 'stone']),
    );
    const from = state({ inventory: { cobblestone: 2 }, cells: { ...ground(here, beside), ...walls } });
    const result = plan(all([block(beside, 'cobblestone'), block(here, 'cobblestone')]), from, know);
    assert.ok(!result.ok && result.stuck.kind === 'off');
    assert.deepEqual(result.actions.map(action => describeAction(action, know)), ['place cobblestone']);
});

test('digging rock asks for a pickaxe that lasts', () => {
    const rock = at(1, 0);
    const from = state({ inventory: { wooden_pickaxe: 1, cobblestone: 3, stick: 4, crafting_table: 1 }, cells: { [cellKey(rock)]: 'stone' } });
    assert.deepEqual(steps({ kind: 'block', at: rock, blocks: [AIR] }, from), ['place crafting_table', 'craft stone_pickaxe x1', 'take back crafting_table', 'dig']);
});

test('digging rock with a diamond pickaxe asks for nothing more: no sticks nor table to remake one of stone', () => {
    // Asked to dig a room round a spawner, deep down with a diamond pickaxe, the bot went up for wood to carry a table.
    const rock = at(1, 0);
    const from = state({ inventory: { diamond_pickaxe: 1 }, cells: { [cellKey(rock)]: 'stone' } });
    assert.deepEqual(steps({ kind: 'block', at: rock, blocks: [AIR] }, from), ['dig']);
});

test('a monster close by is fought, a creeper is fled, and a weak bot gets away', () => {
    const zombie = state({ threats: [{ id: 1, kind: 'zombie', at: at(3, 0) }] });
    // Armed: fight. The makings of a sword at hand: make it, then fight. Bare hands: run.
    assert.deepEqual(steps({ kind: 'clear', within: 6 }, { ...zombie, inventory: { stone_sword: 1 } }), ['fight']);
    assert.deepEqual(steps({ kind: 'clear', within: 6 }, { ...zombie, inventory: { cobblestone: 2, stick: 1, crafting_table: 1 } }), ['place crafting_table', 'craft stone_sword x1', 'fight']);
    assert.deepEqual(steps({ kind: 'clear', within: 6 }, zombie), ['flee']);
    const creeper = state({ threats: [{ id: 1, kind: 'creeper', at: at(3, 0) }] });
    assert.deepEqual(steps({ kind: 'clear', within: 6 }, { ...creeper, inventory: { stone_sword: 1 } }), ['flee']);
    assert.deepEqual(steps({ kind: 'safe', health: 8, within: 12 }, { ...zombie, health: 5 }), ['flee']);
    assert.deepEqual(steps({ kind: 'safe', health: 8, within: 12 }, zombie), []);
    assert.deepEqual(steps({ kind: 'breath', min: 10 }, state({ air: 4 })), ['surface']);
});

test('giving: only to a player who is there, and what is missing is obtained first', () => {
    const give: Atom = { kind: 'delivered', key: 'e1', to: { player: 'louis' }, item: 'stick', count: 4 };
    const absent = plan(give, state({ inventory: { stick: 4 } }), know);
    assert.ok(!absent.ok && absent.stuck.kind === 'delivered');
    const present = state({ inventory: { oak_planks: 2 }, players: { louis: { at: at(3, 3), distance: 4 } } });
    assert.deepEqual(steps(give, present), ['craft stick x1', 'give stick x4']);
});

test('obsidian is made, not found: a bucket of water poured over lava, then a diamond pickaxe', () => {
    const kit = { diamond_pickaxe: 1, stone_pickaxe: 1, stick: 2, crafting_table: 1, bread: 3 };
    const ready = state({ inventory: { ...kit, bucket: 1 }, visible: { water: 10, lava: 6 } });
    assert.deepEqual(steps(has(['obsidian'], 4), ready), ['use bucket on water', 'use water_bucket on lava', 'mine obsidian x4']);
    // Lava out of sight is dug for at the bottom of the world, never looked for by walking around.
    const noLava = steps(has(['obsidian'], 1), state({ inventory: { ...kit, water_bucket: 1 } }));
    assert.deepEqual(noLava, ['dig for lava', 'use water_bucket on lava', 'mine obsidian x1']);
});

test('a mob head is never walked about for: none lies in the world, only one a player put down', () => {
    const far = state({ far: true, inventory: { stone_pickaxe: 1, bread: 3 } });
    assert.equal(plan(has(['zombie_head'], 1), far, know).ok, false);
    // One standing in sight is broken all the same.
    assert.deepEqual(steps(has(['zombie_head'], 1), state({ inventory: { stone_pickaxe: 1 }, visible: { zombie_head: 2 } })), ['mine zombie_head x1']);
});

test('ore in sight is mined with the pickaxe in hand: no trip up for the sticks of a pickaxe the rock cannot make', () => {
    const deep = state({ at: at(0, 0, -50), inventory: { iron_pickaxe: 1, bread: 3 }, visible: { deepslate_diamond_ore: 3, deepslate: 1 } });
    assert.deepEqual(steps(has(['diamond'], 2), deep), ['mine diamond x2']);
});

test('going down takes a stone pickaxe for the rock, even with a better one in the bags', () => {
    const kit = { iron_pickaxe: 1, stick: 4, crafting_table: 1, bread: 3, cobblestone: 10 };
    assert.deepEqual(steps(has(['raw_gold'], 1), state({ inventory: kit })), ['place crafting_table', 'craft stone_pickaxe x1', 'take back crafting_table', 'dig for gold_ore', 'mine raw_gold x1']);
});

test('flint comes from gravel, and lights a portal once its frame stands', () => {
    assert.deepEqual(steps(has(['flint'], 1), state({ visible: { gravel: 3 } })), ['mine flint x1']);
    const heart = at(0, 1);
    const frame = state({ inventory: { flint_and_steel: 1 } });
    assert.deepEqual(steps({ kind: 'block', at: heart, blocks: ['nether_portal'] }, frame), ['use flint_and_steel']);
});

test('hunger: eat what is carried, hunt when the bags are empty, and take meals along before going down', () => {
    assert.deepEqual(steps({ kind: 'fed', min: 14 }, state({ food: 5, inventory: { cooked_beef: 4 } })), ['eat cooked_beef']);
    assert.deepEqual(steps({ kind: 'fed', min: 14 }, state({ food: 12, visible: { cow: 0 } })), ['hunt beef x1', 'eat beef']);
    const miner = state({ inventory: { stone_pickaxe: 1, stick: 2, crafting_table: 1 }, visible: { sheep: 0 } });
    assert.deepEqual(steps(has(['raw_iron'], 1), miner), ['hunt mutton x3', 'dig for iron_ore', 'mine raw_iron x1']);
    // Two meals short of one: cooking them leaves two all the same, the third is hunted.
    const short = state({ inventory: { stone_pickaxe: 1, stick: 2, crafting_table: 1, furnace: 1, coal: 4, torch: 64, rabbit: 2 } });
    assert.deepEqual(steps(has(['raw_iron'], 1), short), ['explore for rabbit', 'hunt rabbit x1', 'dig for iron_ore', 'mine raw_iron x1']);
});

test('a hurt bot eats until it can heal, even when it is not hungry yet', () => {
    const fed = { kind: 'fed' as const, min: 14 };
    assert.deepEqual(steps(fed, state({ food: 16, health: 20, inventory: { bread: 2 } })), []);
    assert.deepEqual(steps(fed, state({ food: 16, health: 6, inventory: { bread: 2 } })), ['eat bread']);
});

test('the meal that fills the bar without spilling over is the one eaten', () => {
    const fed = { kind: 'fed' as const, min: 14 };
    const bags = { cooked_beef: 4, apple: 4 };
    // Hurt and nearly full: an apple fills the bar, a steak would throw half of itself away.
    assert.deepEqual(steps(fed, state({ food: 16, health: 6, inventory: bags })), ['eat apple']);
    // Starving: one steak does more than two apples.
    assert.deepEqual(steps(fed, state({ food: 4, inventory: bags })), ['eat cooked_beef']);
});

test('wool for a bed: any colour will do, and with shears in hand the sheep are shorn rather than killed', () => {
    const beds = ['white_bed', 'gray_bed'];
    const kit = { oak_planks: 3, crafting_table: 1 };
    // Three grey wool in the bags make a grey bed; with only two, white is what is hunted for,
    // never the rarer colour.
    assert.deepEqual(steps(has(beds, 1), state({ inventory: { ...kit, gray_wool: 3 } })), ['place crafting_table', 'craft gray_bed x1']);
    assert.deepEqual(steps(has(beds, 1), state({ inventory: { ...kit, gray_wool: 2, wooden_sword: 1 }, visible: { sheep: 0 } })), [
        'hunt white_wool x3',
        'place crafting_table',
        'craft white_bed x1',
    ]);
    assert.deepEqual(steps(has(beds, 1), state({ inventory: { ...kit, shears: 1 }, visible: { sheep: 0 } })), [
        'use shears on sheep',
        'place crafting_table',
        'craft white_bed x1',
    ]);
    // Four pieces of string make a wool too.
    assert.deepEqual(steps(has(['white_wool'], 1), state({ inventory: { string: 4 } })), ['craft white_wool x1']);
});

test('milk: a bucket used on a cow, used up each time', () => {
    assert.deepEqual(steps(has(['milk_bucket'], 2), state({ inventory: { bucket: 2 }, visible: { cow: 0 } })), ['use bucket on cow']);
    // One bucket short: the second is made of iron first.
    assert.deepEqual(steps(has(['milk_bucket'], 2), state({ inventory: { bucket: 1, iron_ingot: 3, crafting_table: 1 }, visible: { cow: 0 } })), [
        'place crafting_table',
        'craft bucket x1',
        'use bucket on cow',
    ]);
});

test('one brick, many uses: what an item does to a block is a line of knowledge, not code', () => {
    const here = at(2, 0, 63);
    // A hoe on earth; on rock, earth is brought in first.
    assert.deepEqual(steps(block(here, 'farmland'), state({ inventory: { wooden_hoe: 1 }, cells: { [cellKey(here)]: 'grass_block' } })), ['use wooden_hoe']);
    // Wheat is put down with seeds, on tilled earth.
    const sown = steps(block(at(2, 0), 'wheat'), state({ inventory: { wooden_hoe: 1, wheat_seeds: 1 }, cells: { [cellKey(here)]: 'dirt' } }));
    assert.deepEqual(sown, ['use wooden_hoe', 'place wheat']);
    // Earth under a block of grass is not tilled: the block on top goes first.
    const buried = state({ inventory: { wooden_hoe: 1, wheat_seeds: 1 }, cells: { [cellKey(here)]: 'dirt', [cellKey(at(2, 0))]: 'grass_block' } });
    assert.deepEqual(steps(block(at(2, 0), 'wheat'), buried).slice(0, 1), ['dig']);
    // A new line in the table is a new capability: nothing else changes.
    const more = { ...know, uses: [...know.uses, { tools: ['bone_meal'], on: ['dirt'], change: { cell: 'above' as const, into: ['short_grass'] }, takes: { bone_meal: 1 }, gives: {}, reveals: null }] };
    assert.deepEqual(steps(block(at(2, 0), 'short_grass'), state({ inventory: { bone_meal: 1 }, cells: { [cellKey(here)]: 'dirt' } }), more), ['use bone_meal']);
});

test('tilled earth with no water planned near it is only made with the seed in the bags, so that it is sown at once', () => {
    const earth = at(2, 0, 63);
    const plant = at(2, 0);
    const goal = all([block(earth, 'farmland'), block(plant, 'wheat')]);
    const wanted = { [cellKey(earth)]: ['farmland'], [cellKey(plant)]: ['wheat'] };
    // No seed yet: the grass it comes from is gone after before the hoe touches the earth.
    const order = steps(goal, state({ inventory: { wooden_hoe: 1 }, cells: { [cellKey(earth)]: 'dirt' }, wanted, visible: { short_grass: 3 } }));
    assert.ok(order.indexOf('mine wheat_seeds x1') < order.indexOf('use wooden_hoe'), order.join(' > '));
    assert.equal(order.at(-1), 'place wheat');
});

test('down the hole it has to fill: a step up onto the ground around, then the block', () => {
    const hole = at(0, 0, 63);
    const cells: Record<string, string> = { [cellKey({ ...hole, y: 62 })]: 'stone' };
    // Farmland all around at the level of the hole, air above it.
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) cells[cellKey(at(dx, dz, 63))] = 'farmland';
    const from = state({ at: hole, cells, inventory: { dirt: 1 } });
    assert.deepEqual(steps(block(hole, 'dirt'), from), ['move', 'place dirt']);
});

test('sugar cane waits for the water beside its ground, whatever else comes first', () => {
    const cane = { op: 'place', block: 'sugar_cane', at: at(0, 0) } as const;
    const dig = { op: 'dig', at: at(1, 0, 63) } as const;
    const dry = waterFirst([cane, dig], know, () => 'dirt');
    assert.deepEqual(dry.map(action => action.op), ['dig', 'place']);
    // Water beside the ground under it: it goes in at once.
    const wet = waterFirst([cane, dig], know, p => (p.x === 1 && p.y === 63 ? 'water' : 'dirt'));
    assert.deepEqual(wet.map(action => action.op), ['place', 'dig']);
    // Wheat does not wait.
    assert.deepEqual(waterFirst([{ ...cane, block: 'wheat' }, dig], know, () => 'dirt').map(action => action.op), ['place', 'dig']);
});

test('tilled earth only lasts near water: when the goal puts water within reach, it is poured before any tilling', () => {
    const earth = at(2, 0, 63);
    const pool = at(0, 0, 63);
    const goal = all([block(earth, 'farmland'), block(pool, 'water')]);
    const plot = state({ inventory: { wooden_hoe: 1, water_bucket: 1 }, cells: { [cellKey(earth)]: 'dirt', [cellKey(pool)]: 'dirt' }, wanted: { [cellKey(earth)]: ['farmland'], [cellKey(pool)]: ['water'] } });
    const order = steps(goal, plot);
    assert.ok(order.indexOf('use water_bucket') < order.indexOf('use wooden_hoe'), order.join(' > '));
    // No water anywhere in the goal: tilled at once, nothing to wait for.
    const dry = state({ inventory: { wooden_hoe: 1 }, cells: { [cellKey(earth)]: 'dirt' }, wanted: { [cellKey(earth)]: ['farmland'] } });
    assert.deepEqual(steps(block(earth, 'farmland'), dry), ['use wooden_hoe']);
});

test('animals at a spot: grown ones in sight are led there, the rest are bred from them, or looked for first', () => {
    const pen = at(10, 10);
    const goal: Condition = { kind: 'creatures', mob: 'sheep', at: pen, within: 4, count: 4 };
    const wheat = { inventory: { wheat: 8 } };
    // Enough of them around: led there, nothing else.
    assert.deepEqual(steps(goal, state({ ...wheat, visible: { sheep: 5 }, animals: { sheep: 5 } })), ['herd sheep x4']);
    // Two around: both led there, then bred, one pair at a time (the game makes a pair rest in between).
    assert.deepEqual(steps(goal, state({ ...wheat, visible: { sheep: 5 }, animals: { sheep: 2 } })), ['herd sheep x2', 'move', 'breed sheep x1', 'breed sheep x1']);
    // None in sight: looked for.
    assert.deepEqual(steps(goal, state(wheat)), ['explore for sheep', 'herd sheep x4']);
    // What they follow is fetched first, like anything else.
    assert.deepEqual(steps(goal, state({ visible: { 'wheat:ripe': 3 } })).slice(0, 1), ['mine wheat x1']);
    // Already there: nothing to do. Grown ones asked for are never bred.
    assert.deepEqual(steps(goal, state({ herds: { [`sheep@${cellKey(pen)}`]: { adults: 2, young: 2 } } })), []);
    // Young ones wanted: only breeding makes them, however many grown ones could be led there.
    const lamb: Condition = { kind: 'creatures', mob: 'sheep', at: pen, within: 4, count: 1, of: 'young' };
    const penned = state({ ...wheat, visible: { sheep: 5 }, animals: { sheep: 6 }, herds: { [`sheep@${cellKey(pen)}`]: { adults: 3, young: 0 } }, at: pen });
    assert.deepEqual(steps(lamb, penned), ['breed sheep x1']);
    const grown: Condition = { ...goal, of: 'grown' } as Condition;
    assert.ok(!steps(grown, state({ ...wheat, visible: { sheep: 5 }, animals: { sheep: 5 } })).some(step => step.startsWith('breed')));
});

test('the course already taken is kept: a table put down is used, not taken back to be put down again', () => {
    const sword = know.recipes.findIndex(recipe => recipe.item === 'stone_sword' && recipe.ingredients.cobblestone !== undefined);
    const put = { op: 'put', block: 'crafting_table' } as const;
    const collect = { op: 'collect', block: 'crafting_table' } as const;
    const craft = { op: 'craft', recipe: sword, times: 1 } as const;
    const hunt = { op: 'hunt', mob: 'pig', item: 'porkchop', count: 3, weapon: 'stone_sword' } as const;
    // The table was just put down for the sword; planned afresh, the same work comes out in another order.
    const course = [put, craft, collect, hunt];
    const fresh = [collect, put, craft, hunt];
    const s = state({ inventory: { cobblestone: 2, stick: 1 }, stations: ['crafting_table'], placed: ['crafting_table'] });
    assert.deepEqual(keepCourse(course.slice(1), fresh, s, know)[0], craft);
    // What can no longer be done is passed over: no table to take back when none stands there.
    const away = state({ inventory: { cobblestone: 2, stick: 1 } });
    assert.notDeepEqual(keepCourse([collect, hunt], [hunt, collect], away, know)[0], collect);
    // Nothing of the course left in the fresh plan: the fresh order is taken up.
    assert.deepEqual(keepCourse([{ op: 'explore', what: ['oak_log'], key: null }], fresh, s, know), fresh);
    // The next step of the course cannot be done just now: a walk about further down it does not jump the queue.
    const water = { op: 'explore', what: ['water'], key: null } as const;
    const notYet = keepCourse([hunt, water], [put, hunt, water], away, know);
    assert.deepEqual(notYet[0], put);
    // A step of the course gone from the fresh plan (the rabbit came in sight): the furnace further
    // down is not put down ahead of a hunt that would pack it up again at once.
    const furnace = { op: 'put', block: 'furnace' } as const;
    const withFurnace = state({ inventory: { furnace: 1 } });
    const fresher = [hunt, furnace];
    assert.deepEqual(keepCourse([{ op: 'explore', what: ['rabbit'], key: null }, furnace, hunt], fresher, withFurnace, know), fresher);
});

test('what a villager sells is bought with the emeralds carried, the seller in sight: six loaves come of one trade', () => {
    assert.deepEqual(steps(has(['ender_pearl'], 2), state({ inventory: { emerald: 10 }, visible: { cleric: 0 } })), ['buy ender_pearl from a cleric']);
    const bread = plan(has(['bread'], 12), state({ inventory: { emerald: 3 }, visible: { farmer: 0 } }), know);
    assert.ok(bread.ok);
    assert.deepEqual(bread.actions.map(action => (action.op === 'useOnEntity' ? action.count : 0)), [12]);
});

test('nothing is bought from a villager out of sight, nor what the bags make at once', () => {
    const away = plan(has(['experience_bottle'], 1), state({ inventory: { emerald: 10 } }), know);
    assert.equal(away.ok, false);
    assert.deepEqual(steps(has(['bread'], 1), state({ inventory: { emerald: 3, wheat: 3, crafting_table: 1 }, visible: { farmer: 0 } })).filter(step => step.startsWith('buy')), []);
});

test('a trade no villager around made is not planned again: the thing is got some other way', () => {
    const s = state({ inventory: { emerald: 3, stick: 2, cobblestone: 3, crafting_table: 1 }, visible: { toolsmith: 0 } });
    assert.deepEqual(steps(has(['stone_pickaxe'], 1), s).filter(step => step.startsWith('buy')), []);
    const buy = know.entityUses.findIndex(use => use.on === 'toolsmith' && use.gives.stone_axe);
    const axe = steps(has(['stone_axe'], 1), state({ inventory: { emerald: 3, stick: 2, crafting_table: 1 }, visible: { toolsmith: 0, stone: 0 } }));
    assert.deepEqual(axe, ['buy stone_axe from a toolsmith']);
    const without = steps(has(['stone_axe'], 1), { ...state({ inventory: { emerald: 3, stick: 2, crafting_table: 1 }, visible: { toolsmith: 0, stone: 0 } }), unsold: [buy] });
    assert.ok(!without.includes('buy stone_axe from a toolsmith') && without.at(-1)?.startsWith('craft stone_axe'), without.join(' > '));
});

test('a pet is tamed with what it eats: the bones are gathered first, enough for bad luck', () => {
    const recent = knowledgeOf(createGameData('26.1'));
    assert.deepEqual(steps({ kind: 'tamed', key: 'tame', mob: 'wolf', count: 1 }, state({ visible: { wolf: 5 }, inventory: { bone: 6 } }), recent), ['tame wolf x1']);
    assert.deepEqual(steps({ kind: 'tamed', key: 'tame', mob: 'cat', count: 1 }, state({ visible: { cat: 5 }, inventory: { cod: 4, salmon: 2 } }), recent), ['tame cat x1']);
    const short = steps({ kind: 'tamed', key: 'tame', mob: 'wolf', count: 1 }, state({ visible: { wolf: 5, skeleton: 8 }, inventory: { bone: 2 } }), recent);
    assert.equal(short.at(-1), 'tame wolf x1');
    assert.ok(short.length > 1, short.join(', '));
});

test('an emerald is bought with what a villager pays for: the crop in the bags is traded, the villager in sight', () => {
    assert.deepEqual(steps(has(['emerald'], 2), state({ inventory: { wheat: 40 }, visible: { villager: 0 } })), ['trade wheat with a villager']);
});

test('a horse is tamed with a saddle made first, of leather and iron; a chest goes on a pack animal only when asked', () => {
    const recent = knowledgeOf(createGameData('26.1'));
    const from = state({ visible: { horse: 5, crafting_table: 1 }, stations: ['crafting_table'], inventory: { leather: 3, iron_ingot: 1 } });
    assert.deepEqual(steps({ kind: 'tamed', key: 'tame', mob: 'horse', count: 1 }, from, recent), ['craft saddle x1', 'tame horse x1']);
    // A chest for a pack animal only when asked, and only on one that carries.
    const donkey = state({ visible: { donkey: 5 }, inventory: { saddle: 1, chest: 1 } });
    assert.deepEqual(steps({ kind: 'tamed', key: 'tame', mob: 'donkey', count: 1, chest: true }, donkey, recent), ['tame donkey x1']);
    assert.deepEqual(steps({ kind: 'tamed', key: 'tame', mob: 'llama', count: 1, chest: true }, state({ visible: { llama: 5 }, inventory: { chest: 1 } }), recent), ['tame llama x1']);
});

test('a row of water and a lone source: the pair that makes water come back is poured first, then the cell beside it', () => {
    const row = [0, 1, 2, 3, 4].map(x => ({ x, y: 64, z: 0 }));
    const lone = { x: 10, y: 64, z: 0 };
    const wanted = Object.fromEntries([...row, lone].map(p => [cellKey(p), ['water']]));
    const s = state({ inventory: { water_bucket: 2 }, cells: ground(...row, lone), wanted });
    const pour = know.uses.findIndex(entry => entry.tools.includes('water_bucket') && entry.on === 'any');
    const pours = (cells: Pos[]): Action[] => cells.map(p => ({ op: 'use', use: pour, at: p }));
    const first = (actions: readonly Action[]) => (actions[0] as { at: Pos }).at.x;
    // The channel's lone source last: one of the row's pair goes first.
    assert.notEqual(first(pairsFirst(pours([lone, row[0]!, row[2]!, row[4]!]), s, know)), 10);
    // One of a pair poured: the other one of it next, before the far end of the row.
    // The water of the first runs over the floor beside the row: no source of the row for all that.
    const after = { ...s, cells: { ...s.cells, [cellKey(row[0]!)]: 'water', '0,64,1': 'water', '1,64,1': 'water', '2,64,1': 'water' } };
    assert.equal(first(pairsFirst(pours([lone, row[4]!, row[2]!]), after, know)), 2);
});

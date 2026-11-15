// The planner on the real game data, with states written by hand: no world, no gesture.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGameData } from '../game_data.ts';
import { describeAction } from './engine.ts';
import { knowledgeOf } from './knowledge.ts';
import { AIR, all, type Atom, type Condition, has, type Pos, type State } from './model.ts';
import { plan } from './planner.ts';

const know = knowledgeOf(createGameData('1.21.1'));
const at = (x: number, z: number, y = 64): Pos => ({ x, y, z });
const cellKey = (p: Pos) => `${p.x},${p.y},${p.z}`;

function state(partial: Partial<State> = {}): State {
    return {
        at: at(0, 0),
        health: 20,
        inventory: {},
        cells: {},
        visible: {},
        stations: [],
        threats: [],
        players: {},
        chest: false,
        ledger: {},
        assumed: [],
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
        'craft crafting_table x1',
        'craft stick x1',
        'craft wooden_pickaxe x1',
        'mine cobblestone x3',
        'craft stone_pickaxe x1',
    ]);
});

test('what is carried or already standing is not made again', () => {
    const from = state({ inventory: { cobblestone: 3, stick: 2 }, stations: ['crafting_table'] });
    assert.deepEqual(steps(has(['stone_pickaxe'], 1), from), ['craft stone_pickaxe x1']);
    assert.deepEqual(steps(has(['stone_pickaxe'], 1), state({ inventory: { stone_pickaxe: 1 } })), []);
});

test('nothing in sight: the plan starts by exploring', () => {
    const planned = steps(has(['oak_planks'], 4), state());
    assert.equal(planned[0], 'explore for oak_log');
    assert.deepEqual(planned.slice(1), ['mine oak_log x1', 'craft oak_planks x1']);
});

test('any variant will do, and the one in sight is taken', () => {
    const logs = ['oak_log', 'birch_log', 'spruce_log'];
    assert.deepEqual(steps(has(logs, 5), state({ inventory: { oak_log: 2 }, visible: { birch_log: 4 } })), ['mine birch_log x3']);
});

test('between two blocks in sight, the nearer one is mined', () => {
    const near = steps(has(['stone_sword'], 1), state({ inventory: { stick: 1, crafting_table: 1, wooden_pickaxe: 1 }, visible: { stone: 6, deepslate: 230 } }));
    assert.deepEqual(near, ['mine cobblestone x2', 'craft stone_sword x1']);
});

test('the tool made to harvest a block is the easiest to get, not the first of the list', () => {
    // In 26.1 the weakest pickaxe able to mine iron is the copper one, which itself needs a pickaxe.
    const recent = knowledgeOf(createGameData('26.1.2'));
    const planned = steps(has(['raw_iron'], 1), state({ inventory: { cobblestone: 3, stick: 2, crafting_table: 1 }, visible: { iron_ore: 10 } }), recent);
    assert.deepEqual(planned, ['craft stone_pickaxe x1', 'mine raw_iron x1']);
});

test('carrying enough of something to turn it into a block and back is not a way to get more of it', () => {
    const from = state({ inventory: { raw_iron: 10, stone_pickaxe: 1, oak_planks: 8 }, visible: { stone: 1 } });
    assert.deepEqual(steps(has(['raw_iron'], 14), from), ['dig for iron_ore', 'mine raw_iron x4']);
});

test('iron ingots: furnace, fuel and pickaxe are worked out', () => {
    const from = state({ inventory: { cobblestone: 11, stick: 2, crafting_table: 1 }, visible: { iron_ore: 10, oak_log: 4 } });
    assert.deepEqual(steps(has(['iron_ingot'], 2), from), [
        'craft furnace x1',
        'craft stone_pickaxe x1',
        'mine raw_iron x2',
        'mine oak_log x2',
        'smelt iron_ingot x2',
    ]);
});

test('meat: any animal in sight, and a sword only when there is enough to kill', () => {
    const meat = ['beef', 'porkchop', 'mutton'];
    assert.deepEqual(steps(has(meat, 1), state({ visible: { sheep: 0 } })), ['hunt mutton x1']);
    const many = steps(has(meat, 8), state({ inventory: { oak_planks: 2, stick: 1, crafting_table: 1 }, visible: { cow: 0 } }));
    assert.deepEqual(many, ['craft wooden_sword x1', 'hunt beef x8']);
});

test('what nothing gives is reported with the missing piece', () => {
    const result = plan(has(['ender_pearl'], 1), state(), know);
    assert.deepEqual(result.ok ? null : result.stuck, has(['ender_pearl'], 1));
});

test('building: materials first and in one go, what is in the way dug out, bottom layer before the top', () => {
    const low = at(1, 2);
    const high = at(1, 2, 65);
    const taken = at(3, 2);
    const from = state({
        inventory: { cobblestone: 1, stone_pickaxe: 1 },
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

test('a block in mid-air that never gets a neighbour is reported', () => {
    const result = plan(block(at(1, 2, 70), 'cobblestone'), state({ inventory: { cobblestone: 1 } }), know);
    assert.deepEqual(result.ok ? null : result.stuck, { kind: 'support', cell: at(1, 2, 70) });
});

test('filling the cell the bot stands in: it steps out first, unless it is a torch', () => {
    const here = at(0, 0);
    const cells = ground(here);
    assert.deepEqual(steps(block(here, 'cobblestone'), state({ inventory: { cobblestone: 1 }, cells })), ['move', 'place cobblestone']);
    assert.deepEqual(steps(block(here, 'torch'), state({ inventory: { torch: 1 }, cells })), ['place torch']);
});

test('walled in by its own work: everything else is still planned', () => {
    const here = at(0, 0);
    const beside = at(1, 0);
    // Rock on every side but one: once that one is filled there is nowhere to step out to.
    const walls = Object.fromEntries(
        [at(-1, 0), at(0, 1), at(0, -1), at(-1, 0, 65), at(0, 1, 65), at(0, -1, 65)].map(p => [cellKey(p), 'stone']),
    );
    const from = state({ inventory: { cobblestone: 2 }, cells: { ...ground(here, beside), ...walls } });
    const result = plan(all([block(beside, 'cobblestone'), block(here, 'cobblestone')]), from, know);
    assert.ok(!result.ok && result.stuck.kind === 'off');
    assert.deepEqual(result.actions.map(action => describeAction(action, know)), ['place cobblestone']);
});

test('digging rock asks for a pickaxe that lasts', () => {
    const rock = at(1, 0);
    const from = state({ inventory: { wooden_pickaxe: 1, cobblestone: 3, stick: 2, crafting_table: 1 }, cells: { [cellKey(rock)]: 'stone' } });
    assert.deepEqual(steps({ kind: 'block', at: rock, blocks: [AIR] }, from), ['craft stone_pickaxe x1', 'dig']);
});

test('a monster close by is fought, a creeper is fled, and a weak bot gets away', () => {
    const zombie = state({ threats: [{ id: 1, kind: 'zombie', at: at(3, 0) }] });
    assert.deepEqual(steps({ kind: 'clear', within: 6 }, zombie), ['fight']);
    const creeper = state({ threats: [{ id: 1, kind: 'creeper', at: at(3, 0) }] });
    assert.deepEqual(steps({ kind: 'clear', within: 6 }, creeper), ['flee']);
    assert.deepEqual(steps({ kind: 'safe', health: 8, within: 12 }, { ...zombie, health: 5 }), ['flee']);
    assert.deepEqual(steps({ kind: 'safe', health: 8, within: 12 }, zombie), []);
});

test('giving: only to a player who is there, and what is missing is obtained first', () => {
    const give: Atom = { kind: 'delivered', key: 'e1', to: { player: 'louis' }, item: 'stick', count: 4 };
    const absent = plan(give, state({ inventory: { stick: 4 } }), know);
    assert.ok(!absent.ok && absent.stuck.kind === 'delivered');
    const present = state({ inventory: { oak_planks: 2 }, players: { louis: { at: at(3, 3), distance: 4 } } });
    assert.deepEqual(steps(give, present), ['craft stick x1', 'give stick x4']);
});

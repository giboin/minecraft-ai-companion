// What to hold to break a block: a tool where one is needed, a faster one where it helps, and
// nothing that wears where it does not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { installHands } from './hands.ts';
import { holdFor, toolFor } from './tools.ts';
import type { BrickBot } from './types.ts';

type Stack = { name: string; type: number; maxDurability: number; enchants: [] };
const stack = (name: string, type: number, maxDurability = 0): Stack => ({ name, type, maxDurability, enchants: [] });

const PICKAXE = stack('stone_pickaxe', 1, 131);
const SHOVEL = stack('stone_shovel', 2, 131);
const COBBLESTONE = stack('cobblestone', 3);
const IRON_PICKAXE = stack('iron_pickaxe', 4, 250);
const DIAMOND_SHOVEL = stack('diamond_shovel', 5, 1561);

/** Stone needs a pickaxe; earth goes by hand, faster with a shovel. Ticks as the game counts them, roughly. */
function blockOf(name: 'stone' | 'dirt') {
    return {
        name,
        position: new Vec3(1, 64, 0),
        canHarvest: (type: number | null) => name === 'dirt' || type === PICKAXE.type || type === IRON_PICKAXE.type,
        digTime: (type: number | null) =>
            name === 'stone'
                ? { [PICKAXE.type]: 600, [IRON_PICKAXE.type]: 400 }[type ?? -1] ?? 7500
                : { [SHOVEL.type]: 400, [DIAMOND_SHOVEL.type]: 200 }[type ?? -1] ?? 750,
    };
}

function stub(items: Stack[], held: Stack | null, free = 1, offHand: Stack | null = null) {
    const calls: string[] = [];
    const bot = {
        interrupt_code: false,
        output: '',
        entity: { effects: {} },
        heldItem: held,
        inventory: { items: () => items, slots: { 45: offHand }, emptySlotCount: () => free },
        equip: async (item: Stack) => {
            calls.push(`equip ${item.name}`);
            bot.heldItem = item;
        },
        unequip: async () => {
            calls.push('unequip');
            bot.heldItem = null;
        },
        dig: async (block: { name: string }) => void calls.push(`dig ${block.name} with ${bot.heldItem?.name ?? 'hand'}`),
        pathfinder: { bestHarvestTool: () => PICKAXE },
        tool: { equipForBlock: async () => void calls.push('the plugin chose') },
    };
    return { bot: bot as unknown as BrickBot & typeof bot, calls };
}

const as = (block: ReturnType<typeof blockOf>) => block as unknown as Parameters<typeof toolFor>[1];

test('a tool is required for stone, optional for earth', () => {
    const { bot } = stub([PICKAXE, SHOVEL], null);
    assert.equal(toolFor(bot, as(blockOf('stone'))), PICKAXE);
    assert.equal(toolFor(bot, as(blockOf('dirt'))), SHOVEL);
    // A pickaxe does no better than bare hands on earth: no tool.
    assert.equal(toolFor(stub([PICKAXE], null).bot, as(blockOf('dirt'))), null);
});

test('the humblest tool that serves is taken: the better one is kept for what only it can do', () => {
    assert.equal(toolFor(stub([IRON_PICKAXE, PICKAXE], null).bot, as(blockOf('stone'))), PICKAXE);
    assert.equal(toolFor(stub([DIAMOND_SHOVEL, SHOVEL], null).bot, as(blockOf('dirt'))), SHOVEL);
    // Alone, the better one does the work.
    assert.equal(toolFor(stub([IRON_PICKAXE], null).bot, as(blockOf('stone'))), IRON_PICKAXE);
});

test('earth is dug with bare hands rather than the pickaxe in hand', async () => {
    const { bot, calls } = stub([PICKAXE, COBBLESTONE], PICKAXE);
    await holdFor(bot, as(blockOf('dirt')));
    assert.deepEqual(calls, ['unequip']);
});

test('with no room to put the pickaxe away, something that does not wear is held instead', async () => {
    const { bot, calls } = stub([PICKAXE, COBBLESTONE], PICKAXE, 0);
    await holdFor(bot, as(blockOf('dirt')));
    assert.deepEqual(calls, ['equip cobblestone']);
});

test('what does as well as the best stays in hand: no swap per block', async () => {
    const { bot, calls } = stub([PICKAXE, SHOVEL], PICKAXE);
    await holdFor(bot, as(blockOf('stone')));
    const held = stub([COBBLESTONE], COBBLESTONE);
    await holdFor(held.bot, as(blockOf('dirt')));
    assert.deepEqual([...calls, ...held.calls], []);
});

test('every dig goes through the same choice, and the path-finder and the plugin ask it too', async () => {
    const { bot, calls } = stub([PICKAXE, SHOVEL], PICKAXE);
    installHands(bot);
    // The path-finder used to take the first item no slower than the others: the pickaxe, on earth.
    assert.equal(bot.pathfinder.bestHarvestTool(as(blockOf('dirt'))), SHOVEL);
    await bot.dig(blockOf('dirt'));
    await bot.tool.equipForBlock(as(blockOf('stone')));
    assert.deepEqual(calls, ['equip stone_shovel', 'dig dirt with stone_shovel', 'equip stone_pickaxe']);
});

test('a pickaxe in the off-hand is a tool all the same: it is brought to the hand, not left for a steak', () => {
    const steak = stack('cooked_beef', 6);
    const { bot } = stub([steak], steak, 1, PICKAXE);
    assert.equal(toolFor(bot, blockOf('stone') as never)?.name, 'stone_pickaxe');
});

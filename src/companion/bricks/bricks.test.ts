// The bricks against a stub of the game: enough to check what each refuses and what it asks
// the game to do. What the game then really does is only seen in a live world.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { activateBlock, breakBlock, placeBlock, useOnBlock } from './blocks.ts';
import { hold, toss, transform, useItem } from './items.ts';
import { kindsOf, look, say, wait } from './senses.ts';
import minecraftData from 'minecraft-data';
import type { BrickBot } from './types.ts';

interface Stub {
    bot: BrickBot;
    calls: string[];
    blocks: Map<string, string>;
    items: { name: string; count: number; type: number }[];
    /** How many meals the game ends before a mouthful. */
    uneaten: { count: number };
}

function stub(): Stub {
    const calls: string[] = [];
    const blocks = new Map<string, string>();
    const items: Stub['items'] = [];
    const uneaten = { count: 0 };
    const keyOf = (p: Vec3) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
    const blockAt = (p: Vec3) => {
        const name = blocks.get(keyOf(p)) ?? 'air';
        return { name, position: p.floored(), boundingBox: name === 'air' || name === 'water' ? 'empty' : 'block' };
    };
    let looked: Vec3 | null = null;
    const bot = {
        interrupt_code: false,
        output: '',
        entity: { position: new Vec3(0.5, 64, 0.5), height: 1.8 },
        health: 20,
        food: 18,
        oxygenLevel: 20,
        time: { timeOfDay: 1000 },
        heldItem: null as { name: string; count?: number } | null,
        registry: { itemsByName: { stick: { id: 1 }, cobblestone: { id: 2 } }, blocksByName: {} },
        inventory: { items: () => items, slots: [] as unknown[] },
        entities: {},
        blockAt,
        tool: { equipForBlock: async () => void calls.push('equip best tool') },
        dig: async (block: { position: Vec3 }) => void calls.push(`dig ${keyOf(block.position)}`),
        equip: async (item: { name: string }, where: string) => {
            calls.push(`equip ${item.name} ${where}`);
            bot.heldItem = item;
        },
        unequip: async () => void calls.push('unequip'),
        // Where the look was last put: a bucket is emptied into the cell in front of it.
        lookAt: async (at: Vec3) => void (looked = at),
        placeBlock: async (against: { position: Vec3 }, face: Vec3) => {
            calls.push(`place against ${keyOf(against.position)} face ${face.x},${face.y},${face.z}`);
            blocks.set(keyOf(against.position.plus(face)), bot.heldItem?.name ?? '?');
        },
        activateBlock: async (block: { position: Vec3 }) => void calls.push(`activate ${keyOf(block.position)}`),
        activateItem: () => {
            calls.push('activate item');
            // Looking at the middle of a top face: the water goes into the cell above it.
            if (bot.heldItem?.name === 'water_bucket' && looked) blocks.set(keyOf(new Vec3(Math.floor(looked.x), Math.round(looked.y), Math.floor(looked.z))), 'water');
        },
        deactivateItem: () => void calls.push('release item'),
        // A mouthful takes one off the stack, but for the meals the game ended at once (`uneaten` of them).
        consume: async () => {
            calls.push('consume');
            if (uneaten.count > 0) uneaten.count--;
            else if (bot.heldItem) bot.heldItem = { ...bot.heldItem, count: (bot.heldItem.count ?? 1) - 1 };
        },
        recipesFor: () => [],
        toss: async (type: number, _meta: null, count: number) => void calls.push(`toss ${type} x${count}`),
        chat: (text: string) => void calls.push(`chat ${text}`),
    };
    return { bot: bot as unknown as BrickBot, calls, blocks, items, uneaten };
}

test('break: the block; nothing to break, bedrock and what is out of reach are refused', async () => {
    const { bot, calls, blocks } = stub();
    blocks.set('1,64,0', 'stone').set('2,64,0', 'bedrock').set('30,64,0', 'stone');
    assert.deepEqual(await breakBlock(bot, { x: 1, y: 64, z: 0 }), { ok: true });
    assert.deepEqual(calls, ['dig 1,64,0']);
    assert.equal((await breakBlock(bot, { x: 1, y: 65, z: 0 })).ok, false);
    const bedrock = await breakBlock(bot, { x: 2, y: 64, z: 0 });
    assert.ok(!bedrock.ok && bedrock.why === 'refused');
    const far = await breakBlock(bot, { x: 30, y: 64, z: 0 });
    assert.ok(!far.ok && far.why === 'out_of_reach');
});

test('place: against the solid block that touches the cell, on the face that looks at it', async () => {
    const { bot, calls, blocks, items } = stub();
    items.push({ name: 'cobblestone', count: 3, type: 2 });
    blocks.set('1,63,0', 'dirt');
    assert.deepEqual(await placeBlock(bot, 'cobblestone', { x: 1, y: 64, z: 0 }), { ok: true });
    assert.deepEqual(calls, ['equip cobblestone hand', 'place against 1,63,0 face 0,1,0']);
    assert.equal(blocks.get('1,64,0'), 'cobblestone');
    // In mid-air there is nothing to place it against; without the item there is nothing to place.
    const floating = await placeBlock(bot, 'cobblestone', { x: 1, y: 67, z: 2 });
    assert.ok(!floating.ok && floating.why === 'refused');
    const missing = await placeBlock(bot, 'stick', { x: 1, y: 65, z: 0 });
    assert.ok(!missing.ok && missing.why === 'no_item');
});

test('use on a block: a bucket is emptied where the bot looks, anything else is applied to the block', async () => {
    const { bot, calls, blocks, items } = stub();
    items.push({ name: 'wooden_hoe', count: 1, type: 3 }, { name: 'water_bucket', count: 1, type: 4 });
    blocks.set('1,63,0', 'dirt');
    assert.deepEqual(await useOnBlock(bot, 'wooden_hoe', { x: 1, y: 63, z: 0 }), { ok: true });
    assert.deepEqual(await useOnBlock(bot, 'water_bucket', { x: 1, y: 63, z: 0 }), { ok: true });
    assert.deepEqual(calls, ['equip wooden_hoe hand', 'activate 1,63,0', 'equip water_bucket hand', 'activate item', 'release item']);
    const none = await useOnBlock(bot, 'shears', { x: 1, y: 63, z: 0 });
    assert.ok(!none.ok && none.why === 'no_item');
});

test('eat: a meal the game ended before a mouthful is begun again, and told when nothing is ever eaten', async () => {
    const { bot, calls, items, uneaten } = stub();
    items.push({ name: 'milk_bucket', count: 1, type: 2 });
    await hold(bot, 'milk_bucket');
    uneaten.count = 1;
    assert.deepEqual(await useItem(bot, 'eat'), { ok: true });
    assert.equal(calls.filter(call => call === 'consume').length, 2);
    uneaten.count = 5;
    const never = await useItem(bot, 'eat');
    assert.ok(!never.ok && never.why === 'refused');
});

test('activate: an empty hand on the block, and nothing on thin air', async () => {
    const { bot, calls, blocks } = stub();
    blocks.set('1,64,0', 'oak_door');
    assert.deepEqual(await activateBlock(bot, { x: 1, y: 64, z: 0 }), { ok: true });
    assert.deepEqual(calls, ['unequip', 'activate 1,64,0']);
    assert.equal((await activateBlock(bot, { x: 1, y: 66, z: 0 })).ok, false);
});

test('items: hold, eat, press, toss and craft say what is missing', async () => {
    const { bot, calls, items } = stub();
    items.push({ name: 'stick', count: 5, type: 1 });
    assert.equal((await useItem(bot, 'eat')).ok, false);
    assert.deepEqual(await hold(bot, 'stick'), { ok: true });
    assert.deepEqual(await useItem(bot, 'eat'), { ok: true });
    assert.deepEqual(await useItem(bot, 'press', 1), { ok: true });
    assert.deepEqual(await toss(bot, 'stick', 9), { ok: true });
    assert.deepEqual(calls, ['equip stick hand', 'consume', 'activate item', 'release item', 'toss 1 x5']);
    const absent = await hold(bot, 'cobblestone');
    assert.ok(!absent.ok && absent.why === 'no_item');
    const noRecipe = await transform(bot, 'cobblestone', 1);
    assert.ok(!noRecipe.ok && noRecipe.why === 'no_item');
    const unknown = await transform(bot, 'nonsense', 1);
    assert.ok(!unknown.ok && unknown.why === 'no_target');
});

test('senses: a glance at oneself, a word in the chat, a wait that can be cut short', async () => {
    const { bot, calls } = stub();
    assert.deepEqual(look(bot), { at: { x: 0, y: 64, z: 0 }, health: 20, food: 18, air: 20, light: 15, night: false, inHand: null });
    assert.deepEqual(say(bot, 'hello\nthere'), { ok: true });
    assert.deepEqual(calls, ['chat hello there']);
    assert.deepEqual(await wait(bot, 5), { ok: true });
    let ready = false;
    setTimeout(() => (ready = true), 20);
    assert.deepEqual(await wait(bot, () => ready, 2000), { ok: true });
    bot.interrupt_code = true;
    const cut = await wait(bot, () => false, 2000);
    assert.ok(!cut.ok && cut.why === 'interrupted');
});

test('a frame is known by what it holds: the elytra of an End ship is a framed_elytra', () => {
    const data = minecraftData('1.21.11');
    const frame = { name: 'item_frame', metadata: [] as unknown[] };
    frame.metadata[data.entitiesByName.item_frame!.metadataKeys!.indexOf('item')] = { itemId: data.itemsByName.elytra!.id, itemCount: 1 };
    assert.deepEqual(kindsOf({ registry: data as never }, frame), ['item_frame', 'framed_elytra']);
    assert.deepEqual(kindsOf({ registry: data as never }, { name: 'item_frame', metadata: [] }), ['item_frame']);
});

test('what is taken in hand out of the off-hand leaves the sword in the bags, not in the other hand', async () => {
    const { bot, calls } = stub();
    const steak = { name: 'cooked_beef', count: 29, type: 3, slot: 45 };
    // The bags: the sword held in the hotbar's first slot, one free slot further on, the steak in the off-hand.
    const slots: unknown[] = Array.from({ length: 46 }, () => null);
    slots[36] = { name: 'diamond_sword', count: 1, type: 4, slot: 36 };
    slots[45] = steak;
    Object.assign(bot.inventory, { slots, firstEmptyInventorySlot: () => 9 });
    Object.assign(bot, {
        moveSlotItem: async (from: number, to: number) => {
            calls.push(`move ${from} to ${to}`);
            [slots[from], slots[to]] = [slots[to], slots[from]];
            // The game hands a new stack for the slot: the one read before still says 45.
            slots[to] = { ...(slots[to] as object), slot: to };
        },
    });
    assert.deepEqual(await hold(bot, 'cooked_beef'), { ok: true });
    assert.deepEqual(calls, ['move 45 to 9', 'equip cooked_beef hand']);
    assert.equal((bot.heldItem as unknown as { slot: number }).slot, 9);
    assert.equal(slots[45], null);
});

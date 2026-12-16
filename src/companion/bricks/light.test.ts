// Light as the bot works it out, against a world made of names and the real game data: what
// the sky and the sources give, what stops them, and that a world that changed is seen changed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { forgetLight, lightAround, lightOf, skyAround } from './light.ts';
import type { BrickBot } from './types.ts';

const registry = minecraftData('1.21.6');

/** Solid rock from x -3 to 14, a tunnel two high cut along x from 0 to 10 at y 64, open sky from y 70 up. */
function cave(blocks: Record<string, string> = {}) {
    const map = new Map<string, string>();
    for (let x = 0; x <= 10; x++) for (const y of [64, 65]) map.set(`${x},${y},0`, 'air');
    for (const [key, name] of Object.entries(blocks)) map.set(key, name);
    const bot = {
        registry,
        game: { minY: -64, height: 384 },
        blockAt: (p: Vec3) => {
            // "furnace:lit", "oak_slab:type=top,waterlogged": a block with a state.
            const [name = 'air', state] = (map.get(`${p.x},${p.y},${p.z}`) ?? (p.y >= 70 ? 'air' : 'stone')).split(':');
            const properties = Object.fromEntries((state ? state.split(',') : []).map(part => (part.includes('=') ? part.split('=') : [part.replace('!', ''), !part.startsWith('!')])));
            // The light the chunk came with says daylight everywhere: nothing may read it.
            return { name, boundingBox: registry.blocksByName[name]?.boundingBox, light: 15, skyLight: 15, getProperties: () => properties };
        },
    } as unknown as BrickBot;
    const set = (key: string, name: string) => {
        map.set(key, name);
        forgetLight(bot);
    };
    const level = (x: number, y = 64) => lightAround(bot, { x, y, z: 0 });
    return { bot, set, level };
}

test('a light source lights what it reaches, one level lost a block, and nothing once it is taken away', () => {
    const { bot, set, level } = cave({ '0,64,0': 'torch', '6,64,0': 'stone', '6,65,0': 'stone' });
    assert.deepEqual([0, 1, 2, 5].map(x => level(x)), [14, 13, 12, 9]);
    // Nothing gets past the wall across the tunnel.
    assert.equal(level(7), 0);
    assert.deepEqual(lightOf(bot, { x: 1, y: 64, z: 0 }), { sky: 0, block: 13 });
    set('0,64,0', 'air');
    assert.equal(level(1), 0);
});

test('a source is what the game data says, and what its state says', () => {
    assert.equal(cave({ '0,63,0': 'glowstone' }).level(0), 14);
    assert.equal(cave({ '0,63,0': 'furnace:lit' }).level(0), 12);
    assert.equal(cave({ '0,63,0': 'furnace:!lit' }).level(0), 0);
    assert.equal(cave({ '0,64,0': 'campfire:!lit' }).level(1), 0);
    assert.equal(cave({ '0,64,0': 'campfire:lit' }).level(1), 14);
});

test('the sky comes down a shaft and walks from there, until a roof is put back', () => {
    const { bot, set, level } = cave();
    assert.equal(level(8), 0);
    assert.equal(skyAround(bot, { x: 8, y: 64, z: 0 }), 0);
    for (let y = 66; y <= 69; y++) set(`8,${y},0`, 'air');
    assert.deepEqual([8, 7, 10].map(x => level(x)), [15, 14, 13]);
    assert.equal(skyAround(bot, { x: 3, y: 64, z: 0 }), 10);
    set('8,69,0', 'stone');
    assert.equal(level(8), 0);
});

test('each share is told whole, even when the other one is the higher', () => {
    const { bot, set } = cave({ '7,64,0': 'torch' });
    for (let y = 66; y <= 69; y++) set(`3,${y},0`, 'air');
    // Four cells from the foot of the shaft, one from the torch.
    assert.deepEqual(lightOf(bot, { x: 6, y: 64, z: 0 }), { sky: 12, block: 13 });
    assert.equal(lightAround(bot, { x: 6, y: 64, z: 0 }), 13);
    assert.equal(skyAround(bot, { x: 6, y: 64, z: 0 }), 12);
    // Asked the other way round, with nothing kept from before.
    set('7,64,0', 'torch');
    assert.equal(lightAround(bot, { x: 6, y: 64, z: 0 }), 13);
    assert.equal(skyAround(bot, { x: 6, y: 64, z: 0 }), 12);
});

test('what is over a cell takes what the game says it takes: nothing for glass, one for a leaf, all for a slab', () => {
    const under = (roof: string) => {
        const { set, level } = cave();
        for (let y = 66; y <= 69; y++) set(`8,${y},0`, 'air');
        set('8,69,0', roof);
        return level(8, 68);
    };
    assert.equal(under('glass'), 15);
    // The leaf itself is at 14, the air under it at 13.
    assert.equal(under('oak_leaves'), 13);
    assert.equal(under('oak_slab:type=bottom'), 0);
    assert.equal(under('oak_slab:type=top'), 0);
    assert.equal(under('farmland'), 0);
});

test('a slab, a stair or tilled earth stops light by its whole faces only: it goes round them through the rest', () => {
    // A torch at one end of the tunnel, a block across it at x 3 on both rows.
    const across = (low: string, high = 'stone') => cave({ '0,64,0': 'torch', '3,64,0': low, '3,65,0': high }).level(4);
    assert.equal(across('stone'), 0);
    // Through the slab's open side, a level lost there as through air.
    assert.equal(across('oak_slab:type=bottom'), 10);
    assert.equal(across('farmland'), 10);
    assert.equal(across('stone_stairs:facing=north,half=bottom,shape=straight'), 10);
    // A stair's back faces the torch, or the other way: a whole face across the way.
    assert.equal(across('stone_stairs:facing=west,half=bottom,shape=straight'), 0);
    assert.equal(across('stone_stairs:facing=east,half=bottom,shape=straight'), 0);
    // An outer corner has no whole side.
    assert.equal(across('stone_stairs:facing=east,half=bottom,shape=outer_left'), 10);
    assert.equal(across('oak_slab:type=double'), 0);
    // Light from under a slab goes up through neither its base nor its top.
    const over = (slab: string) => cave({ '0,64,0': 'torch', '0,65,0': slab, '0,66,0': 'air', '1,65,0': 'stone', '1,64,0': 'stone' }).level(0, 66);
    assert.deepEqual([over('oak_slab:type=top'), over('oak_slab:type=bottom'), over('glass')], [0, 0, 12]);
});

test('where the world is not loaded there is no light to tell', () => {
    const { bot } = cave();
    const blind = { ...bot, blockAt: () => null } as unknown as BrickBot;
    assert.equal(lightAround(blind, { x: 0, y: 64, z: 0 }), null);
    assert.equal(skyAround(blind, { x: 0, y: 64, z: 0 }), null);
});

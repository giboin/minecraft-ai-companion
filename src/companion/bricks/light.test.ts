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
            // "furnace:lit": a block with a state.
            const [name = 'air', state] = (map.get(`${p.x},${p.y},${p.z}`) ?? (p.y >= 70 ? 'air' : 'stone')).split(':');
            // The light the chunk came with says daylight everywhere: nothing may read it.
            return { name, boundingBox: registry.blocksByName[name]?.boundingBox, light: 15, skyLight: 15, getProperties: () => (state ? { [state.replace('!', '')]: !state.startsWith('!') } : {}) };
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
    assert.equal(under('oak_slab'), 0);
});

test('where the world is not loaded there is no light to tell', () => {
    const { bot } = cave();
    const blind = { ...bot, blockAt: () => null } as unknown as BrickBot;
    assert.equal(lightAround(blind, { x: 0, y: 64, z: 0 }), null);
    assert.equal(skyAround(blind, { x: 0, y: 64, z: 0 }), null);
});

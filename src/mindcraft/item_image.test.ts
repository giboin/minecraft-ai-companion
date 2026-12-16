import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { test } from 'node:test';
import { type Assets, modelImage } from './item_image.ts';

const assets = createRequire(import.meta.url)('minecraft-assets')('26.1') as Assets & {
    itemsArray: Array<{ name: string }>;
    textureContent: Record<string, { texture?: string } | undefined>;
};

test('an item the game draws from its block model is given the image of what it is made of', () => {
    assert.equal(basename(modelImage(assets, 'oak_fence') ?? ''), 'oak_planks.png');
    assert.equal(basename(modelImage(assets, 'cobblestone_wall') ?? ''), 'cobblestone.png');
    assert.equal(basename(modelImage(assets, 'red_stained_glass_pane') ?? ''), 'red_stained_glass.png');
    assert.equal(basename(modelImage(assets, 'waxed_copper_bars') ?? ''), 'copper_bars.png');
    assert.equal(basename(modelImage(assets, 'compass') ?? ''), 'compass_00.png');
});

test('every item of the game but air has an image', () => {
    const imageless = assets.itemsArray
        .map(({ name }) => name)
        .filter(name => name !== 'air' && !assets.textureContent[name]?.texture
            && !existsSync(`${assets.directory}/items/${name}.png`) && !modelImage(assets, name));
    assert.deepEqual(imageless, []);
});

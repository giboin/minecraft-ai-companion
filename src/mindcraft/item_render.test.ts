import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import type { Assets } from './item_image.ts';
import { renderedImage } from './item_render.ts';
import { readPng } from './png.ts';

const assets = createRequire(import.meta.url)('minecraft-assets')('26.1') as Assets;

/** How many pixels of the image are drawn. */
function covered(image: Buffer): number {
    const { data } = readPng(image)!;
    let count = 0;
    for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha] > 0) count++;
    return count;
}

test('a fence is drawn as its posts and bars, thinner than a block of the planks it is made of', async () => {
    const fence = await renderedImage(assets, 'oak_fence');
    const planks = await renderedImage(assets, 'oak_planks');
    assert.ok(fence && planks);
    assert.ok(covered(fence) < covered(planks) * 0.6);
});

test('what the game shows flat in the bags is not drawn as a block', async () => {
    for (const name of ['torch', 'oak_sapling', 'ladder', 'rail', 'glass_pane']) assert.equal(await renderedImage(assets, name), undefined, name);
});

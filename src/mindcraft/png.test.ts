import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { readPng, writePng } from './png.ts';

const directory = (createRequire(import.meta.url)('minecraft-assets')('26.1') as { directory: string }).directory;

test('an image written is read back the same', () => {
    const data = Uint8Array.from({ length: 3 * 2 * 4 }, (_, index) => (index * 37) % 256);
    assert.deepEqual(readPng(writePng({ width: 3, height: 2, data })), { width: 3, height: 2, data });
});

test('a grey texture without alpha is clear where its tRNS says, as the overlay of a grass block side', () => {
    const overlay = readPng(readFileSync(`${directory}/blocks/grass_block_side_overlay.png`))!;
    const alphas = new Set(Array.from(overlay.data.filter((_, index) => index % 4 === 3)));
    assert.deepEqual([...alphas].sort(), [0, 255]);
});

import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** What `minecraft-assets` gives of a version: its folder of images and the block models of the game. */
export interface Assets {
    directory: string;
    blocksModels: Record<string, { textures?: Record<string, unknown> } | undefined>;
}

// The game draws some items in the bags from their block model and ships no flat image for them (a fence, a wall,
// a pane, iron bars): the model the inventory shows comes first, then the parts the block is built of.
const MODELS = ['_inventory', '', '_post', '_side', '_noside', '_floor', '_top'];
// A waxed block looks the same as the one under the wax; a compass is a picture per angle, the first one stands for it.
const LOOKALIKES: Array<[RegExp, string]> = [[/^waxed_/, ''], [/^(compass|recovery_compass|clock)$/, '$1_00']];

/** The path of the image an item is drawn with, from its block model, or undefined when the data has none. */
export function modelImage(assets: Assets, name: string): string | undefined {
    const names = [name, ...LOOKALIKES.filter(([from]) => from.test(name)).map(([from, to]) => name.replace(from, to))];
    for (const each of names) {
        const flat = join(assets.directory, 'items', `${each}.png`);
        if (each !== name && existsSync(flat)) return flat;
        for (const suffix of MODELS) {
            const textures = Object.entries(assets.blocksModels[each + suffix]?.textures ?? {});
            // The edge of a pane or of bars is the thin strip on top, not what the block shows.
            for (const [, texture] of textures.filter(([part]) => part !== 'edge')) {
                const sprite = typeof texture === 'string' ? texture : (texture as { sprite?: unknown })?.sprite;
                if (typeof sprite !== 'string' || sprite.startsWith('#')) continue;
                const [folder, file] = sprite.replace(/^minecraft:/, '').split('/');
                const path = join(assets.directory, folder === 'item' ? 'items' : 'blocks', `${file}.png`);
                if (existsSync(path)) return path;
            }
        }
    }
    return undefined;
}

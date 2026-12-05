// The game data, as plain tables. `minecraft-data` is a Node package, and what the companion needs
// from it is worked out by `src/companion/game_data.ts`: this writes down every answer that file can
// give, so that the Rust side holds the same `GameData` without reading the package.
import minecraftData from 'minecraft-data';
import { createGameData } from '../../src/companion/game_data.ts';
import type { BlockSource, MobSource, Recipe } from '../../src/companion/types.ts';

export interface GameDataDump {
    readonly version: string;
    /** Every item, in the order of the game: its stack size. */
    readonly items: Readonly<Record<string, number>>;
    /** Every block, and whether one walks through it. */
    readonly blocks: Readonly<Record<string, boolean>>;
    readonly recipes: Readonly<Record<string, readonly Recipe[]>>;
    readonly blockSources: Readonly<Record<string, readonly BlockSource[]>>;
    readonly mobSources: Readonly<Record<string, readonly MobSource[]>>;
    readonly smeltInputs: Readonly<Record<string, readonly string[]>>;
}

export function dumpGameData(version: string): GameDataDump {
    const data = createGameData(version);
    const raw = minecraftData(version);
    const items: Record<string, number> = {};
    const recipes: Record<string, readonly Recipe[]> = {};
    const blockSources: Record<string, readonly BlockSource[]> = {};
    const mobSources: Record<string, readonly MobSource[]> = {};
    const smeltInputs: Record<string, readonly string[]> = {};
    for (const item of data.itemNames()) {
        items[item] = data.stackSize(item);
        if (data.recipes(item).length > 0) recipes[item] = data.recipes(item);
        if (data.blockSources(item).length > 0) blockSources[item] = data.blockSources(item);
        if (data.mobSources(item).length > 0) mobSources[item] = data.mobSources(item);
        if (data.smeltInputs(item).length > 0) smeltInputs[item] = data.smeltInputs(item);
    }
    const blocks: Record<string, boolean> = {};
    for (const block of raw.blocksArray) blocks[block.name] = data.isWalkThrough(block.name);
    return { version, items, blocks, recipes, blockSources, mobSources, smeltInputs };
}

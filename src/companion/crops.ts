// What grows. One line per crop: the block in the field, the age at which it is ripe, what
// it is sown with, what it gives, and the ground it needs. Everything about farming reads
// this table: what the engine knows, the field the bot lays out, the harvest, the rules.
//
// A crop that is ripe and one that is still growing are the same block in the game, at a
// different age. To the engine they are two kinds of thing to see, named after the block:
// "wheat:ripe" is something to harvest, "wheat:growing" something to leave alone.
import type { BlockName, ItemName } from './types.ts';

export type Plot = 'tilled' | 'bank' | 'bed';

export interface Crop {
    readonly block: BlockName;
    /**
     * When it is ready: at a given `age` of the block, or, for a plant that grows as a stack
     * (sugar cane), any block of it that stands on another: the foot is left to grow back.
     */
    readonly ripe: number | 'stacked';
    /** What it is sown with. */
    readonly seed: ItemName;
    /** What a ripe one gives. */
    readonly gives: ItemName;
    /** The ground it is sown on; empty when the bot does not know how to sow it. */
    readonly ground: readonly BlockName[];
    /** True when it only takes with water right beside its ground: it cannot be sown before that water is there. */
    readonly wetBeside?: true;
    /**
     * How a field of it is laid out, null when the bot does not know how to grow it:
     *   tilled  earth turned with a hoe, a block of water every nine (wheat)
     *   bank    rows on either side of a channel of water, on plain ground (sugar cane)
     *   bed     a floor of the ground it needs, and nothing else (nether wart on soul sand)
     */
    readonly plot: Plot | null;
    /** True when it also grows by itself where anyone can come across it: then it is looked for by walking around. */
    readonly wild: boolean;
}

export const CROPS: readonly Crop[] = [
    { block: 'wheat', ripe: 7, seed: 'wheat_seeds', gives: 'wheat', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'carrots', ripe: 7, seed: 'carrot', gives: 'carrot', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'potatoes', ripe: 7, seed: 'potato', gives: 'potato', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'beetroots', ripe: 3, seed: 'beetroot_seeds', gives: 'beetroot', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'nether_wart', ripe: 3, seed: 'nether_wart', gives: 'nether_wart', ground: ['soul_sand'], plot: 'bed', wild: false },
    // On the side of a jungle tree: harvested, not sown back.
    { block: 'cocoa', ripe: 2, seed: 'cocoa_beans', gives: 'cocoa_beans', ground: [], plot: null, wild: false },
    // Along rivers and lakes, and wherever it is planted with water right beside its ground: cut
    // above the foot, which grows back by itself. The first ground listed is what is brought in over rock.
    {
        block: 'sugar_cane',
        ripe: 'stacked',
        seed: 'sugar_cane',
        gives: 'sugar_cane',
        ground: ['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'rooted_dirt', 'mud', 'moss_block', 'sand', 'red_sand'],
        plot: 'bank',
        wetBeside: true,
        wild: true,
    },
];

/**
 * Is this cell part of a field: a plant of a crop stands in it, or tilled earth lies under it?
 * Then nothing but that crop's seed goes there. Plain ground under sugar cane does not say so
 * by itself: the cane standing on it does.
 */
export const inAField = (cell: string | null, ground: string | null): boolean =>
    ground === 'farmland' || (cell !== null && CROPS.some(crop => crop.block === cell));

export type Stage = 'ripe' | 'growing';

export const kindOf = (crop: Crop, stage: Stage): string => `${crop.block}:${stage}`;

/** The crop and the stage a kind stands for; null for a plain block. */
export function cropKind(kind: string): { readonly crop: Crop; readonly stage: Stage } | null {
    const [block, stage] = kind.split(':');
    if (stage !== 'ripe' && stage !== 'growing') return null;
    const crop = CROPS.find(candidate => candidate.block === block);
    return crop ? { crop, stage } : null;
}

export const cropOfBlock = (block: string): Crop | undefined => CROPS.find(crop => crop.block === block);

/** The crop a word designates, whether it names the plant, what it gives or what it is sown with: "carrot", "carrots", "wheat_seeds". */
export function cropNamed(name: string): Crop | undefined {
    const word = name.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return CROPS.find(crop => [crop.block, crop.gives, crop.seed, `${crop.gives}s`, `${crop.gives}es`].includes(word));
}

/** Ripe or growing, from what the game says of the block: its age, and whether it stands on another of its kind. */
export function stageOf(crop: Crop, plant: { readonly age: number | null; readonly onItsOwnKind: boolean }): Stage {
    if (crop.ripe === 'stacked') return plant.onItsOwnKind ? 'ripe' : 'growing';
    return (plant.age ?? 0) >= crop.ripe ? 'ripe' : 'growing';
}

// What grows. One line per crop: the block in the field, the age at which it is ripe, what
// it is sown with, what it gives, and the ground it needs. Everything about farming reads
// this table: what the engine knows, the field the bot lays out, the harvest, the rules.
//
// A crop that is ripe and one that is still growing are the same block in the game, at a
// different age. To the engine they are two kinds of thing to see, named after the block:
// "wheat:ripe" is something to harvest, "wheat:growing" something to leave alone.
import type { BlockName, ItemName } from './types.ts';

export type Plot = 'tilled' | 'bank' | 'bed' | 'post' | 'trellis' | 'pond';

export interface Crop {
    readonly block: BlockName;
    /**
     * When it is ready: at a given `age` of the block, or, for a plant that grows as a stack
     * (sugar cane), any block of it that stands on another: the foot is left to grow back.
     * 'berries' for a vine that says itself when it bears some (glow berries).
     * 'other' for a plant that is never reaped itself: what is taken is another block, the fruit
     * beside a stem (see `bears`) or the tree a sapling turns into (see `becomes`).
     */
    readonly ripe: number | 'stacked' | 'other' | 'berries';
    /** What it is sown with. */
    readonly seed: ItemName;
    /** What a ripe one gives. */
    readonly gives: ItemName;
    /** The ground it is sown on; empty when the bot does not know how to sow it. */
    readonly ground: readonly BlockName[];
    /** Set for a plant that hangs on the side of a block instead of standing on ground (cocoa, on a jungle log): the blocks it takes on. The first one is what a post is made of. */
    readonly beside?: readonly BlockName[];
    /** Another name the game gives the plant: the block it is while freshly planted (a bamboo shoot), or the rest of a vine above its tip. */
    readonly sprout?: BlockName;
    /** What it turns into, when that is another block altogether (a sapling, into the logs of a tree): felled, it is sown back at its foot. */
    readonly becomes?: readonly BlockName[];
    /** Room it needs to grow: one plant every so many cells each way (a sapling every third). */
    readonly every?: number;
    /** Set when one alone never grows: it takes that many each way, side by side (a dark oak, two by two). `every` then counts from one such square to the next. */
    readonly square?: number;
    /** Set when it only holds out of the light (a mushroom): below that light level, unless it stands on one of those grounds. */
    readonly dim?: { readonly below: number; readonly unless: readonly BlockName[] };
    /** True when nothing may stand right beside it (cactus): a field of it is a checkerboard. */
    readonly apart?: true;
    /** Set for a plant that hangs under a block and grows downwards (glow berries): what a beam for it is made of, the first one brought in when there is none. */
    readonly under?: readonly BlockName[];
    /** True when what it bears is picked by hand and the plant stays (glow berries): it is neither broken nor sown back. */
    readonly picked?: true;
    /** True when it only takes with water right beside its ground: it cannot be sown before that water is there. */
    readonly wetBeside?: true;
    /**
     * How a field of it is laid out, null when the bot does not know how to grow it:
     *   tilled  earth turned with a hoe, a block of water every nine (wheat)
     *   bank    rows on either side of a channel of water, on plain ground (sugar cane)
     *   bed     a floor of the ground it needs, and nothing else (nether wart on soul sand)
     *   post    posts of what it hangs on, two blocks tall, a plant on every side of each (cocoa)
     *   trellis a beam held up at one end, the plants hanging under it (glow berries)
     *   pond    a basin two deep dug into the ground, a plant on its bottom under water (kelp)
     */
    readonly plot: Plot | null;
    /**
     * Set for a stem (melon, pumpkin): what it gives comes as a block of its own on the ground
     * beside it, and that block is taken like any other while the stem stays. `fruit` is that
     * block, `attached` what the stem turns into while a fruit hangs on it, `ground` what a
     * fruit can come out on. A field of it leaves every other row bare for the fruit.
     */
    readonly bears?: { readonly fruit: BlockName; readonly attached: BlockName; readonly ground: readonly BlockName[] };
    /** True when it also grows by itself where anyone can come across it: then it is looked for by walking around. */
    readonly wild: boolean;
    /**
     * Where what it is sown with turns up now and then, broken: the leaves of a tree (the default
     * for what `becomes` a tree), the plant itself for chorus. Null when nothing gives it back that way.
     */
    readonly foundIn?: BlockName | null;
    /** Set when it never grows by itself: only this item used on it makes it what it `becomes` (a fungus, with bone meal). */
    readonly grownWith?: ItemName;
    /** Set when a ripe one gives none of what it is sown with: that only comes from elsewhere (a sniffer digs the seeds up). */
    readonly spent?: true;
    /** Set when, ripe, it is another block altogether, which is broken like any other (a torchflower). */
    readonly turnsInto?: BlockName;
    /** True when it is only put down in water: its cell is filled with water first (kelp). */
    readonly inWater?: true;
}

/** The ground a melon or a pumpkin comes out on, beside its stem. The first one is what is brought in over rock. */
const FRUIT_GROUND: readonly BlockName[] = ['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'rooted_dirt', 'moss_block', 'mud', 'mycelium', 'farmland'];

/** Plain earth, for what grows on it without tilling. The first one is what is brought in over rock. */
const EARTH: readonly BlockName[] = ['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'rooted_dirt', 'moss_block', 'mud'];

/**
 * Trees. Nothing is reaped from a sapling: the tree it becomes is felled like any other, and it
 * is found again in the leaves.
 */
const tree = (wood: string, room: Pick<Crop, 'every' | 'square'>): Crop => ({
    block: `${wood}_sapling`,
    ripe: 'other',
    seed: `${wood}_sapling`,
    gives: `${wood}_sapling`,
    ground: EARTH,
    plot: 'bed',
    becomes: [`${wood}_log`],
    ...room,
    wild: false,
});

const TREES: readonly Crop[] = [
    ...['oak', 'birch', 'spruce', 'jungle', 'acacia', 'cherry'].map(wood => tree(wood, { every: 3 })),
    // The big ones only grow from four saplings in a square, and spread wider: three cells between two squares.
    ...['dark_oak', 'pale_oak'].map(wood => tree(wood, { every: 5, square: 2 })),
];

/** What kelp stands on: the firm blocks found where a pond is dug, and the floors of the sea. */
const KELP_FLOORS: readonly BlockName[] = [
    'dirt', 'grass_block', 'coarse_dirt', 'rooted_dirt', 'podzol', 'mycelium', 'mud', 'clay', 'sand', 'red_sand', 'gravel', 'stone', 'cobblestone',
    'deepslate', 'cobbled_deepslate', 'tuff', 'granite', 'diorite', 'andesite', 'calcite', 'sandstone', 'red_sandstone', 'terracotta', 'moss_block', 'snow_block',
];

export const CROPS: readonly Crop[] = [
    { block: 'wheat', ripe: 7, seed: 'wheat_seeds', gives: 'wheat', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'carrots', ripe: 7, seed: 'carrot', gives: 'carrot', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'potatoes', ripe: 7, seed: 'potato', gives: 'potato', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'beetroots', ripe: 3, seed: 'beetroot_seeds', gives: 'beetroot', ground: ['farmland'], plot: 'tilled', wild: false },
    { block: 'nether_wart', ripe: 3, seed: 'nether_wart', gives: 'nether_wart', ground: ['soul_sand'], plot: 'bed', wild: false },
    // Stems: the fruit grows beside them, on bare ground. Pumpkins lie about in the open; melons only in jungles.
    {
        block: 'melon_stem',
        ripe: 'other',
        seed: 'melon_seeds',
        gives: 'melon_slice',
        ground: ['farmland'],
        plot: 'tilled',
        bears: { fruit: 'melon', attached: 'attached_melon_stem', ground: FRUIT_GROUND },
        wild: false,
    },
    {
        block: 'pumpkin_stem',
        ripe: 'other',
        seed: 'pumpkin_seeds',
        gives: 'pumpkin',
        ground: ['farmland'],
        plot: 'tilled',
        bears: { fruit: 'pumpkin', attached: 'attached_pumpkin_stem', ground: FRUIT_GROUND },
        wild: true,
    },
    // Stacks, like sugar cane, cut above the foot. Bamboo starts as a shoot; a cactus breaks with anything beside it.
    { block: 'bamboo', ripe: 'stacked', seed: 'bamboo', gives: 'bamboo', ground: EARTH, plot: 'bed', sprout: 'bamboo_sapling', wild: false },
    { block: 'cactus', ripe: 'stacked', seed: 'cactus', gives: 'cactus', ground: ['sand', 'red_sand'], plot: 'bed', apart: true, wild: true },
    // A bush picked by taking it and sowing it back, like the plants of a field.
    { block: 'sweet_berry_bush', ripe: 3, seed: 'sweet_berries', gives: 'sweet_berries', ground: EARTH, plot: 'bed', wild: true },
    ...TREES,
    // On anything solid, out of the light. Taken as they are and not sown back: a colony spreads
    // by itself while it has room, no more than a handful to a patch, hence the gaps.
    ...['brown_mushroom', 'red_mushroom'].map(
        (block): Crop => ({ block, ripe: 0, seed: block, gives: block, ground: [], plot: 'bed', dim: { below: 13, unless: ['mycelium', 'podzol'] }, every: 3, wild: true }),
    ),
    // Under a ceiling, growing down: the berries are picked off the vine, which stays. The game calls
    // the tip of the vine and the rest of it by two names.
    {
        block: 'cave_vines',
        sprout: 'cave_vines_plant',
        ripe: 'berries',
        seed: 'glow_berries',
        gives: 'glow_berries',
        ground: [],
        under: ['cobblestone', 'stone', 'deepslate', 'cobbled_deepslate', 'dirt', 'moss_block', 'andesite', 'diorite', 'granite', 'tuff'],
        plot: 'trellis',
        picked: true,
        wild: false,
    },
    // The fungi of the Nether, each on its own nylium: taken as they are and sown back. One never
    // grows by itself: bone meal makes it a huge fungus, felled like a tree for its stems. Its wart
    // blocks give no fungus back: more of them sprout from the nylium, with bone meal too (see knowledge.ts).
    ...(['crimson', 'warped'] as const).map(
        (wood): Crop => ({
            block: `${wood}_fungus`,
            ripe: 0,
            seed: `${wood}_fungus`,
            gives: `${wood}_fungus`,
            ground: [`${wood}_nylium`],
            plot: 'bed',
            becomes: [`${wood}_stem`],
            foundIn: null,
            grownWith: 'bone_meal',
            every: 3,
            wild: true,
        }),
    ),
    // Vines of the Nether, stacks cut above the foot: twisting ones stand on anything and grow up,
    // weeping ones hang under anything and grow down. Tip and body go by two names.
    { block: 'twisting_vines', sprout: 'twisting_vines_plant', ripe: 'stacked', seed: 'twisting_vines', gives: 'twisting_vines', ground: [], plot: 'bed', wild: true },
    {
        block: 'weeping_vines',
        sprout: 'weeping_vines_plant',
        ripe: 'stacked',
        seed: 'weeping_vines',
        gives: 'weeping_vines',
        ground: [],
        under: ['netherrack', 'cobblestone', 'stone', 'deepslate', 'cobbled_deepslate', 'dirt', 'blackstone', 'basalt', 'nether_wart_block', 'crimson_nylium'],
        plot: 'trellis',
        wild: true,
    },
    // Under water, on the bottom of the sea, a stack cut above the foot, which grows back by itself.
    // Sown on the bottom of a pond, in water: the water over it is what it grows up into.
    // It stands on any firm block (not on water, nor on ice: a pond is not dug into a frozen lake). Earth comes first: what
    // is put down where the floor is missing.
    { block: 'kelp', sprout: 'kelp_plant', ripe: 'stacked', seed: 'kelp', gives: 'kelp', ground: KELP_FLOORS, plot: 'pond', inWater: true, wild: true },
    // On the end stone of the End, a flower that grows into a tree of chorus by itself: felled for
    // its fruit, the flowers on its tips falling with it are what it is sown back with.
    {
        block: 'chorus_flower',
        ripe: 'other',
        seed: 'chorus_flower',
        gives: 'chorus_fruit',
        ground: ['end_stone'],
        plot: 'bed',
        becomes: ['chorus_plant'],
        foundIn: 'chorus_plant',
        every: 3,
        wild: false,
    },
    // Their seeds only come from a sniffer's digging: a ripe one gives none back. A ripe pitcher is
    // still the crop, older; a torchflower is a flower of its own once grown.
    { block: 'pitcher_crop', ripe: 4, seed: 'pitcher_pod', gives: 'pitcher_plant', ground: ['farmland'], plot: 'tilled', spent: true, wild: false },
    { block: 'torchflower_crop', ripe: 'other', seed: 'torchflower_seeds', gives: 'torchflower', ground: ['farmland'], plot: 'tilled', turnsInto: 'torchflower', spent: true, wild: false },
    // On the side of a jungle tree, or of a jungle log stood up for it.
    { block: 'cocoa', ripe: 2, seed: 'cocoa_beans', gives: 'cocoa_beans', ground: [], beside: ['jungle_log', 'jungle_wood', 'stripped_jungle_log', 'stripped_jungle_wood'], plot: 'post', wild: false },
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
    ground === 'farmland' || (cell !== null && CROPS.some(crop => crop.block === cell || crop.bears?.attached === cell || crop.sprout === cell));

export type Stage = 'ripe' | 'growing';

export const kindOf = (crop: Crop, stage: Stage): string => `${crop.block}:${stage}`;

/** The crop and the stage a kind stands for; null for a plain block. */
export function cropKind(kind: string): { readonly crop: Crop; readonly stage: Stage } | null {
    const [block, stage] = kind.split(':');
    if (stage !== 'ripe' && stage !== 'growing') return null;
    const crop = CROPS.find(candidate => candidate.block === block);
    return crop ? { crop, stage } : null;
}

/** Where a sapling is found: in the leaves of the tree it becomes, unless the table says otherwise. Null when nowhere. */
export const leavesOf = (sapling: Crop): BlockName | null => (sapling.foundIn !== undefined ? sapling.foundIn : sapling.seed.endsWith('_sapling') ? sapling.seed.replace(/_sapling$/, '_leaves') : null);

/**
 * Of a plant that grows as a stack: which way its foot is, one cell up for what hangs and grows
 * down (weeping vines), one down otherwise; and whether a block is of that plant, tip or body.
 */
export const footSide = (crop: Crop): 1 | -1 => (crop.under ? 1 : -1);
export const ofPlant = (crop: Crop, block: string | null | undefined): boolean => block === crop.block || (block !== undefined && block !== null && block === crop.sprout);

/**
 * Whether a crop harvested is sown back on the spot. Not what never grows by itself and is its own seed (a fungus): put
 * back, it is the very thing just picked, and no harvest comes of it.
 */
export const sownBack = (crop: Crop): boolean => !(crop.grownWith && crop.seed === crop.gives);

export const cropOfBlock = (block: string): Crop | undefined => CROPS.find(crop => crop.block === block || crop.sprout === block);

/** What is said to grow, to the player: the fruit of a stem ("melon"), else what the plant gives. */
export const grownAs = (crop: Crop): string => crop.bears?.fruit ?? crop.gives;

/**
 * The word a field goes by, from the block sown in it: the one `cropNamed` reads back. A field of
 * stems is "pumpkins" to everyone, and what the model reads is what it writes next.
 */
export const fieldWord = (block: string): string => {
    const fruit = cropOfBlock(block)?.bears?.fruit;
    return fruit ? `${fruit}s` : block;
};

/** The four cells level with a cell, where what hangs on a side finds its hold. */
export const SIDES: readonly (readonly [dx: number, dz: number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** The stem a block is the fruit of: a melon is a plain block to break, and yet it grows where it was sown. */
export const cropBearing = (block: string): Crop | undefined => CROPS.find(crop => crop.bears?.fruit === block || crop.turnsInto === block);

/** The crop a kind of thing to see comes down to: a plant at a stage ("wheat:ripe"), or the fruit of a stem ("melon"). */
export const cropSeenAs = (kind: string): Crop | undefined => cropKind(kind)?.crop ?? cropBearing(kind);

/**
 * The crop a word designates, whether it names the plant, what it gives or what it is sown with: "carrot", "carrots", "wheat_seeds".
 * A fruit that is a block of its own only names its crop in the plural: "pumpkins" are grown, a "pumpkin" is a block to build with.
 */
export function cropNamed(name: string): Crop | undefined {
    const word = name.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return CROPS.find(crop =>
        (crop.ripe === 'other'
            ? [crop.block, crop.seed, ...(crop.bears ? [`${crop.bears.fruit}s`, ...(crop.gives === crop.bears.fruit ? [] : [crop.gives])] : []), ...(crop.turnsInto ? [`${crop.turnsInto}s`] : [])]
            : [crop.block, crop.gives, crop.seed, `${crop.gives}s`, `${crop.gives}es`]
        ).includes(word),
    );
}

/** Ripe or growing, from what the game says of the block: its age, and whether it stands on another of its kind. */
export function stageOf(crop: Crop, plant: { readonly age: number | null; readonly onItsOwnKind: boolean; readonly berries?: boolean }): Stage {
    if (crop.ripe === 'berries') return plant.berries ? 'ripe' : 'growing';
    if (crop.ripe === 'other') return 'growing';
    if (crop.ripe === 'stacked') return plant.onItsOwnKind ? 'ripe' : 'growing';
    return (plant.age ?? 0) >= crop.ripe ? 'ripe' : 'growing';
}

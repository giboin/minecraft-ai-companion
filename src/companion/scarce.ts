// What is not found by looking around: it lies far away, in a place that has to be searched
// for (a village, a swamp), or somewhere the bot cannot go yet (the Nether). One line per
// kind of block or creature. The engine never goes after these on its own: asked for one, it
// says where it comes from and that a long search is not something it is good at, and waits
// to be told to go anyway ("search"). What cannot be reached at all is said so.
//
// A new rarity is a line here: where it is, and what stands in the way if anything. What the
// other dimensions alone hold is two lists further down, a name each: without them the bot
// walks this world over looking for netherrack or a dragon egg.
import type { ItemName } from './types.ts';

export interface Scarce {
    /** The block (or the crop at a stage) or the creature it comes from. */
    readonly kind: string;
    readonly item: ItemName;
    readonly mob?: true;
    /** Where it is found, as said to the player. */
    readonly where: string;
    /** Set when even a long search will not do: what the bot cannot do yet. */
    readonly beyond?: string;
    /** For a creature: how tough it is. */
    readonly health?: number;
}

const NO_NETHER = 'I cannot find my way around the Nether yet';
const NO_END = 'I cannot get to the End yet';

/**
 * The blocks only the Nether has, in its ground and in what is built there (fortresses,
 * bastions). Written with what breaking one gives when that is not the block itself. Left out:
 * what this world has too, even seldom enough (magma, crying obsidian, smooth basalt in geodes).
 */
const NETHER_BLOCKS: readonly (string | readonly [kind: string, gives: ItemName])[] = [
    'netherrack',
    ['crimson_nylium', 'netherrack'],
    ['warped_nylium', 'netherrack'],
    'soul_sand',
    'soul_soil',
    'basalt',
    'blackstone',
    'gilded_blackstone',
    ['glowstone', 'glowstone_dust'],
    ['nether_quartz_ore', 'quartz'],
    ['nether_gold_ore', 'gold_nugget'],
    'ancient_debris',
    'crimson_stem',
    'warped_stem',
    'crimson_fungus',
    'warped_fungus',
    'crimson_roots',
    'warped_roots',
    'nether_sprouts',
    'weeping_vines',
    'twisting_vines',
    'nether_wart_block',
    'warped_wart_block',
    'shroomlight',
    'nether_bricks',
    'cracked_nether_bricks',
    'chiseled_nether_bricks',
    'nether_brick_fence',
    'nether_brick_stairs',
    'polished_blackstone_bricks',
    'cracked_polished_blackstone_bricks',
];

/** Likewise for the End: its ground, what grows on it, and what its cities and ships are made of. */
const END_BLOCKS: readonly (string | readonly [kind: string, gives: ItemName])[] = [
    'end_stone',
    'dragon_egg',
    'chorus_plant',
    'chorus_flower',
    'end_stone_bricks',
    'purpur_block',
    'purpur_pillar',
    'purpur_stairs',
    'purpur_slab',
    'end_rod',
    'dragon_head',
];

const elsewhere = (blocks: typeof NETHER_BLOCKS, where: string, beyond: string): Scarce[] =>
    blocks.map(block => (typeof block === 'string' ? { kind: block, item: block, where, beyond } : { kind: block[0], item: block[1], where, beyond }));

export const SCARCE: readonly Scarce[] = [
    { kind: 'carrots:ripe', item: 'carrot', where: 'the fields of a village' },
    { kind: 'potatoes:ripe', item: 'potato', where: 'the fields of a village' },
    { kind: 'beetroots:ripe', item: 'beetroot', where: 'the fields of a village' },
    { kind: 'melon', item: 'melon_slice', where: 'a jungle' },
    { kind: 'bamboo:ripe', item: 'bamboo', where: 'a jungle' },
    { kind: 'cave_vines:ripe', item: 'glow_berries', where: 'a lush cave, deep underground' },
    { kind: 'cocoa:ripe', item: 'cocoa_beans', where: 'the trees of a jungle' },
    { kind: 'slime', item: 'slime_ball', mob: true, health: 16, where: 'a swamp at night, or caves deep underground' },
    { kind: 'nether_wart:ripe', item: 'nether_wart', where: 'a fortress in the Nether', beyond: NO_NETHER },
    ...elsewhere(NETHER_BLOCKS, 'the Nether', NO_NETHER),
    ...elsewhere(END_BLOCKS, 'the End', NO_END),
];

export const scarceKind = (kind: string): Scarce | undefined => SCARCE.find(entry => entry.kind === kind);

/** How many exploration hops a search that was agreed to may take, against a dozen for an ordinary look around. */
export const FAR_HOPS = 60;

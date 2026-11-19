// What is not found by looking around: it lies far away, in a place that has to be searched
// for (a village, a swamp), or somewhere the bot cannot go yet (the Nether). One line per
// kind of block or creature. The engine never goes after these on its own: asked for one, it
// says where it comes from and that a long search is not something it is good at, and waits
// to be told to go anyway ("search"). What cannot be reached at all is said so.
//
// A new rarity is a line here: where it is, and what stands in the way if anything.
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

export const SCARCE: readonly Scarce[] = [
    { kind: 'carrots:ripe', item: 'carrot', where: 'the fields of a village' },
    { kind: 'potatoes:ripe', item: 'potato', where: 'the fields of a village' },
    { kind: 'beetroots:ripe', item: 'beetroot', where: 'the fields of a village' },
    { kind: 'melon', item: 'melon_slice', where: 'a jungle' },
    { kind: 'bamboo:ripe', item: 'bamboo', where: 'a jungle' },
    { kind: 'cave_vines:ripe', item: 'glow_berries', where: 'a lush cave, deep underground' },
    { kind: 'cocoa:ripe', item: 'cocoa_beans', where: 'the trees of a jungle' },
    { kind: 'slime', item: 'slime_ball', mob: true, health: 16, where: 'a swamp at night, or caves deep underground' },
    { kind: 'nether_wart:ripe', item: 'nether_wart', where: 'a fortress in the Nether', beyond: 'I cannot find my way around the Nether yet' },
    { kind: 'soul_sand', item: 'soul_sand', where: 'the Nether', beyond: 'I cannot find my way around the Nether yet' },
];

export const scarceKind = (kind: string): Scarce | undefined => SCARCE.find(entry => entry.kind === kind);

/** How many exploration hops a search that was agreed to may take, against a dozen for an ordinary look around. */
export const FAR_HOPS = 60;

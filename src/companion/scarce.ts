// What is not found by looking around: it lies far away, in a place that has to be searched
// for (a village, a swamp), or somewhere the bot cannot go yet (the Nether). One line per
// kind of block or creature. The engine never goes after these on its own: asked for one, it
// says where it comes from and that a long search is not something it is good at, and waits
// to be told to go anyway ("search"). What cannot be reached at all is said so.
//
// A new rarity is a line here: where it is, and what stands in the way if anything. What the
// other dimensions alone hold is lists further down, a name each: without them the bot
// walks this world over looking for netherrack or a dragon egg. A rarity of another world than
// the bot's is out of reach until the player sends it there; once in that world it is an
// ordinary scarce thing (searched for when agreed to), the Nether being a place the bot can go to.
import type { ItemName } from './types.ts';

export interface Scarce {
    /** The block (or the crop at a stage) or the creature it comes from. */
    readonly kind: string;
    readonly item: ItemName;
    readonly mob?: true;
    /** Where it is found, as said to the player. */
    readonly where: string;
    /** The dimension it lies in; the overworld when left out. */
    readonly world?: string;
    /** Set when even a long search will not do: what the bot cannot do yet. */
    readonly beyond?: string;
    /** For a creature: how tough it is. */
    readonly health?: number;
    /** Where to head for when nothing of it is in sight: the engine's own reading of `where`, which is only words. */
    readonly habitat?: Habitat;
    /** Other worlds where it is found too, often more easily, and where to head for there. */
    readonly also?: readonly { readonly world: string; readonly habitat?: Habitat }[];
}

/**
 * What a far search heads for before it spirals. Either may be left out; both are hints, never promises:
 * a search that finds neither goes on as a blind spiral.
 */
export interface Habitat {
    /** Words each found in a biome's name ("jungle" is also sparse_jungle and bamboo_jungle): the nearest biome with one is headed for. */
    readonly biomes?: readonly string[];
    /** A structure the seed tools know (village, nether_fortress...), headed for only when the seed is known. */
    readonly structure?: string;
    /** A height to go down to once at the structure's column, for what only lives underground (a slime chunk's slimes, below 40). */
    readonly below?: number;
    /** Out on the outer islands of the End, a void away from its main island: gone to through a gateway (`END_VOID`, knowledge.ts). */
    readonly beyondVoid?: true;
    /**
     * What the structure is built of: with some of it in sight the bot is there, and what lives in it is looked for around, as a
     * player walks the halls of a fortress for its wither skeletons, with no long search to agree to. Without it, a bot in the
     * fortress that had killed the one in sight gave the farm up.
     */
    readonly builtOf?: readonly string[];
}

/**
 * The blocks only the Nether has, in its ground. Written with what breaking one gives when that
 * is not the block itself. Left out: what this world has too, even seldom enough (magma, crying
 * obsidian, smooth basalt in geodes).
 */
const NETHER_BLOCKS: readonly (string | readonly [kind: string, gives: ItemName])[] = [
    'netherrack',
    ['crimson_nylium', 'netherrack'],
    ['warped_nylium', 'netherrack'],
    'soul_sand',
    'soul_soil',
    'basalt',
    'blackstone',
    ['glowstone', 'glowstone_dust'],
    ['nether_quartz_ore', 'quartz'],
    ['nether_gold_ore', 'gold_nugget'],
    'ancient_debris',
    'crimson_stem',
    'warped_stem',
    ['crimson_fungus:ripe', 'crimson_fungus'],
    ['warped_fungus:ripe', 'warped_fungus'],
    'crimson_roots',
    'warped_roots',
    'nether_sprouts',
    ['weeping_vines:ripe', 'weeping_vines'],
    ['twisting_vines:ripe', 'twisting_vines'],
    'nether_wart_block',
    'warped_wart_block',
    'shroomlight',
];

/** What a fortress is built of: it is looked for by walking the Nether until one is in sight. */
const FORTRESS_BLOCKS: typeof NETHER_BLOCKS = ['nether_bricks', 'cracked_nether_bricks', 'chiseled_nether_bricks', 'nether_brick_fence', 'nether_brick_stairs'];

/** And a bastion (blackstone itself is also the ground of the basalt deltas, so it stays above). */
const BASTION_BLOCKS: typeof NETHER_BLOCKS = ['gilded_blackstone', 'polished_blackstone_bricks', 'cracked_polished_blackstone_bricks'];

/** Likewise for the End: its ground, what grows on it, and what its cities and ships are made of. */
const END_BLOCKS: readonly (string | readonly [kind: string, gives: ItemName])[] = [
    'end_stone',
    'dragon_egg',
    ['chorus_plant', 'chorus_fruit'],
    'end_stone_bricks',
    'purpur_block',
    'purpur_pillar',
    'purpur_stairs',
    'purpur_slab',
    'end_rod',
    'dragon_head',
];

/** The biome of the Nether each of its blocks is found in, by a word of the biome's name; what is left out is everywhere there (netherrack, glowstone, ores). */
const NETHER_BIOMES: Readonly<Record<string, string | readonly string[]>> = {
    crimson_nylium: 'crimson',
    crimson_stem: 'crimson',
    'crimson_fungus:ripe': 'crimson',
    crimson_roots: 'crimson',
    'weeping_vines:ripe': 'crimson',
    nether_wart_block: 'crimson',
    warped_nylium: 'warped',
    warped_stem: 'warped',
    'warped_fungus:ripe': 'warped',
    warped_roots: 'warped',
    nether_sprouts: 'warped',
    'twisting_vines:ripe': 'warped',
    warped_wart_block: 'warped',
    soul_soil: 'soul_sand_valley',
    soul_sand: 'soul_sand_valley',
    basalt: 'basalt_deltas',
    blackstone: 'basalt_deltas',
    shroomlight: ['crimson', 'warped'],
};

const elsewhere = (blocks: typeof NETHER_BLOCKS, where: string, world: string, beyond?: string, habitat?: Habitat): Scarce[] =>
    blocks.map(block => {
        const kind = typeof block === 'string' ? block : block[0];
        const biome = world === 'the_nether' ? NETHER_BIOMES[kind] : undefined;
        const lives = habitat ?? (biome ? { biomes: typeof biome === 'string' ? [biome] : biome } : undefined);
        return { kind, item: typeof block === 'string' ? block : block[1], where, world, ...(beyond ? { beyond } : {}), ...(lives ? { habitat: lives } : {}) };
    });

const VILLAGE: Habitat = { structure: 'village' };
const JUNGLE: Habitat = { biomes: ['jungle'] };
const FORTRESS: Habitat = { structure: 'nether_fortress', builtOf: FORTRESS_BLOCKS.map(block => (typeof block === 'string' ? block : block[0])) };
// Trial chambers lie between forty and twenty blocks under the sea's level, built of tuff bricks and copper; a trial spawner
// or a vault in sight says the bot is in them.
const TRIAL_CHAMBERS: Habitat = { structure: 'trial_chambers', below: -20, builtOf: ['trial_spawner', 'vault', 'tuff_bricks', 'chiseled_tuff_bricks', 'polished_tuff'] };

// A woodland mansion stands in a dark forest, often thousands of blocks away, built of dark oak planks and birch: neither is
// laid down by the world elsewhere in a dark forest, so either in sight says the bot is at it, and its evokers are looked for
// room by room.
const MANSION: Habitat = { structure: 'woodland_mansion', biomes: ['dark_forest'], builtOf: ['dark_oak_planks', 'birch_planks', 'dark_oak_stairs', 'cobblestone_stairs'] };

export const SCARCE: readonly Scarce[] = [
    { kind: 'carrots:ripe', item: 'carrot', where: 'the fields of a village', habitat: VILLAGE },
    { kind: 'potatoes:ripe', item: 'potato', where: 'the fields of a village', habitat: VILLAGE },
    { kind: 'beetroots:ripe', item: 'beetroot', where: 'the fields of a village', habitat: VILLAGE },
    { kind: 'melon', item: 'melon_slice', where: 'a jungle', habitat: JUNGLE },
    { kind: 'bamboo:ripe', item: 'bamboo', where: 'a jungle', habitat: JUNGLE },
    { kind: 'kelp:ripe', item: 'kelp', where: 'the bottom of the sea', habitat: { biomes: ['ocean'] } },
    { kind: 'cave_vines:ripe', item: 'glow_berries', where: 'a lush cave, deep underground' },
    { kind: 'cocoa:ripe', item: 'cocoa_beans', where: 'the trees of a jungle', habitat: JUNGLE },
    // The mountains' stone shows it high up, on the surface; it is not dug for.
    { kind: 'emerald_ore', item: 'emerald', where: 'the mountains, high up', habitat: { biomes: ['windswept', 'peaks', 'slopes', 'meadow', 'grove', 'mountains', 'extreme_hills'] } },
    { kind: 'slime', item: 'slime_ball', mob: true, health: 16, where: 'a swamp at night, or caves deep underground', habitat: { structure: 'slime_chunk', below: 30, biomes: ['swamp'] } },
    { kind: 'nether_wart:ripe', item: 'nether_wart', where: 'a fortress in the Nether', world: 'the_nether', habitat: FORTRESS },
    ...elsewhere(NETHER_BLOCKS, 'the Nether', 'the_nether'),
    ...elsewhere(FORTRESS_BLOCKS, 'a fortress in the Nether', 'the_nether', undefined, FORTRESS),
    ...elsewhere(BASTION_BLOCKS, 'a bastion in the Nether', 'the_nether', undefined, { structure: 'bastion_remnant' }),
    ...elsewhere(END_BLOCKS, 'the End', 'the_end'),
    // Flies about a fortress of the Nether and shoots fire: what brewing and eyes of ender start from.
    { kind: 'blaze', item: 'blaze_rod', mob: true, health: 20, where: 'a fortress in the Nether', world: 'the_nether', habitat: FORTRESS },
    // Made by the trial spawners of trial chambers only, a few a waking: a spawner wakes as a player comes near, and once its
    // breezes are beaten it rests for half an hour (compositions/explore.ts walks up to one that is ready).
    { kind: 'breeze', item: 'breeze_rod', mob: true, health: 30, where: 'the trial spawners of trial chambers, deep underground', habitat: TRIAL_CHAMBERS },
    // The spawner itself, which ominous chambers are fought at (a heavy core): no walk on the surface comes upon one, but the ground
    // under it loads with its chunk, and the bot notes it then (compositions/sightings.ts) and digs down to it, as a player who saw
    // tuff and copper at the side of a cave goes down there. The seed, when known, says where without the walk.
    { kind: 'trial_spawner', item: 'trial_spawner', where: 'trial chambers, deep underground', habitat: TRIAL_CHAMBERS },
    // Stands in the rooms of a woodland mansion, two or so a mansion, among vindicators: it calls up fangs from the ground and vexes
    // that fly through walls. It always drops a totem of undying. A raid's last wave brings one too (`raided`, knowledge.ts).
    { kind: 'evoker', item: 'totem_of_undying', mob: true, health: 24, where: 'the rooms of a woodland mansion, in a dark forest often thousands of blocks away', habitat: MANSION },
    // Walks the halls of a fortress of the Nether, a stone sword in hand, and withers what it strikes. Its skull drops by
    // luck alone (RARE_DROPS, knowledge.ts): it is farmed a kill at a time, in the fortress.
    { kind: 'wither_skeleton', item: 'wither_skeleton_skull', mob: true, health: 20, where: 'a fortress in the Nether', world: 'the_nether', habitat: FORTRESS },
    // A drowned keeps to the water of the seas and rivers, one in sixteen with a trident in hand (bricks.kindsOf names it by
    // it); only that one can drop it, by luck alone (RARE_DROPS, knowledge.ts). By day it stays down and leaves alone whoever
    // is not in the water; at night it comes up to the shore after anyone.
    { kind: 'drowned_with_trident', item: 'trident', mob: true, health: 20, where: 'the seas and rivers, held by about one drowned in sixteen', habitat: { biomes: ['ocean', 'river'] } },
    // Out in the dark anywhere, never many at once; struck, it turns and teleports about. What eyes of ender are made of.
    // The warped forests of the Nether are full of them, day and night: only striders and they spawn there (AltoClef's way).
    {
        kind: 'enderman',
        item: 'ender_pearl',
        mob: true,
        health: 40,
        where: 'the dark at night, anywhere, a few at a time; in the Nether, many in its warped forests',
        // The End swarms with them, on every island.
        also: [{ world: 'the_nether', habitat: { biomes: ['warped_forest'] } }, { world: 'the_end' }],
    },
    // Hung in an item frame at the stern of an End ship, beside an End city of the outer islands: the frame is struck, and the
    // elytra it holds drops (bricks.kindsOf names a frame by what it holds). One ship in a few cities, so the search goes on
    // from one city to the next. A frame elsewhere is somebody's display, never struck (the rule `displays`).
    {
        kind: 'framed_elytra',
        item: 'elytra',
        mob: true,
        health: 1,
        where: 'the ship beside an End city, on the outer islands of the End (through a gateway, which opens once the dragon is dead, by throwing an ender pearl into it)',
        world: 'the_end',
        habitat: { structure: 'end_city', beyondVoid: true },
    },
    // Sits in the walls and on the towers of an End city, a block in a purple shell: its bullets lift whoever they strike. One
    // kill in two drops a shell (RARE_DROPS, knowledge.ts). Some of the city's purpur in sight says the bot is in one, and the
    // shulkers are looked for around, tower by tower, with no long search to agree to.
    {
        kind: 'shulker',
        item: 'shulker_shell',
        mob: true,
        health: 30,
        where: 'the walls and towers of an End city, on the outer islands of the End (through a gateway, which opens once the dragon is dead, by throwing an ender pearl into it)',
        world: 'the_end',
        habitat: { structure: 'end_city', beyondVoid: true, builtOf: ['purpur_block', 'purpur_pillar', 'purpur_stairs', 'end_stone_bricks', 'end_rod'] },
    },
];

/**
 * The heights a biome is read at, by the seed and by the loaded chunks alike. The terrain is part of the climate since 1.18, so
 * a peak is only a peak high up and the other biomes are read at the ground: the first of the two to match is the answer.
 */
export const BIOME_HEIGHTS = [64, 140] as const;
/** The nether's biomes do not change with the height the way the overworld's do: one reading is enough. */
export const NETHER_HEIGHTS = [64] as const;

/** The habitat of what a search looks for in the world the bot is in: the first of the kinds that has one there. */
export const habitatOf = (kinds: readonly string[], dimension: string): Habitat | undefined =>
    kinds
        .map(kind => scarceKind(kind))
        .map(rare => rare?.also?.find(other => other.world === dimension)?.habitat ?? ((rare?.world ?? 'overworld') === dimension ? rare?.habitat : undefined))
        .find(habitat => habitat !== undefined);

/** Does a biome name hold one of the words of a habitat ("minecraft:" and capitals ignored)? */
export const inBiome = (biome: string | null, words: readonly string[]): boolean => biome !== null && words.some(word => biome.toLowerCase().includes(word));

export const scarceKind = (kind: string): Scarce | undefined => SCARCE.find(entry => entry.kind === kind);

/** Is the bot where this rarity lives: some of what its structure is built of in sight (`visible`, by kind)? */
export const inHabitat = (rare: Scarce, visible: Readonly<Record<string, unknown>>): boolean => (rare.habitat?.builtOf ?? []).some(block => visible[block] !== undefined);

/** How many exploration hops a search that was agreed to may take, against a dozen for an ordinary look around. */
export const FAR_HOPS = 60;

const WORLD_NAMES: Readonly<Record<string, string>> = { overworld: 'the overworld', the_nether: 'the Nether', the_end: 'the End' };

/**
 * What keeps the bot from getting this where it is, or undefined when a search can be made.
 * Another world than its own is out of reach until a portal is crossed, and the player is the one
 * who sends it through.
 */
export function whyBeyond(rare: Scarce, dimension: string): string | undefined {
    if (rare.beyond) return rare.beyond;
    const lies = rare.world ?? 'overworld';
    if (lies === dimension || rare.also?.some(other => other.world === dimension)) return undefined;
    const name = (world: string) => WORLD_NAMES[world] ?? world;
    return `I am in ${name(dimension)}, not ${name(lies)}, and I only cross a portal when the player asks me to`;
}

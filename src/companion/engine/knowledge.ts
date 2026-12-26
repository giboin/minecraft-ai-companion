// What the engine knows of the game, read once from the game data.
import { CROPS, kindOf, leavesOf } from '../crops.ts';
import { LIVESTOCK } from '../livestock.ts';
import { EXPLORER_MAP_NAMES, EXPLORER_MAPS, MAP_BOUGHT_WITH, MAP_SELLER } from '../charts.ts';
import { BREWS } from '../potions.ts';
import { SCARCE } from '../scarce.ts';
import type { GameData } from '../types.ts';
import type { BlockUse, Bottled, Catch, Drop, EntityUse, Knowledge, Mob, Recipe, Smithing } from './model.ts';
import type { SummonShape } from '../types.ts';

// What minecraft-data does not say: how tough the animals are.
const ANIMAL_HEALTH: Readonly<Record<string, number>> = { cow: 10, mooshroom: 10, pig: 10, sheep: 8, chicken: 4, rabbit: 3 };
const DEFAULT_HEALTH = 10;

const WEAPONS: Readonly<Record<string, number>> = {
    wooden_sword: 4,
    stone_sword: 5,
    iron_sword: 6,
    diamond_sword: 7,
    netherite_sword: 8,
};

// What shoots, and what it shoots: compositions/archery.ts draws it.
const LAUNCHERS: Readonly<Record<string, readonly string[]>> = {
    bow: ['arrow', 'spectral_arrow', 'tipped_arrow'],
};

// What the smelting skill accepts as fuel, with the number of items one unit smelts.
const FUELS: readonly { readonly match: (item: string) => boolean; readonly smelts: number }[] = [
    { match: item => item === 'coal' || item === 'charcoal', smelts: 8 },
    { match: item => item.endsWith('_planks') || /^(?!stripped_).*_log$/.test(item), smelts: 1.5 },
];

// Where a miner goes for each ore. The deepslate variant of an ore is looked for at the same place.
// Rock itself is on the list: under grass and dirt it is reached by going down, not by walking around.
// Lava is there too: it lies in lakes at the bottom of the world, and is what obsidian is made from.
// Its level is the bottom itself: the gallery runs a few blocks above it (LEVEL_SLACK), where the lakes are.
// Ancient debris is the nether's: it lies at the height where it is most often found there (the prospector only goes for it in that world).
const DIG_LEVELS: Readonly<Record<string, number>> = { stone: 40, deepslate: -10, lava: -60, ancient_debris: 15 };

/**
 * What a creature drops only now and then, and what each level of looting on the blade that kills it adds to the chance: the
 * game data leaves these out (too rare to plan on), but a player farms them all the same, a kill at a time. The chance is
 * the game's loot table (`random_chance_with_enchanted_bonus`).
 */
export const RARE_DROPS: Readonly<Record<string, Readonly<Record<string, { readonly chance: number; readonly perLooting: number }>>>> = {
    // The skull of a wither skeleton, three of which call up the wither: one kill in forty, one in eighteen with looting III.
    wither_skeleton: { wither_skeleton_skull: { chance: 0.025, perLooting: 0.01 } },
    // The trident a drowned holds (the game's drop chance of what is held): one kill in twelve, one in nine with looting III.
    drowned_with_trident: { trident: { chance: 0.085, perLooting: 0.01 } },
    // A shulker's shell: one kill in two, a sixteenth more for each level of looting.
    shulker: { shulker_shell: { chance: 0.5, perLooting: 0.0625 } },
};

/** The chance that one kill drops `item`, with a blade of that level of looting; undefined for what every kill drops. */
export function dropChance(mob: Mob, item: string, looting = 0): number | undefined {
    const per = mob.looting?.[item];
    const base = mob.drops[item];
    return per === undefined || base === undefined ? undefined : base + per * looting;
}

// Drops the game data leaves out because they are a matter of luck.
const CHANCE_DROPS: readonly { readonly block: string; readonly item: string }[] = [
    { block: 'gravel', item: 'flint' },
    ...['short_grass', 'fern', 'tall_grass', 'large_fern'].map(block => ({ block, item: 'wheat_seeds' })),
    // A chorus plant gives a fruit one time in two.
    { block: 'chorus_plant', item: 'chorus_fruit' },
    // A sapling now and then, in the leaves of its tree.
    ...CROPS.flatMap(crop => {
        const leaves = crop.becomes ? leavesOf(crop) : null;
        return leaves ? [{ block: leaves, item: crop.seed }] : [];
    }),
];


const ORE_LEVELS: Readonly<Record<string, number>> = {
    coal_ore: 48,
    copper_ore: 44,
    iron_ore: 16,
    lapis_ore: 0,
    gold_ore: -16,
    redstone_ore: -56,
    diamond_ore: -52,
};

// What is worth eating, with how much of the hunger bar it fills. Raw chicken is left out: it poisons, and so do a
// pufferfish, a spider eye and rotten flesh. A golden apple is kept for what it heals, a chorus fruit throws the eater
// about, a suspicious stew is a draw. A stew leaves its bowl. A cake is eaten put down, a slice of two points at a time,
// seven of them: what the hunger bar has no room for stays on the ground, as a player leaves it.
const FOODS: Readonly<Record<string, number>> = {
    rabbit_stew: 10,
    cooked_beef: 8,
    cooked_porkchop: 8,
    pumpkin_pie: 8,
    cooked_mutton: 6,
    cooked_chicken: 6,
    cooked_salmon: 6,
    golden_carrot: 6,
    mushroom_stew: 6,
    beetroot_soup: 6,
    honey_bottle: 6,
    cooked_rabbit: 5,
    cooked_cod: 5,
    bread: 5,
    baked_potato: 5,
    cake: 14,
    apple: 4,
    beef: 3,
    porkchop: 3,
    rabbit: 3,
    carrot: 3,
    mutton: 2,
    cod: 2,
    salmon: 2,
    cookie: 2,
    melon_slice: 2,
    sweet_berries: 2,
    glow_berries: 2,
    dried_kelp: 1,
    beetroot: 1,
    potato: 1,
};

/** The least a food fills to count as a meal to take along, cooked or as it is: a berry or a cookie does not. */
const MEAL = 3;

/**
 * What a fishing rod reels in, from the game's tables (`gameplay/fishing`, without Luck of the Sea or Lure): a fish 85 times
 * in a hundred (cod 60, salmon 25, pufferfish 13, tropical fish 2), junk 10 times, a treasure 5 times, the treasure only
 * when the bobber floats in open water (in a narrow pool its share goes to the other two). One ink sac line gives ten.
 * What is told apart by what it bears is left out (the enchanted book, bow and rod of the treasures, the worn boots and the
 * water bottle of the junk): an average cannot promise it.
 */
/** The rod that fishes, carried. */
export const FISHING_ROD = 'fishing_rod';
const FISH = 0.85;
const JUNK = 0.1;
const TREASURE = 0.05;
const FISHED: Readonly<Record<string, Catch>> = {
    cod: { perCatch: FISH * 0.6 },
    salmon: { perCatch: FISH * 0.25 },
    pufferfish: { perCatch: FISH * 0.13 },
    tropical_fish: { perCatch: FISH * 0.02 },
    lily_pad: { perCatch: JUNK * 0.17 },
    bowl: { perCatch: JUNK * 0.1 },
    leather: { perCatch: JUNK * 0.1 },
    bone: { perCatch: JUNK * 0.1 },
    rotten_flesh: { perCatch: JUNK * 0.1 },
    tripwire_hook: { perCatch: JUNK * 0.1 },
    string: { perCatch: JUNK * 0.05 },
    stick: { perCatch: JUNK * 0.05 },
    ink_sac: { perCatch: JUNK * 0.01 * 10 },
    name_tag: { perCatch: TREASURE / 6, open: true },
    saddle: { perCatch: TREASURE / 6, open: true },
    nautilus_shell: { perCatch: TREASURE / 6, open: true },
};

/**
 * The End portal of a stronghold: a frame of twelve blocks round a hole of three by three, in the overworld, that opens
 * once an eye of ender sits in every one of them. The only way to the End.
 */
export const END_PORTAL = { frame: 'end_portal_frame', portal: 'end_portal', eye: 'ender_eye', frames: 12, from: 'overworld', to: 'the_end', structure: 'stronghold' } as const;
/** Where the End lets a player in: the platform of obsidian by its main island. */
export const END_ARRIVAL = { x: 100, y: 49, z: 0 } as const;
/**
 * The End is its main island and, a void of a thousand blocks beyond it, the outer islands (its cities, their ships). The dragon's
 * death opens a gateway on the island's rim, and each leads to one out there, which leads back: a block high, floating, it is not
 * walked into but crossed by an ender pearl thrown in, which takes its thrower along. Nearer the middle than `island`, the bot is
 * on the main island; further, out on the others. Out there the islands are a few blocks of void apart, bridged with `bridge`: the
 * blocks the path-finder builds with, end stone dug out of the islands themselves among them.
 */
/**
 * What powers whatever touches it as soon as it stands: a machine would start (a piston push, a clock tick) while it is
 * still being built. A build puts these down last, once what they power stands, as a player wires the switch last.
 */
export const POWER_SOURCES: ReadonlySet<string> = new Set(['redstone_block', 'redstone_torch', 'redstone_wall_torch', 'lever']);

/**
 * What sends a pulse when the block its face looks at changes (`facing` is where the face looks): put down after that
 * block, or it fires while the build goes on. Two facing each other (a clock) are put down in any order: the second starts it.
 */
export const WATCHERS: ReadonlySet<string> = new Set(['observer']);

/**
 * Where the game makes monsters around a player, as the wiki tells it (Java): not within `near` blocks of them, nor beyond `far`
 * (spheres both; one further off is gone at once), in a chunk whose middle is within `chunk` blocks of them across; on a block
 * that lets no light through from above (`sky` or less of the sky's) and none of a torch's (`block`, by world).
 */
export const MOB_SPAWNING = { near: 24, far: 128, chunk: 128, sky: 7, block: { overworld: 0, the_nether: 11, the_end: 0 } as Readonly<Record<string, number>> } as const;

/**
 * A spawner makes nothing unless a player stands within `reach` blocks of it (a sphere), and puts what it makes up to `spread`
 * blocks away along x and z and `height` up or down: the dark there is its own, no floor of the world's spawning.
 */
export const SPAWNER = { reach: 16, spread: 4, height: 1 } as const;

/** How many chunks round a player the server keeps running when it does not say: its own default. */
export const SIMULATION_DEFAULT = 10;

/**
 * What the world lays down by itself: ground, rock, liquids, trees and wild plants. A machine is what is not this, as far as
 * it holds together; what grows in a farm (cane, kelp, crops) is not here, and is part of the machine it stands in.
 */
export const TERRAIN =
    /^(air|cave_air|void_air|water|lava|bubble_column|bedrock|stone|granite|diorite|andesite|deepslate|tuff|calcite|dripstone_block|pointed_dripstone|dirt|coarse_dirt|rooted_dirt|grass_block|podzol|mycelium|mud|clay|gravel|sand|red_sand|sandstone|red_sandstone|terracotta|snow|snow_block|powder_snow|ice|packed_ice|blue_ice|obsidian|amethyst_block|budding_amethyst|smooth_basalt|netherrack|basalt|blackstone|soul_sand|soul_soil|magma_block|crimson_nylium|warped_nylium|nether_wart_block|warped_wart_block|shroomlight|glowstone|end_stone|moss_block|moss_carpet|cobweb|seagrass|tall_seagrass|short_grass|tall_grass|fern|large_fern|dead_bush|vine|glow_lichen|hanging_roots|spore_blossom|lily_pad|sculk|sculk_vein|crimson_roots|warped_roots|nether_sprouts)$|_ore$|_terracotta$|_log$|_wood$|_leaves$|_mushroom(_block)?$|^(dandelion|poppy|blue_orchid|allium|azure_bluet|cornflower|lily_of_the_valley|oxeye_daisy|sunflower|lilac|rose_bush|peony)$|_tulip$|coral/;

/**
 * Blocks no monster is made on, though solid: what lets light through or is not a whole block on top (a bottom slab, glass,
 * leaves, a hopper), and what burns them (magma). The rest of the solid ones are.
 */
export const NO_SPAWN_ON =
    /glass|_leaves$|^hopper$|_trapdoor$|_pressure_plate$|_carpet$|_fence$|_wall$|_bed$|^(magma_block|barrier|farmland|dirt_path|soul_sand|honey_block|chest|trapped_chest|ender_chest|scaffolding|enchanting_table|anvil|chipped_anvil|damaged_anvil|lectern|stonecutter|grindstone|composter|cauldron|brewing_stand|bell)$/;

/** What hurts whoever stands on it or in it: no spot to wait on. */
export const HURTS_UNDERFOOT = /^(magma_block|campfire|soul_campfire|cactus|sweet_berry_bush|wither_rose|pointed_dripstone|lava|fire|soul_fire|powder_snow)$/;

/** What a machine's yield ends up in: a player waits beside it. */
export const OUTPUTS = /^(chest|trapped_chest|barrel)$|shulker_box$/;

export const END_VOID = { island: 600, gateway: 'end_gateway', pearl: 'ender_pearl', bridge: { blocks: ['end_stone', 'cobblestone', 'dirt'], count: 128 } } as const;
/** In the End, are two spots a void apart (one on the main island, the other on the outer islands)? */
export const acrossVoid = (a: { readonly x: number; readonly z: number }, b: { readonly x: number; readonly z: number }): boolean =>
    Math.hypot(a.x, a.z) < END_VOID.island !== Math.hypot(b.x, b.z) < END_VOID.island;

/**
 * Flight on wings: the elytra worn on the chest, plain rockets lit from the hand as fuel. Measured in the game's physics (and in
 * play): a rocket of one gunpowder drives the body a block and a half a tick for a second and a half, and the glide that follows
 * keeps most of that pace, so a rocket is worth `perRocket` blocks on a long way; `spare` more are kept for the take-off and the
 * landing, and over the End's void, where a glide that runs dry falls for ever, the way is counted `overVoid` times over. Under
 * the nether's roof the way winds through caverns and climbs, a rocket at each bend: measured at thirteen blocks a rocket, it is
 * counted `underRoof` times over. The wings wear a point a second of flight; the game will not open them with one left. A journey
 * shorter than `from` is walked.
 */
export const FLIGHT = { wings: 'elytra', fuel: 'firework_rocket', perRocket: 64, spare: 3, overVoid: 1.5, underRoof: 4, from: 96, pace: 25 } as const;
/** Rockets wanted for a flight of `distance` blocks, as `FLIGHT` counts them: over the End's void, or under the nether's roof. */
export const rocketsFor = (distance: number, where: 'open' | 'over_void' | 'under_roof' = 'open'): number =>
    Math.ceil((distance / FLIGHT.perRocket) * (where === 'over_void' ? FLIGHT.overVoid : where === 'under_roof' ? FLIGHT.underRoof : 1)) + FLIGHT.spare;
/** Whether what is carried (worn included) flies a way of `distance` blocks: the wings, and the rockets `rocketsFor` counts. */
export const winged = (inventory: Readonly<Record<string, number>>, distance: number, where: 'open' | 'over_void' | 'under_roof' = 'open'): boolean =>
    (inventory[FLIGHT.wings] ?? 0) > 0 && (inventory[FLIGHT.fuel] ?? 0) >= rocketsFor(distance, where);

/**
 * What bone meal brings up on grass, by biome: the first feature of the biome that the game lets bone meal spawn
 * (the tag `can_spawn_from_bone_meal`), and the flowers that feature places, read off the data of the game (26.1).
 * Where the flowers of a feature go by a noise over the land (the plains, a flower forest, a meadow), one spot may
 * only give some of them: the use is tried a few times, and given up.
 */
const FLOWERS_FROM_BONE_MEAL: readonly { readonly flowers: readonly string[]; readonly biomes: readonly string[] }[] = [
    {
        flowers: ['dandelion', 'poppy'],
        biomes: [
            'bamboo_jungle', 'beach', 'cold_ocean', 'dark_forest', 'deep_cold_ocean', 'deep_frozen_ocean', 'deep_lukewarm_ocean', 'deep_ocean', 'desert', 'forest',
            'frozen_ocean', 'frozen_river', 'ice_spikes', 'jungle', 'lukewarm_ocean', 'ocean', 'old_growth_pine_taiga', 'old_growth_spruce_taiga', 'river', 'savanna',
            'savanna_plateau', 'snowy_beach', 'snowy_plains', 'snowy_taiga', 'sparse_jungle', 'stony_shore', 'taiga', 'warm_ocean', 'windswept_forest',
            'windswept_gravelly_hills', 'windswept_hills', 'windswept_savanna',
        ],
    },
    { flowers: ['wildflowers'], biomes: ['birch_forest', 'old_growth_birch_forest'] },
    { flowers: ['pink_petals'], biomes: ['cherry_grove'] },
    {
        flowers: ['dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'orange_tulip', 'pink_tulip', 'red_tulip', 'white_tulip'],
        biomes: ['plains', 'sunflower_plains', 'deep_dark', 'dripstone_caves'],
    },
    {
        flowers: ['allium', 'azure_bluet', 'cornflower', 'dandelion', 'lily_of_the_valley', 'orange_tulip', 'oxeye_daisy', 'pink_tulip', 'poppy', 'red_tulip', 'white_tulip'],
        biomes: ['flower_forest'],
    },
    { flowers: ['allium', 'azure_bluet', 'cornflower', 'dandelion', 'oxeye_daisy', 'poppy'], biomes: ['meadow'] },
    { flowers: ['closed_eyeblossom'], biomes: ['pale_garden'] },
    { flowers: ['blue_orchid'], biomes: ['swamp'] },
];
/** Bone meal used on grass this many times in a row before the flower asked for is given up. */
const FLOWER_TRIES = 4;
/** Bone meal grows a fungus into a huge one two times in five. */
const FUNGUS_TRIES = 6;
/** Moss spreads over the stone and the earth around, a patch two or three blocks wide each way: what one bone meal makes of it. */
const MOSS_SPREAD = 8;

const cache = new WeakMap<GameData, Knowledge>();

/**
 * Blocks that are not mined but brought down onto something, as players get them. The dragon egg teleports when it is struck
 * or broken; it falls as sand does, and a falling block that lands in the cell of a torch breaks into its item.
 */
const TOPPLED: Readonly<Record<string, string>> = { dragon_egg: 'torch' };

/**
 * What a raid on a village fought to its end gives, at the least: on normal difficulty, with the bad omen of one ominous bottle, an
 * evoker comes in its last wave, and drops a totem of undying (always). A raid is started by `RAID_OMEN` drunk among villagers.
 */
const RAIDED: Readonly<Record<string, number>> = { totem_of_undying: 1 };
export const RAID_OMEN = 'ominous_bottle';
/** How far a raid's bar is shown, and its raiders gone for: a wave came at ninety-seven blocks and waited there. */
export const RAID_REACH = 112;

/**
 * Trial chambers made ominous: an ominous bottle drunk gives the bad omen, which the first trial spawner that sees the bot turns
 * into the trial omen, and every spawner that sees it then is ominous: stronger waves, and once beaten a reward for each player
 * who fought by it, an ominous trial key about three times in ten. A key opens an ominous vault once per player, and one in a dozen or so holds a heavy core.
 * `TRIALED`: what the plan counts on from one round of it (the spawners around beaten, their keys put in the vaults), at the least.
 */
export const TRIAL = { spawner: 'trial_spawner', vault: 'vault', omen: 'ominous_bottle', key: 'ominous_trial_key' } as const;
const TRIALED: Readonly<Record<string, number>> = { heavy_core: 1, ominous_trial_key: 1 };

/**
 * What an empty bottle takes out of a cloud a creature leaves lying, used beside it (the game looks for one within two blocks of
 * the player): the dragon's breath, out of the clouds its fireballs burst into, in the End and while it lives. Each bottle takes
 * half a block off the cloud's radius.
 */
const BOTTLED: Readonly<Record<string, Bottled>> = { dragon_breath: { with: 'glass_bottle', of: 'ender_dragon', dimension: 'the_end' } };

/**
 * What a creature leaves where another kills it, by item: a wither rose, from whatever the wither kills (the game puts it down as a
 * flower where it fell, or drops it). The wither goes for every creature that is not undead: the animals of the field are what a
 * player lets it kill, and a living creature in sight is what the bot needs for it.
 */
const KILLED_BY: Readonly<Record<string, string>> = { wither_rose: 'wither' };

/**
 * Creatures called up out of blocks put down in a shape, as the game reads it: the last block put down wakes it. Each cell is
 * `along` the width of the shape and `up` from its foot, with the blocks that will do there; `clear` are the cells of its
 * rows that must stay empty (the corners beside the foot of the wither's T). In the order they are put down: each rests on one
 * before it, and the last wakes the creature. The wither: a T of soul sand (or soil), a wither skeleton's skull on each arm and
 * on the middle.
 */
const SUMMONED: Readonly<Record<string, SummonShape>> = {
    wither: {
        cells: [
            { along: 0, up: 0, blocks: ['soul_sand', 'soul_soil'] },
            { along: 0, up: 1, blocks: ['soul_sand', 'soul_soil'] },
            { along: -1, up: 1, blocks: ['soul_sand', 'soul_soil'] },
            { along: 1, up: 1, blocks: ['soul_sand', 'soul_soil'] },
            { along: -1, up: 2, blocks: ['wither_skeleton_skull'] },
            { along: 1, up: 2, blocks: ['wither_skeleton_skull'] },
            { along: 0, up: 2, blocks: ['wither_skeleton_skull'] },
        ],
        clear: [
            { along: -1, up: 0 },
            { along: 1, up: 0 },
        ],
    },
};

/**
 * The creatures a player tames to ride or to carry for them. `tamed`: it takes to a rider who climbs back on each time it
 * throws them off (a camel lets anyone on). `saddle`: saddled, its rider steers it. `chest`: a chest put on its back carries
 * what the rider's bags cannot (a llama is not steered, only led).
 */
export const MOUNTS: Readonly<Record<string, { readonly tamed: boolean; readonly saddle: boolean; readonly chest: boolean }>> = {
    horse: { tamed: true, saddle: true, chest: false },
    donkey: { tamed: true, saddle: true, chest: true },
    mule: { tamed: true, saddle: true, chest: true },
    llama: { tamed: true, saddle: false, chest: true },
    camel: { tamed: false, saddle: true, chest: false },
};

/**
 * The creatures a player tames by feeding them, to keep them: a wolf fights beside its owner, a cat keeps creepers and
 * phantoms off. Each mouthful of what is in `food` tames it one time in three; tame, it sits where it is until its owner
 * tells it to follow. Its owner is the one who fed it, which the game tells (`owneruuid`), so nothing needs remembering.
 */
export const PETS: Readonly<Record<string, { readonly food: readonly string[] }>> = {
    wolf: { food: ['bone'] },
    cat: { food: ['cod', 'salmon'] },
    parrot: { food: ['wheat_seeds', 'melon_seeds', 'pumpkin_seeds', 'beetroot_seeds', 'torchflower_seeds', 'pitcher_pod'] },
};
/** What is brought for each pet: one mouthful in three tames, so six leave little to bad luck (nine times in ten). */
export const MOUTHFULS_PER_PET = 6;

/**
 * Blocks the world only holds where someone put them, to keep: no source of what drops of them. The bookshelves round an
 * enchanting table were broken for their books (three each) to make the fifteen shelves the table wanted, beside them.
 */
const KEPT: ReadonlySet<string> = new Set(['bookshelf']);

/**
 * The enchanting table. It shows three offers for what is put on it, paid with one, two or three lapis and as many
 * experience levels; each asks for a level held beforehand, which the bookshelves around the table raise. Without any,
 * the first offer asks for one or two levels and the second up to six: `level` is what the bot gathers before it goes to
 * the table when the player names no level, and the best offer it can then pay for is taken. `spends` is what the best
 * offer costs, in levels and in lapis, when the player does not hold the bot to less. Offers of a higher level want
 * bookshelves (`shelf`) round the table. When an enchantment is wanted and no offer shows it, a book (`fodder`) is enchanted
 * with the cheapest offer, which turns the offers over: `rerolls` times at most, as a player does.
 */
export const ENCHANTING = { table: 'enchanting_table', lapis: 'lapis_lazuli', level: 3, spends: 3, shelf: 'bookshelf', fodder: 'book', rerolls: 2 } as const;
/**
 * The kinds of enchantments the table deals in (the enchant categories of the game data). An item that only takes the
 * others (unbreaking, mending, curses: elytra, shears, a flint and steel) is enchanted with an anvil, not at the table.
 */
const TABLE_CATEGORIES: ReadonlySet<string> = new Set(['armor', 'weapon', 'sharp_weapon', 'mining', 'bow', 'crossbow', 'trident', 'fishing', 'mace', 'lunge']);
/** Shears take efficiency (mining) from an anvil only: the game data does not tell the table's items apart. */
const NOT_AT_TABLE: ReadonlySet<string> = new Set(['shears']);
/**
 * The most levels a table's best offer asks for with this many bookshelves round it (the game counts fifteen at most): eight
 * with none, thirty with fifteen.
 */
export function topOffer(bookshelves: number): number {
    const shelves = Math.min(15, Math.max(0, bookshelves));
    return Math.max(8 + Math.floor(shelves / 2) + shelves, shelves * 2);
}

/** The fewest bookshelves round a table for an offer of this level. */
export function shelvesFor(level: number): number {
    for (let shelves = 0; shelves < 15; shelves++) if (topOffer(shelves) >= level) return shelves;
    return 15;
}

/** The enchantments a table may give this item: those of its kinds, any of them for a book. */
export function enchantmentsFor(item: string, know: Knowledge): string[] {
    const kinds = know.enchantCategories[item];
    if (kinds === undefined) return [];
    return Object.entries(know.enchantments).filter(([, category]) => know.enchantedAs[item] !== undefined || kinds.includes(category)).map(([name]) => name);
}

/** What comes out of the table under another name. */
const ENCHANTED_AS: Readonly<Record<string, string>> = { book: 'enchanted_book' };
/**
 * The experience a block gives when it is broken (what drops of it with a pickaxe, not silk touch), as points per item
 * dropped: coal ore gives one item and 0 to 2 points, lapis ore 4 to 9 lapis and 2 to 5 points. What else gives experience
 * (a kill, a smelting taken out of the furnace, breeding) comes with the work the bot does anyway.
 */
const EXPERIENCE: Readonly<Record<string, number>> = {
    coal_ore: 1,
    lapis_ore: 0.5,
    redstone_ore: 0.6,
    diamond_ore: 5,
    emerald_ore: 5,
    nether_quartz_ore: 3.5,
};

/**
 * The upgrades of a smithing table, as a tier, the tier it becomes, what it takes and the template that shows how: every
 * diamond tool, weapon or piece of armor that has a netherite one (a block of diamond is no such thing). The game has no other upgrade; the trims of armor change
 * nothing the bot could want.
 */
const SMITHING: readonly { readonly from: string; readonly to: string; readonly addition: string; readonly template: string }[] = [
    { from: 'diamond_', to: 'netherite_', addition: 'netherite_ingot', template: 'netherite_upgrade_smithing_template' },
];

/**
 * What lies only in the chests of a structure, and where. The bot does not raid them: the player gives one, or shows it the
 * chest (`take`). A copy is crafted of the one carried, when the game has a recipe for it.
 */
const LOOTED: Readonly<Record<string, string>> = {
    netherite_upgrade_smithing_template: 'the chests of a bastion remnant in the Nether (always in the treasure room)',
    heart_of_the_sea: 'buried treasure, under the sand of a beach (the map in a shipwreck leads to it)',
    echo_shard: 'the chests of an ancient city, deep under the mountains, in the dark where the warden wakes to any noise',
};

/**
 * What stands on a wall is another block than the item put there: a torch against a wall is a `wall_torch`, a sign a
 * `oak_wall_sign`, a head a `zombie_wall_head`. Each such block, with the item that puts it down. So is the wire of
 * redstone, and the string of a tripwire.
 */
export function wallBlocks(data: GameData): Record<string, string> {
    const found: Record<string, string> = { redstone_wire: 'redstone', tripwire: 'string' };
    for (const item of data.itemNames()) {
        const wall = item === 'torch' ? 'wall_torch' : item.replace(/_(torch|hanging_sign|sign|banner|head|skull|fan)$/, '_wall_$1');
        if (wall !== item) found[wall] = item;
    }
    return Object.fromEntries(Object.entries(found).filter(([, item]) => data.hasItem(item)));
}

export function knowledgeOf(data: GameData): Knowledge {
    let know = cache.get(data);
    if (!know) {
        know = build(data);
        cache.set(data, know);
    }
    return know;
}

function build(data: GameData): Knowledge {
    const recipes: Recipe[] = [];
    const drops: Drop[] = [];
    const mobDrops: Record<string, Record<string, number>> = {};
    const smelting: Record<string, readonly string[]> = {};
    const fuels: Record<string, number> = {};
    const passable = new Set<string>();
    for (const item of data.itemNames()) {
        for (const recipe of data.recipes(item)) {
            recipes.push({ item, count: recipe.resultCount, ingredients: recipe.ingredients, table: recipe.needsTable });
        }
        // A block that is brought down instead (the dragon egg teleports when it is broken) is no source of itself.
        for (const source of data.blockSources(item)) if (TOPPLED[source.block] === undefined && !KEPT.has(source.block)) drops.push({ block: source.block, item, tools: source.tools });
        for (const source of data.mobSources(item)) (mobDrops[source.mob] ??= {})[item] = source.yield;
        const inputs = data.smeltInputs(item);
        if (inputs.length > 0) smelting[item] = inputs;
        const fuel = FUELS.find(entry => entry.match(item));
        if (fuel) fuels[item] = fuel.smelts;
        if (data.isBlock(item) && data.isWalkThrough(item)) passable.add(item);
    }
    for (const drop of CHANCE_DROPS) if (data.isBlock(drop.block) && data.hasItem(drop.item)) drops.push({ ...drop, tools: [] });
    // What grows is only worth breaking once ripe: the plant itself is no source of anything, a ripe one is.
    const grown = CROPS.filter(crop => data.isBlock(crop.block) && data.hasItem(crop.gives));
    for (let index = drops.length - 1; index >= 0; index--) if (grown.some(crop => crop.block === drops[index]!.block || crop.sprout === drops[index]!.block)) drops.splice(index, 1);
    for (const crop of grown) {
        // A stem or a sapling is no source at any age: the fruit, the tree, are blocks of their own, which the game data already knows.
        if (crop.ripe === 'other') continue;
        drops.push({ block: kindOf(crop, 'ripe'), item: crop.gives, tools: [] });
        // A ripe plant also gives back what it is sown with, unless its seed only comes from elsewhere.
        if (crop.seed !== crop.gives && !crop.spent && data.hasItem(crop.seed)) drops.push({ block: kindOf(crop, 'ripe'), item: crop.seed, tools: [] });
    }
    // Creatures that are not farm animals, and only met far from home.
    for (const rare of SCARCE) if (rare.mob && data.hasItem(rare.item)) (mobDrops[rare.kind] ??= {})[rare.item] = 1;
    // What a kill only drops by luck yields that much per kill: the hunt is paid for in the kills it takes.
    const looting: Record<string, Record<string, number>> = {};
    for (const [mob, items] of Object.entries(RARE_DROPS)) {
        for (const [item, odds] of Object.entries(items)) {
            if (!data.hasItem(item)) continue;
            (mobDrops[mob] ??= {})[item] = odds.chance;
            (looting[mob] ??= {})[item] = odds.perLooting;
        }
    }
    // Likewise for animals: a sheep leaves its wool. Only white is counted on: four sheep out of
    // five are white, and going after a rarer colour means killing the whole flock for it. Wool of
    // another colour that happens to drop is still used when there is enough of it.
    if (data.hasItem('white_wool')) (mobDrops.sheep ??= {}).white_wool = 1;
    const mobs: Record<string, Mob> = {};
    for (const [kind, dropped] of Object.entries(mobDrops)) mobs[kind] = { health: ANIMAL_HEALTH[kind] ?? SCARCE.find(rare => rare.kind === kind)?.health ?? DEFAULT_HEALTH, drops: dropped, ...(looting[kind] ? { looting: looting[kind] } : {}) };
    const weapons = Object.fromEntries(Object.entries(WEAPONS).filter(([item]) => data.hasItem(item)));
    const launchers = Object.fromEntries(Object.entries(LAUNCHERS).filter(([item]) => data.hasItem(item)).map(([item, ammo]) => [item, ammo.filter(shot => data.hasItem(shot))] as const));
    const underground: Record<string, number> = {};
    for (const [ore, level] of Object.entries(ORE_LEVELS)) {
        for (const block of [ore, `deepslate_${ore}`]) if (data.isBlock(block)) underground[block] = level;
    }
    for (const [block, level] of Object.entries(DIG_LEVELS)) if (data.isBlock(block)) underground[block] = level;
    const hoes = data.itemNames().filter(item => item.endsWith('_hoe'));
    const known = (entry: BlockUse) => entry.tools.some(tool => data.hasItem(tool));
    // Brick 4, line by line. A new use of an item on a block is a line here, not code.
    const everyUse: BlockUse[] = [
        { tools: hoes, on: ['dirt', 'grass_block'], change: { cell: 'itself', into: ['farmland'] }, takes: {}, gives: {}, reveals: null, open: true, lastsNear: { block: 'water', within: 4 } },
        { tools: ['flint_and_steel'], on: 'any', change: { cell: 'above', into: ['nether_portal', 'fire'] }, takes: {}, gives: {}, reveals: null },
        { tools: ['water_bucket'], on: 'any', change: { cell: 'above', into: ['water'] }, takes: { water_bucket: 1 }, gives: { bucket: 1 }, reveals: null },
        { tools: ['bucket'], on: ['water'], change: null, takes: { bucket: 1 }, gives: { water_bucket: 1 }, reveals: null },
        // A glass bottle filled at water: what a brewing starts from.
        { tools: ['glass_bottle'], on: ['water'], change: null, takes: { glass_bottle: 1 }, gives: { water_bottle: 1 }, reveals: null },
        // Water over a lake of lava turns it into obsidian.
        { tools: ['water_bucket'], on: ['lava'], change: null, takes: { water_bucket: 1 }, gives: { bucket: 1 }, reveals: 'obsidian', leftToRun: true },
        // Shears carve a pumpkin where it stands; the carved one is then mined like any block.
        { tools: ['shears'], on: ['pumpkin'], change: null, takes: {}, gives: {}, reveals: 'carved_pumpkin' },
    ];
    // Bone meal, line by line too: on what never grows by itself (a fungus, into a huge one), and on
    // nylium, which sprouts the fungus of its colour around. What it makes is seen around, not put
    // in one cell: a huge fungus spreads over many, a sprouting picks its own spots. It may take several.
    const boneMealed: BlockUse[] = grown.flatMap(crop =>
        crop.grownWith && crop.becomes?.[0]
            ? [{ tools: [crop.grownWith], on: [kindOf(crop, 'ripe')], change: null, takes: { [crop.grownWith]: 1 }, gives: {}, reveals: crop.becomes[0], tries: FUNGUS_TRIES }]
            : [],
    );
    const boneMeal = (on: string, reveals: string, more: Partial<BlockUse> = {}): BlockUse => ({ tools: ['bone_meal'], on: [on], change: null, takes: { bone_meal: 1 }, gives: {}, reveals, ...more });
    everyUse.push(
        ...boneMealed,
        boneMeal('crimson_nylium', 'crimson_fungus:ripe'),
        boneMeal('warped_nylium', 'warped_fungus:ripe'),
        // On grass, grass anywhere, and the flowers of the biome.
        boneMeal('grass_block', 'short_grass'),
        ...FLOWERS_FROM_BONE_MEAL.flatMap(({ flowers, biomes }) => flowers.filter(flower => data.isBlock(flower)).map(flower => boneMeal('grass_block', flower, { biomes, tries: FLOWER_TRIES }))),
        // On moss, more moss around, over the stone and the earth.
        boneMeal('moss_block', 'moss_block', { spreads: MOSS_SPREAD }),
    );
    const uses = everyUse.filter(known);
    // Brick 7, likewise.
    const everyEntityUse: EntityUse[] = [
        { tools: ['shears'], on: 'sheep', takes: {}, gives: { white_wool: 1 } },
        { tools: ['bucket'], on: 'cow', takes: { bucket: 1 }, gives: { milk_bucket: 1 } },
    ];
    // What villagers pay an emerald for, at the usual price of the first trade of the profession that buys it (a farmer buys crops, a
    // librarian paper...). The villager in front of the bot has the last word: the brick reads its offers, and says when it has none.
    const emeraldFor: Readonly<Record<string, number>> = { wheat: 20, potato: 26, carrot: 22, beetroot: 15, paper: 24, coal: 15, rotten_flesh: 32, stick: 32, string: 20 };
    const sold: EntityUse[] = Object.entries(emeraldFor).map(([item, many]) => ({ tools: [item], on: 'villager', takes: { [item]: many }, gives: { emerald: 1 }, trade: true }));
    // What villagers sell for emeralds, by the trade that sells it, at the usual price of the offer (emeralds, and how many come of
    // one trade: six loaves of bread for an emerald). An offer comes with the villager's level, and the prices move with what it
    // was paid before: the villager has the last word here too. What is enchanted at random (a toolsmith's iron pickaxe) is
    // left out, its price being the enchantment's, and so is what asks for a second thing besides the emeralds.
    const sellers: Readonly<Record<string, Readonly<Record<string, readonly [emeralds: number, count: number]>>>> = {
        farmer: { bread: [1, 6], pumpkin_pie: [1, 4], apple: [1, 4], cookie: [3, 18], cake: [1, 1], golden_carrot: [3, 3], glistering_melon_slice: [4, 3] },
        butcher: { rabbit_stew: [1, 1], cooked_porkchop: [1, 5], cooked_chicken: [1, 8] },
        cleric: { redstone: [1, 2], lapis_lazuli: [1, 1], glowstone: [4, 1], ender_pearl: [5, 1], experience_bottle: [3, 1] },
        armorer: { iron_helmet: [5, 1], iron_chestplate: [9, 1], iron_leggings: [7, 1], iron_boots: [4, 1], chainmail_helmet: [1, 1], chainmail_chestplate: [4, 1], chainmail_leggings: [3, 1], chainmail_boots: [1, 1], shield: [5, 1], bell: [36, 1] },
        toolsmith: { stone_axe: [1, 1], stone_shovel: [1, 1], stone_pickaxe: [1, 1], stone_hoe: [1, 1], diamond_hoe: [4, 1], bell: [36, 1] },
        weaponsmith: { iron_axe: [3, 1], bell: [36, 1] },
        fletcher: { arrow: [1, 16], bow: [2, 1], crossbow: [3, 1] },
        librarian: { bookshelf: [9, 1], lantern: [1, 1], glass: [1, 4], clock: [5, 1], compass: [4, 1], name_tag: [20, 1] },
        leatherworker: { saddle: [6, 1] },
        mason: { brick: [1, 10] },
    };
    const bought: EntityUse[] = Object.entries(sellers).flatMap(([trade, wares]) =>
        Object.entries(wares).map(([item, [emeralds, many]]) => ({ tools: ['emerald'], on: trade, takes: { emerald: emeralds }, gives: { [item]: many }, trade: true as const, inSight: true as const })),
    );
    // A librarian's enchanted book: emeralds and a book, for an enchantment of its own choosing. Its price goes with the
    // enchantment and its level (twice as much for one no table gives, like mending): this is a middle one, and the
    // gesture tells the plan what the librarian asked when it is more than was carried.
    bought.push({ tools: ['emerald'], on: 'librarian', takes: { emerald: 20, book: 1 }, gives: { enchanted_book: 1 }, trade: true, inSight: true, bearing: true });
    // A cartographer's explorer map (charts.ts): emeralds and a compass, for a map whose mark shows where its structure lies.
    // Only a cartographer of the map's level has the offer, and the brick says so when the one in front of the bot has none.
    for (const map of EXPLORER_MAP_NAMES) {
        bought.push({ tools: ['emerald'], on: MAP_SELLER, takes: { emerald: EXPLORER_MAPS[map].emeralds, [MAP_BOUGHT_WITH]: 1 }, gives: { [map]: 1 }, trade: true, inSight: true });
    }
    // A gold ingot tossed to an adult piglin, which throws back a draw of the game's table (`gameplay/piglin_bartering`):
    // weight, then the least and the most of one draw. The potions, the soul speed book and boots are left out: they are
    // told apart by what they bear, which an average cannot promise. Pearls come out at about one for fifteen ingots.
    const bartered: Readonly<Record<string, readonly [weight: number, least: number, most: number]>> = {
        iron_nugget: [10, 10, 36], ender_pearl: [10, 2, 4], string: [20, 3, 9], quartz: [20, 5, 12], obsidian: [40, 1, 1],
        crying_obsidian: [40, 1, 3], fire_charge: [40, 1, 1], leather: [40, 2, 4], soul_sand: [40, 2, 8], nether_brick: [40, 2, 8],
        spectral_arrow: [40, 6, 12], gravel: [40, 8, 16], blackstone: [40, 8, 16],
    };
    // The weight of what is left out counts in the draw all the same.
    const BARTER_WEIGHT = 459;
    const golden = ['golden_boots', 'golden_helmet', 'golden_leggings', 'golden_chestplate'];
    const barters: EntityUse[] = Object.entries(bartered).map(([item, [weight, least, most]]) => ({
        tools: ['gold_ingot'],
        on: 'piglin',
        takes: { gold_ingot: 1 },
        gives: { [item]: ((weight / BARTER_WEIGHT) * (least + most)) / 2 },
        barter: true as const,
        inSight: true as const,
        wears: golden,
    }));
    const entityUses = [...everyEntityUse, ...sold, ...bought, ...barters].filter(entry => entry.tools.some(tool => data.hasItem(tool)) && Object.keys(entry.gives).every(item => data.hasItem(item)));
    const placedWith = { ...wallBlocks(data), ...Object.fromEntries(grown.map(crop => [crop.block, crop.seed])) };
    const growsOn = Object.fromEntries(grown.filter(crop => crop.ground.length > 0).map(crop => [crop.block, crop.ground]));
    const hangsOn = Object.fromEntries(grown.flatMap(crop => (crop.beside ? [[crop.block, crop.beside.filter(block => data.isBlock(block))] as const] : [])));
    const hangsUnder = Object.fromEntries(grown.flatMap(crop => (crop.under ? [[crop.block, crop.under.filter(block => data.isBlock(block))] as const] : [])));
    const dim = Object.fromEntries(grown.flatMap(crop => (crop.dim ? [[crop.block, crop.dim] as const] : [])));
    const sownBack = Object.fromEntries(grown.flatMap(crop => (crop.becomes ?? []).filter(block => data.isBlock(block)).map(block => [block, { seed: crop.seed, count: (crop.square ?? 1) ** 2 }] as const)));
    const wetBeside = grown.filter(crop => crop.wetBeside).map(crop => crop.block);
    // The plant and its stem: both stand in water.
    const submerged = grown.filter(crop => crop.inWater).flatMap(crop => [crop.block, ...(crop.sprout && data.isBlock(crop.sprout) ? [crop.sprout] : [])]);
    const foods = Object.fromEntries(Object.entries(FOODS).filter(([item]) => data.hasItem(item)));
    // Raw mutton or a raw cod is a meal once cooked; a berry never is.
    const cooksInto = (item: string) => Object.entries(smelting).some(([output, inputs]) => (foods[output] ?? 0) >= MEAL && inputs.includes(item));
    const meals = Object.keys(foods).filter(item => (foods[item] ?? 0) >= MEAL || cooksInto(item));
    const caught = Object.fromEntries(Object.entries(FISHED).filter(([item]) => data.hasItem(item)));
    const livestock = Object.fromEntries(LIVESTOCK.map(kept => [kept.mob, kept.food.filter(food => data.hasItem(food))] as const).filter(([, food]) => food.length > 0));
    const toppled = Object.fromEntries(Object.entries(TOPPLED).filter(([block, onto]) => data.isBlock(block) && data.hasItem(onto)));
    const raided = data.hasItem(RAID_OMEN) ? Object.fromEntries(Object.entries(RAIDED).filter(([item]) => data.hasItem(item))) : {};
    const bottled = Object.fromEntries(Object.entries(BOTTLED).filter(([item, cloud]) => data.hasItem(item) && data.hasItem(cloud.with)));
    const trialed = data.hasItem(TRIAL.omen) && data.isBlock(TRIAL.vault) ? Object.fromEntries(Object.entries(TRIALED).filter(([item]) => data.hasItem(item))) : {};
    const summoned = Object.fromEntries(Object.entries(SUMMONED).filter(([, shape]) => shape.cells.every(cell => cell.blocks.some(block => data.hasItem(block)))));
    // Only by a creature that is there to be had: one called up out of blocks.
    const victims = Object.keys(livestock);
    const killedBy = Object.fromEntries(
        Object.entries(KILLED_BY)
            .filter(([item, by]) => data.hasItem(item) && summoned[by] !== undefined)
            .map(([item, by]) => [item, { by, victims }] as const),
    );
    const enchantable = new Set(data.itemNames().filter(item => !NOT_AT_TABLE.has(item) && (data.enchantCategories?.(item) ?? []).some(category => TABLE_CATEGORIES.has(category))));
    const enchantCategories = Object.fromEntries([...enchantable].map(item => [item, data.enchantCategories?.(item) ?? []] as const));
    const enchantments = Object.fromEntries((data.enchantments?.() ?? []).filter(entry => entry.table).map(entry => [entry.name, entry.category] as const));
    const enchantedAs = Object.fromEntries(Object.entries(ENCHANTED_AS).filter(([item, into]) => data.hasItem(item) && data.hasItem(into)));
    for (const item of Object.keys(enchantedAs)) enchantable.add(item);
    // The deepslate ore gives what the ore gives.
    const experience: Record<string, { item: string; points: number }> = {};
    for (const [ore, points] of Object.entries(EXPERIENCE)) {
        for (const block of [ore, `deepslate_${ore}`]) {
            const drop = drops.find(source => source.block === block);
            if (drop) experience[block] = { item: drop.item, points };
        }
    }
    const brews = BREWS.filter(brew => data.hasItem(brew.from) && data.hasItem(brew.with) && data.hasItem(brew.gives));
    const smithing: Smithing[] = SMITHING.flatMap(tier =>
        data.itemNames()
            .filter(item => item.startsWith(tier.from) && !data.isBlock(item) && data.hasItem(tier.to + item.slice(tier.from.length)) && data.hasItem(tier.addition) && data.hasItem(tier.template))
            .map(base => ({ base, addition: tier.addition, template: tier.template, gives: tier.to + base.slice(tier.from.length) })),
    );
    const looted = Object.fromEntries(Object.entries(LOOTED).filter(([item]) => data.hasItem(item)));
    return { recipes, drops, mobs, weapons, launchers, smelting, uses, entityUses, placedWith, growsOn, hangsOn, hangsUnder, dim, sownBack, wetBeside, submerged, foods, meals, caught, fuels, underground, passable, livestock, toppled, summoned, killedBy, raided, trialed, bottled, enchantable, enchantedAs, enchantments, enchantCategories, experience, brews, smithing, looted };
}

// ---- lookups ---------------------------------------------------------------------

export interface Index {
    readonly recipes: ReadonlyMap<string, readonly number[]>;
    readonly drops: ReadonlyMap<string, readonly Drop[]>;
    /** Block -> the tools able to harvest it. */
    readonly tools: ReadonlyMap<string, readonly string[]>;
    /** Item -> the animals that drop it. */
    readonly hunted: ReadonlyMap<string, readonly string[]>;
}

const indexes = new WeakMap<Knowledge, Index>();

/** The game has thousands of recipes: look them up by item instead of scanning them. */
export function indexOf(know: Knowledge): Index {
    let index = indexes.get(know);
    if (!index) {
        const recipes = new Map<string, number[]>();
        const drops = new Map<string, Drop[]>();
        const tools = new Map<string, readonly string[]>();
        const hunted = new Map<string, string[]>();
        const push = <V>(map: Map<string, V[]>, at: string, value: V): void => {
            const list = map.get(at);
            if (list) list.push(value);
            else map.set(at, [value]);
        };
        know.recipes.forEach((recipe, i) => push(recipes, recipe.item, i));
        for (const drop of know.drops) {
            push(drops, drop.item, drop);
            tools.set(drop.block, drop.tools);
        }
        for (const [kind, mob] of Object.entries(know.mobs)) for (const item of Object.keys(mob.drops)) push(hunted, item, kind);
        index = { recipes, drops, tools, hunted };
        indexes.set(know, index);
    }
    return index;
}

/** Pickaxes that last: a wooden or golden one wears out long before a room is dug. */
export function sturdyTools(tools: readonly string[]): readonly string[] {
    const sturdy = tools.filter(tool => !/^(wooden|golden)_/.test(tool));
    return sturdy.length > 0 ? sturdy : tools;
}

/** Is this item offered by a villager with enchantments of its own choosing (an enchanted book): one bearing given ones is asked for as such. */
export const soldBearing = (item: string, know: Knowledge): boolean => know.entityUses.some(entry => entry.bearing === true && (entry.gives[item] ?? 0) > 0);

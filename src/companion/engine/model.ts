// The single model behind everything the bot does.
//
//   State      what the bot perceives, as plain data
//   Condition  a question asked to a state; a goal is a condition to make true
//   Action     one gesture, as plain data
//   Operator   what a kind of action helps with, needs, costs and changes (operators.ts)
//   Knowledge  what is known of the game once and for all: recipes, drops, mobs
//
// Everything here is plain data on purpose (tagged unions, no closures), so that the
// planner can copy a state, simulate on it, and never touch the game.
import { own, type SummonShape } from '../types.ts';

export interface Pos {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

export interface Threat {
    readonly id: number;
    readonly kind: string;
    readonly at: Pos;
}

export interface PlayerSight {
    /** Null when the player is around but their exact place is not known. */
    readonly at: Pos | null;
    readonly distance: number;
}

export interface State {
    at: Pos;
    health: number;
    /** Hunger bar, out of 20. */
    food: number;
    /** Breath left, out of 20. */
    air: number;
    /** How lit the spot where the bot stands is, 0 to 15. */
    light: number;
    inventory: Record<string, number>;
    /** Content of the cells the goals talk about, by "x,y,z"; "air" for anything one can walk through. */
    cells: Record<string, string>;
    /** What the goals ask of those cells, by "x,y,z": the blocks any of which will do. */
    wanted: Record<string, readonly string[]>;
    /** How the blocks wanted there must stand, by "x,y,z", for those whose state matters (stairs upside down, a log lying along x). */
    shapes?: Record<string, Readonly<Record<string, string>>>;
    /** The cells too bright for what is wanted there, by "x,y,z". */
    bright?: Record<string, true>;
    /** Kinds of blocks and mobs in sight, with how far the nearest is (0 when unknown). Where exactly is the gesture's business. */
    visible: Record<string, number>;
    /** Of the kinds an item used on one of them makes more of (moss, with bone meal), how many blocks are in sight. */
    many?: Record<string, number>;
    /** The biome the bot stands in ("plains"), null when the game does not say: what bone meal makes on grass depends on it. */
    biome?: string | null;
    /** Crafting table and furnace close enough to be used. */
    stations: string[];
    /** Among them, those the bot put down itself and can take back. */
    placed: string[];
    /** Hostile mobs around. */
    threats: Threat[];
    /** Players in sight. */
    players: Record<string, PlayerSight>;
    /** True when a chest is close enough to store into. */
    chest: boolean;
    /** Containers known by heart that the bot may take from, with what they held of what the goals can need. */
    stocks: Stock[];
    /** What lies on the ground around, of the items the goals can need, by item. */
    lying?: Record<string, number>;
    /** Containers known by heart to store into, nearest first, for when none is close enough. */
    depots: Pos[];
    /** Counters the engine keeps for what leaves no trace in the world: items handed over, hops explored. */
    ledger: Record<string, number>;
    /** Planning only: set once waiting for neighbours has failed, to allow shoring a block up from the ground. */
    lastResort: boolean;
    /** Planning only: kinds an exploration is expected to bring in sight. */
    assumed: string[];
    /** Animals standing at the spots the goals talk about, by `herdKey`: grown ones and young ones. */
    herds: Record<string, { adults: number; young: number }>;
    /** Grown animals of the kinds the goals talk about, in sight around the bot, wherever they stand. */
    animals: Record<string, number>;
    /** True when a long search far from here was agreed to: what is scarce may then be gone after. */
    far?: boolean;
    /** The world the bot is in: "overworld", "the_nether", "the_end". */
    dimension: string;
    /** Portals known in this world, nearest first: the ones in sight and the ones remembered. Only looked up for a goal that asks for another world. */
    portals: Pos[];
    /**
     * The End portal of a stronghold, in sight or remembered: the middle of its frame, and how many eyes the frame still
     * lacks (none once it is open). Only looked up for a goal that asks for the End.
     */
    endPortal?: { readonly at: Pos; readonly missing: number } | null;
    /** Where the nearest stronghold is (the seed's, or the one eyes of ender pointed at), when no End portal is known: the way to one. */
    stronghold?: Pos | null;
    /** No stronghold is known yet: `stronghold` is a placeholder, and eyes of ender are thrown to find the real one. */
    unlocated?: boolean;
    /** Experience, in points: what the levels shown above the hotbar are made of (see `pointsAt`). */
    xp?: number;
    /** Of the items carried or worn, how many of each are enchanted. */
    enchanted?: Record<string, number>;
    /** A raid is on in the village the bot is in, called already: its loot wants no bottle drunk. Read only for what a raid gives. */
    raidOn?: true;
    /** The bot bears the bad omen or the trial omen, or an ominous trial spawner is about: trial chambers made ominous want no bottle. */
    omen?: true;
    /** The xp farms the player showed, in every world: where mobs come to be killed for their experience. */
    xpFarms?: readonly { readonly at: Pos; readonly dimension: string }[];
    /** The bookshelves round the enchanting table in sight, which raise its offers. */
    shelves?: number;
    /** Planning only: the trades (indices of `entityUses`) none of the villagers in sight made during this work: not planned again. */
    unsold?: readonly number[];
}

/** A container the bot may take from: where it is, and what it held the last time it was opened. */
export interface Stock {
    readonly at: Pos;
    readonly items: Record<string, number>;
}

export type Target = 'self' | { readonly pos: Pos } | { readonly player: string };

export type Atom =
    /** Hold `count` items among `items`; several names when any variant will do (any log). */
    /** `bearing`: only items bearing these enchantments count (a book of mending for an anvil), and only a trade that offers one makes one. */
    | { readonly kind: 'has'; readonly items: readonly string[]; readonly count: number; readonly bearing?: readonly string[] }
    /** The cell holds one of these blocks; "air" means it is empty. */
    /** `state`: how it must stand, as the game names its properties (`half: top`): it rests only on the neighbours that give that state. */
    | { readonly kind: 'block'; readonly at: Pos; readonly blocks: readonly string[]; readonly state?: Readonly<Record<string, string>> }
    /** A crafting table or a furnace stands close enough to be used. */
    | { readonly kind: 'station'; readonly block: string }
    /** A block can be put in this cell: one of its six neighbours is solid, or one of `against` when its state asks for a side. */
    | { readonly kind: 'support'; readonly cell: Pos; readonly against?: readonly Pos[] }
    /** The bot stands neither in this cell nor with its head in it. */
    | { readonly kind: 'off'; readonly cell: Pos }
    /** One of these kinds of blocks or mobs is in sight. */
    | { readonly kind: 'sees'; readonly what: readonly string[] }
    /** At least `count` blocks of a kind in sight: asked of what is made more of from one of its own (moss, with bone meal). */
    | { readonly kind: 'plenty'; readonly what: string; readonly count: number }
    | { readonly kind: 'near'; readonly to: Target; readonly within: number }
    /** No hostile mob within this distance of the bot. */
    | { readonly kind: 'clear'; readonly within: number }
    /** The spot where the bot stands is lit enough, or it has no torch to do anything about it. */
    | { readonly kind: 'lit'; readonly min: number }
    /** This cell is out of the light, for what only holds there. Nothing brings it about: it is a matter of where one builds. */
    | { readonly kind: 'dim'; readonly at: Pos }
    /** Not hungry: the hunger bar is at least this full. */
    | { readonly kind: 'fed'; readonly min: number }
    /** Enough breath left. */
    | { readonly kind: 'breath'; readonly min: number }
    /** The bot is in this world. */
    | { readonly kind: 'in'; readonly dimension: string }
    /** The End portal framed around `at` is open: every eye is in its frame. */
    | { readonly kind: 'open'; readonly at: Pos }
    /** Healthy enough, or out of reach of any hostile mob. */
    | { readonly kind: 'safe'; readonly health: number; readonly within: number }
    /** `count` of `item` handed to a player or put in a chest, counted in the ledger under `key`. */
    | {
          readonly kind: 'delivered';
          readonly key: string;
          readonly to: 'chest' | { readonly player: string };
          readonly item: string;
          readonly count: number;
      }
    /** That many exploration hops made, counted in the ledger under `key`. */
    | { readonly kind: 'explored'; readonly key: string; readonly hops: number }
    /** That many creatures of a kind killed, counted in the ledger under `key`: a kill leaves nothing in the bags to count. */
    | { readonly kind: 'slain'; readonly key: string; readonly mob: string; readonly count: number; readonly asIs?: boolean; readonly risky?: boolean }
    /** That many creatures of a kind tamed and fitted out (a saddle, a chest when `chest`), counted in the ledger under `key`. */
    | { readonly kind: 'tamed'; readonly key: string; readonly mob: string; readonly count: number; readonly chest?: true }
    /** At least `count` animals of a kind stand within `within` blocks of a spot: of any age, or only the grown or the young ones. */
    | { readonly kind: 'creatures'; readonly mob: string; readonly at: Pos; readonly within: number; readonly count: number; readonly of?: Age }
    /** Hold `count` enchanted items among `items` (an enchanted book for a book), enchanted as `wish` says when it is given. */
    | { readonly kind: 'enchanted'; readonly items: readonly string[]; readonly count: number; readonly wish?: Wish }
    /** At least this experience level. */
    | { readonly kind: 'level'; readonly min: number }
    /** An item worked at an anvil with another (see the `anvil` action), or at the grindstone when `with` names it, counted in the ledger under `key`. */
    | { readonly kind: 'combined'; readonly key: string; readonly item: string; readonly with: string; readonly enchantments?: readonly string[] };

/** What the player asked of an enchanting. */
export interface Wish {
    /** Enchantments to look for among the offers, the first the most wanted: an offer showing one is taken before a better one. */
    readonly want?: readonly string[];
    /** The level of the offer aimed at: that many levels are held before going to the table. */
    readonly level?: number;
    /** The most levels (and lapis) one enchanting may cost: 1, 2 or 3, the offer of that row of the table at best. */
    readonly spend?: number;
    /** How many times the offers may be turned over with a book when none shows an enchantment of `want`. */
    readonly rerolls?: number;
}

export type Condition = Atom | { readonly kind: 'all'; readonly of: readonly Condition[] };

export type Action =
    | { readonly op: 'craft'; readonly recipe: number; readonly times: number }
    | { readonly op: 'mine'; readonly block: string; readonly item: string; readonly count: number }
    | {
          readonly op: 'smelt';
          readonly output: string;
          readonly input: string;
          readonly count: number;
          readonly fuel: string;
          readonly fuelCount: number;
      }
    /** `weapon` is the one to hold first, null to go with what is carried. */
    | { readonly op: 'hunt'; readonly mob: string; readonly item: string; readonly count: number; readonly weapon: string | null }
    /** Kill `count` creatures of a kind, for the kill itself; `weapon` as for a hunt. Counted in the ledger under `key`. */
    | { readonly op: 'slay'; readonly key: string; readonly mob: string; readonly count: number; readonly weapon: string | null; readonly asIs?: boolean; readonly risky?: boolean }
    /** Climb on wild creatures of a kind until they take to the bot, then saddle them (and put a chest on them when `chest`). */
    | { readonly op: 'tame'; readonly key: string; readonly mob: string; readonly count: number; readonly chest?: true }
    /** `key` is set when the hop itself is what was asked for. */
    | { readonly op: 'explore'; readonly what: readonly string[]; readonly key: string | null }
    /** Dig for ore that is found around `level`. */
    | { readonly op: 'prospect'; readonly what: readonly string[]; readonly level: number }
    /** `scaffold`: put down only to rest another block on, and taken down once the build stands. */
    | { readonly op: 'place'; readonly block: string; readonly at: Pos; readonly scaffold?: true }
    | { readonly op: 'dig'; readonly at: Pos }
    /** Put a crafting table or a furnace down next to the bot; where exactly is settled on the spot. */
    | { readonly op: 'put'; readonly block: string }
    /** Take back a station the bot put down. */
    | { readonly op: 'collect'; readonly block: string }
    | { readonly op: 'move'; readonly to: Target; readonly within: number }
    | { readonly op: 'give'; readonly key: string; readonly player: string; readonly item: string; readonly count: number }
    /** `at`: the container to walk to, null for those around. */
    | { readonly op: 'store'; readonly key: string; readonly item: string; readonly count: number; readonly at: Pos | null }
    /** Take up to `count` of `item` out of the container at `at`. */
    | { readonly op: 'take'; readonly item: string; readonly count: number; readonly at: Pos }
    /** Pick up `count` of `item` lying on the ground around. */
    | { readonly op: 'gather'; readonly item: string; readonly count: number }
    /**
     * Brick 4, use an item on a block. `use` is a line of the knowledge table (a hoe on earth,
     * a bucket on water...); `at` is the cell that changes, null when the nearest block of
     * the right kind will do.
     */
    | { readonly op: 'use'; readonly use: number; readonly at: Pos | null }
    /** Brick 7, use an item on creatures, until `count` more of `item` is held. `use` is a line of the knowledge table. */
    | { readonly op: 'useOnEntity'; readonly use: number; readonly item: string; readonly count: number; readonly bearing?: readonly string[] }
    /** Brick 9, use what is in hand: eat. */
    | { readonly op: 'consume'; readonly item: string; readonly times: number }
    /** Cast a fishing rod into the water in sight and reel in what bites, until `count` more of `item` is held. */
    | { readonly op: 'fish'; readonly item: string; readonly count: number }
    | { readonly op: 'surface' }
    /** Walk into the portal at `portal` and come out in `dimension`. */
    | { readonly op: 'cross'; readonly portal: Pos; readonly dimension: string }
    /** Brick 4 on each frame of the End portal around `at` that has no eye yet: `eyes` of them. */
    | { readonly op: 'fill'; readonly at: Pos; readonly eyes: number }
    /** A block brought down onto what is carried for it (knowledge `toppled`), and picked up. */
    | { readonly op: 'topple'; readonly block: string; readonly onto: string }
    /** Raids on a village started by an ominous bottle and fought to their end, for what they give (knowledge `raided`): a totem. */
    | { readonly op: 'raid'; readonly item: string; readonly raids: number }
    /** Trial spawners made ominous by a bottle fought until they give their keys, and ominous vaults opened with them (knowledge `trialed`). */
    | { readonly op: 'trial'; readonly item: string; readonly count: number }
    /** Bottles filled in the clouds a creature leaves lying (knowledge `bottled`): the dragon's breath. */
    | { readonly op: 'bottle'; readonly item: string; readonly count: number }
    /**
     * A creature let kill others where the bot stands, what they leave picked up, and the creature then fought (knowledge
     * `killedBy`): the wither, among the animals of the field, for its roses.
     */
    | { readonly op: 'loose'; readonly item: string; readonly count: number; readonly mob: string }
    /** A creature called up out of blocks put down in its shape (knowledge `summoned`): the wither. */
    | { readonly op: 'summon'; readonly mob: string }
    /** Go to the stronghold the seed puts at this column, and down into it until its portal room is in sight. */
    | { readonly op: 'delve'; readonly at: Pos; /** The stronghold is first located with eyes of ender. */ readonly byEyes?: boolean }
    | { readonly op: 'fight'; readonly within: number }
    | { readonly op: 'flee'; readonly distance: number }
    /** Lead grown animals of a kind to a spot, their food in hand, until `total` of them stand there. */
    | { readonly op: 'herd'; readonly mob: string; readonly at: Pos; readonly within: number; readonly count: number; readonly total: number }
    /** Feed grown animals at a spot two by two: one young per pair. */
    | { readonly op: 'breed'; readonly mob: string; readonly at: Pos; readonly within: number; readonly pairs: number }
    /** Enchant `times` items of a kind at an enchanting table, paid in lapis and experience levels, as `wish` says. */
    | { readonly op: 'enchant'; readonly item: string; readonly times: number; readonly wish?: Wish }
    /**
     * At an anvil, `item` with `with` beside it: an enchanted book (bearing `enchantments`) puts its enchantments on it, the
     * item's own material repairs it, another of the same item does both. Counted in the ledger under `key`.
     */
    | { readonly op: 'anvil'; readonly key: string; readonly item: string; readonly with: string; readonly enchantments?: readonly string[] }
    /**
     * At a brewing stand, `count` bottles (three at most) of `from` brewed with each ingredient of `steps` in turn into
     * `gives`, on one powder of fuel: water into an awkward potion with nether wart, then into a potion of fire resistance
     * with magma cream.
     */
    | { readonly op: 'brew'; readonly from: string; readonly steps: readonly string[]; readonly gives: string; readonly count: number }
    /** At a grindstone, the enchantments of `item` taken off, its curses aside. Counted in the ledger under `key`. */
    | { readonly op: 'grindstone'; readonly key: string; readonly item: string }
    /**
     * At a smithing table, `count` of `base` each upgraded into `gives` with one `addition` and one `template` (a diamond
     * pickaxe into a netherite one): what the base bears stays on it.
     */
    | { readonly op: 'smith'; readonly base: string; readonly addition: string; readonly template: string; readonly gives: string; readonly count: number }
    /** Kill what comes down an xp farm, by hand, until the experience reaches `level`. */
    | { readonly op: 'grind'; readonly at: Pos; readonly dimension: string; readonly level: number };

// ---- what is known of the game ---------------------------------------------------

export interface Recipe {
    readonly item: string;
    readonly count: number;
    readonly ingredients: Readonly<Record<string, number>>;
    readonly table: boolean;
}

export interface Drop {
    readonly block: string;
    readonly item: string;
    /** Tools able to harvest the block, weakest first. Empty = bare hand. */
    readonly tools: readonly string[];
}

export interface Mob {
    readonly health: number;
    /** What one kill drops of each item: below one for what only drops by luck (a wither skeleton's skull). */
    readonly drops: Readonly<Record<string, number>>;
    /** What each level of looting on the blade adds to the chance of a drop of luck (`RARE_DROPS`). */
    readonly looting?: Readonly<Record<string, number>>;
}

/** What using an item on a block does (brick 4). */
export interface BlockUse {
    /** Any of these items does it. */
    readonly tools: readonly string[];
    /** The blocks it is used on, or any block. */
    readonly on: readonly string[] | 'any';
    /** The cell that changes (the block itself, or the one above it) and what it may turn into; null when no block changes. */
    readonly change: { readonly cell: 'itself' | 'above'; readonly into: readonly string[] } | null;
    readonly takes: Readonly<Record<string, number>>;
    readonly gives: Readonly<Record<string, number>>;
    /** A kind of block that appears around as a result (obsidian, from water on lava). */
    readonly reveals: string | null;
    /**
     * The liquid poured is left running over what it changes (water over lava): poured from a niche
     * dug beside it, it goes on turning the lava it reaches, under each block mined out included,
     * so that nothing mined falls into lava.
     */
    readonly leftToRun?: boolean;
    /** Only works with nothing solid on top: earth is tilled in the open, not under a block of grass. */
    readonly open?: boolean;
    /**
     * What it makes only lasts with this block close by, on its level (tilled earth dries back to
     * dirt away from water). When the goal puts such a block within reach, that block comes first.
     */
    readonly lastsNear?: { readonly block: string; readonly within: number };
    /** It works by luck: tried this many times in a row before it is given up (bone meal grows a fungus two times in five). */
    readonly tries?: number;
    /** It only works in these biomes (bone meal on grass brings up the flowers of the biome). */
    readonly biomes?: readonly string[];
    /** Used on a block of what it reveals, it makes about this many more of it around (moss spreading, with bone meal). */
    readonly spreads?: number;
}

/** What using an item on a creature gives (brick 7). */
export interface EntityUse {
    readonly tools: readonly string[];
    readonly on: string;
    /** Used up each time: a bucket becomes a bucket of milk. */
    readonly takes: Readonly<Record<string, number>>;
    readonly gives: Readonly<Record<string, number>>;
    /** A villager's offer instead of a tool: what is taken is paid for what is given, at the villager's own price (these figures are the usual ones, the villager has the last word). */
    readonly trade?: true;
    /** Only done with one in sight (a cleric to buy from): nobody sets off to look for a village for what can be had some other way. */
    readonly inSight?: true;
    /** What the offer bears is the villager's (the enchantment of a librarian's book): only made for named enchantments, which the gesture looks for among the offers. */
    readonly bearing?: true;
    /**
     * Tossed to the creature, which throws something back at random (a piglin's barter): `gives` is what one toss yields on
     * average, a fraction of an item, and the plan pays for as many tosses as that average asks.
     */
    readonly barter?: true;
    /** Done only wearing one of these: a piglin attacks whoever wears no gold, and barters with nobody it attacks. */
    readonly wears?: readonly string[];
}

/** One item of what a fishing rod reels in (see `caught`). */
export interface Catch {
    readonly perCatch: number;
    /** A treasure: only reeled in where the bobber floats in open water (five by five of water, two deep, and air above). */
    readonly open?: true;
}

/** A cloud a bottle is filled in: what it is filled with, the creature that leaves the cloud lying, the world where it does. */
export interface Bottled {
    readonly with: string;
    readonly of: string;
    readonly dimension: string;
}

export interface Knowledge {
    readonly recipes: readonly Recipe[];
    readonly drops: readonly Drop[];
    /** Animals worth hunting. */
    readonly mobs: Readonly<Record<string, Mob>>;
    /** Damage per hit; a bare hand does 1. */
    readonly weapons: Readonly<Record<string, number>>;
    /** What shoots from afar -> what it shoots (a bow, arrows): one carried with something for it is a fight that keeps its distance. */
    readonly launchers?: Readonly<Record<string, readonly string[]>>;
    /** Output -> the items that smelt into it. */
    readonly smelting: Readonly<Record<string, readonly string[]>>;
    readonly uses: readonly BlockUse[];
    readonly entityUses: readonly EntityUse[];
    /** Blocks put down with an item of another name (wheat, with seeds). */
    readonly placedWith: Readonly<Record<string, string>>;
    /** Blocks that only hold on certain ground (wheat, on farmland). */
    readonly growsOn: Readonly<Record<string, readonly string[]>>;
    /** Blocks that only hold out of the light (a mushroom): below that light level, unless they stand on one of those grounds. */
    readonly dim: Readonly<Record<string, { readonly below: number; readonly unless: readonly string[] }>>;
    /** Blocks that hang on the side of another instead of standing on ground (cocoa, on a jungle log). */
    readonly hangsOn: Readonly<Record<string, readonly string[]>>;
    /** Blocks that are put down in water and nowhere else (kelp). */
    readonly submerged: readonly string[];
    /** Blocks that hang under another and grow downwards (glow berries, under stone). */
    readonly hangsUnder: Readonly<Record<string, readonly string[]>>;
    /** Blocks that are sown back once taken (the logs of a tree): with what, and how many of it one takes. */
    readonly sownBack: Readonly<Record<string, { readonly seed: string; readonly count: number }>>;
    /** Of those, the ones that also need water right beside that ground (sugar cane). */
    readonly wetBeside: readonly string[];
    /** Food -> how much of the hunger bar one item fills. */
    readonly foods: Readonly<Record<string, number>>;
    /** The foods that make a meal to take along (down a mine, into a lair): a berry or a slice of melon is no meal. */
    readonly meals: readonly string[];
    /** What a fishing rod reels in, by item: how many of it one catch gives on average, and whether it only bites in open water (a treasure). */
    readonly caught: Readonly<Record<string, Catch>>;
    /** Fuel -> how many items one unit smelts. */
    readonly fuels: Readonly<Record<string, number>>;
    /** Blocks that are dug for rather than walked to, with the height at which they are most common. */
    readonly underground: Readonly<Record<string, number>>;
    /** Blocks one can walk through once placed (a torch). */
    readonly passable: ReadonlySet<string>;
    /** Animals that are kept: what they follow and are bred with, the first being the one to fetch. */
    readonly livestock: Readonly<Record<string, readonly string[]>>;
    /**
     * Blocks that are not mined but brought down, by what they are brought down onto: struck, the dragon egg teleports
     * away; fallen into the cell of a torch, it breaks into its item.
     */
    readonly toppled: Readonly<Record<string, string>>;
    /** What one raid fought to its end gives at the least, by item: a totem of undying, from the evoker of its last wave. */
    readonly raided: Readonly<Record<string, number>>;
    /** What a round of ominous trial spawners beaten and their vaults opened gives at the least, by item: a key, a heavy core. */
    readonly trialed: Readonly<Record<string, number>>;
    /** What an empty bottle takes out of the clouds a creature leaves lying, by item: the dragon's breath. */
    readonly bottled: Readonly<Record<string, Bottled>>;
    /** What a creature leaves where another kills it, by item: the creature that kills, and the creatures it is let kill. */
    readonly killedBy: Readonly<Record<string, { readonly by: string; readonly victims: readonly string[] }>>;
    /** Creatures called up out of blocks put down in a shape (the wither), by the creature. */
    readonly summoned: Readonly<Record<string, SummonShape>>;
    /** What an enchanting table takes: tools, weapons, armor, a book. */
    readonly enchantable: ReadonlySet<string>;
    /** What comes out of the table under another name (a book, as an enchanted book). */
    readonly enchantedAs: Readonly<Record<string, string>>;
    /** The enchantments a table offers, with the kind of item each goes on (a book takes any of them). */
    readonly enchantments: Readonly<Record<string, string>>;
    /** Of the items the table takes, the kinds of enchantments each takes. */
    readonly enchantCategories: Readonly<Record<string, readonly string[]>>;
    /** Blocks whose breaking gives experience: what drops of them, and the points one such item is worth on average. */
    readonly experience: Readonly<Record<string, { readonly item: string; readonly points: number }>>;
    /** At a brewing stand, what bottles become with an ingredient (potions.ts), those whose every item the game knows. */
    readonly brews?: readonly { readonly from: string; readonly with: string; readonly gives: string }[];
    /** At a smithing table, what an item becomes with an addition and a template, all three used up (knowledge.ts, `SMITHING`). */
    readonly smithing?: readonly Smithing[];
    /** What is only found in the chests of a structure, by where: said to the player, never searched for. */
    readonly looted?: Readonly<Record<string, string>>;
}

/** One upgrade at a smithing table: `base` with `addition` and `template` gives `gives`. */
export interface Smithing {
    readonly base: string;
    readonly addition: string;
    readonly template: string;
    readonly gives: string;
}

// ---- reading a state -------------------------------------------------------------

export const AIR = 'air';

export const key = (p: Pos): string => `${p.x},${p.y},${p.z}`;
export const dist = (a: Pos, b: Pos): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const cellAt = (s: State, p: Pos): string => s.cells[key(p)] ?? AIR;
export const count = (s: State, item: string): number => s.inventory[item] ?? 0;
export const held = (s: State, items: readonly string[]): number => items.reduce((sum, item) => sum + count(s, item), 0);
export const all = (of: readonly Condition[]): Condition => ({ kind: 'all', of });
export const has = (items: readonly string[], n: number): Atom => ({ kind: 'has', items, count: n });
export const herdKey = (mob: string, at: Pos): string => `${mob}@${key(at)}`;
/** Enchanted items held among these: a book is held enchanted as an enchanted book. */
export const enchantedHeld = (s: State, items: readonly string[], know: Knowledge): number => items.reduce((sum, item) => sum + (s.enchanted?.[know.enchantedAs[item] ?? item] ?? 0), 0);

/** The experience points it takes to reach a level from nothing, by the game's own formula. */
export function pointsAt(level: number): number {
    if (level <= 16) return level * level + 6 * level;
    if (level <= 31) return Math.round(2.5 * level * level - 40.5 * level + 360);
    return Math.round(4.5 * level * level - 162.5 * level + 2220);
}

/** The level that many experience points make. */
export function levelOf(points: number): number {
    let level = 0;
    while (pointsAt(level + 1) <= points) level++;
    return level;
}

/** How many animals of a kind a condition counts at its spot. */
export type Age = 'grown' | 'young';

export function herdCount(s: State, mob: string, at: Pos, of?: Age): number {
    const herd = s.herds[herdKey(mob, at)] ?? { adults: 0, young: 0 };
    return of === 'grown' ? herd.adults : of === 'young' ? herd.young : herd.adults + herd.young;
}

export const neighbours = (p: Pos): Pos[] => [
    { ...p, y: p.y - 1 },
    { ...p, x: p.x + 1 },
    { ...p, x: p.x - 1 },
    { ...p, z: p.z + 1 },
    { ...p, z: p.z - 1 },
    { ...p, y: p.y + 1 },
];

export const threatsWithin = (s: State, within: number): Threat[] =>
    s.threats.filter(threat => dist(threat.at, s.at) <= within).sort((a, b) => dist(a.at, s.at) - dist(b.at, s.at));

export function holds(c: Condition, s: State, know: Knowledge): boolean {
    switch (c.kind) {
        case 'all':
            return c.of.every(sub => holds(sub, s, know));
        case 'has':
            return held(s, c.items) >= c.count;
        case 'block':
            return c.blocks.includes(cellAt(s, c.at));
        case 'station':
            return s.stations.includes(c.block);
        case 'support':
            return (c.against ?? neighbours(c.cell)).some(p => {
                const block = cellAt(s, p);
                return block !== AIR && !know.passable.has(block);
            });
        case 'off':
            return key(s.at) !== key(c.cell) && key({ ...s.at, y: s.at.y + 1 }) !== key(c.cell);
        case 'sees':
            return c.what.some(kind => s.visible[kind] !== undefined || s.assumed.includes(kind));
        case 'plenty':
            return (s.many?.[c.what] ?? 0) >= c.count;
        case 'near': {
            if (c.to === 'self') return true;
            if ('pos' in c.to) return dist(s.at, c.to.pos) <= c.within;
            const player = own(s.players, c.to.player);
            return player !== undefined && player.distance <= c.within;
        }
        case 'clear':
            return threatsWithin(s, c.within).length === 0;
        case 'dim':
            return s.bright?.[key(c.at)] !== true;
        case 'lit':
            return s.light >= c.min || count(s, 'torch') === 0;
        case 'fed':
            return s.food >= hungerTarget(c.min, s);
        case 'breath':
            return s.air >= c.min;
        case 'in':
            return s.dimension === c.dimension;
        case 'open':
            return s.endPortal !== undefined && s.endPortal !== null && key(s.endPortal.at) === key(c.at) && s.endPortal.missing === 0;
        case 'safe':
            return s.health >= c.health || threatsWithin(s, c.within).length === 0;
        case 'delivered':
        case 'explored':
        case 'slain':
        case 'tamed':
            return (s.ledger[c.key] ?? 0) >= (c.kind === 'explored' ? c.hops : c.count);
        case 'creatures':
            return herdCount(s, c.mob, c.at, c.of) >= c.count;
        case 'enchanted':
            return enchantedHeld(s, c.items, know) >= c.count;
        case 'level':
            return (s.xp ?? 0) >= pointsAt(c.min);
        case 'combined':
            return (s.ledger[c.key] ?? 0) >= 1;
    }
}

/** Health only comes back on a nearly full stomach. */
export const HEALING_FOOD = 18;
const HURT_BELOW = 16;

/** How full the hunger bar should be: `min` when all is well, enough to heal when hurt. */
export function hungerTarget(min: number, s: State): number {
    return s.health < HURT_BELOW ? Math.max(min, HEALING_FOOD) : min;
}

export function atoms(c: Condition): Atom[] {
    return c.kind === 'all' ? c.of.flatMap(atoms) : [c];
}

/** How many of its atoms a condition still misses: the measure of what is left to do. */
export function unmet(c: Condition, s: State, know: Knowledge): number {
    return atoms(c).filter(atom => !holds(atom, s, know)).length;
}

// Shared vocabulary of the companion loop. Nothing here depends on mineflayer.
import type { Facing, RoomSpec, Site } from './room.ts';
import type { Frame, PlannedCell, Shape } from './shapes.ts';
import type { Footprint, Terrain } from './site.ts';

export type ItemName = string;
export type BlockName = string;
export type MobName = string;

/** Item counts, absent key = 0. */
export type Inventory = Readonly<Record<ItemName, number>>;

export interface Recipe {
    readonly result: ItemName;
    readonly resultCount: number;
    /** Ingredient counts for one craft. */
    readonly ingredients: Readonly<Record<ItemName, number>>;
    /** True when the recipe does not fit in the 2x2 inventory grid. */
    readonly needsTable: boolean;
}

export interface BlockSource {
    readonly block: BlockName;
    /** Tools able to harvest the block, cheapest first. Empty = bare hand. */
    readonly tools: readonly ItemName[];
    /** Minimum number of items dropped per block. */
    readonly yield: number;
}

export interface MobSource {
    readonly mob: MobName;
    /** Minimum number of items dropped per kill. */
    readonly yield: number;
}

/** Static knowledge about the game version: recipes, drops, tools. */
export interface GameData {
    hasItem(name: string): boolean;
    itemNames(): readonly ItemName[];
    stackSize(item: ItemName): number;
    /** True when the item can be placed as a block. */
    isBlock(item: ItemName): boolean;
    /** True for a block one can walk through once placed (torch, flower…). */
    isWalkThrough(block: BlockName): boolean;
    recipes(item: ItemName): readonly Recipe[];
    blockSources(item: ItemName): readonly BlockSource[];
    /** Farm animals that drop the item when killed. */
    mobSources(item: ItemName): readonly MobSource[];
    /** Alternatives that smelt into the item, empty when it is not smeltable. */
    smeltInputs(item: ItemName): readonly ItemName[];
    /** The kinds of enchantments the item takes (weapon, mining, armor...), empty for none. */
    enchantCategories?(item: ItemName): readonly string[];
    /**
     * The enchantments of the game: the kind of item each goes on, whether a table offers it (mending only comes from elsewhere),
     * and whether it is a curse (a grindstone leaves those on).
     */
    enchantments?(): readonly { readonly name: string; readonly category: string; readonly table: boolean; readonly curse?: true; readonly max?: number }[];
    /** What repairs the item at an anvil (diamond for a diamond pickaxe), empty for one that does not wear or that nothing repairs. */
    repairWith?(item: ItemName): readonly ItemName[];
}

export interface BlockLookup {
    /** Look for all these kinds at once, before asking about them one by one: one sweep of the area instead of one each. */
    scan?(blocks: readonly BlockName[]): void;
    has(block: BlockName): boolean;
    /** How far the nearest one is, a level of height counting for three blocks. Null when unknown. */
    distance?(block: BlockName): number | null;
}

/** What the planner needs to know about the surroundings. */
export interface Surroundings {
    /** Block types within walking distance, worth going to. */
    readonly nearbyBlocks: BlockLookup;
    /** Crafting table / furnace close enough for the crafting and smelting skills to use. */
    readonly stations: BlockLookup;
    /** Adult farm animals within hunting distance, by mob name. */
    readonly nearbyMobs: BlockLookup;
}

/** What the bot is busy with while it obtains something, for the chat lines. */
export interface StepInfo {
    readonly kind: 'mine' | 'hunt' | 'craft' | 'smelt';
    readonly item: ItemName;
    readonly count: number;
}

// ---- tasks, stance and reports ------------------------------------------------

/** A creature's shape of blocks (knowledge `summoned`): cells across its width and up from its foot. */
export interface SummonShape {
    readonly cells: readonly { readonly along: number; readonly up: number; readonly blocks: readonly string[] }[];
    readonly clear: readonly { readonly along: number; readonly up: number }[];
}

export interface Position {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

/** Where a tree stood, and the sapling that goes back there: one cell, or the square of a tree that only grows from four; no cell for a tree that cannot be sown back. */
export interface Stump {
    readonly feet: readonly Position[];
    readonly sapling: BlockName;
}

/**
 * What a task is part of: the pattern it was expanded from and the words of the player it
 * answers. Carried by the task, so it is saved with the queue and survives a restart. It is there
 * for what is said, to the model and to the player: the engine never reads it.
 */
export interface Purpose {
    /** The pattern that was called, and what this task is in it when that says more: a structure, a pattern called inside. */
    readonly pattern?: string;
    readonly part?: string;
    /** What the player said, cut short, and who said it. */
    readonly asked?: string;
    readonly by?: string;
    /** Which task of that request this one is, and of how many. */
    readonly nth?: number;
    readonly of?: number;
}

/**
 * A task as the executor runs it: names resolved, quantities and player filled in. `id` is the number
 * the model reads it by in [STATE] ("#4"), given once when it is queued and kept wherever it goes
 * (the queue, the tasks put aside): a task taken back is the same task, with what it already settled.
 */
export type Task = Work & { readonly purpose?: Purpose; readonly id?: number };

type Work =
    /**
     * `trees`: that many whole trees are felled, whatever logs they give, and each is sown back
     * before the next. `felled` counts those begun, `stumps` are the ones not sown back yet: both
     * are kept with the task, so that a restart neither forgets a tree nor fells one too many.
     */
    | { readonly type: 'obtain'; readonly items: readonly ItemName[]; readonly count: number; readonly trees?: number; readonly felled?: number; readonly stumps?: readonly Stump[] }
    | { readonly type: 'give'; readonly items: readonly ItemName[] | 'all'; readonly count: number | null; readonly player: string }
    /**
     * `into`: null for the chests around or the nearest one remembered; "ender" for an ender chest the bot knows; "player"
     * for the chest at the side of the player; or a place, for the chest nearest to it. With it, only that chest is used.
     */
    | { readonly type: 'store'; readonly items: readonly ItemName[] | 'all'; readonly count: number | null; readonly into: string | null; readonly player: string | null }
    | { readonly type: 'come'; readonly player: string }
    | { readonly type: 'goto'; readonly place: string }
    /**
     * Keep a machine the player built running (engine/machine.ts): stand where every part of it runs and stay there. `at`: a
     * spot in it fixed when the turn was checked (where the player stood, a block they hit, coordinates), else `place`, one
     * the bot knows, gone to first; neither, where the bot stands.
     */
    | { readonly type: 'tend'; readonly at: Position | null; readonly place: string | null }
    /**
     * Look over something the bot built (`structure`, the id of its record in `Builds`) block by block against its plan, and
     * put right what is not as planned: a block missing, another in its place, one standing the wrong way, rock in a way dug.
     */
    | { readonly type: 'check'; readonly structure: string; /** What it is, in words, as its record names it. */ readonly name?: string }
    /** Go to another world (the nether, the overworld, the End) through a portal. */
    /** `far`: the player agreed to a long search for what the way there lacks (what the eyes of the End portal are made of). */
    | { readonly type: 'travel'; readonly dimension: string; readonly far?: true }
    /** `at`: the spot named, when it is not where the bot stands at the time (the player's, a block they hit, coordinates). */
    /** `kind`: a landmark the player says the spot is, which the engine can use (an xp farm). */
    /** `of`: a place known by then whose spot it takes (a mark of a pattern, named as a landmark once it is built). */
    | { readonly type: 'mark'; readonly place: string; readonly at?: Position; readonly of?: string; readonly kind?: string; readonly use?: readonly MachineStep[] }
    /**
     * A rule on what may be taken out of chests (see chests.ts): an item anywhere, the chests around
     * a place, or both. `player` is whoever said it, for "this chest" (the one at their side).
     */
    /**
     * Go to a chest, open it, and take `items` out of it (`count` of them, null for all there is), or
     * only look inside when `items` is null. The chest is the nearest to a place, to the player (the
     * one at their side), or to the bot. Asked for by the player in person, so no rule on chests is
     * consulted: it is the player's chest and word.
     */
    | { readonly type: 'take'; readonly items: readonly ItemName[] | null; readonly count: number | null; readonly place: string | null; readonly player: string | null }
    /** Find where the nearest structure or slime chunk of a kind is, from the world's seed (see seed.ts). */
    /**
     * `go`: walk there too. `y`: and once in the column, go to this height (what lies underground
     * is entered that way; the seed gives no height, the player does). A height implies `go`.
     */
    | { readonly type: 'locate'; readonly what: string; readonly go: boolean; readonly y: number | null }
    | { readonly type: 'reserve'; readonly item: ItemName | null; readonly place: string | null; readonly allowed: boolean; readonly player: string | null }
    | { readonly type: 'explore' }
    /**
     * Bed: `now` goes to bed (by day, the click on the bed only sets the spawn there); `never` keeps the bot up when the
     * players go to bed, `with_players` has it go to bed with them again, as it does unless told otherwise.
     */
    | { readonly type: 'sleep'; readonly when: 'now' | 'with_players' | 'never' }
    /** Feed adults of a kind in pairs so that they breed. */
    | {
          readonly type: 'breed';
          readonly mob: MobName;
          readonly pairs: number;
          /** Where the animals to breed are kept, settled when the turn is checked; around the bot when left out. */
          readonly place?: string;
          /** Set when the task starts and saved: where the herd is, and how many animals are wanted there in the end. */
          readonly goal?: { readonly at: Position; readonly count: number };
      }
    /**
     * Kill creatures of a kind, for the kill itself (a monster that troubles the player, the dragon of the End). `asIs`: the
     * player said to go as the bot is, without what the fight is prepared with (threats.ts, provisions; a boss's blade). `risky`:
     * the player, told of a risk the fight runs, said to take it.
     */
    | { readonly type: 'kill'; readonly mob: MobName; readonly count: number; readonly asIs?: boolean; readonly risky?: boolean }
    /** Lead animals of a kind to a named place, food in hand, and leave them there. */
    | { readonly type: 'herd'; readonly mob: MobName; readonly count: number; readonly place: string }
    /**
     * Tame creatures of a kind to ride or to carry (knowledge.ts, MOUNTS), and put on them what they are ridden with: a saddle,
     * and a chest when `chest` (a pack animal). They are the bot's own from then on, ridden whenever a way is long. Or a pet
     * (PETS), fed until it is tame, left sitting where it was tamed.
     */
    | { readonly type: 'tame'; readonly mob: MobName; readonly count: number; readonly chest?: true }
    /**
     * Tell the bot's own pets (knowledge.ts, PETS) of a kind, or all of them when `mob` is null, to sit or to stand up and follow
     * it. The one the player looks at, when they look at one of them; else all of them in sight.
     */
    | { readonly type: 'pet'; readonly mob: MobName | null; readonly sit: boolean; readonly player: string | null }
    /**
     * Enchant `count` items of a kind at an enchanting table. `goal`, set when the task starts and saved: how many enchanted
     * ones are to be held in the end (an enchanted book is held as such), so that a restart does not enchant one too many.
     */
    | {
          readonly type: 'enchant';
          readonly item: ItemName;
          readonly count: number;
          /** Enchantments to look for among the offers of the table, the most wanted first: an offer showing one is taken first. */
          readonly enchantments?: readonly string[];
          /** The level of the offer aimed at: that many experience levels are held before going to the table. */
          readonly level?: number;
          /** The most levels, and lapis, one enchanting may cost (1 to 3). */
          readonly spend?: number;
          /** How many times the offers may be turned over with a book when none shows a wanted enchantment; 0 when no book can be had. */
          readonly rerolls?: number;
          readonly goal?: number;
      }
    /**
     * At an anvil, `item` with `with` beside it: an enchanted book (one bearing `enchantments`, when given) puts its
     * enchantments on it, the item's own material repairs it, another of the same item does both. `with` the grindstone,
     * the item's enchantments are taken off there instead. `done`, saved as soon as the anvil or the grindstone did it: what
     * was put beside is gone, the enchantments too, and the work is not done again after a restart.
     */
    | { readonly type: 'combine'; readonly item: ItemName; readonly with: ItemName; readonly enchantments?: readonly string[]; readonly done?: true }
    /** Go far looking for something that is not found around here. Only ever sent once the player agreed to it. */
    | { readonly type: 'search'; readonly items: readonly ItemName[]; readonly count: number }
    /** Go back to where the bot died, to pick up what it dropped there. */
    | { readonly type: 'recover'; readonly at: Position; /** The world they lie in, when not the one the bot came back to life in (the End). */ readonly dimension?: string }
    /**
     * Build a shape. `block` is null only for filling a space with whatever is carried.
     * `cells` is null until the task starts: the shape is then laid out from where the bot
     * stands (after going `where` asked) and saved, so a restart continues the same build.
     */
    | {
          readonly type: 'build';
          readonly shape: Shape;
          readonly block: BlockName | null;
          readonly where: BuildLocation;
          readonly direction: Facing | null;
          readonly cells: readonly PlannedCell[] | null;
          /** Spots of the build to remember as places once it is laid out, in frame coordinates [right, up, forward]. */
          readonly marks?: readonly BuildMark[];
          /**
           * Builds that share a key share a frame: the first one laid out fixes it, and it is
           * written on the others still in the queue, so that they line up with it. With a
           * footprint, the frame is put on the nearest clear, level patch that holds it all;
           * unless `exact`, which puts it right on the spot asked for, whatever stands there.
           */
          readonly site?: { readonly key: string; readonly frame: Frame | null; readonly footprint?: Footprint; readonly exact?: boolean };
          /**
           * Set on the task that makes room for a pattern: its cells are not written in advance
           * but read off the ground when it starts (what is in the way, what is missing underneath).
           */
          readonly terrain?: Exclude<Terrain, 'none'>;
          /** The blocks put down only to rest others on, written as soon as they stand: taken down once the build does, after a restart too. */
          readonly scaffold?: readonly Position[];
          /** The rock of its site its walks dug through, written as soon as it is: shut once the build stands, after a restart too. */
          readonly breaches?: readonly (Position & { readonly block: string })[];
          /** Set when the build puts right what a look over something built found (`check`): what that is, in words. */
          readonly checking?: string;
      }
    /**
     * The imperative way out of a pattern: gestures played in order, wrapped in the condition
     * they are there to make true. Skipped when it already holds, checked again once played.
     * A word "@place" in a gesture stands for the three coordinates of that place.
     */
    | { readonly type: 'script'; readonly label: string; readonly ensures: ScriptGoal; readonly bricks: readonly string[] }
    /** Fill the last room dug back in, with `materials` or with whatever building blocks are carried when null. */
    | { readonly type: 'fill'; readonly materials: readonly ItemName[] | null }
    /**
     * `site` is null until the task starts: the bot first goes `where` asked, then the room
     * is dug from where it stands, towards `direction` (the way it faces when null).
     */
    | {
          readonly type: 'dig';
          readonly room: RoomSpec;
          readonly where: DigLocation;
          readonly direction: Facing | null;
          readonly site: Site | null;
      };

/**
 * Something the bot built, as it was planned: every cell of it, those dug out too, so that it can be looked over later and put
 * right. The builds of one pattern make one record (`id` is the pattern's site key); a build of its own makes one too.
 */
export interface BuiltRecord {
    readonly id: string;
    /** What it is, as the player would name it: the pattern's name, or the shape built. */
    readonly name: string;
    readonly dimension: string;
    readonly cells: readonly PlannedCell[];
    /** The pattern's site, for the walks of a repair: its rock is the walls of what stands. */
    readonly site?: { readonly key: string; readonly frame: Frame | null; readonly footprint?: Footprint };
}

/** What the bot built, kept to be looked over again: a file of its own, as a plan is hundreds of cells long. */
export interface Builds {
    builtStructures(): readonly BuiltRecord[];
    saveBuilt(record: BuiltRecord): void;
}

export interface BuildMark {
    readonly place: string;
    readonly at: readonly [number, number, number];
}

export type ScriptGoal =
    | { readonly kind: 'has'; readonly items: readonly ItemName[]; readonly count: number }
    | { readonly kind: 'block'; readonly place: string; readonly blocks: readonly BlockName[] }
    /** At least `count` creatures of a kind stand within `within` blocks of a place. */
    | { readonly kind: 'creatures'; readonly mob: MobName; readonly place: string; readonly within: number; readonly count: number };

/** A room the bot dug: what it needs to light it or fill it back later. */
export interface RoomRecord {
    readonly room: RoomSpec;
    readonly site: Site;
    /** The blocks that were solid before the digging. */
    readonly dug: readonly Position[];
}

export interface Rooms {
    /** The room dug most recently. */
    last(): RoomRecord | undefined;
    save(record: RoomRecord): void;
}

/** Where to build: like a dig location, or in the frame of the last room dug. */
export type BuildLocation = DigLocation | { readonly kind: 'room' };

/** Where a room is to be dug. */
export type DigLocation =
    | { readonly kind: 'here' }
    | { readonly kind: 'player'; readonly player: string }
    | { readonly kind: 'place'; readonly place: string }
    /** Next to the nearest block among these (a tree, a chest…). */
    | { readonly kind: 'block'; readonly blocks: readonly BlockName[] }
    /**
     * An exact spot, fixed when the turn was checked: the one standing on the block a player hit, or
     * coordinates the player gave. `facing` is the way the player looked as they hit it, null for coordinates.
     */
    | { readonly kind: 'spot'; readonly at: Position; readonly facing: Facing | null };

/** What the bot does when it has no task. */
export type Stance =
    | { readonly kind: 'free' }
    /** `at`: a spot to keep to, gone back to after every task (where a machine runs), in that world. */
    | { readonly kind: 'stay'; readonly at?: Position; readonly dimension?: string }
    | { readonly kind: 'follow'; readonly player: string }
    | { readonly kind: 'guard'; readonly player: string };

export type FailureCode =
    | 'no_chest'
    | 'chest_full'
    /** The chest the plan counted on is no longer there. */
    | 'chest_gone'
    /** A rule says the bot may not take that out of that chest. */
    | 'reserved'
    /** The player asked for something out of a chest that does not hold it. */
    | 'not_in_chest'
    /** The seed shows none of what was asked for within the distance it is looked for. */
    | 'none_by_seed'
    | 'player_not_found'
    | 'unreachable'
    /** Items were tossed towards the player, who did not pick them up. */
    | 'not_received'
    /** Water or lava next to a block to dig. */
    | 'hazard'
    /** Ran out of blocks to place. */
    | 'missing_blocks'
    /** Going on meant breaking a rule of caution: digging the ground from under one's own feet. */
    | 'unsafe'
    /** The animals would not breed: they did a few minutes ago, or are too young. Nothing to do for now. */
    | 'resting'
    /** Waited out in a hole, the monsters about were still more than the bot takes on alone: it walked away from them. */
    | 'outnumbered'
    /** Every spawner around that makes what is sought (a trial spawner of trial chambers) was beaten, and rests before it wakes again. */
    | 'spent'
    /** Explored around without finding the resource; or what was to be killed is not there (dead already). */
    | 'not_found'
    /** Going on meant a risk the bot only takes on the player's word (a column over a fall that kills): the player is asked. */
    | 'risky'
    /** The game would not do it: an anvil's work too expensive, two items that do not go together. */
    | 'refused'
    /** Nothing came down an xp farm for a long while. */
    | 'idle'
    /** None of the villagers in sight trades it now: none offers it at its level, or it sold all it had of it until it works again. */
    | 'not_sold';

export type TaskBlockReason =
    /** There is no way to produce the item (trade, other dimension…). */
    | 'unsupported'
    | 'unknown_item'
    | FailureCode
    /** What is wanted is sown and still growing: nothing to do for now, and nothing wrong. */
    | 'not_ready'
    /** What is wanted grows in a field, and there is none around. */
    | 'not_sown'
    /** What is wanted only comes from far away: a long search, which the player has to agree to. */
    | 'scarce'
    /** What is wanted only comes from where the bot cannot go yet. */
    | 'beyond'
    /** Breeding takes two adults, and there are not two around. */
    | 'no_pair'
    /** The same step failed several times in a row. */
    | 'step_failed'
    | 'nothing_to_give'
    /** Lighting or filling was asked before any room was dug. */
    | 'no_room'
    /** What was to be planted only holds out of the light, and it is too bright there. */
    | 'too_bright'
    /** No enclosed space around to light or fill. */
    | 'no_space'
    /** The room would come out in the open: the ground slopes away, or there is too little of it above. */
    | 'open_ground'
    /** Nothing to build on around: open water every way. */
    | 'no_ground'
    /** The build has more blocks than the bot takes on at once. */
    | 'too_big'
    | 'unknown_place'
    /** Nothing built where the machine was to be. */
    | 'no_machine'
    /** What was to be looked over is no longer among what the bot remembers building. */
    | 'not_built'
    /** The machine is wider than the chunks the server runs round one player. */
    | 'machine_too_wide'
    /** Nowhere round the machine to stand where it runs. */
    | 'no_stand';

export type TaskReport =
    | {
          readonly outcome: 'done';
          readonly task: Task;
          /** What the task made, as the bags tell it after the gesture (what an enchanted item bears): the player is told that, not a guess. */
          readonly result?: string;
      }
    | {
          readonly outcome: 'blocked';
          readonly task: Task;
          readonly reason: TaskBlockReason;
          /** Item, place or player the reason is about. */
          readonly subject: string;
          /** Last lines logged by the failing skill, when there are any. */
          readonly detail: string;
      };

export type ExecutorEvent =
    /** The seed told where the nearest of a kind is: for the player to be told. */
    | { readonly type: 'located'; readonly spot: SeedSpot }
    /** A far search heads for where what it looks for lives, before it looks: `what` is the biome or structure, `source` how it was found. */
    /** The bot is about to build a creature out of blocks (the wither) and wake it: whoever is near has to stand back. */
    | { readonly type: 'summoning'; readonly mob: string; readonly at: Position }
    | { readonly type: 'heading'; readonly what: string; readonly x: number; readonly z: number; readonly away: number; readonly way: string; readonly source: 'seed' | 'chunks' | 'eyes' | 'map' }
    /** A chest the player pointed at was opened: what it holds now, for the player to be told. */
    | { readonly type: 'chest_opened'; readonly block: string; readonly items: Readonly<Record<string, number>> }
    | { readonly type: 'task_started'; readonly task: Task }
    | { readonly type: 'step_started'; readonly step: StepInfo }
    /** The plan changed: its first steps in words, and how many there are in all. */
    | { readonly type: 'plan'; readonly outline: string; readonly steps: number }
    | { readonly type: 'progress'; readonly item: ItemName; readonly have: number }
    | { readonly type: 'exploring'; readonly searchFor: readonly string[] }
    | { readonly type: 'digging'; readonly remaining: number }
    | { readonly type: 'building'; readonly remaining: number }
    | { readonly type: 'lighting'; readonly remaining: number }
    | { readonly type: 'filling'; readonly remaining: number }
    /** Monsters the bot cannot take on: it is digging in until they are gone. */
    | { readonly type: 'sheltering'; readonly why: string }
    /** Monsters the bot cannot take on, where digging in is no cover: it is leaving by a portal. */
    | { readonly type: 'withdrawing'; readonly why: string }
    /** Hungry with nothing left to eat: the bot goes off to find food, leaving what it was doing (following its player, a task). */
    | { readonly type: 'foraging'; readonly why: string }
    /** A raid on the village the bot is in: it leaves what it was doing to fight the raiders. */
    | { readonly type: 'defending'; readonly why: string }
    /** `why` is what the engine saw when it cut the gesture short; absent when the stop came from elsewhere (a reflex of Mindcraft, a new order). */
    | { readonly type: 'interrupted'; readonly why?: string }
    | { readonly type: 'resumed' }
    /** A player in sight went to bed: the bot goes too. */
    | { readonly type: 'bedtime'; readonly player: string }
    /** It could not: no bed to be had (`not_found`), monsters too near (`unsafe`), or none would do (`refused`). */
    | { readonly type: 'sleepless'; readonly code: FailureCode }
    /** `dropped` lists the queued tasks abandoned along with a blocked one. */
    | { readonly type: 'task_finished'; readonly report: TaskReport; readonly dropped: readonly Task[] }
    | { readonly type: 'queue_empty' };

export interface ExecutorState {
    readonly queue: readonly Task[];
    readonly stance: Stance;
    /** Told to stay up when the players go to bed; left out, it goes with them. */
    readonly awake?: boolean;
}

// ---- ports towards the game ---------------------------------------------------

export interface SkillOutcome {
    /** The gesture was cut short, by a reflex (fight, flight) or by a stop request. */
    readonly interrupted: boolean;
    readonly log: string;
    readonly code?: FailureCode;
    /** For a kill: how many died. */
    readonly killed?: number;
    /** For a taming: how many took to the bot. */
    readonly tamed?: number;
    /** For an enchanting or an anvil: the level asked for, when it was more than was held. For a trade: what one trade asked of what is paid. */
    readonly asked?: number;
    /** For an anvil: the work was done. */
    readonly worked?: boolean;
    /** For a build: what the walks between its cells put down to climb on, to take down once it stands. */
    readonly props?: readonly Position[];
    /** For a build: the rock of its site its walks dug through, with what stood there, to shut once it stands. */
    readonly breaches?: readonly (Position & { readonly block: string })[];
}

/** What one eye of ender thrown showed: where it was let go, which way it flew along the ground (of length one), where it ended. */
export interface EyeSight {
    readonly from: Position;
    readonly toward: { readonly x: number; readonly z: number };
    readonly end: Position;
    /** It flew to the stronghold itself, less than twelve blocks off: `end` is over it. */
    readonly over: boolean;
    /** It dropped and was picked back up, rather than broken. */
    readonly kept: boolean;
}

/** One item carried or worn, as an anvil sees it. */
export interface Gear {
    readonly item: ItemName;
    readonly enchantments: readonly string[];
    /** The level of each enchantment, when the world tells it. */
    readonly levels?: Readonly<Record<string, number>>;
    readonly wear: number;
}

/** How an offer of an enchanting table is chosen. */
export interface EnchantChoice {
    /** Enchantments looked for, the most wanted first; empty for none in particular. */
    readonly want: readonly string[];
    /** The most levels, and lapis, the offer may cost: 1 to 3. */
    readonly spend: number;
    /** The level of offer the player asked for: offers below it are only taken when there is none at it. */
    readonly level?: number;
    /** How many times the offers may be turned over with a book when none shows an enchantment of `want`. */
    readonly rerolls?: number;
    /** Bookshelves to have round the table, those carried put down first, for offers of `level`. */
    readonly shelves?: number;
}

/** Gestures in the world. Each resolves when the gesture ends, successfully or not. */
export interface Skills {
    /** Break blocks among `blocks` until `count` more of `item` are held. `felled` is told of each tree as it is begun: where it stands and what it is sown back with. */
    mine(blocks: readonly BlockName[], item: ItemName, count: number, felled?: (stump: Stump) => void): Promise<SkillOutcome>;
    craft(item: ItemName, times: number): Promise<SkillOutcome>;
    /** Smelt `count` of `input`, burning `fuel`. */
    smelt(input: ItemName, count: number, fuel: ItemName): Promise<SkillOutcome>;
    /** Kill animals among `mobs` and pick up their drops until `count` more of `item` are held. */
    hunt(mobs: readonly MobName[], item: ItemName, count: number): Promise<SkillOutcome>;
    /** Kill up to `count` creatures of a kind in sight, for the kill itself; `killed` says how many died. */
    slay(mob: MobName, count: number, risky?: boolean): Promise<SkillOutcome>;
    /** Tame up to `count` creatures of a kind in sight, saddle them, and put a chest on them when `chest` (a pet is fed instead); `tamed` says how many. */
    tame(mob: MobName, count: number, chest: boolean): Promise<SkillOutcome>;
    /** Tell the bot's own pets to sit or to follow it (see the `pet` task); `tamed` says how many now do. */
    orderPets(mob: MobName | null, sit: boolean, player: string | null): Promise<SkillOutcome>;
    /** One exploration hop, stopping early when one of the blocks (or animals) comes in sight. */
    explore(searchFor: readonly string[], kind: 'blocks' | 'mobs'): Promise<SkillOutcome>;
    /** A stretch of staircase or gallery in search of ore found around `level`, stopping early when one of the blocks is close by. */
    tunnel(searchFor: readonly BlockName[], level: number): Promise<SkillOutcome>;
    /**
     * Carry out planned cells in order: dig those marked air, place the others. `space`: every cell of the whole build to be
     * left open, as "x,y,z", those already open included: water already in it is no flood to stop a dig for.
     */
    /** `site`: the box of the pattern's site the cells belong to, whose rock a walk keeps out of (it is the walls of what is built). */
    build(cells: readonly PlannedCell[], space?: ReadonlySet<string>, site?: { readonly min: Position; readonly max: Position }): Promise<SkillOutcome>;
    /** Use an item on a block: the one in this cell, or the nearest in sight among these kinds. With `leftToRun`, a liquid poured onto the nearest of the kinds is poured from a niche and left running. */
    useOnBlock(tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }, leftToRun?: boolean): Promise<SkillOutcome>;
    /** Use an item on creatures of a kind until `count` more of `item` is held. */
    useOnEntity(tool: ItemName, kind: MobName, item: ItemName, count: number): Promise<SkillOutcome>;
    /** Toss `give` among creatures of a kind (gold to piglins), a handful at a time, and pick up `get` from what they throw back, until `count` more is held. */
    barter(kind: MobName, give: ItemName, get: ItemName, count: number): Promise<SkillOutcome>;
    /** Pay villagers `give` for `get`, each at its own offer, until `count` more of `get` is held. */
    trade(kind: MobName, give: ItemName, get: ItemName, count: number, bearing?: readonly string[]): Promise<SkillOutcome>;
    /**
     * Enchant one item of a kind, not enchanted yet, at the enchanting table nearby: among the offers that the levels held and
     * `spend` pay for (those of `level` at least, when there are), the one that shows the first enchantment of `want` it can,
     * else the best.
     */
    enchant(item: ItemName, choice: EnchantChoice): Promise<SkillOutcome>;
    /**
     * At the xp farm whose killing spot is `at`: walk there and strike what comes down it by hand, a tool's wear being
     * no price for a mob the farm left at a heart, until the experience reaches `level`. Fails when nothing comes, or when hurt.
     */
    grind(at: Position, level: number, use?: readonly MachineStep[]): Promise<SkillOutcome>;
    /**
     * At the anvil nearby, put `item` with `other` beside it: an enchanted book (one bearing `enchantments`, when given), the
     * item's own material (the most worn one is repaired) or another of the same item. `worked` once it is done; `asked`, the
     * levels the anvil asked for when they were more than were held.
     */
    anvil(item: ItemName, other: ItemName, enchantments: readonly string[]): Promise<SkillOutcome>;
    /** At the grindstone nearby, take the enchantments off `item`, its curses aside. `worked` once it is done. */
    grindstone(item: ItemName): Promise<SkillOutcome>;
    /**
     * At the brewing stand nearby, brew `count` bottles of `from` (three at most) with each ingredient of `steps` in turn,
     * fuelling the stand with a blaze powder when it has none.
     */
    brew(from: ItemName, steps: readonly ItemName[], count: number): Promise<SkillOutcome>;
    /**
     * At the smithing table nearby, upgrade `count` of `base` with `addition` and `template` (a diamond pickaxe with a netherite
     * ingot): the most enchanted one first, what it bears stays on it.
     */
    smith(template: ItemName, base: ItemName, addition: ItemName, count: number): Promise<SkillOutcome>;
    /** Feed adults of a kind, two by two, with whichever of these foods is carried. */
    /** Feed grown animals two by two, mates close to each other; those on the ground of `near` when given (see groundOf). */
    breed(mob: MobName, foods: readonly ItemName[], pairs: number, near?: { readonly at: Position; readonly within: number }): Promise<SkillOutcome>;
    /** Lead up to `count` animals of a kind to a position, one of these foods in hand, then leave and shut the gates behind. */
    herd(mob: MobName, foods: readonly ItemName[], count: number, to: Position): Promise<SkillOutcome>;
    /** Eat or drink one of an item. */
    consume(item: ItemName): Promise<SkillOutcome>;
    /**
     * Cast a fishing rod into the water nearby and reel in what bites, until `count` more of `item` is held. `open`: what is
     * wanted only bites in open water (a treasure), and the bot fishes from where the water is wide and deep enough.
     */
    fish(item: ItemName, count: number, open: boolean): Promise<SkillOutcome>;
    /** Take back a crafting table or a furnace standing close by. */
    collect(block: BlockName): Promise<SkillOutcome>;
    /** Get the head out of the water. */
    surface(): Promise<SkillOutcome>;
    /** Put a piece of armor on, in its slot ("head", "torso", "legs", "feet"). */
    wear(item: ItemName, slot: 'head' | 'torso' | 'legs' | 'feet' | 'off-hand'): Promise<SkillOutcome>;
    /** Drop `count` of an item on the ground and walk on without picking it back up: what is worth less than its room. */
    discard?(item: ItemName, count: number): Promise<SkillOutcome>;
    /**
     * Load what the bags hold and the work does not need (none of `keep`) into the pack of a creature of the bot's own close by
     * (a donkey with a chest), as a player does when the bags fill far from home. `not_found` when there is none.
     */
    pack?(keep: readonly ItemName[]): Promise<SkillOutcome>;
    /** Walk into the portal at this position and wait for the other world to load. */
    cross(portal: Position): Promise<SkillOutcome>;
    /** Put an eye of ender in each frame of the End portal round this middle that has none, walking to each. */
    fillFrame(middle: Position): Promise<SkillOutcome>;
    /** Throw an eye of ender, follow its flight and pick it back up: the line on the ground the nearest stronghold lies on. */
    sightEye?(): Promise<SkillOutcome & { readonly sight?: EyeSight }>;
    /** Bring a block that is not mined (the dragon egg) down onto a carried `onto` (a torch), and pick it up. */
    topple(block: string, onto: string): Promise<SkillOutcome>;
    /** Build a creature out of the blocks of its shape (the wither), on a clear spot near, and stand back while it wakes. */
    summon?(mob: string, shape: SummonShape): Promise<SkillOutcome>;
    /** Drink an ominous bottle among villagers (unless a raid is on already) and fight the raid it brings to its end, `raids` times. */
    callRaid?(raids: number): Promise<SkillOutcome>;
    /**
     * In trial chambers: drink an ominous bottle unless the omen is on, beat each trial spawner around for its ominous key, and open
     * the ominous vaults with the keys, until `count` more of `item` are carried or nothing around is left to beat or open.
     */
    trial?(item: ItemName, count: number): Promise<SkillOutcome>;
    /**
     * In the End while the dragon lives: fill `count` glass bottles with its breath, at the edge of the clouds its fireballs leave
     * lying. Fails with `not_found` when the dragon is dead.
     */
    bottle?(item: ItemName, count: number): Promise<SkillOutcome>;
    /**
     * With `mob` in sight (the wither), among `victims` (the animals of the field): let it kill them, pick up what they leave where
     * they fall (`item`, a wither rose, a flower put down or dropped), and fight it to its death. Fails with `not_found` when no
     * `item` came of the fight.
     */
    loose?(item: ItemName, count: number, mob: MobName, victims: readonly MobName[]): Promise<SkillOutcome>;
    /**
     * Go to bed: a free one near, else one carried put down near `beside` (a player asleep) or the bot. Stays in it until
     * morning, or until nobody in sight sleeps when it went with `beside`. By day the bed is only clicked: the spawn is set.
     */
    sleep?(beside: string | null): Promise<SkillOutcome>;
    /** Deal with a spawner: light the cells it spawns in until it is quiet, or break it (`destroy`). */
    quell(at: Position, destroy: boolean): Promise<SkillOutcome>;
    /** Take back the torches the bot put round a spawner, once a farm is to make use of it again. */
    unlight?(at: Position): Promise<SkillOutcome>;
    /**
     * Take cover from what cannot be fought: dig in where the bot stands and close the hole
     * over its head. Fails with `unsafe` when the ground will not do.
     */
    shelter(): Promise<SkillOutcome>;
    /** Come out of the shelter: open it and climb back up. */
    unshelter(): Promise<SkillOutcome>;
    /** Dig into a wall near by, two blocks deep and two high: cover from what is too tall to follow. Fails with `unsafe` when there is none. */
    niche(): Promise<SkillOutcome>;
    /** Come out of it. */
    leaveNiche(): Promise<SkillOutcome>;
    /** Strike what is hostile within a sword's reach without leaving the hole, until health is down to `stopBelow`. */
    strike(stopBelow: number): Promise<SkillOutcome>;
    /** Get behind a block that hides the bot from the shooters of fire in view, and wait there for one to come near. Fails with `unsafe` when there is none. */
    takeCover(): Promise<SkillOutcome>;
    /** Hurt among what shoots: behind a wall from every shooter in view, and eat there. 'unsafe' when no cover is near or nothing is carried to eat. */
    mendInCover?(): Promise<SkillOutcome>;
    /** Drink a potion of fire resistance that is carried. */
    drinkFireResistance(): Promise<SkillOutcome>;
    /** Fight the hostile mobs within this range until none is left. */
    /** `only`: the kinds fought, when not every monster around is (the raiders of a raid, not the drowned in the river). */
    fight(range: number, only?: readonly string[]): Promise<SkillOutcome>;
    /** Get this far away from where the bot stands. */
    flee(distance: number): Promise<SkillOutcome>;
    /** Out of the water onto the nearest dry land, where what keeps to the water does not follow by day. */
    ashore?(): Promise<SkillOutcome>;
    give(player: string, item: ItemName, count: number): Promise<SkillOutcome>;
    /** Put the item in the containers around, or in the one at `at` when given (the bot walks there first), and in no other when `only`. */
    store(item: ItemName, count: number, at: Position | null, only?: boolean): Promise<SkillOutcome>;
    /**
     * Walk to the container at `at` and take up to `count` of the item out of it; with no item,
     * only look inside. `told`: the player asked for this one in person, no rule is consulted.
     */
    take(item: ItemName | null, count: number, at: Position, told?: boolean): Promise<SkillOutcome>;
    /** Walk over what lies on the ground of this item, nearest first, until `count` more are held. */
    gather(item: ItemName, count: number): Promise<SkillOutcome>;
    goToPlayer(player: string): Promise<SkillOutcome>;
    /** Walk to a position, stopping within this many blocks of it. */
    goTo(position: Position, within: number): Promise<SkillOutcome>;
    /**
     * Walk towards a spot known only by x and z (what the seed tells of a structure), to within
     * this many blocks of it on the ground, whatever its height. One leg of a long way: the walk
     * may end short of it, where the world stops being loaded, and is asked again from there.
     */
    goToColumn(x: number, z: number, within: number): Promise<SkillOutcome>;
    /** In the End, through the gateway that leads from the main island out to the outer islands, or back: a pearl thrown in. */
    crossVoid(): Promise<SkillOutcome>;
    /** The three stances run until interrupted. */
    follow(player: string): Promise<SkillOutcome>;
    guard(player: string): Promise<SkillOutcome>;
    /** Stay where the bot is, or keep to `at`: walked back to whenever something took it away. */
    stay(at?: Position): Promise<SkillOutcome>;
    /** One elementary brick called by hand, for trying it out (see bricks/console.ts). */
    brick(words: readonly string[]): Promise<SkillOutcome>;
    /** Interrupt the gesture in progress and wait for it to end. */
    stop(): Promise<void>;
    /** False while any gesture runs, including the reflexes this port does not start. */
    isIdle(): boolean;
}

export interface WorldView {
    inventory(): Inventory;
    /** Armor worn and what the other hand holds: owned, but not in the bags. */
    worn(): Inventory;
    /** Empty slots of the bags (hotbar included). */
    freeSlots?(): number;
    /** Experience, in points: the levels held and the way to the next (see `pointsAt` of the engine's model). */
    experience?(): number;
    /** Of the items carried or worn, how many of each are enchanted. */
    enchanted?(): Inventory;
    /** The bookshelves that count for the enchanting table nearby (they raise its offers), else round the cell `library` gives; null when neither. */
    bookshelves?(): number | null;
    /** With no enchanting table nearby, the cell where one would count the most bookshelves already standing: where it goes. */
    library?(): Position | null;
    /** The items carried or worn that wear or bear enchantments: each one's enchantments, and how worn it is (0 new, 1 about to break). */
    gear?(): readonly Gear[];
    /** How lit the spot where the bot stands is, 0 to 15. */
    light(): number;
    surroundings(): Surroundings;
    position(): Position;
    /** Distance to a player in sight, null when the player is not around. */
    distanceToPlayer(player: string): number | null;
    /** Where a player in sight stands, null when the player is not around. */
    playerPosition(player: string): Position | null;
    /**
     * The block a player last started to break, the way they looked then, and how long ago (ms):
     * the one gesture that names a block exactly. Null when they have hit none since the bot came.
     */
    struck(player: string): { readonly at: Position; readonly facing: Facing; readonly ago: number } | null;
    /** Nearest block among these within scan range, null when there is none. */
    nearestBlock(blocks: readonly BlockName[]): Position | null;
    /** How many blocks of a kind are within scan range, counted up to `max`. */
    countBlocks?(block: BlockName, max: number): number;
    /** True when the cell holds a liquid that runs, not one that stays (a source): it is no water put down yet. */
    flowing?(position: Position): boolean;
    /** The frames of End portals within `range` blocks, nearest first, and whether an eye sits in each. */
    endFrames(range: number): readonly { readonly at: Position; readonly eye: boolean }[];
    /**
     * The spawners within `range` blocks, nearest first: the creature each makes (null when the game did not say), and
     * how many of the cells it spawns in are dark enough for it (see compositions/spawner.ts), and how many torches the bot
     * put round it (`lit`).
     */
    spawners(range: number): readonly { readonly at: Position; readonly mob: MobName | null; readonly dark: number; readonly lit?: number }[];
    /** The rock of a site a walk dug through and that stands open still, with what stood there (see the rule `work`). */
    breaches?(): readonly (Position & { readonly block: string })[];
    /** What walks put up to climb or bridge on inside a site and that still stands: to take down, as a build takes down its props. */
    walkProps?(): readonly Position[];
    /** How many creatures of a kind stand within `within` blocks of a position (of the bot when null), grown and young. */
    creatures(mob: MobName, near: Position | null, within: number): { readonly adults: number; readonly young: number };
    /** The bot's own pets in sight, and whether each sits. */
    pets?(): readonly { readonly mob: MobName; readonly sitting: boolean }[];
    /** The players in sight lying in a bed, the bot left out. */
    sleepers?(): readonly string[];
    /** Whether the bot lies in a bed. */
    asleep?(): boolean;
    /** How many hostile mobs are within this range, seen or not: what is heard through a wall. */
    hostiles(range: number): number;
    /** Hostile mobs within this range. */
    /** Whether fire resistance is working, or a potion of it is carried. */
    fireResistance(): 'active' | 'carried' | 'none';
    /** The bot sits on a creature it steers (a horse): what is not beside it yet is outrun. */
    mounted?(): boolean;
    /** The body is in water, under it or afloat at its top (seagrass and waterlogged blocks count): no hole is dug there. */
    inWater?(): boolean;
    /**
     * A raid on a village the bot is in (the game shows its bar to whoever is within it), with the raiders within `range` of the
     * bot, seen or not: they are at the villagers, behind the houses. Null when no raid is on there.
     */
    raid?(range: number): { readonly raiders: readonly { readonly kind: string; readonly distance: number; readonly position?: Position }[] } | null;
    /** The bot bears the bad omen or the trial omen, or an ominous trial spawner is in the loaded chunks around. */
    omen?(): boolean;
    /** The packs of the bot's own creatures in sight (a donkey with a chest), and what each holds: taken from like a chest. */
    packs?(): readonly { readonly at: Position; readonly items: Readonly<Record<ItemName, number>> }[];
    /** Is there a cell near that is hidden from the shooters of fire in view? */
    coverNear(): boolean;
    threats(range: number): { readonly id: number; readonly kind: MobName; readonly position: Position; /** A neutral mob that has struck the bot lately. */ readonly angry?: boolean; /** A mother with its young by it, which charges whoever comes near (threats.ts, `guardsYoung`). */ readonly guarding?: boolean }[];
    /** Is there a wall near enough to dig into, as cover from what is too tall to follow? */
    nicheNear(): boolean;
    chestNearby(): boolean;
    /** Of these items, how many lie on the ground within `range`: dropped, fallen from what was broken, left by someone. */
    lying(items: readonly ItemName[], range: number): Partial<Record<ItemName, number>>;
    /** The containers within `radius` of a position (of the bot when null), nearest first: what a player means by "that chest". */
    containersAround(near: Position | null, radius: number): readonly { readonly block: string; readonly at: Position }[];
    vitals(): Vitals;
    facing(): Facing;
    /** Name of the block at a position, null when the area is not loaded. */
    blockAt(position: Position): BlockName | null;
    /** The state of the block at a position, as the game names its properties (`facing: north`); null when not loaded. */
    stateAt?(position: Position): Readonly<Record<string, string>> | null;
    /**
     * What the bot perceives as the enclosed space around a position: the connected
     * walk-through blocks that have a roof. Empty in the open, null beyond `limit` blocks.
     */
    openSpace(from: Position, limit: number): Position[] | null;
    /** How many of these blocks are still solid. */
    solidCount(cells: readonly Position[]): number;
    /** How lit a walk-through cell is, 0 to 15, from torches or from the sky. Null when the area is not loaded. */
    lightAt(position: Position): number | null;
    /** The light of a cell from the sky and from the sources around, apart (a monster is made in the dark of both). */
    lightParts?(position: Position): { readonly sky: number; readonly block: number } | null;
    /** How many chunks round a player the server runs, as it said; null when it did not. */
    simulationDistance?(): number | null;
    /** The dimension and the biome of a position (of the bot when left out). */
    whereabouts(position?: Position): Whereabouts;
    /**
     * The nearest spot, in the loaded chunks, whose biome's name holds one of these words; null when none is loaded.
     * The game tells a biome far beyond the distance at which a block is seen: it is what a search heads for.
     */
    biomeNear(words: readonly string[]): Position | null;
    /**
     * Where a structure (by the seed tools' names: `trial_chambers`) lies by an explorer map the bot carries, read off the map's
     * mark as a player reads it; null when no map it carries leads to one.
     */
    charted(structure: string): { readonly x: number; readonly z: number } | null;
}

export interface Vitals {
    /** Both out of 20. */
    readonly health: number;
    readonly food: number;
    /** Breath left, out of 20, once the way up to the air is paid for; below 20 the head is under water. */
    readonly air: number;
    readonly night: boolean;
}

/**
 * What a table holds under a name, and nothing else. A table written as an object answers for
 * what every object inherits too ("constructor", "__proto__"), and the names looked up are the
 * model's, the player's or a pattern's: such a word is a name nobody knows, like any other.
 */
export const own = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

/** Name of the place set to the inside of the last shelter built. */
export const INSIDE = 'inside';
/** And of a clear spot beside it, far enough for something to be laid out there whichever way the bot faces. */
export const OUTSIDE = 'outside';

/** Which world a position is in, and what the land is like there: what tells two places apart. */
export interface Whereabouts {
    /** "overworld", "the_nether", "the_end". */
    readonly dimension: string;
    /** "plains", "birch_forest"... Null when the game does not say. */
    readonly biome: string | null;
}

/**
 * Something at a spot that means something to a player: a bed, a chest, a field, a portal, a spot
 * the player named. Landmarks close to one another make a site (see places.ts).
 */
/**
 * One gesture of the way a machine is worked from where the player stands at it, as they told it or as the pattern that
 * built it says: a button or lever in reach pressed, a wait, what is in reach struck until none is left (by hand first, a
 * fist wearing nothing out, the blade for what stands up to it; or with the blade). Done in order each time mobs come.
 */
export type MachineStep = { readonly do: 'press' } | { readonly do: 'wait'; readonly seconds: number } | { readonly do: 'strike'; readonly with: 'hand' | 'blade' };

export interface Landmark extends Whereabouts {
    /** Stable key: the name for a named spot, "<kind>_<n>" for the others. */
    readonly id: string;
    /** A kind of the landmark table (bed, chest, field...), or "mark" for a spot named by someone. */
    readonly kind: string;
    readonly at: Position;
    /** For a mark: the name it was given. A name given by the player names the site it is in. */
    readonly name?: string;
    /** What it holds when that tells it apart: the crop of a field. */
    readonly detail?: string;
    /** Who made it known: the player naming a spot, a pattern placing a spot of its own, the bot building it. */
    readonly source: 'player' | 'pattern' | 'built';
    /** For an xp farm: how it is worked from this spot. */
    readonly use?: readonly MachineStep[];
    readonly since: string;
}

/** What a container held when the bot last opened it. */
export interface ContainerRecord {
    /** "<dimension>:x,y,z". */
    readonly id: string;
    /** chest, trapped_chest, barrel or ender_chest. */
    readonly block: string;
    readonly at: Position;
    readonly dimension: string;
    /**
     * What it held then, by item. Every ender chest shows the same: the one inventory the bot has
     * in them all, so that of an ender chest is read from there, not from the record.
     */
    readonly items: Readonly<Record<string, number>>;
    /** When it was last opened; null for one the bot put down and never looked into. */
    readonly seen: string | null;
}

/** What a gesture tells of a container it just opened. */
export interface ContainerSeen {
    readonly block: string;
    readonly at: Position;
    readonly dimension: string;
    readonly items: Readonly<Record<string, number>>;
}

/**
 * One rule on what the bot may take out of containers: the item, a zone around a spot, or both.
 * The rules come in the order they were given, and the latest one that fits wins (see chests.ts).
 */
export interface AccessRule {
    /** Null for any item. */
    readonly item: string | null;
    /** Null for every container. */
    readonly area: { readonly dimension: string; readonly at: Position; readonly radius: number } | null;
    readonly allowed: boolean;
}

/** Where the containers the bot knows, and the rules on them, are kept. */
export interface Containers {
    /** The containers known in a dimension, with what they held. */
    containers(dimension: string): readonly ContainerRecord[];
    /** A container was opened: this is what it holds now. */
    opened(seen: ContainerSeen): void;
    /** The bot put a container down: it is known, and empty as far as the bot knows. */
    placed(block: string, at: Position, dimension: string): void;
    /** A container the bot counted on is no longer there. */
    gone(at: Position, dimension: string): void;
    /** May the bot take this item out of that container? */
    mayTake(container: { readonly block: string; readonly at: Position; readonly dimension: string }, item: string): boolean;
    addRule(rule: AccessRule): void;
}

/** A spot the seed tells of: the middle of a chunk, or the position of a structure, on the horizontal plane. */
export interface SeedSpot {
    /** "slime_chunk", "village", "fortress"... */
    readonly kind: string;
    readonly x: number;
    readonly z: number;
    /** The dimension it is in, which x and z are the coordinates of. */
    readonly dimension: string;
    /** How deep or high it is, when that is part of what the seed tells (a dungeon); otherwise nobody knows. */
    readonly y?: number;
    /** Set when the spot is an estimate, not what the game will certainly have: why, in one sentence. */
    readonly estimate?: string;
    /** How far it is from where it was asked from, in blocks of the overworld: a block of the nether is eight. */
    readonly away: number;
}

/**
 * What the world's seed tells, asked only when the player gave the seed and turned the option on
 * (see seed.ts). Positions are on the horizontal plane: how high the ground is there is for the
 * bot to find out on arrival.
 */
export interface Seed {
    /** The kinds of spot it can find. */
    kinds(): readonly string[];
    /**
     * The nearest of a kind within `radius` blocks of a spot, null when there is none or the kind is
     * not known. `near` is in the dimension `from` (the overworld when left out): a structure of
     * another dimension is looked for around the same place, a nether block being eight of the overworld.
     */
    locate(kind: string, near: { readonly x: number; readonly z: number }, radius: number, from?: string): SeedSpot | null;
    /**
     * The nearest biome of a dimension (the overworld's when left out) whose name holds one of these words, within `radius` blocks of a spot; null when there
     * is none, or when the seed tools cannot read biomes. Worked out from the seed, so it needs no loaded chunk. The spot is
     * the first one found of that biome, near enough to head for: biomes are hundreds of blocks wide.
     */
    biome(words: readonly string[], near: { readonly x: number; readonly z: number }, radius: number, dimension?: string): SeedSpot | null;
}

/** Where the places the engine names (`mark`, the marks of a pattern) are kept. */
export interface Places {
    /** A named spot, a landmark by id, or a site by key (see places.ts). */
    get(name: string): Position | undefined;
    /** Name a spot. `source` is "player" for a spot the player asked to remember; `kind`, what the player said it is (an xp farm). */
    set(name: string, position: Position, where?: Whereabouts, source?: Landmark['source'], kind?: string, use?: readonly MachineStep[]): void;
    /** How the xp farm whose spot this is is worked from it, when the player or its pattern said. */
    machine?(at: Position, dimension: string): readonly MachineStep[] | undefined;
    /** Something meaningful was built here (a bed, a chest, a field...). */
    note?(kind: string, position: Position, where: Whereabouts, detail?: string): void;
    /** Where the landmarks of a kind are, in a world (the portals known, to go through one). */
    known?(kind: string, dimension: string): readonly Position[];
}

/** Where the bot died, in which world, and when (milliseconds): what "go back where you died" goes back to. */
export interface DeathSpot {
    readonly at: Position;
    readonly dimension: string;
    readonly since: number;
}

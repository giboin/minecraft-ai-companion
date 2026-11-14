// Shared vocabulary of the companion loop. Nothing here depends on mineflayer.
import type { Facing, RoomSpec, Site } from './room.ts';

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
    recipes(item: ItemName): readonly Recipe[];
    blockSources(item: ItemName): readonly BlockSource[];
    /** Farm animals that drop the item when killed. */
    mobSources(item: ItemName): readonly MobSource[];
    /** Alternatives that smelt into the item, empty when it is not smeltable. */
    smeltInputs(item: ItemName): readonly ItemName[];
}

export interface BlockLookup {
    has(block: BlockName): boolean;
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

/** "Have `count` items among `items`" — several names when any variant will do. */
export interface Goal {
    readonly items: readonly ItemName[];
    readonly count: number;
}

export type Step =
    | {
          readonly kind: 'mine';
          readonly item: ItemName;
          /** Number of items still to collect. */
          readonly count: number;
          /** Blocks that drop the item and that the planned tool can harvest. */
          readonly blocks: readonly BlockName[];
          /** `blocks` plus those of interchangeable variants, to look for while exploring. */
          readonly searchFor: readonly BlockName[];
          /** False when none of the blocks is in sight: explore first. */
          readonly visible: boolean;
      }
    | {
          readonly kind: 'hunt';
          readonly item: ItemName;
          /** Number of items still to collect. */
          readonly count: number;
          /** Animals that drop the item. */
          readonly mobs: readonly MobName[];
          /** `mobs` plus those of interchangeable variants (any meat), to look for while exploring. */
          readonly searchFor: readonly MobName[];
          /** False when none of the animals is in sight: explore first. */
          readonly visible: boolean;
      }
    | {
          readonly kind: 'craft';
          readonly item: ItemName;
          readonly times: number;
          readonly needsTable: boolean;
      }
    | {
          readonly kind: 'smelt';
          readonly item: ItemName;
          readonly input: ItemName;
          readonly count: number;
      };

export type BlockedReason =
    /** The planner has no way to produce the item (mob drop, trade, other dimension…). */
    | 'unsupported'
    /** The name is not an item of this game version. */
    | 'unknown_item';

export type PlanResult =
    | { readonly ok: true; readonly steps: readonly Step[] }
    | { readonly ok: false; readonly reason: BlockedReason; readonly item: ItemName };

// ---- tasks, stance and reports ------------------------------------------------

export interface Position {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

/** A task as the executor runs it: names resolved, quantities and player filled in. */
export type Task =
    | { readonly type: 'obtain'; readonly items: readonly ItemName[]; readonly count: number }
    | { readonly type: 'give'; readonly items: readonly ItemName[] | 'all'; readonly count: number | null; readonly player: string }
    | { readonly type: 'store'; readonly items: readonly ItemName[] | 'all'; readonly count: number | null }
    | { readonly type: 'come'; readonly player: string }
    | { readonly type: 'goto'; readonly place: string }
    | { readonly type: 'mark'; readonly place: string }
    | { readonly type: 'explore' }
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

/** Where a room is to be dug. */
export type DigLocation =
    | { readonly kind: 'here' }
    | { readonly kind: 'player'; readonly player: string }
    | { readonly kind: 'place'; readonly place: string }
    /** Next to the nearest block among these (a tree, a chest…). */
    | { readonly kind: 'block'; readonly blocks: readonly BlockName[] };

/** What the bot does when it has no task. */
export type Stance =
    | { readonly kind: 'free' }
    | { readonly kind: 'stay' }
    | { readonly kind: 'follow'; readonly player: string }
    | { readonly kind: 'guard'; readonly player: string };

export type FailureCode =
    | 'no_chest'
    | 'chest_full'
    | 'player_not_found'
    | 'unreachable'
    /** Items were tossed towards the player, who did not pick them up. */
    | 'not_received'
    /** Water or lava next to a block to dig. */
    | 'hazard';

export type TaskBlockReason =
    | BlockedReason
    | FailureCode
    /** Explored around without finding the resource. */
    | 'not_found'
    /** The same step failed several times in a row. */
    | 'step_failed'
    | 'nothing_to_give'
    | 'unknown_place';

export type TaskReport =
    | { readonly outcome: 'done'; readonly task: Task }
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
    | { readonly type: 'task_started'; readonly task: Task }
    | { readonly type: 'step_started'; readonly step: Step }
    | { readonly type: 'progress'; readonly item: ItemName; readonly have: number }
    | { readonly type: 'exploring'; readonly searchFor: readonly string[] }
    | { readonly type: 'digging'; readonly remaining: number }
    | { readonly type: 'interrupted' }
    | { readonly type: 'resumed' }
    /** `dropped` lists the queued tasks abandoned along with a blocked one. */
    | { readonly type: 'task_finished'; readonly report: TaskReport; readonly dropped: readonly Task[] }
    | { readonly type: 'queue_empty' };

export interface ExecutorState {
    readonly queue: readonly Task[];
    readonly stance: Stance;
}

// ---- ports towards the game ---------------------------------------------------

export interface SkillOutcome {
    /** The gesture was cut short, by a reflex (fight, flight) or by a stop request. */
    readonly interrupted: boolean;
    readonly log: string;
    readonly code?: FailureCode;
}

/** Gestures in the world. Each resolves when the gesture ends, successfully or not. */
export interface Skills {
    /** Break blocks among `blocks` until `count` more of `item` are held. */
    mine(blocks: readonly BlockName[], item: ItemName, count: number): Promise<SkillOutcome>;
    craft(item: ItemName, times: number): Promise<SkillOutcome>;
    smelt(input: ItemName, count: number): Promise<SkillOutcome>;
    /** Kill animals among `mobs` and pick up their drops until `count` more of `item` are held. */
    hunt(mobs: readonly MobName[], item: ItemName, count: number): Promise<SkillOutcome>;
    /** One exploration hop, stopping early when one of the blocks (or animals) comes in sight. */
    explore(searchFor: readonly string[], kind: 'blocks' | 'mobs'): Promise<SkillOutcome>;
    /** Clear the given blocks, in order, skipping those already open. */
    dig(cells: readonly Position[]): Promise<SkillOutcome>;
    give(player: string, item: ItemName, count: number): Promise<SkillOutcome>;
    store(item: ItemName, count: number): Promise<SkillOutcome>;
    goToPlayer(player: string): Promise<SkillOutcome>;
    goTo(position: Position): Promise<SkillOutcome>;
    /** The three stances run until interrupted. */
    follow(player: string): Promise<SkillOutcome>;
    guard(player: string): Promise<SkillOutcome>;
    stay(): Promise<SkillOutcome>;
    /** Interrupt the gesture in progress and wait for it to end. */
    stop(): Promise<void>;
    /** False while any gesture runs, including the reflexes this port does not start. */
    isIdle(): boolean;
}

export interface WorldView {
    inventory(): Inventory;
    surroundings(): Surroundings;
    position(): Position;
    /** Distance to a player in sight, null when the player is not around. */
    distanceToPlayer(player: string): number | null;
    /** Where a player in sight stands, null when the player is not around. */
    playerPosition(player: string): Position | null;
    /** Nearest block among these within scan range, null when there is none. */
    nearestBlock(blocks: readonly BlockName[]): Position | null;
    chestNearby(): boolean;
    vitals(): Vitals;
    facing(): Facing;
    /** How many of these blocks are still solid. */
    solidCount(cells: readonly Position[]): number;
}

export interface Vitals {
    /** Both out of 20. */
    readonly health: number;
    readonly food: number;
    readonly night: boolean;
}

export interface Places {
    get(name: string): Position | undefined;
    set(name: string, position: Position): void;
}

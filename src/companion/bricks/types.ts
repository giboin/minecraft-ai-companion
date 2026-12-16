// The elementary behaviours of the bot: the eighteen gestures a player has at hand, each
// doing one thing, with data (which block, which item, which creature) as its only
// parameters and no idea of what it is for. Everything the bot does is a sequence of these.
//
//   hands.ts     the one door every act goes through, where rules are put in force
//   move.ts      1  go to
//   blocks.ts    2  break      3  place        4  use the held item on a block   5  activate a block (an enchanting table: enchant)
//   entities.ts  6  attack     7  use the held item on an entity
//   items.ts     8  hold       9  use the held item      10  transform (craft)
//                11 move items between slots             12  toss       13  pick up
//   senses.ts    14 wait      15  look        16  say    17  write
//   row.ts       18 row a boat to a point on the water
//   ride.ts      23 ride a creature the bot steers to a point on the ground
//   fly.ts       24 fly on wings through points in the air, and come down on a block
//   light.ts     15 continued: how lit a cell is, worked out from the blocks (the one reader of light)
//
// A brick does not walk to its target, choose a tool for a purpose or try again: that is the
// business of whoever strings bricks together. It says whether it did its one thing.
import type { Bot } from 'mineflayer';
import type { Block } from 'prismarine-block';

/** The mineflayer bot plus what Mindcraft bolts onto it. */
export type BrickBot = Bot & {
    interrupt_code: boolean;
    output: string;
    /** Until this time, the item-collecting reflex leaves items on the ground alone. */
    no_pickup_until?: number;
    /** mineflayer-tool, loaded by the collectblock plugin. */
    tool: { equipForBlock(block: Block, options?: { requireHarvest?: boolean }): Promise<void> };
};

export interface Cell {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

export type Failure =
    /** Nothing there to act on: no such block, creature or dropped item. */
    | 'no_target'
    /** The item the brick needs is not carried. */
    | 'no_item'
    /** The target is further than an arm's length. */
    | 'out_of_reach'
    /** Within reach, but something else is in the line of sight: what is emptied would land on it. */
    | 'hidden'
    /** No path to the destination. */
    | 'no_way'
    /** A villager does not offer this trade (or has sold all of it for now); a table has nothing for this item. */
    | 'no_offer'
    /** The game asks for more experience levels than are held. */
    | 'too_low'
    /** The game did not let it happen. */
    | 'refused'
    | 'interrupted';

export type Done = { readonly ok: true } | { readonly ok: false; readonly why: Failure; readonly detail: string };

export const done: Done = { ok: true };
export const failed = (why: Failure, detail = ''): Done => ({ ok: false, why, detail });

/** How far a player's arm goes. */
export const REACH = 4.5;

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

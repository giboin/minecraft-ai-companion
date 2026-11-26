// What to hold to break a block. One answer for every dig, whoever asks for it: the
// path-finder digging its way, the collect plugin, a brick, Mindcraft's older skills. Each of
// them came with its own way of choosing, and they agreed on blocks a tool is needed for but
// not on the others: on earth, where no tool is faster than another, they kept the pickaxe
// in hand or took the first item carried, and wore it out for nothing.
//
// A tool is required for some blocks (stone, obsidian: bare hands get nothing out of them)
// and optional for the rest (earth, sand, wood: a shovel or an axe only makes it quicker).
// Required, a tool able to harvest the block is taken. Optional, a tool is taken only if it
// is faster than bare hands; otherwise nothing that wears is held. Among the tools that
// serve, the humblest of the kind is taken: a stone pickaxe costs three cobblestones, an iron
// one a trip for ore, and the best tool is kept for what only it can harvest.
import type { Block } from 'prismarine-block';
import type { Item } from 'prismarine-item';
import type { BrickBot } from './types.ts';

/** Tiers worth sparing a better tool for, humblest first. Wood and gold wear out too fast to stand in for one. */
const TIERS = ['stone', 'iron', 'diamond', 'netherite'];
const TIERED = /^(\w+?)_(pickaxe|shovel|axe|hoe|sword)$/;

/**
 * Everything carried that a tool may be taken from. The window's `items()` stops short of the
 * off-hand slot (45): a pickaxe that landed there (seen in play) was no tool at all, and the
 * bot dug with whatever was in its hand, a steak. `equip` brings it to the hand all the same.
 */
function carried(bot: BrickBot): Item[] {
    const offHand = bot.inventory.slots?.[45];
    return offHand ? [...bot.inventory.items(), offHand] : bot.inventory.items();
}

/** An item that loses durability with each use: a tool, a weapon, shears. */
const wears = (item: Item | null | undefined): boolean => (item?.maxDurability ?? 0) > 0;

function digTime(bot: BrickBot, block: Block, item: Item | null): number {
    // The enchantments as prismarine-block reads them ({ name, lvl }): efficiency counts.
    return block.digTime(item?.type ?? null, false, false, false, item?.enchants ?? [], bot.entity?.effects ?? {});
}

/**
 * The tool to break a block with, or null when no carried tool does better than bare hands:
 * either the block needs none, or none carried can harvest it.
 */
export function toolFor(bot: BrickBot, block: Block): Item | null {
    // Bare hands are the measure where they get the block at all; where they do not, any able tool will do.
    let fastest = block.canHarvest(null) ? digTime(bot, block, null) : Infinity;
    let best: Item | null = null;
    for (const item of carried(bot)) {
        if (!block.canHarvest(item.type)) continue;
        const time = digTime(bot, block, item);
        if (time < fastest) {
            fastest = time;
            best = item;
        }
    }
    // The humblest of the same kind that serves too, even if slower.
    const tiered = best ? TIERED.exec(best.name) : null;
    if (!best || !tiered || TIERS.indexOf(tiered[1]!) <= 0) return best;
    const bare = block.canHarvest(null) ? digTime(bot, block, null) : Infinity;
    for (const tier of TIERS.slice(0, TIERS.indexOf(tiered[1]!))) {
        const humbler = carried(bot).find(item => item.name === `${tier}_${tiered[2]}`);
        if (humbler && block.canHarvest(humbler.type) && digTime(bot, block, humbler) < bare) return humbler;
    }
    return best;
}

/**
 * Hold what the block calls for. The same tool already in hand is kept, so that a row of stone
 * is mined without a swap per block. Where no tool helps, a tool in hand is put
 * away, or swapped for something that does not wear when the inventory has no room for it.
 */
export async function holdFor(bot: BrickBot, block: Block): Promise<void> {
    // A world made up for the tests may carry no inventory: nothing to choose from.
    if (typeof bot.inventory?.items !== 'function') return;
    const held = bot.heldItem;
    const tool = toolFor(bot, block);
    if (tool) {
        if (held?.name !== tool.name) await bot.equip(tool, 'hand');
        return;
    }
    if (!wears(held)) return;
    if (bot.inventory.emptySlotCount() > 0) {
        await bot.unequip('hand');
        return;
    }
    const harmless = bot.inventory.items().find(item => !wears(item));
    // Only tools carried, and no room to put one away: the one in hand it is.
    if (harmless) await bot.equip(harmless, 'hand');
}

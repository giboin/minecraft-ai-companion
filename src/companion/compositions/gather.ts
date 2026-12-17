// What lies on the ground, picked up: a flower that fell when the block under it was broken, the drops of what was
// mined and left, a stack someone tossed. The engine counts it before going for more; this walks over it.
import type { Entity } from 'prismarine-entity';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName } from '../types.ts';
import { type CompanionBot, held, isUnreachable, markUnreachable } from './shared.ts';
import { walk } from './sail.ts';

/** How far round the bot what lies on the ground is counted and fetched. */
export const LYING_RANGE = 16;
/** How many stacks are walked to before giving up on the rest (some lie where no walk reaches). */
const MAX_STACKS = 16;

/** The item a dropped stack holds, null for anything else. */
export function droppedItem(entity: Entity): { readonly name: string; readonly count: number } | null {
    if (entity.name !== 'item') return null;
    // An item that has just come into the world has no metadata yet (it follows the spawn by a tick): prismarine-entity then
    // reads an undefined stack and throws. A handful of gold tossed to piglins crashed the agent this way, again at each restart.
    try {
        const item = (entity as Entity & { getDroppedItem?: () => { name: string; count: number } | null }).getDroppedItem?.();
        return item ? { name: item.name, count: item.count } : null;
    } catch {
        return null;
    }
}

/** The stacks of these items lying within range, nearest first. */
export function lyingAround(bot: CompanionBot, items: readonly ItemName[], range = LYING_RANGE): Entity[] {
    const here = bot.entity.position;
    return Object.values(bot.entities)
        .filter(entity => entity.position.distanceTo(here) <= range && items.includes(droppedItem(entity)?.name ?? '') && !isUnreachable(bot, entity.position))
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here));
}

/** Walk over the stacks of `item` lying around, nearest first, until `count` more are held. */
export async function gather(bot: CompanionBot, item: ItemName, count: number): Promise<FailureCode | undefined> {
    const start = held(bot, item);
    const tried = new Set<number>();
    for (let stacks = 0; stacks < MAX_STACKS && held(bot, item) - start < count && !bot.interrupt_code; stacks++) {
        const stack = lyingAround(bot, [item]).find(entity => !tried.has(entity.id));
        if (!stack) break;
        tried.add(stack.id);
        // On foot first, then whatever it takes: a flower fallen into a hole is climbed down to, as a player would.
        const onFoot = await walk(bot, { entity: stack, within: 0.5 }, bricks.LIGHT_FOOTED);
        if (!onFoot.ok && !bot.interrupt_code && bot.entities[stack.id]) await walk(bot, { entity: stack, within: 0.5 });
        await bricks.wait(bot, 300);
        // Still lying there (caught in leaves high up, over a drop): no longer counted as at hand, and the plan goes another way.
        if (bot.entities[stack.id] && !bot.interrupt_code) markUnreachable(bot, stack.position);
    }
    // Nothing picked up is no dead end: the stacks out of reach are set aside, and the next plan gets the item otherwise.
    return undefined;
}

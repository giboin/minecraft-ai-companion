// Bricks 8 to 13: what a player does with what it carries.
import { Vec3 } from 'vec3';
import { goTo, LIGHT_FOOTED } from './move.ts';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

export type Wear = 'hand' | 'off-hand' | 'head' | 'torso' | 'legs' | 'feet';

const find = (bot: BrickBot, item: string) => bot.inventory.items().find(stack => stack.name === item) ?? (bot.inventory.slots[45]?.name === item ? bot.inventory.slots[45] : null);

/** Brick 8: take an item in hand, or put a piece of armor on. */
export async function hold(bot: BrickBot, item: string, where: Wear = 'hand'): Promise<Done> {
    const stack = find(bot, item);
    if (!stack) return failed('no_item', item);
    try {
        await bot.equip(stack, where);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/**
 * Brick 9: use what is in hand on nothing in particular. `eat` is held until the item is
 * finished (food, potion); `press` is held for `ms` (or until `signal` aborts) then released (draw a bow, raise a
 * shield, cast or reel in a fishing rod with a short press).
 */
export async function useItem(bot: BrickBot, how: 'eat' | 'press', ms = 250, signal?: AbortSignal): Promise<Done> {
    if (!bot.heldItem) return failed('no_item', 'nothing in hand');
    try {
        if (how === 'eat') {
            await bot.consume();
        } else {
            bot.activateItem();
            // A press can be let go of early: a bow loosed before it is fully drawn.
            await new Promise<void>(resolve => {
                const timer = setTimeout(resolve, ms);
                signal?.addEventListener('abort', () => {
                    clearTimeout(timer);
                    resolve();
                }, { once: true });
            });
            bot.deactivateItem();
            if (signal?.aborted) return failed('interrupted', 'let go early');
        }
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/**
 * Brick 10: turn items into another by a recipe, in the inventory grid or, with `station`,
 * at the crafting table standing in that cell.
 */
export async function transform(bot: BrickBot, item: string, times: number, station: Cell | null = null): Promise<Done> {
    const id = bot.registry.itemsByName[item]?.id;
    if (id === undefined) return failed('no_target', `${item} is not an item`);
    const table = station ? bot.blockAt(new Vec3(station.x, station.y, station.z)) : null;
    if (station && (!table || table.name !== 'crafting_table')) return failed('no_target', 'no crafting table there');
    if (table && bot.entity.position.distanceTo(table.position) > REACH + 1) return failed('out_of_reach');
    const recipe = bot.recipesFor(id, null, 1, table)[0];
    if (!recipe) return failed('no_item', `nothing carried makes ${item}${table ? '' : ' without a crafting table'}`);
    try {
        await bot.craft(recipe, times, table ?? undefined);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

export interface Move {
    readonly item: string;
    readonly count: number;
    /** `in` puts into the container, `out` takes from it. */
    readonly way: 'in' | 'out';
    /** For a furnace: which of its slots. Ignored by a chest. */
    readonly slot?: 'input' | 'fuel' | 'output';
}

/** Brick 11: move items between the bags and the container in a cell (chest, barrel, furnace). */
export async function moveItems(bot: BrickBot, cell: Cell, moves: readonly Move[]): Promise<Done> {
    const block = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
    if (!block) return failed('no_target');
    if (bot.entity.position.distanceTo(block.position) > REACH + 1) return failed('out_of_reach');
    const smelter = /furnace|smoker/.test(block.name);
    try {
        if (smelter) {
            const furnace = await bot.openFurnace(block);
            try {
                for (const move of moves) {
                    const id = bot.registry.itemsByName[move.item]?.id;
                    if (move.way === 'out') await (move.slot === 'fuel' ? furnace.takeFuel() : move.slot === 'input' ? furnace.takeInput() : furnace.takeOutput());
                    else if (id === undefined) return failed('no_item', move.item);
                    else await (move.slot === 'fuel' ? furnace.putFuel(id, null, move.count) : furnace.putInput(id, null, move.count));
                }
            } finally {
                furnace.close();
            }
            return done;
        }
        const chest = await bot.openContainer(block);
        try {
            for (const move of moves) {
                const id = bot.registry.itemsByName[move.item]?.id;
                if (id === undefined) return failed('no_item', move.item);
                if (move.way === 'in') await chest.deposit(id, null, move.count);
                else await chest.withdraw(id, null, move.count);
            }
        } finally {
            chest.close();
        }
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/** Brick 12: throw items on the ground in front of the bot. */
export async function toss(bot: BrickBot, item: string, count: number): Promise<Done> {
    const stack = find(bot, item);
    if (!stack) return failed('no_item', item);
    try {
        await bot.toss(stack.type, null, Math.min(count, stack.count));
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/** Brick 13: pick up the nearest thing lying on the ground within `range`, by walking over it. */
export async function pickUp(bot: BrickBot, range = 8): Promise<Done> {
    const here = bot.entity.position;
    const dropped = Object.values(bot.entities)
        .filter(entity => entity.name === 'item' && entity.position.distanceTo(here) <= range)
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
    if (!dropped) return failed('no_target', 'nothing on the ground');
    const walked = await goTo(bot, { entity: dropped, within: 0.5 }, LIGHT_FOOTED);
    if (!walked.ok && bot.entities[dropped.id] !== undefined) return walked;
    await sleep(300);
    return bot.entities[dropped.id] === undefined ? done : failed('refused', 'it is still on the ground');
}

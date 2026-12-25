// Bricks 8 to 13: what a player does with what it carries.
import { Vec3 } from 'vec3';
import type { Entity } from 'prismarine-entity';
import type { Item } from 'prismarine-item';
import { kindOfStack } from '../potions.ts';
import { goTo, LIGHT_FOOTED } from './move.ts';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

export type Wear = 'hand' | 'off-hand' | 'head' | 'torso' | 'legs' | 'feet';

/** What a stack is, by the names of the companion: a potion by what it holds (see potions.ts), anything else by its item. */
export const kindOf = (stack: Item): string => kindOfStack(stack as never);

/** The inventory window's slot of the off-hand. */
const OFF_HAND = 45;

const find = (bot: BrickBot, item: string) => {
    const offHand = bot.inventory.slots[OFF_HAND];
    return bot.inventory.items().find(stack => kindOf(stack) === item) ?? (offHand && kindOf(offHand) === item ? offHand : null);
};

/**
 * A kind that is no item of the game's (a potion, named by what it holds): what is moved of it is told by the stack, not the
 * item's number, or any potion would do.
 */
const byStack = (bot: BrickBot, item: string): boolean => bot.registry.itemsByName[item] === undefined;

/** Brick 8: take an item in hand, or put a piece of armor on. */
export async function hold(bot: BrickBot, item: string | Item, where: Wear = 'hand'): Promise<Done> {
    // A stack given is that one, of several of a kind (the sword with looting); a kind already in hand stays the one in hand.
    if (typeof item === 'string' && where === 'hand' && bot.heldItem && kindOf(bot.heldItem) === item) return done;
    const stack = typeof item === 'string' ? find(bot, item) : item;
    if (!stack) return failed('no_item', typeof item === 'string' ? item : item.name);
    if (where === 'hand' && bot.heldItem === stack) return done;
    try {
        // Out of the off-hand, the stack goes to the bags first: equipped from there, the game swaps it with what the hand held,
        // and the sword went to the off-hand, the bot fighting with a steak in its hand.
        const free = stack.slot === OFF_HAND && where !== 'off-hand' ? bot.inventory.firstEmptyInventorySlot?.() : null;
        if (free !== null && free !== undefined) await bot.moveSlotItem(OFF_HAND, free);
        // The game's equip goes by the slot the stack says it is in: the one moved is read again where it now lies.
        await bot.equip(free !== null && free !== undefined ? (bot.inventory.slots[free] ?? stack) : stack, where);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/** A meal ended with the stack untouched is begun again this many times in all. */
const MEAL_TRIES = 3;
/** The wait before the stack is read: the game sends it shrunk a moment after the meal is done, and the echo of the item taken in hand is past. */
const MEAL_SETTLE_MS = 150;

/**
 * Brick 9: use what is in hand on nothing in particular. `eat` is held until the item is
 * finished (food, potion); `press` is held for `ms` (or until `signal` aborts) then released (draw a bow, raise a
 * shield, cast or reel in a fishing rod with a short press).
 */
export async function useItem(bot: BrickBot, how: 'eat' | 'press', ms = 250, signal?: AbortSignal): Promise<Done> {
    if (!bot.heldItem) return failed('no_item', 'nothing in hand');
    try {
        if (how === 'eat') {
            // Mineflayer ends a meal at any change of the item in hand, and the game's echo of the item just taken in hand comes a
            // moment after the first mouthful began: the meal "ended" at once, nothing eaten. Measured: a bot fighting the wither took
            // its milk in hand two dozen times, drank none, and died of the withering. The meal is told by the stack, tried again.
            const before = bot.heldItem;
            for (let tries = 0; ; tries++) {
                await bot.consume();
                // The game tells the meal done before it sends the stack shrunk: read after a moment.
                await sleep(MEAL_SETTLE_MS);
                const now = bot.heldItem;
                if (now?.name !== before.name || now.count < before.count) break;
                if (tries >= MEAL_TRIES - 1) return failed('refused', `nothing of the ${before.name} was eaten`);
            }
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

/**
 * Brick 11: move items between the bags and the container in a cell (chest, barrel, furnace), or the pack on the back of a
 * creature (a donkey with a chest).
 */
export async function moveItems(bot: BrickBot, cell: Cell | Entity, moves: readonly Move[]): Promise<Done> {
    if ('id' in cell) return moveWithPack(bot, cell, moves);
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
                if (byStack(bot, move.item)) {
                    // Stack by stack, each moved across with a shift-click: the game takes it to the other side.
                    const side = move.way === 'in' ? chest.items() : chest.containerItems();
                    const stacks = side.filter(stack => kindOf(stack) === move.item);
                    if (stacks.length === 0) return failed('no_item', move.item);
                    let left = move.count;
                    for (const stack of stacks) {
                        if (left <= 0) break;
                        await bot.clickWindow(stack.slot, 0, 1);
                        left -= stack.count;
                    }
                    continue;
                }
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

/**
 * The pack of a creature is opened as a player does, with a click while sneaking (a click alone climbs on). Its window has the
 * saddle's and the armor's slots first, which nothing else goes in: whole stacks are shift-clicked across, and the game puts
 * them where they go.
 */
async function moveWithPack(bot: BrickBot, creature: Entity, moves: readonly Move[]): Promise<Done> {
    if (!bot.entities[creature.id]) return failed('no_target');
    if (bot.entity.position.distanceTo(creature.position) > REACH) return failed('out_of_reach');
    bot.setControlState('sneak', true);
    // mineflayer types the window of a creature as a villager's: a pack is a plain container.
    type Pack = { items(): Item[]; containerItems(): Item[]; close(): void };
    const open = bot.openEntity as unknown as (entity: Entity) => Promise<Pack>;
    let pack: Pack | null = null;
    try {
        await sleep(150);
        pack = await Promise.race([open(creature), sleep(PACK_OPENS_MS).then(() => null)]);
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        bot.setControlState('sneak', false);
    }
    if (!pack) return failed('refused', 'its pack did not open: it carries no chest, or is not tame');
    try {
        for (const move of moves) {
            // The saddle and the armor are not cargo: out of the pack, only its own slots are looked at.
            const side = move.way === 'in' ? pack.items() : pack.containerItems().filter(stack => stack.slot >= PACK_FIRST);
            const stacks = side.filter(stack => kindOf(stack) === move.item);
            if (stacks.length === 0) return failed('no_item', move.item);
            let left = move.count;
            for (const stack of stacks) {
                if (left <= 0) break;
                await bot.clickWindow(stack.slot, 0, 1);
                left -= stack.count;
            }
        }
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        pack.close();
    }
}
/** How long a pack takes to open, and its first slot past the saddle's and the armor's. */
const PACK_OPENS_MS = 2000;
const PACK_FIRST = 2;

/** Brick 12: throw items on the ground in front of the bot. */
export async function toss(bot: BrickBot, item: string, count: number): Promise<Done> {
    const stack = find(bot, item);
    if (!stack) return failed('no_item', item);
    try {
        if (byStack(bot, item)) {
            // One stack after the other, those of this kind only: tossed by the item's number, any potion would go.
            let left = count;
            for (let next: Item | null = stack; next && left > 0; next = find(bot, item)) {
                left -= next.count;
                await bot.tossStack(next);
            }
            return done;
        }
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

/**
 * True for an item that carries enchantments (an enchanted book its stored ones). Since 1.20.5 they are a component of
 * the item; before, a tag. prismarine-item throws on a version it does not know how to read them in: not enchanted, then.
 */
export function isEnchanted(stack: Item): boolean {
    const components = (stack as Item & { componentMap?: Map<string, { data?: unknown }> }).componentMap;
    for (const name of ['enchantments', 'stored_enchantments']) {
        const component = components?.get?.(name);
        if (!component) continue;
        const data = component.data as unknown;
        const list = Array.isArray(data) ? data : (data as { enchantments?: unknown } | undefined)?.enchantments;
        if (Array.isArray(list)) return list.length > 0;
        if (list && typeof list === 'object') return Object.keys(list).length > 0;
        return true;
    }
    try {
        return (stack.enchants?.length ?? 0) > 0;
    } catch {
        return false;
    }
}

/**
 * The enchantments an item carries (an enchanted book its stored ones), as the game names them, with their levels. Since
 * 1.20.5 a component, whose entries name the enchantment by its number in the game's registry; before, a tag.
 */
export function enchantmentsOf(registry: { readonly enchantments?: Readonly<Record<number, { readonly name: string } | undefined>> }, stack: Item): { readonly name: string; readonly level: number }[] {
    const components = (stack as Item & { componentMap?: Map<string, { data?: unknown }> }).componentMap;
    const data = (components?.get?.('enchantments') ?? components?.get?.('stored_enchantments'))?.data as { enchantments?: unknown } | unknown[] | undefined;
    let list: unknown = Array.isArray(data) ? data : data?.enchantments;
    if (list === undefined) {
        try {
            list = stack.enchants;
        } catch {
            list = [];
        }
    }
    if (!Array.isArray(list)) return [];
    return (list as { id?: unknown; name?: unknown; level?: unknown; lvl?: unknown }[]).flatMap(entry => {
        const id = entry.id ?? entry.name;
        const name = typeof id === 'number' ? registry.enchantments?.[id]?.name : typeof id === 'string' ? id.replace(/^minecraft:/, '') : undefined;
        return name ? [{ name, level: Number(entry.level ?? entry.lvl ?? 1) }] : [];
    });
}

/** How worn an item is, from 0 (new) to 1 (about to break); 0 for one that does not wear. */
export function wearOf(registry: { readonly itemsByName: Readonly<Record<string, { readonly maxDurability?: number } | undefined>> }, stack: Item): number {
    const max = registry.itemsByName[stack.name]?.maxDurability ?? 0;
    if (max <= 0) return 0;
    try {
        return Math.min(1, Math.max(0, (stack.durabilityUsed ?? 0) / max));
    } catch {
        return 0;
    }
}

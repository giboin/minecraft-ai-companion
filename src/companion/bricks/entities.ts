// Bricks 6, 7 and 19: what a player does to a creature within reach.
import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import { refusals } from './hands.ts';
import { levelOf, professionOf } from './senses.ts';
import { enchantmentsOf, kindOf } from './items.ts';
import { type BrickBot, type Done, done, failed, REACH, sleep } from './types.ts';

const tooFar = (bot: BrickBot, entity: Entity) => bot.entity.position.distanceTo(entity.position) > REACH;
const gone = (bot: BrickBot, entity: Entity) => bot.entities[entity.id] === undefined;

/**
 * One part of a creature made of several (the dragon: its head, its body, its wings). The game sends only the whole creature;
 * the parts have the ids after its own, and a blow lands on the part it is aimed at.
 */
export interface Part {
    readonly id: number;
    readonly at: Vec3;
}

/** Brick 6: one blow, with whatever is in hand. On `part` when given, a part of the creature (see Part). */
export async function attack(bot: BrickBot, entity: Entity, part?: Part): Promise<Done> {
    if (gone(bot, entity)) return failed('no_target');
    if (part ? bot.entity.position.offset(0, 1.62, 0).distanceTo(part.at) > REACH : tooFar(bot, entity)) return failed('out_of_reach');
    await bot.lookAt(part ? part.at : entity.position.offset(0, entity.height * 0.6, 0), true);
    // A blow returns nothing: a rule that held it back is read off the count of refusals.
    const before = refusals(bot).count;
    // A part is struck where it is, a block wide: what the rules of the hands measure from (a sword's sweep) is round it.
    bot.attack(part ? ({ ...entity, id: part.id, position: part.at, width: 1, height: 1 } as Entity) : entity);
    const held = refusals(bot);
    return held.count > before ? failed('refused', held.last?.message ?? '') : done;
}

/**
 * Brick 7: use an item on a creature (shears on a sheep, a bucket on a cow, wheat to feed),
 * or with `item` null an empty-handed click (climb on, open a villager's trades).
 */
export async function useOnEntity(bot: BrickBot, item: string | null, entity: Entity): Promise<Done> {
    if (gone(bot, entity)) return failed('no_target');
    if (tooFar(bot, entity)) return failed('out_of_reach');
    try {
        if (item !== null) {
            const stack = bot.inventory.items().find(candidate => candidate.name === item);
            if (!stack) return failed('no_item', item);
            await bot.equip(stack, 'hand');
        } else if (bot.heldItem) {
            // Empty-handed is empty-handed: wheat in hand feeds a horse instead of climbing on it. An empty
            // place of the hotbar is taken, when there is one; otherwise the click goes with what is held.
            const empty = Array.from({ length: 9 }, (_, i) => i).find(i => !bot.inventory.slots[bot.inventory.hotbarStart + i]);
            if (empty !== undefined) bot.setQuickBarSlot(empty);
        }
        await bot.lookAt(entity.position.offset(0, entity.height * 0.6, 0), true);
        if (item === null) await bot.activateEntity(entity);
        else bot.useOn(entity);
        await sleep(250);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/**
 * Brick 19: trade with a villager, its offers read at the time (what a villager buys or sells is its own: a farmer buys wheat, a
 * cleric sells ender pearls, and the price is the villager's). `give` is paid for `get`, as many times as the bags and the villager
 * allow until `count` more of `get` are held (an offer may give several at once: six loaves of bread for an emerald). What the offer
 * asks besides (a librarian's book) is paid too. With `bearing`, only an offer whose item bears these enchantments will do (a
 * book of mending). A trade that cannot be made is a failure that says why: `too_low` with the price of one trade as its detail
 * when the bags hold less of `give` than that.
 */
export async function trade(bot: BrickBot, villager: Entity, give: string, get: string, count: number, bearing: readonly string[] = []): Promise<Done> {
    if (gone(bot, villager)) return failed('no_target');
    if (tooFar(bot, villager)) return failed('out_of_reach');
    let window: Awaited<ReturnType<BrickBot['openVillager']>> | undefined;
    try {
        await bot.lookAt(villager.position.offset(0, villager.height * 0.6, 0), true);
        window = await bot.openVillager(villager);
        const named = (stack: Parameters<typeof enchantmentsOf>[1]) => enchantmentsOf(bot.registry, stack);
        const kind = window.trades.filter(offer => offer.inputItem1.name === give && kindOf(offer.outputItem) === get);
        const index = window.trades.findIndex(offer => kind.includes(offer) && bearing.every(name => named(offer.outputItem).some(on => on.name === name)));
        const offer = window.trades[index];
        if (!offer) {
            // What it has of the kind instead (the books it offers), for the player to hear.
            const instead = bearing.length > 0 ? kind.map(other => named(other.outputItem).map(on => `${on.name} ${on.level}`).join(' and ')).filter(Boolean) : [];
            // And how far it has come in its trade: an offer comes with a level (a cartographer's trial explorer map, with a journeyman).
            const level = levelOf(bot, villager);
            return failed('no_offer', `${give} for ${get}${bearing.length > 0 ? ` bearing ${bearing.join(' and ')}` : ''}${instead.length > 0 ? ` (it offers ${instead.join('; ')})` : ''}${level ? ` (this one is a ${level} ${professionOf(bot, villager) ?? 'villager'})` : ''}`);
        }
        const left = (offer.maximumNbTradeUses ?? 0) - (offer.nbTradeUses ?? 0);
        if (offer.tradeDisabled || left <= 0) return failed('no_offer', `${give} for ${get}: sold out`);
        const price = Math.max(1, offer.realPrice ?? offer.inputItem1.count);
        const second = offer.hasItem2 && offer.inputItem2 ? offer.inputItem2 : null;
        const afford = Math.min(
            Math.floor(bot.inventory.count(offer.inputItem1.type, null) / price),
            second ? Math.floor(bot.inventory.count(second.type, null) / Math.max(1, second.count)) : Infinity,
        );
        const made = Math.min(Math.ceil(count / Math.max(1, offer.outputItem.count)), left, afford);
        if (made <= 0) return second && bot.inventory.count(second.type, null) < second.count ? failed('no_item', second.name) : failed('too_low', String(price));
        await bot.trade(window, index, made);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        window?.close();
    }
}

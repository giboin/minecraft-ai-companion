// Bricks 6, 7 and 19: what a player does to a creature within reach.
import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import { refusals } from './hands.ts';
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
 * allow until `count` more of `get` are held (an offer may give several at once: six loaves of bread for an emerald). A trade that
 * cannot be made is a failure that says why.
 */
export async function trade(bot: BrickBot, villager: Entity, give: string, get: string, count: number): Promise<Done> {
    if (gone(bot, villager)) return failed('no_target');
    if (tooFar(bot, villager)) return failed('out_of_reach');
    let window: Awaited<ReturnType<BrickBot['openVillager']>> | undefined;
    try {
        await bot.lookAt(villager.position.offset(0, villager.height * 0.6, 0), true);
        window = await bot.openVillager(villager);
        const index = window.trades.findIndex(offer => offer.inputItem1.name === give && offer.outputItem.name === get && !offer.hasItem2);
        const offer = window.trades[index];
        if (!offer) return failed('no_offer', `${give} for ${get}`);
        const left = (offer.maximumNbTradeUses ?? 0) - (offer.nbTradeUses ?? 0);
        if (offer.tradeDisabled || left <= 0) return failed('no_offer', `${give} for ${get}: sold out`);
        const afford = Math.floor(bot.inventory.count(offer.inputItem1.type, null) / Math.max(1, offer.realPrice ?? offer.inputItem1.count));
        const made = Math.min(Math.ceil(count / Math.max(1, offer.outputItem.count)), left, afford);
        if (made <= 0) return failed('no_item', give);
        await bot.trade(window, index, made);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        window?.close();
    }
}

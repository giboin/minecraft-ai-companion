// Bricks 6 and 7: what a player does to a creature within reach.
import type { Entity } from 'prismarine-entity';
import { refusals } from './hands.ts';
import { type BrickBot, type Done, done, failed, REACH, sleep } from './types.ts';

const tooFar = (bot: BrickBot, entity: Entity) => bot.entity.position.distanceTo(entity.position) > REACH;
const gone = (bot: BrickBot, entity: Entity) => bot.entities[entity.id] === undefined;

/** Brick 6: one blow, with whatever is in hand. */
export async function attack(bot: BrickBot, entity: Entity): Promise<Done> {
    if (gone(bot, entity)) return failed('no_target');
    if (tooFar(bot, entity)) return failed('out_of_reach');
    await bot.lookAt(entity.position.offset(0, entity.height * 0.6, 0), true);
    // A blow returns nothing: a rule that held it back is read off the count of refusals.
    const before = refusals(bot).count;
    bot.attack(entity);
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

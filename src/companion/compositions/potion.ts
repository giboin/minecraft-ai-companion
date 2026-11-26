import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { CompanionBot } from './shared.ts';

// The potion that makes fire harmless: what a player drinks before a fight with blazes. The bot does not brew it
// (that is for the player to hand over, or a pattern); it drinks one that it carries.

/** Whether the effect is on, and whether a potion of it is carried. */
export type FireResistance = 'active' | 'carried' | 'none';

const effectOn = (bot: CompanionBot): boolean => {
    // The game data names its effects in camel case.
    const id = bot.registry.effectsByName?.FireResistance?.id;
    return id !== undefined && bot.entity.effects?.[id] !== undefined;
};

/**
 * A potion's kind is a number in its components, the place of the potion in the game's registry (the game data
 * has no list of them): fire resistance is the 11th, and the long one the 12th. Splash and lingering potions are
 * thrown, not drunk, and are left alone.
 */
const FIRE_RESISTANCE_POTIONS: readonly number[] = [11, 12];

function isFireResistance(item: { name: string; components?: readonly { type: string; data?: { potionId?: number } }[] }): boolean {
    if (item.name !== 'potion') return false;
    const id = item.components?.find(component => component.type === 'potion_contents')?.data?.potionId;
    return id !== undefined && FIRE_RESISTANCE_POTIONS.includes(id);
}

const carried = (bot: CompanionBot) => bot.inventory.items().find(item => isFireResistance(item as never));

export function fireResistance(bot: CompanionBot): FireResistance {
    if (effectOn(bot)) return 'active';
    return carried(bot) ? 'carried' : 'none';
}

/** Drink a potion of fire resistance when one is carried and none is working. */
export async function drinkFireResistance(bot: CompanionBot): Promise<boolean> {
    if (effectOn(bot)) return true;
    const potion = carried(bot);
    if (!potion) return false;
    // This very stack: another potion of the same name may be carried, and it is not this one that was looked for.
    const drunk = await bot.equip(potion, 'hand').then(() => bricks.useItem(bot, 'eat'), (err: unknown) => ({ ok: false as const, why: 'refused', detail: String(err) }));
    skills.log(bot, drunk.ok ? 'Drank fire resistance.' : `Could not drink it: ${drunk.why}`);
    return drunk.ok;
}

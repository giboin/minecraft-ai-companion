import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { DRUNK_FOR, drunkPotions } from '../potions.ts';
import type { CompanionBot } from './shared.ts';

// Potions a player drinks before trouble: fire resistance before a fight with blazes, water breathing once a swim goes on
// longer than a breath. Brewed by the bot (the `brew` operator) or handed over; drunk when a potion of it is carried and
// its effect is not on already. A splash or lingering potion is thrown, not drunk: those are left alone.

type Drunk = keyof typeof DRUNK_FOR;

/** Whether the effect is on, and whether a potion of it is carried. */
export type FireResistance = 'active' | 'carried' | 'none';

const effectOn = (bot: CompanionBot, drunk: Drunk): boolean => {
    // The game data names its effects in camel case.
    const id = bot.registry.effectsByName?.[DRUNK_FOR[drunk]!.effect]?.id;
    return id !== undefined && bot.entity.effects?.[id] !== undefined;
};

const carried = (bot: CompanionBot, drunk: Drunk) => {
    const potions = drunkPotions(drunk);
    return bot.inventory.items().find(stack => potions.includes(bricks.kindOf(stack)));
};

export function fireResistance(bot: CompanionBot): FireResistance {
    if (effectOn(bot, 'fire_resistance')) return 'active';
    return carried(bot, 'fire_resistance') ? 'carried' : 'none';
}

/** Drink a potion giving `drunk` when one is carried and the effect is not on. */
async function drink(bot: CompanionBot, drunk: Drunk): Promise<boolean> {
    if (effectOn(bot, drunk)) return true;
    const potion = carried(bot, drunk);
    if (!potion) return false;
    // This very stack: another potion of the same item may be carried, and it is not this one that was looked for.
    const drank = await bot.equip(potion, 'hand').then(() => bricks.useItem(bot, 'eat'), (err: unknown) => ({ ok: false as const, why: 'refused', detail: String(err) }));
    skills.log(bot, drank.ok ? `Drank ${drunk.replaceAll('_', ' ')}.` : `Could not drink it: ${drank.why}`);
    return drank.ok;
}

/** Drink a potion of fire resistance when one is carried and none is working. */
export const drinkFireResistance = (bot: CompanionBot): Promise<boolean> => drink(bot, 'fire_resistance');

/** The breath left (of 20) under water at which a potion of water breathing is drunk: half of it, time enough to drink. */
const BREATH_LOW = 10;
/** How often the breath is looked at. */
const BREATH_EVERY_MS = 500;
const diving = new WeakSet<CompanionBot>();
/** The height of the eyes above the feet. */
const EYES = 1.62;

/**
 * A reflex of the body, whatever the bot is doing: under water with half its breath gone, it drinks a potion of water
 * breathing it carries, as a player does before a long dive. Without one, the swim comes up for air as before.
 */
export function watchDives(bot: CompanionBot): void {
    if (diving.has(bot)) return;
    diving.add(bot);
    let drinking = false;
    const timer = setInterval(() => {
        if (drinking || !bot.entity) return;
        // Where the eyes are, as the game counts breath: the top of the body may be in the block above the water.
        const head = bot.blockAt(bot.entity.position.offset(0, EYES, 0));
        if (head?.name !== 'water' || (bot.oxygenLevel ?? 20) > BREATH_LOW) return;
        if (effectOn(bot, 'water_breathing') || !carried(bot, 'water_breathing')) return;
        drinking = true;
        void drink(bot, 'water_breathing').finally(() => {
            drinking = false;
        });
    }, BREATH_EVERY_MS);
    bot.once('end', () => clearInterval(timer));
}

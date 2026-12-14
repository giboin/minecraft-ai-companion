// Work at the anvil nearby: a book's enchantments put on an item, an item repaired, two of a kind made one. And at the
// grindstone nearby: an item's enchantments taken off.
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { Pick } from '../bricks/blocks.ts';
import type { FailureCode, ItemName } from '../types.ts';
import { describe } from './enchant.ts';
import { type CompanionBot, STATION_RANGE } from './shared.ts';
import { walk } from './sail.ts';

const ANVILS = ['anvil', 'chipped_anvil', 'damaged_anvil'];
const BOOK = 'enchanted_book';
const SETTLE_MS = 500;

/**
 * Put `item` on the nearest anvil with `other` beside it: an enchanted book (one bearing `enchantments`, when given) puts its
 * enchantments on it; the item's own material repairs the most worn one; another of the same item repairs it and adds its
 * enchantments. Returns the levels the anvil asked for when more are asked than are held, so that they are gathered first.
 */
export async function anvil(bot: CompanionBot, item: ItemName, other: ItemName, enchantments: readonly string[] = []): Promise<{ asked?: number; code?: FailureCode; worked?: true }> {
    const ids = ANVILS.flatMap(name => (bot.registry.blocksByName[name] ? [bot.registry.blocksByName[name]!.id] : []));
    const found = ids.length === 0 ? null : bot.findBlock({ matching: ids, maxDistance: STATION_RANGE });
    if (!found) {
        skills.log(bot, 'No anvil nearby.');
        return {};
    }
    const at = { x: found.position.x, y: found.position.y, z: found.position.z };
    const walked = await walk(bot, { cell: at, within: 2 }, bricks.LIGHT_FOOTED);
    if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: at, within: 2 });
    if (bot.interrupt_code) return {};
    const first: Pick = other === BOOK ? { item } : { item, worn: true };
    const second: Pick = other === BOOK ? { item: BOOK, ...(enchantments.length > 0 ? { bearing: enchantments } : {}) } : { item: other };
    const before = bot.experience.level;
    const worked = await bricks.combine(bot, at, first, second);
    if (worked.ok) {
        await bricks.wait(bot, SETTLE_MS);
        const result = bot.inventory.items().filter(stack => stack.name === item).sort((a, b) => bricks.wearOf(bot.registry, a) - bricks.wearOf(bot.registry, b))[0];
        const names = result ? describe(bot, result) : '';
        const wear = result ? Math.round(bricks.wearOf(bot.registry, result) * 100) : 0;
        skills.log(bot, `Put ${item} and ${other.replaceAll('_', ' ')} on the anvil, for ${before - bot.experience.level} level(s): ${names ? `it bears ${names}, ` : ''}${wear}% worn.`);
        return { worked: true };
    }
    if (worked.why === 'too_low') {
        skills.log(bot, `The anvil asks for ${worked.detail} levels, and I am level ${bot.experience.level}.`);
        return { asked: Number(worked.detail) };
    }
    skills.log(bot, `Could not work ${item} with ${other.replaceAll('_', ' ')} at the anvil: ${worked.why} ${worked.detail}`.trim());
    // The game said no (too expensive, two things that do not go together): asking again changes nothing.
    return worked.why === 'refused' || worked.why === 'no_offer' ? { code: 'refused' } : {};
}

/**
 * Put `item` on the nearest grindstone, the one bearing the most enchantments: it comes back bare of all but its curses, and
 * what it bore falls out as experience, picked up where it lands.
 */
export async function grindstone(bot: CompanionBot, item: ItemName): Promise<{ code?: FailureCode; worked?: true }> {
    const id = bot.registry.blocksByName['grindstone']?.id;
    const found = id === undefined ? null : bot.findBlock({ matching: id, maxDistance: STATION_RANGE });
    if (!found) {
        skills.log(bot, 'No grindstone nearby.');
        return {};
    }
    const at = { x: found.position.x, y: found.position.y, z: found.position.z };
    const walked = await walk(bot, { cell: at, within: 2 }, bricks.LIGHT_FOOTED);
    if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: at, within: 2 });
    if (bot.interrupt_code) return {};
    // The one bearing the most is the one meant: a bare one of the same kind gives nothing back.
    const curse = (name: string) => (bot.registry.enchantmentsByName?.[name] as { curse?: boolean } | undefined)?.curse === true;
    const bearing = (stack: Parameters<typeof bricks.enchantmentsOf>[1]) => bricks.enchantmentsOf(bot.registry, stack).filter(on => !curse(on.name)).map(on => on.name);
    const stack = bot.inventory.items().filter(candidate => candidate.name === item).sort((a, b) => bearing(b).length - bearing(a).length)[0];
    const before = stack ? bearing(stack) : [];
    if (before.length === 0) {
        skills.log(bot, `My ${item.replaceAll('_', ' ')} bears no enchantment a grindstone takes off.`);
        return { code: 'refused' };
    }
    const worked = await bricks.combine(bot, at, { item, bearing: before });
    if (!worked.ok) {
        skills.log(bot, `Could not take the enchantments off ${item.replaceAll('_', ' ')} at the grindstone: ${worked.why} ${worked.detail}`.trim());
        return worked.why === 'refused' || worked.why === 'no_offer' ? { code: 'refused' } : {};
    }
    // The orbs fall out on the grindstone's side: a moment to let them come.
    await bricks.wait(bot, ORBS_MS);
    skills.log(bot, `Took ${before.join(', ').replaceAll('_', ' ')} off ${item.replaceAll('_', ' ')} at the grindstone.`);
    return { worked: true };
}

/** How long the experience a grindstone lets out is waited for: the orbs fly to the bot standing beside it. */
const ORBS_MS = 1500;

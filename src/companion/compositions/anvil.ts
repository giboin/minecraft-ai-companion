// Work at the anvil nearby: a book's enchantments put on an item, an item repaired, two of a kind made one.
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

import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName, MobName } from '../types.ts';
import { type CompanionBot, wait } from './shared.ts';
import { slayWither } from './wither.ts';

// A creature let kill others, for what they leave where it kills them: the wither, woken among the animals of the field, for the
// roses of those it kills, as a player gets them. The wither goes for every creature that is not undead, the bot first, and its
// skulls burst among whatever stands about: the fight is the wither's own (wither.ts), and the deaths around it are noted while it
// goes on. What the game leaves of each is a flower put down where it fell, or the item dropped when no flower takes there: both are
// gathered once the wither is dead, not under its skulls.

/** How far from the bot a death is noted: the wither flies about, and its skulls reach as far as it sees. */
const RANGE = 48;
/** How far round each death the flower or the item is looked for: a creature dies where it was knocked. */
const AROUND = 3;
/** How far round the bot the flowers are looked for, deaths unseen or not. */
const SWEEP = 24;
/** A wait for the items of the last deaths to land. */
const SETTLE_MS = 800;
/** The most flowers and items gathered: more is another fight's. */
const MOST = 32;

/** What the wither cannot kill for a rose: itself, a player, and the bot. */
const victim = (bot: CompanionBot, entity: Entity, mob: MobName, victims: readonly MobName[]) =>
    entity !== bot.entity && entity.name !== mob && entity.type !== 'player' && victims.includes(entity.name ?? '');

/** How far round the bot the animals the fight keeps among are looked for. */
const HERD = 32;

/**
 * Where the animals it is let kill stand, the middle of those alive within reach: the wither goes for the bot first, and the fight is
 * kept among them, or it follows the bot away from them. Measured: stood off from the wither alone, the bot drew it forty blocks
 * from the cows, and one cow in eight died by it.
 */
function herdOf(bot: CompanionBot, mob: MobName, victims: readonly MobName[]): Vec3 | null {
    const herd = Object.values(bot.entities).filter(entity => victim(bot, entity, mob, victims) && entity.position.distanceTo(bot.entity.position) <= HERD);
    if (herd.length === 0) return null;
    const middle = herd.reduce((sum, entity) => sum.plus(entity.position), herd[0]!.position.scaled(0)).scaled(1 / herd.length);
    // The one nearest the middle: a cell on the ground, where the middle of a herd on a slope may be in the air.
    return herd.sort((a, b) => a.position.distanceTo(middle) - b.position.distanceTo(middle))[0]!.position.floored();
}

/** The flowers of `item` near a spot: those within `around` of it, nearest first. */
function flowersNear(bot: CompanionBot, item: ItemName, spot: Vec3, around: number): Vec3[] {
    const id = bot.registry.blocksByName[item]?.id;
    if (id === undefined) return [];
    return bot.findBlocks({ matching: id, point: spot, maxDistance: around, count: MOST });
}

/** The items of `item` lying near a spot. */
const itemsNear = (bot: CompanionBot, item: ItemName, spot: Vec3, around: number) =>
    Object.values(bot.entities).filter(entity => entity.name === 'item' && entity.getDroppedItem?.()?.name === item && entity.position.distanceTo(spot) <= around);

const carried = (bot: CompanionBot, item: ItemName) => bot.inventory.items().filter(stack => stack.name === item).reduce((sum, stack) => sum + stack.count, 0);

/** Pick the flowers and the items of `item` within `around` of the spots, nearest first. Resolves to how many more are carried. */
async function gather(bot: CompanionBot, item: ItemName, spots: readonly Vec3[], around: number): Promise<number> {
    const before = carried(bot, item);
    const tried = new Set<string>();
    for (let round = 0; round < MOST && !bot.interrupt_code; round++) {
        const here = bot.entity.position;
        const flowers = spots.flatMap(spot => flowersNear(bot, item, spot, around));
        const flower = flowers.filter(at => !tried.has(at.toString())).sort((a, b) => a.distanceTo(here) - b.distanceTo(here))[0];
        if (flower) {
            tried.add(flower.toString());
            await bricks.goTo(bot, { cell: { x: flower.x, y: flower.y, z: flower.z }, within: 2 }, bricks.LIGHT_FOOTED);
            await bricks.breakBlock(bot, { x: flower.x, y: flower.y, z: flower.z });
            await wait(SETTLE_MS / 2);
        }
        const lying = spots
            .flatMap(spot => itemsNear(bot, item, spot, around + 1))
            .filter(entity => !tried.has(`item ${entity.id}`))
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
        if (lying) {
            tried.add(`item ${lying.id}`);
            await bricks.goTo(bot, { entity: lying, within: 0.5 }, bricks.LIGHT_FOOTED);
            await wait(300);
        }
        if (!flower && !lying) break;
    }
    return carried(bot, item) - before;
}

/**
 * With `mob` in sight (the wither), among `victims`: fight it to its death while it kills them, then gather what they left where
 * they fell. Undefined once at least one `item` was picked up; `not_found` when none of them died by it.
 */
export async function loose(bot: CompanionBot, item: ItemName, count: number, mob: MobName, victims: readonly MobName[]): Promise<FailureCode | undefined> {
    if (mob !== 'wither') {
        skills.log(bot, `I do not know how to have a ${mob} kill for ${item}.`);
        return 'refused';
    }
    const fallen: Vec3[] = [];
    const died = (entity: Entity) => {
        if (victim(bot, entity, mob, victims) && entity.position.distanceTo(bot.entity.position) <= RANGE) fallen.push(entity.position.floored());
    };
    bot.on('entityDead', died);
    let fought: Awaited<ReturnType<typeof slayWither>>;
    try {
        fought = await slayWither(bot, { keepTo: () => herdOf(bot, mob, victims) });
    } finally {
        bot.removeListener('entityDead', died);
    }
    if (bot.interrupt_code) return undefined;
    await wait(SETTLE_MS);
    console.log(`[loose] ${fallen.length} creature(s) died about the ${mob}: ${fallen.join(' ')}`);
    // Round the deaths seen, then round the bot for those it missed (out of its sight, or told before the item landed).
    const near = await gather(bot, item, fallen, AROUND);
    const all = near + (await gather(bot, item, [bot.entity.position.floored()], SWEEP));
    if (all === 0) {
        skills.log(bot, `${fought.killed > 0 ? `The ${mob} is dead` : `The ${mob} still stands`}, and no ${item} came of it: ${fallen.length === 0 ? `nothing died by it` : `${fallen.length} creature(s) died about it, and left none`}.`);
        return 'not_found';
    }
    skills.log(bot, `${fought.killed > 0 ? `The ${mob} is dead` : `The ${mob} still stands`}: I picked up ${all} ${item}${all < count ? `, ${count - all} short of what was asked` : ''}.`);
    return undefined;
}

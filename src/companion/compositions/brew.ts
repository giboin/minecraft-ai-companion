// Work at the brewing stand nearby: bottles brewed with one ingredient after the other, as the plan strung them (water into
// an awkward potion with nether wart, then into a potion of fire resistance with magma cream).
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { BREWING_STAND, BREWS } from '../potions.ts';
import type { FailureCode, ItemName } from '../types.ts';
import { type CompanionBot, STATION_RANGE } from './shared.ts';
import { walk } from './sail.ts';

const said = (name: string) => name.replaceAll('_', ' ');

/**
 * Brew `count` bottles of `from` with each ingredient of `steps` in turn, at the nearest brewing stand. What comes of a step
 * is what the next is brewed from (the table of potions.ts says what that is). A step the game turns down (nothing brews of
 * the two) is `refused`: asking again changes nothing.
 */
export async function brew(bot: CompanionBot, from: ItemName, steps: readonly ItemName[], count: number): Promise<FailureCode | undefined> {
    const id = bot.registry.blocksByName[BREWING_STAND]?.id;
    const found = id === undefined ? null : bot.findBlock({ matching: id, maxDistance: STATION_RANGE });
    if (!found) {
        skills.log(bot, 'No brewing stand nearby.');
        return undefined;
    }
    const at = { x: found.position.x, y: found.position.y, z: found.position.z };
    const walked = await walk(bot, { cell: at, within: 2 }, bricks.LIGHT_FOOTED);
    if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: at, within: 2 });
    if (bot.interrupt_code) return undefined;
    let bottles = from;
    for (const ingredient of steps) {
        const into = BREWS.find(entry => entry.from === bottles && entry.with === ingredient)?.gives;
        if (into === undefined) {
            skills.log(bot, `Nothing brews of ${said(bottles)} with ${said(ingredient)}.`);
            return 'refused';
        }
        const brewed = await bricks.brew(bot, at, bottles, count, ingredient);
        if (!brewed.ok) {
            skills.log(bot, `Could not brew ${said(bottles)} with ${said(ingredient)}: ${brewed.why} ${brewed.detail ?? ''}`.trim());
            // What the bags lacked, the next plan sees for itself.
            return brewed.why === 'no_offer' ? 'refused' : undefined;
        }
        skills.log(bot, `Brewed ${said(bottles)} with ${said(ingredient)} into ${said(into)}.`);
        bottles = into;
    }
    return undefined;
}

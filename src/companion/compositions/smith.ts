// Work at the smithing table nearby: an item upgraded with an addition and a template (a diamond pickaxe and a netherite
// ingot into a netherite pickaxe), as many times as the plan asks. The one bearing the most enchantments goes first: what it
// bears stays on it, and that is the one a player upgrades.
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName } from '../types.ts';
import { type CompanionBot, STATION_RANGE } from './shared.ts';
import { walk } from './sail.ts';

const SMITHING_TABLE = 'smithing_table';
const said = (name: string) => name.replaceAll('_', ' ');

/**
 * Upgrade `count` of `base` with `addition` and `template` at the nearest smithing table. What the bags lack, the next plan
 * sees for itself; a work the game turns down (nothing comes of the three) is `refused`: asking again changes nothing.
 */
export async function smith(bot: CompanionBot, template: ItemName, base: ItemName, addition: ItemName, count: number): Promise<FailureCode | undefined> {
    const id = bot.registry.blocksByName[SMITHING_TABLE]?.id;
    const found = id === undefined ? null : bot.findBlock({ matching: id, maxDistance: STATION_RANGE });
    if (!found) {
        skills.log(bot, 'No smithing table nearby.');
        return undefined;
    }
    const at = { x: found.position.x, y: found.position.y, z: found.position.z };
    const walked = await walk(bot, { cell: at, within: 2 }, bricks.LIGHT_FOOTED);
    if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: at, within: 2 });
    if (bot.interrupt_code) return undefined;
    for (let done = 0; done < count && !bot.interrupt_code; done++) {
        const worked = await bricks.combine(bot, at, { item: template }, { item: base, richest: true }, { item: addition });
        if (!worked.ok) {
            skills.log(bot, `Could not upgrade ${said(base)} at the smithing table: ${worked.why} ${worked.detail ?? ''}`.trim());
            return worked.why === 'no_offer' || worked.why === 'refused' ? 'refused' : undefined;
        }
        // The upgrade lands in the bags a moment after the window closes.
        await bricks.wait(bot, 500);
        skills.log(bot, `Upgraded ${said(base)} with ${said(addition)} at the smithing table.`);
    }
    return undefined;
}

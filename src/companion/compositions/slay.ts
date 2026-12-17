import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, MobName } from '../types.ts';
import { slayDragon } from './dragon.ts';
import { slayWither } from './wither.ts';
import { fight } from './fight.ts';
import { HUNT_RANGE } from './hunt.ts';
import type { CompanionBot } from './shared.ts';

/**
 * Kill up to `count` creatures of a kind, for the kill itself: those in sight, fought as the bot defends itself (shot from afar,
 * struck with the shield up). The dragon of the End and the wither are fights of their own (dragon.ts, wither.ts). Resolves to how many died.
 */
export async function slay(bot: CompanionBot, mob: MobName, count: number, risky = false): Promise<{ killed: number; code?: FailureCode }> {
    if (mob === 'ender_dragon') return slayDragon(bot, risky);
    if (mob === 'wither') return slayWither(bot);
    let killed = 0;
    while (killed < count && !bot.interrupt_code) {
        const fought = await fight(bot, HUNT_RANGE, entity => entity.name === mob && !bricks.isYoung(bot, entity) && killed < count);
        if (fought.killed === 0) break;
        killed += fought.killed;
    }
    if (killed === 0 && !bot.interrupt_code) skills.log(bot, `No ${mob} within reach to kill.`);
    return { killed: Math.min(killed, count) };
}

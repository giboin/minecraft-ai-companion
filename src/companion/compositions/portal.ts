import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, dimensionOf, wait } from './shared.ts';

// ---- cross ---------------------------------------------------------------------------

/** A player has to stand in a portal about four seconds before the game sends them through; the world on the other side loads after that. */
const PORTAL_WAIT_MS = 8000;
const TRIES = 2;
const CHUNKS_MS = 8000;
/** How far from a portal the bot stands off: out of it, whichever way the frame faces. */
const STEP_OFF = 3;

const inPortal = (bot: CompanionBot): boolean => [0, 1].some(up => bot.blockAt(bot.entity.position.offset(0, up, 0))?.name === 'nether_portal');

async function stepOff(bot: CompanionBot): Promise<void> {
    const here = bot.entity.position.floored();
    await bricks.goTo(bot, { awayFrom: { x: here.x, y: here.y, z: here.z }, distance: STEP_OFF }, bricks.LIGHT_FOOTED);
}

/**
 * Walk into the portal at `portal` and stay there until the game has sent the bot to the other
 * world and loaded the ground around it. The game only sends someone through once they step in:
 * one who is already in a portal (it came out of one just now) has to leave it and come back. The
 * bot ends a few blocks from the portal it came out of, so that it does not stand in it.
 */
export async function cross(bot: CompanionBot, portal: Position): Promise<FailureCode | undefined> {
    const from = dimensionOf(bot);
    for (let attempt = 0; attempt < TRIES && dimensionOf(bot) === from && !bot.interrupt_code; attempt++) {
        if (inPortal(bot)) await stepOff(bot);
        const arrived = await bricks.goTo(bot, { cell: portal, within: 0 }, bricks.LIGHT_FOOTED);
        if (!arrived.ok && !bot.interrupt_code) {
            skills.log(bot, `Cannot get into the portal: ${arrived.why}.`);
            return 'unreachable';
        }
        const started = Date.now();
        while (dimensionOf(bot) === from && Date.now() - started < PORTAL_WAIT_MS && !bot.interrupt_code) await wait(250);
    }
    if (dimensionOf(bot) === from) {
        if (!bot.interrupt_code) skills.log(bot, 'Stood in the portal and nothing happened.');
        return bot.interrupt_code ? undefined : 'unreachable';
    }
    skills.log(bot, `Came out in ${dimensionOf(bot).replaceAll('_', ' ')}.`);
    // The ground around the bot is not there at once.
    const loaded = (bot as unknown as { waitForChunksToLoad?: () => Promise<void> }).waitForChunksToLoad;
    if (loaded) await Promise.race([loaded.call(bot), wait(CHUNKS_MS)]);
    await stepOff(bot);
    return undefined;
}

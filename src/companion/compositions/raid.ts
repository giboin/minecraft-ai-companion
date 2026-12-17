import type { Entity } from 'prismarine-entity';
import type { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { RAIDERS, menaceOf } from '../threats.ts';
import type { FailureCode } from '../types.ts';
import { fight, loot } from './fight.ts';
import { consume, eatIfHurt } from './hand.ts';
import { type CompanionBot, wait } from './shared.ts';

// A raid called on a village, as a player does for its totem: an ominous bottle drunk among the villagers (the bad omen turns
// into the raid's omen inside a village, and the raid comes thirty seconds later), then its waves fought to the end, the
// raiders gone to where they gather and struck, the bot eating between blows. On normal difficulty an evoker comes in the last
// wave and drops a totem of undying; the loot of each raider is picked up where it fell.

const OMEN = 'ominous_bottle';
/** How near a villager the bottle is drunk: inside the village, where the omen turns into a raid. */
const AMONG = 16;
/** How long the raid's bar is waited for once the bottle is drunk: the omen lasts thirty seconds, then the first wave comes. */
const STARTS_MS = 60_000;
/** How far raiders are fought from where the bot stands, and how far it walks to those it sees beyond. */
const FIGHT_RANGE = 24;
const SEEN = 112;
/** A raid lasts five waves and their pauses: past this, it is given up. */
const RAID_MS = 25 * 60_000;
/** How long the bar may be gone before the raid is counted over: the bar flickers out between two waves on a chunk's edge. */
const GONE_MS = 15_000;
/** Below this the bot eats before it goes on fighting. */
const EAT_BELOW = 14;

const raiderOf = (entity: Entity) => RAIDERS.includes(entity.name ?? '') && (entity as { health?: number }).health !== 0;

/** Whether the raid's bar says it was won. */
function won(bot: CompanionBot): boolean {
    const bars = (bot as unknown as { bossBars?: readonly { title?: unknown }[] }).bossBars ?? [];
    return bars.some(bar => /victory/i.test(`${JSON.stringify((bar.title as { json?: unknown })?.json ?? bar.title ?? '')} ${String(bar.title ?? '')}`));
}

/** The nearest villager, or none. */
function villager(bot: CompanionBot): Entity | null {
    return bot.nearestEntity(entity => entity.name === 'villager');
}

/**
 * Call `raids` raids on the village the bot is in, one after the other, and fight each to its end. What the raiders drop is
 * picked up as they fall; the plan counts what the bags hold afterwards.
 */
export async function raid(bot: CompanionBot, raids: number): Promise<FailureCode | undefined> {
    for (let n = 0; n < raids && !bot.interrupt_code; n++) {
        const code = await oneRaid(bot);
        if (code) return code;
    }
    return undefined;
}

async function oneRaid(bot: CompanionBot): Promise<FailureCode | undefined> {
    if (!bricks.raidOn(bot)) {
        const near = villager(bot);
        if (!near) {
            skills.log(bot, 'No villager in sight: a raid only comes to a village.');
            return 'not_found';
        }
        if (near.position.distanceTo(bot.entity.position) > AMONG) {
            await bricks.goTo(bot, { entity: near, within: AMONG / 2 }, bricks.LIGHT_FOOTED);
            if (bot.interrupt_code) return undefined;
        }
        if (!bot.inventory.items().some(stack => stack.name === OMEN)) return 'missing_blocks';
        await consume(bot, OMEN);
        const until = Date.now() + STARTS_MS;
        while (!bricks.raidOn(bot) && Date.now() < until && !bot.interrupt_code) await wait(500);
        if (!bricks.raidOn(bot)) {
            skills.log(bot, 'I drank the ominous bottle, but no raid came: this may not be a village, or the world is peaceful.');
            return 'refused';
        }
        skills.log(bot, 'The raid is on.');
    }
    const started = Date.now();
    const fallen: Vec3[] = [];
    let lastOn = Date.now();
    let fought = 0;
    while (Date.now() - started < RAID_MS && !bot.interrupt_code) {
        if (won(bot)) break;
        if (bricks.raidOn(bot)) lastOn = Date.now();
        else if (Date.now() - lastOn > GONE_MS) break;
        await eatIfHurt(bot, EAT_BELOW);
        // What may not be stood next to (a ravager without a bow, a witch) is left to the fight's own choice: it only takes on
        // what it can, nearest first.
        const near = bot.nearestEntity(entity => raiderOf(entity) && entity.position.distanceTo(bot.entity.position) <= FIGHT_RANGE);
        if (near) {
            const outcome = await fight(bot, FIGHT_RANGE, entity => raiderOf(entity) && fightable(bot, entity.name ?? ''));
            fought += outcome.killed;
            if (outcome.killed === 0) await wait(500);
            continue;
        }
        // The next wave gathers at the village's edge: walked to when seen, waited for otherwise.
        const far = bot.nearestEntity(entity => raiderOf(entity) && fightable(bot, entity.name ?? '') && entity.position.distanceTo(bot.entity.position) <= SEEN);
        if (far) {
            fallen.push(far.position.clone());
            await bricks.goTo(bot, { entity: far, within: FIGHT_RANGE / 2 }, bricks.LIGHT_FOOTED);
        } else await wait(1000);
    }
    await loot(bot, fallen);
    const totems = bot.inventory.items().filter(stack => stack.name === 'totem_of_undying').reduce((sum, stack) => sum + stack.count, 0);
    skills.log(bot, won(bot) ? `The raid is won: ${fought} raider(s) killed, ${totems} totem(s) carried.` : `The raid ended: ${fought} raider(s) killed, ${totems} totem(s) carried.`);
    return undefined;
}

/** A ravager is only fought with a bow: it outruns and outhits the blade. */
function fightable(bot: CompanionBot, kind: string): boolean {
    if (menaceOf(kind).outruns !== true) return true;
    return bot.inventory.items().some(stack => stack.name === 'bow' || stack.name === 'crossbow');
}

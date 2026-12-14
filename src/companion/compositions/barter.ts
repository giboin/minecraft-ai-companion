// A barter with piglins, as a player does it: a handful of gold ingots tossed among a few of them, each piglin takes one
// (one at a time), looks at it for six seconds and throws something back at the one who tossed it, drawn at random from the
// game's table, then comes for the next ingot. The bot stands by, picks up what it wanted where it fell (the rest of the draw
// lands at its feet too), and tosses another handful once the gold on the ground is gone. The gold nobody took is picked
// back up before leaving.
import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName, MobName } from '../types.ts';
import { type CompanionBot, held } from './shared.ts';
import { walk } from './sail.ts';
import { gather, lyingAround } from './gather.ts';
import { HUNT_RANGE } from './hunt.ts';

/** Piglins within this of the one tossed to see the gold on the ground and come for it. */
const GROUP = 8;
/**
 * How far round the bot a piglin with gold in hand is looked for: the one that took an ingot may have walked off with it. Looked
 * for within eight blocks only, those that took a handful were not seen with it, and their group was left for another.
 */
const WATCHED = 16;
/** The most ingots tossed at once: about two for each piglin of the group, so that none stands idle between two throws. */
const HANDFUL = 8;
/** Gold that has lain this long with no piglin looking at any is not wanted here (they wandered off, or turned on the bot). */
const UNTAKEN_MS = 15000;
/** A handful just tossed is not on the ground yet for a tick or two, nor picked up for a second or two: waited for. */
const SETTLE_MS = 3000;
/** Piglins this far above or below are gone to only when none stands at the bot's level: one under 23 blocks of rock was dug down to for two and a half minutes. */
const LEVEL = 4;
/** The slot of the off hand among an entity's equipment, where a piglin holds the gold it looks at. */
const OFF_HAND = 1;
/**
 * Tossed from this far: an ingot thrown from the hand lands two or three blocks ahead, at the piglin's feet and out of the
 * bot's own reach. Tossed from two and a half, the handful fell by the bot, which picked it back up two seconds later and
 * tossed it again, for three minutes.
 */
const TOSS_REACH = 4;

const admiring = (piglin: Entity, give: ItemName): boolean => piglin.equipment?.[OFF_HAND]?.name === give;

/** The adult creatures of `kind` within `range` of `at`, nearest first. */
function adults(bot: CompanionBot, kind: MobName, at: Entity['position'], range: number, skip: ReadonlySet<number>): Entity[] {
    return Object.values(bot.entities)
        .filter(entity => bricks.kindsOf(bot, entity).includes(kind) && !bricks.isYoung(bot, entity) && !skip.has(entity.id) && entity.position.distanceTo(at) <= range)
        .sort((a, b) => a.position.distanceTo(at) - b.position.distanceTo(at));
}

/**
 * Toss `give` among the adult creatures of `kind` around until `count` more of `get` is held or the gold is gone. None in
 * sight, or none of them taking it: `not_found`.
 */
export async function barter(bot: CompanionBot, kind: MobName, give: ItemName, get: ItemName, count: number): Promise<FailureCode | undefined> {
    const start = held(bot, get);
    const got = () => held(bot, get) - start;
    /** Those whose group let a handful lie, or that could not be walked to. */
    const shunned = new Set<number>();
    let tossed = 0;
    let lastToss = 0;
    let lastSeenAdmiring = 0;
    /** Whether a piglin was seen with the last handful: one gone with none seen went back into the bags, or to piglins out of sight. */
    let admired = true;
    let lastTarget: Entity | undefined;
    while (got() < count && !bot.interrupt_code) {
        if (lyingAround(bot, [get]).length > 0) {
            await gather(bot, get, count - got());
            continue;
        }
        const here = bot.entity.position;
        const group = adults(bot, kind, here, WATCHED, new Set());
        if (group.some(piglin => admiring(piglin, give))) {
            lastSeenAdmiring = Date.now();
            admired = true;
        }
        const lying = lyingAround(bot, [give], GROUP);
        // Gold still on the ground, or in a piglin's hand: what it throws back is on its way.
        if (lying.length > 0 || Date.now() - lastSeenAdmiring < 1000 || Date.now() - lastToss < SETTLE_MS) {
            if (lying.length > 0 && Date.now() - Math.max(lastToss, lastSeenAdmiring) > UNTAKEN_MS) {
                for (const piglin of group) shunned.add(piglin.id);
                await gather(bot, give, Number.MAX_SAFE_INTEGER);
                continue;
            }
            await bricks.wait(bot, 500);
            continue;
        }
        if (held(bot, give) === 0) break;
        if (!admired && lastTarget) for (const piglin of adults(bot, kind, lastTarget.position, GROUP, new Set())) shunned.add(piglin.id);
        const reachable = adults(bot, kind, here, HUNT_RANGE, shunned);
        const target = reachable.find(piglin => Math.abs(piglin.position.y - here.y) <= LEVEL) ?? reachable[0];
        if (!target) break;
        if (target.position.distanceTo(here) > TOSS_REACH + 1.5) {
            // On foot, as a player goes up to a piglin: one across rock or a drop is left for another, it is no barter.
            const walked = await walk(bot, { entity: target, within: TOSS_REACH }, bricks.LIGHT_FOOTED);
            if (!walked.ok || !bot.entities[target.id]) {
                shunned.add(target.id);
                continue;
            }
        }
        const around = adults(bot, kind, target.position, GROUP, shunned).length;
        const handful = Math.min(held(bot, give), HANDFUL, Math.max(1, around * 2));
        await bot.lookAt(target.position.offset(0, 0.3, 0), true);
        const thrown = await bricks.toss(bot, give, handful);
        if (!thrown.ok) break;
        tossed += handful;
        lastToss = Date.now();
        lastTarget = target;
        admired = false;
    }
    // What nobody took is the bot's still: picked back up, as a player would before walking off.
    const left = lyingAround(bot, [give], GROUP).length;
    if (left > 0 && !bot.interrupt_code) await gather(bot, give, Number.MAX_SAFE_INTEGER);
    skills.log(bot, `Tossed ${tossed} ${give} among the ${kind}s, got ${got()} ${get}.`);
    if (got() > 0 || bot.interrupt_code) return undefined;
    return 'not_found';
}

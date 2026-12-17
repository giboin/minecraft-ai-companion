import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { ItemName, MobName } from '../types.ts';
import { MENACES, menaceKind, menaceOf } from '../threats.ts';
import { fight } from './fight.ts';
import { takeFramed } from './frame.ts';
import { inTheDeep, lure } from './wade.ts';
import { type CompanionBot, goals, held, wait } from './shared.ts';

// ---- hunt ------------------------------------------------------------------------

export const HUNT_RANGE = 48;
/** How far an item frame is seen, and gone up to: an End ship floats high over the void, beside its city. */
const FRAME_SIGHT = 160;

const MAX_HUNT_FAILURES = 3;

/** Nearest adult animal among `mobs`, or undefined. Babies drop nothing and are left alone. */
/** How long a creature the bot could not get to stays out of its sight: the plan then goes elsewhere for its kind. */
const OUT_OF_REACH_MS = 2 * 60_000;
const outOfReach = new WeakMap<CompanionBot, Map<number, number>>();

/**
 * A creature the bot set out for and found no way to: for a while it is no longer one it sees, as a block is
 * (`markUnreachable`). Still seen, a bot up in a tree went after the same three cows twice a second, never moving, while
 * it starved: the hunt reported no failure, and the plan asked for it again.
 */
export function markOutOfReach(bot: CompanionBot, entity: Entity): void {
    let marked = outOfReach.get(bot);
    if (!marked) outOfReach.set(bot, (marked = new Map()));
    marked.set(entity.id, Date.now() + OUT_OF_REACH_MS);
}

const isOutOfReach = (bot: CompanionBot, entity: Entity): boolean => (outOfReach.get(bot)?.get(entity.id) ?? 0) > Date.now();

export function nearestMob(bot: CompanionBot, mobs: readonly MobName[], range: number, skip?: ReadonlySet<number>) {
    const here = bot.entity.position;
    let best: { entity: Entity; distance: number } | undefined;
    for (const entity of Object.values(bot.entities)) {
        if (!bricks.kindsOf(bot, entity).some(kind => mobs.includes(kind)) || skip?.has(entity.id) || isOutOfReach(bot, entity)) continue;
        if (bricks.isYoung(bot, entity)) continue; // the young drop nothing
        // What a herd breeds from is not prey: the hunt goes after others, or elsewhere.
        if (bricks.spared(bot, entity) !== null) continue;
        // Nor is a frame someone hung up for show.
        if (bricks.displayed(bot, entity) !== null) continue;
        const distance = entity.position.distanceTo(here);
        // A frame hangs still and shows from afar: the one on an End ship is a hundred blocks over the ground.
        const reach = bricks.FRAMES.includes(entity.name ?? '') ? Math.max(range, FRAME_SIGHT) : range;
        if (distance <= reach && (!best || distance < best.distance)) best = { entity, distance };
    }
    return best?.entity;
}

/** How close to get before attacking: the attack skill only tracks its target within 24 blocks. */
const HUNT_APPROACH = 3;
const APPROACH_TIMEOUT_MS = 30_000;

const isAlive = (bot: CompanionBot, entity: Entity) => bot.entities[entity.id] !== undefined;

/** Walk up to an animal, following it as it wanders. False when it could not be reached. */
async function approach(bot: CompanionBot, prey: Entity): Promise<boolean> {
    const started = Date.now();
    const giveUp = setInterval(() => {
        if (Date.now() - started > APPROACH_TIMEOUT_MS || !isAlive(bot, prey)) bot.pathfinder.stop();
    }, 1000);
    try {
        await skills.goToGoal(bot, new goals.GoalFollow(prey, HUNT_APPROACH));
    } catch {
        // Stopped, or no path: the distance check below decides.
    } finally {
        clearInterval(giveUp);
    }
    return isAlive(bot, prey) && prey.position.distanceTo(bot.entity.position) <= HUNT_APPROACH + 3;
}

/** Kill animals and pick up what they drop until `count` more of `item` are held, or none is left around. */
export async function hunt(bot: CompanionBot, mobs: readonly MobName[], item: ItemName, count: number): Promise<void> {
    const start = held(bot, item);
    const skipped = new Set<number>();
    let kills = 0;
    let failures = 0;
    while (held(bot, item) - start < count && !bot.interrupt_code && failures < MAX_HUNT_FAILURES) {
        const prey = nearestMob(bot, mobs, HUNT_RANGE, skipped);
        if (!prey) {
            skills.log(bot, `No ${mobs.join('/')} left nearby.`);
            break;
        }
        console.log(`[hunt] ${prey.name} at ${prey.position.floored()}, have ${held(bot, item) - start}/${count}`);
        let killed = false;
        try {
            // A monster (a blaze, an enderman) is fought as the bot defends itself: shot from afar, struck with the shield up.
            // What keeps to the water is drawn up to the shallows, not dived after (wade.ts): it did not come, it is let be a while.
            const kind = menaceKind(bricks.kindsOf(bot, prey));
            if (menaceOf(kind).waterbound && inTheDeep(bot, prey) && !(await lure(bot, prey))) {
                if (!bot.interrupt_code) markOutOfReach(bot, prey);
            } else if (Object.hasOwn(MENACES, prey.name ?? '')) {
                await fight(bot, HUNT_RANGE, entity => entity.id === prey.id, { loot: true });
                killed = !isAlive(bot, prey);
                // Neither shot nor struck: out of reach for a while, or the plan sends the hunt back to it at once.
                if (!killed && !bot.interrupt_code) markOutOfReach(bot, prey);
            } else if (bricks.FRAMES.includes(prey.name ?? '')) {
                // A frame is climbed to, struck and emptied (frame.ts): what it held is taken, the frame left.
                killed = await takeFramed(bot, prey);
                if (!killed && !bot.interrupt_code) markOutOfReach(bot, prey);
            } else if (await approach(bot, prey)) {
                // Kills the animal, then walks over its drops.
                await skills.attackEntity(bot, prey, true);
                killed = !isAlive(bot, prey);
            } else if (!bot.interrupt_code && isAlive(bot, prey)) {
                markOutOfReach(bot, prey);
            }
        } catch (err) {
            console.log(`[hunt] failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (bot.interrupt_code) break;
        if (killed) {
            kills++;
            failures = 0;
        } else {
            // Out of reach or it got away: try another one, and never spin on the same animal.
            skipped.add(prey.id);
            failures++;
        }
        await wait(250);
    }
    skills.log(bot, `Killed ${kills} creature(s), collected ${held(bot, item) - start} ${item}.`);
}

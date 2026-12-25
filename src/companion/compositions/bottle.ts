import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName } from '../types.ts';
import { cloudMargin, fillingAtClouds } from './breath.ts';
import { LOW, reachIsland } from './dragon.ts';
import { eatIfHurt } from './hand.ts';
import { type CompanionBot, bossHealth, metadataOf, wait } from './shared.ts';

// The dragon's breath, bottled as players bottle it: the dragon strafes whoever stands on its island and its fireballs burst into
// purple clouds on the ground, which linger half a minute and grow. A glass bottle used within two blocks of one fills with
// breath and takes half a block off its radius. The bot stands just outside the cloud (inside, the breath hurts through any
// armor), fills a bottle at a time, and steps in as the cloud shrinks. The breath on the fountain, under the head of the perched
// dragon, is left alone: its head and its next breath are there. Dodging a fireball or a charge is the reflex's (breath.ts).

const DRAGON = 'ender_dragon';
const CLOUD = 'area_effect_cloud';
/** The fountain is in the middle of the End. */
const FOUNTAIN = { x: 0, z: 0 } as const;
/** How far round the bot a cloud is walked to: the strafes leave them where the bot stood a moment before. */
const CLOUD_RANGE = 40;
/** A cloud smaller than this is gone after one bottle more: not worth the walk. */
const LEAST_RADIUS = 1;
/** How far beyond its radius the bot stands to fill: out of the breath, well within the two blocks the game fills from. */
const STAND_BEYOND = 1.2;
/** The game fills a bottle from a cloud whose box comes within two blocks of the player's box (three tenths of a block wide). */
const FILL_REACH = 2.2;
/** A cloud the bot came near this close to the perched dragon is its breath on the fountain: left alone. */
const PERCH_BREATH = 14;
/** Where the bot waits for the dragon's strafe: in the open, out of the bowl and short of the pillars. */
const WAIT_FROM = { least: 18, most: 34, at: 26 } as const;
/** Bottles used on a cloud that gave nothing before it is left: it drifted, or it is no breath. */
const MISSES = 3;
/** Under this health something is eaten first: the breath takes some six points through any armor. */
const EAT_BELOW = 14;
/** How long the bot waits with no cloud before it gives up: the dragon chases another player, or keeps to its pillars. */
const IDLE_MS = 5 * 60_000;
const TICK_MS = 250;

const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const held = (bot: CompanionBot, item: string) => bot.inventory.items().filter(stack => stack.name === item).reduce((sum, stack) => sum + stack.count, 0);
const dragonOf = (bot: CompanionBot): Entity | undefined => Object.values(bot.entities).find(entity => entity.name === DRAGON);
const radiusOf = (bot: CompanionBot, cloud: Entity) => metadataOf(bot, cloud, 'radius') ?? 3;

/** The clouds of breath worth a walk, nearest first: on the ground near the bot's level, not the perched dragon's own. */
export function cloudsNear(bot: CompanionBot, skip: ReadonlySet<number>): Entity[] {
    const here = bot.entity.position;
    const dragon = dragonOf(bot);
    const phase = dragon ? metadataOf(bot, dragon, 'phase') : undefined;
    const perched = dragon !== undefined && phase !== undefined && LOW.has(phase);
    return Object.values(bot.entities)
        .filter(entity => entity.name === CLOUD && !skip.has(entity.id) && radiusOf(bot, entity) >= LEAST_RADIUS)
        .filter(entity => flat(entity.position, here) <= CLOUD_RANGE && Math.abs(entity.position.y - here.y) < 6)
        .filter(entity => !(perched && flat(entity.position, dragon.position) < PERCH_BREATH))
        .sort((a, b) => flat(a.position, here) - flat(b.position, here));
}

/** Whether a bottle used where the bot stands fills from the cloud: within the game's reach, out of the breath itself. */
export function atEdge(bot: CompanionBot, cloud: Entity): boolean {
    const here = bot.entity.position;
    const radius = radiusOf(bot, cloud);
    const dx = Math.abs(here.x - cloud.position.x);
    const dz = Math.abs(here.z - cloud.position.z);
    return Math.max(dx, dz) < radius + FILL_REACH && flat(here, cloud.position) >= radius + cloudMargin(bot) && Math.abs(here.y - cloud.position.y) < 2.5;
}

/** To the edge of the cloud, on the bot's side of it. */
async function toEdge(bot: CompanionBot, cloud: Entity): Promise<void> {
    const here = bot.entity.position;
    const away = flat(here, cloud.position) || 1;
    const out = radiusOf(bot, cloud) + STAND_BEYOND;
    const column = { x: Math.round(cloud.position.x + ((here.x - cloud.position.x) / away) * out), z: Math.round(cloud.position.z + ((here.z - cloud.position.z) / away) * out) };
    const went = await bricks.goTo(bot, { column, within: 1 }, bricks.LIGHT_FOOTED);
    if (!went.ok) console.log(`[bottle] to the edge of a cloud ${Math.round(away)} blocks off: ${went.why} ${went.detail ?? ''}`);
}

/** Out in the open where the dragon strafes, when the bot is in its bowl or out by the pillars. */
async function toWaitingGround(bot: CompanionBot): Promise<void> {
    const here = bot.entity.position;
    const away = flat(here, FOUNTAIN);
    if (away >= WAIT_FROM.least && away <= WAIT_FROM.most) return;
    const scale = WAIT_FROM.at / (away || 1);
    const column = away < 0.5 ? { x: WAIT_FROM.at, z: 0 } : { x: Math.round(here.x * scale), z: Math.round(here.z * scale) };
    await bricks.goTo(bot, { column, within: 3 }, bricks.LIGHT_FOOTED);
}

/**
 * Fill `count` more glass bottles with the dragon's breath, in the End while it lives. Resolves to nothing once they are filled,
 * or why not: `not_found` when the dragon is dead (its breath with it), `missing_blocks` when the bottles ran out, `idle` when no
 * cloud came for a long while.
 */
export async function bottleBreath(bot: CompanionBot, item: ItemName, count: number, bottle = 'glass_bottle'): Promise<FailureCode | undefined> {
    if (!(await reachIsland(bot))) return bot.interrupt_code ? undefined : 'unreachable';
    const target = held(bot, item) + count;
    const missed = new Map<number, number>();
    const skip = new Set<number>();
    let lastCloud = Date.now();
    fillingAtClouds(bot, true);
    try {
        while (held(bot, item) < target && !bot.interrupt_code) {
            if (held(bot, bottle) === 0) {
                skills.log(bot, `No ${bottle} left: ${held(bot, item)} ${item} carried.`);
                return 'missing_blocks';
            }
            if (!dragonOf(bot) && bossHealth(bot, DRAGON, 200) === undefined) {
                skills.log(bot, 'No dragon here: it is dead, and its breath only comes while it lives.');
                return 'not_found';
            }
            if (bot.health < EAT_BELOW) await eatIfHurt(bot, EAT_BELOW);
            const cloud = cloudsNear(bot, skip)[0];
            if (!cloud) {
                if (Date.now() - lastCloud > IDLE_MS) {
                    skills.log(bot, `No cloud of breath came for ${IDLE_MS / 60_000} minutes: the dragon is busy elsewhere. ${held(bot, item)} ${item} carried.`);
                    return 'idle';
                }
                await toWaitingGround(bot);
                await wait(TICK_MS);
                continue;
            }
            lastCloud = Date.now();
            if (!atEdge(bot, cloud)) {
                await toEdge(bot, cloud);
                // Taken away by the reflex, or short of the edge: looked at again from where the bot is.
                if (!atEdge(bot, cloud)) {
                    await wait(TICK_MS);
                    continue;
                }
            }
            const before = held(bot, item);
            const hand = await bricks.hold(bot, bottle);
            if (!hand.ok) return 'missing_blocks';
            // Eyes on the ground: an enderman met eye to eye across the island turns on the bot.
            await bot.look(bot.entity.yaw, -Math.PI / 2 + 0.05, true);
            await bricks.useItem(bot, 'press', 100);
            await wait(TICK_MS);
            if (held(bot, item) > before) {
                missed.delete(cloud.id);
                continue;
            }
            const misses = (missed.get(cloud.id) ?? 0) + 1;
            missed.set(cloud.id, misses);
            if (misses >= MISSES) {
                console.log(`[bottle] a cloud gave nothing to ${misses} bottles: left`);
                skip.add(cloud.id);
            }
        }
        if (bot.interrupt_code) return undefined;
        skills.log(bot, `${held(bot, item)} ${item} carried.`);
        return undefined;
    } finally {
        fillingAtClouds(bot, false);
    }
}

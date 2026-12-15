// Going to bed, as a player does when the others do: the night only passes once every player in the world is asleep, so a
// companion that stays up keeps everyone else awake. A free bed nearby is lain in; none, a bed carried is put down near whoever
// is asleep and lain in. Lying in one sets the bot's spawn there, by day too, as the game does for anyone who clicks a bed.
// Whether to go is the engine's decision; how is here.
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { Facing } from '../room.ts';
import type { FailureCode } from '../types.ts';
import { type CompanionBot, dimensionOf, isLiquid, metadataOf, wait } from './shared.ts';

/** A free bed this close is gone to before a carried one is put down: a few steps across a base. */
const NEAR_BED = 24;
/** And one this far, when none is carried: a walk across a village. */
const FAR_BED = 64;
/** How far from whoever is asleep a carried bed may go. */
const BED_SPOT_RANGE = 5;
/** The pose the game gives a player lying in a bed. */
const SLEEPING_POSE = 2;
/** How often the bot looks around while in bed. */
const IN_BED_TICK_MS = 500;
/** Up this long while the bot lies alone (the one it went to bed with got up): the night will not pass, it gets up too. */
const ALONE_MS = 2000;
/** Beds tried at most, one refusing (obstructed, too far after all) after another. */
const MAX_BEDS = 4;

const SIDES: readonly (readonly [Facing, Vec3])[] = [
    ['north', new Vec3(0, 0, -1)],
    ['south', new Vec3(0, 0, 1)],
    ['east', new Vec3(1, 0, 0)],
    ['west', new Vec3(-1, 0, 0)],
];

/** The players in sight lying in a bed, the bot left out. */
export function sleepers(bot: CompanionBot): string[] {
    return Object.values(bot.players)
        .filter(player => player.username !== bot.username && player.entity && metadataOf(bot, player.entity, 'pose') === SLEEPING_POSE)
        .map(player => player.username);
}

/** Whether the night, or a thunderstorm, lets one sleep: the same hours mineflayer and the game go by. */
export function sleepTime(bot: CompanionBot): boolean {
    const time = bot.time.timeOfDay;
    return (bot.isRaining && bot.thunderState > 0) || (time >= 12541 && time <= 23458);
}

const isBed = (name: string | undefined): boolean => name !== undefined && name.endsWith('_bed');

/** A bed nobody lies in, by its head: the half a click lies down in, whichever half is clicked. */
function freeBeds(bot: CompanionBot, range: number): Vec3[] {
    const ids = bot.registry.blocksArray.filter(block => isBed(block.name)).map(block => block.id);
    const found = bot.findBlocks({ matching: ids, maxDistance: range, count: 64 });
    return found.filter(at => {
        const properties = bot.blockAt(at)?.getProperties?.() as { part?: string; occupied?: boolean } | undefined;
        return properties?.part === 'head' && properties.occupied !== true;
    });
}

/** A cell the body goes through and a bed may go into: nothing solid, no liquid. */
function open(bot: CompanionBot, at: Vec3): boolean {
    const block = bot.blockAt(at);
    return block !== null && block.boundingBox === 'empty' && !isLiquid(block) && !isBed(block.name);
}

const solid = (bot: CompanionBot, at: Vec3): boolean => bot.blockAt(at)?.boundingBox === 'block';

/**
 * Where a carried bed goes near `anchor`: its foot and its head on the ground, with room over both to lie down, and a cell
 * behind the foot to stand in and put it down from, looking the way the head goes. The nearest such spot to the anchor.
 */
export function bedSpot(bot: CompanionBot, anchor: Vec3): { stand: Vec3; foot: Vec3; facing: Facing } | null {
    const base = anchor.floored();
    let best: { stand: Vec3; foot: Vec3; facing: Facing; away: number } | null = null;
    for (let dx = -BED_SPOT_RANGE; dx <= BED_SPOT_RANGE; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
            for (let dz = -BED_SPOT_RANGE; dz <= BED_SPOT_RANGE; dz++) {
                const stand = base.offset(dx, dy, dz);
                if (!open(bot, stand) || !open(bot, stand.offset(0, 1, 0)) || !solid(bot, stand.offset(0, -1, 0))) continue;
                for (const [facing, step] of SIDES) {
                    const foot = stand.plus(step);
                    const head = foot.plus(step);
                    const fits = [foot, head].every(cell => open(bot, cell) && open(bot, cell.offset(0, 1, 0)) && solid(bot, cell.offset(0, -1, 0)));
                    if (!fits) continue;
                    const away = foot.distanceTo(base);
                    // Not on the spot of whoever is asleep: the bed would go into them.
                    if (away < 1) continue;
                    if (!best || away < best.away) best = { stand, foot, facing, away };
                }
            }
        }
    }
    return best ? { stand: best.stand, foot: best.foot, facing: best.facing } : null;
}

/** Put a carried bed down near `anchor`; the head of the bed put down, null when it could not be. */
async function putBedDown(bot: CompanionBot, anchor: Vec3): Promise<Vec3 | null> {
    const item = bot.inventory.items().find(stack => isBed(stack.name))?.name;
    if (!item) return null;
    const spot = bedSpot(bot, anchor);
    if (!spot) {
        skills.log(bot, 'No flat spot with room for a bed around here.');
        return null;
    }
    const walked = await bricks.goTo(bot, { cell: spot.stand, within: 0 });
    if (!walked.ok) {
        skills.log(bot, `Could not get to where the bed goes: ${walked.why} ${walked.detail}`);
        return null;
    }
    const put = await bricks.placeBlock(bot, item, spot.foot, spot.facing);
    if (!put.ok) {
        skills.log(bot, `Could not put the ${item} down: ${put.why} ${put.detail}`);
        return null;
    }
    const step = SIDES.find(([facing]) => facing === spot.facing)![1];
    return spot.foot.plus(step);
}

/**
 * Lie in the bed whose head is at `head`, walking to it first. The refusal of the game when there is one, null once
 * asleep, or once the spawn is set by day.
 */
async function lieIn(bot: CompanionBot, head: Vec3): Promise<string | null> {
    const walked = await bricks.goTo(bot, { cell: { x: head.x, y: head.y, z: head.z }, within: 2 });
    if (!walked.ok) return `could not get to the bed: ${walked.why} ${walked.detail}`;
    const bed = bot.blockAt(head);
    if (!bed || !isBed(bed.name)) return 'the bed is gone';
    if (!sleepTime(bot)) {
        // By day the game sets the spawn and says one only sleeps at night: the click is all there is to it.
        const clicked = await bricks.activateBlock(bot, head);
        return clicked.ok ? null : `${clicked.why} ${clicked.detail}`;
    }
    try {
        await bot.sleep(bed);
        return null;
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}

/**
 * Go to bed: a free bed near, else one carried put down near `beside` (a player asleep) or the bot, else a free bed further.
 * Once in it, the bot stays until the game wakes it (morning) or, gone to bed with `beside`, until nobody it sees is asleep:
 * alone in bed the night does not pass. By day, the bed is only clicked: the spawn is set there.
 */
export async function goToBed(bot: CompanionBot, beside: string | null): Promise<FailureCode | undefined> {
    if (dimensionOf(bot) !== 'overworld') {
        skills.log(bot, 'There is no sleeping outside the overworld: a bed blows up there.');
        return 'refused';
    }
    if (bot.isSleeping) return waitInBed(bot, beside);
    const sleeper = beside ? bot.players[beside]?.entity : undefined;
    const anchor = sleeper?.position ?? bot.entity.position;
    const byDistance = (beds: Vec3[]) => beds.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position));
    const tried = new Set<string>();
    let refusal = '';
    for (let attempt = 0; attempt < MAX_BEDS && !bot.interrupt_code; attempt++) {
        const untried = (beds: Vec3[]) => beds.filter(at => !tried.has(at.toString()));
        let head: Vec3 | null = byDistance(untried(freeBeds(bot, NEAR_BED)))[0] ?? null;
        if (!head) head = await putBedDown(bot, anchor);
        if (!head && !bot.interrupt_code) head = byDistance(untried(freeBeds(bot, FAR_BED)))[0] ?? null;
        if (!head) break;
        tried.add(head.toString());
        const refused = await lieIn(bot, head);
        if (refused === null) {
            if (!bot.isSleeping) {
                skills.log(bot, `It is day: no sleeping, but my spawn is set at the bed at ${head.toString()}.`);
                return undefined;
            }
            return waitInBed(bot, beside);
        }
        refusal = refused;
        skills.log(bot, `The bed at ${head.toString()} would not do: ${refused}.`);
        // Monsters near are near every bed around: no use trying the others.
        if (/monsters/.test(refused)) return 'unsafe';
    }
    if (bot.interrupt_code) return undefined;
    if (tried.size === 0) {
        skills.log(bot, 'No free bed around, and none carried.');
        return 'not_found';
    }
    skills.log(bot, `No bed I could lie in${refusal ? `: ${refusal}` : ''}.`);
    return 'refused';
}

/** How near the End portal its bed is: AltoClef's eight blocks, the room of a stronghold's portal. */
const SPAWN_BY = 8;

/**
 * Set the spawn by `anchor` (the End portal, before the way in): a free bed within eight blocks of it, else the one carried put
 * down beside it, clicked, and got out of at once if it was night. Whether the spawn is set there; nothing is gone without.
 */
export async function spawnBy(bot: CompanionBot, anchor: Vec3): Promise<boolean> {
    if (dimensionOf(bot) !== 'overworld') return false;
    const near = freeBeds(bot, NEAR_BED).filter(at => at.distanceTo(anchor) <= SPAWN_BY);
    const head = near.sort((a, b) => a.distanceTo(anchor) - b.distanceTo(anchor))[0] ?? (await putBedDown(bot, anchor));
    if (!head || head.distanceTo(anchor) > SPAWN_BY + 1) return false;
    const refused = await lieIn(bot, head);
    if (bot.isSleeping) {
        try {
            await bot.wake();
        } catch {
            // Woken by the game first.
        }
    }
    if (refused !== null) {
        skills.log(bot, `Could not set my spawn by the portal: ${refused}.`);
        return false;
    }
    skills.log(bot, `My spawn is set at the bed at ${head.toString()}, by the portal.`);
    return true;
}

/** In bed until the morning, a stop, or (gone to bed with `beside`) until nobody in sight is asleep any more. */
async function waitInBed(bot: CompanionBot, beside: string | null): Promise<FailureCode | undefined> {
    skills.log(bot, 'In bed.');
    let alone = 0;
    while (bot.isSleeping && !bot.interrupt_code) {
        await wait(IN_BED_TICK_MS);
        alone = beside !== null && sleepers(bot).length === 0 ? alone + IN_BED_TICK_MS : 0;
        if (alone >= ALONE_MS) {
            skills.log(bot, 'Nobody else is asleep: getting up.');
            break;
        }
    }
    if (bot.isSleeping) {
        try {
            await bot.wake();
        } catch {
            // Woken meanwhile.
        }
    } else if (!bot.interrupt_code) skills.log(bot, 'Woke up.');
    return undefined;
}

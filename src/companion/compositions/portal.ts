import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { Vec3 } from 'vec3';
import { useOnBlock } from './hand.ts';
import { walk } from './sail.ts';
import { staircaseBottom, tunnel } from './tunnel.ts';
import { type CompanionBot, dimensionOf, held, wait } from './shared.ts';

// ---- cross ---------------------------------------------------------------------------

/** A player has to stand in a portal about four seconds before the game sends them through; the world on the other side loads after that. */
const PORTAL_WAIT_MS = 8000;
const TRIES = 2;
const CHUNKS_MS = 8000;
/** How far from a portal the bot stands off: out of it, whichever way the frame faces. */
const STEP_OFF = 3;

/** What sends whoever steps in to another world: the nether portal after four seconds, the End portal at once. */
const PORTALS: readonly string[] = ['nether_portal', 'end_portal'];
/** How long the bot keeps stepping towards the middle of an End portal it could not walk into: it lies over a hole. */
const STEP_IN_MS = 2000;

const inPortal = (bot: CompanionBot): boolean => [0, 1].some(up => PORTALS.includes(bot.blockAt(bot.entity.position.offset(0, up, 0))?.name ?? ''));

/**
 * Step into the cell from the edge, as a player does: the End portal lies flat over a hole, a cell the path-finder will
 * not stand in. The game sends the bot through as soon as it touches it.
 */
async function stepInto(bot: CompanionBot, cell: Position, from: string): Promise<void> {
    await bot.lookAt(new Vec3(cell.x + 0.5, cell.y, cell.z + 0.5), true);
    bot.setControlState('forward', true);
    bot.setControlState('jump', true);
    try {
        const started = Date.now();
        while (dimensionOf(bot) === from && Date.now() - started < STEP_IN_MS && !bot.interrupt_code) await wait(100);
    } finally {
        bot.setControlState('jump', false);
        bot.setControlState('forward', false);
    }
}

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
        const end = bot.blockAt(new Vec3(portal.x, portal.y, portal.z))?.name === 'end_portal';
        if (end && dimensionOf(bot) === from && !bot.interrupt_code && bot.entity.position.distanceTo(new Vec3(portal.x + 0.5, portal.y, portal.z + 0.5)) <= 4) await stepInto(bot, portal, from);
        if (!arrived.ok && dimensionOf(bot) === from && !bot.interrupt_code) {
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

// ---- the End portal -----------------------------------------------------------------

/** How far from the middle of an End portal its frames are: two blocks to a side, and one along it. */
const FRAME_REACH = 3;
/** Tries on one frame before it is given up: out of reach from every side the walk found. */
const TRIES_A_FRAME = 2;

/** Stretches of a staircase at most on the way down to a portal room. */
const MAX_STRETCHES = 16;
/** Close enough in height to a portal room for the walk to dig its way along: no lake left over it. */
const LEVEL_SLACK = 6;

/**
 * Get within reach of a frame deep underground. A walk first, digging as it goes; when it ends short and the frame lies
 * well below, a staircase heads down towards it, dug from dry ground (a portal room under a lake is no rare thing), and
 * the walk is tried again from its bottom.
 */
async function reach(bot: CompanionBot, frame: Position): Promise<boolean> {
    const level = () => bot.entity.position.y <= frame.y + LEVEL_SLACK;
    if ((await walk(bot, { cell: frame, within: 3 })).ok) return true;
    // Once the staircase is started, the walk waits for its bottom: tried from a landing high up, it takes the shortest way
    // it knows, back to the bottom of the lake, and the next stretch starts over from the shore.
    // A stretch that leaves the bot where it was has seen the frame from there (the walk's turn) or can go no further.
    for (let stretch = 0; stretch < MAX_STRETCHES && !bot.interrupt_code && !level(); stretch++) {
        const before = bot.entity.position.clone();
        if ((await tunnel(bot, ['end_portal_frame'], frame.y, frame)) === 'unreachable') return false;
        if (bot.entity.position.distanceTo(before) < 1) break;
    }
    if (bot.interrupt_code) return false;
    await stepAside(bot, frame);
    return (await walk(bot, { cell: frame, within: 3 })).ok;
}

/** How far to the side of a staircase the way back past it runs: a wall of one block left between the two. */
const ASIDE = 2;

/**
 * A staircase that went down away from the goal (away from a lake over it) leaves the goal behind: the walk there, digging
 * its way back and down, cut under the steps and took away the way up. First a few blocks to the side, the goal's side.
 */
async function stepAside(bot: CompanionBot, goal: Position): Promise<void> {
    const bottom = staircaseBottom(bot);
    if (!bottom) return;
    const here = bot.entity.position.floored();
    if (Math.abs(here.x - bottom.cell.x) + Math.abs(here.z - bottom.cell.z) > 1 || Math.abs(here.y - bottom.cell.y) > 1) return;
    const { forward } = bottom;
    const ahead = (goal.x - here.x) * forward.x + (goal.z - here.z) * forward.z;
    if (ahead > 0) return;
    const right = { x: -forward.z, z: forward.x };
    const side = (goal.x - here.x) * right.x + (goal.z - here.z) * right.z >= 0 ? right : { x: -right.x, z: -right.z };
    await walk(bot, { cell: { x: here.x + side.x * ASIDE, y: here.y, z: here.z + side.z * ASIDE }, within: 0 });
}

/** The frames of the End portal round this middle that have no eye yet, nearest the bot first. */
function emptyFrames(bot: CompanionBot, middle: Position): Vec3[] {
    const id = bot.registry.blocksByName.end_portal_frame?.id;
    if (id === undefined) return [];
    const centre = new Vec3(middle.x, middle.y, middle.z);
    return bot
        .findBlocks({ matching: id, point: centre, maxDistance: FRAME_REACH, count: 12 })
        .filter(at => String(bot.blockAt(at)?.getProperties().eye) !== 'true')
        .sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position));
}

/**
 * An eye of ender in each frame of the End portal round `middle` that has none, the nearest first: the walk to each is
 * that of any use of an item on a block. Done once every frame has one, or the eyes run out (the next plan says so).
 */
export async function fillFrame(bot: CompanionBot, middle: Position): Promise<FailureCode | undefined> {
    const tries = new Map<string, number>();
    for (;;) {
        if (bot.interrupt_code) return undefined;
        const next = emptyFrames(bot, middle).find(at => (tries.get(at.toString()) ?? 0) < TRIES_A_FRAME);
        if (!next) break;
        if (held(bot, 'ender_eye') === 0) {
            skills.log(bot, 'Out of eyes of ender.');
            return undefined;
        }
        tries.set(next.toString(), (tries.get(next.toString()) ?? 0) + 1);
        const at = { x: next.x, y: next.y, z: next.z };
        if (!(await reach(bot, at)) && bot.interrupt_code) return undefined;
        await useOnBlock(bot, 'ender_eye', { at });
    }
    const left = emptyFrames(bot, middle).length;
    if (left === 0) {
        skills.log(bot, 'Every frame has its eye: the End portal is open.');
        return undefined;
    }
    skills.log(bot, `Could not get to ${left} frame(s) of the End portal.`);
    return 'unreachable';
}

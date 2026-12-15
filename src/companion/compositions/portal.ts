import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { Vec3 } from 'vec3';
import { spawnBy } from './bed.ts';
import { useOnBlock } from './hand.ts';
import { walk } from './sail.ts';
import { tunnel } from './tunnel.ts';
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
/** How close to a block over the middle of an End portal a walk that digs and builds is enough: on its frame, beside its three-wide pool. */
const EDGE = 2;
/** The height of an End portal frame, which a step does not climb. */
const FRAME_HEIGHT = 0.8125;
/** How long the bot keeps stepping towards the middle of an End portal it could not walk into: it lies over a hole. */
const STEP_IN_MS = 2000;

const inPortal = (bot: CompanionBot): boolean => [0, 1].some(up => PORTALS.includes(bot.blockAt(bot.entity.position.offset(0, up, 0))?.name ?? ''));

/** The cell of the portal around `middle` nearest the bot that is open to the sky: one with a block over it is no way in. */
function openCell(bot: CompanionBot, middle: Position): Vec3 {
    const here = bot.entity.position;
    const cells: Vec3[] = [];
    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            const cell = new Vec3(middle.x + dx, middle.y, middle.z + dz);
            if (bot.blockAt(cell)?.name !== 'end_portal' || bot.blockAt(cell.offset(0, 1, 0))?.boundingBox === 'block') continue;
            cells.push(cell);
        }
    }
    const distance = (cell: Vec3) => Math.hypot(cell.x + 0.5 - here.x, cell.z + 0.5 - here.z);
    return cells.sort((a, b) => distance(a) - distance(b))[0] ?? new Vec3(middle.x, middle.y, middle.z);
}

/**
 * Step into the portal from its edge, as a player does: the End portal lies flat over a hole, a cell the path-finder will
 * not stand in. The game sends the bot through as soon as it touches it. A jump only climbs onto the frame: held once up
 * there, it carried the bot over the cell it was aimed at, onto the frame across and down into whatever was beyond.
 */
async function stepInto(bot: CompanionBot, middle: Position, from: string): Promise<void> {
    const cell = openCell(bot, middle);
    const target = new Vec3(cell.x + 0.5, cell.y, cell.z + 0.5);
    try {
        const started = Date.now();
        while (dimensionOf(bot) === from && Date.now() - started < STEP_IN_MS && !bot.interrupt_code) {
            const here = bot.entity.position;
            // Facing the cell, never stopping over it: let go there, the bot stood balanced on the frame's very edge, a hair
            // above the portal, which the game does not count as being in it.
            if (Math.hypot(target.x - here.x, target.z - here.z) > 0.3) await bot.look(Math.atan2(-(target.x - here.x), -(target.z - here.z)), 0, true);
            bot.setControlState('forward', true);
            bot.setControlState('jump', here.y < cell.y + FRAME_HEIGHT - 0.1);
            await wait(100);
        }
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
        let arrived = await bricks.permitted(bot, bricks.PORTAL, () => bricks.goTo(bot, { cell: portal, within: 0 }, bricks.LIGHT_FOOTED));
        const end = bot.blockAt(new Vec3(portal.x, portal.y, portal.z))?.name === 'end_portal';
        // Into the End, the spawn is set by its portal first, once: a death there comes back beside it.
        if (end && from === 'overworld' && attempt === 0 && !bot.interrupt_code) await spawnBy(bot, new Vec3(portal.x, portal.y, portal.z));
        // A portal room the way in is gone from (its floor dug away, a cave under it): up to its edge as a player gets there,
        // a block put down or dug out on the way, and the step in from there.
        // Aimed a block over it: within reach of the portal itself, the walk stood under it in the cave, where no jump gets in.
        if (!arrived.ok && end && dimensionOf(bot) === from && !bot.interrupt_code) arrived = await walk(bot, { cell: { ...portal, y: portal.y + 1 }, within: EDGE });
        // From its level or above: a jump from under it never gets in.
        const level = bot.entity.position.y >= portal.y - 0.5;
        if (end && level && dimensionOf(bot) === from && !bot.interrupt_code && bot.entity.position.distanceTo(new Vec3(portal.x + 0.5, portal.y, portal.z + 0.5)) <= 4) await stepInto(bot, portal, from);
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

/** Get within reach of a frame deep underground (see reachDeep). */
const reach = (bot: CompanionBot, frame: Position): Promise<boolean> => reachDeep(bot, frame, 3, ['end_portal_frame']);

/**
 * Get within `within` of a cell deep underground. A walk first, digging as it goes; when it ends short and the cell lies
 * well below, a staircase heads down towards it, dug from dry ground (a portal room under a lake is no rare thing), and
 * the walk is tried again from its bottom. Straight down, the walk dug the stairs of its own and then asked for the
 * block under the feet, which the rule `footing` refuses: seventy blocks over an open portal, the bot stood still.
 */
export async function reachDeep(bot: CompanionBot, frame: Position, within: number, sought: readonly string[] = []): Promise<boolean> {
    const level = () => bot.entity.position.y <= frame.y + LEVEL_SLACK;
    if ((await walk(bot, { cell: frame, within })).ok) return true;
    // Once the staircase is started, the walk waits for its bottom: tried from a landing high up, it takes the shortest way
    // it knows, back to the bottom of the lake, and the next stretch starts over from the shore.
    // A stretch that leaves the bot where it was has seen the frame from there (the walk's turn) or can go no further.
    for (let stretch = 0; stretch < MAX_STRETCHES && !bot.interrupt_code && !level(); stretch++) {
        const before = bot.entity.position.clone();
        if ((await tunnel(bot, sought, frame.y, frame)) === 'unreachable') return false;
        if (bot.entity.position.distanceTo(before) < 1) break;
    }
    // From the bottom, the way to the frame may lead back under the steps: the `way back` rule keeps the walk beside them.
    if (bot.interrupt_code) return false;
    return (await walk(bot, { cell: frame, within })).ok;
}

/** What the lava under a portal is covered with: the rubble a way down leaves in the bags. */
const FILLERS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'stone', 'deepslate', 'netherrack'];
/** How far under the frames the lava of a portal room is looked for. */
const POOL_DEPTH = 3;

/**
 * The lava under the middle of the frame, covered before the eyes go in. The frames stand on its rim: a silverfish's
 * blow sent a bot off them into it, two blocks down where there is no climbing out. The portal opens in the air at the
 * level of the frames, whatever lies under it.
 */
async function coverPool(bot: CompanionBot, middle: Position): Promise<void> {
    const lava = (at: Vec3) => bot.blockAt(at)?.name === 'lava';
    let top: Vec3[] = [];
    for (let down = 1; down <= POOL_DEPTH && top.length === 0; down++) {
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) top.push(new Vec3(middle.x + dx, middle.y - down, middle.z + dz));
        top = top.filter(lava);
    }
    // The cells against the rim first: each covered is one more to place the next against.
    const solidAround = (at: Vec3) => [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(0, -1, 0)].filter(way => bot.blockAt(at.plus(way))?.boundingBox === 'block').length;
    while (top.length > 0 && !bot.interrupt_code) {
        top.sort((a, b) => solidAround(b) - solidAround(a));
        const cell = top.shift()!;
        if (!lava(cell)) continue;
        const filler = FILLERS.find(item => held(bot, item) > 0);
        if (!filler) {
            skills.log(bot, 'Nothing to cover the lava under the portal with.');
            return;
        }
        const at = { x: cell.x, y: cell.y, z: cell.z };
        if (!(await walk(bot, { cell: at, within: 3 })).ok) continue;
        await bricks.placeBlock(bot, filler, at);
    }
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
    await coverPool(bot, middle);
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

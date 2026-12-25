import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, SummonShape } from '../types.ts';
import { type CompanionBot, wait } from './shared.ts';

// A creature called up out of blocks, as a player builds the wither: its shape put down on a clear spot near, the block that
// wakes it last, then a run out of the blast it wakes with. The spot is chosen on open ground, out of the way of whoever is
// about, its shape standing in the air and its foot on something solid. What makes the creature is the game's: the bot only
// puts the blocks down where the shape wants them.

/**
 * How far from the bot the foot of the shape is looked for, the nearest first: walked to as a player walks to the shore. Seven at
 * the most, a bot in a lake found no spot and the task was blocked.
 */
const NEAR = { least: 3, most: 16 } as const;
/** A spot this close to a player is taken only when there is no other: the blast as it wakes reaches far. */
const CLEAR_OF_PLAYERS = 8;
/**
 * How far the bot stands off while it wakes: the wither swells for ten seconds, then blows up as hard as a charged creeper and
 * then some (power seven), which hurts out to twice that.
 */
const STAND_OFF = 16;
/** How long the shape is given to turn into the creature once its last block is down. */
const WAKE_MS = 1500;
/** How long before a block that did not go down is tried again. */
const RETRY_MS = 400;
/** The cells the creature takes above its shape, kept clear too: the wither stands three blocks and a half. */
const HEADROOM = 2;

const open = (bot: CompanionBot, at: Vec3) => {
    const block = bot.blockAt(at);
    return block !== null && block.boundingBox === 'empty' && block.name !== 'water' && block.name !== 'lava';
};

/**
 * A creature stands in the cell (a cow of the herd the wither is woken among): the game puts no block down there. Its box, half its
 * width each side of its feet and its height up.
 */
const occupied = (bot: CompanionBot, at: Vec3) =>
    Object.values(bot.entities).some(entity => {
        if (entity.name === 'item' || entity.type === 'object' || entity.type === 'orb') return false;
        const half = (entity.width ?? 0.6) / 2;
        const { x, y, z } = entity.position;
        return x + half > at.x && x - half < at.x + 1 && z + half > at.z && z - half < at.z + 1 && y < at.y + 1 && y + (entity.height ?? 1.8) > at.y;
    });
/** How long a creature in a cell of the shape is waited for to walk off it. */
const IN_THE_WAY_MS = 5000;

/** The creature is there, where its shape was. */
const woke = (bot: CompanionBot, mob: string, foot: Vec3) => Object.values(bot.entities).some(entity => entity.name === mob && entity.position.distanceTo(foot) < 6);

/** Where a cell of the shape lies, its foot at `foot`, laid along x or along z. */
const cellAt = (foot: Vec3, alongX: boolean, along: number, up: number) => foot.offset(alongX ? along : 0, up, alongX ? 0 : along);

/** A foot from which the whole shape stands in the air, the foot itself on solid ground: the nearest, away from players. */
function spotFor(bot: CompanionBot, shape: SummonShape): { foot: Vec3; alongX: boolean } | null {
    const here = bot.entity.position.floored();
    const players = Object.values(bot.players)
        .map(player => player.entity)
        .filter(entity => entity !== undefined && entity !== bot.entity);
    const spots: { foot: Vec3; alongX: boolean; score: number }[] = [];
    const top = Math.max(...shape.cells.map(cell => cell.up)) + HEADROOM;
    for (let dx = -NEAR.most; dx <= NEAR.most; dx++) {
        for (let dz = -NEAR.most; dz <= NEAR.most; dz++) {
            const flat = Math.hypot(dx, dz);
            if (flat < NEAR.least || flat > NEAR.most) continue;
            // A few blocks up or down too: from a lake, the shore stands a block or two higher.
            for (const dy of [0, -1, 1, -2, 2, -3, 3]) {
                const foot = here.offset(dx, dy, dz);
                if (bot.blockAt(foot.offset(0, -1, 0))?.boundingBox !== 'block') continue;
                for (const alongX of [true, false]) {
                    const width = shape.cells.map(cell => cell.along);
                    const cells = [...shape.cells, ...shape.clear];
                    // Every cell of the shape, the cells kept clear and the room above the creature.
                    const room = cells.every(cell => open(bot, cellAt(foot, alongX, cell.along, cell.up)) && !occupied(bot, cellAt(foot, alongX, cell.along, cell.up)));
                    const above = width.every(along => [...Array(HEADROOM).keys()].every(i => open(bot, cellAt(foot, alongX, along, top - i))));
                    if (!room || !above) continue;
                    const nearest = Math.min(Infinity, ...players.map(player => player!.position.distanceTo(foot)));
                    spots.push({ foot, alongX, score: flat + (nearest < CLEAR_OF_PLAYERS ? 100 : 0) + Math.abs(dy) });
                }
            }
        }
    }
    return spots.sort((a, b) => a.score - b.score)[0] ?? null;
}

/** How far a block is put down from the eyes. */
const REACH = 4.2;

/** A cell in front of the shape (or behind it), two or three blocks off its middle, with ground under it and room for the body. */
function standingFor(bot: CompanionBot, foot: Vec3, alongX: boolean): Vec3 | null {
    for (const off of [2, -2, 3, -3]) {
        for (const dy of [0, 1, -1]) {
            const at = foot.offset(alongX ? 0 : off, dy, alongX ? off : 0);
            if (bot.blockAt(at.offset(0, -1, 0))?.boundingBox === 'block' && open(bot, at) && open(bot, at.offset(0, 1, 0))) return at;
        }
    }
    return null;
}

/**
 * Build `mob` out of the blocks of its shape near the bot, the waking block last, and stand back while it wakes. Undefined once
 * it is there; a failure code when there is no spot for it, a block is not carried or will not go down.
 */
export async function summon(bot: CompanionBot, mob: string, shape: SummonShape): Promise<FailureCode | undefined> {
    const spot = spotFor(bot, shape);
    if (!spot) {
        skills.log(bot, `No clear spot around to build the ${mob}: it needs open air three blocks wide and five high.`);
        return 'unreachable';
    }
    const { foot, alongX } = spot;
    console.log(`[summon] ${mob} at ${foot}, along ${alongX ? 'x' : 'z'}`);
    // Stood in front of it, out of its cells, where every one is within reach: a bot that walked up to each cell stood in an arm.
    const stand = standingFor(bot, foot, alongX);
    if (stand) await bricks.goTo(bot, { cell: { x: stand.x, y: stand.y, z: stand.z }, within: 0 }, bricks.LIGHT_FOOTED);
    // In the order of the table: each cell rests on one put down before it, and the last one wakes it.
    for (const cell of shape.cells) {
        if (bot.interrupt_code) return undefined;
        const at = cellAt(foot, alongX, cell.along, cell.up);
        const item = cell.blocks.find(block => bot.inventory.items().some(stack => stack.name === block));
        if (!item) {
            skills.log(bot, `I have no ${cell.blocks[0]} left to build the ${mob}.`);
            return 'missing_blocks';
        }
        // What it rests on: the cell under it, or for an arm the middle beside it.
        const under = at.offset(0, -1, 0);
        const hold = cell.up > 0 && open(bot, under) ? cellAt(foot, alongX, 0, cell.up) : under;
        // From where it stands, unless that is out of reach (no spot in front was to be had).
        if (bot.entity.position.offset(0, 1.62, 0).distanceTo(at.offset(0.5, 0.5, 0.5)) > REACH) {
            const walked = await bricks.goTo(bot, { cell: { x: at.x, y: at.y, z: at.z }, within: 3 }, bricks.LIGHT_FOOTED);
            if (!walked.ok && !bot.interrupt_code) console.log(`[summon] could not walk to ${at}: ${walked.why}`);
        }
        const put = () => bricks.placeBlock(bot, item, { x: at.x, y: at.y, z: at.z }, undefined, { x: hold.x, y: hold.y, z: hold.z });
        // Put against a block put down a moment before, the click can come before the game holds it: once more, a moment later.
        let placed = await put();
        if (!placed.ok && !bot.interrupt_code) placed = await wait(RETRY_MS).then(put);
        // A creature walked into the cell (one of the herd about): waited for to walk off it, as a player waits for a cow.
        for (const until = Date.now() + IN_THE_WAY_MS; !placed.ok && !bot.interrupt_code && occupied(bot, at) && Date.now() < until; ) {
            await wait(RETRY_MS);
            if (!occupied(bot, at)) placed = await put();
        }
        // The waking block is gone as soon as it is down: the shape is the creature now, and the cell is empty again.
        if (!placed.ok && woke(bot, mob, foot)) break;
        if (!placed.ok) {
            skills.log(bot, `Could not put the ${item} of the ${mob} down: ${placed.why} ${placed.detail ?? ''}`);
            return 'unreachable';
        }
    }
    // Out of the blast it wakes with, at once: it swells for ten seconds before it goes off.
    const until = Date.now() + WAKE_MS;
    while (!woke(bot, mob, foot) && Date.now() < until) await wait(100);
    const woken = woke(bot, mob, foot);
    if (!woken) skills.log(bot, `The ${mob} did not wake: the blocks are not in its shape.`);
    await bricks.goTo(bot, { awayFrom: { x: foot.x, y: foot.y, z: foot.z }, distance: STAND_OFF }, bricks.LIGHT_FOOTED);
    skills.log(bot, woken ? `The ${mob} is waking: I stood back from its blast.` : `I built the ${mob}, it did not wake.`);
    return woken ? undefined : 'refused';
}

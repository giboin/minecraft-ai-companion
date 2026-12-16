import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { stockBlocks } from './gateway.ts';
import { climbDown, climbTo, scaffoldCarried } from './pillar.ts';
import { bridgeTo } from './skyway.ts';
import { type CompanionBot, wait } from './shared.ts';

// What hangs in an item frame high up, taken as a player takes the elytra of an End ship: the ship floats a hundred blocks over
// the void beside its city, and the path-finder does not tower that high in one search (six minutes of it, and not a block up).
// So the bot builds a column from the ground nearest under the frame up to its height, walks or bridges across to it, strikes it
// (what it holds drops, a second blow takes the frame down too) and picks the drop up, then goes back to its column and down it.

/** Within this of the frame, it is struck from where the bot stands. */
const STRIKE_REACH = 3.5;
/** Columns of ground looked at round the frame, this far across, every few blocks. */
const FOOT_ACROSS = 40;
const FOOT_STEP = 2;
/** The ground is looked for this far under the frame. */
const FOOT_BELOW = 140;
/** What is solid this close under the frame is its ship (or the city's tower), not ground to build up from. */
const NOT_GROUND = 20;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]] as const;
/** Blocks spared beyond those the column and the bridge take: a step aside, one that did not go down. */
const SPARE = 16;
/** Blows at the frame: one drops what it holds; more do not help. */
const BLOWS = 3;
/** Under this many blocks of height to climb, the path-finder's own tower does: no column of the bot's. */
const LOW = 6;

const solid = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'block';
const clear = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'empty';

/** The ground nearest under the frame (across), a column clear of everything from it up to the frame's height: its foot. */
function footUnder(bot: CompanionBot, frame: Vec3): Vec3 | null {
    let best: { foot: Vec3; far: number } | null = null;
    for (let dx = -FOOT_ACROSS; dx <= FOOT_ACROSS; dx += FOOT_STEP) {
        for (let dz = -FOOT_ACROSS; dz <= FOOT_ACROSS; dz += FOOT_STEP) {
            const far = Math.hypot(dx, dz);
            if (far > FOOT_ACROSS || (best && far >= best.far)) continue;
            const x = Math.floor(frame.x) + dx;
            const z = Math.floor(frame.z) + dz;
            let foot: Vec3 | null = null;
            for (let y = Math.floor(frame.y); y > frame.y - FOOT_BELOW; y--) {
                const at = new Vec3(x, y, z);
                if (bot.blockAt(at) === null) break;
                if (solid(bot, at)) {
                    // Something close under the frame is the ship itself, or the city: not the ground a column stands on.
                    foot = y < frame.y - NOT_GROUND ? at.offset(0, 1, 0) : null;
                    break;
                }
            }
            // Ground a few blocks wide, the island's own: a column on the end of a bridge over the void is walked to along it, and
            // a bot fell off one on its way.
            const wide = foot !== null && SIDES.every(([sx, sz]) => solid(bot, foot.offset(sx, -1, sz)));
            if (foot && wide && clear(bot, foot) && clear(bot, foot.offset(0, 1, 0))) best = { foot, far };
        }
    }
    return best?.foot ?? null;
}

const blocksCarried = (bot: CompanionBot) => scaffoldCarried(bot);

/**
 * Take what the frame holds: up to it, a blow, the drop picked up, and back down. True when the frame is empty or gone at the end.
 */
export async function takeFramed(bot: CompanionBot, frame: Entity): Promise<boolean> {
    const at = frame.position;
    const here = bot.entity.position;
    const up = Math.ceil(at.y - here.y);
    let column: Vec3 | null = null;
    if (up > LOW && here.distanceTo(at) > STRIKE_REACH) {
        const foot = footUnder(bot, at);
        if (!foot) {
            skills.log(bot, `No ground under the ${frame.name} at ${at.floored()} to build a column from.`);
            return false;
        }
        // The column, and the way across from its top: dug out of the ground first when too few are carried.
        const wanted = Math.ceil(at.y - foot.y) + Math.ceil(Math.hypot(at.x - foot.x, at.z - foot.z)) + SPARE;
        await stockBlocks(bot, wanted);
        if (blocksCarried(bot) < wanted) {
            skills.log(bot, `The ${frame.name} is ${Math.ceil(at.y - foot.y)} blocks up: the way there takes some ${wanted} blocks, and I have ${blocksCarried(bot)}.`);
            return false;
        }
        const top = new Vec3(foot.x, Math.floor(at.y), foot.z);
        if (!(await climbTo(bot, top, foot.y))) {
            skills.log(bot, `Could not build my way up to ${top}.`);
            return false;
        }
        column = top;
    }
    // Across to it, bridging where the void is: crouched, from the column's top; on the ground, the path-finder's way.
    if (bot.entities[frame.id] && bot.entity.position.distanceTo(at) > STRIKE_REACH) {
        if (column) await bridgeTo(bot, at, STRIKE_REACH);
        else await bricks.goTo(bot, { entity: frame, within: 2 }, bricks.DETERMINED);
    }
    let struck = false;
    for (let blow = 0; blow < BLOWS && bot.entities[frame.id] && bricks.framedIn(bot, frame) !== undefined && !bot.interrupt_code; blow++) {
        if (bot.entity.position.distanceTo(at) > STRIKE_REACH + 1) break;
        await bot.lookAt(at, true);
        struck = (await bricks.attack(bot, frame)).ok || struck;
        await wait(400);
    }
    const emptied = !bot.entities[frame.id] || bricks.framedIn(bot, frame) === undefined;
    // What fell lies on the deck below the frame.
    if (emptied) await bricks.pickUp(bot, 6);
    // Back to the column and down it: a jump off would be a hundred blocks.
    if (column) {
        // The same bridge, the other way round: the last axis first.
        await bridgeTo(bot, new Vec3(bot.entity.position.x, column.y, column.z + 0.5), 1);
        await bridgeTo(bot, column.offset(0.5, 0, 0.5), 1);
        for (let stretch = 0; stretch < 3 && !bot.interrupt_code; stretch++) {
            const before = bot.entity.position.y;
            await climbDown(bot);
            if (bot.entity.position.y >= before - 1) break;
        }
    }
    if (!struck && !emptied) skills.log(bot, `Could not strike the ${frame.name} at ${at.floored()}.`);
    return emptied;
}

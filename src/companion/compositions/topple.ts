import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode } from '../types.ts';
import { walk } from './sail.ts';
import { type CompanionBot, dimensionOf, held, wait } from './shared.ts';

// A block that is not mined but brought down, as players get the dragon egg: struck or broken, it teleports away. It falls
// as sand does, and a falling block that lands in the cell of a torch breaks into an item. So the torch goes into the cell
// under the block it rests on, that block is dug out, and the egg falls onto the torch. On the bedrock of the exit portal
// nothing under it can be dug: a click makes it teleport, onto the ground of the island around.

/** How far around the bot the block is looked for: a teleport takes it up to fifteen blocks away. */
const RANGE = 32;
/** Teleports and falls tried before it is given up. */
const TRIES = 6;
/** How long a teleport or a fall takes to show. */
const SETTLE_MS = 1500;
/** What cannot be dug out from under it, or not in the time of a gesture. */
const UNDIGGABLE = /^(bedrock|obsidian|crying_obsidian|end_portal|end_gateway|barrier)$/;

const solid = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'block';

function findBlock(bot: CompanionBot, block: string): Vec3 | null {
    const id = bot.registry.blocksByName[block]?.id;
    if (id === undefined) return null;
    return bot.findBlock({ matching: id, maxDistance: RANGE })?.position ?? null;
}

/** Within reach of a cell: on foot first, digging and building only when the way asks for it. */
async function near(bot: CompanionBot, cell: Vec3): Promise<boolean> {
    const to = { cell: { x: cell.x, y: cell.y, z: cell.z }, within: 3 };
    // The cell is in the world the walk started in: carried out of it, there is nothing to walk to.
    const world = dimensionOf(bot);
    const onFoot = await walk(bot, to, bricks.LIGHT_FOOTED);
    return onFoot.ok || (!bot.interrupt_code && dimensionOf(bot) === world && (await walk(bot, to)).ok);
}

/** The block teleported off what holds it, by a click. */
async function teleport(bot: CompanionBot, at: Vec3): Promise<boolean> {
    if (!(await near(bot, at))) return false;
    const clicked = await bricks.activateBlock(bot, at);
    await wait(SETTLE_MS);
    return clicked.ok;
}

/**
 * The block `block` brought down onto a carried `onto` (a torch) and its item picked up. Undefined once carried; a failure
 * code when there is none in sight, nothing to bring it down onto, or no way to it.
 */
export async function topple(bot: CompanionBot, block: string, onto: string): Promise<FailureCode | undefined> {
    const item = block;
    const before = held(bot, item);
    const world = dimensionOf(bot);
    for (let attempt = 0; attempt < TRIES && !bot.interrupt_code && dimensionOf(bot) === world; attempt++) {
        if (held(bot, item) > before) return undefined;
        const at = findBlock(bot, block);
        if (!at) {
            // Fallen as an item somewhere a pick-up did not get to yet.
            await bricks.pickUp(bot, RANGE / 2);
            if (held(bot, item) > before) return undefined;
            skills.log(bot, `No ${block} in sight.`);
            return 'not_found';
        }
        if (held(bot, onto) === 0) {
            skills.log(bot, `I have no ${onto} to bring the ${block} down onto.`);
            return 'missing_blocks';
        }
        const support = at.offset(0, -1, 0);
        const under = at.offset(0, -2, 0);
        const floor = at.offset(0, -3, 0);
        // On something that does not come away, or over more than one cell of nothing: elsewhere, by a click.
        if (UNDIGGABLE.test(bot.blockAt(support)?.name ?? '') || !solid(bot, support) || !(solid(bot, under) || solid(bot, floor))) {
            console.log(`[topple] ${block} at ${at} rests on ${bot.blockAt(support)?.name ?? 'nothing'}: made to teleport`);
            if (!(await teleport(bot, at))) return bot.interrupt_code ? undefined : 'unreachable';
            continue;
        }
        if (!(await near(bot, at))) return bot.interrupt_code ? undefined : 'unreachable';
        // The cell under the support opened, and the torch put in it, standing on the floor or hanging on a wall.
        if (solid(bot, under)) {
            const dug = await bricks.breakBlock(bot, under);
            if (!dug.ok) {
                console.log(`[topple] the cell under ${at} not opened: ${dug.why} ${dug.detail}`);
                if (!(await teleport(bot, at))) return bot.interrupt_code ? undefined : 'unreachable';
                continue;
            }
        }
        const placed = await bricks.placeBlock(bot, onto, under);
        if (!placed.ok) {
            console.log(`[topple] no ${onto} under ${at}: ${placed.why} ${placed.detail}`);
            if (!(await teleport(bot, at))) return bot.interrupt_code ? undefined : 'unreachable';
            continue;
        }
        const fell = await bricks.breakBlock(bot, support);
        if (!fell.ok) {
            console.log(`[topple] the block under ${at} not dug: ${fell.why} ${fell.detail}`);
            continue;
        }
        await wait(SETTLE_MS);
        const dropped = await bricks.pickUp(bot, 8);
        if (held(bot, item) > before) return undefined;
        console.log(`[topple] ${block} brought down at ${at}, not picked up: ${dropped.ok ? 'ok' : `${dropped.why} ${dropped.detail}`}`);
    }
    if (held(bot, item) > before) return undefined;
    return bot.interrupt_code ? undefined : 'unreachable';
}


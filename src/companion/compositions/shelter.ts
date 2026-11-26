import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode } from '../types.ts';
import { type CompanionBot, held, wait } from './shared.ts';
import { isDiggable } from './dig.ts';

// ---- surface ---------------------------------------------------------------------

const SWIM_UP_MS = 6000;
const AIR_SEARCH = 12;
/** How much further a pocket of air below counts, how many are tried, and how long each. */
const DOWN_PENALTY = 6;
const POCKETS_TRIED = 3;
const POCKET_MS = 8000;

/** Get the head out of the water: swim up, and if there is a ceiling, make for the nearest pocket of air. */
export async function surface(bot: CompanionBot): Promise<void> {
    const headUnderWater = () => bot.blockAt(bot.entity.position.offset(0, 1.6, 0))?.name === 'water';
    bot.pathfinder.stop();
    // Sprinting straight up is the game's fast swim (about three times the pace of holding the jump key);
    // a player too hungry to sprint can only stroke.
    const sprint = bot.food > bricks.CAN_SPRINT_ABOVE;
    bot.setControlState('jump', true);
    if (sprint) {
        bot.setControlState('forward', true);
        bot.setControlState('sprint', true);
        await bot.look(bot.entity.yaw, Math.PI / 2, true);
    }
    try {
        const started = Date.now();
        while (headUnderWater() && Date.now() - started < SWIM_UP_MS && !bot.interrupt_code) await wait(100);
    } finally {
        bot.setControlState('jump', false);
        if (sprint) {
            bot.setControlState('sprint', false);
            bot.setControlState('forward', false);
            await bot.look(bot.entity.yaw, 0, true);
        }
    }
    if (!headUnderWater() || bot.interrupt_code) {
        skills.log(bot, 'Out of the water.');
        return;
    }
    const air = ['air', 'cave_air'].flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    const here = bot.entity.position;
    // Air with air above it: room for the whole body. Up first: the way the water ends is usually
    // up, and a pocket below is often a sealed hollow in the rock that no path reaches.
    const pockets = bot
        .findBlocks({ matching: air, maxDistance: AIR_SEARCH, count: 64 })
        .filter(position => air.includes(bot.blockAt(position.offset(0, 1, 0))?.type ?? -1))
        .map(position => ({ position, cost: position.distanceTo(here) + (position.y < Math.floor(here.y) ? DOWN_PENALTY : 0) }))
        .sort((a, b) => a.cost - b.cost)
        .slice(0, POCKETS_TRIED);
    if (pockets.length === 0) {
        skills.log(bot, 'No air within reach.');
        return;
    }
    // A few seconds for each: breath runs out long before a path-finder that searches gives up.
    for (const { position } of pockets) {
        if (!headUnderWater() || bot.interrupt_code) break;
        const timer = setTimeout(() => bricks.halt(bot), POCKET_MS);
        try {
            await bricks.goTo(bot, { cell: { x: position.x, y: position.y, z: position.z }, within: 1 }, bricks.DROWNING);
        } finally {
            clearTimeout(timer);
        }
    }
    skills.log(bot, headUnderWater() ? 'Still under water.' : 'Out of the water.');
}

// ---- shelter -----------------------------------------------------------------------

/**
 * How deep the bot digs in: its own height and one more, so that the lid goes one block below
 * the ground, against the walls of the hole. Two deep, there would be nothing to set it against.
 */
const BURROW_DEPTH = 3;
/** Ground that gives way to bare hands in a moment. Sand and gravel fall, and are left alone. */
const SOFT = new Set(['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'mycelium', 'rooted_dirt', 'mud', 'clay', 'snow_block', 'moss_block', 'farmland', 'dirt_path']);
/** What a hole is closed with. */
const LIDS = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'deepslate', 'tuff'];

/**
 * Take cover from what cannot be fought, the way anyone caught out at night does: dig
 * straight down three blocks and put one back overhead. Nothing gets in, and it takes no
 * block that is not dug on the way. Not done over a hollow, nor through rock without a
 * pickaxe: `unsafe` then, and it is for the caller to run instead.
 */
export async function shelter(bot: CompanionBot): Promise<FailureCode | undefined> {
    const { x, y, z } = bot.entity.position;
    const feet = { x: Math.floor(x), y: Math.floor(y + 0.01), z: Math.floor(z) };
    const down = (depth: number) => ({ x: feet.x, y: feet.y - depth, z: feet.z });
    const hasPickaxe = bot.inventory.items().some(stack => stack.name.endsWith('_pickaxe'));
    for (let depth = 1; depth <= BURROW_DEPTH + 1; depth++) {
        const block = bot.blockAt(new Vec3Class(feet.x, feet.y - depth, feet.z));
        // Solid all the way, and under the last block too: nobody digs into a cave to hide.
        if (!block || block.boundingBox !== 'block' || block.name === 'bedrock') {
            skills.log(bot, `Cannot dig in here: ${block?.name ?? 'nothing known'} ${depth} below.`);
            return 'unsafe';
        }
        if (depth <= BURROW_DEPTH && !SOFT.has(block.name) && !hasPickaxe) {
            skills.log(bot, `Cannot dig in here: ${block.name} underfoot and no pickaxe.`);
            return 'unsafe';
        }
    }
    // The one case where digging the ground from under one's own feet is the thing to do.
    const dug = await bricks.permitted(bot, bricks.BURROW, async () => {
        for (let depth = 1; depth <= BURROW_DEPTH; depth++) {
            const broken = await bricks.breakBlock(bot, down(depth));
            if (!broken.ok) {
                skills.log(bot, `Stopped digging in ${depth - 1} deep: ${broken.why} ${broken.detail}`);
                return depth - 1;
            }
            // Let the fall end before the next block.
            await bricks.wait(bot, () => bot.entity.onGround && bot.entity.position.y <= feet.y - depth + 0.2, 2000);
        }
        return BURROW_DEPTH;
    });
    if (bot.interrupt_code) return undefined;
    if (dug < BURROW_DEPTH) return 'unsafe';
    // What was dug fell in with the bot: it is what closes the hole. The lid goes right over the head.
    const lidAtHand = () => LIDS.find(item => held(bot, item) > 0) ?? bot.inventory.items().find(stack => bot.registry.blocksByName[stack.name]?.boundingBox === 'block')?.name;
    // It lies at the bot's feet: an open hole is no shelter, so it is picked up, by hand if the game has not done it already.
    await bricks.wait(bot, () => lidAtHand() !== undefined, 1500);
    for (let round = 0; round < 3 && lidAtHand() === undefined && !bot.interrupt_code; round++) {
        if (!(await bricks.pickUp(bot, 3)).ok) await bricks.wait(bot, 500);
    }
    const lid = lidAtHand();
    console.log(`[shelter] ${dug} deep, lid: ${lid ?? 'none'}, bags: ${bot.inventory.items().map(stack => `${stack.name} ${stack.count}`).join(', ') || 'empty'}`);
    // Something standing in the way (a monster at the mouth of the hole) holds the lid up: tried again a few times.
    let closed = lid ? await bricks.placeBlock(bot, lid, down(dug - 2)) : null;
    for (let tries = 0; lid && closed && !closed.ok && tries < 3 && !bot.interrupt_code; tries++) {
        await bricks.wait(bot, 300);
        closed = await bricks.placeBlock(bot, lid, down(dug - 2));
    }
    if (closed && !closed.ok) console.log(`[shelter] could not close at y ${feet.y - dug + 2} (bot at ${bot.entity.position.toString()}): ${closed.why} ${closed.detail}`);
    skills.log(bot, closed?.ok ? `Dug in ${dug} deep and closed the hole with ${lid}.` : `Dug in ${dug} deep; nothing to close the hole with.`);
    return undefined;
}

/** Come out of a hole: open it overhead, and climb back to the surface. */
export async function unshelter(bot: CompanionBot): Promise<void> {
    const { x, y, z } = bot.entity.position;
    const feet = { x: Math.floor(x), y: Math.floor(y + 0.01), z: Math.floor(z) };
    const overhead = { ...feet, y: feet.y + 2 };
    if (isDiggable(bot, overhead)) await bricks.breakBlock(bot, overhead);
    // Out and one step aside: the path-finder builds its way up with what was dug.
    for (let up = 3; up <= BURROW_DEPTH + 3; up++) {
        const top = bot.blockAt(new Vec3Class(feet.x, feet.y + up, feet.z));
        if (top && top.boundingBox === 'block') continue;
        await bricks.goTo(bot, { cell: { x: feet.x + 1, y: feet.y + up, z: feet.z }, within: 1 });
        break;
    }
    skills.log(bot, 'Out of the shelter.');
}

// ---- striking from cover ---------------------------------------------------------------

/** How far a sword reaches. */
export const STRIKE_REACH = 3.2;
/** Between two blows: the sword needs this long to be as strong as it can be. */
const BLOW_PAUSE_MS = 650;
/** How long to wait, with the hole open, for what is hunting the bot to come within reach. */
const STRIKE_WAIT_MS = 6000;

/** The cell over the bot's head, where the lid of its hole is. */
function lidCell(bot: CompanionBot) {
    const { x, y, z } = bot.entity.position;
    return { x: Math.floor(x), y: Math.floor(y + 0.01) + 2, z: Math.floor(z) };
}

/** Open the hole overhead, to strike at what stands by its mouth. A tall enemy cannot get in: the shaft is two blocks deep for the bot and shorter than it is tall. */
export async function uncover(bot: CompanionBot): Promise<void> {
    const lid = lidCell(bot);
    if (isDiggable(bot, lid)) await bricks.breakBlock(bot, lid);
    skills.log(bot, 'Opened the hole overhead.');
}

/** Close it again. */
export async function recover(bot: CompanionBot): Promise<void> {
    const lid = LIDS.find(item => held(bot, item) > 0) ?? bot.inventory.items().find(stack => bot.registry.blocksByName[stack.name]?.boundingBox === 'block')?.name;
    if (lid) await bricks.placeBlock(bot, lid, lidCell(bot));
    skills.log(bot, lid ? 'Closed the hole again.' : 'Nothing to close the hole with.');
}

/**
 * Strike what is hostile within reach without leaving the hole: what hunts the bot stands at the
 * mouth, too tall to come in and too far to reach down, while a sword reaches it. Ends when there is
 * nothing left to strike, or when nothing has come within reach for a few seconds.
 */
export async function strikeFromCover(bot: CompanionBot, isEnemy: (entity: { name?: string }) => boolean, stopBelow = 0): Promise<void> {
    const sword = bot.inventory.items().filter(stack => stack.name.endsWith('_sword')).sort((a, b) => a.name.localeCompare(b.name)).pop();
    if (sword) await bricks.hold(bot, sword.name);
    let idleSince = Date.now();
    let struck = 0;
    while (!bot.interrupt_code && bot.health >= stopBelow && Date.now() - idleSince < STRIKE_WAIT_MS) {
        const eyes = bot.entity.position.offset(0, 1.6, 0);
        const target = Object.values(bot.entities)
            .filter(entity => entity !== bot.entity && isEnemy(entity) && entity.position.offset(0, entity.height * 0.5, 0).distanceTo(eyes) <= STRIKE_REACH)
            .sort((a, b) => a.position.distanceTo(eyes) - b.position.distanceTo(eyes))[0];
        if (!target) {
            await bricks.wait(bot, 250);
            continue;
        }
        idleSince = Date.now();
        if ((await bricks.attack(bot, target)).ok) struck++;
        await bricks.wait(bot, BLOW_PAUSE_MS);
    }
    skills.log(bot, `Struck ${struck} time(s) from the hole.`);
}

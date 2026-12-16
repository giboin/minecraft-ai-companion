import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode } from '../types.ts';
import { type CompanionBot, bestBlade, held, wait } from './shared.ts';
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
/**
 * Ground that gives way to bare hands in a moment. Sand and gravel too: dug straight down, what is over each block is the bot's
 * own column, and nothing falls. Refused, a bot in a desert village had no hole from a ravager.
 */
const SOFT = new Set(['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'mycelium', 'rooted_dirt', 'mud', 'clay', 'snow_block', 'moss_block', 'farmland', 'dirt_path', 'sand', 'red_sand', 'gravel']);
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
    // Never what falls (the sand just dug): put over the head with nothing under it, it comes down on the bot.
    const lidAtHand = () => LIDS.find(item => held(bot, item) > 0) ?? bot.inventory.items().find(stack => bot.registry.blocksByName[stack.name]?.boundingBox === 'block' && !FALLS.test(stack.name))?.name;
    // It lies at the bot's feet: an open hole is no shelter, so it is picked up, by hand if the game has not done it already.
    await bricks.wait(bot, () => lidAtHand() !== undefined, 1500);
    for (let round = 0; round < 3 && lidAtHand() === undefined && !bot.interrupt_code; round++) {
        const picked = await bricks.pickUp(bot, 3);
        // Nothing on the ground (what was dug falls, and is no lid): no use looking again.
        if (!picked.ok && picked.why === 'no_target') break;
        if (!picked.ok) await bricks.wait(bot, 500);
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

/**
 * Come out of a hole: open it overhead, and climb back to the surface. The hole is the bot's own, dug to hide: three deep is
 * more than one jumps out of, and the `way back` rule would keep its lid shut. It is opened under the same permit it was dug
 * with, and the path-finder builds its way up with what was dug.
 */
export async function unshelter(bot: CompanionBot): Promise<void> {
    const { x, y, z } = bot.entity.position;
    const feet = { x: Math.floor(x), y: Math.floor(y + 0.01), z: Math.floor(z) };
    const overhead = { ...feet, y: feet.y + 2 };
    await bricks.permitted(bot, bricks.BURROW, async () => {
        if (isDiggable(bot, overhead)) await bricks.breakBlock(bot, overhead);
        // Out and one step aside.
        for (let up = 3; up <= BURROW_DEPTH + 3; up++) {
            const top = bot.blockAt(new Vec3Class(feet.x, feet.y + up, feet.z));
            if (top && top.boundingBox === 'block') continue;
            await bricks.goTo(bot, { cell: { x: feet.x + 1, y: feet.y + up, z: feet.z }, within: 1 });
            break;
        }
    });
    skills.log(bot, 'Out of the shelter.');
}

// ---- niche: cover from what is too tall to follow ------------------------------------------

/** How far the bot will walk to a wall worth digging into. */
const NICHE_SEARCH = 4;
/** Blocks that fall when what holds them is dug out: over a niche they come down on whoever is inside. */
const FALLS = /^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|anvil|dragon_egg)$|_concrete_powder$/;

export interface Niche {
    /** Where the bot stands to dig. */
    readonly stand: { x: number; y: number; z: number };
    /** The four cells dug out, the nearest first, then the two it ends in. */
    readonly dig: { x: number; y: number; z: number }[];
    /** Where it waits: two blocks into the wall. */
    readonly inside: { x: number; y: number; z: number };
}

/**
 * A wall near enough that a player would simply dig into it: a gap one block wide and two high, two blocks
 * deep, rock all round it (floor, ceiling, both sides, the end). Too narrow for what is three blocks tall,
 * which can stand at the mouth and no further. Null when there is none within a few steps, and nothing
 * is worth the digging of more than four blocks.
 */
export function findNiche(bot: CompanionBot): Niche | null {
    const hasPickaxe = bot.inventory.items().some(stack => stack.name.endsWith('_pickaxe'));
    const at = (x: number, y: number, z: number) => bot.blockAt(new Vec3Class(x, y, z));
    const solid = (x: number, y: number, z: number) => {
        const block = at(x, y, z);
        return block !== null && block.boundingBox === 'block' && block.name !== 'bedrock';
    };
    // Held in place, and not something that falls, nor that bare hands cannot break quickly.
    const sound = (x: number, y: number, z: number) => solid(x, y, z) && !FALLS.test(at(x, y, z)?.name ?? '');
    const easy = (x: number, y: number, z: number) => sound(x, y, z) && (hasPickaxe || SOFT.has(at(x, y, z)?.name ?? ''));
    const { x: px, y: py, z: pz } = bot.entity.position.floored();
    let best: { niche: Niche; cost: number } | null = null;
    for (let dx = -NICHE_SEARCH; dx <= NICHE_SEARCH; dx++) {
        for (let dz = -NICHE_SEARCH; dz <= NICHE_SEARCH; dz++) {
            for (const dy of [0, 1, -1]) {
                const [x, y, z] = [px + dx, py + dy, pz + dz];
                if (!solid(x, y - 1, z) || solid(x, y, z) || solid(x, y + 1, z)) continue;
                const cost = Math.abs(dx) + Math.abs(dz) + Math.abs(dy);
                if (best && best.cost <= cost) continue;
                for (const [ex, ez] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                    const cells = [1, 2].map(depth => ({ x: x + ex * depth, z: z + ez * depth }));
                    const [a, b] = cells as [typeof cells[0], typeof cells[0]];
                    const side = (cell: { x: number; z: number }, level: number) => sound(cell.x + ez, y + level, cell.z + ex) && sound(cell.x - ez, y + level, cell.z - ex);
                    const ok =
                        easy(a.x, y, a.z) && easy(a.x, y + 1, a.z) && easy(b.x, y, b.z) && easy(b.x, y + 1, b.z) &&
                        sound(b.x + ex, y, b.z + ez) && sound(b.x + ex, y + 1, b.z + ez) &&
                        sound(a.x, y + 2, a.z) && sound(b.x, y + 2, b.z) && sound(a.x, y - 1, a.z) && sound(b.x, y - 1, b.z) &&
                        [0, 1].every(level => side(a, level) && side(b, level));
                    if (!ok) continue;
                    best = {
                        cost,
                        niche: { stand: { x, y, z }, dig: [{ x: a.x, y: y + 1, z: a.z }, { x: a.x, y, z: a.z }, { x: b.x, y: y + 1, z: b.z }, { x: b.x, y, z: b.z }], inside: { x: b.x, y, z: b.z } },
                    };
                    break;
                }
            }
        }
    }
    return best?.niche ?? null;
}

const niches = new WeakMap<object, Niche>();

/** Dig into the wall and wait inside: `unsafe` when there is no wall worth it. */
export async function niche(bot: CompanionBot): Promise<FailureCode | undefined> {
    const found = findNiche(bot);
    if (!found) {
        skills.log(bot, 'No wall near enough to dig into.');
        return 'unsafe';
    }
    niches.set(bot, found);
    const { stand, dig, inside } = found;
    const here = bot.entity.position.floored();
    if (here.x !== stand.x || here.y !== stand.y || here.z !== stand.z) await bricks.goTo(bot, { cell: stand, within: 0 });
    for (const cell of dig) {
        if (bot.interrupt_code) return undefined;
        const broken = await bricks.breakBlock(bot, cell);
        if (!broken.ok) {
            skills.log(bot, `Stopped digging into the wall: ${broken.why} ${broken.detail}`);
            return 'unsafe';
        }
    }
    await bricks.goTo(bot, { cell: inside, within: 0 });
    skills.log(bot, 'Dug into the wall.');
    return undefined;
}

/** Come out of the wall, back to where the digging began. */
export async function leaveNiche(bot: CompanionBot): Promise<void> {
    const found = niches.get(bot);
    if (found) await bricks.goTo(bot, { cell: found.stand, within: 1 });
    niches.delete(bot);
    skills.log(bot, 'Out of the wall.');
}

// ---- striking from cover ---------------------------------------------------------------

/** How far a blow reaches, from the eyes to the nearest point of the hitbox, as for a player. */
export const STRIKE_REACH = 3;
/** Between two blows: the sword needs this long to be as strong as it can be. */
const BLOW_PAUSE_MS = 650;
/** How long to wait, with the hole open, for what is hunting the bot to come within reach. */
const STRIKE_WAIT_MS = 6000;

/** How far the nearest point of a creature's hitbox is from the eyes: tall things are reached by their legs as well as by their heads. */
export function reachTo(eyes: Vec3Class, entity: { position: Vec3Class; height: number; width?: number }): number {
    const { position, height } = entity;
    const above = Math.max(position.y - eyes.y, 0, eyes.y - (position.y + height));
    const across = Math.max(0, Math.hypot(position.x - eyes.x, position.z - eyes.z) - (entity.width ?? 0.6) / 2);
    return Math.hypot(across, above);
}

/**
 * Strike what is hostile within reach without leaving the hole: what hunts the bot stands at the
 * mouth, too tall to come in and too far to reach down, while a sword reaches it. Ends when there is
 * nothing left to strike, or when nothing has come within reach for a few seconds.
 */
export async function strikeFromCover(bot: CompanionBot, isEnemy: (entity: { name?: string }) => boolean, stopBelow = 0): Promise<void> {
    const blade = bestBlade(bot);
    if (blade) await bricks.hold(bot, blade);
    let idleSince = Date.now();
    let struck = 0;
    while (!bot.interrupt_code && bot.health >= stopBelow && Date.now() - idleSince < STRIKE_WAIT_MS) {
        const eyes = bot.entity.position.offset(0, 1.6, 0);
        const target = Object.values(bot.entities)
            .filter(entity => entity !== bot.entity && isEnemy(entity) && reachTo(eyes, entity) <= STRIKE_REACH)
            .sort((a, b) => reachTo(eyes, a) - reachTo(eyes, b))[0];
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

import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { FIERY } from '../threats.ts';
import { type CompanionBot, wait } from './shared.ts';

// Cover from what shoots fire: a block between the bot and the shooter stops a ball, as it does for a
// player, who steps behind a wall, waits for the blaze to come round, and strikes it when it is close.
// Only a place to stand: what to do there is for the engine.

/** How far from where it stands the bot looks for a place to hide, across. */
const COVER_REACH = 8;
const COVER_UP = 2;
const COVER_DOWN = 2;
/** Shooters further off than this do not count: they do not shoot that far. */
const SHOOTER_RANGE = 40;
/** Samples a metre along a line of sight. */
const SAMPLES_PER_BLOCK = 2;
const EYE = 1.62;

const DANGEROUS_FLOOR = new Set(['lava', 'magma_block', 'fire', 'soul_fire', 'cactus', 'campfire', 'soul_campfire', 'water']);

const shootersAround = (bot: CompanionBot): Entity[] =>
    Object.values(bot.entities).filter(entity => entity !== bot.entity && FIERY.has(entity.name ?? '') && entity.position.distanceTo(bot.entity.position) <= SHOOTER_RANGE);

/** True when something solid stands between two points. */
function blocked(bot: CompanionBot, from: Vec3, to: Vec3): boolean {
    const steps = Math.max(2, Math.ceil(from.distanceTo(to) * SAMPLES_PER_BLOCK));
    for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const point = new Vec3(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t);
        if (bot.blockAt(point)?.boundingBox === 'block') return true;
    }
    return false;
}

/** A cell to stand in: firm ground that does no harm under it, room for the body, nothing burning or flowing beside. */
function standable(bot: CompanionBot, cell: Vec3): boolean {
    const floor = bot.blockAt(cell.offset(0, -1, 0));
    const feet = bot.blockAt(cell);
    const head = bot.blockAt(cell.offset(0, 1, 0));
    if (!floor || !feet || !head || floor.boundingBox !== 'block' || DANGEROUS_FLOOR.has(floor.name)) return false;
    if (feet.boundingBox !== 'empty' || head.boundingBox !== 'empty' || DANGEROUS_FLOOR.has(feet.name) || DANGEROUS_FLOOR.has(head.name)) return false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (const dy of [-1, 0, 1]) if (bot.blockAt(cell.offset(dx, dy, dz))?.name === 'lava') return false;
    }
    return true;
}

/** The nearest cell hidden from every shooter in view, null when there is none within reach or no shooter. */
export function findCover(bot: CompanionBot): Vec3 | null {
    const shooters = shootersAround(bot);
    if (shooters.length === 0) return null;
    const here = bot.entity.position.floored();
    const centres = shooters.map(shooter => shooter.position.offset(0, (shooter.height ?? 1.8) / 2, 0));
    let best: Vec3 | null = null;
    let nearest = Infinity;
    for (let dx = -COVER_REACH; dx <= COVER_REACH; dx++) {
        for (let dz = -COVER_REACH; dz <= COVER_REACH; dz++) {
            const away = Math.hypot(dx, dz);
            if (away > COVER_REACH || away >= nearest) continue;
            for (let dy = -COVER_DOWN; dy <= COVER_UP; dy++) {
                const cell = here.offset(dx, dy, dz);
                if (!standable(bot, cell)) continue;
                const eye = cell.offset(0.5, EYE, 0.5);
                // The head and the feet both: a ball that clears one still burns the bot.
                const feet = cell.offset(0.5, 0.3, 0.5);
                if (!centres.every(centre => blocked(bot, eye, centre) && blocked(bot, feet, centre))) continue;
                best = cell;
                nearest = away;
            }
        }
    }
    return best;
}

/** How long the bot waits in cover for a shooter to come near, before it is left to the engine. */
const WAIT_MS = 6000;

/**
 * Walk to the nearest cover from the fire and stay there while shooters are in view and none is
 * close: the engine strikes the ones that come round. Returns false when there is no cover.
 */
export async function takeCover(bot: CompanionBot): Promise<boolean> {
    const cell = findCover(bot);
    if (!cell) {
        skills.log(bot, 'No cover from the fire near enough.');
        return false;
    }
    const here = bot.entity.position.floored();
    if (here.x !== cell.x || here.y !== cell.y || here.z !== cell.z) {
        const reached = await bricks.goTo(bot, { cell: { x: cell.x, y: cell.y, z: cell.z }, within: 0 }, bricks.LIGHT_FOOTED);
        if (!reached.ok) skills.log(bot, `Could not get to cover: ${reached.why}.`);
        if (!reached.ok) return false;
    }
    skills.log(bot, 'In cover.');
    const started = Date.now();
    while (Date.now() - started < WAIT_MS && !bot.interrupt_code) {
        await wait(250);
        const near = shootersAround(bot).some(shooter => shooter.position.distanceTo(bot.entity.position) <= 5);
        if (near) break;
    }
    return true;
}

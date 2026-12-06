// A spawner the bot comes upon: lit until nothing more comes out of it, or broken. Which of the two is the engine's
// decision (threats.ts); how it is done is here.
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, held, isLiquid } from './shared.ts';

/** Where a spawner puts what it makes: up to four blocks away along x and z, and one up or down (the game's spawn range). */
const SPAWN_RANGE = 4;
const SPAWN_HEIGHT = 1;
/** Where a torch may go to light those cells: a little further out than they lie, on the floor around. */
const TORCH_RANGE = SPAWN_RANGE + 1;
const TORCH_HEIGHT = SPAWN_HEIGHT + 1;
/** What a torch gives at its own cell: a level is lost at each block, so it brings the cells this many blocks away (counted along the axes) to `SPAWNER_QUIET`. */
const TORCH_LIGHT = 14;
const TORCH_REACH = TORCH_LIGHT - bricks.SPAWNER_QUIET;
/** Torches put down for one spawner at most: a cave too wide to light from its floor is left as it is. */
const MAX_TORCHES = 12;

const keyOf = (p: Position): string => `${p.x},${p.y},${p.z}`;
const steps = (a: Position, b: Position): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);

/** The cells of a box round a spawner that pass the test, the spawner's own cell left out. */
function around(at: Position, range: number, height: number, test: (p: Position) => boolean): Position[] {
    const cells: Position[] = [];
    for (let dx = -range; dx <= range; dx++) {
        for (let dy = -height; dy <= height; dy++) {
            for (let dz = -range; dz <= range; dz++) {
                const p = { x: at.x + dx, y: at.y + dy, z: at.z + dz };
                if ((dx !== 0 || dy !== 0 || dz !== 0) && test(p)) cells.push(p);
            }
        }
    }
    return cells;
}

/** A cell something could appear in, or a torch go into: one the body walks through, not under a liquid. */
function open(bot: CompanionBot, p: Position): boolean {
    const block = bot.blockAt(new Vec3(p.x, p.y, p.z));
    return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
}

/** The cells round a spawner where it could still make something: open, and darker than `SPAWNER_QUIET` by the light of the sources alone. */
export function darkCells(bot: CompanionBot, at: Position): Position[] {
    return around(at, SPAWN_RANGE, SPAWN_HEIGHT, p => open(bot, p) && (bricks.lightOf(bot, p)?.block ?? 0) < bricks.SPAWNER_QUIET);
}

/** Where a torch can stand near a spawner: an open cell over a full block (the spawner's top among them). */
function floors(bot: CompanionBot, at: Position): Position[] {
    return around(at, TORCH_RANGE, TORCH_HEIGHT, p => open(bot, p) && bot.blockAt(new Vec3(p.x, p.y - 1, p.z))?.boundingBox === 'block');
}

/**
 * Where the next torch does the most: the floor cell that brings the most dark cells within a torch's reach, the one
 * nearest the spawner when two do as much. None in reach of any: the floor cell nearest a dark one, which the next
 * reading of the light judges. `skip`: the cells tried already.
 */
export function torchSpot(at: Position, dark: readonly Position[], floor: readonly Position[], skip: ReadonlySet<string>): Position | null {
    let best: { spot: Position; lit: number; near: number } | null = null;
    for (const spot of floor) {
        if (skip.has(keyOf(spot))) continue;
        const lit = dark.filter(cell => steps(cell, spot) <= TORCH_REACH).length;
        const near = lit > 0 ? steps(spot, at) : Math.min(...dark.map(cell => steps(cell, spot)));
        if (!best || lit > best.lit || (lit === best.lit && near < best.near)) best = { spot, lit, near };
    }
    return best?.spot ?? null;
}

/**
 * Deal with the spawner at `at`: break it (`destroy`), or put torches round it until no cell it spawns in is dark enough
 * for it. The light is read again after each torch, by the bot's own light engine.
 */
export async function quell(bot: CompanionBot, at: Position, destroy: boolean): Promise<FailureCode | undefined> {
    const cell = new Vec3(at.x, at.y, at.z);
    if (destroy) {
        await skills.breakBlockAt(bot, at.x, at.y, at.z);
        if (bot.blockAt(cell)?.name === 'spawner') {
            if (!bot.interrupt_code) skills.log(bot, 'Could not break the spawner.');
            return bot.interrupt_code ? undefined : 'unreachable';
        }
        skills.log(bot, 'Broke the spawner.');
        return undefined;
    }
    const tried = new Set<string>();
    let placed = 0;
    while (placed < MAX_TORCHES && !bot.interrupt_code) {
        const dark = darkCells(bot, at);
        if (dark.length === 0) {
            skills.log(bot, `Lit the spawner with ${placed} torch(es): nothing comes out of it any more.`);
            return undefined;
        }
        if (held(bot, 'torch') === 0) {
            skills.log(bot, `Out of torches: ${dark.length} cell(s) round the spawner are still dark.`);
            return 'missing_blocks';
        }
        const spot = torchSpot(at, dark, floors(bot, at), tried);
        if (!spot) break;
        tried.add(keyOf(spot));
        try {
            if (await skills.placeBlock(bot, 'torch', spot.x, spot.y, spot.z, 'bottom')) placed++;
        } catch (err) {
            skills.log(bot, `Could not put a torch at x:${spot.x} y:${spot.y} z:${spot.z}: ${err instanceof Error ? err.message : String(err)}.`);
        }
    }
    if (bot.interrupt_code) return undefined;
    const left = darkCells(bot, at).length;
    if (left === 0) return undefined;
    skills.log(bot, `${left} cell(s) round the spawner are still dark: no floor left to light them from.`);
    return 'unreachable';
}

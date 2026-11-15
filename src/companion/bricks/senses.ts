// Bricks 14 to 17: time, perception and words.
import { Vec3 } from 'vec3';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

/** Brick 14: let time pass, for `ms`, or until something becomes true (a furnace done, a crop grown, day). */
export async function wait(bot: BrickBot, until: number | (() => boolean), timeoutMs = 60_000): Promise<Done> {
    if (typeof until === 'number') {
        await sleep(until);
        return bot.interrupt_code ? failed('interrupted') : done;
    }
    const started = Date.now();
    while (!until()) {
        if (bot.interrupt_code) return failed('interrupted');
        if (Date.now() - started > timeoutMs) return failed('refused', 'it did not happen in time');
        await sleep(200);
    }
    return done;
}

export interface Glance {
    readonly at: Cell;
    readonly health: number;
    readonly food: number;
    /** Breath left, out of 20. */
    readonly air: number;
    /** How lit the spot is, 0 to 15. */
    readonly light: number;
    readonly night: boolean;
    readonly inHand: string | null;
}

/** Brick 15: look at oneself and at where one stands. What is around is read with `blockAt` and `creatures`. */
export function look(bot: BrickBot): Glance {
    const { x, y, z } = bot.entity.position;
    const here = bot.blockAt(bot.entity.position.offset(0, 0.5, 0));
    return {
        at: { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) },
        health: Math.round(bot.health),
        food: Math.round(bot.food),
        air: Math.round(bot.oxygenLevel ?? 20),
        light: here ? Math.max(here.light, here.skyLight) : 15,
        night: bot.time.timeOfDay >= 13000,
        inHand: bot.heldItem?.name ?? null,
    };
}

/** Brick 15, continued: the name of the block in a cell, null when that part of the world is not loaded. */
export function blockAt(bot: BrickBot, cell: Cell): string | null {
    return bot.blockAt(new Vec3(cell.x, cell.y, cell.z))?.name ?? null;
}

/** Brick 15, continued: the creatures of some kinds within range, nearest first. */
export function creatures(bot: BrickBot, kinds: readonly string[], range: number) {
    const here = bot.entity.position;
    return Object.values(bot.entities)
        .filter(entity => entity !== bot.entity && entity.name !== undefined && kinds.includes(entity.name) && entity.position.distanceTo(here) <= range)
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here));
}

/** Brick 16: say something in the chat. */
export function say(bot: BrickBot, text: string): Done {
    bot.chat(text.replaceAll('\n', ' '));
    return done;
}

/** Brick 17: write on the sign in a cell. */
export async function write(bot: BrickBot, cell: Cell, text: string): Promise<Done> {
    const block = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
    if (!block || !block.name.includes('sign')) return failed('no_target', 'no sign there');
    if (bot.entity.position.distanceTo(block.position) > REACH + 1) return failed('out_of_reach');
    try {
        bot.updateSign(block, text);
        await sleep(250);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

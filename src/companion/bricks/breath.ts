// Breath, worked out for the way up. The bar alone says how long the head can stay under; what
// matters is whether it can still get out: the same bar is plenty one block under the surface
// and too little twenty down. Read by the adapter for the engine's standing goal; no gesture here.
import { Vec3 } from 'vec3';
import type { BrickBot } from './types.ts';

/** A bubble is fifteen ticks of breath. */
const TICKS_PER_BUBBLE = 15;
/** Blocks climbed in a tick: sprinting straight up (the fast swim), and holding the jump key. */
const SWIM_UP_PACE = 0.19;
const STROKE_UP_PACE = 0.065;
/** How far up the column is looked at, and what a ceiling counts for: air is then looked for sideways, a dozen blocks at most. */
const LOOKED_UP = 40;
const CEILING_WAY = 12;
/** Hunger bar above which a player can sprint. */
export const CAN_SPRINT_ABOVE = 6;

/** Blocks of water between the head and the first air above it; a ceiling counts as `CEILING_WAY`; 0 with the head out. */
export function wayUp(bot: BrickBot): number {
    const { x, y, z } = bot.entity.position;
    const head = new Vec3(Math.floor(x), Math.floor(y + 1.62), Math.floor(z));
    for (let up = 0; up < LOOKED_UP; up++) {
        const block = bot.blockAt(head.offset(0, up, 0));
        if (!block) return up;
        if (block.name !== 'water' && !/kelp|seagrass|bubble_column/.test(block.name)) return block.boundingBox === 'empty' ? up : CEILING_WAY + up;
    }
    return LOOKED_UP;
}

/** Bubbles of breath that the way up eats: a block takes a third of one sprinting, a whole one by stroke. */
export function bubblesToSurface(bot: BrickBot): number {
    const way = wayUp(bot);
    if (way === 0) return 0;
    const pace = bot.food > CAN_SPRINT_ABOVE ? SWIM_UP_PACE : STROKE_UP_PACE;
    return Math.ceil((way / pace) / TICKS_PER_BUBBLE);
}

/** The breath left once the way up is paid for, out of 20: what is really there to spend. */
export function airToSpare(bot: BrickBot): number {
    const bar = bot.oxygenLevel ?? 20;
    return bar >= 20 ? 20 : Math.max(0, Math.round(bar - bubblesToSurface(bot)));
}

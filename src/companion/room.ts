import type { Position } from './types.ts';

export type Facing = 'north' | 'south' | 'east' | 'west';

/** A room to dig: `width` across, `length` going forward, `depth` blocks below where the bot stands. */
export interface RoomSpec {
    readonly width: number;
    readonly length: number;
    readonly height: number;
    readonly depth: number;
}

/** Where the digging starts: the block the bot stood in, and the way it was facing. */
export interface Site {
    readonly origin: Position;
    readonly facing: Facing;
}

export const ROOM_LIMITS = { width: 16, length: 16, minHeight: 2, maxHeight: 4, depth: 40 } as const;

/** Blocks cleared above the floor of each step, on top of the step's own block. */
const STAIR_CLEARANCE = 3;

const FORWARD: Readonly<Record<Facing, { x: number; z: number }>> = {
    north: { x: 0, z: -1 },
    south: { x: 0, z: 1 },
    east: { x: 1, z: 0 },
    west: { x: -1, z: 0 },
};

/** Null when the room is fine, otherwise what is wrong with it. */
export function roomProblem(spec: RoomSpec): string | null {
    const { width, length, height, depth } = spec;
    if (![width, length, height, depth].every(Number.isInteger)) return 'room dimensions must be whole numbers.';
    if (width < 1 || width > ROOM_LIMITS.width) return `room width must be between 1 and ${ROOM_LIMITS.width}.`;
    if (length < 1 || length > ROOM_LIMITS.length) return `room length must be between 1 and ${ROOM_LIMITS.length}.`;
    if (height < ROOM_LIMITS.minHeight || height > ROOM_LIMITS.maxHeight) {
        return `room height must be between ${ROOM_LIMITS.minHeight} and ${ROOM_LIMITS.maxHeight}.`;
    }
    if (depth < 0 || depth > ROOM_LIMITS.depth) return `room depth must be between 0 and ${ROOM_LIMITS.depth}.`;
    return null;
}

/**
 * Blocks to clear, in digging order.
 *
 * The bot never digs under its feet: it goes down a staircase, one step forward and one
 * down per block of depth, then opens the room at the bottom, slice by slice away from the
 * stairs and from the ceiling down, so it always stands on ground it has already seen.
 */
export function roomCells(spec: RoomSpec, site: Site): { readonly stairs: Position[]; readonly room: Position[] } {
    const { origin } = site;
    const forward = FORWARD[site.facing];
    // Perpendicular to forward, to the right when looking forward.
    const right = { x: -forward.z, z: forward.x };

    const stairs: Position[] = [];
    for (let step = 1; step <= spec.depth; step++) {
        const feet = origin.y - step;
        // Four blocks per step. A step is entered from one block higher or lower, so the
        // passage measured along the slope is one less: three, enough to walk and jump up
        // without hitting the ceiling.
        for (let y = feet + STAIR_CLEARANCE; y >= feet; y--) {
            stairs.push({ x: origin.x + forward.x * step, y, z: origin.z + forward.z * step });
        }
    }

    const room: Position[] = [];
    const floor = origin.y - spec.depth;
    const leftmost = -Math.floor((spec.width - 1) / 2);
    for (let slice = 0; slice < spec.length; slice++) {
        const along = spec.depth + 1 + slice;
        for (let across = leftmost; across < leftmost + spec.width; across++) {
            for (let y = floor + spec.height - 1; y >= floor; y--) {
                room.push({
                    x: origin.x + forward.x * along + right.x * across,
                    y,
                    z: origin.z + forward.z * along + right.z * across,
                });
            }
        }
    }
    return { stairs, room };
}

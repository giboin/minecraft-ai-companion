import type { Position, WorldView } from './types.ts';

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

interface Geometry {
    /** Floor block of stair step `step` (1 = first step down); 0 is where the bot stood, -1 the block behind it. */
    stairFloor(step: number): Position;
    /** Floor block of the room column in slice `slice` (0 = nearest the stairs), `across` blocks to the right of the axis. */
    roomFloor(slice: number, across: number): Position;
    /** Leftmost column of a slice, as an offset from the axis. */
    readonly leftmost: number;
}

function geometry(spec: RoomSpec, site: Site): Geometry {
    const { origin } = site;
    const forward = FORWARD[site.facing];
    // Perpendicular to forward, to the right when looking forward.
    const right = { x: -forward.z, z: forward.x };
    const floor = origin.y - spec.depth;
    return {
        stairFloor: step => ({
            x: origin.x + forward.x * step,
            y: origin.y - Math.max(0, step),
            z: origin.z + forward.z * step,
        }),
        roomFloor: (slice, across) => {
            const along = spec.depth + 1 + slice;
            return {
                x: origin.x + forward.x * along + right.x * across,
                y: floor,
                z: origin.z + forward.z * along + right.z * across,
            };
        },
        leftmost: -Math.floor((spec.width - 1) / 2),
    };
}

const up = (position: Position, dy: number): Position => ({ ...position, y: position.y + dy });

/** Past this share of its roof open, a room is no room: it comes out in the open, on a slope or under the sky. */
const OPEN_ROOF = 0.25;

/** What makes a ceiling: solid ground, not the canopy of a tree, which leaves a room open to the sky beside it. */
export function coversOf(world: Pick<WorldView, 'solidCount' | 'blockAt'>): (position: Position) => boolean {
    return position => {
        if (world.solidCount([position]) !== 1) return false;
        const block = world.blockAt(position) ?? '';
        return !block.endsWith('_leaves') && !block.endsWith('_log');
    };
}

/** The share of the room's roof, the blocks right over it, that is not solid. */
export function openRoof(spec: RoomSpec, site: Site, solid: (position: Position) => boolean): number {
    const shape = geometry(spec, site);
    let open = 0;
    for (let slice = 0; slice < spec.length; slice++) {
        for (let across = shape.leftmost; across < shape.leftmost + spec.width; across++) {
            if (!solid(up(shape.roomFloor(slice, across), spec.height))) open++;
        }
    }
    return open / (spec.length * spec.width);
}

/**
 * Whether a room dug from this site would be under ground: null when it would, otherwise the
 * least depth that puts it there (null too when no depth does). Dug from the top of a slope, a
 * room six blocks down can stand in the open air beside the hill, every cell of it already empty.
 */
export function underGround(spec: RoomSpec, site: Site, solid: (position: Position) => boolean): { readonly open: number; readonly depth: number | null } | null {
    const open = openRoof(spec, site, solid);
    if (open <= OPEN_ROOF) return null;
    for (let depth = spec.depth + 1; depth <= ROOM_LIMITS.depth; depth++) {
        if (openRoof({ ...spec, depth }, site, solid) <= OPEN_ROOF) return { open, depth };
    }
    return { open, depth: null };
}

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

/**
 * The first water or lava touching a block to dig: digging it would let the liquid in, and the
 * digging stops there. The game holds every block of the chunks around, behind rock too, so this
 * is known before the first stroke.
 */
export function liquidBeside(spec: RoomSpec, site: Site, blockAt: (position: Position) => string | null): { readonly at: Position; readonly liquid: string } | null {
    const { stairs, room } = roomCells(spec, site);
    for (const cell of [...stairs, ...room]) {
        for (const [dx, dy, dz] of SIDES) {
            const at = { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
            const liquid = blockAt(at);
            if (liquid === 'water' || liquid === 'lava') return { at, liquid };
        }
    }
    return null;
}

/** What to tell the model of a room that would come out in the open. */
export function openGroundProblem(spec: RoomSpec, found: { readonly open: number; readonly depth: number | null }): string {
    const share = `${Math.round(found.open * 100)}% of its ceiling would be open`;
    return found.depth !== null
        ? `A room ${spec.depth} blocks down from here would not be under ground: ${share} (the ground slopes away, or it is level with the surface). With "depth": ${found.depth} it is.`
        : `A room cannot be dug under ground from here: ${share} at any depth. Ask the player for another spot.`;
}

export const cellKey = (position: Position): string => `${position.x},${position.y},${position.z}`;

/**
 * Blocks to clear, in digging order.
 *
 * The bot never digs under its feet: it goes down a staircase, one step forward and one
 * down per block of depth, then opens the room at the bottom, slice by slice away from the
 * stairs and from the ceiling down, so it always stands on ground it has already seen.
 */
export function roomCells(spec: RoomSpec, site: Site): { readonly stairs: Position[]; readonly room: Position[] } {
    const shape = geometry(spec, site);
    const stairs: Position[] = [];
    for (let step = 1; step <= spec.depth; step++) {
        // Four blocks per step. A step is entered from one block higher or lower, so the
        // passage measured along the slope is one less: three, enough to walk and jump up
        // without hitting the ceiling.
        for (let dy = STAIR_CLEARANCE; dy >= 0; dy--) stairs.push(up(shape.stairFloor(step), dy));
    }
    const room: Position[] = [];
    for (let slice = 0; slice < spec.length; slice++) {
        for (let across = shape.leftmost; across < shape.leftmost + spec.width; across++) {
            for (let dy = spec.height - 1; dy >= 0; dy--) room.push(up(shape.roomFloor(slice, across), dy));
        }
    }
    return { stairs, room };
}

/** Frame whose origin is the near-left floor corner of the room: right 0..width-1, up 0..height-1, forward 0..length-1. */
export function roomFrame(spec: RoomSpec, site: Site): { origin: Position; facing: Facing } {
    const shape = geometry(spec, site);
    return { origin: shape.roomFloor(0, shape.leftmost), facing: site.facing };
}

export interface FillColumn {
    /** Where to stand while filling: two steps closer to the way out, on ground not filled yet. */
    readonly stand: Position;
    /** Blocks to put back, from the bottom up. */
    readonly cells: readonly Position[];
}

/**
 * How to fill a room back without walling oneself in: the far end first, each slice from its
 * sides towards the axis, then the staircase from the bottom up. Only blocks listed in
 * `dug` are put back, so what was open air before the digging stays open.
 */
export function fillColumns(spec: RoomSpec, site: Site, dug: readonly Position[]): FillColumn[] {
    const shape = geometry(spec, site);
    const wasDug = new Set(dug.map(cellKey));
    const column = (floor: Position, height: number): Position[] => {
        const cells: Position[] = [];
        for (let dy = 0; dy < height; dy++) {
            const cell = up(floor, dy);
            if (wasDug.has(cellKey(cell))) cells.push(cell);
        }
        return cells;
    };
    /** The walk from a room column back to the surface, one column at a time. */
    const wayOut = (slice: number, across: number): Position[] => {
        const path: Position[] = [];
        for (let a = across; a !== 0; ) {
            a -= Math.sign(a);
            path.push(shape.roomFloor(slice, a));
        }
        for (let s = slice - 1; s >= 0; s--) path.push(shape.roomFloor(s, 0));
        for (let step = spec.depth; step >= -1; step--) path.push(shape.stairFloor(step));
        return path;
    };
    const twoStepsOut = (path: Position[]): Position => path[1] ?? path[0] ?? site.origin;

    const columns: FillColumn[] = [];
    for (let slice = spec.length - 1; slice >= 0; slice--) {
        const offsets = Array.from({ length: spec.width }, (_, index) => shape.leftmost + index);
        offsets.sort((a, b) => Math.abs(b) - Math.abs(a));
        for (const across of offsets) {
            columns.push({
                stand: twoStepsOut(wayOut(slice, across)),
                cells: column(shape.roomFloor(slice, across), spec.height),
            });
        }
    }
    for (let step = spec.depth; step >= 1; step--) {
        const path: Position[] = [];
        for (let s = step - 1; s >= -1; s--) path.push(shape.stairFloor(s));
        columns.push({ stand: twoStepsOut(path), cells: column(shape.stairFloor(step), STAIR_CLEARANCE + 1) });
    }
    return columns.filter(entry => entry.cells.length > 0);
}

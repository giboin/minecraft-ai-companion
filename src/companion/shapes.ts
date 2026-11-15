// Everything the bot can build comes down to one thing: a list of cells, each with the block
// it must hold ("air" = dug out). The functions here produce such lists; the executor only
// knows how to carry a list out. Adding a shape means adding a function here.
import type { Facing } from './room.ts';
import type { BlockName, Position } from './types.ts';

export interface PlannedCell extends Position {
    /** Block the cell must hold in the end; "air" means dug out. */
    readonly block: BlockName;
}

/** Where a shape is laid out: a starting block and the way "forward" points. */
export interface Frame {
    readonly origin: Position;
    readonly facing: Facing;
}

/** A box in frame coordinates [right, up, forward], both corners included. */
export interface Box {
    readonly block: BlockName;
    readonly from: readonly [number, number, number];
    readonly to: readonly [number, number, number];
}

export type Shape =
    /** One block: at the spot itself for something walk-through like a torch, right in front otherwise. */
    | { readonly kind: 'single' }
    /** Upright, right in front, centred, facing the spot. */
    | { readonly kind: 'wall'; readonly width: number; readonly height: number }
    /** Replaces the ground, centred on the spot. */
    | { readonly kind: 'floor'; readonly width: number; readonly length: number }
    | { readonly kind: 'pillar'; readonly height: number }
    /** Dug in front of the spot, going down. */
    | { readonly kind: 'hole'; readonly width: number; readonly length: number; readonly depth: number }
    /** A block of blocks in front of the spot; hollow keeps only walls, floor and roof. */
    | { readonly kind: 'box'; readonly width: number; readonly length: number; readonly height: number; readonly hollow: boolean }
    /** A nether portal right in front of the spot: an obsidian frame four wide and five high, sunk one block, then lit. */
    | { readonly kind: 'portal' }
    /** Free-form: boxes written by the model itself. */
    | { readonly kind: 'boxes'; readonly boxes: readonly Box[] }
    /** The enclosed space the bot perceives around the spot, filled in or lit. */
    | { readonly kind: 'space'; readonly mode: 'fill' | 'light' };

export const BUILD_LIMITS = { size: 16, cells: 600 } as const;

const FORWARD: Readonly<Record<Facing, { x: number; z: number }>> = {
    north: { x: 0, z: -1 },
    south: { x: 0, z: 1 },
    east: { x: 1, z: 0 },
    west: { x: -1, z: 0 },
};

/** Frame coordinates to world coordinates. */
export function toWorld(frame: Frame, right: number, up: number, forward: number): Position {
    const ahead = FORWARD[frame.facing];
    // Perpendicular to forward, to the right when looking forward.
    const side = { x: -ahead.z, z: ahead.x };
    return {
        x: frame.origin.x + ahead.x * forward + side.x * right,
        y: frame.origin.y + up,
        z: frame.origin.z + ahead.z * forward + side.z * right,
    };
}

function boxCells(frame: Frame, box: Box): PlannedCell[] {
    const cells: PlannedCell[] = [];
    const range = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const;
    const [r0, r1] = range(box.from[0], box.to[0]);
    const [u0, u1] = range(box.from[1], box.to[1]);
    const [f0, f1] = range(box.from[2], box.to[2]);
    for (let up = u0; up <= u1; up++) {
        for (let forward = f0; forward <= f1; forward++) {
            for (let right = r0; right <= r1; right++) cells.push({ ...toWorld(frame, right, up, forward), block: box.block });
        }
    }
    return cells;
}

/** Leftmost offset of something `width` wide centred on the axis. */
const leftOf = (width: number) => -Math.floor((width - 1) / 2);

/** Null when the shape is fine, otherwise what is wrong with it. */
export function shapeProblem(shape: Shape): string | null {
    const sizes: number[] =
        shape.kind === 'wall'
            ? [shape.width, shape.height]
            : shape.kind === 'floor'
              ? [shape.width, shape.length]
              : shape.kind === 'pillar'
                ? [shape.height]
                : shape.kind === 'hole'
                  ? [shape.width, shape.length, shape.depth]
                  : shape.kind === 'box'
                    ? [shape.width, shape.length, shape.height]
                    : [];
    if (sizes.some(size => !Number.isInteger(size) || size < 1 || size > BUILD_LIMITS.size)) {
        return `every dimension of a ${shape.kind} must be a whole number between 1 and ${BUILD_LIMITS.size}.`;
    }
    if (shape.kind === 'boxes') {
        if (shape.boxes.length === 0) return 'a "boxes" build needs at least one box.';
        const numbers = shape.boxes.flatMap(box => [...box.from, ...box.to]);
        if (numbers.some(n => !Number.isInteger(n) || Math.abs(n) > 32)) return 'box coordinates must be whole numbers between -32 and 32.';
    }
    return null;
}

/**
 * The cells of a shape. `block` is what the shape is made of; `passable` tells whether that
 * block can be walked through (a torch), which decides if a single block goes at the spot or in front.
 * Not for "space": that one comes from what the bot perceives, see `spaceCells`.
 */
export function shapeCells(shape: Exclude<Shape, { kind: 'space' }>, frame: Frame, block: BlockName, passable: boolean): PlannedCell[] {
    const box = (from: Box['from'], to: Box['to'], of: BlockName = block) => boxCells(frame, { block: of, from, to });
    switch (shape.kind) {
        case 'single':
            return passable ? box([0, 0, 0], [0, 0, 0]) : box([0, 0, 1], [0, 0, 1]);
        case 'wall': {
            const left = leftOf(shape.width);
            return box([left, 0, 1], [left + shape.width - 1, shape.height - 1, 1]);
        }
        case 'floor': {
            const left = leftOf(shape.width);
            const back = leftOf(shape.length);
            return box([left, -1, back], [left + shape.width - 1, -1, back + shape.length - 1]);
        }
        case 'pillar':
            return box([0, 0, 1], [0, shape.height - 1, 1]);
        case 'hole': {
            const left = leftOf(shape.width);
            return box([left, -1, 1], [left + shape.width - 1, -shape.depth, shape.length], 'air');
        }
        case 'box': {
            const left = leftOf(shape.width);
            const cells = box([left, 0, 1], [left + shape.width - 1, shape.height - 1, shape.length]);
            if (!shape.hollow) return cells;
            // Keep the shell only: the cells on a face of the box.
            const inner = new Set(
                boxCells(frame, { block, from: [left + 1, 1, 2], to: [left + shape.width - 2, shape.height - 2, shape.length - 1] })
                    .filter(() => shape.width > 2 && shape.height > 2 && shape.length > 2)
                    .map(cell => `${cell.x},${cell.y},${cell.z}`),
            );
            return cells.filter(cell => !inner.has(`${cell.x},${cell.y},${cell.z}`));
        }
        case 'portal': {
            const cells: PlannedCell[] = [];
            // The inside is two wide and three high. The bottom corners are left out; the top ones
            // are kept, as the top row has nothing else to rest against.
            for (const right of [0, 1]) {
                cells.push({ ...toWorld(frame, right, -1, 1), block: 'obsidian' }, { ...toWorld(frame, right, 3, 1), block: 'obsidian' });
                for (const up of [0, 1, 2]) cells.push({ ...toWorld(frame, right, up, 1), block: 'air' });
            }
            for (const right of [-1, 2]) for (const up of [0, 1, 2, 3]) cells.push({ ...toWorld(frame, right, up, 1), block: 'obsidian' });
            return cells;
        }
        case 'boxes': {
            // A later box overrides an earlier one on the cells they share.
            const byCell = new Map<string, PlannedCell>();
            for (const entry of shape.boxes) {
                for (const cell of boxCells(frame, entry)) byCell.set(`${cell.x},${cell.y},${cell.z}`, cell);
            }
            return [...byCell.values()];
        }
    }
}

/** Torches lit a block at 14 and lose one per block: one every six blocks keeps monsters from spawning. */
const TORCH_SPACING = 6;

/**
 * What to do with an open space the bot perceived (its walk-through cells).
 * Filling puts `block` everywhere; lighting puts torches on a grid over its floor,
 * the floor being the lowest cell of each column.
 */
export function spaceCells(space: readonly Position[], mode: 'fill' | 'light', block: BlockName, anchor: Position): PlannedCell[] {
    if (mode === 'fill') return space.map(cell => ({ ...cell, block }));
    const floors = new Map<string, Position>();
    for (const cell of space) {
        const key = `${cell.x},${cell.z}`;
        const lowest = floors.get(key);
        if (!lowest || cell.y < lowest.y) floors.set(key, cell);
    }
    const modulo = (n: number) => ((n % TORCH_SPACING) + TORCH_SPACING) % TORCH_SPACING;
    const onGrid = [...floors.values()].filter(
        cell => modulo(cell.x) === modulo(anchor.x) && modulo(cell.z) === modulo(anchor.z),
    );
    // A space too small or too crooked for the grid still gets one torch, as close to the anchor as possible.
    if (onGrid.length === 0) {
        const nearest = [...floors.values()].sort(
            (a, b) => Math.hypot(a.x - anchor.x, a.z - anchor.z) - Math.hypot(b.x - anchor.x, b.z - anchor.z),
        )[0];
        if (nearest) onGrid.push(nearest);
    }
    return onGrid.map(cell => ({ ...cell, block: 'torch' }));
}

/**
 * Working order. Digging comes first, from the top down, so nothing falls on the bot.
 * Placing goes from the bottom up, so every block has something to rest on, and from the
 * far side towards the bot, so it backs away from what it builds instead of being walled in.
 */
/** The cell inside a portal frame where the fire is lit: the first empty one above the sunk bottom row. */
export function portalHeart(frame: Frame): PlannedCell {
    return { ...toWorld(frame, 0, 0, 1), block: 'nether_portal' };
}

export function orderCells(cells: readonly PlannedCell[], from: Position): PlannedCell[] {
    const distance = (cell: Position) => Math.hypot(cell.x - from.x, cell.z - from.z);
    const digs = cells.filter(cell => cell.block === 'air').sort((a, b) => b.y - a.y || distance(a) - distance(b));
    const places = cells.filter(cell => cell.block !== 'air').sort((a, b) => a.y - b.y || distance(b) - distance(a));
    return [...digs, ...places];
}

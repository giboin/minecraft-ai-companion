// Everything the bot can build comes down to one thing: a list of cells, each with the block
// it must hold ("air" = dug out). The functions here produce such lists; the executor only
// knows how to carry a list out. Adding a shape means adding a function here.
import { DARK } from './bricks/light.ts';
import { type Crop, CROPS as ALL_CROPS, cropOfBlock } from './crops.ts';
import type { Facing } from './room.ts';
import type { BlockName, Position } from './types.ts';

export interface PlannedCell extends Position {
    /** Block the cell must hold in the end; "air" means dug out. */
    readonly block: BlockName;
    /** The item to put it down with, when it is not the block itself (wheat is sown with seeds). */
    readonly with?: string;
    /** Blocks the cell is just as good holding: ground that is fine as it is (grass or sand for sugar cane). */
    readonly accept?: readonly BlockName[];
    /** The neighbour it is put against, for what hangs on a side (cocoa on its log): the hands click that one. */
    readonly against?: Position;
    /** Which way it faces, for a block the game orients (a gate, stairs): the hands see to it when they put it down. */
    readonly facing?: Facing;
    /**
     * The state it must stand in, as the game names its properties (`half: top`, `axis: x`): put down so by the hands, and a
     * block of the right name in another state is broken and put back.
     */
    readonly state?: Readonly<Record<string, string>>;
    /** Put only where the cell is open (air, a liquid, what is walked through): what stands there solid is left as it is. */
    readonly only?: 'open';    /** Named as a family (any wood, any colour): another of its members standing there will do. */
    readonly any?: true;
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
    /** Which way the blocks face, in the frame: "forward" is away from the builder. */
    readonly facing?: Heading;
    /** The state the blocks stand in, as the game names it, written as if forward were north: turned with the frame (`stateToWorld`). */
    readonly state?: Readonly<Record<string, string>>;
    /** Put only where the cell is open (air, a liquid, what is walked through): what stands there solid is left as it is. */
    readonly only?: 'open';    /** Named as a family (any wood, any colour): another of its members standing there will do. */
    readonly any?: true;
}

export type Heading = 'forward' | 'back' | 'left' | 'right';

const TURNS: Readonly<Record<Heading, number>> = { forward: 0, right: 1, back: 2, left: 3 };
/** Clockwise seen from above. */
const CLOCKWISE: readonly Facing[] = ['north', 'east', 'south', 'west'];

/** A heading in a frame, as a direction in the world. */
export function headingToWorld(frame: Frame, heading: Heading): Facing {
    return CLOCKWISE[(CLOCKWISE.indexOf(frame.facing) + TURNS[heading]) % 4]!;
}

/**
 * A state written as if forward were north, as it stands in the frame: the directions a property names (a facing, an
 * axis, a sign's sixteen turns) are turned with it. What says nothing of a direction (`half`, `type`) is left alone.
 */
export function stateToWorld(frame: Frame, state: Readonly<Record<string, string>>): Record<string, string> {
    const turns = CLOCKWISE.indexOf(frame.facing);
    const turned: Record<string, string> = {};
    for (const [key, value] of Object.entries(state)) {
        const compass = CLOCKWISE.indexOf(value as Facing);
        if (compass >= 0) turned[key] = CLOCKWISE[(compass + turns) % 4]!;
        else if (key === 'axis' && turns % 2 === 1 && (value === 'x' || value === 'z')) turned[key] = value === 'x' ? 'z' : 'x';
        else if (key === 'rotation' && /^\d+$/.test(value)) turned[key] = String((Number(value) + 4 * turns) % 16);
        else turned[key] = value;
    }
    return turned;
}

export type Shape =
    /** One block: at the spot itself for something walk-through like a torch, right in front otherwise. */
    | { readonly kind: 'single' }
    /** Upright, right in front, centred, facing the spot. */
    | { readonly kind: 'wall'; readonly width: number; readonly height: number }
    /**
     * Replaces the ground, centred on the spot. Of a crop, a field: `dry` leaves out the water of
     * tilled earth (what is sown still grows, slower); a crop that cannot grow without water ignores it.
     */
    | { readonly kind: 'floor'; readonly width: number; readonly length: number; readonly dry?: true }
    | { readonly kind: 'pillar'; readonly height: number }
    /** Dug in front of the spot, going down. */
    | { readonly kind: 'hole'; readonly width: number; readonly length: number; readonly depth: number }
    /** A block of blocks in front of the spot; hollow keeps only walls, floor and roof. */
    | { readonly kind: 'box'; readonly width: number; readonly length: number; readonly height: number; readonly hollow: boolean }
    /** An upright rectangle in front of the spot, of which only the outline is built: a doorway, a window, a portal frame. */
    | { readonly kind: 'frame'; readonly width: number; readonly height: number }
    /** Free-form: boxes written by the model itself. */
    | { readonly kind: 'boxes'; readonly boxes: readonly Box[] }
    /** The enclosed space the bot perceives around the spot, filled in or lit. */
    | { readonly kind: 'space'; readonly mode: 'fill' | 'light' };

/** What is sown rather than placed, in a field the bot knows how to lay out. */
export const CROPS: ReadonlySet<BlockName> = new Set(ALL_CROPS.filter(crop => crop.plot !== null).map(crop => crop.block));

/** How far water runs along a level channel from where it was poured. */
const WATER_RUN = 8;

/**
 * The plan of a field: the ground under each plant, the water it needs, and the plant.
 * `width` runs across, `length` away from the builder; the field starts right in front.
 */
function fieldCells(crop: Crop, frame: Frame, width: number, length: number, irrigated: boolean): PlannedCell[] {
    const left = leftOf(width);
    const cells: PlannedCell[] = [];
    // A plant the game names differently while it is a shoot is fine as either.
    const plant = (across: number, along: number) => cells.push({ ...toWorld(frame, left + across, 0, 1 + along), block: crop.block, ...(crop.sprout ? { accept: [crop.block, crop.sprout] } : {}) });
    const under = (across: number, along: number) => toWorld(frame, left + across, -1, 1 + along);
    if (crop.plot === 'tilled') {
        // Tilled earth needs water within four blocks: one block of it every nine, in the middle when the field is small.
        const wet = (size: number) => (index: number) => (size <= 9 ? index === Math.floor((size - 1) / 2) : index % 9 === 4);
        const [wetAcross, wetAlong] = [wet(width), wet(length)];
        for (let across = 0; across < width; across++) {
            for (let along = 0; along < length; along++) {
                const water = irrigated && wetAcross(across) && wetAlong(along);
                // A stem puts its fruit on the ground beside it: every other row is left bare for it, with nothing standing there.
                if (crop.bears && across % 2 === 1 && !water) {
                    cells.push({ ...under(across, along), block: crop.bears.ground[0] ?? 'dirt', accept: crop.bears.ground });
                    cells.push({ ...toWorld(frame, left + across, 0, 1 + along), block: 'air', accept: ['air', crop.bears.fruit] });
                    continue;
                }
                cells.push({ ...under(across, along), block: water ? 'water' : 'farmland' });
                if (!water) plant(across, along);
            }
        }
        return cells;
    }
    if (crop.plot === 'bank') {
        // It only grows with water right beside its ground: a channel every third column, a row on
        // either side. The channel is dug, and water poured in at its near end runs down it; a
        // long channel gets more. One column wide would leave no room for water: it takes two.
        for (let across = 0; across < Math.max(2, width); across++) {
            for (let along = 0; along < length; along++) {
                if (across % 3 === 1) cells.push({ ...under(across, along), block: along % WATER_RUN === 0 ? 'water' : 'air' });
                else {
                    cells.push({ ...under(across, along), block: crop.ground[0] ?? 'dirt', accept: crop.ground });
                    plant(across, along);
                }
            }
        }
        return cells;
    }
    if (crop.plot === 'post') {
        // It hangs on the side of a post: one every third block each way, two blocks tall, a plant
        // on each side of each block of it, with room to walk round every post.
        const post = (index: number) => index % 3 === 1;
        const hold = crop.beside ?? [];
        for (let across = 0; across < Math.max(2, width); across++) {
            for (let along = 0; along < Math.max(2, length); along++) {
                const besidePost = (post(across) && (post(along - 1) || post(along + 1))) || (post(along) && (post(across - 1) || post(across + 1)));
                if (!(post(across) && post(along)) && !besidePost) continue;
                for (const up of [0, 1]) {
                    const cell = toWorld(frame, left + across, up, 1 + along);
                    if (besidePost) cells.push({ ...cell, block: crop.block });
                    else cells.push({ ...cell, block: hold[0] ?? 'jungle_log', accept: hold });
                }
            }
        }
        return cells;
    }
    if (crop.plot === 'trellis') {
        // It hangs under a beam: one every third column, two blocks up, held by a post at its near
        // end, a vine under each block of it past the post, with room to walk along either side.
        const beam = crop.under ?? [];
        const of = { block: beam[0] ?? 'cobblestone', accept: beam };
        for (let across = 0; across < Math.max(2, width); across++) {
            if (across % 3 !== 1) continue;
            for (let along = 0; along < Math.max(2, length); along++) {
                cells.push({ ...toWorld(frame, left + across, 2, 1 + along), ...of });
                if (along === 0) for (const up of [0, 1]) cells.push({ ...toWorld(frame, left + across, up, 1 + along), ...of });
                else cells.push({ ...toWorld(frame, left + across, 1, 1 + along), block: crop.block, ...(crop.sprout ? { accept: [crop.block, crop.sprout] } : {}) });
            }
        }
        return cells;
    }
    if (crop.plot === 'pond') {
        // A basin two deep, dug into the ground: a plant on the bottom of every cell, in water, and
        // water over it that it grows up into. Its floor is what the plant stands on, and so are its sides: the ground
        // around it where it is firm, filled in where it is not (on a slope, the downhill side), or the water runs out.
        const grown = [crop.block, ...(crop.sprout ? [crop.sprout] : [])];
        for (let across = -1; across <= width; across++) {
            for (let along = -1; along <= length; along++) {
                if (across >= 0 && across < width && along >= 0 && along < length) continue;
                if (crop.ground.length === 0) continue;
                for (const up of [-2, -1]) cells.push({ ...toWorld(frame, left + across, up, 1 + along), block: crop.ground[0]!, accept: crop.ground });
            }
        }
        for (let across = 0; across < width; across++) {
            for (let along = 0; along < length; along++) {
                if (crop.ground.length > 0) cells.push({ ...toWorld(frame, left + across, -3, 1 + along), block: crop.ground[0]!, accept: crop.ground });
                cells.push({ ...toWorld(frame, left + across, -2, 1 + along), block: crop.block, accept: grown });
                cells.push({ ...under(across, along), block: 'water', accept: ['water', ...grown] });
            }
        }
        return cells;
    }
    // A bed: the ground it needs under every plant, and nothing else.
    for (let across = 0; across < width; across++) {
        for (let along = 0; along < length; along++) {
            // What breaks with a neighbour beside it is planted every other cell, in a checkerboard.
            if (crop.apart && (across + along) % 2 === 1) continue;
            // What needs room to grow is planted every so many cells each way; what only grows as a
            // square, as whole squares that far apart: half a square at the edge would never grow.
            const side = crop.square ?? 1;
            const out = (index: number, size: number) => crop.every !== undefined && (index % crop.every >= side || index - (index % crop.every) + side > size);
            if (out(across, width) || out(along, length)) continue;
            // What stands on anything is put on the ground as it is.
            if (crop.ground.length > 0) cells.push({ ...under(across, along), block: crop.ground[0] ?? 'dirt', accept: crop.ground });
            plant(across, along);
        }
    }
    return cells;
}

/**
 * How big a build the bot takes on. `reach` is how far a box goes from the spot it is laid out at, any way: a drop that
 * leaves an enderman at one heart is 41 blocks and a half, from a tower's top to the slabs it lands on.
 */
export const BUILD_LIMITS = { size: 16, cells: 600, reach: 48 } as const;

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
    const state = box.state && stateToWorld(frame, box.state);
    for (let up = u0; up <= u1; up++) {
        for (let forward = f0; forward <= f1; forward++) {
            for (let right = r0; right <= r1; right++) cells.push({ ...toWorld(frame, right, up, forward), block: box.block, ...(box.facing ? { facing: headingToWorld(frame, box.facing) } : {}), ...(state ? { state } : {}), ...(box.only ? { only: box.only } : {}), ...(box.any ? { any: true as const } : {}) });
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
                    : shape.kind === 'frame'
                      ? [shape.width, shape.height]
                    : [];
    if (sizes.some(size => !Number.isInteger(size) || size < 1 || size > BUILD_LIMITS.size)) {
        return `every dimension of a ${shape.kind} must be a whole number between 1 and ${BUILD_LIMITS.size}.`;
    }
    if (shape.kind === 'boxes') {
        if (shape.boxes.length === 0) return 'a "boxes" build needs at least one box.';
        const numbers = shape.boxes.flatMap(box => [...box.from, ...box.to]);
        if (numbers.some(n => !Number.isInteger(n) || Math.abs(n) > BUILD_LIMITS.reach)) return `box coordinates must be whole numbers between -${BUILD_LIMITS.reach} and ${BUILD_LIMITS.reach}.`;
    }
    return null;
}

/**
 * The box a shape takes up, in frame coordinates [right, up, forward], both corners included:
 * what is looked for room for before building it. Null for a single block, which goes beside
 * the bot wherever it stands.
 */
export function shapeExtent(shape: Exclude<Shape, { kind: 'space' }>, block: BlockName): { min: [number, number, number]; max: [number, number, number] } | null {
    if (shape.kind === 'single') return null;
    // Facing north from the origin, right is +x, up is +y and forward is -z.
    const cells = shapeCells(shape, { origin: { x: 0, y: 0, z: 0 }, facing: 'north' }, block, false);
    if (cells.length === 0) return null;
    const coords = cells.map(cell => [cell.x, cell.y, -cell.z] as const);
    const bound = (pick: (...values: number[]) => number) => [0, 1, 2].map(axis => pick(...coords.map(c => c[axis]!))) as [number, number, number];
    return { min: bound(Math.min), max: bound(Math.max) };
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
            // A floor of a crop is a field: its ground, its water and its plants.
            const crop = cropOfBlock(block);
            if (crop?.plot) return fieldCells(crop, frame, shape.width, shape.length, shape.dry !== true);
            const back = leftOf(shape.length);
            return box([left, -1, back], [left + shape.width - 1, -1, back + shape.length - 1]);
        }
        case 'frame': {
            const left = leftOf(shape.width);
            const [right, top] = [left + shape.width - 1, shape.height - 1];
            const cells: PlannedCell[] = [];
            for (let across = left; across <= right; across++) {
                for (let up = 0; up <= top; up++) {
                    const edge = across === left || across === right || up === 0 || up === top;
                    cells.push({ ...toWorld(frame, across, up, 1), block: edge ? block : 'air' });
                }
            }
            return cells;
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
            // A shelter one can walk into: a doorway two blocks high in the middle of the wall facing the builder.
            const door = new Set(
                (shape.width >= 3 && shape.height >= 4 ? [toWorld(frame, 0, 1, 1), toWorld(frame, 0, 2, 1)] : []).map(cell => `${cell.x},${cell.y},${cell.z}`),
            );
            return cells
                .filter(cell => !inner.has(`${cell.x},${cell.y},${cell.z}`))
                .map(cell => (door.has(`${cell.x},${cell.y},${cell.z}`) ? { ...cell, block: 'air' } : cell));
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

/** A torch gives 14 and one level is lost per block: it keeps this far from it out of the dark. */
const TORCH_REACH = 14 - DARK;

/** The floor of a space: the lowest walk-through cell of each column, where one stands and a torch stands. */
function floorsOf(space: readonly Position[]): Position[] {
    const floors = new Map<string, Position>();
    for (const cell of space) {
        const key = `${cell.x},${cell.z}`;
        const lowest = floors.get(key);
        if (!lowest || cell.y < lowest.y) floors.set(key, cell);
    }
    return [...floors.values()];
}

/** Every floor cell of a space that is dark, as it is lit now. */
export function darkFloors(space: readonly Position[], lightAt: (cell: Position) => number | null): Position[] {
    return floorsOf(space).filter(cell => (lightAt(cell) ?? 0) < DARK);
}

/**
 * Where torches go so that no floor of the space stays dark: only where it is dark now, each
 * one where it brings the most dark floor into the light, the nearest to `from` among equals.
 * A space already lit gets none. How far a torch reaches is counted in blocks, as the light
 * spreads, so what a wall hides is found dark again when the space is looked at once more.
 */
export function torchCells(space: readonly Position[], lightAt: (cell: Position) => number | null, from: Position): PlannedCell[] {
    const reach = (a: Position, b: Position) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);
    const near = (cell: Position) => Math.hypot(cell.x - from.x, cell.y - from.y, cell.z - from.z);
    let dark = darkFloors(space, lightAt).sort((a, b) => near(a) - near(b));
    const torches: PlannedCell[] = [];
    while (dark.length > 0) {
        let best = dark[0]!;
        let lit = 0;
        for (const spot of dark) {
            const count = dark.filter(cell => reach(cell, spot) <= TORCH_REACH).length;
            if (count > lit) {
                best = spot;
                lit = count;
            }
        }
        torches.push({ ...best, block: 'torch' });
        dark = dark.filter(cell => reach(cell, best) > TORCH_REACH);
    }
    return torches;
}

/** Filling an open space the bot perceived (its walk-through cells): `block` everywhere. */
export function spaceCells(space: readonly Position[], block: BlockName): PlannedCell[] {
    return space.map(cell => ({ ...cell, block }));
}

/**
 * Working order. Digging comes first, from the top down, so nothing falls on the bot; begun from the foot of what is dug (a
 * staircase up out of a pit), from the bottom up, nearest first, as a player digs the steps they climb: top down, the bot
 * piled pillars to reach the top step and fell down its shaft. What would fall is never dug under (the rule of the hands).
 * Placing goes from the bottom up, so every block has something to rest on, and from the
 * far side towards the bot, so it backs away from what it builds instead of being walled in.
 * What `last` names (what would set a machine going) is put down after all the rest.
 */
export function orderCells(cells: readonly PlannedCell[], from: Position, last: (block: BlockName) => boolean = () => false): PlannedCell[] {
    const distance = (cell: Position) => Math.hypot(cell.x - from.x, cell.z - from.z);
    const digs = cells.filter(cell => cell.block === 'air');
    const ys = digs.map(cell => cell.y);
    const upward = digs.length > 0 && from.y < (Math.min(...ys) + Math.max(...ys)) / 2 - 1;
    digs.sort((a, b) => (upward ? a.y - b.y : b.y - a.y) || distance(a) - distance(b));
    const places = cells.filter(cell => cell.block !== 'air');
    return [...digs, ...placingOrder(places.filter(cell => !last(cell.block)), distance), ...placingOrder(places.filter(cell => last(cell.block)), distance)];
}

/**
 * Placements one after the other, each the nearest of those resting on what is already down: a block with nothing planned under
 * it that is on the lowest level, or touches one already put down. Laid level by level, the two pillars of an enderman farm, eight
 * blocks apart, were raised a block at a time each, the bot climbing a column beside one, coming down it and climbing the other,
 * for every block. With none resting (a block on the ground of the world, higher than the lowest), the lowest, the far side first.
 */
function placingOrder(cells: readonly PlannedCell[], distance: (cell: Position) => number): PlannedCell[] {
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const planned = new Set(cells.map(cell => key(cell.x, cell.y, cell.z)));
    const down = new Set<string>();
    const lowest = Math.min(...cells.map(cell => cell.y));
    const rests = (cell: PlannedCell) => {
        if (planned.has(key(cell.x, cell.y - 1, cell.z))) return down.has(key(cell.x, cell.y - 1, cell.z));
        if (cell.y === lowest) return true;
        return [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].some(([dx, dy, dz]) => down.has(key(cell.x + dx!, cell.y + dy!, cell.z + dz!)));
    };
    const left = [...cells];
    const order: PlannedCell[] = [];
    let previous: PlannedCell | undefined;
    while (left.length > 0) {
        const near = (cell: PlannedCell) => (previous ? Math.hypot(cell.x - previous.x, cell.y - previous.y, cell.z - previous.z) : -distance(cell));
        const resting = left.filter(rests);
        const pool = resting.length > 0 ? resting : left.filter(cell => cell.y === Math.min(...left.map(other => other.y)));
        const next = pool.reduce((best, cell) => (near(cell) < near(best) || (near(cell) === near(best) && cell.y < best.y) ? cell : best));
        left.splice(left.indexOf(next), 1);
        down.add(key(next.x, next.y, next.z));
        order.push(next);
        previous = next;
    }
    return order;
}

// Where a single thing goes down: a fire, a piece of furniture, a station. Read from the world
// around a frame or around the bot; nothing is decided here about what to put.
import { inAField } from '../crops.ts';
import { type Frame, toWorld } from '../shapes.ts';
import type { Position, WorldView } from '../types.ts';
import { AIR } from './model.ts';
import { FIRE_REACH } from '../fire.ts';

const HEARTH_REACH = 6;
/** How far from the bot a station may go down: still within reach of the hand. */
const STATION_REACH = 4;


/** Where a fire is lit: on the nearest obsidian with room above it (the foot of a portal frame), else on the ground in front. */
export function hearth(world: WorldView, frame: Frame): Position {
    const here = frame.origin;
    let best: { at: Position; distance: number } | null = null;
    for (let dx = -HEARTH_REACH; dx <= HEARTH_REACH; dx++) {
        for (let dz = -HEARTH_REACH; dz <= HEARTH_REACH; dz++) {
            for (let dy = -2; dy <= 2; dy++) {
                const under = { x: here.x + dx, y: here.y + dy - 1, z: here.z + dz };
                const at = { ...under, y: under.y + 1 };
                if (world.blockAt(under) !== 'obsidian' || world.solidCount([at]) === 1) continue;
                const distance = Math.hypot(dx, dy, dz);
                if (!best || distance < best.distance) best = { at, distance };
            }
        }
    }
    return best?.at ?? toWorld(frame, 0, 0, 1);
}

/** The largest portal frame the game lights, inside: how far a frame is looked for around a cell. */
const PORTAL_SPAN = 21;

/**
 * True when the cell lies inside a frame of obsidian: obsidian above it, and on both sides of it
 * along one axis. A fire lit there is a portal, or nothing: the fire alone is a portal that did
 * not form (something in the frame, a frame not closed) and burns out.
 */
export function insidePortalFrame(world: WorldView, at: Position): boolean {
    const obsidianFrom = (dx: number, dy: number, dz: number): boolean => {
        for (let step = 1; step <= PORTAL_SPAN; step++) {
            const block = world.blockAt({ x: at.x + dx * step, y: at.y + dy * step, z: at.z + dz * step });
            if (block === 'obsidian') return true;
            if (block === null || world.solidCount([{ x: at.x + dx * step, y: at.y + dy * step, z: at.z + dz * step }]) === 1) return false;
        }
        return false;
    };
    if (world.blockAt({ ...at, y: at.y - 1 }) !== 'obsidian' || !obsidianFrom(0, 1, 0)) return false;
    return (obsidianFrom(1, 0, 0) && obsidianFrom(-1, 0, 0)) || (obsidianFrom(0, 0, 1) && obsidianFrom(0, 0, -1));
}

/** A free cell in front of the frame, the nearest first: empty, with ground under it and headroom over it. */
export function freeSpot(world: WorldView, frame: Frame, long: boolean): Position {
    const solid = (position: Position) => world.solidCount([position]) === 1;
    const free = (position: Position) => !solid(position) && !solid({ ...position, y: position.y + 1 }) && (world.blockAt(position) ?? AIR).endsWith(AIR);
    for (const forward of [1, 2, 3]) {
        for (const right of [0, 1, -1, 2, -2]) {
            const spot = toWorld(frame, right, 0, forward);
            // A bed takes a second cell beyond its foot.
            if (free(spot) && solid({ ...spot, y: spot.y - 1 }) && (!long || free(toWorld(frame, right, 0, forward + 1)))) return spot;
        }
    }
    return toWorld(frame, 0, 0, 1);
}

/** What lies thin on the ground and is replaced by a block put there: a layer of snow. */
const THIN_COVER: ReadonlySet<string> = new Set(['snow']);

/**
 * Where to put a station down: a free cell beside the bot with ground under it, or failing that one
 * to dig out. Never a cell the work in hand wants open (`spared`): a table put down in the room being
 * dug is dug out again at once, and then wanted again, round and round.
 */
export function spotBeside(world: WorldView, turn: number, spared: (position: Position) => boolean = () => false): { at: Position; clear: Position[] } {
    const here = world.position();
    const around = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx = 0, dz = 0]) => ({ x: here.x + dx, y: here.y, z: here.z + dz }));
    // Not within reach of lava: a crafting table there catches fire, and the `kindling` rule refuses it.
    const hot = (side: Position): boolean => {
        for (let dx = -FIRE_REACH.across; dx <= FIRE_REACH.across; dx++) {
            for (let dz = -FIRE_REACH.across; dz <= FIRE_REACH.across; dz++) {
                for (let dy = -FIRE_REACH.above; dy <= FIRE_REACH.below; dy++) if (world.blockAt({ x: side.x + dx, y: side.y + dy, z: side.z + dz }) === 'lava') return true;
            }
        }
        return false;
    };
    // Nor against water: the cell is dug out when it is rock, and a dig beside water is refused.
    const wet = (side: Position): boolean =>
        [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]].some(([dx = 0, dy = 0, dz = 0]) => {
            const block = world.blockAt({ x: side.x + dx, y: side.y + dy, z: side.z + dz });
            return block === 'water' || block === 'lava';
        });
    const fit = (side: Position) => !spared(side) && !hot(side) && !wet(side);
    // In the middle of a wide room being dug, every side may be wanted open, or by a lava lake every
    // side may be too hot: then further out, ring by ring, within reach.
    let sides = around.filter(fit);
    for (let distance = 2; sides.length === 0 && distance <= STATION_REACH; distance++) {
        const ring: Position[] = [];
        for (let dx = -distance; dx <= distance; dx++) {
            for (let dz = -distance; dz <= distance; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) === distance) ring.push({ x: here.x + dx, y: here.y, z: here.z + dz });
            }
        }
        sides = ring.filter(fit);
    }
    if (sides.length === 0) sides = around;
    const solid = (position: Position) => world.solidCount([position]) === 1;
    const below = (position: Position) => ({ ...position, y: position.y - 1 });
    // A sheet of snow is no ground: what is put on it takes its place, as the game does when it is clicked. Taken for
    // ground, the enchanting table stood a block above the real one, and the shelves round it had nothing to stand on.
    const covered = (position: Position) => THIN_COVER.has(world.blockAt(position) ?? '');
    sides = sides.map(side => (covered(below(side)) && solid(below(below(side))) ? below(side) : side));
    // A station is not put down in a field: the `field` rule would refuse it, and the crop with it.
    const field = (position: Position) => inAField(world.blockAt(position), world.blockAt({ ...position, y: position.y - 1 }));
    const free = sides.filter(side => (covered(side) || !solid(side)) && solid(below(side)) && !covered(below(side)) && !field(side));
    const chosen = free[turn % Math.max(1, free.length)];
    if (chosen) return { at: chosen, clear: [] };
    const walled = sides.find(solid) ?? sides[0]!;
    return { at: walled, clear: [walled] };
}

/** A frame of an End portal, as the world tells it: where it is, and whether an eye sits in it. */
export interface EndFrame {
    readonly at: Position;
    readonly eye: boolean;
}

/** How far apart two frames of one portal can be, along x or z: from one side of the ring to the far corner of the other. */
const RING_SPAN = 4;

/**
 * The End portal the frames nearest the bot belong to: the middle of the ring they make (at their height, where the portal
 * opens), and how many of them still lack an eye. Null when no ring of twelve is there: a portal the game never opens.
 * `frames` is nearest first, as the world gives them.
 */
export function endPortalOf(frames: readonly EndFrame[], ring: number): { readonly at: Position; readonly missing: number } | null {
    const first = frames[0];
    if (!first) return null;
    const own = frames.filter(frame => frame.at.y === first.at.y && Math.abs(frame.at.x - first.at.x) <= RING_SPAN && Math.abs(frame.at.z - first.at.z) <= RING_SPAN);
    if (own.length !== ring) return null;
    const middle = (axis: 'x' | 'z') => Math.round(own.reduce((sum, frame) => sum + frame.at[axis], 0) / own.length);
    return { at: { x: middle('x'), y: first.at.y, z: middle('z') }, missing: own.filter(frame => !frame.eye).length };
}

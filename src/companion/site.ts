// Where to put something down. A player does not build on top of what is already there, nor
// across a tree or a pond: they look around for a clear, level patch and build there. This
// looks at the ground around a starting point and picks the nearest patch where the whole
// footprint fits, at the level the bot stands on. Pure: it only reads blocks.
import type { Facing } from './room.ts';
import { type Frame, type PlannedCell, toWorld } from './shapes.ts';
import type { BlockName, Position } from './types.ts';

/** The box a build takes up in its frame, [right, up, forward], both corners included. */
export interface Footprint {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
}

export interface Ground {
    /** Name of the block at a position, null when the area is not loaded. */
    blockAt(position: Position): BlockName | null;
    isWalkThrough(block: BlockName): boolean;
}

/** How far around the starting point a patch is looked for. */
export const SITE_RADIUS = 16;
/** Clear blocks kept around the footprint, so that two builds do not touch. */
const MARGIN = 1;
const LIQUIDS = new Set(['water', 'lava']);
/** Solid, but not ground: a canopy is no place to build, and nothing down there reaches it. */
const NOT_GROUND = /_leaves$/;
/** Most blocks the bot removes to make room at a spot it was told to build on. */
export const CLEAR_LIMIT = 200;
/** What holes in the ground are filled with. */
const FILL = 'dirt';

const isFree = (ground: Ground, block: BlockName | null) => block !== null && !LIQUIDS.has(block) && (block === 'air' || ground.isWalkThrough(block));

/** What to do with the ground before building: nothing, remove what stands in the footprint, or that and fill the holes under it. */
export type Terrain = 'none' | 'clear' | 'level';

/**
 * The cells to change to make room for a build at a given frame: what stands in the box of
 * the footprint, from the feet up, is dug out; with "level", what is missing under it is
 * filled in. `taken` are the cells the build itself decides on, as "right,up,forward": those
 * are left to it. Null when part of the area is not loaded, so nothing can be said.
 */
export function terrainCells(ground: Ground, frame: Frame, footprint: Footprint, taken: ReadonlySet<string>, mode: Exclude<Terrain, 'none'>): PlannedCell[] | null {
    const cells: PlannedCell[] = [];
    const top = Math.max(footprint.max[1], 1);
    for (let right = footprint.min[0]; right <= footprint.max[0]; right++) {
        for (let forward = footprint.min[2]; forward <= footprint.max[2]; forward++) {
            for (let up = mode === 'level' ? -1 : 0; up <= top; up++) {
                if (taken.has(`${right},${up},${forward}`)) continue;
                const at = toWorld(frame, right, up, forward);
                const block = ground.blockAt(at);
                if (block === null) return null;
                if (up === -1) {
                    if (isFree(ground, block) || LIQUIDS.has(block)) cells.push({ ...at, block: FILL });
                } else if (!isFree(ground, block) && !LIQUIDS.has(block)) cells.push({ ...at, block: 'air' });
            }
        }
    }
    return cells;
}

/**
 * The spot to stand on so that the footprint, laid out from there facing `facing`, lies on
 * level ground with nothing in the way. The starting point itself when it will do; otherwise
 * the nearest spot that does; when none is clear, the one with the least in the way.
 */
export function chooseSite(ground: Ground, start: Position, facing: Facing, footprint: Footprint, radius = SITE_RADIUS): Position {
    const height = Math.max(footprint.max[1] + 1, 2);
    const free = (block: BlockName | null) => isFree(ground, block);
    // One look per column, kept: candidates overlap a lot.
    const columns = new Map<string, boolean>();
    const blocked = (x: number, z: number): boolean => {
        const key = `${x},${z}`;
        let bad = columns.get(key);
        if (bad === undefined) {
            const under = ground.blockAt({ x, y: start.y - 1, z });
            bad = under === null || free(under) || LIQUIDS.has(under) || NOT_GROUND.test(under);
            for (let up = 0; !bad && up < height; up++) bad = !free(ground.blockAt({ x, y: start.y + up, z }));
            columns.set(key, bad);
        }
        return bad;
    };

    const inTheWay = (origin: Position): number => {
        const frame = { origin, facing };
        const a = toWorld(frame, footprint.min[0] - MARGIN, 0, footprint.min[2] - MARGIN);
        const b = toWorld(frame, footprint.max[0] + MARGIN, 0, footprint.max[2] + MARGIN);
        // The bot has to be able to stand where it builds from.
        let count = blocked(origin.x, origin.z) ? 1 : 0;
        for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) {
            for (let z = Math.min(a.z, b.z); z <= Math.max(a.z, b.z); z++) if (blocked(x, z)) count++;
        }
        return count;
    };

    const candidates: Position[] = [];
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) candidates.push({ x: start.x + dx, y: start.y, z: start.z + dz });
    }
    const far = (spot: Position) => Math.hypot(spot.x - start.x, spot.z - start.z);
    candidates.sort((one, other) => far(one) - far(other));

    let best = start;
    let least = Infinity;
    for (const candidate of candidates) {
        const count = inTheWay(candidate);
        if (count < least) [best, least] = [candidate, count];
        if (count === 0) break;
    }
    return best;
}

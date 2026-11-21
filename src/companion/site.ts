// Where to put something down. A player does not build on top of what is already there, nor
// across a tree or a pond: they look around for a clear, level patch and build there. This
// looks at the ground around a starting point and picks the nearest patch where the whole
// footprint fits, at the level the bot stands on. Pure: it only reads blocks.
import { inAField } from './crops.ts';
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
/** What a column is under: water and lava, and what grows in water, which fills its block with it. */
const LIQUIDS = new Set(['water', 'lava', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column']);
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

/** How far above and below the starting point the ground of a column is looked for: down from a tree top, up a small rise. */
const CLIMB = 4;
const DROP = 24;
/** Solid, but standing on the ground rather than being it: a trunk is walked round, not built on. */
const GROWS = /_(log|wood|stem|hyphae)$/;

/**
 * The spot to stand on so that the footprint, laid out from there facing `facing`, lies on
 * level ground with nothing in the way. Each column is judged on its own ground, wherever that
 * is: from a tree top the build goes down to the forest floor, not onto the canopy. The
 * starting point itself when it will do; otherwise the nearest spot that does; when none is
 * clear, the one with the least in the way. With `soil`, ground of another kind counts as in the way.
 * Null when no column around has any ground and water is why: a lake, the sea.
 */
export function chooseSite(ground: Ground, start: Position, facing: Facing, footprint: Footprint, radius = SITE_RADIUS, soil?: ReadonlySet<BlockName>): Position | null {
    const height = Math.max(footprint.max[1] + 1, 2);
    const free = (block: BlockName | null) => isFree(ground, block);
    // The level a column is walked on (the block above its ground), null when it has none: water,
    // a hole too deep, an area not loaded. One look per column, kept: candidates overlap a lot.
    const levels = new Map<string, number | null>();
    let wet = false;
    const levelOf = (x: number, z: number): number | null => {
        const key = `${x},${z}`;
        if (levels.has(key)) return levels.get(key)!;
        let level: number | null = null;
        // Ground has room above it: what lies inside the rock is no surface.
        let open = false;
        for (let y = start.y + CLIMB; y >= start.y - DROP; y--) {
            const block = ground.blockAt({ x, y, z });
            if (block !== null && LIQUIDS.has(block)) wet = true;
            if (block === null || LIQUIDS.has(block)) break;
            // A canopy and what holds it up are looked through, down to the ground under them.
            if (free(block) || NOT_GROUND.test(block) || GROWS.test(block)) {
                open = true;
                continue;
            }
            if (open) {
                // The surface nearest to the level the bot is on: a ceiling over its head, or the roof
                // above that, is no ground while there is a floor under it.
                if (level === null || Math.abs(y + 1 - start.y) < Math.abs(level - start.y)) level = y + 1;
                if (y + 1 <= start.y) break;
            }
            open = false;
        }
        levels.set(key, level);
        return level;
    };
    // In the way at a level: no ground right under it, or something standing where the build goes.
    const blocked = (x: number, z: number, level: number): boolean => {
        if (levelOf(x, z) !== level) return true;
        // A field is taken ground, though what grows on it can be walked through.
        if (inAField(ground.blockAt({ x, y: level, z }), ground.blockAt({ x, y: level - 1, z }))) return true;
        // What is sown wants its own ground: bare rock would have to be dug out and earth brought in.
        if (soil && !soil.has(ground.blockAt({ x, y: level - 1, z }) ?? '')) return true;
        for (let up = 0; up < height; up++) if (!free(ground.blockAt({ x, y: level + up, z }))) return true;
        return false;
    };

    const inTheWay = (origin: Position): number => {
        const frame = { origin, facing };
        const a = toWorld(frame, footprint.min[0] - MARGIN, 0, footprint.min[2] - MARGIN);
        const b = toWorld(frame, footprint.max[0] + MARGIN, 0, footprint.max[2] + MARGIN);
        // The bot has to be able to stand where it builds from.
        let count = blocked(origin.x, origin.z, origin.y) ? 1 : 0;
        for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) {
            for (let z = Math.min(a.z, b.z); z <= Math.max(a.z, b.z); z++) if (blocked(x, z, origin.y)) count++;
        }
        return count;
    };

    const candidates: Position[] = [];
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
            const x = start.x + dx;
            const z = start.z + dz;
            const level = levelOf(x, z);
            if (level !== null) candidates.push({ x, y: level, z });
        }
    }
    const far = (spot: Position) => Math.hypot(spot.x - start.x, spot.z - start.z) + Math.abs(spot.y - start.y) * 0.5;
    candidates.sort((one, other) => far(one) - far(other));

    // No ground anywhere and water in the way: a lake. (Rock every way is another matter: the build goes where the bot stands.)
    if (candidates.length === 0 && wet) return null;
    let best = start;
    let least = Infinity;
    for (const candidate of candidates) {
        const count = inTheWay(candidate);
        if (count < least) [best, least] = [candidate, count];
        if (count === 0) break;
    }
    return best;
}

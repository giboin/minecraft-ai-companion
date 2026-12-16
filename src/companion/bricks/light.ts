// Brick 15, continued: how lit a cell is. The one place where light is read.
//
// The game sends the light of a block with its chunk and leaves the rest to the client, which
// works light out again from every block that changes, as the game's own client does. The light
// the bot was sent is therefore never read: a roof built, a ceiling dug out, a torch put down or
// taken away since the chunk came are not in it. Light is worked out here from the blocks as
// they are now, the way the game spreads it:
//
//   - the sky gives 15 to every cell with nothing over it, and falls straight down without a loss;
//   - a light source gives what the game data says it emits (`emitLight`);
//   - from there light walks from cell to cell and loses, at each cell it enters, what that block
//     filters (`filterLight`: nothing for air or glass, one for leaves and water, all of it for
//     rock), and one level at least.
//
// How lit a cell is: the higher of the two. Night does not count: the sky's light is what the
// game stores, the same at noon and at midnight.
import { Vec3 } from 'vec3';
import type { BrickBot, Cell } from './types.ts';

/** Below this light level monsters spawn, and a player does not see: such a floor wants a torch. */
export const DARK = 8;
/**
 * A spawner makes its monsters where the light of the sources around is 11 or less, whatever the sky gives: from this
 * level on, the cell is quiet.
 */
export const SPAWNER_QUIET = 12;

/** The light of a cell, 0 to 15 each: what comes from the sky, what comes from the light sources around. */
export interface Light {
    readonly sky: number;
    readonly block: number;
}

const FULL = 15;
/** How far up a column is looked at for a roof: past that, it is the sky. */
const SKY_SCAN = 64;
/** What was worked out is kept this long, the world changing without the bot's doing; its own acts drop it at once. */
const LIGHT_MEMORY_MS = 300;
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

/**
 * Light the game data does not tell, because it hangs on the state of the block: what these give
 * once lit. A candle gives three for each one of its cell.
 */
const WHEN_LIT: Readonly<Record<string, number>> = {
    furnace: 13,
    blast_furnace: 13,
    smoker: 13,
    redstone_lamp: 15,
    redstone_ore: 9,
    deepslate_redstone_ore: 9,
};
const CANDLE = 3;
const BERRIES = 14;
const GLOW_LICHEN = 7;
/** What a block does to light: how much it gives, how much it takes from what goes through, which of its faces are whole. */
interface Optics {
    readonly emit: number;
    readonly filter: number;
    /** A bit for each of `SIDES` whose face is whole: light goes through such a block, but not through those faces. */
    readonly faces: number;
}
const ROCK: Optics = { emit: 0, filter: FULL, faces: 0 };

const EAST = 1, WEST = 2, UP = 4, DOWN = 8, SOUTH = 16, NORTH = 32;
const FACING: Readonly<Record<string, number>> = { east: EAST, west: WEST, south: SOUTH, north: NORTH };
/** The side a quarter turn left of each, looking towards it from above: what an inner stair's corner adds. */
const LEFT: Readonly<Record<string, string>> = { north: 'west', west: 'south', south: 'east', east: 'north' };
const RIGHT: Readonly<Record<string, string>> = { north: 'east', east: 'south', south: 'west', west: 'north' };

/**
 * Blocks the game data calls clear, and that stop light by their whole faces only, as the game
 * does with their shape: a slab by its base or its top, a stair by those and its back, tilled
 * earth, a path and a layer of snow by their base. Light goes round them through the rest.
 */
function facesOf(name: string, state: Record<string, unknown>): number {
    if (name.endsWith('_slab')) return state.type === 'double' ? -1 : state.type === 'top' ? UP : DOWN;
    if (name.endsWith('_stairs')) {
        const facing = String(state.facing ?? 'north');
        let faces = (state.half === 'top' ? UP : DOWN) | (String(state.shape ?? 'straight').startsWith('outer') ? 0 : (FACING[facing] ?? 0));
        if (state.shape === 'inner_left') faces |= FACING[LEFT[facing] ?? ''] ?? 0;
        if (state.shape === 'inner_right') faces |= FACING[RIGHT[facing] ?? ''] ?? 0;
        return faces;
    }
    if (name === 'farmland' || name === 'dirt_path') return DOWN;
    if (name === 'snow') return Number(state.layers ?? 1) >= 8 ? -1 : DOWN;
    return 0;
}

type Seen = { name: string; stateId?: number; boundingBox?: string; getProperties?: () => Record<string, unknown> };

function opticsOf(bot: BrickBot, block: Seen): Optics {
    const data = bot.registry.blocksByName[block.name] as { emitLight?: number; filterLight?: number } | undefined;
    const state = block.getProperties?.() ?? {};
    const faces = facesOf(block.name, state);
    // A block the data does not know lets light through when one can walk through it. One whole on every face is rock.
    const filter = faces === -1 ? FULL : (data?.filterLight ?? (block.boundingBox === 'empty' ? 0 : FULL));
    let emit = data?.emitLight ?? 0;
    if (state.lit === false) emit = 0;
    else if (state.lit === true && emit === 0) emit = block.name.endsWith('candle') ? CANDLE * Number(state.candles ?? 1) : (WHEN_LIT[block.name] ?? (block.name.endsWith('candle_cake') ? CANDLE : 0));
    else if (state.berries === true) emit = BERRIES;
    else if (block.name === 'glow_lichen') emit = GLOW_LICHEN;
    return { emit, filter, faces: faces === -1 ? 0 : faces };
}

/** What each state of a block does to light, by game data: it never changes. */
const byState = new WeakMap<object, Map<number, Optics>>();

interface Memory {
    readonly since: number;
    readonly cells: Map<string, Optics | null>;
    /** By column: from which height up there is nothing but sky, and the highest roof found. */
    readonly columns: Map<string, { clearFrom: number; roofAt: number }>;
    readonly lights: Map<string, Light>;
}
const memories = new WeakMap<BrickBot, Memory>();
const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;

function memoryOf(bot: BrickBot): Memory {
    const known = memories.get(bot);
    if (known && Date.now() - known.since < LIGHT_MEMORY_MS) return known;
    const fresh: Memory = { since: Date.now(), cells: new Map(), columns: new Map(), lights: new Map() };
    memories.set(bot, fresh);
    return fresh;
}

/** Drop what was worked out: the blocks have changed. The hands say so after every act. */
export function forgetLight(bot: BrickBot): void {
    memories.delete(bot);
}

/** What the block of a cell does to light, null when that part of the world is not loaded. */
function opticsAt(bot: BrickBot, memory: Memory, x: number, y: number, z: number): Optics | null {
    const key = keyOf(x, y, z);
    const known = memory.cells.get(key);
    if (known !== undefined) return known;
    const block = bot.blockAt(new Vec3(x, y, z), false) as Seen | null;
    let optics: Optics | null = null;
    if (block) {
        let states = byState.get(bot.registry);
        if (!states) byState.set(bot.registry, (states = new Map()));
        optics = block.stateId === undefined ? null : (states.get(block.stateId) ?? null);
        if (!optics) {
            optics = opticsOf(bot, block);
            if (block.stateId !== undefined) states.set(block.stateId, optics);
        }
    }
    memory.cells.set(key, optics);
    return optics;
}

/** Nothing over this cell that takes any light: the sky falls on it. What is not loaded counts as a roof. */
function underSky(bot: BrickBot, memory: Memory, x: number, y: number, z: number): boolean {
    const key = `${x},${z}`;
    let column = memory.columns.get(key);
    if (!column) memory.columns.set(key, (column = { clearFrom: Infinity, roofAt: -Infinity }));
    if (y >= column.clearFrom) return true;
    if (y < column.roofAt) return false;
    const game = bot.game as { minY?: number; height?: number } | undefined;
    const top = Math.min(y + SKY_SCAN, (game?.minY ?? -64) + (game?.height ?? 384) - 1);
    for (let up = y + 1; up <= top; up++) {
        const optics = opticsAt(bot, memory, x, up, z) ?? ROCK;
        if (optics.filter === 0 && !(optics.faces & (UP | DOWN))) continue;
        column.roofAt = Math.max(column.roofAt, up);
        return false;
    }
    column.clearFrom = y;
    return true;
}

/**
 * The light of a cell, from the sky and from the sources around, null when that part of the
 * world is not loaded. Searched backwards from the cell: every way light can come in is walked
 * up, the least costly first, until none left could bring more than what was found. What is
 * asked for says when that is: the search stops as soon as `settled` holds what it was after,
 * and the share it was not after may then be short of the truth.
 */
function search(bot: BrickBot, cell: Cell, asked: 'both' | 'most' | 'sky'): Light | null {
    const memory = memoryOf(bot);
    const key = keyOf(cell.x, cell.y, cell.z);
    // Both shares known is every answer known.
    const known = memory.lights.get(`both${key}`) ?? memory.lights.get(`${asked}${key}`);
    if (known) return known;
    const settled = (sky: number, block: number) => (asked === 'sky' ? sky : asked === 'most' ? Math.max(sky, block) : Math.min(sky, block));
    if (!opticsAt(bot, memory, cell.x, cell.y, cell.z)) return null;

    let sky = 0;
    let block = 0;
    // Cells by what light loses on its way from them to the cell asked about. No light comes from
    // further than fifteen cells: the least loss found for each is kept in a cube that wide.
    const byLoss: (readonly [number, number, number])[][] = Array.from({ length: FULL }, () => []);
    const SPAN = 2 * FULL + 1;
    const least = new Int8Array(SPAN * SPAN * SPAN).fill(FULL);
    const indexOf = (x: number, y: number, z: number) => ((x - cell.x + FULL) * SPAN + (y - cell.y + FULL)) * SPAN + (z - cell.z + FULL);
    least[indexOf(cell.x, cell.y, cell.z)] = 0;
    byLoss[0]!.push([cell.x, cell.y, cell.z]);
    for (let loss = 0; loss < FULL; loss++) {
        if (FULL - loss <= settled(sky, block)) break;
        for (const [x, y, z] of byLoss[loss]!) {
            if (least[indexOf(x, y, z)] !== loss) continue;
            const optics = opticsAt(bot, memory, x, y, z) ?? ROCK;
            block = Math.max(block, optics.emit - loss);
            // The sky's light is taken from by the very block it falls on (the top leaf of a tree).
            if (optics.filter < FULL && !(optics.faces & UP) && underSky(bot, memory, x, y, z)) sky = Math.max(sky, FULL - optics.filter - loss);
            // Light came into this cell from its neighbours, losing what this cell takes.
            const before = loss + Math.max(1, optics.filter);
            if (before >= FULL) continue;
            for (let side = 0; side < SIDES.length; side++) {
                const [dx, dy, dz] = SIDES[side]!;
                // Light came in through the face of this cell on that side, and out of the neighbour's face towards it.
                if (optics.faces & (1 << side)) continue;
                if (((opticsAt(bot, memory, x + dx, y + dy, z + dz) ?? ROCK).faces & (1 << (side ^ 1))) !== 0) continue;
                const index = indexOf(x + dx, y + dy, z + dz);
                if (least[index]! <= before) continue;
                least[index] = before;
                byLoss[before]!.push([x + dx, y + dy, z + dz]);
            }
        }
    }
    const light = { sky, block };
    memory.lights.set(`${asked}${key}`, light);
    return light;
}

/** The light of a cell, the sky's share and that of the sources each exact. Null when not loaded. */
export function lightOf(bot: BrickBot, cell: Cell): Light | null {
    return search(bot, cell, 'both');
}

/** How lit a cell is, 0 to 15: by the sky or by the light sources around, whichever gives more. Null when not loaded. */
export function lightAround(bot: BrickBot, cell: Cell): number | null {
    const light = search(bot, cell, 'most');
    return light && Math.max(light.sky, light.block);
}

/** What reaches a cell from the sky, 0 to 15: none is deep under ground. Null when not loaded. */
export function skyAround(bot: BrickBot, cell: Cell): number | null {
    return search(bot, cell, 'sky')?.sky ?? null;
}

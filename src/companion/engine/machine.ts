// A machine the player built (a mob farm, an iron farm, a field of cane with its pistons) and where to stand for it to run, as
// a player who leaves it on stands: close enough that the server keeps every part of it running, and for a farm of monsters,
// far enough from where they are made and near enough that they are made at all. Only game facts decide (`MOB_SPAWNING`,
// the server's simulation distance): which kind of machine it is, the bot does not need to know.
import type { GameData, Position, WorldView } from '../types.ts';
import { HURTS_UNDERFOOT, MOB_SPAWNING, NO_SPAWN_ON, OUTPUTS, SPAWNER, TERRAIN } from './knowledge.ts';

/** What a machine is read from: the blocks as they stand, their state, the light at a cell, sky and torches apart. */
export interface MachineView {
    blockAt(position: Position): string | null;
    stateAt?(position: Position): Readonly<Record<string, string>> | null;
    /** The light of a cell from the sky and from the sources around, apart; null when not loaded. */
    lightParts(position: Position): { readonly sky: number; readonly block: number } | null;
    isWalkThrough(block: string): boolean;
}

/** The machine as the world and the game data show it. */
export function machineView(world: WorldView, data: GameData): MachineView {
    return {
        blockAt: position => world.blockAt(position),
        stateAt: position => world.stateAt?.(position) ?? null,
        // Without the two apart, what lights a cell is taken for both: a lit cell is never counted dark.
        lightParts: position => {
            const parts = world.lightParts?.(position);
            if (parts !== undefined) return parts;
            const light = world.lightAt(position);
            return light === null ? null : { sky: light, block: light };
        },
        isWalkThrough: block => data.isWalkThrough(block),
    };
}

export interface Machine {
    /** How many blocks it is made of. */
    readonly blocks: number;
    /** The corners of the box it fills. */
    readonly min: Position;
    readonly max: Position;
    /** The cells of it where a monster can be made: the floors of a farm of them. */
    readonly spawns: readonly Position[];
    /** What its yield ends up in. */
    readonly outputs: readonly Position[];
    /** The spawners it is built round: each works only with a player near. */
    readonly spawners: readonly Position[];
}

/** How far from where it is shown a machine is looked for, and the most blocks it is read for. */
const REACH = 64;
const MOST_BLOCKS = 40_000;
/** How close to where it is shown a block of the machine has to be: the player stands in it or beside it. */
const SHOWN_WITHIN = 4;
/** How many of the cells where monsters are made are weighed: a big floor is sampled evenly. */
const MOST_SPAWNS = 800;
/** Round the machine, how far a spot to wait on is looked for: beside it first, then off it. */
const BESIDE = 3;
const OFF = 40;

const keyOf = (p: Position) => `${p.x},${p.y},${p.z}`;
const built = (block: string | null): block is string => block !== null && !TERRAIN.test(block);
const AIR = /^(air|cave_air|void_air)$/;

/**
 * The machine at `shown`: the blocks that are not the world's own and hold together with those within a few blocks of it.
 * Null when nothing built is there.
 */
export function readMachine(view: MachineView, shown: Position, dimension: string): Machine | null {
    const seen = new Set<string>();
    const queue: Position[] = [];
    const visit = (p: Position) => {
        const key = keyOf(p);
        if (seen.has(key) || Math.max(Math.abs(p.x - shown.x), Math.abs(p.y - shown.y), Math.abs(p.z - shown.z)) > REACH) return;
        seen.add(key);
        if (built(view.blockAt(p))) queue.push(p);
    };
    for (let dx = -SHOWN_WITHIN; dx <= SHOWN_WITHIN; dx++) for (let dy = -SHOWN_WITHIN; dy <= SHOWN_WITHIN; dy++) for (let dz = -SHOWN_WITHIN; dz <= SHOWN_WITHIN; dz++) visit({ x: shown.x + dx, y: shown.y + dy, z: shown.z + dz });
    // A farm dug round a spawner is mostly rock taken away: the spawner it works by is part of it, from as far as it works.
    const reach = SPAWNER.reach;
    for (let dx = -reach; dx <= reach; dx++) {
        for (let dy = -reach; dy <= reach; dy++) {
            for (let dz = -reach; dz <= reach; dz++) {
                const at = { x: shown.x + dx, y: shown.y + dy, z: shown.z + dz };
                if (Math.hypot(dx, dy, dz) <= reach && view.blockAt(at) === 'spawner') visit(at);
            }
        }
    }
    const cells: Position[] = [];
    while (queue.length > 0 && cells.length < MOST_BLOCKS) {
        const cell = queue.shift()!;
        cells.push(cell);
        // Corners and edges too: a tube of glass that goes down diagonally is one machine.
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (dx || dy || dz) visit({ x: cell.x + dx, y: cell.y + dy, z: cell.z + dz });
    }
    if (cells.length === 0) return null;
    const min = { x: Math.min(...cells.map(c => c.x)), y: Math.min(...cells.map(c => c.y)), z: Math.min(...cells.map(c => c.z)) };
    const max = { x: Math.max(...cells.map(c => c.x)), y: Math.max(...cells.map(c => c.y)), z: Math.max(...cells.map(c => c.z)) };
    const spawners = cells.filter(cell => view.blockAt(cell) === 'spawner');
    // Round a spawner, the dark is where it puts what it makes: no floor of the world's spawning, to stand away from.
    const bySpawner = (at: Position) => spawners.some(s => Math.abs(at.x - s.x) <= SPAWNER.spread && Math.abs(at.z - s.z) <= SPAWNER.spread && Math.abs(at.y - s.y) <= SPAWNER.height + 1);
    const spawns: Position[] = [];
    // A farm built round a spawner yields what the spawner makes: a pocket of the cave beside it, dark on a block of its walls, is
    // no floor of its own to stand far from (walled where caves opened, a farm had pockets on its roof, and nowhere to wait).
    for (let x = min.x; x <= max.x && spawners.length === 0; x++) {
        for (let z = min.z; z <= max.z; z++) {
            for (let y = min.y + 1; y <= max.y + 1; y++) {
                const at = { x, y, z };
                if (!bySpawner(at) && spawnsAt(view, at, dimension)) spawns.push(at);
            }
        }
    }
    const outputs = cells.filter(cell => OUTPUTS.test(view.blockAt(cell) ?? ''));
    return { blocks: cells.length, min, max, spawns, outputs, spawners };
}

/** True when the game can make a monster in this cell: a whole block under it that lets no light through, room, and dark. */
export function spawnsAt(view: MachineView, at: Position, dimension: string): boolean {
    const floor = { ...at, y: at.y - 1 };
    const under = view.blockAt(floor);
    if (under === null || view.isWalkThrough(under) || /^(water|lava)$/.test(under) || NO_SPAWN_ON.test(under)) return false;
    const state = view.stateAt?.(floor);
    if ((under.endsWith('_slab') && state?.type === 'bottom') || (under.endsWith('_stairs') && state?.half === 'bottom')) return false;
    if (!AIR.test(view.blockAt(at) ?? '') || !AIR.test(view.blockAt({ ...at, y: at.y + 1 }) ?? '')) return false;
    const light = view.lightParts(at);
    if (!light) return false;
    const most = MOB_SPAWNING.block[dimension] ?? 0;
    return light.block <= most && (dimension !== 'overworld' || light.sky <= MOB_SPAWNING.sky);
}

export type Stand =
    | { readonly ok: true; readonly at: Position; /** Of the cells where monsters are made, how many are within reach from there, 0 to 1. */ readonly spawning: number | null }
    /** Wider than the chunks the server runs round one player: `chunks` across, `most` at most. */
    | { readonly ok: false; readonly why: 'too_wide'; readonly chunks: number; readonly most: number }
    /** Nowhere round it to stand where it runs. */
    | { readonly ok: false; readonly why: 'nowhere' };

/**
 * Where to wait for the machine to run: a spot one can stand on, in the dark of no farm floor, from which every chunk of it is
 * run (`simulation` chunks round, square) and the most of its monster floors are within reach and out of the ring where none is
 * made, and within reach of the spawners it is built round; among the best, the place the player `marked` (where they strike
 * what comes down), else the one nearest what its yield ends up in, else the spot shown, else its middle.
 */
export function standFor(view: MachineView, machine: Machine, simulation: number, dimension: string, shown?: Position, marked = false): Stand {
    const chunk = (v: number) => Math.floor(v / 16);
    const across = Math.max(chunk(machine.max.x) - chunk(machine.min.x), chunk(machine.max.z) - chunk(machine.min.z)) + 1;
    if (across > 2 * simulation + 1) return { ok: false, why: 'too_wide', chunks: across, most: 2 * simulation + 1 };
    const runs = (at: Position) => {
        const [cx, cz] = [chunk(at.x), chunk(at.z)];
        return Math.max(Math.abs(cx - chunk(machine.min.x)), Math.abs(cx - chunk(machine.max.x)), Math.abs(cz - chunk(machine.min.z)), Math.abs(cz - chunk(machine.max.z))) <= simulation;
    };
    const step = Math.max(1, Math.ceil(machine.spawns.length / MOST_SPAWNS));
    const spawns = machine.spawns.filter((_, index) => index % step === 0);
    const spawnKeys = new Set(machine.spawns.map(keyOf));
    // The middle of a chunk, as the game measures across from it.
    const centre = (v: number) => chunk(v) * 16 + 8;
    const share = (at: Position): number | null => {
        if (spawns.length === 0) return null;
        const reached = spawns.filter(cell => {
            const d = Math.hypot(cell.x + 0.5 - (at.x + 0.5), cell.y - at.y, cell.z + 0.5 - (at.z + 0.5));
            return d > MOB_SPAWNING.near && d <= MOB_SPAWNING.far && Math.hypot(centre(cell.x) - (at.x + 0.5), centre(cell.z) - (at.z + 0.5)) <= MOB_SPAWNING.chunk;
        });
        return reached.length / spawns.length;
    };
    // From the player's head, as a spawner measures.
    const woken = (at: Position) => machine.spawners.every(s => Math.hypot(s.x - at.x, s.y + 0.5 - (at.y + 1.62), s.z - at.z) <= SPAWNER.reach);
    const target = machine.outputs[0] ?? shown ?? { x: (machine.min.x + machine.max.x) / 2, y: machine.min.y, z: (machine.min.z + machine.max.z) / 2 };
    const standable = (at: Position) => {
        const floor = view.blockAt({ ...at, y: at.y - 1 });
        if (floor === null || view.isWalkThrough(floor) || /^(water|lava)$/.test(floor) || HURTS_UNDERFOOT.test(floor)) return false;
        const feet = view.blockAt(at);
        const head = view.blockAt({ ...at, y: at.y + 1 });
        return feet !== null && head !== null && view.isWalkThrough(feet) && view.isWalkThrough(head) && !/^(water|lava|fire|soul_fire|powder_snow)$/.test(feet) && !HURTS_UNDERFOOT.test(feet) && !spawnKeys.has(keyOf(at));
    };
    // Beside the machine first, every cell; then off it, every other one. The spot shown is weighed in both.
    for (const [margin, stride] of [[BESIDE, 1], [OFF, 2]] as const) {
        let best: { at: Position; spawning: number | null; far: number } | null = null;
        const weigh = (at: Position) => {
            if (!runs(at) || !woken(at) || !standable(at)) return;
            const spawning = share(at);
            // A place the player marked comes before the nearest the yield: it is where they strike what comes down, by the
            // button they work the farm with. Waited for on its chest one block over, the bot had the button out of reach.
            // Where the player only stood when they asked is no such place.
            const far = marked && shown && keyOf(at) === keyOf(shown) ? -1 : Math.hypot(at.x - target.x, at.y - target.y, at.z - target.z);
            // More of the floors in reach first, by tenths: past that, the nearer the yield the better.
            const tenths = (value: number | null) => Math.round((value ?? 1) * 10);
            if (!best || tenths(spawning) > tenths(best.spawning) || (tenths(spawning) === tenths(best.spawning) && far < best.far)) best = { at, spawning, far };
        };
        if (shown) weigh(shown);
        for (let x = machine.min.x - margin; x <= machine.max.x + margin; x += stride) {
            for (let z = machine.min.z - margin; z <= machine.max.z + margin; z += stride) {
                for (let y = machine.min.y - margin; y <= machine.max.y + margin; y++) weigh({ x, y, z });
            }
        }
        const found = best as { at: Position; spawning: number | null } | null;
        // A spot that leaves most of the floors idle is no spot: further off may do better.
        if (found && (found.spawning === null || found.spawning >= 0.5)) return { ok: true, at: found.at, spawning: found.spawning };
    }
    return { ok: false, why: 'nowhere' };
}

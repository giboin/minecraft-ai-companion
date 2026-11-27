// The structure rules of the game, as cubiomes has them, in a WebAssembly module (seedtools.wasm,
// built by scripts/build-seed-wasm.sh from wasm/seedtools). One world per instance: the seed and
// the version of the game are given once, then the nearest structure of a kind is asked for.
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';

interface SeedtoolsExports {
    readonly memory: WebAssembly.Memory;
    _initialize(): void;
    seedtools_alloc(length: number): number;
    seedtools_init(major: number, minor: number, patch: number, seedLow: number, seedHigh: number): number;
    seedtools_slime_chunk(seedLow: number, seedHigh: number, chunkX: number, chunkZ: number): number;
    seedtools_kind_count(): number;
    seedtools_kind_name(index: number): number;
    seedtools_kind_dim(index: number): number;
    seedtools_locate(kind: number, x: number, z: number, radius: number, out: number): number;
    seedtools_dungeon_attempts(chunkX: number, chunkZ: number, out: number, max: number): number;
    seedtools_dungeon_fits(x: number, y: number, z: number, halfX: number, halfZ: number): number;
    seedtools_biome_at(dim: number, x: number, y: number, z: number): number;
    seedtools_biome_name(id: number): number;
}

export interface StructureKind {
    readonly name: string;
    /** "overworld", "the_nether" or "the_end": the dimension the structure is in, and its coordinates are those of. */
    readonly dimension: string;
}

export interface Structures {
    /** The kinds of structure this version of the game has. */
    readonly kinds: readonly StructureKind[];
    /**
     * The nearest of a kind to (x, z), within `radius` blocks, in the coordinates of its dimension; null when there is none.
     * `y` is given for what has a depth worth knowing (a dungeon).
     */
    locate(name: string, x: number, z: number, radius: number): { readonly x: number; readonly z: number; readonly y?: number } | null;
    /** Is this chunk a slime chunk? As cubiomes works it out from the seed. */
    slime(chunkX: number, chunkZ: number): boolean;
    /**
     * Where the game tries to put a monster room in a chunk: ten tries high up, four deep down. A
     * room is only made where the terrain there fits: about one attempt in 830 became one (see
     * wasm/seedtools/README.md); `dungeonFits` says which are likely. Null for a version whose
     * order of features is not known here: only 26.x was read from the game.
     */
    dungeonAttempts(chunkX: number, chunkZ: number): readonly DungeonAttempt[] | null;
    /**
     * Would the terrain the seed makes take this room? The game's own test, on the density function of the seed:
     * a solid floor and ceiling, and one to five ways in. The caves a carver cuts and the water of an aquifer
     * are not in it, so this is an estimate, not what the game will do.
     */
    dungeonFits(attempt: DungeonAttempt): boolean;
    /** The name of the biome of a dimension (the overworld's when left out) at a block ("swamp", "crimson_forest"...), null when the library has none there. */
    biomeAt(x: number, y: number, z: number, dimension?: string): string | null;
}

/** Where the game tries a monster room: its centre, and the half sizes of the room it would make. */
export interface DungeonAttempt {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly deep: boolean;
    readonly halfX: number;
    readonly halfZ: number;
}

const DIMENSIONS: Readonly<Record<number, string>> = { [-1]: 'the_nether', 0: 'overworld', 1: 'the_end' };
const DIMENSION_IDS: Readonly<Record<string, number>> = { the_nether: -1, overworld: 0, the_end: 1 };
/** The kind that is worked out from the terrain, not from a table of structures. */
export const DUNGEON = 'dungeon';
/**
 * How many chunks a search for a dungeon looks into at most: each one asks the terrain of the seed and its caves,
 * about ten milliseconds, and the bot waits meanwhile. Dungeons are one in some fifty chunks, so the nearest is
 * rarely further than a hundred and fifty blocks.
 */
const DUNGEON_CHUNKS = 300;

/** Larger than any version of the game: what cubiomes takes for "the newest it knows". */
const UNKNOWN_VERSION = 99;

let compiled: WebAssembly.Module | null = null;
const moduleOf = (): WebAssembly.Module => (compiled ??= new WebAssembly.Module(readFileSync(new URL('./seedtools.wasm', import.meta.url))));

/** "1.21.1" as three numbers; a version that is not written that way is taken for one newer than the library knows. */
function versionOf(text: string): [number, number, number] {
    const found = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(text.trim());
    return found ? [Number(found[1]), Number(found[2]), Number(found[3] ?? 0)] : [UNKNOWN_VERSION, 0, 0];
}

/** The world of a seed, for a version of the game. Null when the library does not know a version that old. */
export function openWorld(seed: bigint, version: string): Structures | null {
    const wasi = new WASI({ version: 'preview1' });
    const instance = new WebAssembly.Instance(moduleOf(), wasi.getImportObject() as WebAssembly.Imports);
    wasi.initialize(instance as Parameters<WASI['initialize']>[0]);
    const tools = instance.exports as unknown as SeedtoolsExports;
    const low = Number(BigInt.asUintN(32, seed));
    const high = Number(BigInt.asUintN(32, seed >> 32n));
    const [major, minor, patch] = versionOf(version);
    if (tools.seedtools_init(major, minor, patch, low, high) !== 0) return null;

    const text = (pointer: number): string => {
        const bytes = new Uint8Array(tools.memory.buffer, pointer);
        return new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0)));
    };
    const kinds: (StructureKind & { readonly index: number })[] = [];
    for (let index = 0; index < tools.seedtools_kind_count(); index++) {
        const dimension = DIMENSIONS[tools.seedtools_kind_dim(index)];
        // Structures this version of the game does not have are left out.
        if (dimension !== undefined) kinds.push({ name: text(tools.seedtools_kind_name(index)), dimension, index });
    }
    const out = tools.seedtools_alloc(8);
    const attemptsAt = tools.seedtools_alloc(6 * 4 * 20);
    const roomsKnown = major >= 26;
    const attemptsOf = (chunkX: number, chunkZ: number): readonly DungeonAttempt[] => {
        const count = tools.seedtools_dungeon_attempts(chunkX, chunkZ, attemptsAt, 20);
        const numbers = new Int32Array(tools.memory.buffer, attemptsAt, 6 * count);
        return Array.from({ length: count }, (_, index) => ({ x: numbers[6 * index]!, y: numbers[6 * index + 1]!, z: numbers[6 * index + 2]!, deep: numbers[6 * index + 3] === 1, halfX: numbers[6 * index + 4]!, halfZ: numbers[6 * index + 5]! }));
    };
    const fitsOf = (attempt: DungeonAttempt): boolean => tools.seedtools_dungeon_fits(attempt.x, attempt.y, attempt.z, attempt.halfX, attempt.halfZ) !== 0;
    const nearestDungeon = (x: number, z: number, radius: number) => {
        const home = { x: Math.floor(x / 16), z: Math.floor(z / 16) };
        let best: { x: number; y: number; z: number; away: number } | null = null;
        let looked = 0;
        for (let ring = 0; looked < DUNGEON_CHUNKS; ring++) {
            // The chunks of a ring are at least (ring - 1) chunks away.
            if (best && (ring - 1) * 16 >= best.away) break;
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dz = -ring; dz <= ring; dz++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
                    looked++;
                    for (const attempt of attemptsOf(home.x + dx, home.z + dz)) {
                        const away = Math.hypot(attempt.x - x, attempt.z - z);
                        if (away > radius || (best && away >= best.away) || !fitsOf(attempt)) continue;
                        best = { x: attempt.x, y: attempt.y, z: attempt.z, away };
                    }
                }
            }
        }
        return best ? { x: best.x, y: best.y, z: best.z } : null;
    };
    if (roomsKnown) kinds.push({ name: DUNGEON, dimension: 'overworld', index: -1 });
    return {
        kinds: kinds.map(({ name, dimension }) => ({ name, dimension })),
        locate(name, x, z, radius) {
            if (name === DUNGEON && roomsKnown) return nearestDungeon(x, z, radius);
            const kind = kinds.find(known => known.name === name);
            if (!kind || tools.seedtools_locate(kind.index, Math.round(x), Math.round(z), Math.round(radius), out) === 0) return null;
            // The memory may have grown, and moved: the view is made after the call.
            const found = new Int32Array(tools.memory.buffer, out, 2);
            return { x: found[0]!, z: found[1]! };
        },
        slime: (chunkX, chunkZ) => tools.seedtools_slime_chunk(low, high, chunkX, chunkZ) !== 0,
        dungeonAttempts: (chunkX, chunkZ) => (roomsKnown ? attemptsOf(chunkX, chunkZ) : null),
        dungeonFits: attempt => roomsKnown && fitsOf(attempt),
        biomeAt(x, y, z, dimension = 'overworld') {
            const id = tools.seedtools_biome_at(DIMENSION_IDS[dimension] ?? 0, Math.round(x), y, Math.round(z));
            if (id < 0) return null;
            const pointer = tools.seedtools_biome_name(id);
            return pointer === 0 ? null : text(pointer);
        },
    };
}

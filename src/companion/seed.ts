// What can be worked out of the world's seed, and the port the companion asks it through. The
// seed is never read from the game (a server does not tell it to a client): the player gives it,
// in the interface, and turns the option on. Without it, nothing here is asked.
//
// Slime chunks are worked out here, exactly, as the game does. The structures (villages,
// fortresses...) need the biomes, which only the world generator of the game can tell: they come
// from a module of their own (see the Seed port in types.ts) that plugs into the same port.
import { BIOME_HEIGHTS, NETHER_HEIGHTS } from './scarce.ts';
import type { Structures } from './seed_wasm.ts';
import type { Seed, SeedSpot } from './types.ts';

const MASK_48 = (1n << 48n) - 1n;
const MULTIPLIER = 0x5deece66dn;

/** java.util.Random, the generator the game seeds its chunks with: 48 bits, linear congruential. */
export class JavaRandom {
    private state: bigint;

    constructor(seed: bigint) {
        this.state = (seed ^ MULTIPLIER) & MASK_48;
    }

    private next(bits: number): number {
        this.state = (this.state * MULTIPLIER + 0xbn) & MASK_48;
        return Number(BigInt.asIntN(32, this.state >> (48n - BigInt(bits))));
    }

    /** Without a bound: any int, as the 32 bits the generator gives. */
    nextInt(bound?: number): number {
        if (bound === undefined) return this.next(32);
        if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
        for (;;) {
            const bits = this.next(31);
            const value = bits % bound;
            // The draws that would favour the small values are thrown away, as the game does.
            if (bits - value + (bound - 1) < 2 ** 31) return value;
        }
    }
}

/** java.lang.String.hashCode: what a seed typed as words (not a number) is turned into. */
export function stringHash(text: string): number {
    let hash = 0;
    for (let index = 0; index < text.length; index++) hash = (Math.imul(31, hash) + text.charCodeAt(index)) | 0;
    return hash;
}

/** The seed a player typed: a whole number as it is, anything else as the game takes it, by its hash. Null when nothing was typed. */
export function parseSeed(text: string): bigint | null {
    const typed = text.trim();
    if (typed.length === 0) return null;
    return /^-?\d+$/.test(typed) ? BigInt.asIntN(64, BigInt(typed)) : BigInt(stringHash(typed));
}

/** Is this chunk one where slimes spawn underground (below height 40)? One chunk in ten, by the game's own draw. */
export function isSlimeChunk(seed: bigint, chunkX: number, chunkZ: number): boolean {
    // The products wrap at 32 bits where the game has them as ints, and the third widens to 64 first.
    const sum =
        seed +
        BigInt(Math.imul(Math.imul(chunkX, chunkX), 0x4c1906)) +
        BigInt(Math.imul(chunkX, 0x5ac0db)) +
        BigInt(Math.imul(chunkZ, chunkZ)) * 0x4307a7n +
        BigInt(Math.imul(chunkZ, 0x5f24f));
    return new JavaRandom(BigInt.asIntN(64, sum) ^ 0x3ad8025fn).nextInt(10) === 0;
}

const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'] as const;

/** Which way to go for a spot, as a player says it: north is towards smaller z, east towards larger x. */
export function compass(dx: number, dz: number): string {
    // atan2 turns clockwise from east when z grows to the south: eight sectors of 45 degrees, centred on the points.
    const sector = Math.round(Math.atan2(dz, dx) / (Math.PI / 4));
    return COMPASS[((sector % 8) + 8) % 8] ?? 'east';
}

/** How far from the bot the seed is asked: more than a player walks to, less than the border of the world. */
export const LOCATE_RADIUS = 6000;

const CHUNK = 16;

/**
 * The slime chunk nearest to a spot, looked for ring by ring around the chunk it is in, up to
 * `radius` blocks. Its middle, at ground level: the spot a bot walks to and digs down from.
 */
export function nearestSlimeChunk(seed: bigint, near: { readonly x: number; readonly z: number }, radius: number): SeedSpot | null {
    const centre = { x: Math.floor(near.x / CHUNK), z: Math.floor(near.z / CHUNK) };
    const rings = Math.ceil(radius / CHUNK);
    let best: SeedSpot | null = null;
    for (let ring = 0; ring <= rings; ring++) {
        // A chunk of this ring is at least (ring - 1) chunks away, whatever the spot's place in its own chunk: no need to look on.
        if (best && (ring - 1) * CHUNK >= best.away) break;
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dz = -ring; dz <= ring; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
                const chunkX = centre.x + dx;
                const chunkZ = centre.z + dz;
                if (!isSlimeChunk(seed, chunkX, chunkZ)) continue;
                const x = chunkX * CHUNK + CHUNK / 2;
                const z = chunkZ * CHUNK + CHUNK / 2;
                const away = Math.hypot(x - near.x, z - near.z);
                if (away <= radius && (!best || away < best.away)) best = { kind: 'slime_chunk', x, z, dimension: 'overworld', away: Math.round(away) };
            }
        }
    }
    return best;
}

/** Between two samples of the biomes: a biome is far wider than this, a ring of samples cannot step over one. */
const BIOME_STEP = 48;
/** How far a biome is looked for: each sample costs the world generator some noise, and rings of them add up. */
export const BIOME_RADIUS = 3000;
/**
 * The nearest biome whose name holds one of the words, looked for ring by ring round a spot on a grid of `BIOME_STEP`
 * blocks, up to `radius`. A ring is looked at whole, so the spot given is the nearest of its ring, and the next
 * rings are not looked at.
 */
export function nearestBiome(biomeAt: (x: number, y: number, z: number) => string | null, words: readonly string[], near: { readonly x: number; readonly z: number }, radius: number, dimension = 'overworld'): SeedSpot | null {
    const wanted = words.map(word => word.toLowerCase());
    const matches = (x: number, z: number): string | null => {
        for (const y of dimension === 'overworld' ? BIOME_HEIGHTS : NETHER_HEIGHTS) {
            const name = biomeAt(x, y, z);
            if (name !== null && wanted.some(word => name.toLowerCase().includes(word))) return name;
        }
        return null;
    };
    const rings = Math.ceil(radius / BIOME_STEP);
    const home = { x: Math.round(near.x / BIOME_STEP) * BIOME_STEP, z: Math.round(near.z / BIOME_STEP) * BIOME_STEP };
    for (let ring = 0; ring <= rings; ring++) {
        let best: SeedSpot | null = null;
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dz = -ring; dz <= ring; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
                const x = home.x + dx * BIOME_STEP;
                const z = home.z + dz * BIOME_STEP;
                const away = Math.hypot(x - near.x, z - near.z);
                if (away > radius || (best && away >= best.away)) continue;
                const name = matches(x, z);
                if (name !== null) best = { kind: name, x, z, dimension, away: Math.round(away) };
            }
        }
        if (best) return best;
    }
    return null;
}

/** Nether blocks to a block of the overworld. */
const NETHER_SCALE = 8;
const SLIME = 'slime_chunk';

/**
 * What is only an estimate, and the words for it. The figures are from one world, 42 monster rooms read out of the
 * loaded chunks of seven areas, counted by hand (see wasm/seedtools/README.md): of the spots the test of the terrain
 * keeps, a little more than half had a room, and about three rooms in four were kept.
 */
const ESTIMATES: Readonly<Record<string, string>> = {
    dungeon: 'a monster room is only made where the terrain allows it, and the seed alone cannot tell that for sure: in a test, about 6 spots out of 10 had a room, and about 1 room in 4 was missed',
};

/**
 * The seed tools: slime chunks, worked out here, and, when the structure rules are given
 * (seed_wasm.ts), every structure of the version of the game. Without them only the slime chunks
 * are told of, and `kinds()` says so.
 */
export function createSeed(seed: bigint, structures: Structures | null = null): Seed {
    const dimensionOf = new Map((structures?.kinds ?? []).map(kind => [kind.name, kind.dimension]));
    return {
        kinds: () => [SLIME, ...dimensionOf.keys()],
        locate(kind, near, radius, from = 'overworld') {
            if (kind === SLIME) return from === 'overworld' ? nearestSlimeChunk(seed, near, radius) : null;
            const dimension = dimensionOf.get(kind);
            if (!structures || dimension === undefined) return null;
            // Where the spot is in the dimension of the structure: the nether is eight times smaller, the end has the one island to start from.
            const scale = (name: string) => (name === 'the_nether' ? NETHER_SCALE : 1);
            const start = dimension === from ? near : dimension === 'the_end' ? { x: 0, z: 0 } : { x: (near.x * scale(from)) / scale(dimension), z: (near.z * scale(from)) / scale(dimension) };
            let found: ReturnType<Structures['locate']>;
            try {
                found = structures.locate(kind, start.x, start.z, Math.max(1, Math.round(radius / scale(dimension))));
            } catch {
                // The module trapped (the stronghold of 1.16 does): a kind it cannot work out is no longer offered, and says nothing is found.
                dimensionOf.delete(kind);
                return null;
            }
            if (!found) return null;
            const away = Math.hypot(found.x - start.x, found.z - start.z) * scale(dimension);
            const estimate = ESTIMATES[kind];
            return { kind, x: found.x, z: found.z, dimension, away: Math.round(away), ...(found.y !== undefined ? { y: found.y } : {}), ...(estimate ? { estimate } : {}) };
        },
        // The biomes of the dimension the bot is in, at its own coordinates; the end has its own, which no habitat asks for.
        biome: (words, near, radius, dimension = 'overworld') => (structures ? nearestBiome((x, y, z) => structures.biomeAt(x, y, z, dimension), words, near, radius, dimension) : null),
    };
}

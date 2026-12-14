// Where the stronghold is: what the seed says, else what eyes of ender thrown by the bot pointed at. Pure: the engine and
// the dry run of validate.ts ask the same question here, and the throws themselves are a gesture (compositions/eye.ts).
import { LOCATE_RADIUS } from '../seed.ts';
import type { Seed } from '../types.ts';
import { END_PORTAL } from './knowledge.ts';
import type { Pos } from './model.ts';

/** The landmark an estimate from the eyes is kept as, in companion.json: the throws are not made again after a restart. */
export const STRONGHOLD_MARK = END_PORTAL.structure;

/** Where an eye of ender was let go, and which way it flew: across the ground, of length one. */
export interface EyeRay {
    readonly from: { readonly x: number; readonly z: number };
    readonly toward: { readonly x: number; readonly z: number };
}

/**
 * Two rays that cross ahead of both, as lines drawn on the ground: where they meet. Null when they run side by side (the
 * second throw was made along the line of the first) or meet behind one of the throws.
 */
export function crossRays(a: EyeRay, b: EyeRay): { readonly x: number; readonly z: number } | null {
    // a.from + s a.toward = b.from + t b.toward, solved for s and t.
    const det = a.toward.x * b.toward.z - a.toward.z * b.toward.x;
    // Two throws forty blocks apart, a thousand and more from the stronghold, part by two degrees: what is under a third of
    // one is the line itself, within what the flight of an eye tells (the game sends where it is to a 4096th of a block).
    if (Math.abs(det) < 0.005) return null;
    const dx = b.from.x - a.from.x;
    const dz = b.from.z - a.from.z;
    const s = (dx * b.toward.z - dz * b.toward.x) / det;
    const t = (dx * a.toward.z - dz * a.toward.x) / det;
    if (s < 0 || t < 0) return null;
    return { x: Math.round(a.from.x + s * a.toward.x), z: Math.round(a.from.z + s * a.toward.z) };
}

/**
 * The stronghold nearest a spot of the overworld: the seed's, else the last one the eyes pointed at (an estimate made again
 * from closer replaces the one before it), else none known.
 */
export function strongholdNear(near: Pos, seed: Seed | null | undefined, known: ((kind: string, dimension: string) => readonly { x: number; z: number }[]) | undefined): Pos | null {
    if (seed) {
        const spot = seed.locate(END_PORTAL.structure, near, LOCATE_RADIUS, END_PORTAL.from);
        if (spot && spot.dimension === END_PORTAL.from) return { x: spot.x, y: near.y, z: spot.z };
    }
    const marks = known?.(STRONGHOLD_MARK, END_PORTAL.from) ?? [];
    const last = marks[marks.length - 1];
    return last ? { x: last.x, y: near.y, z: last.z } : null;
}

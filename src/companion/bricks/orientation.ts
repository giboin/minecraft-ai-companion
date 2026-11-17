// How the game turns a block put down, from the look of whoever puts it down. A fact of the game,
// kept as a table: a gate, a door or stairs face the way the player looks; a furnace or a chest
// faces the player. Placing one the right way round is then a matter of looking the right way.
import type { Facing } from '../room.ts';

/** What sets the `facing` of a block when it is put down. */
type Orientation = 'look' | 'toward';

const ORIENTED: readonly (readonly [RegExp, Orientation])[] = [
    // A family name ("fence_gate", any wood) as well as one of its members ("oak_fence_gate").
    [/(^|_)(fence_gate|door|stairs|bed)$/, 'look'],
    [/^(furnace|blast_furnace|smoker|chest|trapped_chest|carved_pumpkin|jack_o_lantern|lectern)$|_glazed_terracotta$/, 'toward'],
];

export function orientationOf(block: string): Orientation | null {
    return ORIENTED.find(([pattern]) => pattern.test(block))?.[1] ?? null;
}

const OPPOSITE: Readonly<Record<Facing, Facing>> = { north: 'south', south: 'north', east: 'west', west: 'east' };
/** Mineflayer's yaw: 0 looks north, and it turns counter-clockwise seen from above. */
const YAW: Readonly<Record<Facing, number>> = { north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2 };

/** The yaw to put a block down with so that it faces `facing`; null when the game does not orient it. */
export function yawToFace(block: string, facing: Facing): number | null {
    const orientation = orientationOf(block);
    if (orientation === null) return null;
    return YAW[orientation === 'look' ? facing : OPPOSITE[facing]];
}

// How the game sets the state of a block put down, from where it is clicked and how the player
// looks. A fact of the game, kept as a table: stairs face the way the player looks and sit upside
// down when clicked high on a side; a furnace faces the player; a log lies along the face clicked;
// a ladder hangs on the block clicked; a standing sign turns in sixteenths of the look. Putting a
// block down in a given state is then a matter of choosing the face to click, where on it, and the
// look to click with (`placements`); what came is read back by the brick (`unlike`).
import type { Facing } from '../room.ts';

/** The state wanted of a block, as the game names its properties ("facing": "east", "half": "top"). */
export type BlockState = Readonly<Record<string, string>>;

/** A direction of the game, by name. */
export type Direction = Facing | 'up' | 'down';

/** A unit step, as a plain object (vec3 stays out of a table of the game). */
export interface Step {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

export const STEPS: Readonly<Record<Direction, Step>> = {
    down: { x: 0, y: -1, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    north: { x: 0, y: 0, z: -1 },
    south: { x: 0, y: 0, z: 1 },
    west: { x: -1, y: 0, z: 0 },
    east: { x: 1, y: 0, z: 0 },
};
const DIRECTIONS = Object.keys(STEPS) as Direction[];
const HORIZONTAL: ReadonlySet<Direction> = new Set(['north', 'south', 'east', 'west']);
export const OPPOSITE: Readonly<Record<Direction, Direction>> = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const CLOCKWISE: Readonly<Record<Facing, Facing>> = { north: 'east', east: 'south', south: 'west', west: 'north' };
const AXIS: Readonly<Record<Direction, 'x' | 'y' | 'z'>> = { north: 'z', south: 'z', east: 'x', west: 'x', up: 'y', down: 'y' };
/** Mineflayer's yaw: 0 looks north, and it turns counter-clockwise seen from above. */
const YAW: Readonly<Record<Facing, number>> = { north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2 };
/** A look a little down, as one looks at the ground before oneself: horizontal by its yaw, horizontal by its nearest direction too. */
export const AHEAD = -0.6;

/**
 * What sets the `facing` of a block when it is put down.
 * - `look`: the way the player looks (stairs, a door, a gate, a bed).
 * - `toward`: towards the player (a furnace, a chest).
 * - `aside`: a quarter turn clockwise from the look (an anvil lies across it).
 * - `toward6`: towards the player, up and down too, by the nearest of the six directions of the look (a dispenser, a piston, a barrel).
 * - `look6`: the nearest direction of the look itself, up and down too (an observer's face looks back at the player... its back does).
 * - `side`: away from the block clicked (a ladder, a torch on a wall, an end rod).
 * - `funnel`: towards the block clicked, never up (a hopper).
 * - `attached`: on a wall away from it, else on the floor or the ceiling the way the player looks (a button, a lever, a grindstone).
 * - `hatch`: away from a wall clicked, else towards the player (a trapdoor).
 */
type Orientation = 'look' | 'toward' | 'aside' | 'toward6' | 'look6' | 'side' | 'funnel' | 'attached' | 'hatch';

const ORIENTED: readonly (readonly [RegExp, Orientation])[] = [
    // A family name ("fence_gate", any wood) as well as one of its members ("oak_fence_gate").
    [/_trapdoor$|^trapdoor$/, 'hatch'],
    [/(^|_)(fence_gate|door|stairs|bed)$/, 'look'],
    [
        /^(repeater|comparator|furnace|blast_furnace|smoker|chest|trapped_chest|ender_chest|carved_pumpkin|jack_o_lantern|lectern|loom|stonecutter|beehive|bee_nest|end_portal_frame|chiseled_bookshelf|decorated_pot|crafter|vault|trial_spawner)$|_glazed_terracotta$/,
        'toward',
    ],
    [/^(chipped_|damaged_)?anvil$/, 'aside'],
    [/^(dispenser|dropper|piston|sticky_piston|barrel|command_block|chain_command_block|repeating_command_block)$/, 'toward6'],
    [/^observer$/, 'look6'],
    [/^hopper$/, 'funnel'],
    [/^(lever|grindstone)$|_button$/, 'attached'],
    [/^(ladder|end_rod|lightning_rod|tripwire_hook|wall_torch|soul_wall_torch|redstone_wall_torch|copper_wall_torch)$|_wall_(sign|hanging_sign|banner|head|skull|fan)$|amethyst_(bud|cluster)$/, 'side'],
];

/**
 * What stands on a wall but whose item stands on the floor too (a torch, a sign, a banner, a head, a coral fan): the game
 * takes the first of the directions the player looks along that it can stand in, so a look down at a low wall puts it on
 * the floor. It is put looking at the wall: a redstone torch on the face of a block at the feet came out standing.
 */
const BOTH_WAYS = /^(wall_torch|soul_wall_torch|redstone_wall_torch|copper_wall_torch)$|_wall_(sign|banner|head|skull|fan)$/;

export function orientationOf(block: string): Orientation | null {
    return ORIENTED.find(([pattern]) => pattern.test(block))?.[1] ?? null;
}

/** The yaw to put a block down with so that it faces `facing`, for the blocks the look alone turns; null for the others. */
export function yawToFace(block: string, facing: Facing): number | null {
    const orientation = orientationOf(block);
    if (orientation === 'look') return YAW[facing];
    if (orientation === 'toward') return YAW[OPPOSITE[facing] as Facing];
    if (orientation === 'aside') return YAW[(Object.keys(CLOCKWISE) as Facing[]).find(look => CLOCKWISE[look] === facing)!];
    return null;
}

/** One way to put a block down: the face clicked (`side`, from the block clicked towards the cell), where on it, and the look. */
export interface Placement {
    /** The face of the neighbour clicked: the cell is that way from it, the neighbour the other way. */
    readonly side: Direction;
    /** Where the face is clicked, 0 to 1 up its height (a side face only: high puts stairs and slabs on top). */
    readonly height: number;
    /** The look to click with; null when it does not matter (the block is looked at, as usual). */
    readonly yaw: number | null;
    readonly pitch: number;
    /** A slab made double: a second one put into the cell, onto the first. */
    readonly twice?: true;
}

/** The properties a placement sets; every other one (a stair's shape, a fence's arms, a chest's other half) follows from the neighbours. */
const SET_BY_PLACING: ReadonlySet<string> = new Set(['facing', 'half', 'type', 'axis', 'rotation', 'face', 'hanging']);

/**
 * The properties set by using the block once it stands, as a player does: each click moves it to the next value, round
 * and round. A door opens and shuts; a repeater's delay goes one to four ticks and back to one; a comparator compares or
 * subtracts; a lever is thrown; a note block goes up a semitone; a daylight detector turns to the night. Iron opens to
 * redstone only, and a lever's `powered` is its own: a door's or a repeater's follows from the circuit.
 */
const SET_BY_USE: readonly { readonly key: string; readonly blocks: RegExp; readonly values: readonly string[] }[] = [
    { key: 'open', blocks: /^(?!iron_)\w*(door|trapdoor|fence_gate)$/, values: ['false', 'true'] },
    { key: 'delay', blocks: /^repeater$/, values: ['1', '2', '3', '4'] },
    { key: 'mode', blocks: /^comparator$/, values: ['compare', 'subtract'] },
    { key: 'powered', blocks: /^lever$/, values: ['false', 'true'] },
    { key: 'note', blocks: /^note_block$/, values: Array.from({ length: 25 }, (_, note) => String(note)) },
    { key: 'inverted', blocks: /^daylight_detector$/, values: ['false', 'true'] },
];

/** The values a click goes round for that property of that block; null when using it does not set it. */
const usedFor = (key: string, block: string | undefined): readonly string[] | null =>
    SET_BY_USE.find(line => line.key === key && (block === undefined ? key === 'open' : line.blocks.test(block)))?.values ?? null;

/**
 * What of `want` a player sets on `block` by putting it down and then using it: the rest is the game's own business. Without
 * the block, only what putting down sets, and a door's `open`.
 */
export const settable = (want: BlockState, block?: string): BlockState =>
    Object.fromEntries(Object.entries(want).filter(([key, value]) => SET_BY_PLACING.has(key) || usedFor(key, block)?.includes(value)));

/** How many clicks take the property `key` of `block` from `has` to `want`; null when using it does not set it, or not to that. */
export function clicksTo(block: string, key: string, has: string, want: string): number | null {
    const values = usedFor(key, block);
    const from = values?.indexOf(has) ?? -1;
    const to = values?.indexOf(want) ?? -1;
    if (!values || from < 0 || to < 0) return null;
    return (to - from + values.length) % values.length;
}

/** True when `key` is set by using the block, not by how it is put down. */
export const setByUse = (key: string): boolean => SET_BY_USE.some(line => line.key === key);

/**
 * Of the properties a block has in the game, those a placement can be asked for, each with the values a way to put it
 * down (or a click on it after) gives: what an editor offers for the state of a block. `facing` is left out: a box has a field of its own for it.
 */
export function placedStates(block: string, properties: readonly { readonly name: string; readonly values: readonly string[] }[]): Record<string, string[]> {
    const found: Record<string, string[]> = {};
    for (const { name, values } of properties) {
        if (name === 'facing') continue;
        // What a click sets: every value it goes round.
        const used = usedFor(name, block);
        if (used) found[name] = values.filter(value => used.includes(value));
        if (!SET_BY_PLACING.has(name)) continue;
        const placed = values.filter(value => placements(block, { [name]: value }).length > 0);
        if (placed.length > 1) found[name] = placed;
    }
    return found;
}

/** A look that has one of the six directions nearest: straight up or down, else level that way. */
function lookAlong(direction: Direction): { yaw: number | null; pitch: number } {
    if (direction === 'up') return { yaw: null, pitch: Math.PI / 2 };
    if (direction === 'down') return { yaw: null, pitch: -Math.PI / 2 };
    return { yaw: YAW[direction as Facing], pitch: 0 };
}

/**
 * The ways to put `block` down in the state `want`, best first: one per face of a neighbour that may be clicked. Empty when
 * no way gives it (a state the table does not know how to get: the brick says so rather than guess). Doors' halves and beds'
 * heads are left out: the game puts them with the first half.
 */
export function placements(block: string, want: BlockState): Placement[] {
    const asked = settable(want, block);
    const orientation = orientationOf(block);
    const found: Placement[] = [];
    for (const side of DIRECTIONS) {
        let height = 0.5;
        let yaw: number | null = null;
        let pitch = AHEAD;
        let fits = true;
        let twice = false;
        // A look the state asks for; two asks for different looks cannot both be met.
        const look = (wanted: { yaw: number | null; pitch: number }) => {
            if (yaw !== null && wanted.yaw !== null && Math.abs(yaw - wanted.yaw) > 1e-9) fits = false;
            yaw = wanted.yaw ?? yaw;
            pitch = wanted.pitch;
        };
        const horizontal = HORIZONTAL.has(side);
        // Top or bottom: a side clicked high or low, the ceiling's underside, or the floor.
        const upper = (top: boolean) => {
            if (horizontal) height = top ? 0.75 : 0.25;
            else if ((side === 'down') !== top) fits = false;
        };
        for (const [key, value] of Object.entries(asked)) {
            if (key === 'facing') {
                const facing = value as Direction;
                if (!(facing in STEPS)) fits = false;
                else if (orientation === 'look' || orientation === 'toward' || orientation === 'aside') {
                    if (!HORIZONTAL.has(facing)) fits = false;
                    else look({ yaw: yawToFace(block, facing as Facing), pitch: AHEAD });
                } else if (orientation === 'toward6') look(lookAlong(OPPOSITE[facing]));
                else if (orientation === 'look6') look(lookAlong(facing));
                else if (orientation === 'side') {
                    fits &&= side === facing;
                    if (BOTH_WAYS.test(block) && HORIZONTAL.has(facing)) look({ yaw: YAW[OPPOSITE[facing] as Facing], pitch: AHEAD });
                }
                else if (orientation === 'funnel') fits &&= facing === 'down' ? !horizontal : horizontal && side === OPPOSITE[facing];
                else if (orientation === 'attached') {
                    // On a wall it faces away from it; on the floor or the ceiling, the way the player looks.
                    if (horizontal) fits &&= side === facing;
                    else if (HORIZONTAL.has(facing)) look({ yaw: YAW[facing as Facing], pitch: AHEAD });
                    else fits = false;
                } else if (orientation === 'hatch') {
                    if (horizontal) fits &&= side === facing;
                    else if (HORIZONTAL.has(facing)) look({ yaw: YAW[OPPOSITE[facing] as Facing], pitch: AHEAD });
                    else fits = false;
                } else fits = false;
            } else if (key === 'half') {
                // Stairs and trapdoors: top or bottom. A door's halves are its own.
                if (value === 'top' || value === 'bottom') upper(value === 'top');
                else if (value !== 'lower') fits = false;
            } else if (key === 'type') {
                // A slab: top or bottom, or double, a second one onto a bottom one.
                if (value === 'top' || value === 'bottom') upper(value === 'top');
                else if (value === 'double') {
                    upper(false);
                    twice = true;
                } else if (value !== 'single') fits = false;
            } else if (key === 'axis') fits &&= AXIS[side] === value;
            else if (key === 'face') fits &&= value === 'floor' ? side === 'up' : value === 'ceiling' ? side === 'down' : value === 'wall' && horizontal;
            else if (key === 'rotation') {
                // A standing sign, a banner or a head on the floor turns in sixteenths: towards the player, from the yaw.
                const sixteenth = Number(value);
                if (!Number.isInteger(sixteenth) || sixteenth < 0 || sixteenth > 15 || side !== 'up') fits = false;
                else look({ yaw: (-sixteenth * Math.PI) / 8, pitch: AHEAD });
            } else if (key === 'hanging') {
                // A lantern hangs when put up from below, against the ceiling, looking up.
                const hangs = value === 'true';
                fits &&= hangs ? side === 'down' : side === 'up';
                if (fits) look({ yaw: null, pitch: hangs ? Math.PI / 2 : -Math.PI / 2 });
            }
            // What a click sets (`open`, a repeater's `delay`...) is not the placing's: the brick uses what came.
        }
        if (fits) found.push({ side, height, yaw, pitch, ...(twice ? { twice: true as const } : {}) });
    }
    return found;
}

/** The properties of `want` that the block standing does not have, as "key: had, not wanted"; empty when it is as wanted. */
/** What stands the same turned half round. */
const EITHER_WAY = /_fence_gate$/;

export function unlike(want: BlockState, has: Readonly<Record<string, unknown>>, block?: string): string[] {
    return Object.entries(settable(want, block))
        .filter(([key, value]) => key in has && String(has[key]) !== value)
        // A gate turned round stands in the same wall and shuts the same gap: no player breaks it to turn it.
        .filter(([key, value]) => !(key === 'facing' && block !== undefined && EITHER_WAY.test(block) && (OPPOSITE as Readonly<Record<string, string>>)[value] === String(has[key])))
        .map(([key, value]) => `${key} ${String(has[key])}, not ${value}`);
}

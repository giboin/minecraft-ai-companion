import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BlockName, Position } from '../types.ts';
import { type CompanionBot, dimensionOf } from './shared.ts';

// What the bot has seen of the world, kept across restarts (Baritone's cache, ideas only: LGPL): the blocks worth coming
// back to, noted as their chunks load; the chunks a search looked over and found nothing in; where each kind of block was
// last used. As a player remembers the village with the anvil and the hills already walked for clay.

/** The blocks worth coming back to: rare, and not made in a minute. Beds go by their ending. */
export const NOTABLE: readonly BlockName[] = [
    'spawner', 'trial_spawner', 'enchanting_table', 'anvil', 'chipped_anvil', 'damaged_anvil', 'brewing_stand', 'smithing_table',
    'grindstone', 'lodestone', 'beacon', 'bell', 'conduit', 'respawn_anchor', 'nether_portal', 'end_portal_frame', 'end_portal',
    'end_gateway', 'dragon_egg', 'budding_amethyst', 'cauldron', 'composter', 'lectern', 'jukebox',
];
const isNotable = (name: string): boolean => NOTABLE.includes(name) || name.endsWith('_bed');

/** Blocks of a kind closer than this to one noted are the same thing (a bed's two halves, the frame of a portal). */
const SAME_THING = 4;
/** The most of one kind kept in a world: past it, the furthest from what is noted goes. */
const MAX_OF_A_KIND = 64;
/** The most chunks kept as looked over for one search: past it the oldest go. */
const MAX_LOOKED = 4000;
/** How far round the bot a chunk counts as looked over by a search: within the reach of its eyes (SCAN_RANGE) with a margin. */
export const LOOKED_REACH = 48;
/** Animals walk off and come back: a chunk looked over for them is worth another look after this long. */
const MOBS_FORGOTTEN_MS = 20 * 60_000;
/** Written at most this often: a chunk loads many times a second on a walk. */
const SAVE_DELAY_MS = 5_000;

interface World {
    /** Notable blocks by kind. */
    blocks: Record<BlockName, Position[]>;
    /** Per search (its kinds, sorted, joined), the chunks it looked over ("cx,cz") and when. */
    looked: Record<string, Record<string, number>>;
    /** Where each kind was last used. */
    used: Record<BlockName, Position>;
}

interface Stored {
    worlds: Record<string, World>;
}

interface Sightings {
    readonly path: string | null;
    data: Stored;
    timer: ReturnType<typeof setTimeout> | null;
}

const sightings = new WeakMap<CompanionBot, Sightings>();

const emptyWorld = (): World => ({ blocks: {}, looked: {}, used: {} });

function of(bot: CompanionBot): Sightings {
    let held = sightings.get(bot);
    if (!held) sightings.set(bot, (held = { path: null, data: { worlds: {} }, timer: null }));
    return held;
}

function world(bot: CompanionBot, dimension = dimensionOf(bot)): World {
    const { data } = of(bot);
    return (data.worlds[dimension] ??= emptyWorld());
}

function save(bot: CompanionBot): void {
    const held = of(bot);
    if (!held.path || held.timer) return;
    held.timer = setTimeout(() => {
        held.timer = null;
        if (!held.path) return;
        try {
            mkdirSync(dirname(held.path), { recursive: true });
            // Write then rename: a crash in the middle never leaves a truncated file.
            writeFileSync(`${held.path}.tmp`, JSON.stringify(held.data));
            renameSync(`${held.path}.tmp`, held.path);
        } catch (err) {
            console.error(`Could not write ${held.path}:`, err);
        }
    }, SAVE_DELAY_MS);
    held.timer.unref?.();
}

const chunkKey = (x: number, z: number): string => `${Math.floor(x) >> 4},${Math.floor(z) >> 4}`;
const searchKey = (kinds: readonly string[]): string => [...kinds].sort().join('|');

// ---- notable blocks ---------------------------------------------------------------

interface Section {
    readonly palette?: readonly number[];
    readonly data: { get(index: number): number };
}

/** The notable blocks of a loaded column, its notes in the world brought in line with them: what is gone is forgotten. */
export function noteColumn(bot: CompanionBot, cx: number, cz: number): void {
    const column = bot.world.getColumn(cx, cz) as { sections?: (Section | null)[] } | null;
    if (!column?.sections) return;
    const here = world(bot);
    const inColumn = (at: Position) => at.x >> 4 === cx && at.z >> 4 === cz;
    const before = new Set(Object.values(here.blocks).flat().filter(inColumn).map(at => `${at.x},${at.y},${at.z}`));
    // Everything noted in this column is seen afresh: what is no longer there is dropped below.
    for (const kind of Object.keys(here.blocks)) here.blocks[kind] = here.blocks[kind]!.filter(at => !inColumn(at));
    // In the game state since 1.18, missing from its type declarations.
    const minY = (bot.game as unknown as { minY: number }).minY ?? 0;
    const nameOf = (state: number): string | undefined => bot.registry.blocksByStateId[state]?.name;
    column.sections.forEach((section, sy) => {
        if (!section) return;
        if (section.palette && !section.palette.some(state => isNotable(nameOf(state) ?? ''))) return;
        for (let index = 0; index < 4096; index++) {
            const name = nameOf(section.data.get(index));
            if (!name || !isNotable(name)) continue;
            const at = { x: cx * 16 + (index & 15), y: sy * 16 + minY + (index >> 8), z: cz * 16 + ((index >> 4) & 15) };
            const kind = (here.blocks[name] ??= []);
            if (kind.some(other => Math.abs(other.x - at.x) + Math.abs(other.y - at.y) + Math.abs(other.z - at.z) < SAME_THING)) continue;
            kind.push(at);
            // Full, the one furthest from here goes: the spawners round where the bot was born pushed out every later one.
            if (kind.length > MAX_OF_A_KIND) {
                const far = (other: Position) => Math.hypot(other.x - at.x, other.z - at.z);
                kind.splice(kind.reduce((furthest, other, index) => (far(other) > far(kind[furthest]!) ? index : furthest), 0), 1);
            }
        }
    });
    const after = Object.values(here.blocks).flat().filter(inColumn).map(at => `${at.x},${at.y},${at.z}`);
    if (after.length !== before.size || after.some(key => !before.has(key))) save(bot);
}

/** The nearest notable block of one of the kinds this world holds, as last seen, within reach; null when none was seen. */
export function rememberedNear(bot: CompanionBot, kinds: readonly BlockName[], within: number): { kind: BlockName; at: Position } | null {
    const { x, y, z } = bot.entity.position;
    const blocks = world(bot).blocks;
    let best: { kind: BlockName; at: Position; far: number } | null = null;
    for (const kind of kinds) {
        for (const at of blocks[kind] ?? []) {
            const far = Math.hypot(at.x - x, at.y - y, at.z - z);
            if (far <= within && (!best || far < best.far)) best = { kind, at, far };
        }
    }
    return best && { kind: best.kind, at: best.at };
}

/** Nothing of it is left where it was noted: no going back there. */
export function forgetNotable(bot: CompanionBot, kind: BlockName, at: Position): void {
    const blocks = world(bot).blocks;
    const near = (other: Position) => Math.abs(other.x - at.x) + Math.abs(other.y - at.y) + Math.abs(other.z - at.z) < SAME_THING;
    if (!blocks[kind]?.some(near)) return;
    blocks[kind] = blocks[kind]!.filter(other => !near(other));
    save(bot);
}

// ---- chunks looked over ---------------------------------------------------------------

/** The chunks round the bot are looked over by a search for these kinds: none of them was in sight there. */
export function noteLookedOver(bot: CompanionBot, kinds: readonly string[]): void {
    const looked = (world(bot).looked[searchKey(kinds)] ??= {});
    const { x, z } = bot.entity.position;
    const now = Date.now();
    for (let dx = -LOOKED_REACH; dx <= LOOKED_REACH; dx += 16) {
        for (let dz = -LOOKED_REACH; dz <= LOOKED_REACH; dz += 16) {
            // The chunk's middle within reach: its blocks were in sight for most of it.
            const key = chunkKey(x + dx, z + dz);
            const [cx, cz] = key.split(',').map(Number) as [number, number];
            if (Math.hypot(cx * 16 + 8 - x, cz * 16 + 8 - z) > LOOKED_REACH) continue;
            delete looked[key];
            looked[key] = now;
        }
    }
    // Insertion order is age: the oldest are dropped first.
    const keys = Object.keys(looked);
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_LOOKED))) delete looked[key];
    save(bot);
}

/** True when a search for these kinds already looked over the chunk of this spot and found nothing there. */
export function lookedOver(bot: CompanionBot, kinds: readonly string[], spot: { readonly x: number; readonly z: number }, mobs: boolean): boolean {
    const at = world(bot).looked[searchKey(kinds)]?.[chunkKey(spot.x, spot.z)];
    return at !== undefined && (!mobs || Date.now() - at < MOBS_FORGOTTEN_MS);
}

/** What the bot finds of these kinds is no longer nothing: the chunks it looked over for them are worth looking at again. */
export function forgetLookedOver(bot: CompanionBot, kinds: readonly string[]): void {
    const looked = world(bot).looked;
    if (!(searchKey(kinds) in looked)) return;
    delete looked[searchKey(kinds)];
    save(bot);
}

// ---- where each kind was last used ---------------------------------------------------------------

/** Where a kind of block was used: as a player remembers the river they filled their bucket at. */
export function remember(bot: CompanionBot, kind: BlockName, at: Position): void {
    world(bot).used[kind] = { x: at.x, y: at.y, z: at.z };
    save(bot);
}

/** Where a kind was last used in this world, or undefined. */
export function lastSeen(bot: CompanionBot, kind: BlockName): Position | undefined {
    return world(bot).used[kind];
}

/** Nothing of it is left where it was used: no going back there. */
export function forgetSeen(bot: CompanionBot, kind: BlockName): void {
    if (!(kind in world(bot).used)) return;
    delete world(bot).used[kind];
    save(bot);
}

// ---- kept across restarts ---------------------------------------------------------------

/**
 * Read what was seen before from the file, note the notable blocks of every column as it loads, and keep it all in the
 * file from now on. Without a path the sightings only last as long as the process.
 */
export function keepSightings(bot: CompanionBot, path: string | null): void {
    const held = of(bot);
    if (path && existsSync(path)) {
        try {
            const read = JSON.parse(readFileSync(path, 'utf8')) as Partial<Stored>;
            for (const [dimension, stored] of Object.entries(read.worlds ?? {})) held.data.worlds[dimension] = { ...emptyWorld(), ...stored };
        } catch (err) {
            console.error(`Could not read ${path}, starting with nothing seen:`, err);
        }
    }
    sightings.set(bot, { ...held, path });
    const note = (cx: number, cz: number) => {
        try {
            noteColumn(bot, cx, cz);
        } catch (err) {
            console.error('[sightings] a column could not be read:', err);
        }
    };
    bot.on('chunkColumnLoad', (corner: { x: number; z: number }) => note(corner.x >> 4, corner.z >> 4));
    // And the columns loaded already, as the bot joined: the ones it stands on come first. Left out, the spawners of trial
    // chambers right under where it came in were never noted, and a search for them walked off in a spiral.
    const loaded = (bot.world as unknown as { getColumns?: () => { chunkX: string; chunkZ: string }[] }).getColumns?.() ?? [];
    for (const { chunkX, chunkZ } of loaded) note(Number(chunkX), Number(chunkZ));
}

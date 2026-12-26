// Bricks 14 to 17: time, perception and words.
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import { lightAround } from './light.ts';
import { menaceOf } from '../threats.ts';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

/** Brick 14: let time pass, for `ms`, or until something becomes true (a furnace done, a crop grown, day). */
export async function wait(bot: BrickBot, until: number | (() => boolean), timeoutMs = 60_000): Promise<Done> {
    if (typeof until === 'number') {
        await sleep(until);
        return bot.interrupt_code ? failed('interrupted') : done;
    }
    const started = Date.now();
    while (!until()) {
        if (bot.interrupt_code) return failed('interrupted');
        if (Date.now() - started > timeoutMs) return failed('refused', 'it did not happen in time');
        await sleep(200);
    }
    return done;
}

export interface Glance {
    readonly at: Cell;
    readonly health: number;
    readonly food: number;
    /** Breath left, out of 20. */
    readonly air: number;
    /** How lit the spot is, 0 to 15, as `light.ts` works it out. */
    readonly light: number;
    readonly night: boolean;
    readonly inHand: string | null;
}

/** Brick 15: look at oneself and at where one stands. What is around is read with `blockAt` and `creatures`. */
export function look(bot: BrickBot): Glance {
    const { x, y, z } = bot.entity.position;
    const at = { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) };
    return {
        at,
        health: Math.round(bot.health),
        food: Math.round(bot.food),
        air: Math.round(bot.oxygenLevel ?? 20),
        light: lightAround(bot, at) ?? 15,
        night: bot.time.timeOfDay >= 13000,
        inHand: bot.heldItem?.name ?? null,
    };
}

/** Brick 15, continued: the name of the block in a cell, null when that part of the world is not loaded. */
export function blockAt(bot: BrickBot, cell: Cell): string | null {
    return bot.blockAt(new Vec3(cell.x, cell.y, cell.z))?.name ?? null;
}

/** Brick 15, continued: the creatures of some kinds within range, nearest first. */
export function creatures(bot: BrickBot, kinds: readonly string[], range: number) {
    const here = bot.entity.position;
    return Object.values(bot.entities)
        .filter(entity => entity !== bot.entity && entity.name !== undefined && kinds.includes(entity.name) && entity.position.distanceTo(here) <= range)
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here));
}

/** Brick 16: say something in the chat. */
/**
 * Is this animal a young one? The game sends its "baby" flag only for the young, at an index that
 * depends on the version: read by its name from the game data, not by its number.
 */
export function isYoung(bot: { registry?: { entitiesByName?: Record<string, { metadataKeys?: readonly string[] }> } }, entity: { name?: string; metadata?: unknown[] }): boolean {
    const keys = entity.name ? bot.registry?.entitiesByName?.[entity.name]?.metadataKeys : undefined;
    const index = keys?.indexOf('baby') ?? -1;
    return entity.metadata?.[index >= 0 ? index : 16] === true;
}

/**
 * The trade of a villager, as its clothes show it: "cleric", "librarian"..., "none" for one without a workstation, undefined for
 * anything else. The game sends the profession as its number in a registry no data file lists, in the order the game registers them.
 */
const PROFESSIONS = ['none', 'armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'nitwit', 'shepherd', 'toolsmith', 'weaponsmith'];
export function professionOf(bot: { registry?: { entitiesByName?: Record<string, { metadataKeys?: readonly string[] }> } }, entity: { name?: string; metadata?: unknown[] }): string | undefined {
    if (entity.name !== 'villager') return undefined;
    const index = bot.registry?.entitiesByName?.villager?.metadataKeys?.indexOf('villager_data') ?? -1;
    const data = index >= 0 ? (entity.metadata?.[index] as { villagerProfession?: unknown } | undefined) : undefined;
    return typeof data?.villagerProfession === 'number' ? PROFESSIONS[data.villagerProfession] : undefined;
}

/** A villager's levels, by their names in the game's trade screen: level 1 is a novice. */
const LEVELS = ['novice', 'apprentice', 'journeyman', 'expert', 'master'];

/** How far a villager has come in its trade ("novice" to "master"), which brings its offers; undefined for anything else. */
export function levelOf(bot: { registry?: { entitiesByName?: Record<string, { metadataKeys?: readonly string[] }> } }, entity: { name?: string; metadata?: unknown[] }): string | undefined {
    if (entity.name !== 'villager') return undefined;
    const index = bot.registry?.entitiesByName?.villager?.metadataKeys?.indexOf('villager_data') ?? -1;
    const data = index >= 0 ? (entity.metadata?.[index] as { level?: unknown } | undefined) : undefined;
    return typeof data?.level === 'number' ? LEVELS[data.level - 1] : undefined;
}

/** The frames that hang an item on a wall: an entity of the game, the item a part of its metadata. */
export const FRAMES: readonly string[] = ['item_frame', 'glow_item_frame'];
type Registry = { registry?: { entitiesByName?: Record<string, { metadataKeys?: readonly string[] }>; items?: Record<number, { name: string }> } };

/** What an item frame holds, by name: undefined for an empty one, or anything that is no frame. */
export function framedIn(bot: Registry, entity: { name?: string; metadata?: unknown[] }): string | undefined {
    if (!FRAMES.includes(entity.name ?? '')) return undefined;
    const index = bot.registry?.entitiesByName?.[entity.name ?? '']?.metadataKeys?.indexOf('item') ?? -1;
    const slot = index >= 0 ? (entity.metadata?.[index] as { itemId?: unknown } | null | undefined) : undefined;
    return typeof slot?.itemId === 'number' ? bot.registry?.items?.[slot.itemId]?.name : undefined;
}

/**
 * What a creature holds in its main hand, by name: the game sends it with the creature, so that the client draws it. Undefined
 * for an empty hand.
 */
export function wieldedBy(entity: { type?: string; equipment?: readonly ({ name?: string } | null | undefined)[] }): string | undefined {
    if (entity.type === 'player') return undefined;
    return entity.equipment?.[0]?.name ?? undefined;
}

/**
 * The kinds a creature answers to when looked for: its name, for a villager its trade (a cleric is looked for as such), for
 * an item frame what it holds (`framed_elytra`: the elytra hung on an End ship, struck down from its frame), and for a creature
 * with something in hand, that too (`drowned_with_trident`: only one that holds a trident can drop it).
 */
export function kindsOf(bot: Registry, entity: { name?: string; type?: string; metadata?: unknown[]; equipment?: readonly ({ name?: string } | null | undefined)[] }): readonly string[] {
    if (entity.name === undefined) return [];
    const profession = professionOf(bot, entity);
    const framed = framedIn(bot, entity);
    const wielded = wieldedBy(entity);
    return [entity.name, ...(profession !== undefined ? [profession] : []), ...(framed !== undefined ? [`framed_${framed}`] : []), ...(wielded !== undefined ? [`${entity.name}_with_${wielded}`] : [])];
}

export function say(bot: BrickBot, text: string): Done {
    bot.chat(text.replaceAll('\n', ' '));
    return done;
}

/** Brick 17: write on the sign in a cell. */
export async function write(bot: BrickBot, cell: Cell, text: string): Promise<Done> {
    const block = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
    if (!block || !block.name.includes('sign')) return failed('no_target', 'no sign there');
    if (bot.entity.position.distanceTo(block.position) > REACH + 1) return failed('out_of_reach');
    try {
        bot.updateSign(block, text);
        await sleep(250);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/** The last block a stream of water reaches, seven from its source: it spreads no further. */
const STREAM_END = 7;

/**
 * Water that goes on running into a gap opened beside it: a source, or a stream short of its
 * end (falling water included). The last block of a stream does not: a hole dug beside it stays
 * dry, and what was under the block mined (lava) stays what it was.
 */
export function runningWater(block: { name: string; getProperties?: () => Record<string, unknown> } | null | undefined): boolean {
    if (block?.name !== 'water') return false;
    // Optional call: blocks made up by hand (tests) may have no properties.
    const level = Number(block.getProperties?.().level ?? 0);
    return level !== STREAM_END;
}

/** How close its young must be for a mother to charge: the game's reach for a polar bear and its cub. */
const YOUNG_REACH = 8;

/** A grown creature that charges whoever comes near while its young is by it (threats.ts, `guardsYoung`), with its young by it now. */
export function guardsYoung(bot: BrickBot, entity: Entity): boolean {
    if (!entity.name || menaceOf(entity.name).guardsYoung !== true || isYoung(bot, entity)) return false;
    return Object.values(bot.entities).some(other => other !== entity && other.name === entity.name && isYoung(bot, other) && other.position.distanceTo(entity.position) <= YOUNG_REACH);
}

/** What is always under water: a plant of the sea, a column of bubbles. A waterlogged block says so in its state. */
const SEA = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;
const watery = (block: { name: string; getProperties?: () => Record<string, unknown> } | null): boolean => block !== null && (SEA.test(block.name) || block.getProperties?.().waterlogged === true);

/**
 * In the water: under it, or afloat at its top. A swimmer at the top leaps out of it with each stroke, and the game's own
 * reading (`isInWater`) is false for that moment: the water at the feet, or right under them, says it all the same.
 */
export function inWater(bot: BrickBot): boolean {
    if (bot.entity.isInWater) return true;
    const feet = bot.entity.position.floored();
    return watery(bot.blockAt(feet)) || watery(bot.blockAt(feet.offset(0, -1, 0)));
}

/**
 * Whether a raid is on in the village the bot is in: the game shows the raid's bar to whoever is within it, titled by its
 * translation key, and says victory or defeat on the same bar once it is over. Read whatever shape the title comes in (a
 * chat message, its JSON, plain text).
 */
export function raidOn(bot: BrickBot): boolean {
    const bars = (bot as unknown as { bossBars?: readonly { title?: unknown }[] }).bossBars ?? [];
    return bars.some(bar => {
        const title = bar.title as { json?: unknown; toString?: () => string } | string | undefined;
        const text = typeof title === 'string' ? title : `${JSON.stringify(title?.json ?? title ?? '')} ${title?.toString?.() ?? ''}`;
        if (/victory|defeat/i.test(text)) return false;
        return text.includes('event.minecraft.raid') || /\bRaid\b/.test(text);
    });
}

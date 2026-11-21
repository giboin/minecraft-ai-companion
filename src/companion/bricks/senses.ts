// Bricks 14 to 17: time, perception and words.
import { Vec3 } from 'vec3';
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
    /** How lit the spot is, 0 to 15. */
    readonly light: number;
    readonly night: boolean;
    readonly inHand: string | null;
}

/** Brick 15: look at oneself and at where one stands. What is around is read with `blockAt` and `creatures`. */
export function look(bot: BrickBot): Glance {
    const { x, y, z } = bot.entity.position;
    const here = bot.blockAt(bot.entity.position.offset(0, 0.5, 0));
    return {
        at: { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) },
        health: Math.round(bot.health),
        food: Math.round(bot.food),
        air: Math.round(bot.oxygenLevel ?? 20),
        light: here ? Math.max(here.light, here.skyLight) : 15,
        night: bot.time.timeOfDay >= 13000,
        inHand: bot.heldItem?.name ?? null,
    };
}

/** Brick 15, continued: the name of the block in a cell, null when that part of the world is not loaded. */
export function blockAt(bot: BrickBot, cell: Cell): string | null {
    return bot.blockAt(new Vec3(cell.x, cell.y, cell.z))?.name ?? null;
}

/** Brick 15, continued: the creatures of some kinds within range, nearest first. */
/** What gives light when put down, and how much: what a player lights a place with. */
const EMITTERS: Readonly<Record<string, number>> = {
    torch: 14,
    wall_torch: 14,
    soul_torch: 10,
    soul_wall_torch: 10,
    lantern: 15,
    soul_lantern: 10,
    glowstone: 15,
    sea_lantern: 15,
    jack_o_lantern: 15,
    shroomlight: 15,
    campfire: 15,
    soul_campfire: 10,
    lava: 15,
    end_rod: 14,
    ochre_froglight: 15,
    verdant_froglight: 15,
    pearlescent_froglight: 15,
    redstone_torch: 7,
    redstone_wall_torch: 7,
};
/** How far around a cell light sources are looked for: no light reaches further. */
const EMITTER_SEARCH = 15;
/** Light sources and their light are worked out again after this long: a torch just put down counts at once. */
const LIGHT_MEMORY_MS = 300;
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

interface LightField {
    readonly at: number;
    readonly around: Vec3;
    /** Light given by the sources around, by cell key. */
    readonly levels: Map<string, number>;
}
const fields = new WeakMap<BrickBot, LightField>();
const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;

/**
 * The light the sources around a cell give, spread as the game spreads it: through open cells,
 * one level lost a block. Worked out by the bot itself, since the game sends light only with a
 * chunk: what is dug or lit after that never comes, and the light the client holds goes stale.
 */
function fieldAround(bot: BrickBot, cell: Cell): LightField {
    const known = fields.get(bot);
    const now = Date.now();
    if (known && now - known.at < LIGHT_MEMORY_MS && known.around.distanceTo(new Vec3(cell.x, cell.y, cell.z)) <= 4) return known;
    const around = new Vec3(cell.x, cell.y, cell.z);
    const ids = Object.keys(EMITTERS).flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    const levels = new Map<string, number>();
    const open = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty';
    for (const source of bot.findBlocks({ matching: ids, maxDistance: EMITTER_SEARCH + 4, count: 64, point: around })) {
        const level = EMITTERS[bot.blockAt(source)?.name ?? ''] ?? 0;
        // Breadth first from the source: each ring one level darker, walls stopping it.
        let ring = [[source.x, source.y, source.z] as const];
        const seen = new Set([keyOf(source.x, source.y, source.z)]);
        for (let lit = level; lit > 0 && ring.length > 0; lit--) {
            const next: (readonly [number, number, number])[] = [];
            for (const [x, y, z] of ring) {
                const key = keyOf(x, y, z);
                levels.set(key, Math.max(levels.get(key) ?? 0, lit));
                for (const [dx, dy, dz] of SIDES) {
                    const step = keyOf(x + dx, y + dy, z + dz);
                    if (seen.has(step) || !open(x + dx, y + dy, z + dz)) continue;
                    seen.add(step);
                    next.push([x + dx, y + dy, z + dz]);
                }
            }
            ring = next;
        }
    }
    const field = { at: now, around, levels };
    fields.set(bot, field);
    return field;
}

/** How far up a column is looked at for a roof: past that, it is the sky. */
const SKY_SCAN = 64;

/**
 * The light of the sky in a cell, worked out like that of the torches and for the same reason:
 * what the client holds is the light the chunk came with, and a roof built or a ceiling dug out
 * since then never reaches it. Full under open sky, one level lost for each block walked away
 * from the nearest cell that is, through open cells; nothing behind walls.
 */
function skyAround(bot: BrickBot, cell: Cell): number {
    const open = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty';
    // Nothing but open cells above: it falls straight down a column without a loss. Leaves let some
    // through in the game; here they count as a roof, which errs towards the dark by a level or two.
    const roofs = new Map<string, boolean>();
    const underSky = (x: number, y: number, z: number): boolean => {
        const key = keyOf(x, y, z);
        const known = roofs.get(key);
        if (known !== undefined) return known;
        let clear = true;
        for (let up = 1; up <= SKY_SCAN && clear; up++) clear = open(x, y + up, z);
        roofs.set(key, clear);
        return clear;
    };
    if (!open(cell.x, cell.y, cell.z)) return 0;
    let ring = [[cell.x, cell.y, cell.z] as const];
    const seen = new Set([keyOf(cell.x, cell.y, cell.z)]);
    for (let away = 0; away < 15 && ring.length > 0; away++) {
        const next: (readonly [number, number, number])[] = [];
        for (const [x, y, z] of ring) {
            if (underSky(x, y, z)) return 15 - away;
            for (const [dx, dy, dz] of SIDES) {
                const step = keyOf(x + dx, y + dy, z + dz);
                if (seen.has(step) || !open(x + dx, y + dy, z + dz)) continue;
                seen.add(step);
                next.push([x + dx, y + dy, z + dz]);
            }
        }
        ring = next;
    }
    return 0;
}

/**
 * How lit a cell is, 0 to 15: by the sky or by the light sources around it, both worked out from
 * the blocks as they are now, or by a light the chunk came with, whichever is higher. The sky
 * light the chunk came with is not read: it is what goes stale under a roof just built.
 */
export function lightAround(bot: BrickBot, cell: Cell): number | null {
    const here = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
    if (!here) return null;
    const lit = fieldAround(bot, cell).levels.get(keyOf(cell.x, cell.y, cell.z)) ?? 0;
    return Math.max(here.light, skyAround(bot, cell), lit);
}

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

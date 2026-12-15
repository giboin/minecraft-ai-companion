// The deep dark listens. A sculk sensor hears what moves, breaks or is put down within eight blocks of it (a calibrated
// one, sixteen), and a shrieker beside it that can summon shrieks at what it heard: at the fourth shriek a warden climbs out
// of the ground. A player crosses an ancient city crouched, the one way of walking a sensor does not hear, and digs and
// builds nothing there. This file says where that quiet is kept; the hands crouch in it, and the rule `hush` keeps the
// pick and the blocks put away (rules.ts).
import { Vec3 } from 'vec3';
import type { BrickBot } from './types.ts';

/** How far a sensor hears, by kind. */
const HEARING: Readonly<Record<string, number>> = { sculk_sensor: 8, calibrated_sculk_sensor: 16 };
/** How far from a sensor a shrieker is set off by what it heard. */
const SHRIEKER_REACH = 8;
/** How far round the bot the deep dark is looked for: a walk asks about the cells ahead of it too. */
const LOOKED_FOR = 32;
/**
 * A block's width more than the reach a sensor hears to: the game measures from the very point of the act (the edge of a
 * block, the feet), not from the middle of a cell. Blocks dug 8.1 blocks from a sensor, centre to centre, were close enough to worry.
 */
const MARGIN = 1;
/** How long what was found is taken as still true: the rules ask about the same cells many times a second. */
const MEMORY_MS = 1000;

interface Ear {
    readonly at: Vec3;
    readonly range: number;
}

interface Quiet {
    readonly at: number;
    readonly around: Vec3;
    /** The sensors with a shrieker that can summon within their reach. */
    readonly ears: readonly Ear[];
    /** The shriekers themselves: stepped on, one shrieks with no sensor at all. */
    readonly shriekers: readonly Vec3[];
}

const found = new WeakMap<BrickBot, Quiet>();

/** Whether a shrieker can summon: those of the deep dark can, one a player put down cannot. */
function summons(bot: BrickBot, at: Vec3): boolean {
    const value: unknown = bot.blockAt(at)?.getProperties?.().can_summon;
    return value === true || value === 'true';
}

/** The ears of the deep dark round the bot, worked out once a moment. */
const SILENT: Quiet = { at: 0, around: new Vec3(0, 0, 0), ears: [], shriekers: [] };

function quietOf(bot: BrickBot): Quiet {
    // Not yet in the world (or a bot made up for the tests): nothing heard.
    if (!bot.entity?.position) return SILENT;
    const here = bot.entity.position;
    const known = found.get(bot);
    if (known && Date.now() - known.at < MEMORY_MS && known.around.distanceTo(here) < 4) return known;
    const id = (name: string) => bot.registry.blocksByName[name]?.id;
    const shriekerId = id('sculk_shrieker');
    const sensorIds = Object.keys(HEARING).map(id).filter((value): value is number => value !== undefined);
    const empty: Quiet = { at: Date.now(), around: here.clone(), ears: [], shriekers: [] };
    // Bots made up for the tests may have no world to search.
    if (shriekerId === undefined || typeof bot.findBlocks !== 'function') {
        found.set(bot, empty);
        return empty;
    }
    const shriekers = bot.findBlocks({ point: here, matching: [shriekerId], maxDistance: LOOKED_FOR + SHRIEKER_REACH, count: 64 }).filter(at => summons(bot, at));
    if (shriekers.length === 0) {
        found.set(bot, empty);
        return empty;
    }
    const ears = bot
        .findBlocks({ point: here, matching: sensorIds, maxDistance: LOOKED_FOR, count: 256 })
        .map(at => ({ at, range: HEARING[bot.blockAt(at)?.name ?? ''] ?? 8 }))
        .filter(ear => shriekers.some(shrieker => shrieker.distanceTo(ear.at) <= SHRIEKER_REACH));
    const quiet: Quiet = { at: Date.now(), around: here.clone(), ears, shriekers };
    found.set(bot, quiet);
    return quiet;
}

/** Whether something done in a cell (a step, a block broken or put down) would be heard by the deep dark. */
export function heardAt(bot: BrickBot, at: Vec3): boolean {
    const quiet = quietOf(bot);
    if (quiet.ears.length === 0 && quiet.shriekers.length === 0) return false;
    const centre = at.offset(0.5, 0.5, 0.5);
    return quiet.ears.some(ear => ear.at.offset(0.5, 0.5, 0.5).distanceTo(centre) <= ear.range + MARGIN) || quiet.shriekers.some(shrieker => shrieker.distanceTo(at) <= 1.5);
}

/** Whether the deep dark is near enough to keep quiet in at all: what a walk handed over now has to mind. */
export function deepDarkNear(bot: BrickBot): boolean {
    const quiet = quietOf(bot);
    return quiet.ears.length > 0 || quiet.shriekers.length > 0;
}

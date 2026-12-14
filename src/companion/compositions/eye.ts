import * as bricks from '../bricks/index.ts';
import type { EyeSight, FailureCode } from '../types.ts';
import { gather } from './gather.ts';
import { type CompanionBot, held, wait } from './shared.ts';

// An eye of ender thrown flies towards the nearest stronghold: up to twelve blocks along the ground and eight up, or straight to
// it when it is nearer than that, floats there a moment, then drops back as an item (four times in five) or breaks. Where it
// flies from and to is a line on the ground the stronghold lies on; two such lines from places apart cross over it, which
// the engine works out (engine/stronghold.ts). This gesture is one throw: the line, and the eye back in the bags.

const EYE = 'ender_eye';
/** The entity a thrown eye is. */
const FLYING = 'eye_of_ender';
/** How long the eye is looked for once let go, and how far from the bot. */
const SPAWN_MS = 2000;
const SPAWN_RANGE = 4;
/** How long its flight is followed: long enough for its twelve blocks, short of its float at the end. */
const FLIGHT_MS = 1600;
/** How long it floats and falls before it is an item, at most. */
const SETTLE_MS = 5000;
/** Under this many blocks along the ground, the eye flew to the stronghold itself: it is nearer than twelve blocks. */
const OVER_IT = 11;
const STEP_MS = 50;

/** Throw an eye, follow it, and pick it back up. The line it drew, or why there is none. */
export async function sightEye(bot: CompanionBot): Promise<EyeSight | FailureCode> {
    // Nothing to throw, or the game would not let it go: no line, as for a throw that showed none.
    if (held(bot, EYE) === 0) return 'refused';
    const holding = await bricks.hold(bot, EYE);
    if (!holding.ok) return 'refused';
    // Up into the open: an eye used on the frame of an End portal goes into it, and one used on a block does nothing.
    await bot.look(bot.entity.yaw, Math.PI / 4, true);
    const before = new Set(Object.values(bot.entities).filter(entity => entity.name === FLYING).map(entity => entity.id));
    const from = bot.entity.position.clone();
    const thrown = await bricks.useItem(bot, 'press', 100);
    if (!thrown.ok) return 'refused';

    let eye = null as (typeof bot.entities)[number] | null;
    for (let waited = 0; waited < SPAWN_MS && !eye; waited += STEP_MS) {
        eye = Object.values(bot.entities).find(entity => entity.name === FLYING && !before.has(entity.id) && entity.position.distanceTo(from) <= SPAWN_RANGE) ?? null;
        if (!eye) await wait(STEP_MS);
    }
    if (!eye) return 'refused';
    const start = eye.position.clone();
    // Followed while it flies: the last place it was seen is where it was heading, the server sending a few a second.
    let end = start.clone();
    for (let waited = 0; waited < FLIGHT_MS && bot.entities[eye.id]; waited += STEP_MS) {
        end = eye.position.clone();
        await wait(STEP_MS);
    }
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const along = Math.hypot(dx, dz);
    // Straight down: the bot stands over it. Neither along the ground nor down: it showed nothing.
    const down = along < 0.5 && end.y < start.y - 1;
    if (along < 0.5 && !down) return 'not_found';
    // It floats where it got to, then drops: picked up from there, unless it broke.
    for (let waited = 0; waited < SETTLE_MS && bot.entities[eye.id]; waited += STEP_MS) {
        end = eye.position.clone();
        await wait(STEP_MS);
    }
    await wait(500);
    const carried = held(bot, EYE);
    // The eye itself, not whatever else lies nearer: up a tree or down a slope, walked to as a player would.
    await gather(bot, EYE, 1);
    return {
        from: { x: from.x, y: from.y, z: from.z },
        toward: down ? { x: 0, z: 0 } : { x: dx / along, z: dz / along },
        end: { x: Math.floor(end.x), y: Math.floor(end.y), z: Math.floor(end.z) },
        over: along < OVER_IT,
        kept: held(bot, EYE) > carried,
    };
}

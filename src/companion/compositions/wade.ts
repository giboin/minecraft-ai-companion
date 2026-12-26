// The water's edge, as a player uses it against what lives in the water (a drowned, `waterbound` in threats.ts). By day a
// drowned goes only after whoever is in the water: one standing in the shallows draws it up out of the deep, where it is
// struck from firm ground with the shield up against its throws, and one step onto the bank ends its interest. Dived after,
// two drowned with tridents killed a bot in iron in six seconds, as it swam away from them with its back turned.
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { menaceKind, menaceOf } from '../threats.ts';
import { STRIKE_REACH } from './shelter.ts';
import { lowerShield, raiseShield } from './shield.ts';
import { type CompanionBot, wait } from './shared.ts';

/** How far round the bot dry land, or the shallows, are looked for. */
const EDGE_RANGE = 16;
/** How far above and below the feet: a beach climbs a few blocks from the water to where a bot stands on it. */
const EDGE_RISE = 8;
/** How long one in the shallows waits for the prey to come up before it is given up on. */
const LURE_MS = 40_000;
/** Close enough for the blade, give or take its stride in: the fight takes it from there. */
const LURED = STRIKE_REACH + 1.5;
/** What is thrown at the bot is met face on: the shield is up from this far, while the prey comes. */
const GUARD_FROM = 12;
/** A drowned throws its trident from ten blocks off: the bank is sought further than that from them. */
const OUT_OF_THROW = 14;
/** How far round the bot such a bank is looked for. */
const ASHORE_RANGE = 24;
/** A creature with this little water over it is gone for, swimming: one that throws holds off at its reach and never comes to the blade. */
const WADED = 3;
/** How long one that throws is stood up to in the shallows, at its reach and not to be swum at, before it is let be. */
const HELD_OFF_MS = 8000;
/** Within this, it is close enough for the bot to swim to and strike. */
const CHARGE_FROM = 11;
const TICK_MS = 100;

const at = (bot: CompanionBot, x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z));
const WATERY = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;
const watery = (block: ReturnType<typeof at>): boolean => block !== null && (WATERY.test(block.name) || block.getProperties?.().waterlogged === true);
/** Room for the body: nothing solid, and no water. */
const open = (block: ReturnType<typeof at>): boolean => block !== null && block.boundingBox === 'empty' && !watery(block) && block.name !== 'lava';
const firm = (block: ReturnType<typeof at>): boolean => block !== null && block.boundingBox === 'block';

/** A cell to stand in on dry land: firm under the feet, room for the body, no water at the feet nor beside them. */
function dry(bot: CompanionBot, cell: Vec3): boolean {
    if (!firm(at(bot, cell.x, cell.y - 1, cell.z)) || !open(at(bot, cell.x, cell.y, cell.z)) || !open(at(bot, cell.x, cell.y + 1, cell.z))) return false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (watery(at(bot, cell.x + dx, cell.y, cell.z + dz))) return false;
    return true;
}

/** A cell to stand in in the shallows: water at the feet over firm ground, the head in the air, and dry land a step away. */
function shallow(bot: CompanionBot, cell: Vec3): boolean {
    if (!firm(at(bot, cell.x, cell.y - 1, cell.z)) || !watery(at(bot, cell.x, cell.y, cell.z)) || !open(at(bot, cell.x, cell.y + 1, cell.z))) return false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (const dy of [0, 1]) if (dry(bot, cell.offset(dx, dy, dz))) return true;
    }
    return false;
}

/** The best of the cells round the bot within `range` that pass `fits`, by `score` (lowest first). */
function nearest(bot: CompanionBot, fits: (cell: Vec3) => boolean, score: (cell: Vec3) => number, range = EDGE_RANGE): Vec3 | null {
    const here = bot.entity.position.floored();
    let best: { cell: Vec3; score: number } | null = null;
    for (let dx = -range; dx <= range; dx++) {
        for (let dz = -range; dz <= range; dz++) {
            for (let dy = -EDGE_RISE; dy <= EDGE_RISE; dy++) {
                const cell = here.offset(dx, dy, dz);
                if (!fits(cell)) continue;
                const value = score(cell);
                if (!best || value < best.score) best = { cell, score: value };
            }
        }
    }
    return best?.cell ?? null;
}

/** A drowned swims to the edge of its water and throws from there, ten blocks: the land kept to is this far from any water. */
const INLAND = 13;
/** How far below the feet the water of a beach, or of the sea round an iceberg, is looked for. */
const SEA_DEPTH = 14;

/**
 * How far each cell round `here` is from the nearest water, in blocks (none nearer than this counts as `INLAND`): across, the
 * water is spread from, one step to each of the eight columns around at a time, which never makes it further than it is; up,
 * the height over the top of the water, which a throw has to cover too (on an iceberg, the top is the one place out of reach).
 */
function waterDistances(bot: CompanionBot, here: Vec3, range: number): (cell: Vec3) => number {
    const side = 2 * range + 1;
    const distance = new Int16Array(side * side).fill(INLAND);
    const queue: number[] = [];
    let top = -Infinity;
    for (let dx = -range; dx <= range; dx++) {
        for (let dz = -range; dz <= range; dz++) {
            for (let dy = EDGE_RISE; dy >= -SEA_DEPTH; dy--) {
                if (!watery(at(bot, here.x + dx, here.y + dy, here.z + dz))) continue;
                const index = (dx + range) * side + (dz + range);
                distance[index] = 0;
                queue.push(index);
                top = Math.max(top, here.y + dy);
                break;
            }
        }
    }
    for (let head = 0; head < queue.length; head++) {
        const index = queue[head]!;
        const step = distance[index]! + 1;
        if (step >= INLAND) continue;
        const x = Math.floor(index / side);
        const z = index % side;
        for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const nx = x + ox;
            const nz = z + oz;
            if (nx < 0 || nz < 0 || nx >= side || nz >= side) continue;
            const next = nx * side + nz;
            if (distance[next]! <= step) continue;
            distance[next] = step;
            queue.push(next);
        }
    }
    return cell => {
        const dx = cell.x - here.x + range;
        const dz = cell.z - here.z + range;
        const across = dx < 0 || dz < 0 || dx >= side || dz >= side ? INLAND : distance[dx * side + dz]!;
        return Math.min(INLAND, Math.hypot(across, Math.max(0, cell.y - top)));
    };
}

/**
 * Dry land out of reach of `from`: one that has the bot for its target goes on throwing at it on the bank (the game only asks
 * that its target be in the water to take it up, not to keep it), and it swims after it along the shore, so a step out of the
 * water is not enough, nor a bank as far from where they are now as their throw: land that far from the water itself, the
 * nearest such, or the furthest from it there is. Seen: put on a bank fourteen blocks from a drowned with a trident, a bot
 * bare of armor was followed along the shore and killed there, three times over.
 */
export function dryLand(bot: CompanionBot, from: readonly Vec3[] = []): Vec3 | null {
    const here = bot.entity.position;
    const inland = waterDistances(bot, here.floored(), ASHORE_RANGE + INLAND);
    const clear = (cell: Vec3) => Math.min(Infinity, ...from.map(spot => spot.distanceTo(cell.offset(0.5, 0, 0.5))));
    return nearest(bot, cell => dry(bot, cell), cell => cell.offset(0.5, 0, 0.5).distanceTo(here) + Math.max(0, INLAND - inland(cell)) * 4 + Math.max(0, OUT_OF_THROW - clear(cell)) * 4, ASHORE_RANGE);
}

/** Out of the water, onto dry land out of reach of `from`. False when there is none near, or it could not be reached. */
export async function ashore(bot: CompanionBot, from: readonly Vec3[] = []): Promise<boolean> {
    const land = dryLand(bot, from);
    if (!land) return false;
    const walked = await bricks.goTo(bot, { cell: { x: land.x, y: land.y, z: land.z }, within: 0 });
    return walked.ok && !bricks.inWater(bot);
}

/** Does this one throw at the bot from where it is: a creature that shoots what a shield stops, within its reach and a little more? */
function throws(bot: CompanionBot, entity: Entity): boolean {
    const menace = menaceOf(menaceKind(bricks.kindsOf(bot, entity)));
    return menace.manner === 'ranged' && menace.reach !== undefined && entity.position.distanceTo(bot.entity.position) <= menace.reach + 2;
}

/** How many blocks of water stand over this creature's feet: none when it walks the bottom of the shallows, or the bank. */
function depthOf(bot: CompanionBot, prey: Entity): number {
    const feet = prey.position.floored();
    let depth = 0;
    while (depth < 16 && watery(at(bot, feet.x, feet.y + depth, feet.z))) depth++;
    return depth;
}

/** Is this creature down in the water, out of the blade's reach from where the bot stands? */
export function inTheDeep(bot: CompanionBot, prey: Entity): boolean {
    const feet = prey.position.floored();
    return watery(at(bot, feet.x, feet.y, feet.z)) && prey.position.distanceTo(bot.entity.position) > LURED;
}

/**
 * Draw one that keeps to the water up to the bot: stand in the shallows nearest it, a step from the bank, turned to it with the
 * shield up, until it comes within the blade's reach, or up into water shallow enough to wade or swim to it in a few strokes
 * (one with a trident holds off at the reach of its throw: it never comes to the blade). True: the fight takes it from there.
 * False when there are no shallows near, or it stayed in the deep.
 */
export async function lure(bot: CompanionBot, prey: Entity): Promise<boolean> {
    const alive = () => bot.entities[prey.id] !== undefined;
    // Swum at, it is the only one in front of the shield: another that throws takes the bot from the side meanwhile (measured: two
    // drowned with tridents, one charged, took a bot in iron from twenty to two). With another about, the bot waits in the
    // shallows, where every throw comes from the water before it.
    const others = () => Object.values(bot.entities).some(entity => entity !== prey && entity !== bot.entity && throws(bot, entity));
    const close = () => prey.position.distanceTo(bot.entity.position) <= LURED || (prey.position.distanceTo(bot.entity.position) <= CHARGE_FROM && depthOf(bot, prey) <= WADED && !others());
    const here = bot.entity.position;
    const spot = nearest(bot, cell => shallow(bot, cell), cell => cell.offset(0.5, 0, 0.5).distanceTo(prey.position) + cell.offset(0.5, 0, 0.5).distanceTo(here) / 2);
    if (!spot) return false;
    // Down to the water with the shield up already: one that throws does so from as far as it sees the bot coming.
    raiseShield(bot, 'lure');
    try {
        const walked = await bricks.goTo(bot, { cell: { x: spot.x, y: spot.y, z: spot.z }, within: 0 }, bricks.LIGHT_FOOTED);
        if (!walked.ok || bot.interrupt_code) return false;
        const until = Date.now() + LURE_MS;
        // One that throws holds off at its reach and never comes to the blade: once it is there and another keeps the bot from
        // swimming at it, waiting only wears the shield down (two drowned broke one in forty seconds of throws, then hit home).
        let heldOff: number | null = null;
        while (alive() && !close() && Date.now() < until && !bot.interrupt_code) {
            if (throws(bot, prey)) heldOff ??= Date.now();
            if (heldOff !== null && Date.now() - heldOff > HELD_OFF_MS) break;
            const eyes = prey.position.offset(0, (prey.height ?? 1.9) * 0.8, 0);
            if (prey.position.distanceTo(bot.entity.position) <= GUARD_FROM) {
                await bot.lookAt(eyes, true);
                raiseShield(bot, 'lure');
            } else lowerShield(bot, 'lure');
            await wait(TICK_MS);
        }
    } finally {
        lowerShield(bot, 'lure');
    }
    return alive() && close();
}

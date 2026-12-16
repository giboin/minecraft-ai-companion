import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { trace } from '../bricks/trace.ts';
import { acrossVoid, END_VOID } from '../engine/knowledge.ts';
import { aim, type Aim, path, THROWN } from './archery.ts';
import { mine } from './mine.ts';
import { climbDown, climbTo, scaffoldCarried } from './pillar.ts';
import { handsFree } from './shield.ts';
import { rememberedNear } from './sightings.ts';
import { type CompanionBot, dimensionOf, wait } from './shared.ts';

// The End's gateways, crossed as players cross them. Once the dragon is dead, a gateway floats on the rim of the main island, and
// each leads to one of its own out on the outer islands, a void of a thousand blocks away, which leads back. Its opening is one
// block high, between arms of bedrock above and below: nobody walks in, an ender pearl is thrown in, and it takes its thrower
// along. So the bot finds a spot on the ground from where a throw flies clear into that opening, and throws.

/** How far round the gateway a spot to throw from is looked for, across and down; a throw from above it falls onto its roof. */
const STAND_ACROSS = 12;
const STAND_BELOW = 24;
const STAND_ABOVE = 1;
/** Closer than this, the throw goes up steeply and meets the bedrock under the opening. */
const STAND_NEAREST = 2.5;
/** How far a gateway is looked for among the loaded blocks, and remembered (sightings). */
const GATEWAY_SIGHT = 160;
const GATEWAY_REMEMBERED = 2000;
/** Within this of a gateway, the ground round it is loaded and looked at for a spot to throw from. */
const GATEWAY_NEAR = 24;
/** A column stands on one of the four sides of the opening, this far from it, and lifts the feet a block or two under it. */
const COLUMN_SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const COLUMN_REACH = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const COLUMN_FEET = [-1, -2, 0];
/** No column taller than this: blocks run out, and a fall from it is a death. */
const COLUMN_HIGHEST = 30;
/** Spots tried in turn, nearest the bot first, when the walk to one fails. */
const STANDS_TRIED = 4;
const THROWS = 3;
/** A pearl in flight is followed this finely: what it flies past is a quarter of a block wide. */
const STEP = 0.2;
const PEARL_HALF = 0.125;
/** The game sends the thrower to the other side as the pearl goes in: further than this from where it threw, it has. */
const CROSSED = 100;
/** Between two pearls the game makes the hand wait a second. */
const PEARL_COOLDOWN_MS = 1100;

interface Stand {
    readonly feet: Vec3;
    readonly at: Aim;
    /** On the high arc, coming down into the opening rather than flying straight in. */
    readonly high: boolean;
    /** A column to build: the height of the feet at its foot. */
    readonly ground?: number;
}

/** The gateway that leads the way: on the main island the one whose side of the island faces `to`; out there, the nearest. */
function gatewayToward(bot: CompanionBot, to: { readonly x: number; readonly z: number }): Vec3 | null {
    const id = bot.registry.blocksByName[END_VOID.gateway]?.id;
    if (id === undefined) return null;
    const seen = bot.findBlocks({ matching: id, maxDistance: GATEWAY_SIGHT, count: 32 });
    const here = bot.entity.position;
    const onIsland = Math.hypot(here.x, here.z) < END_VOID.island;
    const facing = (at: Vec3) => {
        // The cosine of the angle between the gateway's side and the way to go: the gateway at the rim leads straight out.
        const [a, b] = [Math.hypot(at.x, at.z), Math.hypot(to.x, to.z)];
        return a === 0 || b === 0 ? 0 : (at.x * to.x + at.z * to.z) / (a * b);
    };
    const best = [...seen].sort((a, b) => (onIsland ? facing(b) - facing(a) : a.distanceTo(here) - b.distanceTo(here)))[0];
    if (best) return best;
    const remembered = rememberedNear(bot, [END_VOID.gateway], GATEWAY_REMEMBERED);
    return remembered ? new Vec3(remembered.at.x, remembered.at.y, remembered.at.z) : null;
}

const solid = (bot: CompanionBot, at: Vec3) => bot.blockAt(at)?.boundingBox === 'block';
const open = (bot: CompanionBot, at: Vec3) => {
    const block = bot.blockAt(at);
    return block !== null && block.boundingBox === 'empty' && block.name !== 'lava';
};

/** Does a pearl thrown from `feet` on `at` get into the gateway's cell before it touches anything? */
function flies(bot: CompanionBot, feet: Vec3, at: Aim, gateway: Vec3): boolean {
    const eye = feet.offset(0, 1.62 - 0.1, 0);
    const across = Math.hypot(gateway.x + 0.5 - feet.x, gateway.z + 0.5 - feet.z) + 1;
    const points = path(eye, at, across, THROWN);
    for (let i = 1; i < points.length; i++) {
        const [from, to] = [points[i - 1]!, points[i]!];
        const steps = Math.max(1, Math.ceil(from.distanceTo(to) / STEP));
        for (let step = 1; step <= steps; step++) {
            const point = from.plus(to.minus(from).scaled(step / steps));
            if (point.floored().equals(gateway)) return true;
            for (const dy of [-PEARL_HALF, PEARL_HALF]) {
                const cell = point.offset(0, dy, 0).floored();
                if (cell.equals(gateway)) return true;
                // The bot's own head is no obstacle at the start.
                if (i === 1 && step === 1) continue;
                if (!open(bot, cell)) return false;
            }
        }
    }
    return false;
}

/** Where the bot stands to throw, and on which arc; for a column, the height of the ground at its foot. */
function standAt(bot: CompanionBot, feet: Vec3, gateway: Vec3): Pick<Stand, 'at' | 'high'> | null {
    const target = gateway.offset(0.5, 0.5, 0.5);
    for (const high of [false, true]) {
        const at = aim(feet, target, undefined, false, high, THROWN);
        if (at && flies(bot, feet, at, gateway)) return { at, high };
    }
    return null;
}

/** The spots on the ground from where a throw gets in, low arc or high, nearest the bot first. */
function stands(bot: CompanionBot, gateway: Vec3): Stand[] {
    const found: { stand: Stand; far: number }[] = [];
    for (let dx = -STAND_ACROSS; dx <= STAND_ACROSS; dx++) {
        for (let dz = -STAND_ACROSS; dz <= STAND_ACROSS; dz++) {
            if (Math.hypot(dx, dz) < STAND_NEAREST || Math.hypot(dx, dz) > STAND_ACROSS) continue;
            for (let dy = -STAND_BELOW; dy <= STAND_ABOVE; dy++) {
                const cell = gateway.offset(dx, dy, dz);
                if (!solid(bot, cell.offset(0, -1, 0)) || !open(bot, cell) || !open(bot, cell.offset(0, 1, 0))) continue;
                const feet = cell.offset(0.5, 0, 0.5);
                const throwing = standAt(bot, feet, gateway);
                if (throwing) found.push({ stand: { feet, ...throwing }, far: feet.distanceTo(bot.entity.position) });
            }
        }
    }
    return found.sort((a, b) => a.far - b.far).map(entry => entry.stand);
}

const ACROSS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Sides of the foot of a column that are ground too: the ground is wider than a column. */
const WIDE = 2;

/**
 * With no ground in reach of a throw (the gateway floats twenty blocks over the island's rim), a column is built, as a player builds
 * one: from the ground a few blocks off the opening's side, up to where the eyes are level with the opening, and the pearl goes in flat.
 */
function columns(bot: CompanionBot, gateway: Vec3): Stand[] {
    const found: { stand: Stand; far: number }[] = [];
    for (const [dx, dz] of COLUMN_SIDES) {
        for (const reach of COLUMN_REACH) {
            for (const up of COLUMN_FEET) {
                const feet = gateway.offset(dx * reach + 0.5, up, dz * reach + 0.5);
                if (!open(bot, feet.floored()) || !open(bot, feet.floored().offset(0, 1, 0))) continue;
                let ground: number | null = null;
                for (let y = feet.y - 1; y >= feet.y - COLUMN_HIGHEST; y--) {
                    const cell = new Vec3(feet.x, y, feet.z).floored();
                    if (solid(bot, cell)) {
                        ground = cell.y + 1;
                        break;
                    }
                    if (!open(bot, cell)) break;
                }
                if (ground === null || ground >= feet.y) continue;
                // Ground, not the top of a column already standing there (a player's, or the bot's own from before it lost track of
                // its blocks): a column rising from one was climbed into the blocks of the old, and the climb never got up.
                const top = new Vec3(feet.x, ground - 1, feet.z).floored();
                if (ACROSS.filter(([ax, az]) => solid(bot, top.offset(ax, 0, az))).length < WIDE) continue;
                const throwing = standAt(bot, feet, gateway);
                if (throwing) found.push({ stand: { feet, ...throwing, ground }, far: Math.hypot(feet.x - bot.entity.position.x, feet.z - bot.entity.position.z) });
            }
        }
    }
    return found.sort((a, b) => a.far - b.far).map(entry => entry.stand);
}

/** Within this of a gateway, the bot stands on it: the gateway leaves whoever comes through it on its top. */
const ON_GATEWAY = 3;

/** On the top of a gateway, or on the bedrock round it: twenty blocks over the ground, the void on one side. */
export function onGateway(bot: CompanionBot): boolean {
    const id = bot.registry.blocksByName[END_VOID.gateway]?.id;
    return id !== undefined && bot.findBlock({ matching: id, maxDistance: ON_GATEWAY }) !== null;
}

/** Throw a pearl into the gateway from where the bot stands; true once it is on the other side. */
async function throwIn(bot: CompanionBot, at: Aim): Promise<boolean> {
    const from = bot.entity.position.clone();
    const held = await bricks.hold(bot, END_VOID.pearl);
    if (!held.ok) return false;
    await bot.look(at.yaw, at.pitch, true);
    const thrown = await handsFree(bot, () => bricks.useItem(bot, 'press', 50));
    if (!thrown.ok) return false;
    const until = Date.now() + at.ticks * 50 + 2000;
    while (Date.now() < until && !bot.interrupt_code) {
        if (bot.entity.position.distanceTo(from) > CROSSED) return true;
        await wait(100);
    }
    return bot.entity.position.distanceTo(from) > CROSSED;
}

const pearls = (bot: CompanionBot) => bot.inventory.items().filter(stack => stack.name === END_VOID.pearl).reduce((sum, stack) => sum + stack.count, 0);

/**
 * Before a long walk in the End: when it goes from the main island to the outer ones or back, through a gateway first. Nothing
 * when the walk stays on one side, or there is no pearl or no gateway known (the walk then goes as far as it can and says so).
 * True once across.
 */
export async function throughGateway(bot: CompanionBot, to: { readonly x: number; readonly z: number }): Promise<boolean> {
    if (dimensionOf(bot) !== 'the_end' || !acrossVoid(bot.entity.position, to)) return false;
    if (pearls(bot) === 0) {
        trace(bot, { type: 'gateway', ok: false, reason: 'no ender pearl to throw into a gateway' });
        return false;
    }
    const gateway = gatewayToward(bot, to);
    if (!gateway) {
        trace(bot, {
            type: 'gateway',
            ok: false,
            // Out there, the way back is the gateway one came through: it stands where the pearl landed.
            reason: Math.hypot(bot.entity.position.x, bot.entity.position.z) < END_VOID.island ? 'no gateway seen: the dragon opens one as it dies' : 'no gateway seen out here: the way back is the one I came through',
        });
        return false;
    }
    // Remembered from afar, the ground round it not loaded yet: walked up to over the ground, never bridged out over the void.
    if (bot.entity.position.distanceTo(gateway) > GATEWAY_NEAR) await bricks.goTo(bot, { column: { x: gateway.x, z: gateway.z }, within: GATEWAY_NEAR }, bricks.LIGHT_FOOTED);
    const found = [...stands(bot, gateway).slice(0, STANDS_TRIED), ...(scaffoldCarried(bot) > 0 ? columns(bot, gateway).slice(0, STANDS_TRIED) : [])];
    if (found.length === 0) {
        trace(bot, { type: 'gateway', ok: false, reason: `no spot to throw a pearl into the gateway at ${gateway} from, nor to build a column on` });
        return false;
    }
    for (const stand of found) {
        if (bot.interrupt_code) return false;
        const cell = stand.feet.floored();
        if (stand.ground !== undefined) {
            if (!(await climbTo(bot, cell, stand.ground))) continue;
        } else {
            const walked = await bricks.goTo(bot, { cell: { x: cell.x, y: cell.y, z: cell.z }, within: 0 }, bricks.LIGHT_FOOTED);
            if (!walked.ok) continue;
        }
        for (let attempt = 0; attempt < THROWS && pearls(bot) > 0 && !bot.interrupt_code; attempt++) {
            // Thrown from where the bot really stands, not from the middle of the cell.
            const at = aim(bot.entity.position, gateway.offset(0.5, 0.5, 0.5), undefined, false, stand.high, THROWN) ?? stand.at;
            if (await throwIn(bot, at)) {
                trace(bot, { type: 'gateway', ok: true, at: `${gateway}`, to: `${bot.entity.position.floored()}` });
                // The other side's chunks come in with the bot: a moment before walking on.
                await wait(1500);
                return true;
            }
            await wait(PEARL_COOLDOWN_MS);
        }
        // Down from a column that did not do: the next spot is on the ground.
        if (stand.ground !== undefined) await climbDown(bot);
    }
    trace(bot, { type: 'gateway', ok: false, reason: 'the pearls thrown did not get into the gateway' });
    return false;
}

/** Under this many blocks to bridge with, a walk out on the outer islands first digs more out of the island it is on. */
const BRIDGE_LOW = END_VOID.bridge.count / 2;
/** End stone this close is dug for it; further, the walk goes on with what it has. */
const BRIDGE_DIG_REACH = 24;
const restocking = new WeakSet<CompanionBot>();

const bridging = (bot: CompanionBot) =>
    bot.inventory
        .items()
        .filter(stack => (END_VOID.bridge.blocks as readonly string[]).includes(stack.name))
        .reduce((sum, stack) => sum + stack.count, 0);

/**
 * Before a long walk out on the End's outer islands: the gaps of void between them are bridged, and a bridge left halfway for want of
 * blocks is a bot stranded over the void (a walk to a city ran out of them a hundred blocks out). So, as a player does, blocks are
 * dug out of the island underfoot first, when they run low and the walk will be long.
 */
export async function stockBridge(bot: CompanionBot, to: { readonly x: number; readonly z: number }): Promise<void> {
    if (dimensionOf(bot) !== 'the_end') return;
    const here = bot.entity.position;
    if (Math.hypot(here.x, here.z) < END_VOID.island || Math.hypot(to.x - here.x, to.z - here.z) < BRIDGE_DIG_REACH * 2) return;
    if (bridging(bot) >= BRIDGE_LOW) return;
    await stockBlocks(bot, END_VOID.bridge.count);
}

/**
 * Blocks to build with, `wanted` of them, dug out of the End's ground within reach when fewer are carried: for the gaps between
 * its islands, and for the climb to a ship that floats a hundred blocks over the void. Nothing when there is no end stone at hand.
 */
export async function stockBlocks(bot: CompanionBot, wanted: number): Promise<void> {
    if (restocking.has(bot)) return;
    const have = bridging(bot);
    if (have >= wanted || !bot.inventory.items().some(stack => stack.name.endsWith('_pickaxe'))) return;
    const id = bot.registry.blocksByName.end_stone?.id;
    if (id === undefined || bot.findBlocks({ matching: id, maxDistance: BRIDGE_DIG_REACH, count: 1 }).length === 0) return;
    restocking.add(bot);
    try {
        await mine(bot, ['end_stone'], 'end_stone', wanted - have);
    } finally {
        restocking.delete(bot);
    }
}

import { airborne } from '../bricks/fly.ts';
import { placeNow } from '../bricks/hands.ts';
import { Vec3 } from 'vec3';
import { SCAFFOLD } from './pillar.ts';
import { type CompanionBot, dimensionOf } from './shared.ts';

// A fall that would hurt is broken with water, as players do: the bucket in hand on the way down, looking at the ground, poured
// on it just before the feet get there, and taken back up once landed. Water breaks any fall, and no armor does. A reflex of the
// body, on every tick of the physics whatever the bot is doing (knocked off a column by the dragon, a slip off a ledge). Not in
// the nether, where water boils away.

/** Blocks fallen past which a fall hurts at all (a point of health a block after three), and enough for the bucket to be worth it. */
const HURTS_PAST = 5;
/** How far above the ground the water is poured: as soon as the ground is within the reach of a click from the eyes. */
const POUR_WITHIN = 4.4 - 1.62;
/** The eyes above the feet, where a click starts from. */
const EYES = 1.62;
/** How far down the ground is looked for. */
const GROUND_BELOW = 96;
/** Times the bucket is used on the water before it is left where it is. */
const TAKE_BACK_TRIES = 5;
/** Ticks after landing before the water is taken back up: the body has to have stopped in it. */
const SETTLE_TICKS = 6;

interface Falling {
    /** Where the fall began: the highest point since the feet last stood on something. */
    top: number | null;
    /** The bucket is in hand and the eyes on the ground. */
    ready: boolean;
    /** Where the water went, to be taken back up. */
    poured: Vec3 | null;
    /** Ticks since landing, while water is left to take back. */
    landed: number;
    /** The position last told to the server: the one of the tick before. */
    sent: Vec3 | null;
    /** The top of the ground the fall ends on. */
    floor: number | null;
    /** The column steered to, its ground taking the water when the one under the body does not. */
    steer: Vec3 | null;
    /** The wall put down to pour against, taken back with the water. */
    wall: Vec3 | null;
}

const falls = new WeakMap<CompanionBot, Falling>();

/** What a fall ends in without harm: water, and the plants that only grow in it. */
const SOFT = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;

/**
 * The highest solid block under the bot, null over the void or over water. A swimmer bobbing at the surface is out of the
 * water for a tick on the way down: measured to the sea floor, that was a fall of twenty blocks, and the bucket came out
 * in the middle of every swim.
 */
function groundUnder(bot: CompanionBot, from: Vec3 = bot.entity.position): Vec3 | null {
    const at = from.floored();
    for (let y = at.y; y >= at.y - GROUND_BELOW; y--) {
        const block = bot.blockAt(new Vec3(at.x, y, at.z));
        if (!block) continue;
        if (SOFT.test(block.name) || soaked(block as Shaped)) return null;
        if (y < at.y && block.boundingBox === 'block') return block.position;
    }
    return null;
}

const carried = (bot: CompanionBot, name: string) => bot.inventory.items().find(stack => stack.name === name);

/** How high a source stands in its block: a body standing lower in that block is in the water, the game counts no fall. */
const SOURCE_HEIGHT = 8 / 9;
const BODY_HALF = 0.3;
/** How far aside a block that takes the water is looked for, and steered to on the way down. */
const STEER_AROUND = 2;
/** How near the middle of that column the body is steered: closer, it lets go of the key. */
const STEER_NEAR = 0.2;
/** How far in from the edge of a block the bucket aims: on the edge, the click may take the block beside. */
const AIM_INSET = 0.1;

interface Shaped {
    name: string;
    boundingBox?: string;
    shapes?: number[][];
    getProperties?: () => Record<string, unknown>;
}

const holdsWater = (block: Shaped): boolean => 'waterlogged' in (block.getProperties?.() ?? {});
const topOf = (block: Shaped): number => Math.max(0, ...(block.shapes ?? [[0, 0, 0, 1, 1, 1]]).map(shape => shape[4] ?? 0));

/**
 * Whether water poured on this block is round the feet of whoever lands on it. Most blocks take it on top. A block that holds water
 * (a stair, a slab, a fence) takes it inside itself: under the feet, unless the block is lower than the water (a slab put down
 * low). Poured on the step of an End city's eave, the stair took the water, the bot landed dry on it and lost nine hearts.
 */
export function wetsLanding(block: Shaped | null): boolean {
    if (!block || block.boundingBox !== 'block') return false;
    // One already holding water takes no more: the bucket clicked on a full stair stayed full, and the bot landed dry.
    return !holdsWater(block) || topOf(block) < SOURCE_HEIGHT;
}

/** Whether a fall onto this block ends in water: it holds a source that stands over its top (a slab put down low). A stair full of it is landed on dry. */
const soaked = (block: Shaped): boolean => block.getProperties?.().waterlogged === true && topOf(block) < SOURCE_HEIGHT;

/** The columns under the body, the nearest first: the body is as wide as a block is high a third of, and stands on up to four. */
function underFoot(at: Vec3): Vec3[] {
    const columns = new Map<string, Vec3>();
    for (const dx of [-BODY_HALF, 0, BODY_HALF]) {
        for (const dz of [-BODY_HALF, 0, BODY_HALF]) {
            const column = new Vec3(Math.floor(at.x + dx), 0, Math.floor(at.z + dz));
            columns.set(`${column.x},${column.z}`, column);
        }
    }
    const away = (column: Vec3) => Math.hypot(column.x + 0.5 - at.x, column.z + 0.5 - at.z);
    return [...columns.values()].sort((a, b) => away(a) - away(b));
}

const HORIZONTAL = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];

/**
 * Where the bucket is aimed for a landing on `floor`, and where the water then goes. On the top of a block under the body that
 * takes it above itself (`wetsLanding`); else on the side of a wall beside where the feet come down, the water going in front of
 * it, round the feet; else nowhere: straight down, as before.
 */
export function pourAt(bot: CompanionBot, at: Vec3, floor: number): { aim: Vec3; water: Vec3 } | null {
    const columns = underFoot(at);
    for (const column of columns) {
        const ground = bot.blockAt(new Vec3(column.x, floor - 1, column.z)) as Shaped | null;
        if (!wetsLanding(ground)) continue;
        const clamp = (value: number, from: number) => Math.min(from + 1 - AIM_INSET, Math.max(from + AIM_INSET, value));
        return {
            aim: new Vec3(clamp(at.x, column.x), floor - 1 + topOf(ground as Shaped), clamp(at.z, column.z)),
            water: new Vec3(column.x, floor, column.z),
        };
    }
    for (const column of columns) {
        const feet = new Vec3(column.x, floor, column.z);
        const room = bot.blockAt(feet) as Shaped | null;
        if (!room || room.boundingBox === 'block') continue;
        for (const side of HORIZONTAL) {
            const wall = bot.blockAt(feet.plus(side)) as Shaped | null;
            if (!wall || wall.boundingBox !== 'block' || holdsWater(wall)) continue;
            return { aim: feet.offset(0.5 + side.x * 0.5, 0.5, 0.5 + side.z * 0.5), water: feet };
        }
    }
    return null;
}

/**
 * A wall to put down beside where the feet come down, when nothing round them takes the water (a roof of stairs as far as the body
 * can be steered): a block on the ground of a column the body is not over, and the water poured against its side, round the feet.
 * `against` is the ground the block goes on.
 */
export function wallToPut(bot: CompanionBot, at: Vec3, floor: number): { against: Vec3; aim: Vec3; water: Vec3 } | null {
    const columns = underFoot(at);
    const over = new Set(columns.map(column => `${column.x},${column.z}`));
    for (const column of columns) {
        const feet = new Vec3(column.x, floor, column.z);
        const room = bot.blockAt(feet) as Shaped | null;
        if (!room || room.boundingBox === 'block') continue;
        for (const side of HORIZONTAL) {
            const cell = feet.plus(side);
            if (over.has(`${cell.x},${cell.z}`)) continue;
            const free = bot.blockAt(cell) as Shaped | null;
            if (!free || !/^(cave_|void_)?air$/.test(free.name)) continue;
            const ground = bot.blockAt(cell.offset(0, -1, 0)) as Shaped | null;
            if (!ground || ground.boundingBox !== 'block') continue;
            return { against: cell.offset(0, -1, 0), aim: feet.offset(0.5 + side.x * 0.5, 0.5, 0.5 + side.z * 0.5), water: feet };
        }
    }
    return null;
}

const HOTBAR = 36;
const hotbarBlock = (bot: CompanionBot) =>
    bot.inventory.items().find(stack => SCAFFOLD.includes(stack.name) && stack.slot >= HOTBAR && stack.slot < HOTBAR + 9 && stack.slot !== HOTBAR + bot.quickBarSlot);

/**
 * A block put beside the bucket in the bar on the way down, for a wall: then it is a key away, and the wall and the water go in the
 * same tick. From the bags, the move takes clicks of the inventory there is no time for once the ground is in reach.
 */
async function stageBlock(bot: CompanionBot): Promise<void> {
    if (hotbarBlock(bot)) return;
    const stack = bot.inventory.items().find(item => SCAFFOLD.includes(item.name));
    if (!stack) return;
    const held = HOTBAR + bot.quickBarSlot;
    let target = -1;
    for (let slot = HOTBAR; slot < HOTBAR + 9 && target < 0; slot++) if (slot !== held && !bot.inventory.slots[slot]) target = slot;
    if (target < 0) target = held === HOTBAR + 8 ? HOTBAR + 7 : HOTBAR + 8;
    await bot.moveSlotItem(stack.slot, target);
}

/** The wall put down at once, the bucket back in hand: whether it went. */
function putWall(bot: CompanionBot, against: Vec3): boolean {
    const stack = hotbarBlock(bot);
    const ground = bot.blockAt(against);
    if (!stack || !ground) return false;
    const bucket = bot.quickBarSlot;
    bot.setQuickBarSlot(stack.slot - HOTBAR);
    const refused = placeNow(bot, ground, new Vec3(0, 1, 0));
    bot.setQuickBarSlot(bucket);
    return refused === null;
}

/**
 * The middle of the column nearby whose ground takes the water, when the one under the body does not: the body is steered there on
 * the way down, as a player aims a fall at the block they can pour on. One on the same level first, then the nearest.
 */
function steerTo(bot: CompanionBot, at: Vec3, floor: number): Vec3 | null {
    if (pourAt(bot, at, floor)) return null;
    let best: { to: Vec3; level: boolean; away: number } | null = null;
    for (let dx = -STEER_AROUND; dx <= STEER_AROUND; dx++) {
        for (let dz = -STEER_AROUND; dz <= STEER_AROUND; dz++) {
            const to = new Vec3(Math.floor(at.x) + dx + 0.5, at.y, Math.floor(at.z) + dz + 0.5);
            const ground = groundUnder(bot, to);
            if (!ground || !wetsLanding(bot.blockAt(ground) as Shaped | null)) continue;
            const level = ground.y + 1 === floor;
            const away = Math.hypot(to.x - at.x, to.z - at.z);
            if (!best || (level && !best.level) || (level === best.level && away < best.away)) best = { to, level, away };
        }
    }
    return best?.to ?? null;
}

/** The look at a point, as mineflayer turns the head. */
function lookOf(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
    const delta = to.minus(from);
    return { yaw: Math.atan2(-delta.x, -delta.z), pitch: Math.atan2(delta.y, Math.hypot(delta.x, delta.z)) };
}

/** How far from where it was poured the source is looked for: the body drifts on the way down, and a stair's edge sends it aside. */
const SOURCE_AROUND = 1;

/** Water a bucket takes up: a source, or a block that holds one (a slab, a stair). A stream does not go back into a bucket. */
function source(bot: CompanionBot, at: Vec3): boolean {
    const block = bot.blockAt(at);
    if (!block) return false;
    if (block.name === 'water') return Number(block.getProperties?.().level ?? 0) === 0;
    return block.getProperties?.().waterlogged === true;
}

/**
 * The source the bucket left, at or beside where it was poured, or in the block under it (a slab takes the water in). Poured over
 * the spiral of slabs of an End city's tower, the cell under the pour held a stream, five clicks on it left the bucket empty, and
 * the next fall killed the bot.
 */
function sourceNear(bot: CompanionBot, cell: Vec3): Vec3 | null {
    let best: Vec3 | null = null;
    for (let dy = -1; dy <= SOURCE_AROUND; dy++) {
        for (let dx = -SOURCE_AROUND; dx <= SOURCE_AROUND; dx++) {
            for (let dz = -SOURCE_AROUND; dz <= SOURCE_AROUND; dz++) {
                const at = cell.offset(dx, dy, dz);
                if (!source(bot, at)) continue;
                if (!best || at.distanceTo(cell) < best.distanceTo(cell)) best = at;
            }
        }
    }
    return best;
}

/** The bots taking their water back up: the hands and the head are the reflex's for that moment. */
const takingBackNow = new WeakSet<CompanionBot>();

/**
 * Whether the hands are the fall's: the bucket out on the way down, the water poured and not yet taken back, or being taken back.
 * What works the hands meanwhile (a fight's blade) waits. The hunt fought on through the fall, the sword went back in hand before
 * the pour, and the bot died of a fall of nineteen blocks with the bucket in its bags; and between the bucket and its click on the
 * way back up, five times, and the bucket was left empty.
 */
export const breakingFall = (bot: CompanionBot): boolean => {
    const state = falls.get(bot);
    return takingBackNow.has(bot) || state?.ready === true || (state?.poured ?? null) !== null;
};

/** The water poured below taken back into the empty bucket, as a player does once down. */
export async function takeBack(bot: CompanionBot, poured: Vec3, wall: Vec3 | null = null): Promise<void> {
    const cell = sourceNear(bot, poured) ?? poured;
    takingBackNow.add(bot);
    try {
        // The look reaches the server with the next tick: used at once, the bucket took the old look and missed the water,
        // and a farm's pit was left with a source in it that stopped its hopper from being put down.
        // The walk under way turns the head to its way on every tick, and the work round it takes its tool back: both are held
        // off until the bucket is used, or the look the server got was the walk's and a source was left at the foot of a shaft.
        for (let attempt = 0; attempt < TAKE_BACK_TRIES && source(bot, cell); attempt++) {
            const bucket = carried(bot, 'bucket');
            if (!bucket) {
                if (carried(bot, 'water_bucket')) console.log(`[fall] the bucket is still full: the water poured at ${poured} did not go down`);
                return;
            }
            bot.pathfinder?.setGoal(null);
            bot.clearControlStates?.();
            await bot.equip(bucket, 'hand');
            await bot.lookAtNow(cell.offset(0.5, 0.5, 0.5));
            await bot.waitForTicks(2);
            if (bot.heldItem?.name !== 'bucket') continue;
            bot.activateItem();
            await bot.waitForTicks(4);
        }
        console.log(`[fall] the water at ${cell} ${source(bot, cell) ? 'left: the bucket did not take it' : 'taken back'}`);
        // The wall it was poured against goes too, as a player breaks the block they put down to save themselves.
        const block = wall ? bot.blockAt(wall) : null;
        if (block && SCAFFOLD.includes(block.name)) {
            await bot.dig(block);
            console.log(`[fall] the wall at ${wall} taken back`);
        }
    } catch (err) {
        console.log(`[fall] the water at ${cell} left: ${(err as Error).message}`);
    } finally {
        takingBackNow.delete(bot);
    }
}

/** Whether a fall is broken with water here: a water bucket carried, outside the nether. */
export const breaksFalls = (bot: CompanionBot): boolean => dimensionOf(bot) !== 'the_nether' && carried(bot, 'water_bucket') !== undefined;

/** Once per bot. */
export function watchFalls(bot: CompanionBot): void {
    if (falls.has(bot)) return;
    guardEdges(bot);
    const state: Falling = { top: null, ready: false, poured: null, landed: 0, sent: null, floor: null, steer: null, wall: null };
    const letGo = () => {
        if (!state.steer) return;
        state.steer = null;
        bot.setControlState('forward', false);
    };
    falls.set(bot, state);
    bot.on('physicsTick', () => {
        const body = bot.entity;
        if (!body) return;
        // Gliding is no fall: the wings carry the body, and the flight is landed as a parachute (glide.ts).
        if (airborne(bot)) {
            state.top = null;
            state.ready = false;
            letGo();
            return;
        }
        // Where the server has the bot: the position of the last tick, sent once its listeners were done. The bucket's reach is
        // judged from there, and it is still there now, even if this tick has already brought the feet down onto the ground: the
        // water then goes down before the landing is told, and the server, which looks for water round the feet before it counts
        // a fall, counts none.
        const sentAt = state.sent;
        const sent = sentAt?.y ?? null;
        state.sent = body.position.clone();
        if (state.ready && !state.poured && state.floor !== null && sentAt && sent !== null && sent - state.floor <= POUR_WITHIN && bot.heldItem?.name === 'water_bucket') {
            letGo();
            const ground = body.position.floored();
            let pour = pourAt(bot, body.position, state.floor);
            if (!pour) {
                const put = wallToPut(bot, body.position, state.floor);
                if (put && putWall(bot, put.against)) {
                    pour = put;
                    state.wall = put.against.offset(0, 1, 0);
                    console.log(`[fall] a wall put down at ${state.wall} to pour against`);
                }
            }
            state.poured = pour?.water ?? new Vec3(ground.x, state.floor, ground.z);
            if (pour) {
                // From the eyes where the server has them, a tick higher: from the body's own, the click went over a wall's
                // side, onto its top, and the water stayed up there.
                const look = lookOf(sentAt.offset(0, EYES, 0), pour.aim);
                void bot.lookNow(look.yaw, look.pitch);
            } else void bot.lookNow(body.yaw, -Math.PI / 2);
            bot.activateItem();
            console.log(`[fall] water poured at ${state.poured}${pour ? '' : ' straight down, nothing near taking it round the feet'}, ${(sent - state.floor).toFixed(1)} blocks above it`);
        }
        const stood = body.onGround || (body as unknown as { isInWater?: boolean }).isInWater === true;
        if (stood) {
            state.top = null;
            state.ready = false;
            state.floor = null;
            letGo();
            if (state.poured && ++state.landed >= SETTLE_TICKS) {
                const cell = state.poured;
                const wall = state.wall;
                state.poured = null;
                state.wall = null;
                void takeBack(bot, cell, wall);
            }
            return;
        }
        state.landed = 0;
        state.top = Math.max(state.top ?? body.position.y, body.position.y);
        if (body.velocity.y >= 0 || state.poured || dimensionOf(bot) === 'the_nether') return;
        const ground = groundUnder(bot);
        if (!ground) return;
        const floor = ground.y + 1;
        if (state.top - floor < HURTS_PAST) return;
        const bucket = carried(bot, 'water_bucket');
        if (!bucket) return;
        state.floor = floor;
        if (!state.ready) {
            state.ready = true;
            console.log(`[fall] falling ${Math.round(state.top - floor)} blocks: the water bucket in hand`);
            bot.pathfinder?.setGoal(null);
            bot.clearControlStates();
            void bot
                .equip(bucket, 'hand')
                .then(() => stageBlock(bot))
                .catch(() => undefined);
            void bot.lookNow(body.yaw, -Math.PI / 2);
        }
        const to = steerTo(bot, body.position, floor);
        if (!to) return letGo();
        if (!state.steer) console.log(`[fall] the ground under keeps no water round the feet: steered to ${to.floored()}`);
        state.steer = to;
        const near = Math.hypot(to.x - body.position.x, to.z - body.position.z) <= STEER_NEAR;
        void bot.lookNow(Math.atan2(-(to.x - body.position.x), -(to.z - body.position.z)), -Math.PI / 2);
        bot.setControlState('forward', !near);
    });
}

/** Ticks of the body's own speed it is looked ahead by, for an edge: a sprint covers a block in three. */
const EDGE_AHEAD = 3;
/** A drop deeper than this hurts (a point of health a block after three): it is not walked off by mistake. */
const HURTING_DROP = 3;
/** How far down the floor is looked for under an edge: past it, it is the void, or as bad. */
const DROP_LOOKED = 64;
const HALF_WIDTH = 0.3;
/** What ends a fall without harm: the game counts no fall into it. */
const BREAKS_FALL = /^(water|bubble_column|slime_block|hay_block|powder_snow|cobweb|scaffolding)$/;
const crouched = new WeakSet<CompanionBot>();
/** The way the path-finder is walking, as it last told it: a drop it means to take is not an edge to stop at. */
const ways = new WeakMap<CompanionBot, readonly { x: number; y: number; z: number }[]>();

/** Whether stepping off into this column, from feet at `feet`, is a fall that hurts: deeper than three blocks, the void, or lava. */
function hurtingDrop(bot: CompanionBot, x: number, feet: number, z: number): boolean {
    for (let depth = 1; depth <= DROP_LOOKED; depth++) {
        const block = bot.blockAt(new Vec3(x, feet - depth, z));
        // An unloaded column says nothing: no edge is made up out of it.
        if (block === null) return false;
        if (block.name === 'lava') return true;
        if (BREAKS_FALL.test(block.name) || soaked(block as Shaped)) return false;
        if (block.boundingBox === 'block') return depth - 1 > HURTING_DROP;
    }
    return true;
}

/** The path-finder's way goes down this column: the drop is one it means to take (a jump off a roof the rule `perched` allows). */
function meant(bot: CompanionBot, x: number, feet: number, z: number): boolean {
    return (ways.get(bot) ?? []).some(node => Math.floor(node.x) === x && Math.floor(node.z) === z && Math.floor(node.y) < feet);
}

/**
 * At an edge, crouched, as a player walks a bridge: a crouched body does not walk off an edge. A walk that turned on a bridge a
 * block wide, sprinting, carried the bot past its corner and down: into the void of the End three times in one afternoon, and
 * a bridge over a ravine or a lava lake is no different. Whatever the world, only while the body is about to step over a drop that
 * hurts, and never where the path-finder's own way goes down: a crouched walk is slow, and crouched the bot drops off nothing.
 */
export function guardEdges(bot: CompanionBot): void {
    bot.on('path_update' as never, ((results: { path?: readonly { x: number; y: number; z: number }[] }) => ways.set(bot, results.path ?? [])) as never);
    for (const done of ['goal_reached', 'path_reset', 'path_stop'] as const) bot.on(done as never, (() => ways.delete(bot)) as never);
    bot.on('physicsTick', () => {
        const body = bot.entity;
        if (!body) return;
        const danger =
            body.onGround &&
            !body.isInWater &&
            (() => {
                const ahead = body.position.plus(new Vec3(body.velocity.x, 0, body.velocity.z).scaled(EDGE_AHEAD));
                const feet = Math.floor(ahead.y + 0.01);
                const cells = new Map<string, [number, number]>();
                for (const dx of [-HALF_WIDTH, HALF_WIDTH]) {
                    for (const dz of [-HALF_WIDTH, HALF_WIDTH]) {
                        const x = Math.floor(ahead.x + dx);
                        const z = Math.floor(ahead.z + dz);
                        cells.set(`${x},${z}`, [x, z]);
                    }
                }
                return [...cells.values()].some(([x, z]) => hurtingDrop(bot, x, feet, z) && !meant(bot, x, feet, z));
            })();
        if (danger) {
            // Held every tick: the path-finder lets go of the key once it has put a block down at that edge.
            crouched.add(bot);
            if (!bot.getControlState('sneak')) bot.setControlState('sneak', true);
        } else if (!danger && crouched.has(bot)) {
            crouched.delete(bot);
            bot.setControlState('sneak', false);
        }
    });
}

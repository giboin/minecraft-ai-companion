import { Vec3 } from 'vec3';
import { type CompanionBot, dimensionOf } from './shared.ts';

// A fall that would hurt is broken with water, as players do: the bucket in hand on the way down, looking at the ground, poured
// on it just before the feet get there, and taken back up once landed. Water breaks any fall, and no armor does. A reflex of the
// body, on every tick of the physics whatever the bot is doing (knocked off a column by the dragon, a slip off a ledge). Not in
// the nether, where water boils away.

/** Blocks fallen past which a fall hurts at all (a point of health a block after three), and enough for the bucket to be worth it. */
const HURTS_PAST = 5;
/** How far above the ground the water is poured: as soon as the ground is within the reach of a click from the eyes. */
const POUR_WITHIN = 4.4 - 1.62;
/** How far down the ground is looked for. */
const GROUND_BELOW = 96;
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
    /** The height last told to the server: the position of the tick before. */
    sent: number | null;
    /** The top of the ground the fall ends on. */
    floor: number | null;
}

const falls = new WeakMap<CompanionBot, Falling>();

/** What a fall ends in without harm: water, and the plants that only grow in it. */
const SOFT = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;

/**
 * The highest solid block under the bot, null over the void or over water. A swimmer bobbing at the surface is out of the
 * water for a tick on the way down: measured to the sea floor, that was a fall of twenty blocks, and the bucket came out
 * in the middle of every swim.
 */
function groundUnder(bot: CompanionBot): Vec3 | null {
    const at = bot.entity.position.floored();
    for (let y = at.y; y >= at.y - GROUND_BELOW; y--) {
        const block = bot.blockAt(new Vec3(at.x, y, at.z));
        if (!block) continue;
        if (SOFT.test(block.name) || block.getProperties?.().waterlogged === true) return null;
        if (y < at.y && block.boundingBox === 'block') return block.position;
    }
    return null;
}

const carried = (bot: CompanionBot, name: string) => bot.inventory.items().find(stack => stack.name === name);

/** The water poured below taken back into the empty bucket, as a player does once down. */
async function takeBack(bot: CompanionBot, cell: Vec3): Promise<void> {
    try {
        const bucket = carried(bot, 'bucket');
        if (!bucket || bot.blockAt(cell)?.name !== 'water') return;
        await bot.equip(bucket, 'hand');
        await bot.lookAtNow(cell.offset(0.5, 0.5, 0.5));
        bot.activateItem();
        console.log(`[fall] the water at ${cell} taken back`);
    } catch (err) {
        console.log(`[fall] the water at ${cell} left: ${(err as Error).message}`);
    }
}

/** Whether a fall is broken with water here: a water bucket carried, outside the nether. */
export const breaksFalls = (bot: CompanionBot): boolean => dimensionOf(bot) !== 'the_nether' && carried(bot, 'water_bucket') !== undefined;

/** Once per bot. */
export function watchFalls(bot: CompanionBot): void {
    if (falls.has(bot)) return;
    guardVoidEdges(bot);
    const state: Falling = { top: null, ready: false, poured: null, landed: 0, sent: null, floor: null };
    falls.set(bot, state);
    bot.on('physicsTick', () => {
        const body = bot.entity;
        if (!body) return;
        // Where the server has the bot: the position of the last tick, sent once its listeners were done. The bucket's reach is
        // judged from there, and it is still there now, even if this tick has already brought the feet down onto the ground: the
        // water then goes down before the landing is told, and the server, which looks for water round the feet before it counts
        // a fall, counts none.
        const sent = state.sent;
        state.sent = body.position.y;
        if (state.ready && !state.poured && state.floor !== null && sent !== null && sent - state.floor <= POUR_WITHIN && bot.heldItem?.name === 'water_bucket') {
            const ground = body.position.floored();
            state.poured = new Vec3(ground.x, state.floor, ground.z);
            void bot.lookNow(body.yaw, -Math.PI / 2);
            bot.activateItem();
            console.log(`[fall] water poured at ${state.poured}, ${(sent - state.floor).toFixed(1)} blocks above it`);
        }
        const stood = body.onGround || (body as unknown as { isInWater?: boolean }).isInWater === true;
        if (stood) {
            state.top = null;
            state.ready = false;
            state.floor = null;
            if (state.poured && ++state.landed >= SETTLE_TICKS) {
                const cell = state.poured;
                state.poured = null;
                void takeBack(bot, cell);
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
            void bot.equip(bucket, 'hand').catch(() => undefined);
            void bot.lookNow(body.yaw, -Math.PI / 2);
        }
    });
}

/** Ticks of the body's own speed it is looked ahead by, for an edge: a sprint covers a block in three. */
const EDGE_AHEAD = 3;
/** Under a column with nothing solid this far down, it is the void. */
const VOID_BELOW = 64;
const HALF_WIDTH = 0.3;
const crouched = new WeakSet<CompanionBot>();

/** Nothing solid under this column, down to the void: no ledge to land on. */
function overVoid(bot: CompanionBot, x: number, y: number, z: number): boolean {
    for (let depth = 1; depth <= VOID_BELOW; depth++) {
        const block = bot.blockAt(new Vec3(x, y - depth, z));
        if (block === null) return false;
        if (block.boundingBox === 'block') return false;
    }
    return true;
}

/**
 * At the edge of the void, crouched, as players walk a bridge in the End: a crouched body does not walk off an edge. A walk that turns
 * on a bridge a block wide, sprinting, carried the bot past its corner and down; three times in one afternoon. Only in the End, where
 * every edge may be the void's, and only while the body is about to be over it: a crouched walk is slow.
 */
export function guardVoidEdges(bot: CompanionBot): void {
    bot.on('physicsTick', () => {
        const body = bot.entity;
        if (!body) return;
        const danger =
            dimensionOf(bot) === 'the_end' &&
            body.onGround &&
            (() => {
                const ahead = body.position.plus(new Vec3(body.velocity.x, 0, body.velocity.z).scaled(EDGE_AHEAD));
                const feet = Math.floor(ahead.y + 0.01);
                return [-HALF_WIDTH, HALF_WIDTH].some(dx => [-HALF_WIDTH, HALF_WIDTH].some(dz => overVoid(bot, Math.floor(ahead.x + dx), feet, Math.floor(ahead.z + dz))));
            })();
        if (danger && !crouched.has(bot)) {
            crouched.add(bot);
            bot.setControlState('sneak', true);
        } else if (!danger && crouched.has(bot)) {
            crouched.delete(bot);
            bot.setControlState('sneak', false);
        }
    });
}

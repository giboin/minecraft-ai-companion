import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { getOff } from './ride.ts';
import { type CompanionBot, wait } from './shared.ts';

// ---- rails ---------------------------------------------------------------------------
//
// A line of rails is a way someone laid down to go somewhere: a player who finds one going their way
// gets in a cart and rides it to its end, then takes the cart back. The bot does the same with the
// cart it carries, or an empty one standing on the line. Nothing here lays rails or makes a cart.

const RAIL = /^(rail|powered_rail|detector_rail|activator_rail)$/;
/** A rail is looked for this near the bot: further off, walking to it eats what the ride saves. */
const BOARD_WITHIN = 12;
/** A journey shorter than this is walked; a ride must save as much as this to be worth boarding. */
const RIDE_FROM = 48;
const WORTH_RIDING = 32;
/** The longest line followed: the loaded world rarely holds more. */
const MAX_RAILS = 4000;
/** An empty cart on the line is used from this far along it. */
const CART_NEAR = 16;
/** A cart, like a boat, breaks under blows that come close together: a bare hand takes a dozen of them. */
const BLOWS = 20;
const BLOW_MS = 250;
/** How long a cart is given to come to rest at the end of its line. */
const CART_SETTLES_MS = 3000;
/** The longest a ride is let go on. */
const RIDE_MS = 5 * 60_000;

type Cell = { readonly x: number; readonly y: number; readonly z: number };
const keyOf = (cell: Cell) => `${cell.x},${cell.y},${cell.z}`;

/** The two ways a rail of this shape leads, as steps on the level (an ascending rail leads one block up on its side). */
const WAYS: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
    north_south: [[0, 0, -1], [0, 0, 1]],
    east_west: [[1, 0, 0], [-1, 0, 0]],
    ascending_east: [[1, 1, 0], [-1, 0, 0]],
    ascending_west: [[-1, 1, 0], [1, 0, 0]],
    ascending_north: [[0, 1, -1], [0, 0, 1]],
    ascending_south: [[0, 1, 1], [0, 0, -1]],
    south_east: [[0, 0, 1], [1, 0, 0]],
    south_west: [[0, 0, 1], [-1, 0, 0]],
    north_west: [[0, 0, -1], [-1, 0, 0]],
    north_east: [[0, 0, -1], [1, 0, 0]],
};

const isRail = (bot: CompanionBot, cell: Cell) => RAIL.test(bot.blockAt(new Vec3(cell.x, cell.y, cell.z))?.name ?? '');

/** The rails a rail leads to: on its level, or a block lower where the next one climbs towards it. */
function linked(bot: CompanionBot, cell: Cell): Cell[] {
    const shape = String(bot.blockAt(new Vec3(cell.x, cell.y, cell.z))?.getProperties().shape ?? '');
    return (WAYS[shape] ?? []).flatMap(([dx, dy, dz]) => {
        const next = { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
        if (isRail(bot, next)) return [next];
        const below = { ...next, y: next.y - 1 };
        return isRail(bot, below) ? [below] : [];
    });
}

/** The line through a rail, from one end to the other, with the index of that rail in it. */
export function railLine(bot: CompanionBot, from: Cell): { readonly rails: readonly Cell[]; readonly at: number } {
    const seen = new Set([keyOf(from)]);
    const follow = (start: Cell): Cell[] => {
        const way: Cell[] = [];
        let at = start;
        while (way.length < MAX_RAILS) {
            const next = linked(bot, at).find(cell => !seen.has(keyOf(cell)));
            if (!next) break;
            seen.add(keyOf(next));
            way.push(next);
            at = next;
        }
        return way;
    };
    const [one, other] = linked(bot, from);
    const back = one ? (seen.add(keyOf(one)), [one, ...follow(one)]) : [];
    const ahead = other && !seen.has(keyOf(other)) ? (seen.add(keyOf(other)), [other, ...follow(other)]) : [];
    return { rails: [...back.reverse(), from, ...ahead], at: back.length };
}

/** An empty minecart standing on the line near the rail where the bot gets on. */
function emptyCart(bot: CompanionBot, near: Cell): Entity | undefined {
    const spot = new Vec3(near.x + 0.5, near.y, near.z + 0.5);
    return Object.values(bot.entities).find(entity => entity.name === 'minecart' && (entity.passengers?.length ?? 0) === 0 && entity.position.distanceTo(spot) <= CART_NEAR);
}

/**
 * Before a long walk: a line of rails near the bot whose end lies much nearer `to` is ridden there, in
 * the cart the bot carries or an empty one on the line, and the cart the bot put down is taken back.
 * Does nothing when there is no such line or no cart: the walk goes on as before.
 */
export async function rideRails(bot: CompanionBot, to: { readonly x: number; readonly z: number }): Promise<boolean> {
    if (bot.interrupt_code || bot.vehicle) return false;
    const here = bot.entity.position;
    const away = Math.hypot(here.x - to.x, here.z - to.z);
    if (away < RIDE_FROM) return false;
    const ids = Object.values(bot.registry.blocksByName)
        .filter(block => RAIL.test(block.name))
        .map(block => block.id);
    const near = bot.findBlocks({ matching: ids, maxDistance: BOARD_WITHIN, count: 1 })[0];
    if (!near) return false;
    const carried = bot.inventory.items().some(stack => stack.name === 'minecart');
    const { rails, at } = railLine(bot, near);
    const far = (cell: Cell) => Math.hypot(cell.x + 0.5 - to.x, cell.z + 0.5 - to.z);
    // One end or the other: a cart stops where its rails end, and nowhere else.
    const ends = [rails[0]!, rails[rails.length - 1]!].filter(end => keyOf(end) !== keyOf(near));
    const end = ends.sort((a, b) => far(a) - far(b))[0];
    if (!end) return false;
    const saved = away - far(end) - here.distanceTo(new Vec3(near.x, near.y, near.z));
    if (saved < WORTH_RIDING) return false;
    const standing = emptyCart(bot, near);
    if (!carried && !standing) {
        console.log(`[rails] a line of ${rails.length} rails would save ${saved.toFixed(0)} blocks, and I have no cart`);
        return false;
    }
    console.log(`[rails] riding ${rails.length - 1} rails from ${keyOf(near)} to ${keyOf(end)}: ${saved.toFixed(0)} blocks saved`);
    let cart: Entity | undefined = standing;
    let mine = false;
    if (!cart) {
        const walked = await bricks.goTo(bot, { cell: near, within: 2 });
        if (!walked.ok) return false;
        const before = new Set(Object.values(bot.entities).map(entity => entity.id));
        const put = await bricks.useOnBlock(bot, 'minecart', near);
        if (!put.ok) return false;
        for (let waited = 0; waited < 1500 && !cart; waited += 100) {
            await wait(100);
            cart = Object.values(bot.entities).find(entity => entity.name === 'minecart' && !before.has(entity.id));
        }
        if (!cart) return false;
        mine = true;
    }
    const seat: Entity = cart;
    if (!mine) {
        const walked = await bricks.goTo(bot, { entity: seat, within: 2 });
        if (!walked.ok) return false;
    }
    const seated = await bricks.useOnEntity(bot, null, seat);
    // Read afresh: the bot sat in nothing when this began.
    const sitting = (): Entity | null => bot.vehicle;
    for (let waited = 0; waited < 1500 && sitting() !== seat; waited += 100) await wait(100);
    if (!seated.ok || sitting() !== seat) return false;
    // Pushed towards the next rail on the way to the end first: from the middle of a line, the push decides the way.
    const toward = rails[at + (rails.indexOf(end) > at ? 1 : -1)] ?? end;
    let rode = await bricks.ride(bot, { x: toward.x + 0.5, z: toward.z + 0.5 }, true, 4000);
    if (rode.ok || rode.why === 'no_way') rode = await bricks.ride(bot, { x: end.x + 0.5, z: end.z + 0.5 }, true, RIDE_MS);
    await getOff(bot);
    // The cart put down is taken back once it stands still within reach: at a station, the end of the line holds it. One
    // that rolls on (powered rails up to a block it bounces off) is left to them.
    if (mine && !bot.interrupt_code) {
        let still = 0;
        let last = seat.position.clone();
        for (let waited = 0; waited < CART_SETTLES_MS && still < 3 && bot.entities[seat.id]; waited += 100) {
            await wait(100);
            still = seat.position.distanceTo(last) < 0.05 ? still + 1 : 0;
            last = seat.position.clone();
        }
        for (let blow = 0; blow < BLOWS && bot.entities[seat.id] && !bot.interrupt_code; blow++) {
            if (!(await bricks.attack(bot, seat)).ok) break;
            await wait(BLOW_MS);
        }
        if (!bot.entities[seat.id]) {
            await wait(500);
            await bricks.pickUp(bot, 6);
        }
    }
    return rode.ok;
}

// Bricks 2 to 5: what a player does to a block within reach.
import type { Block } from 'prismarine-block';
import { Vec3 } from 'vec3';
import type { Facing } from '../room.ts';
import { AHEAD, type BlockState, clicksTo, orientationOf, placements, settable, STEPS, unlike } from './orientation.ts';
import { enchantmentsOf, isEnchanted, kindOf, wearOf } from './items.ts';
import { pouredOwn } from './rules.ts';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

const vec = (cell: Cell) => new Vec3(cell.x, cell.y, cell.z);
const FACES: readonly Vec3[] = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
export const TOP = new Vec3(0, 1, 0);

/** A whole cube: what a torch hangs on. A fence, a slab or a pane is solid too, and holds none on its side. */
function wholeCube(block: Block | null): boolean {
    const shapes = block?.shapes;
    if (block?.boundingBox !== 'block' || !shapes || shapes.length !== 1) return false;
    const [x0, y0, z0, x1, y1, z1] = shapes[0]!;
    return x0 === 0 && y0 === 0 && z0 === 0 && x1 === 1 && y1 === 1 && z1 === 1;
}

const SIDEWAYS = [
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
];

/**
 * The wall beside a cell a torch hangs on, the way a player lights a corridor or a room: on the wall, not under their feet.
 * The sides in `prefer` first (a gallery's walls rather than the rock ahead, dug next). Null when no side is a whole block.
 */
export function torchWall(bot: BrickBot, cell: Cell, prefer: readonly { x: number; z: number }[] = []): Cell | null {
    for (const side of [...prefer, ...SIDEWAYS]) {
        const wall = { x: cell.x + side.x, y: cell.y, z: cell.z + side.z };
        if (wholeCube(bot.blockAt(new Vec3(wall.x, wall.y, wall.z)))) return wall;
    }
    return null;
}

/** The faces as the game numbers them: below, above, north, south, west, east. */
const FACE_OF_NUMBER: readonly Vec3[] = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(1, 0, 0)];

/**
 * Look so that what is emptied lands in `into`: at a face of a solid block around it, the floor
 * first, then the sides. What the look really meets is checked, since anything in between takes
 * the water instead. False when no face of it is in sight from here.
 */
async function aimInto(bot: BrickBot, into: Vec3): Promise<boolean> {
    for (const towards of [new Vec3(0, -1, 0), ...SIDES_AROUND]) {
        const against = bot.blockAt(into.plus(towards));
        if (against?.boundingBox !== 'block') continue;
        const face = towards.scaled(-1);
        await bot.lookAt(against.position.offset(0.5 + face.x * 0.5, 0.5 + face.y * 0.5, 0.5 + face.z * 0.5), true);
        // The new look reaches the server with the next tick: a click before it is aimed with the old one.
        await bot.waitForTicks?.(2);
        // The ray-cast block also says which face it hit; the type declarations leave that out.
        const seen = bot.blockAtCursor?.(REACH + 1) as (Block & { face?: number }) | null | undefined;
        // No ray-casting (a world made up for the tests): the look is taken at its word.
        if (seen === undefined) return true;
        const hit = seen?.face !== undefined ? FACE_OF_NUMBER[seen.face] : undefined;
        if (seen && hit && seen.position.plus(hit).equals(into)) return true;
        console.log(`[brick] aiming into ${into.x},${into.y},${into.z} past the ${against.name} below/beside it, the look meets ${seen ? `${seen.name} at ${seen.position.x},${seen.position.y},${seen.position.z} face ${seen.face}` : 'nothing'}`);
    }
    return false;
}

const isSource = (block: Block | null, liquid: string): boolean => {
    if (block?.name !== liquid) return false;
    // Optional call: blocks made up by hand (tests) may have no properties.
    const level: unknown = block.getProperties?.().level;
    return level === undefined || Number(level) === 0;
};

/** The source blocks of a liquid within two blocks of a cell, as "x,y,z". */
function sourcesAround(bot: BrickBot, at: Vec3, liquid: string): Set<string> {
    const found = new Set<string>();
    for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -1; dy <= 2; dy++) {
            for (let dz = -2; dz <= 2; dz++) {
                const p = at.offset(dx, dy, dz);
                if (isSource(bot.blockAt(p), liquid)) found.add(`${p.x},${p.y},${p.z}`);
            }
        }
    }
    return found;
}

/** Take a source of liquid back into the bucket just emptied. */
async function scoop(bot: BrickBot, spot: string): Promise<void> {
    const [x = 0, y = 0, z = 0] = spot.split(',').map(Number);
    const bucket = carried(bot, 'bucket');
    if (!bucket) return;
    try {
        await bot.equip(bucket, 'hand');
        await bot.lookAt(new Vec3(x + 0.5, y + 0.5, z + 0.5), true);
        await bot.waitForTicks(2);
        bot.activateItem();
        await sleep(250);
        bot.deactivateItem();
    } catch {
        // Out of sight or reach: the stray water stays, and the failure says where it went.
    }
}

const SIDES_AROUND: readonly Vec3[] = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];

function withinReach(bot: BrickBot, cell: Cell): boolean {
    return bot.entity.position.offset(0, bot.entity.height, 0).distanceTo(vec(cell).offset(0.5, 0.5, 0.5)) <= REACH + 1;
}

/** How many of a kind are carried, stack by stack (a bucket or a bottle does not stack): a water bottle by what it holds. */
function buckets(bot: BrickBot, item: string): number {
    const offHand = bot.inventory.slots[45];
    return bot.inventory.items().filter(stack => kindOf(stack) === item).length + (offHand && kindOf(offHand) === item ? 1 : 0);
}

/**
 * What is filled from a liquid where the look meets it, and what it becomes: a bucket from a source only, a glass bottle from
 * any water. Used as an item, not on the block's face: a bottle clicked on water as on a block filled nothing.
 */
const FILLED: Readonly<Record<string, Readonly<Record<string, { readonly into: string; readonly source: boolean }>>>> = {
    bucket: { water: { into: 'water_bucket', source: true }, lava: { into: 'lava_bucket', source: true } },
    glass_bottle: { water: { into: 'water_bottle', source: false } },
};

function carried(bot: BrickBot, item: string) {
    return bot.inventory.items().find(stack => stack.name === item) ?? (bot.inventory.slots[45]?.name === item ? bot.inventory.slots[45] : null);
}

/** The first block the look meets, the liquid included: what a bucket click would act on. */
function sightOf(bot: BrickBot, liquid: string): Block | null {
    const eye = bot.entity.position.offset(0, ((bot.entity as { eyeHeight?: number }).eyeHeight ?? 1.62), 0);
    const pitch = bot.entity.pitch;
    const yaw = bot.entity.yaw;
    const direction = new Vec3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    return lineOfSight(bot, eye, direction, liquid);
}

function lineOfSight(bot: BrickBot, eye: Vec3, direction: Vec3, liquid: string): Block | null {
    const world = (bot as unknown as { world?: { raycast?: (from: Vec3, dir: Vec3, range: number, matcher: (block: Block, iter: { intersect(shapes: unknown, at: Vec3): unknown }) => boolean) => Block | null } }).world;
    if (!world?.raycast) return null;
    return world.raycast(eye, direction, REACH + 1, (block, iter) => (block.name === liquid && isSource(block, liquid)) || (block.boundingBox === 'block' && iter.intersect(block.shapes, block.position) !== null));
}

/**
 * Look at a source of liquid at a point in plain sight: the middle of its surface first, then
 * around it, then its middle. False when something solid hides every one of them. A world
 * made up for the tests, with no ray-casting, takes the first look at its word.
 */
async function aimAtLiquid(bot: BrickBot, at: Vec3, liquid: string): Promise<boolean> {
    const eye = bot.entity.position.offset(0, ((bot.entity as { eyeHeight?: number }).eyeHeight ?? 1.62), 0);
    const points = [[0.5, 0.85, 0.5], [0.25, 0.85, 0.25], [0.75, 0.85, 0.25], [0.25, 0.85, 0.75], [0.75, 0.85, 0.75], [0.5, 0.5, 0.5]];
    for (const [x = 0.5, y = 0.5, z = 0.5] of points) {
        const target = at.offset(x, y, z);
        const seen = lineOfSight(bot, eye, target.minus(eye).normalize(), liquid);
        // Any source of it met first will do (in a pond, the one in front of the one picked):
        // a bucket fills from whichever it meets. Only something solid in the way does not.
        if (seen !== null && seen.name !== liquid) continue;
        await bot.lookAt(target, true);
        // The look reaches the server with the next movement packet: a click sent at once is aimed
        // where the bot looked before, and fills nothing.
        await bot.waitForTicks?.(2);
        return true;
    }
    return false;
}

/** Brick 2: break the block in a cell. The door picks what to hold for it (tools.ts): the best tool carried, or bare hands. */
export async function breakBlock(bot: BrickBot, cell: Cell): Promise<Done> {
    const block = bot.blockAt(vec(cell));
    if (!block || block.boundingBox === 'empty' && block.name.endsWith('air')) return failed('no_target', 'nothing there');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    if (block.name === 'bedrock' || block.name === 'water' || block.name === 'lava') return failed('refused', `${block.name} cannot be broken`);
    try {
        await bot.dig(block, true);
        return done;
    } catch (err) {
        return failed(bot.interrupt_code ? 'interrupted' : 'refused', err instanceof Error ? err.message : String(err));
    }
}

/** A block wanted in a given state: its name when the item is called otherwise (a torch on a wall is a `wall_torch`). */
export interface Shape {
    readonly block?: string;
    readonly state: BlockState;
}

/**
 * Brick 3: put the named item down as a block in a cell, against whatever solid block touches it.
 * With a state (`facing`, or a `Shape`: the half of stairs, a slab on top, the axis of a log, the
 * sixteenth a sign turns to...), the face clicked, where on it and the look are those that give it
 * (orientation.ts), and what came is checked: a block in another state is taken back up, and the
 * brick says how it came out.
 */
export async function placeBlock(bot: BrickBot, item: string, cell: Cell, shape?: Facing | Shape, hold?: Cell): Promise<Done> {
    const stack = carried(bot, item);
    if (!stack) return failed('no_item', item);
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    const at = vec(cell);
    const block = typeof shape === 'object' ? (shape.block ?? item) : item;
    // A way to face given for a block the game does not turn is no state: put down as any block.
    const want: BlockState = shape === undefined ? {} : typeof shape === 'string' ? (orientationOf(item) ? { facing: shape } : {}) : settable(shape.state, block);
    const before = bot.blockAt(at)?.name;
    const solid = (side: Vec3) => bot.blockAt(at.minus(side))?.boundingBox === 'block';
    const held = (side: Vec3) => !hold || at.minus(side).equals(vec(hold));
    try {
        await bot.equip(stack, 'hand');
        if (Object.keys(want).length === 0) {
            // Against the neighbour named, when one is (what hangs on a side takes on that one only); else the first solid one.
            const face = hold ? vec(hold).minus(at) : FACES.find(direction => bot.blockAt(at.plus(direction))?.boundingBox === 'block');
            if (!face) return failed('refused', 'nothing to place it against');
            const against = bot.blockAt(at.plus(face));
            if (!against) return failed('no_target');
            await bot.lookAt(against.position.offset(0.5, 0.5, 0.5));
            // The face of the neighbour that looks towards the cell.
            await bot.placeBlock(against, face.scaled(-1));
        } else {
            const ways = placements(block, want);
            if (ways.length === 0) return failed('refused', `I do not know how to put ${block} down ${describe(want)}`);
            const way = ways.find(option => solid(step(option.side)) && held(step(option.side)));
            if (!way) return failed('refused', `nothing to put ${block} against ${describe(want)}`);
            const side = step(way.side);
            const against = bot.blockAt(at.minus(side))!;
            // Clicked where the state wants it: high or low on a side, the middle of a floor or a ceiling.
            const delta = new Vec3(0.5 + side.x * 0.5, side.y === 0 ? way.height : 0.5 + side.y * 0.5, 0.5 + side.z * 0.5);
            const place = bot as unknown as PlaceWithOptions;
            if (way.yaw !== null || way.pitch !== AHEAD) {
                // The game reads the way the player looks, not where they click: look that way, and keep that look for the
                // click instead of turning to the block as placing usually does. The look reaches the server with the next tick.
                await bot.look(way.yaw ?? bot.entity.yaw, way.pitch, true);
                await bot.waitForTicks?.(2);
                await place._placeBlockWithOptions(against, side, { forceLook: 'ignore', delta });
            } else await place._placeBlockWithOptions(against, side, { forceLook: true, delta });
            if (way.twice) {
                // A slab made double: the second one onto the first, on its top face.
                await sleep(150);
                const first = bot.blockAt(at);
                if (first && first.name === block) await place._placeBlockWithOptions(first, new Vec3(0, 1, 0), { forceLook: true, delta: new Vec3(0.5, 0.5, 0.5) });
            }
        }
    } catch {
        // The game often confirms late: what the cell holds now decides.
    }
    await sleep(150);
    let placed = bot.blockAt(at);
    if (placed?.name === before) return failed('refused', 'the block did not appear');
    if (!placed || Object.keys(want).length === 0) return done;
    // What putting down does not set (a door open, a repeater's delay, a lever thrown) is set by using what came, as a player does.
    for (const [key, value] of Object.entries(want)) {
        const clicks = clicksTo(block, key, String(placed.getProperties?.()[key]), value) ?? 0;
        // With the hand empty, as the click brick does: crouched, a click with something in hand puts it down instead of using the
        // block. Crouched at the edge of the rows of an enderman farm, forty blocks up, its trapdoors never opened, and each one
        // taken back fell to the bottom.
        if (clicks > 0) await bot.unequip('hand').catch(() => undefined);
        try {
            for (let click = 0; click < clicks; click++) {
                await bot.activateBlock(placed);
                await sleep(150);
                placed = bot.blockAt(at) ?? placed;
            }
        } catch {
            // Left as it came: the check below says so.
        }
    }
    const wrong = unlike(want, placed.getProperties?.() ?? {}, block);
    if (wrong.length === 0) return done;
    // In another state: stairs upside down are no stairs. Taken back, so that it can be put down again.
    try {
        await bot.dig(placed, true);
    } catch {
        // Left as it is: the failure says how it came.
    }
    return failed('refused', `${TAKEN_BACK} ${wrong.join(', ')}`);
}

const step = (direction: keyof typeof STEPS): Vec3 => {
    const { x, y, z } = STEPS[direction];
    return new Vec3(x, y, z);
};

const describe = (want: BlockState): string => `with ${Object.entries(want).map(([key, value]) => `${key} ${value}`).join(', ')}`;

/** In mineflayer, missing from its type declarations: placing with options, among them not turning to the block. */
interface PlaceWithOptions {
    _placeBlockWithOptions(block: Block, face: Vec3, options: { forceLook?: boolean | 'ignore'; delta?: Vec3 }): Promise<void>;
}

/** How a block that came in another state, and was taken back, is told: what it dropped is the caller's to pick up. */
export const TAKEN_BACK = 'it came with';

/** Brick 4: use an item on a block: a hoe on earth, flint and steel on obsidian, a bucket on water. */
export async function useOnBlock(bot: BrickBot, item: string, cell: Cell, face: Vec3 = TOP): Promise<Done> {
    const stack = carried(bot, item);
    if (!stack) return failed('no_item', item);
    const block = bot.blockAt(vec(cell));
    if (!block) return failed('no_target');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    // Only a source fills a bucket: running water or lava is clicked in vain.
    const fills = FILLED[item];
    const filling = fills?.[block.name] ? block.name : undefined;
    const filled = filling ? fills![filling]! : undefined;
    if (fills && (!filled || (filled.source && !isSource(block, filling!)))) return failed('refused', `${block.name} at ${cell.x},${cell.y},${cell.z} is not ${filled ? 'a source ' : ''}to fill a ${item.replaceAll('_', ' ')} from`);
    const filledBefore = filled ? buckets(bot, filled.into) : 0;
    try {
        await bot.equip(stack, 'hand');
        if (filling) {
            // Filled where the look first meets the liquid: a point of it in plain sight, not one
            // behind the rock of a niche or the rim of a hole.
            if (!(await aimAtLiquid(bot, block.position, filling))) return failed('hidden', `the ${filling} at ${cell.x},${cell.y},${cell.z} is not in plain sight from here`);
        } else {
            await bot.lookAt(block.position.offset(0.5 + face.x * 0.5, 0.5 + face.y * 0.5, 0.5 + face.z * 0.5), true);
        }
        // A bucket is emptied or filled where the bot looks, a bottle filled; anything else is applied to the block's face.
        if (item.endsWith('bucket') || filled) {
            // Emptied where the look lands: on the block in front of a hole at the bottom of it, a
            // block higher, water then runs over the field. Not emptied at all rather than there.
            const into = block.position.plus(face);
            if (!filled && !(await aimInto(bot, into))) {
                const why = `no face around ${into.x},${into.y},${into.z} in sight to empty it against`;
                console.log(`[brick] ${item} not emptied: ${why}`);
                return failed('hidden', why);
            }
            const liquid = item === 'water_bucket' ? 'water' : item === 'lava_bucket' ? 'lava' : null;
            const before = liquid ? sourcesAround(bot, into, liquid) : new Set<string>();
            bot.activateItem();
            await sleep(250);
            bot.deactivateItem();
            // Where the source really is, not water that ran in from elsewhere: if it is not where
            // it was meant to go, it is taken back up before it floods what is around.
            if (liquid) {
                await sleep(250);
                if (!isSource(bot.blockAt(into), liquid)) {
                    const stray = [...sourcesAround(bot, into, liquid)].find(spot => !before.has(spot));
                    console.log(`[brick] ${item} emptied, but no ${liquid} source at ${into.x},${into.y},${into.z}${stray ? `: it went to ${stray}, taking it back` : ''}`);
                    if (stray) await scoop(bot, stray);
                    return failed('hidden', `the ${liquid} did not land at ${into.x},${into.y},${into.z}${stray ? ` but at ${stray}` : ''}`);
                }
                if (liquid === 'water') pouredOwn(bot, into);
            }
            // A bucket filled is one more in the bags; none means the click met something else.
            if (filling && filled) {
                await sleep(250);
                if (buckets(bot, filled.into) <= filledBefore) {
                    const seen = sightOf(bot, filling);
                    return failed('hidden', `no ${filled.into} after clicking the ${filling} at ${cell.x},${cell.y},${cell.z} (the look met ${seen ? `${seen.name} at ${seen.position.x},${seen.position.y},${seen.position.z}` : 'nothing'}, standing at ${bot.entity.position.floored().toString()})`);
                }
            }
        } else {
            await bot.activateBlock(block, face);
        }
        await sleep(250);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/** Brick 5: work a block with an empty hand: a door, a lever, a button, a bed. */
export async function activateBlock(bot: BrickBot, cell: Cell): Promise<Done> {
    const block = bot.blockAt(vec(cell));
    if (!block || block.name.endsWith('air')) return failed('no_target');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    try {
        await bot.unequip('hand');
    } catch {
        // Nothing in hand already, or nowhere to put it: the click goes through all the same.
    }
    try {
        await bot.activateBlock(block);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    }
}

/** How long the offers of an enchanting table are waited for once the item is on it. */
const OFFERS_MS = 3000;
/** The offers are taken as they stand once they held this long, read every so often. */
const OFFERS_STILL_MS = 300;
const OFFERS_POLL_MS = 50;
const LAPIS = 'lapis_lazuli';
/** The detail of a table's refusal held to what was asked: none of its offers shows a wanted enchantment. */
export const UNWANTED = 'unwanted';

/**
 * Brick 5 continued, at an enchanting table within reach: put an item that is not enchanted yet on it with lapis, and take
 * one of its three offers that the levels held and the lapis pay for, costing no more than `spend` levels; of those, the
 * ones of `level` at least when there are any: the first that shows an enchantment of `want` (the most wanted first), else
 * the best. The item comes back enchanted. When every offer
 * asks for more levels than are held, it fails with `too_low` and the lowest level asked as its detail.
 */
export async function enchant(bot: BrickBot, cell: Cell, item: string, choice: { readonly want: readonly string[]; readonly spend: number; readonly level?: number; readonly strict?: boolean } = { want: [], spend: 3 }): Promise<Done> {
    const { want, spend } = choice;
    const block = bot.blockAt(vec(cell));
    if (block?.name !== 'enchanting_table') return failed('no_target');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    const target = bot.inventory.items().find(stack => stack.name === item && !isEnchanted(stack));
    if (!target) return failed('no_item', item);
    const lapis = bot.inventory.items().find(stack => stack.name === LAPIS);
    if (!lapis) return failed('no_item', LAPIS);
    let table: Awaited<ReturnType<BrickBot['openEnchantmentTable']>> | undefined;
    const count = (name: string) => bot.inventory.items().reduce((sum, stack) => sum + (stack.name === name ? stack.count : 0), 0);
    // What the bags should hold once the table is closed: everything back, but the lapis an enchantment took.
    const lapisBefore = count(LAPIS);
    const itemBefore = count(item);
    let lapisTaken = 0;
    let itemTaken = 0;
    try {
        await bot.lookAt(vec(cell).offset(0.5, 0.75, 0.5), true);
        table = await bot.openEnchantmentTable(block);
        // The slots of the bags are numbered from the window that is open: the item is looked up in the table's.
        const inWindow = table.items();
        const put = inWindow.find(stack => stack.name === item && !isEnchanted(stack));
        const pay = inWindow.find(stack => stack.name === LAPIS);
        if (!put || !pay) return failed('no_item', put ? LAPIS : item);
        await table.putTargetItem(put);
        await table.putLapis(pay);
        // The game sends the offers once the item is on the table, one property after the other: they are read once they
        // have stopped changing. A level of 0 is an offer there is none of; taken before the third had come, the first
        // two were all the bot chose from.
        const offers = () => table!.enchantments.map(offer => offer.level).join(',');
        const offered = () => table!.enchantments.some(offer => offer.level > 0);
        let seen = offers();
        let still = 0;
        for (const until = Date.now() + OFFERS_MS; Date.now() < until && !(offered() && still >= OFFERS_STILL_MS); ) {
            await sleep(OFFERS_POLL_MS);
            const now = offers();
            still = now === seen ? still + OFFERS_POLL_MS : 0;
            seen = now;
        }
        if (!offered()) return failed('no_offer', item);
        const level = bot.experience.level;
        const paid = Math.min(pay.count, spend, 3);
        // The n-th offer costs n lapis and n levels, and asks for its own level beforehand. Each shows one of the
        // enchantments it gives: the one the player wants most that is shown is taken, the best offer otherwise.
        const affordable = [2, 1, 0].filter(slot => {
            const offer = table!.enchantments[slot]!;
            return offer.level > 0 && offer.level <= level && slot + 1 <= paid;
        });
        // The level the player named comes first; when none reaches it, the highest offer that is paid for (the cheapest
        // one showing the enchantment wanted was taken: 2 levels, when 30 were asked).
        const high = affordable.filter(slot => table!.enchantments[slot]!.level >= (choice.level ?? 0));
        const top = Math.max(0, ...affordable.map(slot => table!.enchantments[slot]!.level));
        const among = high.length > 0 ? high : choice.level === undefined ? affordable : affordable.filter(slot => table!.enchantments[slot]!.level === top);
        const shown = (slot: number) => bot.registry.enchantments[table!.enchantments[slot]!.expected.enchant]?.name;
        const wanted = want.map(name => among.find(slot => shown(slot) === name)).find(slot => slot !== undefined);
        // Held to what was asked: none of the offers shows it, and nothing is spent (the offers change once something else is enchanted).
        if (choice.strict === true && want.length > 0 && wanted === undefined && among.length > 0) return failed('no_offer', UNWANTED);
        const taken = wanted ?? among[0];
        if (taken === undefined) {
            const lowest = Math.min(...table.enchantments.filter(offer => offer.level > 0).map(offer => offer.level));
            return failed('too_low', String(lowest));
        }
        await table.enchant(taken);
        lapisTaken = taken + 1;
        // A book comes back as an enchanted book: one less of its own name.
        if (item === 'book') itemTaken = 1;
        await table.takeTargetItem();
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        // What is left on the table (the lapis, an item that could not be enchanted) comes back to the bags as it closes,
        // told by the game a moment later: the next gesture, a book put on to turn the offers over, found no lapis and then
        // no pickaxe when it came straight after.
        if (table) {
            table.close();
            for (const until = Date.now() + BACK_MS; Date.now() < until && (count(LAPIS) < lapisBefore - lapisTaken || count(item) < itemBefore - itemTaken); ) await sleep(OFFERS_POLL_MS);
        }
    }
}

/** How long what was left on a table is waited for in the bags once it is closed. */
const BACK_MS = 2000;

/** The anvils of the game, as they wear. */
const ANVILS: ReadonlySet<string> = new Set(['anvil', 'chipped_anvil', 'damaged_anvil']);
/** How long the anvil's result and its cost are waited for once both items are on it. */
const ANVIL_MS = 3000;
/** The game refuses a work of the anvil that costs this many levels or more, whoever does it ("Too Expensive!"). */
export const TOO_EXPENSIVE = 40;

/**
 * Which stack of the bags is meant: one of an item, bearing these enchantments when given, the most worn of them when `worn`,
 * the one bearing the most enchantments when `richest` (the one worth upgrading).
 */
export interface Pick {
    readonly item: string;
    readonly bearing?: readonly string[];
    readonly worn?: boolean;
    readonly richest?: boolean;
}

/** The grindstone: the same window as an anvil's, free of charge. */
const GRINDSTONE = 'grindstone';
/** The smithing table: a template, the item, what is added to it, and the result in the fourth slot; free of charge too. */
const SMITHING_TABLE = 'smithing_table';

/**
 * Brick 5 continued, at an anvil, a grindstone or a smithing table within reach: put the items in its slots in order, and take
 * what comes of them. At an anvil it is paid in experience levels and the second is used up: an enchanted book gives its
 * enchantments, the item's own material repairs it, another of the same item does both. At a grindstone the item alone (or
 * with another of its kind) comes out bare of all but its curses, for nothing, and the experience of what it bore falls out in
 * orbs. At a smithing table a template, an item and an addition make the item upgraded, all three used up, what it bore kept.
 * Fails with `too_low` and the levels asked as its detail when more are asked than are held, `no_offer` when nothing comes of
 * them, `refused` when the game finds it too expensive.
 */
export async function combine(bot: BrickBot, cell: Cell, first: Pick, second?: Pick, third?: Pick): Promise<Done> {
    const block = bot.blockAt(vec(cell));
    if (!block || !(ANVILS.has(block.name) || block.name === GRINDSTONE || block.name === SMITHING_TABLE)) return failed('no_target');
    const smithing = block.name === SMITHING_TABLE;
    // Only an anvil shows a cost: the result of the others is all there is to wait for.
    const paid = ANVILS.has(block.name);
    // An anvil has nothing to do with one item alone, a smithing table with fewer than three.
    if ((paid && !second) || (smithing && !(second && third))) return failed('no_item');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    const output = smithing ? 3 : 2;
    let cost = 0;
    let window: Awaited<ReturnType<BrickBot['openBlock']>> | undefined;
    // The cost comes as the first property of the window, once the server has worked out the result.
    const onProperty = (packet: { windowId: number; property: number; value: number }) => {
        if (window && packet.windowId === window.id && packet.property === 0) cost = packet.value;
    };
    try {
        await bot.lookAt(vec(cell).offset(0.5, 0.75, 0.5), true);
        window = await bot.openBlock(block);
        bot._client.on('craft_progress_bar', onProperty);
        // The slots of the bags are numbered from the window that is open: the stacks are looked up in the station's.
        const stacks = window.items();
        const taken = new Set<number>();
        const pick = (wanted: Pick) => {
            const fits = stacks.filter(stack => stack.name === wanted.item && !taken.has(stack.slot) && (wanted.bearing ?? []).every(name => enchantmentsOf(bot.registry, stack).some(on => on.name === name)));
            if (wanted.worn) fits.sort((a, b) => wearOf(bot.registry, b) - wearOf(bot.registry, a));
            if (wanted.richest) fits.sort((a, b) => enchantmentsOf(bot.registry, b).length - enchantmentsOf(bot.registry, a).length);
            return fits[0];
        };
        const wanted = [first, second, third].filter((one): one is Pick => one !== undefined);
        for (const [slot, one] of wanted.entries()) {
            const stack = pick(one);
            if (!stack) return failed('no_item', one.item);
            taken.add(stack.slot);
            // One of a stack goes in (a template, an ingot): the rest stays in the bags.
            if (smithing && stack.count > 1) {
                await bot.clickWindow(stack.slot, 0, 0);
                await bot.clickWindow(slot, 1, 0);
                await bot.clickWindow(stack.slot, 0, 0);
            } else await bot.moveSlotItem(stack.slot, slot);
        }
        for (const until = Date.now() + ANVIL_MS; Date.now() < until && !(window.slots[output] && (cost > 0 || !paid)); ) await sleep(OFFERS_POLL_MS);
        // A moment more: the cost may come after the result.
        await sleep(OFFERS_STILL_MS);
        if (!window.slots[output]) return failed('no_offer', wanted.map(one => one.item).join(' with '));
        if (cost >= TOO_EXPENSIVE) return failed('refused', `too expensive: ${cost} levels`);
        if (cost > bot.experience.level) return failed('too_low', String(cost));
        const level = bot.experience.level;
        await bot.putAway(output);
        for (const until = Date.now() + ANVIL_MS; Date.now() < until && bot.experience.level === level && cost > 0; ) await sleep(OFFERS_POLL_MS);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        bot._client.removeListener('craft_progress_bar', onProperty);
        // What is left on the anvil (a second item that was not taken, the rest of a stack of material) comes back as it closes.
        if (window) bot.closeWindow(window);
    }
}

/** The slots of a brewing stand's window: three bottles, the ingredient over them, the fuel. */
const STAND = { bottles: [0, 1, 2], ingredient: 3, fuel: 4 } as const;
/** A brewing takes twenty seconds: what is waited for at most, a little more. */
const BREW_MS = 25_000;
/** The stand starts brewing as soon as it can: when its brew time has not started by then, nothing comes of the two. */
const BREW_START_MS = 2500;
const STAND_FUEL = 'blaze_powder';

/**
 * Brick 5 continued, at a brewing stand within reach: put up to `count` bottles of `bottles` in it, one `ingredient` over them,
 * a blaze powder in when it has no fuel, and take the bottles back once brewed (twenty seconds). What the stand held in its
 * bottle and ingredient slots comes back to the bags first. Fails with `no_item` when the bags lack the bottles, the
 * ingredient or the fuel the stand wants, `no_offer` when nothing brews of the two.
 */
export async function brew(bot: BrickBot, cell: Cell, bottles: string, count: number, ingredient: string): Promise<Done> {
    const block = bot.blockAt(vec(cell));
    if (block?.name !== 'brewing_stand') return failed('no_target');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    let window: Awaited<ReturnType<BrickBot['openBlock']>> | undefined;
    // The stand tells its brew time (property 0, counting down from 400 ticks) and its fuel (property 1, brewings left).
    // Read by window: the game sends them as the window opens, before the window is known here. Missed, a stand that still
    // had fuel was given a powder, which stayed in its slot.
    const brewingOf = new Map<number, number>();
    const fuelOf = new Map<number, number>();
    const onProperty = (packet: { windowId: number; property: number; value: number }) => {
        if (packet.property === 0) brewingOf.set(packet.windowId, packet.value);
        if (packet.property === 1) fuelOf.set(packet.windowId, packet.value);
    };
    bot._client.on('craft_progress_bar', onProperty);
    try {
        await bot.lookAt(vec(cell).offset(0.5, 0.5, 0.5), true);
        window = await bot.openBlock(block);
        const open = window;
        const brewing = () => brewingOf.get(open.id) ?? 0;
        const mine = (kind: string) => open.items().filter(stack => kindOf(stack) === kind);
        // One of a stack put in a slot: picked up, one let go with the other button, the rest put back.
        const putOne = async (kind: string, slot: number): Promise<boolean> => {
            const stack = mine(kind)[0];
            if (!stack) return false;
            await bot.clickWindow(stack.slot, 0, 0);
            await bot.clickWindow(slot, 1, 0);
            await bot.clickWindow(stack.slot, 0, 0);
            return true;
        };
        // What does not belong there goes back to the bags: someone else's leftovers, an ingredient not used up.
        for (const slot of [...STAND.bottles, STAND.ingredient]) {
            const there = open.slots[slot];
            if (there && !(STAND.bottles.includes(slot as 0) && kindOf(there) === bottles)) await bot.clickWindow(slot, 0, 1);
        }
        // Fuel: a stand with none says so as it opens; a powder in its slot is burnt as soon as the fuel runs out.
        await sleep(OFFERS_STILL_MS);
        if (!open.slots[STAND.fuel] && (fuelOf.get(open.id) ?? 0) === 0 && !(await putOne(STAND_FUEL, STAND.fuel))) return failed('no_item', STAND_FUEL);
        let put = STAND.bottles.filter(slot => open.slots[slot] && kindOf(open.slots[slot]!) === bottles).length;
        for (const slot of STAND.bottles) {
            if (put >= count || open.slots[slot]) continue;
            const stack = mine(bottles)[0];
            if (!stack) break;
            await bot.moveSlotItem(stack.slot, slot);
            put++;
        }
        if (put === 0) return failed('no_item', bottles);
        if (!(await putOne(ingredient, STAND.ingredient))) return failed('no_item', ingredient);
        // The brew time comes once both are in; then the ingredient is used up when the bottles are done.
        const started = Date.now();
        for (const until = started + BREW_MS; Date.now() < until && open.slots[STAND.ingredient]; ) {
            if (brewing() === 0 && Date.now() - started > BREW_START_MS) return failed('no_offer', `${bottles} with ${ingredient}`);
            await sleep(OFFERS_POLL_MS * 4);
        }
        if (open.slots[STAND.ingredient]) return failed('refused', `still brewing ${bottles} with ${ingredient}`);
        // The bottles changed a moment before or after the ingredient went: they are taken once they have.
        await sleep(OFFERS_STILL_MS);
        for (const slot of STAND.bottles) if (open.slots[slot]) await bot.clickWindow(slot, 0, 1);
        return done;
    } catch (err) {
        return failed('refused', err instanceof Error ? err.message : String(err));
    } finally {
        bot._client.removeListener('craft_progress_bar', onProperty);
        if (window) bot.closeWindow(window);
    }
}

/** The state the path-finder writes into a cell before it places there (stone). */
const PLACEHOLDER = 1;

/** How long a block put down is waited for once the game was asked: its answer may come after the placement settled. */
const PUT_WAIT_MS = 2000;

/**
 * `then` once the cell holds a block, or never. mineflayer settles a placement on the first change it is told of at the cell,
 * and the path-finder's own mark of it (solid, before it places) is one: the game's block may come a moment later, or never
 * when the game refused it. Pillaring up a trunk, two placements out of three settled that way, one of them for nothing.
 */
export function whenPut(bot: BrickBot, at: Vec3, then: (name: string | null) => void, by: string, marked = false): void {
    // A body with no eyes on the world (a stub) is taken at its word.
    if (typeof bot.blockAt !== 'function') return then(null);
    const name = () => bot.blockAt(at)?.name ?? 'air';
    // The path-finder's placeholder, when it wrote one, is no answer of the game's.
    const there = () => !/(^|_)air$|^water$|^lava$/.test(name()) && !(marked && bot.blockAt(at)?.stateId === PLACEHOLDER);
    if (there()) return then(name());
    if (typeof bot.on !== 'function') return;
    // One placement waited for per cell and per caller: the path-finder asks again before the game answered the first, and
    // the one block that comes is the answer to the last, not to each.
    let waiting = pending.get(bot);
    if (!waiting) pending.set(bot, (waiting = new Map()));
    const key = `${by}:${at}`;
    waiting.get(key)?.();
    const event = `blockUpdate:${at}` as 'blockUpdate';
    const listener = () => {
        if (!there()) return;
        clear();
        then(name());
    };
    const clear = () => {
        clearTimeout(timer);
        bot.removeListener(event, listener);
        if (waiting.get(key) === clear) waiting.delete(key);
    };
    const timer = setTimeout(clear, PUT_WAIT_MS);
    waiting.set(key, clear);
    bot.on(event, listener);
}

/** The placements each bot is waiting on, by caller and cell: how to stop waiting for each. */
const pending = new WeakMap<BrickBot, Map<string, () => void>>();

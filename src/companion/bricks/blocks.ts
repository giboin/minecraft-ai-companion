// Bricks 2 to 5: what a player does to a block within reach.
import type { Block } from 'prismarine-block';
import { Vec3 } from 'vec3';
import type { Facing } from '../room.ts';
import { yawToFace } from './orientation.ts';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

const vec = (cell: Cell) => new Vec3(cell.x, cell.y, cell.z);
const FACES: readonly Vec3[] = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
export const TOP = new Vec3(0, 1, 0);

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

function carried(bot: BrickBot, item: string) {
    return bot.inventory.items().find(stack => stack.name === item) ?? (bot.inventory.slots[45]?.name === item ? bot.inventory.slots[45] : null);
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

/**
 * Brick 3: put the named item down as a block in a cell, against whatever solid block touches it.
 * With `facing`, a block the game turns by the look of whoever puts it down (a gate, stairs, a
 * furnace) is put down looking the way that makes it face there, and checked: one that came out
 * facing elsewhere is taken back up, and the brick says so.
 */
export async function placeBlock(bot: BrickBot, item: string, cell: Cell, facing?: Facing): Promise<Done> {
    const stack = carried(bot, item);
    if (!stack) return failed('no_item', item);
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    const at = vec(cell);
    const face = FACES.find(direction => bot.blockAt(at.plus(direction))?.boundingBox === 'block');
    if (!face) return failed('refused', 'nothing to place it against');
    const against = bot.blockAt(at.plus(face));
    if (!against) return failed('no_target');
    const before = bot.blockAt(at)?.name;
    const yaw = facing ? yawToFace(item, facing) : null;
    try {
        await bot.equip(stack, 'hand');
        if (yaw === null) {
            await bot.lookAt(against.position.offset(0.5, 0.5, 0.5));
            // The face of the neighbour that looks towards the cell.
            await bot.placeBlock(against, face.scaled(-1));
        } else {
            // The game reads the way the player looks, not where they click: look that way, and
            // keep that look for the click instead of turning to the block as placing usually does.
            await bot.look(yaw, -0.6, true);
            await bot.waitForTicks?.(2);
            await (bot as unknown as PlaceWithOptions)._placeBlockWithOptions(against, face.scaled(-1), { forceLook: 'ignore' });
        }
    } catch {
        // The game often confirms late: what the cell holds now decides.
    }
    await sleep(150);
    const placed = bot.blockAt(at);
    if (placed?.name === before) return failed('refused', 'the block did not appear');
    if (yaw === null || !facing) return done;
    const faces: unknown = placed?.getProperties?.().facing;
    if (faces === undefined || faces === facing) return done;
    // Wrong way round: a gate across the path is no gate. Taken back, so that it can be put down again.
    try {
        if (placed) await bot.dig(placed, true);
    } catch {
        // Left as it is: the failure says how it faces.
    }
    return failed('refused', `it faces ${String(faces)}, not ${facing}`);
}

/** In mineflayer, missing from its type declarations: placing with options, among them not turning to the block. */
interface PlaceWithOptions {
    _placeBlockWithOptions(block: Block, face: Vec3, options: { forceLook?: boolean | 'ignore' }): Promise<void>;
}

/** Brick 4: use an item on a block: a hoe on earth, flint and steel on obsidian, a bucket on water. */
export async function useOnBlock(bot: BrickBot, item: string, cell: Cell, face: Vec3 = TOP): Promise<Done> {
    const stack = carried(bot, item);
    if (!stack) return failed('no_item', item);
    const block = bot.blockAt(vec(cell));
    if (!block) return failed('no_target');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    try {
        await bot.equip(stack, 'hand');
        await bot.lookAt(block.position.offset(0.5 + face.x * 0.5, 0.5 + face.y * 0.5, 0.5 + face.z * 0.5), true);
        // A bucket is emptied or filled where the bot looks; anything else is applied to the block's face.
        if (item.endsWith('bucket')) {
            // Emptied where the look lands: on the block in front of a hole at the bottom of it, a
            // block higher, water then runs over the field. Not emptied at all rather than there.
            const into = block.position.plus(face);
            if (item !== 'bucket' && !(await aimInto(bot, into))) {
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

// Bricks 2 to 5: what a player does to a block within reach.
import { Vec3 } from 'vec3';
import { type BrickBot, type Cell, type Done, done, failed, REACH, sleep } from './types.ts';

const vec = (cell: Cell) => new Vec3(cell.x, cell.y, cell.z);
const FACES: readonly Vec3[] = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
export const TOP = new Vec3(0, 1, 0);

function withinReach(bot: BrickBot, cell: Cell): boolean {
    return bot.entity.position.offset(0, bot.entity.height, 0).distanceTo(vec(cell).offset(0.5, 0.5, 0.5)) <= REACH + 1;
}

function carried(bot: BrickBot, item: string) {
    return bot.inventory.items().find(stack => stack.name === item) ?? (bot.inventory.slots[45]?.name === item ? bot.inventory.slots[45] : null);
}

/** Brick 2: break the block in a cell, with the best tool carried for it (bare hands if none). */
export async function breakBlock(bot: BrickBot, cell: Cell): Promise<Done> {
    const block = bot.blockAt(vec(cell));
    if (!block || block.boundingBox === 'empty' && block.name.endsWith('air')) return failed('no_target', 'nothing there');
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    if (block.name === 'bedrock' || block.name === 'water' || block.name === 'lava') return failed('refused', `${block.name} cannot be broken`);
    try {
        await bot.tool.equipForBlock(block);
        await bot.dig(block, true);
        return done;
    } catch (err) {
        return failed(bot.interrupt_code ? 'interrupted' : 'refused', err instanceof Error ? err.message : String(err));
    }
}

/** Brick 3: put the named item down as a block in a cell, against whatever solid block touches it. */
export async function placeBlock(bot: BrickBot, item: string, cell: Cell): Promise<Done> {
    const stack = carried(bot, item);
    if (!stack) return failed('no_item', item);
    if (!withinReach(bot, cell)) return failed('out_of_reach');
    const at = vec(cell);
    const face = FACES.find(direction => bot.blockAt(at.plus(direction))?.boundingBox === 'block');
    if (!face) return failed('refused', 'nothing to place it against');
    const against = bot.blockAt(at.plus(face));
    if (!against) return failed('no_target');
    const before = bot.blockAt(at)?.name;
    try {
        await bot.equip(stack, 'hand');
        await bot.lookAt(against.position.offset(0.5, 0.5, 0.5));
        // The face of the neighbour that looks towards the cell.
        await bot.placeBlock(against, face.scaled(-1));
    } catch {
        // The game often confirms late: what the cell holds now decides.
    }
    await sleep(150);
    return bot.blockAt(at)?.name !== before ? done : failed('refused', 'the block did not appear');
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
            bot.activateItem();
            await sleep(250);
            bot.deactivateItem();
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

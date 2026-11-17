import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { BlockName, ItemName, MobName, Position } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, held, isLiquid, markUnreachable, nearestInSight } from './shared.ts';
import { HUNT_RANGE, nearestMob } from './hunt.ts';

// ---- using what is in hand: bricks 4, 7 and 9, with the walk that brings them within reach ----

const at3 = (cell: Position) => new Vec3Class(cell.x, cell.y, cell.z);

/**
 * Where to stand right beside a cell, outside it: on the ground next to it, at its level or a
 * step above, with room for the body. Null when there is no such spot (`not` is one to skip).
 */
function besideCell(bot: CompanionBot, cell: Position, not: Position | null = null): Position | null {
    const free = (p: Position) => {
        const block = bot.blockAt(at3(p));
        return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
    };
    const solid = (p: Position) => bot.blockAt(at3(p))?.boundingBox === 'block';
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (const dy of [0, 1]) {
            const feet = { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
            if (not && feet.x === not.x && feet.y === not.y && feet.z === not.z) continue;
            if (solid({ ...feet, y: feet.y - 1 }) && free(feet) && free({ ...feet, y: feet.y + 1 })) return feet;
        }
    }
    return null;
}

/** Use an item on a block: the one in a cell, or the nearest in sight among some kinds. */
export async function useOnBlock(bot: CompanionBot, tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }): Promise<void> {
    let cell: Position | undefined;
    if ('at' in target) cell = target.at;
    else cell = target.kinds.map(kind => nearestInSight(bot, kind, SCAN_RANGE)).find(found => found !== undefined);
    if (!cell) {
        skills.log(bot, 'Nothing in sight to use it on.');
        return;
    }
    // A bucket is emptied from right beside the cell it fills, looking down into it: from further
    // off the look grazes the edge, and from inside the cell the bot would stand in the water.
    const beside = tool.endsWith('bucket') && tool !== 'bucket' ? besideCell(bot, { ...cell, y: cell.y + 1 }) : null;
    // On foot first: within arm's length of a block there is rarely a reason to dig or to build,
    // and a way built across a field fills its water in.
    const walked = beside
        ? await bricks.goTo(bot, { cell: beside, within: 0 }, bricks.LIGHT_FOOTED)
        : await bricks.goTo(bot, { cell, within: 3 }, bricks.LIGHT_FOOTED).then(onFoot => (onFoot.ok || bot.interrupt_code ? onFoot : bricks.goTo(bot, { cell, within: 3 })));
    if (!walked.ok && bot.interrupt_code) return;
    // What grows on a block is in the way of working it: grass on the earth to till.
    const above = bot.blockAt(at3(cell).offset(0, 1, 0));
    if (above && above.name !== 'air' && above.boundingBox === 'empty' && !isLiquid(above)) await bricks.breakBlock(bot, { ...cell, y: cell.y + 1 });
    let used = await bricks.useOnBlock(bot, tool, cell);
    // A block picked among others that could not be reached: the next look goes past it.
    if (!('at' in target) && !used.ok && used.why === 'out_of_reach') markUnreachable(bot, cell);
    // Something stood in the line of sight: from another side, if there is one.
    if (!used.ok && used.why === 'hidden' && !bot.interrupt_code) {
        const other = besideCell(bot, { ...cell, y: cell.y + 1 }, beside);
        // Without digging: the path-finder would happily dig away the very block to empty it on.
        const closer = other ? await bricks.goTo(bot, { cell: other, within: 0 }, bricks.LIGHT_FOOTED) : null;
        if (closer?.ok) used = await bricks.useOnBlock(bot, tool, cell);
    }
    // Water takes a moment to spread and do its work.
    await bricks.wait(bot, tool.endsWith('bucket') ? 1500 : 250);
    skills.log(bot, used.ok ? `Used ${tool} on ${bot.blockAt(at3(cell))?.name ?? 'it'}.` : `Could not use ${tool}: ${used.why} ${used.detail}`);
    // A bucket emptied that left no water where it was meant to: it went somewhere else.
    if (used.ok && tool === 'water_bucket') {
        const above = bot.blockAt(at3(cell).offset(0, 1, 0));
        if (above?.name !== 'water') console.log(`[hand] water_bucket emptied on ${cell.x},${cell.y},${cell.z} but ${cell.x},${cell.y + 1},${cell.z} holds ${above?.name ?? 'nothing'}`);
    }
}

/** Use an item on the creatures of a kind around, one after the other, until `count` more of `item` is held. */
export async function useOnEntity(bot: CompanionBot, tool: ItemName, kind: MobName, item: ItemName, count: number): Promise<void> {
    const start = held(bot, item);
    const tried = new Set<number>();
    while (held(bot, item) - start < count && !bot.interrupt_code) {
        const target = nearestMob(bot, [kind], HUNT_RANGE, tried);
        if (!target) break;
        tried.add(target.id);
        const walked = await bricks.goTo(bot, { entity: target, within: 2 });
        if (!walked.ok) continue;
        const used = await bricks.useOnEntity(bot, tool, target);
        if (!used.ok) continue;
        // What it gave fell on the ground.
        await bricks.wait(bot, 600);
        for (let picked = await bricks.pickUp(bot, 6); picked.ok; picked = await bricks.pickUp(bot, 6));
    }
    skills.log(bot, `Used ${tool} on ${tried.size} ${kind}, got ${held(bot, item) - start} ${item}.`);
}

/** Eat or drink one of an item, wherever it is kept. */
export async function consume(bot: CompanionBot, item: ItemName): Promise<void> {
    const taken = await bricks.hold(bot, item);
    const eaten = taken.ok ? await bricks.useItem(bot, 'eat') : taken;
    skills.log(bot, eaten.ok ? `Ate ${item}.` : `Could not eat ${item}: ${eaten.why} ${eaten.detail}`);
}

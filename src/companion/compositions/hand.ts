import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { BlockName, ItemName, MobName, Position } from '../types.ts';
import type { PlannedCell } from '../shapes.ts';
import { type CompanionBot, SCAN_RANGE, besideCell, workable, held, isLiquid, markUnreachable, nearestInSight } from './shared.ts';
import { walk } from './sail.ts';
import { HUNT_RANGE, nearestMob } from './hunt.ts';
import { quench } from './quench.ts';

// ---- using what is in hand: bricks 4, 7 and 9, with the walk that brings them within reach ----

const at3 = (cell: Position) => new Vec3Class(cell.x, cell.y, cell.z);





/** Use an item on a block: the one in a cell, or the nearest in sight among some kinds. */
export async function useOnBlock(bot: CompanionBot, tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }, leftToRun = false): Promise<void> {
    const emptied = tool.endsWith('bucket') && tool !== 'bucket';
    if (leftToRun && emptied && 'kinds' in target) return quench(bot, tool, target.kinds);
    let cell: Position | undefined;
    if ('at' in target) cell = target.at;
    else cell = target.kinds.map(kind => nearestInSight(bot, workable(kind), SCAN_RANGE)).find(found => found !== undefined);
    if (!cell) {
        skills.log(bot, 'Nothing in sight to use it on.');
        return;
    }
    // A bucket is emptied or filled from right beside the cell, looking down into it: from further
    // off the look grazes the edge or meets something else, and from inside the cell the bot would
    // stand in the liquid.
    const beside = tool.endsWith('bucket') ? besideCell(bot, { ...cell, y: cell.y + 1 }) : null;
    // On foot first: within arm's length of a block there is rarely a reason to dig or to build,
    // and a way built across a field fills its water in.
    // A liquid seen through the rock is dug a way to when no walk leads there: the rules of
    // caution keep the last wall standing if it holds the liquid back.
    const near = cell;
    const walked = beside
        ? await walk(bot, { cell: beside, within: 0 }, bricks.LIGHT_FOOTED).then(onFoot => (onFoot.ok || bot.interrupt_code || !('kinds' in target) ? onFoot : walk(bot, { cell: beside, within: 0 })))
        : await walk(bot, { cell: near, within: 3 }, bricks.LIGHT_FOOTED).then(onFoot => (onFoot.ok || bot.interrupt_code ? onFoot : walk(bot, { cell: near, within: 3 })));
    if (!walked.ok && bot.interrupt_code) return;
    // What grows on a block is in the way of working it: grass on the earth to till.
    const above = bot.blockAt(at3(cell).offset(0, 1, 0));
    if (above && above.name !== 'air' && above.boundingBox === 'empty' && !isLiquid(above)) await bricks.breakBlock(bot, { ...cell, y: cell.y + 1 });
    let used = await bricks.useOnBlock(bot, tool, cell);
    // Something stood in the line of sight: from another side, if there is one.
    if (!used.ok && used.why === 'hidden' && !bot.interrupt_code) {
        const other = besideCell(bot, { ...cell, y: cell.y + 1 }, beside);
        // Without digging: the path-finder would happily dig away the very block to empty it on.
        const closer = other ? await walk(bot, { cell: other, within: 0 }, bricks.LIGHT_FOOTED) : null;
        if (closer?.ok) used = await bricks.useOnBlock(bot, tool, cell);
    }
    // A block picked among others that would not do (out of reach, running water that fills no
    // bucket, hidden from every side): the next look goes past it.
    if (!('at' in target) && !used.ok && !bot.interrupt_code) markUnreachable(bot, cell);
    // Water takes a moment to spread and do its work; nothing to wait for when nothing was poured.
    await bricks.wait(bot, used.ok && tool.endsWith('bucket') ? 1500 : 250);
    skills.log(bot, used.ok ? `Used ${tool} on ${bot.blockAt(at3(cell))?.name ?? 'it'}.` : `Could not use ${tool}: ${used.why} ${used.detail}`);
}


/** Use an item on the creatures of a kind around, one after the other, until `count` more of `item` is held. */
export async function useOnEntity(bot: CompanionBot, tool: ItemName, kind: MobName, item: ItemName, count: number): Promise<void> {
    const start = held(bot, item);
    const tried = new Set<number>();
    while (held(bot, item) - start < count && !bot.interrupt_code) {
        const target = nearestMob(bot, [kind], HUNT_RANGE, tried);
        if (!target) break;
        tried.add(target.id);
        const walked = await walk(bot, { entity: target, within: 2 });
        if (!walked.ok) continue;
        const used = await bricks.useOnEntity(bot, tool, target);
        if (!used.ok) continue;
        // What it gave fell on the ground.
        await bricks.wait(bot, 600);
        for (let picked = await bricks.pickUp(bot, 6); picked.ok; picked = await bricks.pickUp(bot, 6));
    }
    skills.log(bot, `Used ${tool} on ${tried.size} ${kind}, got ${held(bot, item) - start} ${item}.`);
}

/**
 * Pay villagers `give` for `get`, one after the other (the nearest first), until `count` more of `get` is held. Each has its own
 * offers: one that has none of this kind is left, and the next is tried.
 */
export async function trade(bot: CompanionBot, kind: MobName, give: ItemName, get: ItemName, count: number): Promise<void> {
    const start = held(bot, get);
    const tried = new Set<number>();
    let why = 'none in sight';
    while (held(bot, get) - start < count && !bot.interrupt_code) {
        const target = nearestMob(bot, [kind], HUNT_RANGE, tried);
        if (!target) break;
        tried.add(target.id);
        const walked = await walk(bot, { entity: target, within: 2 });
        if (!walked.ok) continue;
        const paid = await bricks.trade(bot, target, give, get, count - (held(bot, get) - start));
        if (!paid.ok) why = `${paid.why} ${paid.detail}`.trim();
    }
    skills.log(bot, `Traded ${give} with ${tried.size} ${kind}, got ${held(bot, get) - start} ${get}${held(bot, get) > start ? '' : ` (${why})`}.`);
}

/** Eat or drink one of an item, wherever it is kept. */
export async function consume(bot: CompanionBot, item: ItemName): Promise<void> {
    const taken = await bricks.hold(bot, item);
    const eaten = taken.ok ? await bricks.useItem(bot, 'eat') : taken;
    skills.log(bot, eaten.ok ? `Ate ${item}.` : `Could not eat ${item}: ${eaten.why} ${eaten.detail}`);
}

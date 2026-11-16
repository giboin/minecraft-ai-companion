import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { BlockName, ItemName, MobName, Position } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, held, isLiquid, nearestInSight } from './shared.ts';
import { HUNT_RANGE, nearestMob } from './hunt.ts';

// ---- using what is in hand: bricks 4, 7 and 9, with the walk that brings them within reach ----

const at3 = (cell: Position) => new Vec3Class(cell.x, cell.y, cell.z);

/** Use an item on a block: the one in a cell, or the nearest in sight among some kinds. */
export async function useOnBlock(bot: CompanionBot, tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }): Promise<void> {
    let cell: Position | undefined;
    if ('at' in target) cell = target.at;
    else cell = target.kinds.map(kind => nearestInSight(bot, kind, SCAN_RANGE)).find(found => found !== undefined);
    if (!cell) {
        skills.log(bot, 'Nothing in sight to use it on.');
        return;
    }
    const walked = await bricks.goTo(bot, { cell, within: 3 });
    if (!walked.ok && bot.interrupt_code) return;
    // What grows on a block is in the way of working it: grass on the earth to till.
    const above = bot.blockAt(at3(cell).offset(0, 1, 0));
    if (above && above.name !== 'air' && above.boundingBox === 'empty' && !isLiquid(above)) await bricks.breakBlock(bot, { ...cell, y: cell.y + 1 });
    const used = await bricks.useOnBlock(bot, tool, cell);
    // Water takes a moment to spread and do its work.
    await bricks.wait(bot, tool.endsWith('bucket') ? 1500 : 250);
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

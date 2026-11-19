import type { Block } from 'prismarine-block';
import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import * as bricks from '../bricks/index.ts';
import * as skills from '../../agent/library/skills.js';
import { mustCollectManually } from '../../utils/mcdata.js';
import { type Crop, CROPS } from '../crops.ts';
import type { BlockName, ItemName } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, held, inSight, isExposed, isUnreachable, markUnreachable, movementsForMining, safeToMine } from './shared.ts';

// ---- mine ------------------------------------------------------------------------

const MINE_CANDIDATES = 128;
/** Steps aside off the ore stood on, before giving up on it. */
const MAX_STEPS_OFF = 2;
const MAX_PICKING_ROUNDS = 12;
const MAX_MINE_FAILURES = 5;
/** Extra "distance" given to a block buried in rock, and to each level of height difference. */
const BURIED_PENALTY = 4;
const HEIGHT_PENALTY = 3;

/** A block in the column under the bot is the last resort: breaking it means falling. */
const UNDER_FEET_PENALTY = 60;

/** A tree with more logs than this is a giant: it is not seen through to the end. */
const TREE_LOGS = 48;

/**
 * The logs of the tree a log belongs to: those that touch it, corners included (the branches of an
 * acacia run diagonally), of the same wood. Null for a giant, which nobody is held to finish.
 */
export function treeFrom(nameAt: (x: number, y: number, z: number) => string | null, start: { x: number; y: number; z: number }, limit = TREE_LOGS): { x: number; y: number; z: number }[] | null {
    const wood = nameAt(start.x, start.y, start.z);
    const logs = [{ x: start.x, y: start.y, z: start.z }];
    const seen = new Set([`${start.x},${start.y},${start.z}`]);
    for (let index = 0; index < logs.length; index++) {
        const from = logs[index]!;
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                for (let dz = -1; dz <= 1; dz++) {
                    const next = { x: from.x + dx, y: from.y + dy, z: from.z + dz };
                    const key = `${next.x},${next.y},${next.z}`;
                    if (seen.has(key) || nameAt(next.x, next.y, next.z) !== wood) continue;
                    seen.add(key);
                    logs.push(next);
                    if (logs.length > limit) return null;
                }
            }
        }
    }
    return logs;
}

/** A tree being felled: what is left of it, where it stood, and the sapling it grows from. */
interface Felling {
    readonly wood: BlockName;
    readonly sapling: Crop;
    left: Vec3[];
    readonly foot: Vec3 | null;
}

/** How far up a trunk is looked at before a sapling is put at its foot. */
const CANOPY = 16;

/**
 * A sapling at the foot of a tree that is gone, when one of its kind is carried. Only once nothing
 * of the trunk stands over the spot: under what is left of it a sapling does not see the sky.
 */
async function replant(bot: CompanionBot, felled: Felling): Promise<void> {
    const { foot, sapling, wood } = felled;
    if (!foot || held(bot, sapling.seed) === 0 || bot.interrupt_code) return;
    for (let up = 0; up <= CANOPY; up++) if (bot.blockAt(foot.offset(0, up, 0))?.name === wood) return;
    const cell = { x: foot.x, y: foot.y, z: foot.z };
    await bricks.goTo(bot, { cell, within: 3 });
    const sown = await bricks.placeBlock(bot, sapling.seed, cell);
    if (sown.ok) skills.log(bot, `Planted a ${sapling.seed} where the tree stood.`);
}

/**
 * Break blocks until `count` more of `item` are held. It stops on the inventory, not on a
 * number of blocks: whatever is picked up on the way (digging down to stone) counts.
 * A tree that is begun is finished, even past the count, before another is touched: half a
 * trunk left hanging is of no use to anyone, and its foot is only sown back once it is gone.
 */
export async function mine(bot: CompanionBot, blocks: readonly BlockName[], item: ItemName, count: number): Promise<void> {
    const first = blocks[0];
    if (first !== undefined && mustCollectManually(first)) {
        // Crops, torches and the like need the hand-picking of the original skill. What they give
        // may be a matter of luck (seeds from grass): keep picking until there is enough.
        const before = held(bot, item);
        for (let round = 0; round < MAX_PICKING_ROUNDS && held(bot, item) - before < count && !bot.interrupt_code; round++) {
            if (!(await skills.collectBlock(bot, [...blocks], Math.max(4, count)))) break;
        }
        return;
    }
    const ids = blocks.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
    // Digging the floor under the bot is ruled out for all movements, see utils/mcdata.js.
    const movements = movementsForMining(bot);
    // The collect plugin walks with its own movement rules: hand it ours.
    bot.collectBlock.movements = movements;
    const start = held(bot, item);
    const skipped = new Set<string>();
    let failures = 0;
    let steppedOff = 0;

    let felling: Felling | null = null;
    while ((held(bot, item) - start < count || felling) && !bot.interrupt_code) {
        const here = bot.entity.position;
        let best: { block: Block; score: number } | undefined;
        let standingOn: Vec3 | undefined;
        if (felling) {
            // The rest of the tree first, from the bottom up.
            const tree: Felling = felling;
            tree.left = tree.left.filter(position => !skipped.has(position.toString()) && bot.blockAt(position)?.name === tree.wood);
            const next = [...tree.left].sort((a, b) => a.y - b.y || a.distanceTo(here) - b.distanceTo(here))[0];
            const block = next ? bot.blockAt(next) : null;
            if (!block) {
                await replant(bot, tree);
                felling = null;
                continue;
            }
            best = { block, score: 0 };
        }
        for (const position of felling ? [] : bot.findBlocks({ matching: ids, maxDistance: SCAN_RANGE, count: MINE_CANDIDATES })) {
            if (skipped.has(position.toString()) || isUnreachable(bot, position)) continue;
            // No boring a shaft towards something far below: what is out of sight is looked for properly.
            if (!inSight(bot, position, here) || !safeToMine(bot, position)) continue;
            const block = bot.blockAt(position);
            if (!block) continue;
            const underFeet =
                position.y < here.y && Math.floor(here.x) === position.x && Math.floor(here.z) === position.z;
            // The very block the bot stands on is not for taking: it is never dug from under one's feet.
            if (underFeet && position.y === Math.floor(here.y - 0.01)) {
                standingOn = position;
                continue;
            }
            const score =
                position.distanceTo(here) +
                Math.abs(position.y - here.y) * HEIGHT_PENALTY +
                (isExposed(bot, position) ? 0 : BURIED_PENALTY) +
                (underFeet ? UNDER_FEET_PENALTY : 0);
            if (!best || score < best.score) best = { block, score };
        }
        // Standing on the only one: a step aside, and it is in front of the feet instead. Seen from
        // above it counts as found (the tunnel stops for it), so it has to be taken.
        if (!best && standingOn && steppedOff < MAX_STEPS_OFF) {
            steppedOff++;
            await bricks.goTo(bot, { awayFrom: standingOn, distance: 2 }, bricks.LIGHT_FOOTED);
            continue;
        }
        if (!best) {
            skills.log(bot, `No ${blocks.join('/')} nearby to collect.`);
            break;
        }
        // The first log of a tree: the whole of it is what is being taken from now on.
        const sapling = CROPS.find(crop => crop.becomes?.includes(best.block.name));
        if (!felling && sapling) {
            const logs = treeFrom((x, y, z) => bot.blockAt(new Vec3Class(x, y, z))?.name ?? null, best.block.position);
            if (logs) {
                const cells = logs.map(log => new Vec3Class(log.x, log.y, log.z));
                const foot = [...cells].sort((a, b) => a.y - b.y).find(log => sapling.ground.includes(bot.blockAt(log.offset(0, -1, 0))?.name ?? '')) ?? null;
                felling = { wood: best.block.name, sapling, left: cells, foot };
            }
        }
        console.log(`[mine] ${best.block.name} at ${best.block.position} from ${here.floored()}, score ${best.score.toFixed(1)}, have ${held(bot, item) - start}/${count}`);
        await bot.tool.equipForBlock(best.block);
        if (!best.block.canHarvest(bot.heldItem?.type ?? null)) {
            skills.log(bot, `Don't have right tools to harvest ${best.block.name}.`);
            break;
        }
        // Tunnelling to a block often yields the item on the way: stop as soon as there is enough.
        // And as soon as the tool breaks on the way with no other able to take the block: the
        // collect plugin would dig at it forever with what is left (it ran the process out of memory).
        const target = best.block;
        const harvestable = () => target.canHarvest(null) || bot.inventory.items().some(stack => target.canHarvest(stack.type));
        let toolGone = false;
        const enough = setInterval(() => {
            if (held(bot, item) - start >= count && !felling) void bot.collectBlock.cancelTask();
            else if (!harvestable()) {
                toolGone = true;
                void bot.collectBlock.cancelTask();
            }
        }, 250);
        try {
            await bot.collectBlock.collect(best.block);
            if (toolGone) {
                skills.log(bot, `Don't have right tools to harvest ${target.name}.`);
                break;
            }
        } catch (err) {
            if (held(bot, item) - start >= count && !felling) break;
            if (toolGone) {
                skills.log(bot, `Don't have right tools to harvest ${target.name}.`);
                break;
            }
            console.log(`[mine] failed: ${err instanceof Error ? err.message : String(err)}`);
            skipped.add(best.block.position.toString());
            markUnreachable(bot, best.block.position);
            skills.log(bot, `Failed to collect ${best.block.name}: ${err instanceof Error ? err.message : String(err)}.`);
            if (++failures >= MAX_MINE_FAILURES) break;
        } finally {
            clearInterval(enough);
        }
    }
    skills.log(bot, `Collected ${held(bot, item) - start} ${item}.`);
}

// Quenching a lake of lava into obsidian, the way a miner does it: what is particular to getting
// obsidian, kept apart from the gestures every use of an item shares (hand.ts). Reached through
// the `leftToRun` property of a line of knowledge (water poured over lava).
import { Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import type { BlockName, ItemName, Position } from '../types.ts';
import { type CompanionBot, MAX_LOOKS, SCAN_RANGE, isLiquid, markUnreachable, nearestInSight, workable } from './shared.ts';
import { build } from './build.ts';

const at3 = (cell: Position) => new Vec3Class(cell.x, cell.y, cell.z);

/**
 * Pour a liquid onto the nearest block of some kinds and leave it running (water over lava), the
 * way a miner quenches a lake: a hole dug in the ground at the level of the lava, one block of
 * rock away from it; the water poured in the hole from the dry edge; then that block of rock
 * broken, and the water runs into the gap far faster than the lava does. Left running, it goes on
 * turning the lava it reaches to obsidian, under each block mined out too: what is mined falls
 * onto water or obsidian, not into lava. The bot stays on dry ground the whole time.
 */
export async function quench(bot: CompanionBot, tool: ItemName, kinds: readonly BlockName[]): Promise<void> {
    const solid = (p: Position) => bot.blockAt(at3(p))?.boundingBox === 'block';
    const named = (p: Position, name: string) => bot.blockAt(at3(p))?.name === name;
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    const step = (p: Position, dx: number, dz: number, n = 1) => ({ x: p.x + dx * n, y: p.y, z: p.z + dz * n });
    for (let looks = 0; looks < MAX_LOOKS && !bot.interrupt_code; looks++) {
        const found = kinds.map(kind => nearestInSight(bot, workable(kind), SCAN_RANGE)).find(at => at !== undefined);
        if (!found) break;
        const lava = { x: found.x, y: found.y, z: found.z };
        const kind = bot.blockAt(found)?.name;
        // A lake, not the source of a fall (one block up on a ledge, running down): sources beside
        // it, and lava or rock under it. A fall gives one block, and runs over whoever is below.
        if (!inALake(bot, found)) {
            markUnreachable(bot, lava);
            continue;
        }
        // A way in: rock beside the lava (the block that holds it back), and past it a cell to dig
        // the hole in, on solid ground, shut in on its other sides, with nothing liquid around.
        const way = sides
            .map(([dx, dz]) => ({ dx, dz, wall: step(lava, dx, dz), hole: step(lava, dx, dz, 2) }))
            .find(({ dx, dz, wall, hole }) => {
                if (!solid(wall) || !solid({ ...hole, y: hole.y - 1 }) || isLiquid(bot.blockAt(at3({ ...hole, y: hole.y - 1 })))) return false;
                const around = sides.filter(([sx, sz]) => !(sx === -dx && sz === -dz)).map(([sx, sz]) => step(hole, sx, sz));
                if (!around.every(solid)) return false;
                return [hole, { ...hole, y: hole.y + 1 }, ...around].every(p => !named(p, 'lava') && !named(p, 'water'));
            });
        if (!way) {
            markUnreachable(bot, lava);
            continue;
        }
        const { wall, hole } = way;
        const above = { ...hole, y: hole.y + 1 };
        // On dry ground beside the hole, level with its top (one block above the water, looking
        // straight down into it: from higher up the look catches the rim), never on the block
        // about to be broken.
        // Dug out when it is rock: an open one is taken first.
        const edge = sides
            .map(([sx, sz]) => step(above, sx, sz))
            .filter(p => {
                if (p.x === wall.x && p.z === wall.z) return false;
                if (!solid({ ...p, y: p.y - 1 }) || isLiquid(bot.blockAt(at3({ ...p, y: p.y - 1 })))) return false;
                const body = [p, { ...p, y: p.y + 1 }];
                return body.every(c => !named(c, 'water') && !named(c, 'lava') && sides.every(([sx, sz]) => !named(step(c, sx, sz), 'lava')));
            })
            .sort((a, b) => Number(solid(a)) + Number(solid({ ...a, y: a.y + 1 })) - (Number(solid(b)) + Number(solid({ ...b, y: b.y + 1 }))))[0];
        if (edge) await build(bot, [{ ...edge, y: edge.y + 1 }, edge].filter(solid).map(c => ({ ...c, block: 'air' })));
        if (!edge || solid(edge) || solid({ ...edge, y: edge.y + 1 })) {
            markUnreachable(bot, lava);
            continue;
        }
        if (!(await bricks.goTo(bot, { cell: edge, within: 0 })).ok) {
            if (bot.interrupt_code) return;
            markUnreachable(bot, lava);
            continue;
        }
        // The hole, and the cell over it to pour through.
        await build(bot, [above, hole].filter(solid).map(p => ({ ...p, block: 'air' })));
        if (solid(hole) || solid(above)) {
            markUnreachable(bot, lava);
            continue;
        }
        // Digging may have taken the bot a step away: back onto the dry edge to pour.
        if (!(await bricks.goTo(bot, { cell: edge, within: 0 })).ok) {
            markUnreachable(bot, lava);
            continue;
        }
        const floor = { ...hole, y: hole.y - 1 };
        const poured = await bricks.useOnBlock(bot, tool, floor);
        if (!poured.ok) {
            markUnreachable(bot, lava);
            continue;
        }
        // Then the rock between: the water at it, the lava behind it.
        const broken = await bricks.breakBlock(bot, wall);
        await bricks.wait(bot, 1500);
        if (!broken.ok || bot.blockAt(found)?.name === kind) markUnreachable(bot, lava);
        skills.log(bot, broken.ok ? `Quenched the ${kind ?? 'block'} at ${lava.x},${lava.y},${lava.z} with ${tool}, left running.` : `Poured ${tool} but could not break through to the ${kind ?? 'block'}: ${broken.why} ${broken.detail}`);
        return;
    }
    skills.log(bot, `Nothing in sight to pour ${tool} onto from a hole beside it.`);
}

/** A source of lava resting in a lake: another source beside it, and a source or rock under it. */
function inALake(bot: CompanionBot, at: Vec3Class): boolean {
    const source = (p: Vec3Class) => {
        const block = bot.blockAt(p);
        return block?.name === 'lava' && Number(block.getProperties?.().level ?? 0) === 0;
    };
    const under = bot.blockAt(at.offset(0, -1, 0));
    const resting = source(at.offset(0, -1, 0)) || (under?.boundingBox === 'block' && !isLiquid(under));
    const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx = 0, dz = 0]) => source(at.offset(dx, 0, dz)));
    return resting && beside;
}

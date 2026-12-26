// The rules of caution: what a careful player does not do, and does without being told.
// Each is small, reads the world and nothing else, and is put in force at the one door
// (hands.ts), so it holds for the bricks, the path-finder and everything else alike.
//
// A rule that refuses is only the last line: whoever plans the gesture should know not to
// ask (the builder steps aside before digging where it stands). When it does not, the
// refusal comes back as a failure with the name of the rule, never as a silent retry.
import type { Block } from 'prismarine-block';
import type { Entity } from 'prismarine-entity';
import { isLeftAlone } from '../threats.ts';
import { isAngry } from './anger.ts';
import { type Crop, CROPS, cropOfBlock, footSide, inAField, ofPlant, sownBack, stageOf } from '../crops.ts';
import { BREEDERS_KEPT, LIVESTOCK, PEN_BLOCK, PEN_REACH, several } from '../livestock.ts';
import { Vec3 } from 'vec3';
import { FIRE_REACH } from '../fire.ts';
import { BED_POWER, blastOn } from './blast.ts';
import { torchWall, whenPut } from './blocks.ts';
import { type Act, addRule, hasPermit, type Movements, type Rule } from './hands.ts';
import { DARK, lightAround, skyAround } from './light.ts';
import { deepDarkNear, heardAt } from './sculk.ts';
import { airborne, isPlainRocket } from './fly.ts';
import { enchantmentsOf } from './items.ts';
import { FRAMES, isYoung, runningWater } from './senses.ts';
import { type CellView, cutsWayBack, MAX_DROP, stepBeside, TREE } from './wayback.ts';
import type { BrickBot } from './types.ts';

const UP = new Vec3(0, 1, 0);
const SIDES: readonly Vec3[] = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];

/**
 * The name of the block in a cell, null where the world is not loaded. Read off its state, not by making a `Block` of it
 * (with its block entity and its biome): the path-finder asks the rules about every cell round every step it weighs, and
 * in the Nether, where lava is looked for round each, that made one search hold the process up for minutes.
 */
const nameAt = (bot: BrickBot, at: Vec3): string | null => {
    const world = bot.world as Partial<typeof bot.world> | undefined;
    if (!world?.getColumnAt || !world.getBlockStateId || !bot.registry.blocksByStateId) return bot.blockAt(at)?.name ?? null;
    if (!world.getColumnAt(at)) return null;
    return bot.registry.blocksByStateId[world.getBlockStateId(at)]?.name ?? null;
};
/** How long what a rule worked out of a cell is taken as still true: a search thinks about the same cells many times over. */
const CELL_MEMORY_MS = 1000;

/**
 * A question about a cell asked once a moment: the path-finder weighs every move round every node, and asks again about
 * the cells the moves share. Asked fresh each time, the look for lava round each cell and for the water of a field made
 * a search on a lake shore think one node a tick, and the bot stood in the water while it thought (seen in play).
 */
function byCell<T>(ask: (at: Vec3) => T): (at: Vec3) => T {
    let memory = { at: 0, answers: new Map<string, T>() };
    return at => {
        if (Date.now() - memory.at > CELL_MEMORY_MS) memory = { at: Date.now(), answers: new Map() };
        const key = `${at.x},${at.y},${at.z}`;
        if (memory.answers.has(key)) return memory.answers.get(key)!;
        const answer = ask(at);
        memory.answers.set(key, answer);
        return answer;
    };
}
/** The cell the feet are in. */
const feetOf = (bot: BrickBot): Vec3 => new Vec3(Math.floor(bot.entity.position.x), Math.floor(bot.entity.position.y + 0.01), Math.floor(bot.entity.position.z));
/** The block that carries the bot: the one under the middle of it. Half a block (a slab) counts. */
const groundOf = (bot: BrickBot): Vec3 => new Vec3(Math.floor(bot.entity.position.x), Math.floor(bot.entity.position.y - 0.01), Math.floor(bot.entity.position.z));
const same = (a: Vec3, b: Vec3) => a.x === b.x && a.y === b.y && a.z === b.z;
/** Half the width of a player's body: what of it stands over a block. */
const HALF_WIDTH = 0.3;
/**
 * The blocks the body rests on, under any part of it and not only its middle. Its middle over a cell already dug, a bot on the
 * edge of the next block of its bridge forty blocks up dug that one too, from under itself.
 */
export function carriers(bot: BrickBot): Vec3[] {
    const { x, y, z } = bot.entity.position;
    const level = Math.floor(y - 0.01);
    const found: Vec3[] = [];
    for (const cx of new Set([Math.floor(x - HALF_WIDTH), Math.floor(x + HALF_WIDTH)])) {
        for (const cz of new Set([Math.floor(z - HALF_WIDTH), Math.floor(z + HALF_WIDTH)])) {
            const at = new Vec3(cx, level, cz);
            const block = bot.blockAt(at);
            if (block && block.boundingBox === 'block') found.push(at);
        }
    }
    return found;
}
/** Whether digging `at` takes away the last block the body rests on. */
export const lastCarrier = (bot: BrickBot, at: Vec3): boolean => {
    const under = carriers(bot);
    return under.some(cell => same(cell, at)) && under.every(cell => same(cell, at));
};
const dig = (act: Act): Block | null => (act.kind === 'dig' ? act.block : null);

/** Sand, gravel and the like: they come down when what holds them is taken away. */
export const FALLS = /^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|.*_concrete_powder)$/;

/** Digging in to take cover: what makes the `footing` rule stand back. */
export const BURROW = 'burrow';

/** The rules of movement already told not to dig underfoot: the same ones may be handed over again. */
const keptOnFooting = new WeakSet<object>();

/** How far from the eyes the game lets a block be broken: its reach, and the bit more it forgives. */
const BREAK_REACH = 5.4;
const EYES = 1.62;

/**
 * Nothing is broken from further than an arm reaches. The game refuses it without a word: the
 * client takes the block for gone, the block stays, and whoever asked goes on as if it were done
 * (the top logs of a tall tree, "felled" from the ground and left hanging). Refused here, the
 * walk has to come closer first.
 */
export const reach: Rule = {
    name: 'reach',
    before(bot, act) {
        const block = dig(act);
        if (!block) return null;
        const eyes = bot.entity.position.offset(0, EYES, 0);
        // To the nearest point of the block, as the game measures it.
        const nearest = (eye: number, low: number) => Math.max(low, Math.min(eye, low + 1));
        const { x, y, z } = block.position;
        const away = Math.hypot(eyes.x - nearest(eyes.x, x), eyes.y - nearest(eyes.y, y), eyes.z - nearest(eyes.z, z));
        return away > BREAK_REACH ? `that ${block.name} is out of reach, ${away.toFixed(1)} blocks away` : null;
    },
};

/**
 * A block one comes down from block by block, digging it out from under the feet: on top of a pillar
 * there is no stepping aside, and no unknown under it either. A pillar is a block the bot put down
 * itself, or one with nothing beside it on any side; a log or leaves of a tree too. What is under it
 * has to be solid, so that the fall is one block.
 */
function comesDownFrom(bot: BrickBot, at: Vec3, name: string): boolean {
    if (bot.blockAt(at.offset(0, -1, 0))?.boundingBox !== 'block') return false;
    if (ownOf(bot).has(keyOf(at)) || TREE.test(name)) return true;
    return SIDES.every(way => bot.blockAt(at.plus(way))?.boundingBox !== 'block');
}

/** Never dig the block one stands on: what is under it is not known, and it may be a cave or lava. */
export const footing: Rule = {
    name: 'footing',
    before(bot, act) {
        const block = dig(act);
        // Digging in to hide is the one case where going straight down is the right thing.
        if (!block || !bot.entity.onGround || hasPermit(bot, BURROW)) return null;
        if (same(block.position, groundOf(bot)) && comesDownFrom(bot, block.position, block.name)) return null;
        // Coming down one's own column whose foot is gone (the dragon flies through blocks): what is under it is known, and the
        // descent has weighed the fall (compositions/pillar.ts).
        if (hasPermit(bot, DESCENT) && same(block.position, groundOf(bot)) && ownOf(bot).has(keyOf(block.position))) return null;
        return same(block.position, groundOf(bot)) || lastCarrier(bot, block.position) ? `I am standing on that ${block.name}` : null;
    },
    // Told to the path-finder too: going straight down by digging out the block underfoot is
    // the very act refused above, and planning it anyway only brings refusal after refusal. What is
    // let through above is let through here alone: told only of trees, the path-finder left the bot
    // on top of its own pillar of earth, a fall too long to jump down and no way to dig it down.
    // Dropping through what is already open stays allowed.
    movements(bot, movements) {
        // Made-up rules of movement (tests) may have no such move.
        if (keptOnFooting.has(movements) || typeof movements.getMoveDown !== 'function') return;
        keptOnFooting.add(movements);
        const getMoveDown = movements.getMoveDown.bind(movements);
        movements.getMoveDown = (node, neighbors) => {
            // A node is a position as far as the path-finder's own lookups go.
            const floor = movements.getBlock(node as unknown as Vec3, 0, -1, 0);
            if (!hasPermit(bot, BURROW) && floor.physical && !(floor.position && comesDownFrom(bot, floor.position, floor.name ?? ''))) return;
            getMoveDown(node, neighbors);
        };
        // The search starts from the last node reached, which may be the cell beside the one the body still stands in: from
        // there a step forward and down lands in the body's own cell, and asks for its floor. Seventy blocks over a portal room,
        // that was asked again and again. Whatever move it is, the block the body stands on is not dug from under it.
        if (typeof movements.getNeighbors !== 'function') return;
        const getNeighbors = movements.getNeighbors.bind(movements);
        movements.getNeighbors = node => {
            const neighbors = getNeighbors(node);
            if (hasPermit(bot, BURROW)) return neighbors;
            const ground = groundOf(bot);
            // What the gate lets through above stays open: one's own pillar of earth, a column come down.
            const floor = bot.blockAt(ground);
            if (floor && (comesDownFrom(bot, ground, floor.name) || (hasPermit(bot, DESCENT) && ownOf(bot).has(keyOf(ground))))) return neighbors;
            return neighbors.filter(move => !move.toBreak?.some(cell => cell.x === ground.x && cell.y === ground.y && cell.z === ground.z));
        };
    },
};

/**
 * Never dig out a floor over a drop: a block walked on, with nothing under it for more than a fall the bot survives. Beside
 * the feet it is where the next step lands; the path-finder broke one such to come down a slope of the Nether, the nylium
 * over a cavern, and the bot fell forty blocks into its lava. Told to the path-finder for every block, refused by the hands
 * within a step of the feet (what lies further off is mined from where the bot stands, and does not take it down).
 */
export const chasm: Rule = {
    name: 'chasm',
    before(bot, act) {
        const block = dig(act);
        if (!block || hasPermit(bot, BURROW) || hasPermit(bot, DESCENT)) return null;
        const feet = feetOf(bot);
        const { x, y, z } = block.position;
        if (Math.max(Math.abs(x - feet.x), Math.abs(z - feet.z)) > 1 || y >= feet.y || y < feet.y - 2) return null;
        return overChasm(bot, block.position) ? `that ${block.name} is a floor over a drop` : null;
    },
    movements(bot, movements) {
        const costs = movements.exclusionAreasBreak as unknown as StepCost[];
        if (!Array.isArray(costs) || keptOverChasms.has(movements)) return;
        keptOverChasms.add(movements);
        costs.push(block => (block?.position && overChasm(bot, block.position) ? NEVER : 0));
    },
};

/** The health a fall off a perch may cost at most, whatever the bot has left. */
const PERCH_FALL = 4;

/** The health a jump down off a perch may cost: some of what is left, never the last of it. */
function bearableFall(bot: BrickBot): number {
    const health = (bot as unknown as { health?: number }).health ?? 20;
    return Math.max(0, Math.min(PERCH_FALL, Math.floor((health - 1) / 3)));
}

/** How far round the bot a perch is looked over: a walk that gets further is no perch. */
const PERCH_REACH = 6;

/**
 * Whether the bot stands on a perch: a place (a roof, the top of a post) it cannot walk off by harmless steps, which drops
 * onto a floor within a fall it can bear. The cells it can reach by such steps are gone over, `PERCH_REACH` blocks round:
 * one that gets further is no perch, nor is a pit with no edge to drop from, nor an edge over the void with nothing to land on,
 * nor a tree's crown.
 */
export function perched(bot: BrickBot): boolean {
    const solid = (at: Vec3) => bot.blockAt(at)?.boundingBox === 'block';
    const floor = (at: Vec3) => solid(at) || bot.blockAt(at)?.name === 'water';
    const start = bot.entity.position.floored();
    // Standing on a slab, the path-finder counts from the cell above it: so does this.
    if (solid(start) && bot.entity.position.y - start.y > 0.001) start.y += 1;
    const deepest = MAX_DROP + bearableFall(bot);
    const seen = new Set<string>([start.toString()]);
    const queue = [start];
    let opens = false;
    while (queue.length > 0) {
        const cell = queue.shift()!;
        if (Math.max(Math.abs(cell.x - start.x), Math.abs(cell.z - start.z)) >= PERCH_REACH) return false;
        // The top of a tree is no perch: the way down goes through its leaves, broken on the way, and a longer drop allowed
        // there had the bot jump off a spruce onto a lower bough and stay stuck on it.
        if (bot.blockAt(cell.offset(0, -1, 0))?.name.endsWith('_leaves')) return false;
        for (const side of SIDES) {
            const beside = cell.plus(side);
            let next: Vec3 | null = null;
            if (solid(beside)) {
                if (!solid(beside.offset(0, 1, 0)) && !solid(beside.offset(0, 2, 0)) && !solid(cell.offset(0, 2, 0))) next = beside.offset(0, 1, 0);
            } else if (!solid(beside.offset(0, 1, 0))) {
                for (let depth = 1; depth <= deepest; depth++) {
                    if (!floor(beside.offset(0, -depth, 0))) continue;
                    if (depth <= MAX_DROP) next = beside.offset(0, 1 - depth, 0);
                    else opens = true;
                    break;
                }
            }
            if (next && !seen.has(next.toString())) {
                seen.add(next.toString());
                queue.push(next);
            }
        }
    }
    return opens;
}

const keptOverChasms = new WeakSet<object>();

/** Whether the block in a cell is a floor (open above) with an open fall under it deeper than the bot survives. */
function overChasm(bot: BrickBot, at: Vec3): boolean {
    const solid = (p: Vec3) => {
        const name = nameAt(bot, p);
        // What is not loaded is no floor to count on.
        return name !== null && bot.registry.blocksByName[name]?.boundingBox === 'block';
    };
    if (!solid(at) || solid(at.offset(0, 1, 0))) return false;
    for (let depth = 1; depth <= MAX_DROP + 2; depth++) if (solid(at.offset(0, -depth, 0))) return false;
    return true;
}

/**
 * Never let lava in: a block with lava above, beside or under it is left alone, unless water
 * touches it as well (the water gets into the gap first, and what is mined falls onto it). Water
 * is let in from above only: behind a block higher than the feet it would pour down onto the bot.
 */
export const flood: Rule = {
    name: 'flood',
    before(bot, act) {
        const block = dig(act);
        return block ? letsLiquidIn(bot, block) : null;
    },
};

/**
 * Why breaking a block would let a liquid in, null when it would not: the one answer the `flood`
 * rule refuses with, and what the bot looks for to mine (compositions/shared.ts) asks too, so that
 * it never goes for a block the rule will refuse.
 */
export function letsLiquidIn(bot: BrickBot, block: { readonly name: string; readonly position: Vec3 }): string | null {
    const around = [UP, ...SIDES].map(way => nameAt(bot, block.position.plus(way)));
    // Water that will run into the gap: not the spent end of a stream, which stays where it is.
    const quenched = [UP, ...SIDES].some(way => runningWater(bot.blockAt(block.position.plus(way))));
    // Lava under it does not come up, but what is mined falls into it, and so may the bot:
    // that is lava around as well (only water beside makes it safe, see below).
    if (nameAt(bot, block.position.offset(0, -1, 0)) === 'lava' && !quenched) return `there is lava under that ${block.name}`;
    // Lava behind, but water beside too: the water runs into the gap far faster than the lava
    // does, and turns it (to obsidian, or stone) before it gets in. How a lake of lava is
    // quenched, and how the obsidian it leaves is mined.
    if (around.includes('lava') && !quenched) return `there is lava behind that ${block.name}`;
    const swimming = bot.entity.isInWater === true;
    // What water washes away (a torch, a flower) holds none back: water that could reach it would already have.
    const holds = bot.blockAt(block.position)?.boundingBox === 'block';
    if (!swimming && holds && around.includes('water') && block.position.y > feetOf(bot).y) return `there is water behind that ${block.name}, above me`;
    return null;
}

/** Never dig upwards under sand or gravel: it comes down on whoever stands below. */
export const caveIn: Rule = {
    name: 'cave-in',
    before(bot, act) {
        const block = dig(act);
        if (!block) return null;
        const feet = feetOf(bot);
        const overhead = block.position.x === feet.x && block.position.z === feet.z && block.position.y > feet.y;
        const above = nameAt(bot, block.position.plus(UP));
        return overhead && above !== null && FALLS.test(above) ? `${above} would come down on me` : null;
    },
};

/** The longest a dig waits for what came down after it: a column of gravel a dozen blocks high is down within it. */
const SETTLE_TICKS = 40;

/**
 * A dig under sand or gravel waits for what comes down to land (Baritone's movements do): the next act, a step into the
 * cell dug, met the block in mid-fall, a body in the way the world did not show yet, and the walk took the cell for open.
 */
export const settle: Rule = {
    name: 'settle',
    async after(bot, act) {
        const block = dig(act);
        if (!block || typeof bot.waitForTicks !== 'function') return;
        const cell = block.position;
        const falling = () =>
            Object.values(bot.entities).some(
                entity => entity.name === 'falling_block' && Math.floor(entity.position.x) === cell.x && Math.floor(entity.position.z) === cell.z && entity.position.y >= cell.y - 1,
            );
        // Until the game says so, the block over the hole still stands on nothing: it is about to fall.
        const hanging = () => FALLS.test(nameAt(bot, cell.plus(UP)) ?? '') && nameAt(bot, cell) === 'air';
        for (let tick = 0; tick < SETTLE_TICKS && (falling() || hanging()); tick++) await bot.waitForTicks(1);
    },
};

/** The world as the walk back up reads it: the blocks the bot sees now. */
const cellsOf = (bot: BrickBot): CellView => (x, y, z) => bot.blockAt(new Vec3(x, y, z));

/** Coming down a column of one's own blocks, block by block: the ways it cuts are those the column itself made (compositions/pillar.ts). */
export const DESCENT = 'descent';

/**
 * Who may dig a way away: one digging in to hide (the hole is meant to be shut), a shape the player asked for (its stairs, if any,
 * are its own), one coming down its own column.
 */
const freeToCut = (bot: BrickBot): boolean => hasPermit(bot, BURROW) || hasPermit(bot, CLEARING) || hasPermit(bot, DESCENT);

/**
 * Why digging this block would take the way back up away, in the words of the `way back` rule; null when it would not.
 * What the bot looks for to mine (compositions/shared.ts) asks too, so that it never goes for a block the rule refuses.
 */
export function cutsWayBackAt(bot: BrickBot, block: { readonly position: Vec3 }): string | null {
    return cutsWayBack(cellsOf(bot), block.position);
}

/** The step to dig first so that this block no longer cuts the way back, if there is one (see `stepBeside`). */
export function stepBesideAt(bot: BrickBot, block: { readonly position: Vec3 }): Vec3 | null {
    const step = stepBeside(cellsOf(bot), block.position);
    return step ? new Vec3(step.x, step.y, step.z) : null;
}

/** The rules of movement already told to keep the way back: the same ones may be handed over again. */
const keptWayBack = new WeakSet<object>();
/** How long the answers about a block are kept while the path-finder works a way out: the world hardly changes meanwhile. */
const WAY_BACK_MEMORY_MS = 1000;

/**
 * Wherever the bot digs, it can climb back out: no block is dug that is the floor of a way up (the
 * steps of a staircase, dug under on the way back along it), nor one that leaves a hole too deep to
 * jump out of. A small walk round the block, with it and without it, tells (wayback.ts). Told to
 * the path-finder too, which otherwise plans its way right under the stairs it came down by.
 */
export const wayBack: Rule = {
    name: 'way back',
    before(bot, act) {
        const block = dig(act);
        if (!block || freeToCut(bot)) return null;
        // A step of the path-finder's breaks its blocks one after the other: what is left of the step counts as gone, as it
        // did when the step was planned. Judged alone, the head cell of a step up was refused, the step planned again, and
        // refused again, a few times a second.
        const why = cutsWayBack(cellsOf(bot), block.position, restOfStep(bot, block.position));
        return why ? `that ${block.name} is not dug: ${why}` : null;
    },
    movements(bot, movements) {
        if (keptWayBack.has(movements) || typeof movements.getNeighbors !== 'function') return;
        keptWayBack.add(movements);
        followPath(bot);
        const view = cellsOf(bot);
        let memory = { at: 0, cuts: new Map<string, boolean>() };
        const getNeighbors = movements.getNeighbors.bind(movements);
        movements.getNeighbors = node => {
            const moves = getNeighbors(node);
            if (freeToCut(bot)) return moves;
            if (Date.now() - memory.at > WAY_BACK_MEMORY_MS) memory = { at: Date.now(), cuts: new Map() };
            return moves.filter(move => {
                const broken = move.toBreak as unknown as readonly Vec3[];
                return !broken.some(block => {
                    // What the same step breaks with it counts as gone: the head cell is dug before the feet.
                    const others = broken.filter(other => other !== block);
                    const key = `${block.x},${block.y},${block.z}|${others.map(other => `${other.x},${other.y},${other.z}`).join(';')}`;
                    let cuts = memory.cuts.get(key);
                    if (cuts === undefined) memory.cuts.set(key, (cuts = cutsWayBack(view, block, others) !== null));
                    return cuts;
                });
            });
        };
    },
};

type PathNode = { readonly x: number; readonly y: number; readonly z: number; readonly toBreak: readonly Vec3[] };
/** The path the path-finder walks, by bot: its first node is the step under way, with what it has still to break. */
const paths = new WeakMap<BrickBot, readonly PathNode[]>();

function followPath(bot: BrickBot): void {
    const events = bot as unknown as { on?: (event: 'path_update', listener: (results: { path?: readonly PathNode[] }) => void) => void };
    if (paths.has(bot) || typeof events.on !== 'function') return;
    paths.set(bot, []);
    events.on('path_update', results => paths.set(bot, results.path ?? []));
}

/** The other blocks the step under way breaks, when this block is one of that step's: its cell or the one over it. */
function restOfStep(bot: BrickBot, at: Vec3): readonly Vec3[] {
    const step = paths.get(bot)?.[0];
    if (!step || step.toBreak.length === 0) return [];
    const ofStep = Math.abs(step.x - at.x) <= 1 && Math.abs(step.z - at.z) <= 1 && at.y - step.y >= -1 && at.y - step.y <= 2;
    return ofStep ? step.toBreak.filter(other => !other.equals(at)) : [];
}

/** What people keep things in, sleep in and walk through: not broken unless the bot put it there itself. */
const BELONGINGS = /^(chest|trapped_chest|barrel|ender_chest|furnace|blast_furnace|smoker|crafting_table|hopper|dispenser|dropper|brewing_stand|anvil|enchanting_table|lectern|jukebox)$|_bed$|_door$|shulker_box$/;
const ownBlocks = new WeakMap<BrickBot, Set<string>>();
const ownStores = new WeakMap<BrickBot, OwnStore>();
const ownOf = (bot: BrickBot): Set<string> => {
    let own = ownBlocks.get(bot);
    if (!own) ownBlocks.set(bot, (own = new Set()));
    return own;
};

/** Where the blocks the bot put down are kept: without it, a restart forgets them and its own crafting table becomes untouchable. */
export interface OwnStore {
    load(): readonly string[];
    save(keys: readonly string[]): void;
    /** The sites of the patterns it built (see `building`). */
    loadSites?(): readonly SiteBox[];
    saveSites?(sites: readonly SiteBox[]): void;
}

export function keepOwnBlocks(bot: BrickBot, store: OwnStore): void {
    const own = ownOf(bot);
    for (const key of store.load()) own.add(key);
    ownStores.set(bot, store);
    sitesBuilt.set(bot, [...(store.loadSites?.() ?? [])]);
}

/** Water the bot poured itself is its own too, like a block it put down: the water of a pond it is making. */
export function pouredOwn(bot: BrickBot, at: Vec3): void {
    ownOf(bot).add(keyOf(at));
    saveOwn(bot);
}

/** The cells of the blocks the bot put down itself, as "x,y,z". */
export const ownBlocksOf = (bot: BrickBot): ReadonlySet<string> => ownOf(bot);

const saveOwn = (bot: BrickBot): void => ownStores.get(bot)?.save([...ownOf(bot)]);
const keyOf = (at: Vec3) => `${at.x},${at.y},${at.z}`;

export const belongings: Rule = {
    name: 'belongings',
    before(bot, act) {
        const block = dig(act);
        if (!block || !BELONGINGS.test(block.name) || ownOf(bot).has(keyOf(block.position))) return null;
        return `that ${block.name} is not mine to break`;
    },
    // Told to the path-finder too: a walk through the walls of trial chambers went for a dispenser of their traps, refused three
    // times over. A door it opens is no break, and costs nothing here.
    movements(bot, movements) {
        const costs = movements.exclusionAreasBreak as unknown as StepCost[];
        if (!Array.isArray(costs) || keptBelongings.has(movements)) return;
        keptBelongings.add(movements);
        costs.push(block => (block?.name && BELONGINGS.test(block.name) && block.position && !ownOf(bot).has(keyOf(block.position as Vec3)) ? NEVER : 0));
    },
    after(bot, act) {
        // What the bot puts down is its own, to take back later; what it breaks is nobody's any more.
        // Once it is there (see `whenPut`): a placement the game refused is no block of the bot's.
        if (act.kind === 'place') {
            const put = act.against.position.plus(act.face);
            whenPut(
                bot,
                put,
                () => {
                    ownOf(bot).add(keyOf(put));
                    if (act.byWalk) walkedOn(bot).add(keyOf(put));
                    else walkedOn(bot).delete(keyOf(put));
                    saveOwn(bot);
                },
                'belongings',
                act.marked,
            );
        }
        if (act.kind === 'dig' && ownOf(bot).delete(keyOf(act.block.position))) {
            walkedOn(bot).delete(keyOf(act.block.position));
            saveOwn(bot);
        }
    },
};

/**
 * What a walk put down to climb or bridge on: its own to break again on the way. Kept in memory only: after a restart such a
 * block counts as built, and a walk goes round it (the build that put it up still takes it down, on purpose).
 */
const walked = new WeakMap<BrickBot, Set<string>>();
const walkedOn = (bot: BrickBot): Set<string> => {
    let cells = walked.get(bot);
    if (!cells) walked.set(bot, (cells = new Set()));
    return cells;
};

/** Breaking a spawner on purpose: the reflex that does it for the kinds `BROKEN_SPAWNERS` names. */
export const SPAWNER = 'spawner';
/** Blocks the world lays down once and nobody can put back: a spawner is the start of a farm, a trial spawner and a vault are a chamber's. */
const IRREPLACEABLE = /^(spawner|trial_spawner|vault)$/;

/**
 * A player never breaks a spawner by the way: dug into for cover beside it, the bot broke the one the player meant to build a farm round.
 * Only a dig meant for it (`SPAWNER`) goes through, and no way of the path-finder goes through one.
 */
export const spawners: Rule = {
    name: 'spawners',
    before(bot, act) {
        const block = dig(act);
        if (!block || !IRREPLACEABLE.test(block.name) || hasPermit(bot, SPAWNER)) return null;
        return `that ${block.name} cannot be put back once broken`;
    },
    movements(bot, movements) {
        for (const name of ['spawner', 'trial_spawner', 'vault']) {
            const id = bot.registry.blocksByName[name]?.id;
            if (id !== undefined) movements.blocksCantBreak.add(id);
        }
    },
};

/** Never put a solid block where one's own body is: that is how one suffocates. A torch or a rail at the feet is fine. */
export const body: Rule = {
    name: 'body',
    before(bot, act) {
        if (act.kind !== 'place') return null;
        const held = bot.heldItem?.name;
        const walkThrough = held !== undefined && bot.registry.blocksByName[held]?.boundingBox === 'empty';
        if (held === undefined || walkThrough || bot.registry.blocksByName[held] === undefined) return null;
        const target = act.against.position.plus(act.face);
        const feet = feetOf(bot);
        // In the feet only when standing: jumping to put a block under oneself is how one climbs.
        if (same(target, feet.plus(UP)) || (bot.entity.onGround && same(target, feet))) return `I am standing where that ${held} would go`;
        return null;
    },
};

/** What burns: the woods of the overworld in every shape (the two nether woods do not), wool, leaves and a few more. */
const BURNS = /^(stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo)_|_wool$|_carpet$|_leaves$|^(bookshelf|chiseled_bookshelf|lectern|hay_block|dried_kelp_block|bamboo|scaffolding|composter|beehive|bee_nest|target|tnt|loom|cartography_table|fletching_table|smithing_table|crafting_table|note_block|jukebox|barrel)$/;
/** Lava sets fire to what burns a couple of blocks around it, and further above it than below. */

/** Never put something that burns within reach of lava or of a fire: it goes up in flames, and what it was part of with it. */
export const kindling: Rule = {
    name: 'kindling',
    before(bot, act) {
        if (act.kind !== 'place') return null;
        const held = bot.heldItem?.name;
        if (held === undefined || !BURNS.test(held)) return null;
        const target = act.against.position.plus(act.face);
        for (let dx = -FIRE_REACH.across; dx <= FIRE_REACH.across; dx++) {
            for (let dz = -FIRE_REACH.across; dz <= FIRE_REACH.across; dz++) {
                // The fire is looked for from below the block to just above it: flames rise.
                for (let dy = -FIRE_REACH.above; dy <= FIRE_REACH.below; dy++) {
                    const name = nameAt(bot, target.offset(dx, dy, dz));
                    if (name === 'lava' || name === 'fire') return `${held} burns, and there is ${name} right by`;
                }
            }
        }
        return null;
    },
};

/** Who is never struck: players, and the creatures that live with them. */
const ALLIES = new Set(['villager', 'wandering_trader', 'iron_golem', 'snow_golem', 'wolf', 'cat', 'parrot', 'horse', 'donkey', 'mule', 'llama', 'trader_llama', 'allay']);

export const allies: Rule = {
    name: 'allies',
    before(_bot, act) {
        if (act.kind !== 'attack') return null;
        const { entity } = act;
        if (entity.type === 'player') return `${entity.username ?? 'a player'} is a player`;
        return entity.name !== undefined && ALLIES.has(entity.name) ? `a ${entity.name} is not to be hurt` : null;
    },
};

/** What a sweep touches: the living (the game data files some under animals, a type the typings do not know). */
const CREATURES: ReadonlySet<string> = new Set(['mob', 'hostile', 'animal', 'player']);
/** How far a sword's sweep reaches round what it strikes, across and up or down, and from the striker: the game's own measures. */
const SWEEP = { across: 1, up: 0.25, from: 3 } as const;

/**
 * Who a full blow of a sword sweeps besides the one it strikes, when the striker stands on the ground and does not run: every
 * creature in the box of the one struck, widened a block across and a quarter up and down, within three blocks of the striker.
 */
export function sweptBy(bot: BrickBot, target: SweepTarget, held = bot.heldItem?.name): Entity[] {
    if (!held?.endsWith('_sword') || !bot.entity.onGround || bot.getControlState('sprint')) return [];
    const half = (target.width ?? 0.6) / 2 + SWEEP.across;
    const bottom = target.position.y - SWEEP.up;
    const top = target.position.y + (target.height ?? 1.8) + SWEEP.up;
    return (Object.values(bot.entities) as Entity[]).filter(entity => {
        if (entity === bot.entity || entity.id === target.id || !CREATURES.has(entity.type as string)) return false;
        const { x, y, z } = entity.position;
        const w = (entity.width ?? 0.6) / 2;
        const inBox = x + w >= target.position.x - half && x - w <= target.position.x + half && z + w >= target.position.z - half && z - w <= target.position.z + half && y + (entity.height ?? 1.8) >= bottom && y <= top;
        return inBox && entity.position.distanceTo(bot.entity.position) < SWEEP.from;
    });
}

/**
 * A sword's sweep is never let catch what must not be struck: an ally, a player, or a neutral creature still calm (an enderman by
 * the dragon's head: struck once, it is one more enemy, and the End is full of them). A blow from a jump does not sweep: the
 * fights strike that way then (`leap`, compositions/shared.ts).
 */
type SweepTarget = { readonly id: number; readonly position: Vec3; readonly width?: number; readonly height?: number };

/** What a blow with `held` would sweep that must not be struck: a player, an ally, a calm neutral creature. */
export function sweepsWrongly(bot: BrickBot, target: SweepTarget, held = bot.heldItem?.name): Entity | undefined {
    return sweptBy(bot, target, held).find(entity => entity.type === 'player' || (entity.name !== undefined && (ALLIES.has(entity.name) || (isLeftAlone(entity.name) && !isAngry(entity)))));
}

export const sweep: Rule = {
    name: 'sweep',
    before(bot, act) {
        if (act.kind !== 'attack') return null;
        const caught = sweepsWrongly(bot, act.entity);
        if (!caught) return null;
        return `the sweep of the sword would catch ${caught.type === 'player' ? (caught.username ?? 'a player') : `a calm ${caught.name}`}`;
    },
};

/** A young animal: it gives nothing, and it is what the herd grows from. */

/** Is this animal kept in a pen, as opposed to met in the wild? A fence, a gate or a wall close to it says so. */
export function penned(bot: BrickBot, entity: { position: Vec3 }): boolean {
    const at = entity.position.floored();
    for (let dx = -PEN_REACH; dx <= PEN_REACH; dx++) {
        for (let dz = -PEN_REACH; dz <= PEN_REACH; dz++) {
            for (let dy = -1; dy <= 1; dy++) {
                const name = nameAt(bot, at.offset(dx, dy, dz));
                if (name !== null && PEN_BLOCK.test(name)) return true;
            }
        }
    }
    return false;
}

/**
 * Is this animal one to leave alone? A young one always. A grown one kept in a pen, when
 * killing it would leave fewer than two of its kind there: those are what the herd breeds from.
 */
export function spared(bot: BrickBot, entity: { name?: string; position: Vec3; metadata?: unknown[]; id?: number }): string | null {
    if (!LIVESTOCK.some(animal => animal.mob === entity.name)) return null;
    if (isYoung(bot, entity)) return `that ${entity.name} is still young`;
    if (!penned(bot, entity)) return null;
    const others = Object.values(bot.entities).filter(
        other => other.name === entity.name && other.id !== entity.id && !isYoung(bot, other) && other.position.distanceTo(entity.position) <= PEN_REACH * 3 && penned(bot, other),
    );
    return others.length < BREEDERS_KEPT ? `the last ${BREEDERS_KEPT} ${several(entity.name ?? '')} of a pen are kept to breed` : null;
}

/** The animals a herd grows from are not killed: the young, and the last two grown ones of a pen. */
export const breeders: Rule = {
    name: 'breeders',
    before: (bot, act) => (act.kind === 'attack' ? spared(bot, act.entity) : null),
};

/**
 * Is this an item frame that is someone's display? Every frame is, but on the ships of the End's cities, which the world hung there
 * for whoever comes (the elytra): there one is struck for what it holds. Elsewhere a frame was put up by a player, the bot's own
 * included, and what it shows is theirs.
 */
export function displayed(bot: BrickBot, entity: { name?: string }): string | null {
    if (!FRAMES.includes(entity.name ?? '')) return null;
    const dimension = String(bot.game?.dimension ?? 'overworld').replace(/^minecraft:/, '');
    return dimension === 'the_end' ? null : 'an item frame is a player\'s display: only those of the End\'s ships are the world\'s';
}

/** A frame outside the End is not struck: what it shows belongs to whoever hung it. */
export const displays: Rule = {
    name: 'displays',
    before: (bot, act) => (act.kind === 'attack' ? displayed(bot, act.entity) : null),
};

/** What sets things on fire or blows them up is only used when it was asked for, never by a script on its own. */
const DANGEROUS = new Set(['lava_bucket', 'flint_and_steel', 'fire_charge', 'tnt', 'tnt_minecart', 'end_crystal']);
export const HAZARD = 'hazard';

export const hazard: Rule = {
    name: 'hazard',
    before(bot, act) {
        if (act.kind !== 'place' && act.kind !== 'activate' && act.kind !== 'use') return null;
        const held = bot.heldItem?.name;
        return held !== undefined && DANGEROUS.has(held) && !hasPermit(bot, HAZARD) ? `${held} is only used when it was asked for` : null;
    },
};

/**
 * A piece of armor with the curse of binding never comes off once on: a worse piece found in a chest would be worn for good,
 * and a carved pumpkin could never go on in the End. Loot comes cursed (AltoClef refuses it); a player would not put it on.
 */
export const cursed: Rule = {
    name: 'cursed',
    before: (bot, act) => (act.kind === 'wear' && enchantmentsOf(bot.registry, act.item).some(on => on.name === 'binding_curse') ? `${act.item.name} bears the curse of binding: it would never come off` : null),
};

/**
 * Gliding, the wings stay on: anything else put on the chest takes them off, and the body falls from wherever it flies. A rocket
 * with stars is not lit up there either: it bursts on whoever holds it (the brick lights plain ones only, a hand may not).
 */
export const wings: Rule = {
    name: 'wings',
    before: (bot, act) => {
        if (!airborne(bot)) return null;
        if (act.kind === 'wear' && act.slot === 'torso' && act.item.name !== 'elytra') return `gliding: ${act.item.name} on the chest would take the wings off in the air`;
        const held = bot.heldItem;
        if (act.kind === 'use' && held?.name === 'firework_rocket' && !isPlainRocket(held)) return 'a rocket with stars bursts on whoever lights it';
        return null;
    },
};

/** What sets off a trap underfoot: a plate or a tripwire. A plate is a trap with TNT under it (the desert temple's). */
const TRIGGER = /pressure_plate$|^tripwire$/;
/** How far under a plate the TNT of a trap lies: the temple's is two blocks down. */
const TRAP_DEPTH = 3;

/** A trap: a tripwire (a jungle temple's arrows, a desert one's TNT), or a plate with TNT under it. Stepped on, it goes off. */
export function isTrap(bot: BrickBot, at: Vec3): boolean {
    const name = bot.blockAt(at)?.name ?? '';
    if (!TRIGGER.test(name)) return false;
    if (name === 'tripwire') return true;
    for (let down = 1; down <= TRAP_DEPTH; down++) if (bot.blockAt(at.offset(0, -down, 0))?.name === 'tnt') return true;
    return false;
}

/** Traps are not stepped on. Breaking the plate first is how a player makes one safe, so digging is left alone. */
const keepingOffTraps = new WeakSet<object>();
export const traps: Rule = {
    name: 'traps',
    movements(bot, movements) {
        const steps = stepCosts(movements);
        if (!Array.isArray(steps) || steps.some(step => keepingOffTraps.has(step))) return;
        const keepOff: StepCost = block => (block?.position && isTrap(bot, block.position) ? NEVER : 0);
        keepingOffTraps.add(keepOff);
        steps.push(keepOff);
    },
};

/**
 * The deep dark is crossed in silence (sculk.ts): nothing is broken or put down where a sensor would hear it and a shrieker
 * shriek, and the path-finder neither digs nor builds there, nor jumps a gap (a jump is taken running, and a body that runs
 * is not crouched). Its sensors and shriekers are not stepped on.
 */
const keptQuiet = new WeakSet<object>();
export const hush: Rule = {
    name: 'hush',
    before(bot, act) {
        const at = act.kind === 'dig' ? act.block.position : act.kind === 'place' ? act.against.position.plus(act.face) : null;
        return at && heardAt(bot, at) ? 'the deep dark would hear it, and a shrieker call the warden' : null;
    },
    movements(bot, movements) {
        // A walk handed over far from it may still end in it: the costs are always there, and cost nothing where all is loud.
        if (deepDarkNear(bot)) {
            movements.allowParkour = false;
            movements.allowSprinting = false;
        }
        if (keptQuiet.has(movements)) return;
        keptQuiet.add(movements);
        const quiet: StepCost = block => (block?.position && heardAt(bot, block.position) ? NEVER : 0);
        for (const costs of [movements.exclusionAreasBreak, movements.exclusionAreasPlace] as unknown as StepCost[][]) if (Array.isArray(costs)) costs.push(quiet);
        const steps = stepCosts(movements);
        if (Array.isArray(steps)) steps.push(block => (block?.position && /^(sculk_sensor|calibrated_sculk_sensor|sculk_shrieker)$/.test(nameAt(bot, block.position.offset(0, -1, 0)) ?? '') ? NEVER : 0));
    },
};

/** Health a bed's blast must leave the bot at least: the blast also sets fire about. */
const BLAST_SPARE = 6;
const STEP: Readonly<Record<string, readonly [number, number]>> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };

/** The cell of a bed's head, where it blows up from: the half that is clicked may be the foot. */
function bedHead(block: Block): Vec3 {
    const properties = block.getProperties?.() ?? {};
    const [dx, dz] = STEP[String(properties.facing)] ?? [0, 0];
    return properties.part === 'foot' ? block.position.offset(dx, 0, dz) : block.position;
}

/**
 * What does not work, or kills, in the other worlds: a bed blows up where there is no night to sleep
 * through (the nether and the end), and water poured in the nether only boils away, bucket wasted.
 * A bed is set off there all the same when its blast leaves the bot standing, by the game's own
 * reckoning (blast.ts: the distance, the blocks between, the armor worn): a weapon, then.
 */
export const elsewhere: Rule = {
    name: 'elsewhere',
    before(bot, act) {
        const dimension = String(bot.game?.dimension ?? 'overworld').replace(/^minecraft:/, '');
        if (dimension === 'overworld') return null;
        if (act.kind === 'activate' && act.block.name.endsWith('_bed')) {
            const head = bedHead(act.block);
            const harm = blastOn(bot, head.offset(0.5, 0.5, 0.5), BED_POWER, bot.entity.position, [head, act.block.position]);
            if (bot.health - harm >= BLAST_SPARE) return null;
            return `a bed blows up in ${dimension.replaceAll('_', ' ')}: from here its blast would take ${Math.round(harm)} of my ${Math.round(bot.health)} health`;
        }
        const poured = (act.kind === 'place' || act.kind === 'activate' || act.kind === 'use') && bot.heldItem?.name === 'water_bucket';
        return poured && dimension === 'the_nether' ? 'water boils away in the nether' : null;
    },
};

// ---- farming -------------------------------------------------------------------------

/** Clearing the ground where something was asked for: the plants in the way go with it. */
export const CLEARING = 'clearing';

const ageOf = (block: Block): number | null => {
    // Optional call: blocks made up by hand (tests, the path-finder's) may have no properties.
    const age: unknown = block.getProperties?.().age;
    return typeof age === 'number' ? age : typeof age === 'string' ? Number(age) : null;
};
const ripe = (bot: BrickBot, crop: Crop, block: Block): boolean =>
    stageOf(crop, { age: ageOf(block), onItsOwnKind: ofPlant(crop, nameAt(bot, block.position.offset(0, footSide(crop), 0))), berries: String(block.getProperties?.().berries) === 'true' }) === 'ripe';
/** What a pumpkin or a melon grows from: the fruit is taken, the stem never. */
const STEM = /^(attached_)?(pumpkin|melon)_stem$/;

/** A plant that is not ripe is left to grow: breaking it gives a seed back at best. */
export const unripe: Rule = {
    name: 'unripe',
    before(bot, act) {
        const block = dig(act);
        return block ? growing(bot, block) : null;
    },
    // Told to the path-finder too: it went for the foot of vines in its way, refused again and again.
    movements(bot, movements) {
        const costs = movements.exclusionAreasBreak as unknown as StepCost[];
        if (!Array.isArray(costs) || keptGrowing.has(movements)) return;
        keptGrowing.add(movements);
        costs.push(block => (block?.position && growing(bot, block as unknown as Block) !== null ? NEVER : 0));
    },
};

const keptGrowing = new WeakSet<object>();
const keptBelongings = new WeakSet<object>();

/** Why a block is left to grow, null when it may be broken. */
function growing(bot: BrickBot, block: Block): string | null {
    const crop = cropOfBlock(block.name);
    if (hasPermit(bot, CLEARING)) return null;
    if (STEM.test(block.name)) return `that ${block.name} is what the fruit grows from`;
    if (!crop || ripe(bot, crop, block)) return null;
    return crop.ripe === 'stacked' ? `that is the foot of the ${crop.block}, it grows back from it` : `that ${crop.block} is still growing`;
}

/**
 * What keeps animals in (a fence, a wall, a gate) is not broken on the way somewhere: a path-finder
 * cutting through a pen, or a reflex backing away, lets out what was led in. Only a build that
 * clears its own ground takes one down (the clearing permit).
 */
export const enclosure: Rule = {
    name: 'enclosure',
    before(bot, act) {
        const block = dig(act);
        if (!block || !penning(bot, block) || hasPermit(bot, CLEARING)) return null;
        return `that ${block.name} keeps animals in`;
    },
    // Told to the path-finder too, so that it goes round by the gate instead of planning to dig through.
    movements(bot, movements) {
        const costs = movements.exclusionAreasBreak as unknown as StepCost[];
        if (!Array.isArray(costs) || keptPens.has(movements)) return;
        keptPens.add(movements);
        costs.push(block => (block && penning(bot, block as unknown as Block) ? NEVER : 0));
    },
};

/** The rules of movement already told about pens: the same ones may be handed over again. */
const keptPens = new WeakSet<object>();

/**
 * A village is not taken apart for its materials: the houses, their roads and what furnishes them belong to its people, and a
 * player beside the bot would not see its planks or the logs of its frames go. Only near villagers or their golem, so that a
 * ruin nobody lives in is fair game; what the bot put down itself is its own. A build clearing its ground (asked by the
 * player) goes through, as for a pen.
 */
export const village: Rule = {
    name: 'village',
    before(bot, act) {
        const block = dig(act);
        if (!block || hasPermit(bot, CLEARING) || !ofVillage(bot, block)) return null;
        return `that ${block.name} is part of a village`;
    },
    movements(bot, movements) {
        const costs = movements.exclusionAreasBreak as unknown as StepCost[];
        if (!Array.isArray(costs) || keptVillages.has(movements)) return;
        keptVillages.add(movements);
        costs.push(block => (block && !hasPermit(bot, CLEARING) && ofVillage(bot, block as unknown as Block) ? NEVER : 0));
    },
};

/** The rules of movement already told about villages. */
const keptVillages = new WeakSet<object>();

/** What a village is built and furnished of, and nobody finds growing: worked wood and stone, glass, roads, job sites. */
const BUILT =
    /_planks$|_stairs$|_slab$|glass|_door$|_trapdoor$|_fence$|_fence_gate$|_wall$|^stripped_|_terracotta$|_wool$|_carpet$|_bed$|^(cobblestone|mossy_cobblestone|smooth_sandstone|cut_sandstone|chiseled_sandstone|bricks|dirt_path|hay_block|bell|composter|lectern|barrel|smoker|blast_furnace|cartography_table|fletching_table|smithing_table|stonecutter|loom|grindstone|cauldron|brewing_stand|ladder|lantern|flower_pot|bookshelf|packed_mud|mud_bricks|crafting_table|furnace|chest|wall_torch|torch)$|^potted_/;
/** A log or wood: built when it stands against what is built (the frame of a house), grown when it does not (a tree). */
const TIMBER = /_(log|wood|stem|hyphae)$/;
/** How far from a villager or its golem a block is taken for part of their village. */
const VILLAGE_RANGE = 48;
/** How long the villagers around are taken to stand where they were seen. */
const VILLAGERS_MEMORY_MS = 1000;
const villagers = new WeakMap<BrickBot, { at: number; spots: Vec3[] }>();

function ofVillage(bot: BrickBot, block: Block): boolean {
    if (!BUILT.test(block.name) && !TIMBER.test(block.name)) return false;
    if (ownOf(bot).has(keyOf(block.position))) return false;
    let seen = villagers.get(bot);
    if (!seen || Date.now() - seen.at > VILLAGERS_MEMORY_MS) {
        const spots = (Object.values(bot.entities ?? {}) as Entity[]).filter(entity => entity.name === 'villager' || entity.name === 'iron_golem').map(entity => entity.position);
        villagers.set(bot, (seen = { at: Date.now(), spots }));
    }
    if (!seen.spots.some(spot => spot.distanceTo(block.position) <= VILLAGE_RANGE)) return false;
    if (BUILT.test(block.name)) return true;
    return SIDES_OF.some(([dx, dy, dz]) => BUILT.test(bot.blockAt(block.position.offset(dx, dy, dz))?.name ?? ''));
}

const SIDES_OF = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

/**
 * A fence or a wall the sky's light reaches: one that may keep animals in. The posts of an old
 * mineshaft, deep in the rock, pen nothing in, and the bot caught between them has to get out.
 * Where the world is not loaded, it is taken for a pen.
 */
function penning(bot: BrickBot, block: Block): boolean {
    return PEN_BLOCK.test(block.name) && (skyAround(bot, block.position) ?? 15) > 0;
}

/**
 * A gate the path-finder opens to walk through is shut behind the bot: left open, it lets out what
 * a pen keeps in. Shut once the bot has gone through and still has it within reach. A gate opened
 * on purpose (a brick asked for it) is left as it is: the path-finder is told apart by who calls.
 */
const openedOnTheWay = new WeakSet<object>();

export const shutBehind: Rule = {
    name: 'shut behind',
    // Who calls is only known while the call is made: the act is marked here, watched once done.
    before(_bot, act) {
        if (act.kind === 'activate' && act.block.name.endsWith('_fence_gate') && (new Error().stack ?? '').includes('mineflayer-pathfinder')) openedOnTheWay.add(act);
        return null;
    },
    after(bot, act) {
        if (act.kind !== 'activate' || !openedOnTheWay.has(act)) return;
        openedOnTheWay.delete(act);
        const at = act.block.position;
        const centre = at.offset(0.5, 0, 0.5);
        const started = Date.now();
        const watch = setInterval(() => {
            const gate = bot.blockAt(at);
            const open = gate !== null && String(gate.getProperties().open) === 'true';
            if (!open || Date.now() - started > SHUT_WITHIN_MS) return void clearInterval(watch);
            const away = bot.entity.position.distanceTo(centre);
            if (away < 1.8 || away > 4) return;
            clearInterval(watch);
            void bot.activateBlock(gate).catch(() => {
                // Out of sight or reach after all: the gate stays open, nothing worse.
            });
        }, 200);
    },
};

/** How long after going through a gate the bot still turns round to shut it. */
const SHUT_WITHIN_MS = 15_000;

/** A plant that was harvested is sown again on the spot, when there is seed in the bags: the field stays a field. */
export const replant: Rule = {
    name: 'replant',
    async after(bot, act) {
        const block = dig(act);
        const crop = block ? cropOfBlock(block.name) : undefined;
        if (!block || !crop || hasPermit(bot, CLEARING)) return;
        if (!sownBack(crop)) return;
        if (nameAt(bot, block.position) !== 'air') return;
        // Back on its ground, or, for what hangs on a side, against its hold.
        const ground = bot.blockAt(block.position.offset(0, -1, 0));
        const hold = SIDES.map(way => bot.blockAt(block.position.plus(way))).find(side => side && crop.beside?.includes(side.name));
        const [against, face] = hold ? [hold, block.position.minus(hold.position)] : ground && crop.ground.includes(ground.name) ? [ground, UP] : [];
        if (!against || !face) return;
        const seed = bot.inventory.items().find(item => item.name === crop.seed);
        if (!seed) return;
        const before = bot.heldItem;
        await bot.equip(seed, 'hand');
        await bot.placeBlock(against, face);
        if (before && before.name !== seed.name) await bot.equip(before, 'hand');
    },
};

/** Nothing is put down in a field but what is sown there: a crafting table on tilled earth spoils the row, a bridge across a pond fills it in. */
export const field: Rule = {
    name: 'field',
    before(bot, act) {
        const dug = dig(act);
        if (dug) {
            const plant = holdsUp(bot, dug.position);
            return plant && !hasPermit(bot, CLEARING) ? `that ${dug.name} holds up the ${plant} I sowed` : null;
        }
        if (act.kind !== 'place') return null;
        const held = bot.heldItem?.name;
        const target = act.against.position.plus(act.face);
        const ground = nameAt(bot, target.offset(0, -1, 0));
        if (held !== undefined && !SOWN_IN_WATER_FROM.has(held) && fieldWater(bot, target)) return `that water keeps a field moist, no place for ${held}`;
        if (held === undefined || !inAField(nameAt(bot, target), ground)) return null;
        const sows = CROPS.some(crop => crop.seed === held && ground !== null && crop.ground.includes(ground));
        return sows ? null : `that is a field, no place for ${held}`;
    },
    // The way out of a field goes over it or round it, never through a plant: the path-finder
    // would ask for it to be broken, be refused by \`unripe\`, and ask again.
    movements(bot, movements) {
        for (const name of [...CROPS.flatMap(crop => [crop.block, ...(crop.bears ? [crop.bears.attached] : []), ...(crop.sprout ? [crop.sprout] : [])]), 'farmland']) {
            const id = bot.registry.blocksByName[name]?.id;
            if (id !== undefined) movements.blocksCantBreak.add(id);
        }
        // Nor the ground under what was sown (the floor of a pond, under its kelp): the plant would come off with it.
        const costs = movements.exclusionAreasBreak as unknown as StepCost[];
        if (!Array.isArray(costs) || keptGrounds.has(movements)) return;
        keptGrounds.add(movements);
        costs.push(block => (block && holdsUp(bot, (block as unknown as Block).position) ? NEVER : 0));
    },
};

/** The rules of movement already told about the ground of what was sown. */
const keptGrounds = new WeakSet<object>();

/**
 * The plant the bot sowed itself that the block at `at` holds up, by name: on top of it, or under it for what hangs (weeping
 * vines). Wild plants are not the bot's to keep: the sea's kelp does not stop it from digging the sea floor.
 */
function holdsUp(bot: BrickBot, at: Vec3): string | null {
    const own = ownOf(bot);
    for (const crop of CROPS) {
        const plant = at.offset(0, -footSide(crop), 0);
        if (own.has(keyOf(plant)) && ofPlant(crop, nameAt(bot, plant))) return nameAt(bot, plant);
    }
    return null;
}

/**
 * How much longer a way has to be before it is taken rather than one across tilled earth.
 * Small: walking on it does no harm, and a field the bot stands in the middle of must not look
 * so hard to cross that bridging its water looks cheaper.
 */
const FIELD_DETOUR = 1;
/** What the path-finder is never to put a block in: past this, it gives up a way. */
const NEVER = 1000;
/** The cost functions this file adds to the path-finder, so that one is not added twice. */
const keepingOff = new WeakSet<StepCost>();
const keepingClear = new WeakSet<StepCost>();
type StepCost = Movements['exclusionAreasStep'][number];
/** Declared as a one-element tuple by the library, used as a list by it and here. */
const stepCosts = (movements: Movements): StepCost[] => movements.exclusionAreasStep;

/** What is sown in water (kelp), and what it grows into. */
const SOWN_IN_WATER_FROM = new Set(CROPS.filter(crop => crop.plot === 'pond').map(crop => crop.seed));
const SOWN_IN_WATER = new Set(CROPS.filter(crop => crop.plot === 'pond').flatMap(crop => [crop.block, ...(crop.sprout ? [crop.sprout] : [])]));

/** How far water poured on level ground runs: the reach of a pond's water from what the bot put in it. */
const POND_RUN = 7;

/** How far water keeps tilled earth moist, across. */
const WATER_REACH = 4;

/**
 * Water with tilled earth within its reach: what keeps a field moist. Not only the earth right
 * beside it, which may not be tilled yet while the rest of the field is.
 */
export const fieldWater = (bot: BrickBot, at: Vec3): boolean => {
    const memory = fieldMemoryOf(bot);
    const key = `${at.x},${at.y},${at.z}`;
    const known = memory.cells.get(key);
    if (known !== undefined) return known;
    let field = false;
    if (nameAt(bot, at) === 'water') {
        for (let dx = -WATER_REACH; dx <= WATER_REACH && !field; dx++) {
            for (let dz = -WATER_REACH; dz <= WATER_REACH && !field; dz++) field = nameAt(bot, at.offset(dx, 0, dz)) === 'farmland';
        }
        // The water of a pond is part of it too: as far as it reaches from what the bot sowed in it or poured into it, at its
        // level or under it. Kelp it did not put down (the sea's) makes no pond: the sea is crossed like any water.
        memory.ponds ??= [...ownOf(bot)].flatMap(cell => {
            const [x = 0, y = 0, z = 0] = cell.split(',').map(Number);
            const name = nameAt(bot, new Vec3(x, y, z)) ?? '';
            return name === 'water' || SOWN_IN_WATER.has(name) ? [{ x, y, z }] : [];
        });
        // Its still water: what runs out over the rim (spilled while a side was still open) is no part of it, and is filled in.
        const still = Number(bot.blockAt(at)?.getProperties?.().level ?? 0) === 0;
        field ||= still && memory.ponds.some(cell => (cell.y === at.y || cell.y === at.y - 1) && Math.max(Math.abs(cell.x - at.x), Math.abs(cell.z - at.z)) <= POND_RUN);
    }
    memory.cells.set(key, field);
    return field;
};

/**
 * What was found of the water of fields, kept a moment: a search for a way across a lake asks the same cells again and
 * again, each a reading of eighty blocks, and once held the process up for seconds while a drowned struck. A field
 * tilled within that moment is not worth those seconds.
 */
const FIELD_MEMORY_MS = 1000;
interface FieldMemory {
    at: number;
    cells: Map<string, boolean>;
    /** The water and the kelp of the bot's own ponds, read once in that moment. */
    ponds?: { x: number; y: number; z: number }[];
}
const fieldMemories = new WeakMap<BrickBot, FieldMemory>();
function fieldMemoryOf(bot: BrickBot): FieldMemory {
    const now = Date.now();
    let memory = fieldMemories.get(bot);
    if (!memory || now - memory.at > FIELD_MEMORY_MS) {
        memory = { at: now, cells: new Map() };
        fieldMemories.set(bot, memory);
    }
    return memory;
}

/** The moves of the path-finder that end with a jump or a fall, and the cell they land on. */
const LANDING_MOVES = ['getMoveJumpUp', 'getMoveDropDown', 'getMoveDown', 'getMoveUp'] as const;
const keptOffFields = new WeakSet<Movements>();

/**
 * Tilled earth is walked on, never jumped or dropped on: landing on it turns it back into dirt
 * and kills what grows there. Walking across it is fine, so the way out of a field goes over
 * it rather than through its water, which is never filled in to make a bridge.
 */
export const trample: Rule = {
    name: 'trample',
    movements(bot, movements) {
        const steps = stepCosts(movements);
        if (!Array.isArray(steps) || steps.some(step => keepingOff.has(step))) return;
        // The path-finder also asks about cells it has no block for (unloaded, or out of the world): nothing to keep off there.
        // The water of a field is no place to stand: stepping into it is never worth it, stepping out is free.
        // The path-finder hands over the cell the feet end up in: the water is that cell (wading
        // in) or the one under it (a block put in it to walk across).
        const overWater = byCell((at: Vec3) => fieldWater(bot, at) || fieldWater(bot, at.offset(0, -1, 0)));
        const costOf = byCell((at: Vec3) => (overWater(at) ? NEVER : nameAt(bot, at.offset(0, -1, 0)) === 'farmland' ? FIELD_DETOUR : 0));
        const keepOff = (block: { position?: Vec3 } | null | undefined) => (!block?.position ? 0 : costOf(block.position));
        keepingOff.add(keepOff);
        steps.push(keepOff);
        const places = movements.exclusionAreasPlace as unknown as StepCost[];
        if (Array.isArray(places)) places.push(block => (block?.position && overWater(block.position) ? NEVER : 0));
        if (keptOffFields.has(movements)) return;
        keptOffFields.add(movements);
        // The moves that land with a jump or a fall: those that land on tilled earth are not offered.
        const library = movements as unknown as Record<string, (...args: unknown[]) => void>;
        for (const name of LANDING_MOVES) {
            const original = library[name];
            if (typeof original !== 'function') continue;
            library[name] = function (this: unknown, ...args: unknown[]) {
                const neighbors = args[args.length - 1] as { x: number; y: number; z: number }[];
                const before = neighbors.length;
                original.apply(this, args);
                for (let index = neighbors.length - 1; index >= before; index--) {
                    const move = neighbors[index]!;
                    if (nameAt(bot, new Vec3(move.x, move.y - 1, move.z)) === 'farmland') neighbors.splice(index, 1);
                }
            };
        }
    },
};

/** Going through a portal on purpose: the one walk that may step into it (compositions/portal.ts). */
export const PORTAL = 'portal';
const PORTALS = ['nether_portal', 'end_portal', 'end_gateway'];

/**
 * No portal on the way: a step into one is a trip to another world. A walk to the dragon egg, on the bedrock in the middle
 * of the exit portal, went through the portal, and the walk after it went on in the overworld, four hundred blocks off.
 */
export const portals: Rule = {
    name: 'portals',
    movements(bot, movements) {
        if (hasPermit(bot, PORTAL)) return;
        for (const name of PORTALS) {
            const id = bot.registry.blocksByName[name]?.id;
            if (id !== undefined) movements.blocksToAvoid.add(id);
        }
    },
};

export { MAX_DROP };
/**
 * What a step beside lava costs on the way out of it (a few blocks of walking, so the shortest way out wins), and a step
 * into it: dearer by far, or the way out followed the fall down the slope, from lava to lava (seen in play).
 */
const LAVA_WAY_OUT = 8;
const INTO_LAVA = 40;
const AVOIDED = ['magma_block', 'cactus', 'sweet_berry_bush', 'campfire', 'soul_campfire', 'powder_snow', 'wither_rose', 'fire', 'soul_fire'];

/** Walk like someone who minds the fall: no long drop, no leap of faith into water, no jump over a gap, nothing that burns or stings underfoot. */
export const carefulWalk: Rule = {
    name: 'careful walk',
    movements(bot, movements) {
        // Perched where every way off is a longer drop (on a lamp post of the village, where a player put it), the bot jumps
        // down as a player does, at a cost in health it can bear: kept to three blocks, it stood up there through a raid.
        if (movements.maxDropDown >= MAX_DROP) movements.maxDropDown = perched(bot) ? MAX_DROP + bearableFall(bot) : MAX_DROP;
        movements.infiniteLiquidDropdownDistance = false;
        movements.allowParkour = false;
        for (const name of AVOIDED) {
            const id = bot.registry.blocksByName[name]?.id;
            if (id !== undefined) movements.blocksToAvoid.add(id);
        }
        // Over a drop, scaffolding is laid flat only: a bridge walked crouching (see `edgeSafe`).
        // A block put down while jumping (a tower, a step up) leaves the bot in the air over the
        // void for a moment, and a miss there is a fall to the bottom. Stepping onto the far side
        // puts nothing down, and stays allowed however it is done.
        if (keptFlat.has(movements) || typeof movements.getNeighbors !== 'function') return;
        keptFlat.add(movements);
        // Lava is not walked by: no step that puts the feet or the head right beside it (the body
        // catches fire there), and no scaffolding laid into it (a bridge over a lake of lava is
        // one dig, or one slip, from a death). A bucket is emptied from a shore or a niche instead.
        const lavaBy = byCell((at: Vec3) => [0, 1].some(dy => SIDES.some(side => nameAt(bot, at.offset(0, dy, 0).plus(side)) === 'lava')) || nameAt(bot, at.offset(0, -1, 0)) === 'lava');
        const inLava = byCell((at: Vec3) => nameAt(bot, at) === 'lava' || nameAt(bot, at.offset(0, 1, 0)) === 'lava');
        const hot = (at: Vec3) => inLava(at) || lavaBy(at);
        // Already in it (a lava fall came down on the way), every way out goes by lava: those steps are dear, never
        // refused, and the shortest way out wins. Refused, they left no way at all, and the bot stood in the fall.
        let burning = false;
        const steps = stepCosts(movements);
        if (Array.isArray(steps)) steps.push(block => (block?.position && !burning && lavaBy(block.position) ? NEVER : 0));
        const places = movements.exclusionAreasPlace as unknown as StepCost[];
        if (Array.isArray(places)) places.push(block => (block?.position && nameAt(bot, block.position) === 'lava' ? NEVER : 0));
        const getNeighbors = movements.getNeighbors.bind(movements);
        const open = (x: number, y: number, z: number) => !movements.getBlock(new Vec3(x, y, z), 0, 0, 0).physical;
        const overDrop = (x: number, y: number, z: number) => {
            for (let depth = 1; depth <= MAX_DROP + 1; depth++) if (!open(x, y - depth, z)) return false;
            return true;
        };
        movements.getNeighbors = node => {
            burning = (bot.entity as { isInLava?: boolean } | undefined)?.isInLava === true || (bot.entity?.position !== undefined && hot(feetOf(bot)));
            const moves = getNeighbors(node);
            return moves.filter(move => {
                // Wherever a move ends (the end of a fall too, which no step cost sees), not in lava nor beside it. The
                // path-finder lets lava be crossed while the body is in it, and a search started then and gone on after
                // took a drop that landed at the foot of a lava fall (seen in play).
                const end = new Vec3(move.x, move.y, move.z);
                if (hot(end)) {
                    if (!burning) return false;
                    move.cost += inLava(end) ? INTO_LAVA : LAVA_WAY_OUT;
                }
                const placed = move.toPlace as unknown as readonly { x: number; y: number; z: number; dx: number; dy: number; dz: number; jump?: boolean; useOne?: boolean }[];
                return !placed.some(at => !at.useOne && (at.jump === true || move.y !== node.y) && overDrop(at.x + at.dx, at.y + at.dy, at.z + at.dz));
            });
        };
    },
};

/** What a block put into water, or onto it, adds to a way: more than wading there, whatever the gait. */
const WET_SCAFFOLD = 40;
const keepingAfloat = new WeakSet<StepCost>();

/**
 * Water is waded and swum, not built in nor dug under. A walk told to keep out of the water counts each stroke
 * dear, and a block dropped into the water ahead to hop onto then came cheaper than a step: after
 * every block dug by a shore the bot filled the water in to fetch what fell there, and dug its
 * block back. Scaffolding there is the last resort, behind the water itself.
 */
export const afloat: Rule = {
    name: 'afloat',
    movements(bot, movements) {
        const places = movements.exclusionAreasPlace as unknown as StepCost[];
        if (!Array.isArray(places) || places.some(place => keepingAfloat.has(place))) return;
        // The path-finder hands over the cell it fills, or the one the feet end up in above it.
        const wet: StepCost = block => (block?.position && (nameAt(bot, block.position) === 'water' || nameAt(bot, block.position.offset(0, -1, 0)) === 'water') ? WET_SCAFFOLD : 0);
        keepingAfloat.add(wet);
        places.push(wet);
        if (typeof movements.getNeighbors !== 'function') return;
        // Nor is the way dug where the water would follow: with each stroke counted dear, sinking to
        // the bed of a lake and boring through its sand came cheaper than swimming over it, breath held
        // all the way. What is mined there is another matter (the `flood` rule), and so is a body out
        // of breath making for the air.
        const getNeighbors = movements.getNeighbors.bind(movements);
        const floods = (at: Vec3) => [UP, ...SIDES].some(way => nameAt(bot, at.plus(way)) === 'water');
        movements.getNeighbors = node => {
            const moves = getNeighbors(node);
            return breakingOut.has(movements) ? moves : moves.filter(move => !(move.toBreak as unknown as readonly Vec3[]).some(floods));
        };
    },
};

/** What freezes over water: a lid between it and the air. */
const ICE = new Set(['ice', 'packed_ice', 'blue_ice', 'frosted_ice']);
/** How far up through water a cell is looked at for the ice over it. */
const ICE_DEPTH = 6;
/** Each stroke under ice, against a step: dear enough that a way round the lake is taken, not out of reach. */
const UNDER_ICE = 25;
const keepingUnderIce = new WeakSet<StepCost>();

/**
 * Water under ice is not swum. There is no air up there to come back to, and the ice is dug slowly from the water: a walk to a
 * spawner of trial chambers swam under a frozen lake, and the bot drowned under its ice making for the shore. A body out of
 * breath making for the air takes whatever way there is (`breakingOut`).
 */
export const icecap: Rule = {
    name: 'icecap',
    movements(bot, movements) {
        const steps = stepCosts(movements);
        if (!Array.isArray(steps) || steps.some(step => keepingUnderIce.has(step))) return;
        const underIce = byCell((at: Vec3) => {
            if (nameAt(bot, at) !== 'water') return false;
            for (let up = 1; up <= ICE_DEPTH; up++) {
                const name = nameAt(bot, at.offset(0, up, 0));
                if (name !== 'water') return name !== null && ICE.has(name);
            }
            return false;
        });
        const cost: StepCost = block => (block?.position && !breakingOut.has(movements) && underIce(block.position) ? UNDER_ICE : 0);
        keepingUnderIce.add(cost);
        steps.push(cost);
    },
};

/** The walks that may break what holds water back: out of the water to breathe (the `DROWNING` gait). */
export const breakingOut = new WeakSet<object>();

/**
 * What putting a block down to step on is worth, against walking. A block takes the best part of a
 * second (hold it, put it, come back to where it was put from) and one of the bags, where stepping down
 * into a pit and out of it takes a moment: at the library's price of one, the bot filled in each hole it had just dug, and
 * dug the block out again, to cross it.
 */
const PLACE_COST = 4;

/** Scaffolding is for when nothing else leads there: the last resort of a walk, whoever asks for it. */
export const thrift: Rule = {
    name: 'thrift',
    movements(_bot, movements) {
        if (typeof movements.placeCost === 'number') movements.placeCost = Math.max(movements.placeCost, PLACE_COST);
    },
};

/** The rules of movement already told to scaffold flat over a drop: the same ones may be handed over again. */
const keptFlat = new WeakSet<object>();

/** How near a monster a path may pass before a longer one is preferred, and by how much. */
const MONSTER_SPACE = 5;
const MONSTER_DETOUR = 6;

/** A path goes round the monsters that are there when it is worked out, when it can. */
export const wary: Rule = {
    name: 'wary',
    movements(bot, movements) {
        const steps = stepCosts(movements);
        if (!Array.isArray(steps)) return;
        const monsters = Object.values(bot.entities ?? {})
            .filter(entity => entity.type === 'hostile' && entity.position.distanceTo(bot.entity.position) <= 32)
            .map(entity => entity.position.clone());
        // One watcher per set of rules, looking at the monsters of the moment.
        const previous = steps.findIndex(step => keepingClear.has(step));
        if (previous !== -1) steps.splice(previous, 1);
        if (monsters.length === 0) return;
        // The path-finder also asks about cells with no block there (out of the loaded world): nothing to keep clear of.
        const keepClear = (block: { position?: Vec3 } | null) => (block?.position && monsters.some(at => at.distanceTo(block.position!) <= MONSTER_SPACE) ? MONSTER_DETOUR : 0);
        keepingClear.add(keepClear);
        steps.push(keepClear);
    },
};

/**
 * Digging in the dark with torches in the bags, one is put down: in the overworld only (nothing spawns
 * in the nether for want of light), underground only (no sky light), on a wall beside the head or the feet, else on the floor at the feet, when that spot is free and has something to stand on.
 * Not while a build lays out its cells: a torch left in the inside of a portal frame keeps the
 * portal from forming, and the build takes it for empty space. Not for a torch taken up, nor for
 * a dig overhead: whoever does either wants the cell of the feet (to pillar up from it), and a
 * torch put back there is dug out and put back for ever.
 */
export const torch: Rule = {
    name: 'torch',
    async after(bot, act) {
        if (act.kind !== 'dig' || !bot.entity.onGround || hasPermit(bot, CLEARING)) return;
        if (String(bot.game?.dimension ?? 'overworld').replace(/^minecraft:/, '') !== 'overworld') return;
        const feet = feetOf(bot);
        if (act.block.name.includes('torch') || act.block.position.y > feet.y + 1) return;
        const here = bot.blockAt(feet);
        const floor = bot.blockAt(groundOf(bot));
        if (!here || !floor || floor.boundingBox !== 'block' || !/^(air|cave_air)$/.test(here.name)) return;
        if ((lightAround(bot, feet) ?? 0) >= DARK) return;
        const stack = bot.inventory.items().find(item => item.name === 'torch');
        if (!stack) return;
        const before = bot.heldItem;
        await bot.equip(stack, 'hand');
        // Another gesture may have taken its tool back in hand meanwhile: no pickaxe is put down.
        if (bot.heldItem?.name !== 'torch') return;
        // On a wall at head height where there is one, as a player lights a gallery: out of the way of the feet. Low on a wall
        // next, the floor last.
        const head = feet.offset(0, 1, 0);
        const spot = [head, feet].map(cell => ({ cell, wall: /^(air|cave_air)$/.test(bot.blockAt(cell)?.name ?? '') ? torchWall(bot, cell) : null })).find(at => at.wall);
        const wall = spot?.wall ? bot.blockAt(new Vec3(spot.wall.x, spot.wall.y, spot.wall.z)) : null;
        try {
            if (spot && wall) await bot.placeBlock(wall, spot.cell.minus(wall.position));
            else await bot.placeBlock(floor, UP);
        } catch {
            // The game did not put it down (something stood in the cell, the bot was struck away): the dig itself went
            // through, and the next one in the dark tries again.
        }
        // Hand back what was held: whoever was digging goes on digging with it.
        if (before && before.name !== 'torch') await bot.equip(before, 'hand');
    },
};

/** The rules of caution, in the order they are asked. */
/** The cells of a build under way, by "x,y,z", with the block each one is to hold. */
const underWay = new WeakMap<BrickBot, ReadonlyMap<string, string>>();
/** The rules of movement already told about the build under way. */
const keptWhole = new WeakSet<object>();

/** A box of the world, by its two corners. */
export interface SiteBox {
    readonly min: { readonly x: number; readonly y: number; readonly z: number };
    readonly max: { readonly x: number; readonly y: number; readonly z: number };
    /** The cells its builds dug on purpose, by "x,y,z": its ways, kept clear of what walks put up. */
    readonly open?: readonly string[];
}

/**
 * Tells the rules which build is under way, or (`null`) that none is: what it already stands is not dug through by a walk
 * between two of its cells, and no block of the walk's own goes into a cell still to fill (a player does not knock a hole
 * in the wall they just raised to reach the roof, nor stand a pillar of dirt where the lantern goes). The site of a pattern
 * is remembered once its build starts, and for good (see `SITE_ROCK`).
 */
export function building(bot: BrickBot, cells: readonly { readonly x: number; readonly y: number; readonly z: number; readonly block: string }[] | null, site?: SiteBox): void {
    if (cells === null) {
        underWay.delete(bot);
        return;
    }
    underWay.set(bot, new Map(cells.map(cell => [`${cell.x},${cell.y},${cell.z}`, cell.block])));
    if (!site) return;
    const dug = cells.filter(cell => cell.block === AIR_CELL).map(cell => `${cell.x},${cell.y},${cell.z}`);
    const known = sitesOf(bot).findIndex(box => within(site.min, box) && within(site.max, box));
    const before = known < 0 ? undefined : sitesOf(bot)[known]!;
    const open = [...new Set([...(before?.open ?? []), ...dug])];
    if (before && open.length === (before.open?.length ?? 0)) return;
    const sites = known < 0 ? [...sitesOf(bot), { min: site.min, max: site.max, open }].slice(-MAX_SITES) : sitesOf(bot).map((box, at) => (at === known ? { ...box, open } : box));
    sitesBuilt.set(bot, sites);
    ownStores.get(bot)?.saveSites?.(sites);
}

/** The boxes of the patterns' sites the bot built, oldest first. */
const sitesBuilt = new WeakMap<BrickBot, SiteBox[]>();
const sitesOf = (bot: BrickBot): readonly SiteBox[] => sitesBuilt.get(bot) ?? [];
/** The sites remembered: the oldest are forgotten first, likely far behind. */
const MAX_SITES = 32;
const within = (p: { x: number; y: number; z: number }, box: SiteBox) =>
    p.x >= box.min.x && p.x <= box.max.x && p.y >= box.min.y && p.y <= box.max.y && p.z >= box.min.z && p.z <= box.max.z;
/**
 * What digging a block of a site's rock costs a walk, beyond the dig: dear enough that it goes round by what is dug already, not
 * forbidden, for a site whose ways are not all dug yet, and for a bot shut in a pocket of it. A walk of a farm's circuit dug through to its pit, and its mobs came
 * down among the repeaters; once the farm stood, the walk to its spawner's torches dug from the kill spot to the pit, and the
 * mobs came out on the bot. A player goes in by the ways they dug, built or not.
 */
const SITE_ROCK = 40;
const AIR_CELL = 'air';

/**
 * The rock of a site a walk dug through, by "x,y,z", with the block that stood there: no way led round, and the hole is the
 * builder's to shut once the build stands, as a player patches the wall they cut through. A walk of a farm's lights opened its
 * pit onto the room of its circuit, and onto the kill spot.
 */
const breached = new WeakMap<BrickBot, Map<string, string>>();
const SIDES_AND_UPDOWN = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(0, 1, 0), new Vec3(0, -1, 0)];
/**
 * What walks put up to climb or bridge on in the ways of a site (the cells its builds dug), and that stands still: the props to
 * take down there. One shut in the rock where a walk tunnelled is no worse than the rock: dug out, the walks to it cut through a
 * farm's shaft.
 */
export function walkPropsOf(bot: BrickBot): Vec3[] {
    const props: Vec3[] = [];
    for (const key of walkedOn(bot)) {
        if (!ownOf(bot).has(key)) continue;
        const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
        const at = new Vec3(x, y, z);
        // In the site's box out in the open too, not only in what its builds dug: two blocks the item collector's walk stood in an
        // enderman farm's corridor were left there. Against rock that is not the bot's own, it is a tunnel a walk shut: left alone.
        const inBox = (site: SiteBox) => x >= site.min.x && x <= site.max.x && y >= site.min.y && y <= site.max.y && z >= site.min.z && z <= site.max.z;
        const inRock = SIDES_AND_UPDOWN.some(side => {
            const next = at.plus(side);
            return bot.blockAt(next)?.boundingBox === 'block' && !ownOf(bot).has(keyOf(next));
        });
        if (!sitesOf(bot).some(site => site.open?.includes(key) || (inBox(site) && !inRock))) continue;
        if (bot.blockAt(at)?.boundingBox === 'block') props.push(at);
    }
    return props;
}

export const breachesOf = (bot: BrickBot): Map<string, string> => {
    let cells = breached.get(bot);
    if (!cells) breached.set(bot, (cells = new Map()));
    return cells;
};

/** The blocks of the bot's own a walk is digging: read before the dig, when `belongings` still has them. */
const ownDug = new WeakMap<BrickBot, Set<string>>();

export const work: Rule = {
    name: 'work',
    before(bot, act) {
        if (act.kind === 'dig' && act.byWalk && ownOf(bot).has(keyOf(act.block.position))) {
            let cells = ownDug.get(bot);
            if (!cells) ownDug.set(bot, (cells = new Set()));
            cells.add(keyOf(act.block.position));
        }
        return null;
    },
    after(bot, act) {
        if (act.kind !== 'dig') return;
        const p = act.block.position;
        // A block of its own (a walk's step, a wall it put up) is no rock of the site: shut again, the prop a walk took down
        // went back into a farm's stairs and its shaft.
        if (ownDug.get(bot)?.delete(keyOf(p))) return;
        if (!act.byWalk || act.block.boundingBox !== 'block' || underWay.get(bot)?.get(keyOf(p)) === AIR_CELL) return;
        if (!sitesOf(bot).some(site => within(p, site))) return;
        breachesOf(bot).set(keyOf(p), act.block.name);
        console.log(`[work] a walk dug through the site's ${act.block.name} at ${keyOf(p)}: to be shut once the build stands`);
    },
    movements(bot, movements) {
        const breaks = movements.exclusionAreasBreak as unknown as StepCost[];
        const places = movements.exclusionAreasPlace as unknown as StepCost[];
        if (!Array.isArray(breaks) || !Array.isArray(places) || keptWhole.has(movements)) return;
        keptWhole.add(movements);
        const wanted = (block: { position?: Vec3 } | null | undefined) => (block?.position ? underWay.get(bot)?.get(keyOf(block.position)) : undefined);
        breaks.push(block => {
            const want = wanted(block);
            if (want !== undefined && want !== 'air' && (block as { name?: string }).name === want) return NEVER;
            // What the bot built and stands (a farm's circuit, the block of its crusher) is not dug through by a later walk: the
            // walks of a farm's lights and water broke its repeaters, its comparator and the slabs of its window, each part said done.
            // A block of the build under way that is to be dug is dug on purpose, and what a walk put up is the walk's to break.
            const at = block?.position ? keyOf(block.position) : undefined;
            if (at !== undefined && want !== 'air' && ownOf(bot).has(at) && !walkedOn(bot).has(at)) return NEVER;
            const p = block?.position;
            const inSite = p !== undefined && sitesOf(bot).some(site => within(p, site));
            // Not dearer once the build stands: the path-finder drops a move that costs more than 100, and a pocket of the rock one
            // block from a farm's stairs had no way out. What made a walk cut through a farm was its stairs blocked by props.
            return inSite && want !== 'air' && !(at !== undefined && walkedOn(bot).has(at)) ? SITE_ROCK : 0;
        });
        places.push(block => {
            const want = wanted(block);
            return want !== undefined && want !== 'air' ? NEVER : 0;
        });
    },
};

export const CAUTION: readonly Rule[] = [reach, footing, chasm, flood, caveIn, settle, belongings, spawners, enclosure, village, shutBehind, body, kindling, unripe, field, allies, sweep, breeders, displays, hazard, elsewhere, wayBack, carefulWalk, portals, thrift, afloat, icecap, trample, wary, torch, replant, cursed, traps, hush, work, wings];

let enforced = false;

/** Put the rules of caution in force, once, for every bot of this process. */
export function enforceCaution(): void {
    if (enforced) return;
    enforced = true;
    for (const rule of CAUTION) addRule(rule);
}

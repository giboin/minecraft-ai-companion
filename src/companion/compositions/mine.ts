import type { Block } from 'prismarine-block';
import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import * as bricks from '../bricks/index.ts';
import * as skills from '../../agent/library/skills.js';
import { mustCollectManually } from '../../utils/mcdata.js';
import { type Crop, CROPS, leavesOf } from '../crops.ts';
import type { BlockName, ItemName, Stump } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, held, inSight, isExposed, isUnreachable, markUnreachable, movementsForMining, safeToMine, wayBackStep } from './shared.ts';
import { climbDown, SCAFFOLD, scaffoldCarried, towerUp } from './pillar.ts';
import { walk } from './sail.ts';
import { droppedItem } from './gather.ts';

// ---- mine ------------------------------------------------------------------------

const MINE_CANDIDATES = 128;
/**
 * How many blocks are looked over to find those candidates: the nearest ones of a kind as common as
 * dirt are mostly buried under the ground (out of sight, see `inSight`), and the one lying open
 * on the shore was beyond them: exploring (which looks with the same eyes) said it was there, mining said
 * there was none, and the two sent the bot back and forth for nothing.
 */
const MINE_SCANNED = 4096;
/** Steps aside off the ore stood on, before giving up on it. */
const MAX_STEPS_OFF = 2;
/** Steps dug beside a block before it is given up, when each still leaves its hole too deep to climb out of. */
const MAX_STEPS_DOWN = 2;
const MAX_PICKING_ROUNDS = 12;
const MAX_MINE_FAILURES = 5;
/** Extra "distance" given to a block buried in rock, and to each level of height difference. */
const BURIED_PENALTY = 4;
const HEIGHT_PENALTY = 3;

/** A block in the column under the bot is the last resort: breaking it means falling. */
const UNDER_FEET_PENALTY = 60;
/** What a block under water counts for, in blocks of distance: it is dived for, dug slowly and breath held, so one on dry land a little further is taken first. */
const SUBMERGED_PENALTY = 24;

/**
 * A tree with more logs than this is a giant (a jungle or spruce two by two). A dark oak, two by two and nine high with its
 * branches, stays under it. A giant is only begun when no other tree is at hand, and is then felled whole like any other:
 * its two bottom layers cut and the rest left hanging in the air, later walks for wood went up to it for minutes.
 */
const TREE_LOGS = 64;
/** The most logs a giant is followed for: past it, it is a forest grown together, taken a log at a time. */
const GIANT_LOGS = 512;
/** What a log of a giant counts for, in blocks of distance: any other tree in reach comes first. */
const GIANT_PENALTY = 200;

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
    /** How many logs were still standing the last time those that could not be had were tried again. */
    standing?: number;
    /** Every log it had when it was begun: its leaves are those around them. */
    readonly logs: readonly Vec3[];
    /** Where its saplings go back: one cell, or the whole square of a tree that only grows from one. Empty when it cannot be sown back. */
    readonly feet: readonly Vec3[];
}

/**
 * Where a tree is sown back, from its logs: its lowest log that stands on earth, and for a tree
 * that grows from a square of saplings, every log of that bottom layer. Nothing when the square
 * is not whole (a trunk on a ledge): fewer saplings than it takes would never grow.
 */
export function feetOf<P extends { x: number; y: number; z: number }>(logs: readonly P[], sapling: Crop, nameAt: (x: number, y: number, z: number) => string | null): P[] {
    const grounded = logs.filter(log => sapling.ground.includes(nameAt(log.x, log.y - 1, log.z) ?? '')).sort((a, b) => a.y - b.y);
    const lowest = grounded[0];
    if (!lowest) return [];
    if (!sapling.square) return [lowest];
    const layer = grounded.filter(log => log.y === lowest.y);
    return layer.length === sapling.square ** 2 ? layer : [];
}

/** How far up a trunk is looked at before a sapling is put at its foot. */
const CANOPY = 16;

/**
 * The foot of a felled tree, emptied of what the felling left in it: the earth the bot pillared
 * up on to reach the top, which stands right where the trunk did. Left there, no sapling goes
 * back, and whoever sows later would have to dig it from under the bot's own feet.
 */
async function clearFeet(bot: CompanionBot, felled: Felling): Promise<void> {
    for (const foot of felled.feet) {
        if (bot.interrupt_code) return;
        for (let up = 2; up >= 0; up--) {
            const filled = bot.blockAt(foot.offset(0, up, 0));
            if (!filled || filled.boundingBox !== 'block' || filled.name === felled.wood || !SCAFFOLD.includes(filled.name)) continue;
            // From beside it, never from on top.
            const here = bot.entity.position;
            if (Math.floor(here.x) === foot.x && Math.floor(here.z) === foot.z) await walk(bot, { awayFrom: foot, distance: 2 });
            await bricks.breakBlock(bot, { x: foot.x, y: foot.y + up, z: foot.z });
        }
    }
}

/**
 * A sapling at the foot of a tree that is gone, when one of its kind is carried: all four of
 * them, for a tree that grows from a square, or none. Only once nothing of the trunk stands over
 * the spot: under what is left of it a sapling does not see the sky.
 */
async function replant(bot: CompanionBot, felled: Felling): Promise<void> {
    const { feet, sapling, wood } = felled;
    if (feet.length === 0 || held(bot, sapling.seed) < feet.length || bot.interrupt_code) return;
    for (const foot of feet) for (let up = 0; up <= CANOPY; up++) if (bot.blockAt(foot.offset(0, up, 0))?.name === wood) return;
    let sown = 0;
    for (const foot of feet) {
        if (bot.interrupt_code) break;
        const cell = { x: foot.x, y: foot.y, z: foot.z };
        await walk(bot, { cell, within: 3 });
        if ((await bricks.placeBlock(bot, sapling.seed, cell)).ok) sown++;
    }
    if (sown > 0) skills.log(bot, `Planted ${sown} ${sapling.seed} where the tree stood.`);
}

/** How long what a broken block dropped is gone after, before it is left where it fell. */
const DROP_MS = 8_000;

/**
 * Break a block and pick up what it drops. What fell out of reach (into the hole of a buried log,
 * under the rest of the trunk) is left there: the collect plugin would walk at it for ever.
 * `stop` ends it early. True when it was seen through, false when ended or the drop was left.
 */
async function collect(bot: CompanionBot, target: Block, stop: () => boolean = () => false): Promise<boolean> {
    let gone: number | null = null;
    let ended = false;
    const watch = setInterval(() => {
        if (bot.blockAt(target.position)?.name !== target.name) gone ??= Date.now();
        if (stop() || (gone !== null && Date.now() - gone > DROP_MS)) {
            ended = true;
            void bot.collectBlock.cancelTask();
        }
    }, 250);
    try {
        await bot.collectBlock.collect(target);
    } catch (err) {
        if (!ended) throw err;
    } finally {
        clearInterval(watch);
    }
    return !ended;
}

/** How many blocks of scaffolding (pillar.ts) make a climb to the top of a tree. */
const SCAFFOLD_BLOCKS = 8;
/** Higher than this above the feet, a block is not broken from the ground. */
const REACH_UP = 5;

/**
 * Earth to climb with, when there is too little in the bags: what a player grabs at the foot of a
 * tree too tall to fell from the ground. The pillars it makes are taken down by `takeDown`.
 */
async function scaffold(bot: CompanionBot, blocks = SCAFFOLD_BLOCKS): Promise<void> {
    const carried = SCAFFOLD.reduce((sum, item) => sum + held(bot, item), 0);
    if (carried >= blocks || bot.interrupt_code) return;
    skills.log(bot, 'Getting some earth to climb with.');
    await mine(bot, ['dirt', 'grass_block'], 'dirt', blocks - carried);
}

/**
 * The earth the bot pillared up with since `before` is taken down again, from the bottom up and
 * from the ground: nobody leaves a column of dirt beside the tree they felled. What cannot be
 * reached from there stays.
 */
async function takeDown(bot: CompanionBot, before: ReadonlySet<string>): Promise<void> {
    const mine = (x: number, y: number, z: number) => !before.has(`${x},${y},${z}`) && bricks.ownBlocksOf(bot).has(`${x},${y},${z}`) && SCAFFOLD.includes(bot.blockAt(new Vec3Class(x, y, z))?.name ?? '');
    // Standing on top of one: down it block by block, the way one comes down a pillar.
    await climbDown(bot, before);
    // The rest from the ground, the lowest first.
    const put = [...bricks.ownBlocksOf(bot)]
        .map(key => key.split(',').map(Number) as [number, number, number])
        .filter(([x, y, z]) => mine(x, y, z))
        .sort((a, b) => a[1] - b[1]);
    for (const [x, y, z] of put) {
        if (bot.interrupt_code) return;
        const cell = { x, y, z };
        await walk(bot, { cell, within: 3 }, bricks.LIGHT_FOOTED);
        // The walk may have ended on top of the very pillar (it is the nearest spot within reach): down it first, or its foot is
        // broken from above and its top block is left in the air with the bot on it.
        await climbDown(bot, before);
        if (!mine(x, y, z)) continue;
        await bricks.breakBlock(bot, cell);
    }
}

/** How far from the eyes a log is cut from the top of a column. */
const REACH = 4.5;
/** How many blocks a column beside a trunk is raised at a time, before what came within reach is cut. */
const COLUMN_STEP = 3;
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/**
 * The top of a tree out of reach from the ground (a jungle tree cut from the bottom, a giant): what a player does, a column of
 * earth beside the trunk, climbed a few blocks at a time, what comes within reach cut at each stop. The column is taken down
 * with the rest of the scaffolding once the tree is down (`takeDown`).
 */
async function fellFromColumn(bot: CompanionBot, tree: Felling): Promise<void> {
    const left = () => tree.logs.filter(log => bot.blockAt(log)?.name === tree.wood).sort((a, b) => a.y - b.y);
    const lowest = left()[0];
    if (!lowest) return;
    // Beside the lowest log left, on the ground: a cell that is no log, with open air or leaves up to that log.
    let foot: Vec3 | null = null;
    for (const [dx, dz] of AROUND) {
        const side = lowest.offset(dx, 0, dz);
        if (TREE_WOOD.test(bot.blockAt(side)?.name ?? 'log')) continue;
        let y = side.y;
        while (y > side.y - 32 && bot.blockAt(new Vec3Class(side.x, y - 1, side.z))?.boundingBox === 'empty') y--;
        if (bot.blockAt(new Vec3Class(side.x, y - 1, side.z))?.name.endsWith('leaves')) continue;
        foot = new Vec3Class(side.x, y, side.z);
        break;
    }
    if (!foot) return;
    const reached = await walk(bot, { cell: { x: foot.x, y: foot.y, z: foot.z }, within: 0 }, bricks.LIGHT_FOOTED);
    if (!reached.ok) return;
    for (let stops = 0; stops < 16 && !bot.interrupt_code; stops++) {
        const eyes = bot.entity.position.offset(0, 1.62, 0);
        for (const log of left()) {
            if (bot.interrupt_code || log.offset(0.5, 0.5, 0.5).distanceTo(eyes) > REACH) continue;
            await bricks.breakBlock(bot, { x: log.x, y: log.y, z: log.z });
        }
        const rest = left();
        if (rest.length === 0 || scaffoldCarried(bot) === 0) return;
        // Up towards the lowest log left, leaves over the head cleared first: the tower stops under a ceiling.
        const feet = bot.entity.position.floored();
        const rise = Math.max(1, Math.min(COLUMN_STEP, rest[0]!.y - 1 - feet.y));
        for (let up = 2; up <= rise + 1; up++) {
            const above = bot.blockAt(feet.offset(0, up, 0));
            if (!above || (above.boundingBox === 'empty' && above.name !== 'vine')) continue;
            if (!above.name.endsWith('leaves') && above.name !== 'vine') break;
            await bricks.breakBlock(bot, { x: feet.x, y: feet.y + up, z: feet.z });
        }
        if ((await towerUp(bot, rise)) === 0) return;
    }
}

const TREE_WOOD = /_(log|wood|stem|hyphae)$/;

/** The height the feet stand at on the ground under the lowest of these logs: what is solid under it, past leaves and air. */
function groundUnder(bot: CompanionBot, logs: readonly Vec3[]): number {
    const lowest = [...logs].sort((a, b) => a.y - b.y)[0];
    if (!lowest) return 0;
    let y = lowest.y;
    for (; y > lowest.y - 64; y--) {
        const below = bot.blockAt(new Vec3Class(lowest.x, y - 1, lowest.z));
        if (below && below.boundingBox === 'block' && !below.name.endsWith('leaves')) break;
    }
    return y;
}
/** Rounds of picking up what fell from a column (four drops a round). */
const LOGS_PICKED_ROUNDS = 6;

/**
 * Down to the foot of a tree before it is felled: perched on its crown (set down there, or come
 * out of another tree), the bot would have to break what it stands on, which it does not.
 */
async function comeDown(bot: CompanionBot, logs: readonly Vec3[]): Promise<void> {
    const lowest = [...logs].sort((a, b) => a.y - b.y)[0];
    if (!lowest || bot.entity.position.y - lowest.y < 2 || bot.interrupt_code) return;
    await walk(bot, { cell: { x: lowest.x, y: lowest.y, z: lowest.z }, within: 2 });
}

/** The price, to the path-finder, of digging the earth a felled tree is sown back on: past what it ever pays for a step. */
const SOWN_GROUND = 1000;

/** How far around the bot what fell to the ground is gone for. */
const DROP_RANGE = 10;

/**
 * What was wanted and lies on the ground around is picked up. The collect plugin only goes for a
 * drop still within half a block of where its block was: what falls from a height (a sapling out
 * of the leaves) has left by then, and lay there for nobody.
 */
async function gatherDropped(bot: CompanionBot, item: ItemName): Promise<void> {
    let missed = unpicked.get(bot);
    if (!missed) unpicked.set(bot, (missed = new Set()));
    for (let picked = 0; picked < 4 && !bot.interrupt_code; picked++) {
        const here = bot.entity.position;
        const lying = Object.values(bot.entities)
            .filter(entity => !missed.has(entity.id) && entity.position.distanceTo(here) <= DROP_RANGE && droppedItem(entity)?.name === item)
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
        if (!lying) return;
        const walked = await walk(bot, { entity: lying as never, within: 0.5 }, bricks.LIGHT_FOOTED);
        if (!walked.ok) return;
        await new Promise(resolve => setTimeout(resolve, 300));
        // Walked to and still there: it lies where no one can stand (in a block put down over it, at the bottom of a
        // hole), and the walk says it arrived each time. It was gone for again after every leaf and every log, for minutes.
        if (bot.entities[lying.id] !== undefined) missed.add(lying.id);
    }
}

/** The drops each bot walked to and could not pick up, by entity id: not gone for again. */
const unpicked = new WeakMap<CompanionBot, Set<number>>();

/** Leaves this far from a log of a tree, each way, are taken for its own. */
const CROWN = 3;
/** Leaves broken for one sapling before the tree is left: one in twenty gives one. */
const LEAVES_PER_SAPLING = 48;

/** Is this leaf one of the tree whose logs these were? */
export const inCrown = (leaf: { x: number; y: number; z: number }, logs: readonly { x: number; y: number; z: number }[]): boolean =>
    logs.some(log => Math.max(Math.abs(log.x - leaf.x), Math.abs(log.y - leaf.y), Math.abs(log.z - leaf.z)) <= CROWN);

/**
 * The saplings a felled tree is sown back with, when they are not carried: what a player does,
 * its own leaves are broken until they give enough. Only its own: going through the forest for
 * leaves cuts into trees nobody asked for. A tree that gives none is left to whoever was told
 * of it, who knows how to look further.
 */
async function shakeDown(bot: CompanionBot, felled: Felling): Promise<void> {
    const { sapling, feet, logs } = felled;
    const leavesName = leavesOf(sapling);
    const leaves = leavesName === null ? undefined : bot.registry.blocksByName[leavesName]?.id;
    const short = () => held(bot, sapling.seed) < feet.length;
    if (leaves === undefined || feet.length === 0) return;
    // Saplings the felling shook loose already lie about.
    await gatherDropped(bot, sapling.seed);
    const skipped = new Set<string>();
    let failures = 0;
    let climbing = false;
    for (let broken = 0; broken < LEAVES_PER_SAPLING * feet.length && failures < MAX_MINE_FAILURES && short() && !bot.interrupt_code; broken++) {
        const here = bot.entity.position;
        const cost = (leaf: Vec3) => leaf.distanceTo(here) + Math.abs(leaf.y - here.y) * HEIGHT_PENALTY;
        const next = bot
            .findBlocks({ matching: leaves, maxDistance: SCAN_RANGE, count: MINE_CANDIDATES * 2 })
            .filter(leaf => !skipped.has(leaf.toString()) && !isUnreachable(bot, leaf) && inCrown(leaf, logs))
            .sort((a, b) => cost(a) - cost(b))[0];
        const block = next ? bot.blockAt(next) : null;
        if (!block) return;
        // A crown out of reach from the ground: earth to climb with, once.
        if (!climbing && block.position.y - here.y > REACH_UP) {
            climbing = true;
            await scaffold(bot);
        }
        try {
            await collect(bot, block, () => !short());
            await gatherDropped(bot, sapling.seed);
        } catch {
            // Too high or behind something: the next one.
            skipped.add(block.position.toString());
            failures++;
        }
    }
}

/**
 * Break blocks until `count` more of `item` are held. It stops on the inventory, not on a
 * number of blocks: whatever is picked up on the way (digging down to stone) counts.
 * A tree that is begun is finished, even past the count, before another is touched: half a
 * trunk left hanging is of no use to anyone, and its foot is only sown back once it is gone.
 * `felled` is told of each tree as it is begun, by whoever means to sow it back whatever happens
 * to this gesture; the saplings are then looked for in the leaves of the tree before it is left.
 */
export async function mine(bot: CompanionBot, blocks: readonly BlockName[], item: ItemName, count: number, felled?: (stump: Stump) => void): Promise<void> {
    const first = blocks[0];
    if (first !== undefined && mustCollectManually(first)) {
        // Crops, torches and the like need the hand-picking of the original skill. What they give
        // may be a matter of luck (seeds from grass): keep picking until there is enough.
        const before = held(bot, item);
        for (let round = 0; round < MAX_PICKING_ROUNDS && held(bot, item) - before < count && !bot.interrupt_code; round++) {
            if (!(await skills.collectBlock(bot, [...blocks], Math.max(4, count)))) break;
        }
        // Picked one after the other, what fell is not waited for: a flower off tilled earth lies there once the last is picked.
        if (held(bot, item) - before < count) await gatherDropped(bot, item);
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
    // Steps dug beside each block that wanted one: a step that changes nothing is not dug again and again.
    const steps = new Map<string, number>();

    let felling: Felling | null = null;
    // The earth a felled tree is sown back on is not dug on the way to its logs: the path-finder went down into the stump
    // for the next log, and the sapling then had nothing to stand on.
    const sownOn = (at: { x: number; y: number; z: number }) => felling?.feet.some(foot => foot.x === at.x && foot.y - 1 === at.y && foot.z === at.z) ?? false;
    (movements.exclusionAreasBreak as unknown as ((block: Block | null) => number)[]).push(block => (block && sownOn(block.position) ? SOWN_GROUND : 0));
    // Which logs belong to a giant, by the log first looked at: worked out once for each.
    const giants = new Map<string, boolean>();
    const nameAt = (x: number, y: number, z: number) => bot.blockAt(new Vec3Class(x, y, z))?.name ?? null;
    const ofGiant = (block: Block): boolean => {
        if (!CROPS.some(crop => crop.becomes?.includes(block.name))) return false;
        const key = block.position.toString();
        let giant = giants.get(key);
        if (giant === undefined) giants.set(key, (giant = treeFrom(nameAt, block.position) === null));
        return giant;
    };
    // What the bot had put down before this: anything more is this gesture's scaffolding.
    const ownBefore = new Set(bricks.ownBlocksOf(bot));
    while ((held(bot, item) - start < count || felling) && !bot.interrupt_code) {
        const here = bot.entity.position;
        let best: { block: Block; score: number; stepFor?: Vec3 } | undefined;
        let standingOn: Vec3 | undefined;
        if (felling) {
            // The rest of the tree first, from the bottom up.
            const tree: Felling = felling;
            tree.left = tree.left.filter(position => !skipped.has(position.toString()) && bot.blockAt(position)?.name === tree.wood);
            // Out of reach from the ground: not walked for (the path-finder's own towers failed under a jungle tree's top, half a
            // minute a log), but put aside for the column beside the trunk, below. From the ground under the tree: the top of
            // one cut from the bottom hangs in the air.
            const ground = groundUnder(bot, tree.logs);
            for (const position of tree.left) if (position.y - ground > REACH_UP) skipped.add(position.toString());
            tree.left = tree.left.filter(position => !skipped.has(position.toString()));
            const next = [...tree.left].sort((a, b) => a.y - b.y || a.distanceTo(here) - b.distanceTo(here))[0];
            const block = next ? bot.blockAt(next) : null;
            // A log that could not be had while the rest stood (out of reach, or under the feet) is
            // tried again once the rest is down, and again for as long as each round brings one down:
            // a tree is not left with a log hanging.
            const standing = tree.logs.filter(position => skipped.has(position.toString()) && bot.blockAt(position)?.name === tree.wood);
            if (!block && standing.length > 0 && standing.length < (tree.standing ?? Infinity)) {
                tree.standing = standing.length;
                // Out of reach from the ground: earth to climb with, as high as the top asks, and up a column beside the trunk.
                const top = Math.max(...standing.map(position => position.y));
                await scaffold(bot, Math.max(SCAFFOLD_BLOCKS, top - groundUnder(bot, tree.logs) - REACH_UP + 2));
                await fellFromColumn(bot, tree);
                for (const position of standing) skipped.delete(position.toString());
                tree.left = standing;
                continue;
            }
            if (!block) {
                if (felled) await shakeDown(bot, tree);
                // Earth put back under its foot is the ground the sapling goes on, not a pillar.
                await takeDown(bot, new Set([...ownBefore, ...tree.feet.map(foot => `${foot.x},${foot.y - 1},${foot.z}`)]));
                // What was cut from up there fell round the trunk.
                for (let round = 0; round < LOGS_PICKED_ROUNDS && !bot.interrupt_code; round++) await gatherDropped(bot, item);
                await clearFeet(bot, tree);
                await replant(bot, tree);
                felling = null;
                continue;
            }
            // The log under the feet (the bot came up the trunk, or onto a stump): never dug from under oneself, and asked for
            // again and again, twenty times a second, the felling stood there for minutes. A step off it first, as for an ore.
            const under = next && Math.floor(here.x) === next.x && Math.floor(here.z) === next.z && Math.floor(here.y - 0.01) === next.y;
            if (under && steppedOff < MAX_STEPS_OFF) {
                steppedOff++;
                await walk(bot, { awayFrom: next, distance: 2 }, bricks.LIGHT_FOOTED);
                continue;
            }
            if (under) {
                skipped.add(next.toString());
                continue;
            }
            best = { block, score: 0 };
        }
        let considered = 0;
        const own = bricks.ownBlocksOf(bot);
        for (const position of felling ? [] : bot.findBlocks({ matching: ids, maxDistance: SCAN_RANGE, count: MINE_SCANNED })) {
            if (skipped.has(position.toString()) || isUnreachable(bot, position)) continue;
            // What the bot put down is not mined for: the earth to climb a tree with came out of the column it stood on.
            if (own.has(`${position.x},${position.y},${position.z}`)) continue;
            // No boring a shaft towards something far below: what is out of sight is looked for properly.
            if (!inSight(bot, position, here)) continue;
            if (++considered > MINE_CANDIDATES) break;
            if (!safeToMine(bot, position)) continue;
            // Down a vein, the hole would grow too deep to climb out of: a step beside it first, then the block itself.
            const step = wayBackStep(bot, position);
            const stepsDug = steps.get(position.toString()) ?? 0;
            if (step && stepsDug >= MAX_STEPS_DOWN) continue;
            const block = bot.blockAt(step ?? position);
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
                (bot.blockAt(position.offset(0, 1, 0))?.name === 'water' ? SUBMERGED_PENALTY : 0) +
                (underFeet ? UNDER_FEET_PENALTY : 0) +
                (ofGiant(block) ? GIANT_PENALTY : 0);
            if (!best || score < best.score) best = { block, score, stepFor: step ? position : undefined };
        }
        // Standing on the only one: a step aside, and it is in front of the feet instead. Seen from
        // above it counts as found (the tunnel stops for it), so it has to be taken.
        if (!best && standingOn && steppedOff < MAX_STEPS_OFF) {
            steppedOff++;
            await walk(bot, { awayFrom: standingOn, distance: 2 }, bricks.LIGHT_FOOTED);
            continue;
        }
        if (!best) {
            skills.log(bot, `No ${blocks.join('/')} nearby to collect.`);
            break;
        }
        // The first log of a tree: the whole of it is what is being taken from now on.
        const sapling = CROPS.find(crop => crop.becomes?.includes(best.block.name));
        if (!felling && sapling) {
            const logs = treeFrom(nameAt, best.block.position) ?? treeFrom(nameAt, best.block.position, GIANT_LOGS);
            if (logs) {
                const cells = logs.map(log => new Vec3Class(log.x, log.y, log.z));
                const feet = feetOf(cells, sapling, nameAt);
                felling = { wood: best.block.name, sapling, left: cells, logs: cells, feet };
                steppedOff = 0;
                // Told even when it cannot be sown back (no foot on earth): it is a tree felled all the same.
                felled?.({ feet: feet.map(foot => ({ x: foot.x, y: foot.y, z: foot.z })), sapling: sapling.block });
                await comeDown(bot, cells);
                // From the bottom up, whichever log was come across first: the one in sight may be the top.
                continue;
            }
        }
        if (best.stepFor) {
            const wanted = best.stepFor;
            const step = best.block.position;
            steps.set(wanted.toString(), (steps.get(wanted.toString()) ?? 0) + 1);
            console.log(`[mine] step at ${step} first, out of the hole ${wanted} would leave`);
            await walk(bot, { cell: { x: step.x, y: step.y, z: step.z }, within: 3 });
            // Never from on top of it.
            const now = bot.entity.position;
            if (Math.floor(now.x) === step.x && Math.floor(now.z) === step.z && Math.floor(now.y - 0.01) === step.y) await walk(bot, { awayFrom: step, distance: 2 }, bricks.LIGHT_FOOTED);
            const broken = await bricks.breakBlock(bot, { x: step.x, y: step.y, z: step.z });
            if (!broken.ok) {
                skipped.add(wanted.toString());
                if (++failures >= MAX_MINE_FAILURES) break;
            }
            continue;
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
        const stop = (): boolean => {
            if (held(bot, item) - start >= count && !felling) return true;
            if (!harvestable()) toolGone = true;
            return toolGone;
        };
        try {
            await collect(bot, target, stop);
            // Still standing with nothing said (a rule of caution refused it, the dig was given up): not chosen again at once.
            if (!toolGone && !bot.interrupt_code && bot.blockAt(target.position)?.name === target.name) {
                console.log(`[mine] ${target.name} at ${target.position} still there after the dig: set aside`);
                skipped.add(target.position.toString());
                if (++failures >= MAX_MINE_FAILURES) break;
                continue;
            }
            if (!toolGone && (felling || held(bot, item) - start < count)) await gatherDropped(bot, item);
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
        }
    }
    skills.log(bot, `Collected ${held(bot, item) - start} ${item}.`);
}

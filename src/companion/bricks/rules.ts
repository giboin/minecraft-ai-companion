// The rules of caution: what a careful player does not do, and does without being told.
// Each is small, reads the world and nothing else, and is put in force at the one door
// (hands.ts), so it holds for the bricks, the path-finder and everything else alike.
//
// A rule that refuses is only the last line: whoever plans the gesture should know not to
// ask (the builder steps aside before digging where it stands). When it does not, the
// refusal comes back as a failure with the name of the rule, never as a silent retry.
import type { Block } from 'prismarine-block';
import { type Crop, CROPS, cropOfBlock, inAField, stageOf } from '../crops.ts';
import { BREEDERS_KEPT, LIVESTOCK, PEN_BLOCK, PEN_REACH, several } from '../livestock.ts';
import { Vec3 } from 'vec3';
import { FIRE_REACH } from '../fire.ts';
import { type Act, addRule, hasPermit, type Movements, type Rule } from './hands.ts';
import { DARK, lightAround, skyAround } from './light.ts';
import { isYoung, runningWater } from './senses.ts';
import { type CellView, cutsWayBack, MAX_DROP, stepBeside } from './wayback.ts';
import type { BrickBot } from './types.ts';

const UP = new Vec3(0, 1, 0);
const SIDES: readonly Vec3[] = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];

const nameAt = (bot: BrickBot, at: Vec3): string | null => bot.blockAt(at)?.name ?? null;
/** The cell the feet are in. */
const feetOf = (bot: BrickBot): Vec3 => new Vec3(Math.floor(bot.entity.position.x), Math.floor(bot.entity.position.y + 0.01), Math.floor(bot.entity.position.z));
/** The block that carries the bot: the one under the middle of it. Half a block (a slab) counts. */
const groundOf = (bot: BrickBot): Vec3 => new Vec3(Math.floor(bot.entity.position.x), Math.floor(bot.entity.position.y - 0.01), Math.floor(bot.entity.position.z));
const same = (a: Vec3, b: Vec3) => a.x === b.x && a.y === b.y && a.z === b.z;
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

/** Never dig the block one stands on: what is under it is not known, and it may be a cave or lava. */
export const footing: Rule = {
    name: 'footing',
    before(bot, act) {
        const block = dig(act);
        // Digging in to hide is the one case where going straight down is the right thing.
        if (!block || !bot.entity.onGround || hasPermit(bot, BURROW)) return null;
        // On top of a pillar there is no stepping aside, and no unknown under it either: one comes
        // down it block by block. A pillar is a block the bot put down itself, or one with nothing
        // beside it on any side; and what is under it has to be solid, so that the fall is one block.
        const below = bot.blockAt(block.position.offset(0, -1, 0));
        const alone = SIDES.every(way => bot.blockAt(block.position.plus(way))?.boundingBox !== 'block');
        if (below?.boundingBox === 'block' && same(block.position, groundOf(bot)) && (alone || ownOf(bot).has(keyOf(block.position)))) return null;
        return same(block.position, groundOf(bot)) ? `I am standing on that ${block.name}` : null;
    },
    // Told to the path-finder too: going straight down by digging out the block underfoot is
    // the very act refused above, and planning it anyway only brings refusal after refusal.
    // Dropping through what is already open stays allowed.
    movements(bot, movements) {
        // Made-up rules of movement (tests) may have no such move.
        if (keptOnFooting.has(movements) || typeof movements.getMoveDown !== 'function') return;
        keptOnFooting.add(movements);
        const getMoveDown = movements.getMoveDown.bind(movements);
        movements.getMoveDown = (node, neighbors) => {
            // A node is a position as far as the path-finder's own lookups go.
            if (!hasPermit(bot, BURROW) && movements.getBlock(node as unknown as Vec3, 0, -1, 0).physical) return;
            getMoveDown(node, neighbors);
        };
    },
};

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
    if (!swimming && around.includes('water') && block.position.y > feetOf(bot).y) return `there is water behind that ${block.name}, above me`;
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

/** The world as the walk back up reads it: the blocks the bot sees now. */
const cellsOf = (bot: BrickBot): CellView => (x, y, z) => bot.blockAt(new Vec3(x, y, z));

/** Who may dig a way away: one digging in to hide (the hole is meant to be shut), a shape the player asked for (its stairs, if any, are its own). */
const freeToCut = (bot: BrickBot): boolean => hasPermit(bot, BURROW) || hasPermit(bot, CLEARING);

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
        const why = cutsWayBackAt(bot, block);
        return why ? `that ${block.name} is not dug: ${why}` : null;
    },
    movements(bot, movements) {
        if (keptWayBack.has(movements) || typeof movements.getNeighbors !== 'function') return;
        keptWayBack.add(movements);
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
}

export function keepOwnBlocks(bot: BrickBot, store: OwnStore): void {
    const own = ownOf(bot);
    for (const key of store.load()) own.add(key);
    ownStores.set(bot, store);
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
    after(bot, act) {
        // What the bot puts down is its own, to take back later; what it breaks is nobody's any more.
        if (act.kind === 'place') ownOf(bot).add(keyOf(act.against.position.plus(act.face)));
        if (act.kind === 'dig' && !ownOf(bot).delete(keyOf(act.block.position))) return;
        if (act.kind === 'place' || act.kind === 'dig') saveOwn(bot);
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
 * What does not work, or kills, in the other worlds: a bed blows up where there is no night to sleep
 * through (the nether and the end), and water poured in the nether only boils away, bucket wasted.
 */
export const elsewhere: Rule = {
    name: 'elsewhere',
    before(bot, act) {
        const dimension = String(bot.game?.dimension ?? 'overworld').replace(/^minecraft:/, '');
        if (dimension === 'overworld') return null;
        if (act.kind === 'activate' && act.block.name.endsWith('_bed')) return `a bed blows up in ${dimension.replaceAll('_', ' ')}`;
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
    stageOf(crop, { age: ageOf(block), onItsOwnKind: nameAt(bot, block.position.offset(0, -1, 0)) === crop.block, berries: String(block.getProperties?.().berries) === 'true' }) === 'ripe';
/** What a pumpkin or a melon grows from: the fruit is taken, the stem never. */
const STEM = /^(attached_)?(pumpkin|melon)_stem$/;

/** A plant that is not ripe is left to grow: breaking it gives a seed back at best. */
export const unripe: Rule = {
    name: 'unripe',
    before(bot, act) {
        const block = dig(act);
        const crop = block ? cropOfBlock(block.name) : undefined;
        if (!block || hasPermit(bot, CLEARING)) return null;
        if (STEM.test(block.name)) return `that ${block.name} is what the fruit grows from`;
        if (!crop || ripe(bot, crop, block)) return null;
        return crop.ripe === 'stacked' ? `that is the foot of the ${crop.block}, it grows back from it` : `that ${crop.block} is still growing`;
    },
};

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

/** Nothing is put down in a field but what is sown there: a crafting table on tilled earth spoils the row. */
export const field: Rule = {
    name: 'field',
    before(bot, act) {
        if (act.kind !== 'place') return null;
        const held = bot.heldItem?.name;
        const target = act.against.position.plus(act.face);
        const ground = nameAt(bot, target.offset(0, -1, 0));
        if (held !== undefined && fieldWater(bot, target)) return `that water keeps a field moist, no place for ${held}`;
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
    },
};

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

/** How far water keeps tilled earth moist, across. */
const WATER_REACH = 4;

/**
 * Water with tilled earth within its reach: what keeps a field moist. Not only the earth right
 * beside it, which may not be tilled yet while the rest of the field is.
 */
const fieldWater = (bot: BrickBot, at: Vec3): boolean => {
    const memory = fieldMemoryOf(bot);
    const key = `${at.x},${at.y},${at.z}`;
    const known = memory.cells.get(key);
    if (known !== undefined) return known;
    let field = false;
    if (nameAt(bot, at) === 'water') {
        for (let dx = -WATER_REACH; dx <= WATER_REACH && !field; dx++) {
            for (let dz = -WATER_REACH; dz <= WATER_REACH && !field; dz++) field = nameAt(bot, at.offset(dx, 0, dz)) === 'farmland';
        }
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
const fieldMemories = new WeakMap<BrickBot, { at: number; cells: Map<string, boolean> }>();
function fieldMemoryOf(bot: BrickBot): { at: number; cells: Map<string, boolean> } {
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
        const overWater = (at: Vec3) => fieldWater(bot, at) || fieldWater(bot, at.offset(0, -1, 0));
        const keepOff = (block: { position?: Vec3 } | null | undefined) =>
            !block?.position ? 0 : overWater(block.position) ? NEVER : nameAt(bot, block.position.offset(0, -1, 0)) === 'farmland' ? FIELD_DETOUR : 0;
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

export { MAX_DROP };
const AVOIDED = ['magma_block', 'cactus', 'sweet_berry_bush', 'campfire', 'soul_campfire', 'powder_snow', 'wither_rose', 'fire', 'soul_fire'];

/** Walk like someone who minds the fall: no long drop, no leap of faith into water, no jump over a gap, nothing that burns or stings underfoot. */
export const carefulWalk: Rule = {
    name: 'careful walk',
    movements(bot, movements) {
        movements.maxDropDown = Math.min(movements.maxDropDown, MAX_DROP);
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
        const lavaBy = (at: Vec3) => [0, 1].some(dy => SIDES.some(side => nameAt(bot, at.offset(0, dy, 0).plus(side)) === 'lava')) || nameAt(bot, at.offset(0, -1, 0)) === 'lava';
        const steps = stepCosts(movements);
        if (Array.isArray(steps)) steps.push(block => (block?.position && lavaBy(block.position) ? NEVER : 0));
        const places = movements.exclusionAreasPlace as unknown as StepCost[];
        if (Array.isArray(places)) places.push(block => (block?.position && nameAt(bot, block.position) === 'lava' ? NEVER : 0));
        const getNeighbors = movements.getNeighbors.bind(movements);
        const open = (x: number, y: number, z: number) => !movements.getBlock(new Vec3(x, y, z), 0, 0, 0).physical;
        const overDrop = (x: number, y: number, z: number) => {
            for (let depth = 1; depth <= MAX_DROP + 1; depth++) if (!open(x, y - depth, z)) return false;
            return true;
        };
        movements.getNeighbors = node => {
            const moves = getNeighbors(node);
            return moves.filter(move => {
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
 * in the nether for want of light), underground only (no sky light), on the floor at the feet, when that spot is free and has something to stand on.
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
        await bot.placeBlock(floor, UP);
        // Hand back what was held: whoever was digging goes on digging with it.
        if (before && before.name !== 'torch') await bot.equip(before, 'hand');
    },
};

/** The rules of caution, in the order they are asked. */
export const CAUTION: readonly Rule[] = [reach, footing, flood, caveIn, belongings, enclosure, shutBehind, body, kindling, unripe, field, allies, breeders, hazard, elsewhere, wayBack, carefulWalk, thrift, afloat, trample, wary, torch, replant];

let enforced = false;

/** Put the rules of caution in force, once, for every bot of this process. */
export function enforceCaution(): void {
    if (enforced) return;
    enforced = true;
    for (const rule of CAUTION) addRule(rule);
}

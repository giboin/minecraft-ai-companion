// One operator per kind of action. An operator knows four things about its actions:
// which ones would help with an unmet condition, what each needs before it can run,
// what it costs, and what it is expected to change. The planner knows nothing else.
// Giving the bot a new capability means adding an operator here.
import { cropSeenAs, kindOf } from '../crops.ts';
import { habitatOf, inHabitat, scarceKind, whyBeyond } from '../scarce.ts';
import { menaceOf } from '../threats.ts';
import { BOTTLES_PER_BREW, BREWING_FUEL, BREWING_STAND } from '../potions.ts';
import { own } from '../types.ts';
import { OPPOSITE, placements, STEPS } from '../bricks/orientation.ts';
import { ENCHANTING, WATCHERS, MOUNTS, MOUTHFULS_PER_PET, PETS, END_ARRIVAL, END_PORTAL, END_VOID, acrossVoid, FLIGHT, FISHING_ROD, rocketsFor, winged, indexOf, shelvesFor, soldBearing, sturdyTools, topOffer, RAID_OMEN, TRIAL } from './knowledge.ts';
import {
    type Action,
    AIR,
    type Atom,
    cellAt,
    type Condition,
    count,
    dist,
    enchantedHeld,
    type EntityUse,
    has,
    held,
    herdCount,
    herdKey,
    key,
    levelOf,
    neighbours,
    hungerTarget,
    pointsAt,
    type Knowledge,
    type Pos,
    type State,
    threatsWithin,
} from './model.ts';

export interface Needs {
    /** Must hold when the action starts; left untouched by it. */
    readonly requires: readonly Condition[];
    /** Items the action uses up. */
    readonly consumes: Readonly<Record<string, number>>;
}

export interface Operator<A extends Action> {
    /** Actions of this kind that would bring the unmet condition closer. */
    propose(need: Atom, s: State, know: Knowledge): A[];
    needs(action: A, s: State, know: Knowledge): Needs;
    /** Relative effort and risk, used to choose between ways of reaching the same thing. */
    cost(action: A, s: State, know: Knowledge): number;
    /** Expected effect, applied to a simulated state while planning. */
    apply(action: A, s: State, know: Knowledge): void;
    /** Two actions done as one (mine 1 log + mine 2 logs), null when they cannot be. */
    merge?(a: A, b: A): A | null;
}

type Of<K extends Action['op']> = Extract<Action, { op: K }>;

/**
 * Is this kind of thing looked for by walking around? What is scarce is not, unless a long
 * search was agreed to, and never when it lies where the bot cannot go. What grows is not
 * either: it is harvested where it was sown, when it is ripe; only what also grows wild is, and
 * not while some of it is growing right here: then there is nothing to do but let it grow.
 */
function soughtOnFoot(kind: string, s: State, know: Knowledge): boolean {
    // A portal room lies deep under a stronghold: the seed says where (delve), no walk about comes upon it.
    if (kind === END_PORTAL.frame) return false;
    // Trial chambers lie deep underground, hidden: a walk on the surface never comes upon one (the seed's locate goes there).
    if (kind === TRIAL.spawner) return false;
    // The blocks of a world made of few: a creature (an enderman, an elytra in its frame) is no block of its ground.
    if (know.mobs[kind] === undefined && !foundIn(s.dimension, kind)) return false;
    const rare = scarceKind(kind);
    if (rare) return (s.far === true || inHabitat(rare, s.visible)) && whyBeyond(rare, s.dimension) === undefined;
    const crop = cropSeenAs(kind);
    return crop === undefined || (crop.wild && s.visible[kindOf(crop, 'growing')] === undefined);
}

const NOTHING: Needs = { requires: [], consumes: {} };
/** Mobs to keep away from rather than fight. */
const AVOIDED = new Set(['creeper']);
const FIGHT_RANGE = 8;
const TORCHES_FOR_A_GALLERY = 4;
const FILLERS = ['dirt', 'cobblestone'];
/** Blocks that only exist where someone left them, or in another dimension. A hay bale is the village's: taken when in sight. */
export const LEFT_BY_SOMEONE: ReadonlySet<string> = new Set(['cobblestone', 'cobbled_deepslate', 'blackstone', 'obsidian', 'carved_pumpkin', 'hay_block']);
/** Of those, what lies about naturally in another world: blackstone is the ground of the basalt deltas, and of the bastions. */
const NATIVE_TO: Readonly<Record<string, string>> = { blackstone: 'the_nether', dragon_head: 'the_end' };
/**
 * A mob's head is put down by a player: it drops from a creature a charged creeper blows up, and the only one the world lays
 * out is the dragon's, on the ships of the End. Walked about for, a zombie's head was looked for until the bot gave up.
 */
const HEAD = /_(head|skull)$/;
/**
 * A world that is made of a few blocks only: walking about it finds nothing else. The End is end stone, the obsidian of
 * its pillars and the chorus that grows on the outer islands, with the purpur of the cities; no tree, no ore.
 */
const ONLY_BLOCKS_OF: Readonly<Record<string, ReadonlySet<string>>> = {
    the_end: new Set(['end_stone', 'obsidian', 'chorus_plant', 'chorus_flower', 'purpur_block', 'purpur_pillar', 'end_rod']),
};
/** False for a block that walking about this world never finds: no tree in the End. */
export const foundIn = (dimension: string, kind: string): boolean => ONLY_BLOCKS_OF[dimension]?.has(kind) ?? true;
const leftBySomeone = (kind: string, s: State): boolean => (LEFT_BY_SOMEONE.has(kind) || HEAD.test(kind)) && NATIVE_TO[kind] !== s.dimension;
/** The anvil the bot puts down: one worn down by use is still an anvil, found by the gesture. */
export const ANVIL = 'anvil';
/** The station that takes enchantments off, and what `with` of a `combined` names to send an item there. */
export const GRINDSTONE = 'grindstone';
/** The station that upgrades an item with an addition and a template. */
export const SMITHING_TABLE = 'smithing_table';
export const STATIONS: ReadonlySet<string> = new Set(['crafting_table', 'furnace', ENCHANTING.table, ANVIL, GRINDSTONE, BREWING_STAND, SMITHING_TABLE]);
const PROVISIONS = 3;
/** Pearls carried out beyond the End's void: one to go through a gateway, one to come back. */
const PEARLS_THERE_AND_BACK = 2;
/** Eyes of ender carried beyond the frame's twelve when the stronghold is located by throwing them. */
const EYES_TO_SPARE = 1;
const SPARE_STICKS = 2;
const LOGS_PER_TRIP = 4;
/** What sowing a tree back is worth, in the cost of taking it: a walk of some twelve blocks. */
const SOWN_BACK = 0.75;
const isLog = (block: string): boolean => /^(?!stripped_).*_(log|stem)$/.test(block);

/**
 * What work with a tool asks for: the tool, and the makings of the next one. Tools wear out,
 * often deep down where there is no wood: with two sticks and a crafting table in the bags
 * (rock for the head is all around) a broken pickaxe is replaced on the spot, and the bot
 * goes back up for wood while it still has one to dig its way out. Only for a tool whose head
 * is that rock: sticks do not make an iron pickaxe deep down, and a trip up for wood with the
 * diamonds in sight is a trip for nothing.
 */
function toolKit(s: State, tools: readonly string[], know: Knowledge): Condition[] {
    if (tools.length === 0) return [];
    const kit: Condition[] = held(s, tools) === 0 ? [has(tools, 1)] : [];
    // One carried that is not remade from rock (iron, diamond) outlasts the work: nobody carries the makings of a stone one beside it.
    if (tools.some(tool => count(s, tool) > 0 && !remadeFromRock(tool, know))) return kit;
    // Where there is no rock nor wood (the End), there is no remaking one either: nothing to carry for it.
    if (ROCK.some(rock => foundIn(s.dimension, rock)) && tools.some(tool => remadeFromRock(tool, know))) kit.push(has(['stick'], SPARE_STICKS), has(['crafting_table'], 1));
    return kit;
}

const STONE_PICKAXE = 'stone_pickaxe';

/** True when a recipe of the item can be made from what is carried, at a table carried or standing near when it needs one. */
function madeFromWhatIsCarried(item: string, s: State, know: Knowledge): boolean {
    return (indexOf(know).recipes.get(item) ?? []).some(i => {
        const recipe = know.recipes[i]!;
        if (recipe.table && count(s, 'crafting_table') === 0 && !s.stations.includes('crafting_table')) return false;
        return Object.entries(recipe.ingredients).every(([ingredient, n]) => count(s, ingredient) >= n);
    });
}

/** The rock dug through on the way down: what a new tool head can be made of anywhere underground. */
const ROCK: readonly string[] = ['stone', 'deepslate'];
const rockMade = new WeakMap<Knowledge, Map<string, boolean>>();

/** True when a recipe of the tool asks for nothing but sticks and what the rock gives. */
function remadeFromRock(tool: string, know: Knowledge): boolean {
    let known = rockMade.get(know);
    if (!known) rockMade.set(know, (known = new Map()));
    let answer = known.get(tool);
    if (answer === undefined) {
        const index = indexOf(know);
        const fromRock = (item: string) => (index.drops.get(item) ?? []).some(drop => ROCK.includes(drop.block));
        answer = (index.recipes.get(tool) ?? []).some(i => Object.keys(know.recipes[i]!.ingredients).every(item => item === 'stick' || fromRock(item)));
        known.set(tool, answer);
    }
    return answer;
}

const add = (s: State, item: string, n: number): void => {
    const total = count(s, item) + n;
    if (total === 0) delete s.inventory[item];
    else s.inventory[item] = total;
};
const bump = (s: State, entry: string, n: number): void => {
    s.ledger[entry] = (s.ledger[entry] ?? 0) + n;
};
const round = (p: Pos): Pos => ({ x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) });
const missing = (need: Extract<Atom, { kind: 'has' }>, s: State): number => need.count - held(s, need.items);


/** A free cell to step into right next to the bot, undefined when it is walled in. */
const LIQUIDS: ReadonlySet<string> = new Set(['water', 'lava']);

function freeNeighbour(s: State, avoid: Pos): Pos | undefined {
    const sides = [
        { x: 1, z: 0 },
        { x: -1, z: 0 },
        { x: 0, z: 1 },
        { x: 0, z: -1 },
    ].map(d => ({ x: s.at.x + d.x, y: s.at.y, z: s.at.z + d.z }));
    const roomAt = (p: Pos) => key(p) !== key(avoid) && cellAt(s, p) === AIR && cellAt(s, { ...p, y: p.y + 1 }) === AIR;
    // Something to stand on: not a hole, and not water, which would close over the bot's head.
    const ground = (p: Pos) => {
        const under = cellAt(s, { ...p, y: p.y - 1 });
        return under !== AIR && !LIQUIDS.has(under);
    };
    // Level with the bot, else one step up: down a hole it has to fill, the sides are the ground around.
    return sides.find(p => ground(p) && roomAt(p)) ?? sides.map(p => ({ ...p, y: p.y + 1 })).find(p => ground(p) && roomAt(p));
}

const craft: Operator<Of<'craft'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        return need.items.flatMap(item =>
            (indexOf(know).recipes.get(item) ?? []).flatMap(recipe => {
                // A recipe that takes what it makes is a copy (a smithing template, with diamonds): it adds one to one carried,
                // and is no way to the first.
                const kept = know.recipes[recipe]!.ingredients[item] ?? 0;
                if (kept > 0 && count(s, item) < kept) return [];
                return [{ op: 'craft' as const, recipe, times: Math.ceil(gap / (know.recipes[recipe]!.count - kept)) }];
            }),
        );
    },
    needs(action, s, know) {
        const recipe = know.recipes[action.recipe]!;
        const consumes: Record<string, number> = {};
        for (const [item, n] of Object.entries(recipe.ingredients)) consumes[item] = n * action.times;
        // The table is put down once and stays there for the crafts that follow.
        return { requires: recipe.table ? [{ kind: 'station', block: 'crafting_table' }] : [], consumes };
    },
    cost: () => 1,
    apply(action, s, know) {
        const recipe = know.recipes[action.recipe]!;
        for (const [item, n] of Object.entries(recipe.ingredients)) add(s, item, -n * action.times);
        add(s, recipe.item, recipe.count * action.times);
    },
    merge: (a, b) => (a.recipe === b.recipe ? { ...a, times: a.times + b.times } : null),
};

const mine: Operator<Of<'mine'>> = {
    propose(need, s, know) {
        // Experience comes out of the ores that give it: as many of them as the points missing are worth.
        if (need.kind === 'level') {
            const gap = pointsAt(need.min) - (s.xp ?? 0);
            // A rare ore (emerald, high in the mountains) is mined for levels when it is in sight, never looked for.
            const common = (block: string) => (s.visible[block] ?? 0) > 0 || scarceKind(block.replace(/^deepslate_/, '')) === undefined;
            return Object.entries(know.experience)
                .filter(([block]) => common(block))
                .map(([block, { item, points }]) => ({ op: 'mine' as const, block, item, count: Math.max(1, Math.ceil(gap / points)) }));
        }
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        // Wood out of sight is a trip (often from deep down, for sticks and torches): a few logs
        // come back from it, not the one asked for, or the next stick means the same trip again.
        const count = (block: string): number => (isLog(block) && s.visible[block] === undefined ? Math.max(gap, LOGS_PER_TRIP) : gap);
        return need.items.flatMap(item =>
            (indexOf(know).drops.get(item) ?? []).map(drop => ({ op: 'mine' as const, block: drop.block, item, count: count(drop.block) })),
        );
    },
    needs(action, s, know) {
        const tools = indexOf(know).tools.get(action.block) ?? [];
        // The tool first, then the search: nobody goes down to the diamonds before having the pickaxe for them.
        // Any tool able to harvest the block will do: the planner takes the one that is easiest to get.
        const requires: Condition[] = [...toolKit(s, tools, know), { kind: 'sees', what: [action.block] }];
        // What is made more of from one of its own (moss, with bone meal) is made plenty of before it is taken: the last one
        // taken, there is nothing left to make more from.
        if (know.uses.some(entry => entry.spreads !== undefined && entry.reveals === action.block && entry.on !== 'any' && entry.on.includes(action.block))) {
            requires.push({ kind: 'plenty', what: action.block, count: action.count });
        }
        return { requires, consumes: {} };
    },
    // Among blocks in sight, the nearer one wins: stone next door rather than deepslate fifty levels down.
    // And a tree that will be sown back, its saplings being carried, is worth a few steps more than
    // one that leaves a gap: in a mixed forest the wood taken is the one of the saplings found.
    cost(action, s, know) {
        const back = know.sownBack[action.block];
        const sown = back !== undefined && count(s, back.seed) >= back.count;
        return 1 + Math.min((s.visible[action.block] ?? 0) / 16, 4.5) + action.count * 0.02 - (sown ? SOWN_BACK : 0);
    },
    apply(action, s, know) {
        add(s, action.item, action.count);
        const worth = know.experience[action.block];
        if (worth) s.xp = (s.xp ?? 0) + worth.points * action.count;
    },
    merge: (a, b) => (a.block === b.block && a.item === b.item ? { ...a, count: a.count + b.count } : null),
};

/**
 * Fuels worth weighing: what is carried, coal and charcoal, and the wood in sight.
 * With no wood around every log costs the same trip, so one stands for all.
 */
const fuelLists = new WeakMap<Knowledge, [string, number][]>();

function fuelChoices(s: State, know: Knowledge): [string, number][] {
    let fuels = fuelLists.get(know);
    if (!fuels) fuelLists.set(know, (fuels = Object.entries(know.fuels)));
    const chosen = fuels.filter(([fuel]) => count(s, fuel) > 0 || fuel === 'coal' || fuel === 'charcoal' || s.visible[fuel] !== undefined);
    if (!chosen.some(([fuel]) => fuel.endsWith('_log'))) {
        const anyLog = fuels.find(([fuel]) => fuel.endsWith('_log'));
        if (anyLog) chosen.push(anyLog);
    }
    return chosen;
}

const smelt: Operator<Of<'smelt'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        return need.items.flatMap(output =>
            (know.smelting[output] ?? []).flatMap(input =>
                fuelChoices(s, know).map(([fuel, smelts]) => ({
                    op: 'smelt' as const,
                    output,
                    input,
                    count: gap,
                    fuel,
                    fuelCount: Math.ceil(gap / smelts),
                })),
            ),
        );
    },
    needs(action, s) {
        const consumes: Record<string, number> = { [action.input]: action.count };
        consumes[action.fuel] = (consumes[action.fuel] ?? 0) + action.fuelCount;
        return { requires: [{ kind: 'station', block: 'furnace' }], consumes };
    },
    cost: () => 3,
    apply(action, s) {
        add(s, action.input, -action.count);
        add(s, action.fuel, -action.fuelCount);
        add(s, action.output, action.count);
    },
    merge: (a, b) =>
        a.input === b.input && a.output === b.output && a.fuel === b.fuel
            ? { ...a, count: a.count + b.count, fuelCount: a.fuelCount + b.fuelCount }
            : null,
};

/** The best weapon carried (null for bare hands), then every better one that could be made first. */
function weaponChoices(s: State, know: Knowledge): (string | null)[] {
    const carried = Object.keys(know.weapons)
        .filter(weapon => count(s, weapon) > 0)
        .sort((a, b) => know.weapons[b]! - know.weapons[a]!)[0];
    const damage = carried === undefined ? 1 : know.weapons[carried]!;
    const better = Object.keys(know.weapons)
        .filter(weapon => count(s, weapon) === 0 && know.weapons[weapon]! > damage)
        .sort((a, b) => know.weapons[a]! - know.weapons[b]!);
    // The next two steps up are enough to weigh: nobody forges a diamond sword to kill a sheep.
    return [null, ...better.slice(0, 2)];
}

const hunt: Operator<Of<'hunt'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        return need.items.flatMap(item =>
            (indexOf(know).hunted.get(item) ?? []).flatMap(mob =>
                weaponChoices(s, know).map(weapon => ({ op: 'hunt' as const, mob, item, count: gap, weapon })),
            ),
        );
    },
    needs(action) {
        const requires: Condition[] = [{ kind: 'sees', what: [action.mob] }];
        if (action.weapon !== null) requires.push(has([action.weapon], 1));
        return { requires, consumes: {} };
    },
    // A fight is paid in blows: a weapon is worth making when there are several animals to kill.
    cost(action, s, know) {
        const mob = know.mobs[action.mob]!;
        const carried = Math.max(1, ...Object.keys(know.weapons).map(weapon => (count(s, weapon) > 0 ? know.weapons[weapon]! : 1)));
        const damage = action.weapon === null ? carried : know.weapons[action.weapon]!;
        const kills = Math.ceil(action.count / (mob.drops[action.item] ?? 1));
        return 1 + kills * Math.ceil(mob.health / damage) * 0.25;
    },
    apply(action, s) {
        add(s, action.item, action.count);
    },
    merge: (a, b) => (a.mob === b.mob && a.item === b.item && a.weapon === b.weapon ? { ...a, count: a.count + b.count } : null),
};

/**
 * What is carried into a creature's lair (threats.ts), as conditions on what the bot holds. A provision is made up to its
 * count when less than half of it is carried, as a player tops up before leaving home: a few arrows shot on the way to
 * the stronghold sent the bot back up from its portal for flint and a chicken, and it never found the chicken.
 */
export function provisionsOf(mob: string, know: Knowledge, s?: State): Condition[] {
    return (menaceOf(mob).provisions ?? []).flatMap(({ items, count: n }) => {
        const kinds = items === 'food' ? know.meals : items;
        return s && held(s, kinds) * 2 >= n ? [] : [has(kinds, n)];
    });
}

/**
 * Creatures tamed (knowledge.ts, MOUNTS), counted in the ledger: climbed on where one is seen, then fitted out with what it is
 * ridden with. The saddle is made first, so that the creature is ridden as soon as it is tame; a chest only when asked. A pet
 * (PETS) is fed where it is seen: what it eats is gathered first. What is left of it is not counted on afterwards (how much
 * goes is luck).
 */
const tame: Operator<Of<'tame'>> = {
    propose(need, s) {
        if (need.kind !== 'tamed' || (!MOUNTS[need.mob] && !PETS[need.mob])) return [];
        return [{ op: 'tame' as const, key: need.key, mob: need.mob, count: need.count - (s.ledger[need.key] ?? 0), ...(need.chest ? { chest: true as const } : {}) }];
    },
    needs(action) {
        const pet = PETS[action.mob];
        // A pet is fed: what it eats, enough for the bad luck of one mouthful in three.
        if (pet) {
            const mouthfuls = action.count * MOUTHFULS_PER_PET;
            return { requires: [has(pet.food, mouthfuls), { kind: 'sees', what: [action.mob] }], consumes: {} };
        }
        const facts = MOUNTS[action.mob]!;
        const requires: Condition[] = [];
        if (facts.saddle) requires.push(has(['saddle'], action.count));
        if (action.chest && facts.chest) requires.push(has(['chest'], action.count));
        requires.push({ kind: 'sees', what: [action.mob] });
        return { requires, consumes: { ...(facts.saddle ? { saddle: action.count } : {}), ...(action.chest && facts.chest ? { chest: action.count } : {}) } };
    },
    cost: action => 2 + action.count * 2,
    apply(action, s) {
        bump(s, action.key, action.count);
    },
};

/** From this weight on (threats.ts), a creature is a boss: it is fought with a blade that hits for this much at least (iron). */
const BOSS_WEIGHT = 10;
const BOSS_BLADE = 6;
const bladeCarried = (s: State, know: Knowledge): number => Math.max(1, ...Object.keys(know.weapons).map(weapon => (count(s, weapon) > 0 ? know.weapons[weapon]! : 1)));

/**
 * A creature killed for the kill itself, counted in the ledger. It is fought where it is seen; one that only lives in a world
 * of its own (the dragon, in the End) is fought once there, where it always is: no looking about for it.
 */
const slay: Operator<Of<'slay'>> = {
    propose(need, s, know) {
        if (need.kind !== 'slain') return [];
        const gap = need.count - (s.ledger[need.key] ?? 0);
        // A creature of that weight (the dragon, the wither) is not taken on with less than a good blade: one is made first,
        // unless the player said to go as the bot is.
        const boss = menaceOf(need.mob).weight >= BOSS_WEIGHT && !need.asIs;
        // As it is: with the blade it carries (null is the best of what is carried), nothing made first.
        const choices = need.asIs ? [null] : weaponChoices(s, know).filter(weapon => !boss || (weapon === null ? bladeCarried(s, know) : know.weapons[weapon]!) >= BOSS_BLADE);
        return choices.map(weapon => ({ op: 'slay' as const, key: need.key, mob: need.mob, count: gap, weapon, ...(need.asIs ? { asIs: true } : {}), ...(need.risky ? { risky: true } : {}) }));
    },
    needs(action, s, know) {
        const { lair } = menaceOf(action.mob);
        const requires: Condition[] = [];
        // What is carried into the lair is gathered before the way there: asked first, it is fetched while still at home.
        if (lair && s.dimension !== lair && !action.asIs) requires.push(...provisionsOf(action.mob, know, s));
        // The blade too: a lair may have no tree nor ore to make one of (the End).
        if (action.weapon !== null) requires.push(has([action.weapon], 1));
        requires.push(lair ? { kind: 'in', dimension: lair } : { kind: 'sees', what: [action.mob] });
        return { requires, consumes: {} };
    },
    // Paid in blows, as a hunt is: a better weapon is worth making for what takes many of them.
    cost(action, s, know) {
        const damage = action.weapon === null ? bladeCarried(s, know) : know.weapons[action.weapon]!;
        return 1 + (action.count * menaceOf(action.mob).weight * 20) / damage * 0.25;
    },
    apply(action, s) {
        bump(s, action.key, action.count);
    },
};

const explore: Operator<Of<'explore'>> = {
    propose(need, s, know) {
        // Ore is not found by walking around: that is the prospector's job.
        // Nor are blocks that only exist where someone left them: nobody goes looking for loose cobblestone.
        if (need.kind === 'sees') {
            const walkable = need.what.some(kind => know.underground[kind] === undefined && !leftBySomeone(kind, s) && soughtOnFoot(kind, s, know));
            return walkable ? [{ op: 'explore', what: need.what, key: null }] : [];
        }
        if (need.kind === 'explored') return [{ op: 'explore', what: [], key: need.key }];
        return [];
    },
    // What lives beyond the End's void is gone to through a gateway, a pearl thrown in, and come back from the same way; out there,
    // from island to island over gaps of void, bridged.
    needs: (action, s) =>
        s.dimension === END_PORTAL.to && habitatOf(action.what, s.dimension)?.beyondVoid && Math.hypot(s.at.x, s.at.z) < END_VOID.island
            ? { requires: [has([END_VOID.pearl], PEARLS_THERE_AND_BACK), has(END_VOID.bridge.blocks, END_VOID.bridge.count)], consumes: {} }
            : NOTHING,
    cost: () => 6,
    apply(action, s) {
        s.assumed.push(...action.what);
        if (action.key !== null) bump(s, action.key, 1);
    },
};

const prospect: Operator<Of<'prospect'>> = {
    propose(need, s, know) {
        if (need.kind !== 'sees') return [];
        // Digging down is for what lies in the world the bot is in: stone and the ores in the overworld, ancient debris in the nether
        // (the nether is all one rock, and the rest of its ores lie in its walls, in sight of whoever walks about).
        const ore = need.what.find(kind => know.underground[kind] !== undefined && (scarceKind(kind)?.world ?? 'overworld') === s.dimension);
        return ore === undefined ? [] : [{ op: 'prospect', what: need.what, level: know.underground[ore]! }];
    },
    // A gallery is lit as it is dug. Torches are made first when coal is at hand; going back up
    // for them is not worth it, so without coal the bot digs with what it has.
    needs(action, s, know) {
        const requires: Condition[] = [];
        // Digging through rock takes a pickaxe, and one that lasts. Reaching the first stone takes
        // none: there is only earth above it.
        // A stone pickaxe for the rock (the digging spares the better ones, see breakBlockAt): an
        // iron one wears out in a single descent to the diamonds, and costs a trip for ore.
        const sturdy = action.what.includes('stone') ? [] : sturdyTools(indexOf(know).tools.get('stone') ?? []);
        // The nether has no rock to make a stone pickaxe of: one that is carried, or one of the others, is what serves.
        // One is only made for it when its stone and sticks are in the bags: carrying a better one, a player does not go
        // up for wood to spare it (the bot did, from deep under ground with a diamond pickaxe, and died on the way).
        const carried = sturdy.filter(tool => count(s, tool) > 0);
        const stoneAtHand = count(s, STONE_PICKAXE) > 0 || carried.length === 0 || madeFromWhatIsCarried(STONE_PICKAXE, s, know);
        const tools = s.dimension !== 'overworld' ? sturdy.filter(tool => !remadeFromRock(tool, know)) : sturdy.includes(STONE_PICKAXE) && stoneAtHand ? [STONE_PICKAXE] : carried.length > 0 ? carried : sturdy;
        requires.push(...toolKit(s, tools, know));
        // Nothing to eat down there either: a few meals go along.
        if (tools.length > 0) requires.push(has(know.meals, PROVISIONS));
        // Not in the nether: no monster spawns there for want of light, and a torch asks for wood, which that world has none of.
        if (s.dimension === 'overworld' && count(s, 'torch') < TORCHES_FOR_A_GALLERY && count(s, 'coal') + count(s, 'charcoal') > 0) requires.push(has(['torch'], TORCHES_FOR_A_GALLERY));
        return { requires, consumes: {} };
    },
    // The deeper it lies, the longer the way down: stone under the grass rather than deepslate.
    cost: (action, s) => 4 + Math.max(0, s.at.y - action.level) / 16,
    apply(action, s) {
        s.assumed.push(...action.what);
    },
};

const place: Operator<Of<'place'>> = {
    propose(need, s, know) {
        // Nothing to rest a block on, and no neighbour to come: shore it up from below, down to the ground.
        // A block whose state asks for a side (stairs upside down, a log lying along x) is shored up on that side,
        // in a cell the build leaves alone when there is one.
        if (need.kind === 'support' && s.lastResort) {
            const spots = (need.against ?? [{ ...need.cell, y: need.cell.y - 1 }]).filter(p => cellAt(s, p) === AIR);
            // Best a cell that rests on something already: a block over the cell would want shoring up itself.
            const rests = (p: Pos) => neighbours(p).some(n => cellAt(s, n) !== AIR && !know.passable.has(cellAt(s, n)));
            const free = (p: Pos) => s.wanted[key(p)] === undefined;
            const spot = spots.find(p => free(p) && rests(p)) ?? spots.find(rests) ?? spots.find(free) ?? spots[0];
            return spot ? FILLERS.map(block => ({ op: 'place' as const, block, at: spot, scaffold: true as const })) : [];
        }
        // Lighting a spot is putting a torch down where one stands.
        if (need.kind === 'lit') return [{ op: 'place', block: 'torch', at: s.at }];
        if (need.kind !== 'block' || need.blocks.includes(cellAt(s, need.at))) return [];
        // Some blocks come about otherwise than by being put down: a portal is lit, earth is tilled.
        return need.blocks.filter(block => block !== AIR && !isMadeByUse(block, know)).map(block => ({ op: 'place' as const, block, at: need.at }));
    },
    needs(action, s, know) {
        const requires: Condition[] = [];
        // Whatever is in the way goes first. What is only put down in water (kelp) goes into water.
        // A liquid gives way to what is put into it, as in the game.
        const room = know.submerged.includes(action.block) ? 'water' : AIR;
        const now = cellAt(s, action.at);
        if (now !== room && !(room === AIR && LIQUIDS.has(now))) requires.push({ kind: 'block', at: action.at, blocks: [room] });
        // A block needs something to rest against. Nothing provides it: a cell in mid-air waits
        // for its neighbours to be built, and is reported when it never gets one.
        // A state set by the face clicked narrows it to the neighbours behind those faces.
        const shape = s.shapes?.[key(action.at)];
        const ways = shape ? placements(action.block, shape) : [];
        const against = ways.map(way => ({ x: action.at.x - STEPS[way.side].x, y: action.at.y - STEPS[way.side].y, z: action.at.z - STEPS[way.side].z }));
        // A block with a wall form of its own (a skull, a banner, a sign) stands on the floor only when put down on the block under it:
        // against a side it comes out on the wall (a wither's second skull went against the first, and the build wanted another).
        // Not a torch: one with no hold named is meant for a wall when there is one (build.ts).
        const walled = action.block !== 'torch' && Object.entries(know.placedWith).some(([block, item]) => item === action.block && block !== action.block && block.includes('_wall_'));
        const under = { ...action.at, y: action.at.y - 1 };
        if (walled && !shape) requires.push({ kind: 'support', cell: action.at, against: [under] });
        else requires.push({ kind: 'support', cell: action.at, ...(ways.length > 0 && ways.length < 6 ? { against } : {}) });
        // Never wall oneself in: step out of a cell before filling it. A torch can go at one's feet,
        // but not a seed: sowing under one's own feet takes a jump, and landing on tilled earth tramples it.
        if (!know.passable.has(action.block) || know.growsOn[action.block] !== undefined) requires.push({ kind: 'off', cell: action.at });
        // What grows needs its ground: wheat goes on farmland.
        const ground = know.growsOn[action.block];
        if (ground) requires.push({ kind: 'block', at: { ...action.at, y: action.at.y - 1 }, blocks: ground });
        // What only holds out of the light is not put down in it.
        if (know.dim[action.block]) requires.push({ kind: 'dim', at: action.at });
        // What hangs on a side needs its hold first: the neighbour that is one already, or is going to be.
        const hold = know.hangsOn[action.block];
        if (hold) {
            const sides = neighbours(action.at).filter(p => p.y === action.at.y);
            const side = sides.find(p => hold.includes(cellAt(s, p))) ?? sides.find(p => (s.wanted[key(p)] ?? []).some(block => hold.includes(block))) ?? sides[0];
            if (side) requires.push({ kind: 'block', at: side, blocks: hold });
        }
        // What fires when the block before its face changes is put down once that block stands, unless it watches back.
        const watched = WATCHERS.has(action.block) ? shape?.facing : undefined;
        if (watched && watched in STEPS) {
            const step = STEPS[watched as keyof typeof STEPS];
            const before = { x: action.at.x + step.x, y: action.at.y + step.y, z: action.at.z + step.z };
            const there = (s.wanted[key(before)] ?? []).filter(block => block !== AIR);
            const back = there.some(block => WATCHERS.has(block)) && s.shapes?.[key(before)]?.facing === OPPOSITE[watched as keyof typeof OPPOSITE];
            if (there.length > 0 && !back) requires.push({ kind: 'block', at: before, blocks: there });
        }
        // What hangs under a block needs that block over it.
        const ceiling = know.hangsUnder[action.block];
        if (ceiling) requires.push({ kind: 'block', at: { ...action.at, y: action.at.y + 1 }, blocks: ceiling });
        // Some blocks are put down with an item of another name: wheat, with seeds.
        return { requires, consumes: { [know.placedWith[action.block] ?? action.block]: 1 } };
    },
    cost: () => 1,
    apply(action, s, know) {
        // What leaves the bags is what the block is put down with: seeds, not wheat.
        add(s, know.placedWith[action.block] ?? action.block, -1);
        s.cells[key(action.at)] = action.block;
        if (action.block === 'torch') s.light = 14;
    },
};

// A crafting table or a furnace is put down once, serves every craft that follows, and is
// taken back when the bot leaves or needs to be carrying it.
const put: Operator<Of<'put'>> = {
    propose: need => (need.kind === 'station' ? [{ op: 'put', block: need.block }] : []),
    needs: action => ({ requires: [], consumes: { [action.block]: 1 } }),
    cost: () => 1,
    apply(action, s) {
        add(s, action.block, -1);
        s.stations.push(action.block);
        s.placed.push(action.block);
    },
};

const collect: Operator<Of<'collect'>> = {
    propose(need, s) {
        if (need.kind !== 'has') return [];
        return need.items.filter(item => s.placed.includes(item)).map(block => ({ op: 'collect' as const, block }));
    },
    // Only a station that stands there can be taken back: said here, not only when proposing, so
    // that whoever checks a plan step by step (keepCourse) sees it too.
    needs: action => ({ requires: [{ kind: 'station', block: action.block }], consumes: {} }),
    cost: () => 0.5,
    apply(action, s) {
        add(s, action.block, 1);
        s.placed = s.placed.filter(block => block !== action.block);
        s.stations = s.stations.filter(block => block !== action.block);
    },
};

const dig: Operator<Of<'dig'>> = {
    propose: (need, s) => (need.kind === 'block' && need.blocks.includes(AIR) && cellAt(s, need.at) !== AIR ? [{ op: 'dig', at: need.at }] : []),
    needs(action, s, know) {
        const tools = sturdyTools(indexOf(know).tools.get(cellAt(s, action.at)) ?? []);
        const requires = toolKit(s, tools, know);
        // Nothing is dug beside a liquid (it would run in): one the goal fills with something firm is filled first, and so is one
        // a block off, on the level or the one above, whose water would run down into the hole by the cells beside it.
        // A plant standing in water leaves the water when it goes: no hole opened, nothing to fill before.
        const around: Pos[] = [];
        if (know.submerged.includes(cellAt(s, action.at)) || LIQUIDS.has(cellAt(s, action.at))) return { requires, consumes: {} };
        for (let dy = 0; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            if (dx !== 0 || dy !== 0 || dz !== 0) around.push({ x: action.at.x + dx, y: action.at.y + dy, z: action.at.z + dz });
        }
        for (const side of around) {
            const wanted = s.wanted[key(side)];
            const there = cellAt(s, side);
            if (wanted && (LIQUIDS.has(there) || know.submerged.includes(there)) && !wanted.includes(there)) requires.push({ kind: 'block', at: side, blocks: wanted });
        }
        return { requires, consumes: {} };
    },
    cost: () => 1,
    apply(action, s) {
        s.cells[key(action.at)] = AIR;
    },
};

const move: Operator<Of<'move'>> = {
    propose(need, s) {
        if (need.kind === 'near') {
            // A player who is not around cannot be walked to.
            if (need.to !== 'self' && 'player' in need.to && !own(s.players, need.to.player)) return [];
            return [{ op: 'move', to: need.to, within: need.within }];
        }
        if (need.kind === 'off') {
            const free = freeNeighbour(s, need.cell);
            return free ? [{ op: 'move', to: { pos: free }, within: 0 }] : [];
        }
        return [];
    },
    // In the End, a walk from the main island to the outer ones, or back, crosses the void through a gateway: a pearl is thrown in.
    // With wings and the rockets for it, the void is flown over instead (compositions/glide.ts), and the rockets burn.
    needs: (action, s) => {
        if (s.dimension !== END_PORTAL.to || action.to === 'self' || !('pos' in action.to) || !acrossVoid(s.at, action.to.pos)) return NOTHING;
        const away = dist(s.at, action.to.pos);
        return winged(s.inventory, away, 'over_void') ? { requires: [], consumes: { [FLIGHT.fuel]: rocketsFor(away, 'over_void') } } : { requires: [], consumes: { [END_VOID.pearl]: 1 } };
    },
    cost: () => 0.5,
    apply(action, s) {
        if (action.to === 'self') return;
        if ('player' in action.to) {
            const player = own(s.players, action.to.player);
            if (player) s.players[action.to.player] = { ...player, distance: Math.min(player.distance, action.within) };
            return;
        }
        const goal = action.to.pos;
        const d = dist(s.at, goal);
        if (d <= action.within) return;
        if (s.dimension === END_PORTAL.to && acrossVoid(s.at, goal)) {
            if (winged(s.inventory, d, 'over_void')) add(s, FLIGHT.fuel, -rocketsFor(d, 'over_void'));
            else add(s, END_VOID.pearl, -1);
        }
        // Stop one block short of the limit, so that rounding to a cell stays within it.
        const stop = Math.max(0, action.within - 1);
        s.at = round({
            x: goal.x + ((s.at.x - goal.x) / d) * stop,
            y: goal.y + ((s.at.y - goal.y) / d) * stop,
            z: goal.z + ((s.at.z - goal.z) / d) * stop,
        });
    },
};

/** How many blocks of one world a block of each is worth in the other: a block of the nether is eight of the overworld. */
const SCALE: Readonly<Record<string, number>> = { overworld: 1, the_nether: 8 };
/** Close enough to a portal to walk into it. */
const PORTAL_REACH = 3;

const cross: Operator<Of<'cross'>> = {
    // A nether portal links the overworld and the nether, and nothing else: the End is reached through the portal of a
    // stronghold, the one in sight or remembered, else the one the seed puts nearest.
    propose(need, s) {
        if (need.kind !== 'in' || need.dimension === s.dimension) return [];
        if (need.dimension === END_PORTAL.to) {
            const portal = s.dimension === END_PORTAL.from ? (s.endPortal?.at ?? s.stronghold) : null;
            return portal ? [{ op: 'cross', portal, dimension: need.dimension }] : [];
        }
        const [portal] = s.portals;
        if (!portal) return [];
        // The exit portal of the End sends whoever steps in back to the overworld, and nowhere else.
        if (s.dimension === END_PORTAL.to) return need.dimension === END_PORTAL.from ? [{ op: 'cross', portal, dimension: need.dimension }] : [];
        if (SCALE[need.dimension] === undefined || SCALE[s.dimension] === undefined) return [];
        return [{ op: 'cross', portal, dimension: need.dimension }];
    },
    needs: action => {
        // The End portal is stepped into from its frame, a block over it: near the portal itself, a walk stood in a shaft
        // eight blocks over it, as close as it could get without the drop, and the crossing began from there.
        const end = action.dimension === END_PORTAL.to;
        const near: Condition = { kind: 'near', to: { pos: end ? { ...action.portal, y: action.portal.y + 1 } : action.portal }, within: PORTAL_REACH };
        // The End portal is only a way through once every eye is in its frame.
        return { requires: end ? [{ kind: 'open', at: action.portal }, near] : [near], consumes: {} };
    },
    cost: () => 3,
    apply(action, s) {
        if (action.dimension === END_PORTAL.to) {
            s.at = { ...END_ARRIVAL };
            s.endPortal = null;
            s.stronghold = null;
        } else if (s.dimension === END_PORTAL.to) {
            // Back where the bot last set its spawn: nobody knows where from here, the first plan there will.
        } else {
            const scale = (SCALE[s.dimension] ?? 1) / (SCALE[action.dimension] ?? 1);
            s.at = round({ x: s.at.x * scale, y: s.at.y, z: s.at.z * scale });
        }
        s.dimension = action.dimension;
        // The portals known were those of the world left behind.
        s.portals = [];
    },
};

/**
 * A block that is not mined but brought down onto something carried (knowledge `toppled`): the dragon egg onto a torch.
 * One at a time: there is one egg in a world.
 */
const topple: Operator<Of<'topple'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        return need.items.flatMap(item => {
            const onto = know.toppled[item];
            return onto === undefined ? [] : [{ op: 'topple' as const, block: item, onto }];
        });
    },
    needs: action => ({ requires: [has([action.onto], 1), { kind: 'sees', what: [action.block] }], consumes: { [action.onto]: 1 } }),
    cost: () => 2,
    apply(action, s) {
        add(s, action.block, 1);
    },
};

/** The least a raid is fought with: a stone blade. Bare-handed, the village's defense does not even send the bot (engine.ts). */
const RAID_BLADE = 5;

/**
 * Raids on a village, for what their raiders drop (knowledge `raided`): an ominous bottle drunk among villagers starts one, and it
 * is fought wave after wave to its end, where an evoker comes and drops a totem. One bottle a raid.
 */
const raid: Operator<Of<'raid'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        return need.items.flatMap(item => {
            const per = know.raided[item];
            if (per === undefined) return [];
            const raids = Math.max(1, Math.ceil((need.count - count(s, item)) / per));
            return [{ op: 'raid' as const, item, raids }];
        });
    },
    needs(action, s, know) {
        const blades = Object.keys(know.weapons).filter(weapon => know.weapons[weapon]! >= RAID_BLADE);
        // The raid already on is the first of them: its bottle was drunk.
        const bottles = action.raids - (s.raidOn ? 1 : 0);
        const villagers: Condition[] = s.raidOn ? [] : [{ kind: 'sees', what: ['villager'] }];
        return { requires: [...(bottles > 0 ? [has([RAID_OMEN], bottles)] : []), has(blades, 1), ...villagers], consumes: bottles > 0 ? { [RAID_OMEN]: bottles } : ({} as Record<string, number>) };
    },
    // A raid is five waves: long, whatever else a plan could do instead.
    cost: action => 30 * action.raids,
    apply(action, s, know) {
        add(s, action.item, action.raids * (know.raided[action.item] ?? 1));
    },
};

/** The least trial chambers are fought with: a stone blade, as a raid. */
const TRIAL_BLADE = RAID_BLADE;

/**
 * Trial chambers made ominous (knowledge `trialed`): an ominous bottle drunk, their spawners woken and beaten wave after wave for
 * their ominous keys, and the ominous vaults opened with them, one in a dozen or so with a heavy core. Only where the chambers
 * are in sight: they lie hidden underground, and the way there is the seed's (a `locate`). The omen already on (the bot's, or
 * a spawner made ominous by the player's) wants no bottle: a player's omen makes every spawner by them ominous, for both.
 */
const trial: Operator<Of<'trial'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        return need.items.flatMap(item => (know.trialed[item] === undefined ? [] : [{ op: 'trial' as const, item, count: Math.max(1, need.count - count(s, item)) }]));
    },
    needs(_action, s, know) {
        const blades = Object.keys(know.weapons).filter(weapon => know.weapons[weapon]! >= TRIAL_BLADE);
        const omen = s.omen === true;
        return {
            requires: [...(omen ? [] : [has([TRIAL.omen], 1)]), has(blades, 1), { kind: 'sees', what: [TRIAL.spawner] }],
            consumes: omen ? ({} as Record<string, number>) : { [TRIAL.omen]: 1 },
        };
    },
    // Waves after waves, and luck at the vaults: long, whatever else a plan could do instead.
    cost: () => 30,
    apply(action, s) {
        add(s, action.item, action.count);
    },
};

/**
 * Bottles filled in the clouds a creature leaves lying (knowledge `bottled`): the dragon's breath, out of the clouds its fireballs
 * burst into. In its world (the End), a bottle a cloud. Whether the creature still lives is the gesture's to find: the plan only
 * goes there, the bottles carried.
 */
const bottle: Operator<Of<'bottle'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        return need.items.flatMap(item => (know.bottled[item] === undefined ? [] : [{ op: 'bottle' as const, item, count: Math.max(1, need.count - count(s, item)) }]));
    },
    needs(action, _s, know) {
        const cloud = know.bottled[action.item]!;
        return { requires: [has([cloud.with], action.count), { kind: 'in', dimension: cloud.dimension }], consumes: { [cloud.with]: action.count } };
    },
    // Waiting for the creature to leave a cloud: a while, whatever else a plan could do instead.
    cost: () => 10,
    apply(action, s) {
        add(s, action.item, action.count);
    },
};

/**
 * A creature let kill others, what they leave where they fall picked up, and the creature then fought (knowledge `killedBy`): the
 * wither, called up among the animals of the field, for the roses of those it kills. With a blade fit for it, as a kill of it.
 * How many fall to it before it falls is the fight's luck: the plan counts the roses asked for.
 */
const loose: Operator<Of<'loose'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        return need.items.flatMap(item => {
            const by = know.killedBy[item];
            return by === undefined ? [] : [{ op: 'loose' as const, item, count: Math.max(1, need.count - count(s, item)), mob: by.by }];
        });
    },
    needs(action, s, know) {
        const blades = Object.keys(know.weapons).filter(weapon => know.weapons[weapon]! >= BOSS_BLADE);
        const victims = know.killedBy[action.item]?.victims ?? [];
        // Awake already, it is fought where it is, whatever it killed: cut short by a drowned once every cow about was dead, the plan
        // went exploring for cows with the wither at its back.
        const awake = s.visible[action.mob] !== undefined;
        return { requires: [has(blades, 1), ...(awake ? [] : [{ kind: 'sees' as const, what: victims }]), { kind: 'sees', what: [action.mob] }], consumes: {} };
    },
    // A boss fought: long, whatever else a plan could do instead.
    cost: () => 30,
    apply(action, s) {
        add(s, action.item, action.count);
    },
};

/**
 * A creature called up out of blocks put down in its shape (knowledge `summoned`): the wither, built of soul sand and three
 * skulls where it is to be fought. Only ever for a creature the plan has to see, and none is about: a "kill" of it.
 */
const summon: Operator<Of<'summon'>> = {
    propose(need, _s, know) {
        if (need.kind !== 'sees') return [];
        return need.what.filter(mob => know.summoned[mob] !== undefined).map(mob => ({ op: 'summon' as const, mob }));
    },
    needs(action, _s, know) {
        // The cells that take the same blocks are counted together: four soul sand, three skulls.
        const counts = new Map<string, { blocks: readonly string[]; count: number }>();
        for (const cell of know.summoned[action.mob]?.cells ?? []) {
            const key = cell.blocks.join('|');
            counts.set(key, { blocks: cell.blocks, count: (counts.get(key)?.count ?? 0) + 1 });
        }
        const requires = [...counts.values()].map(({ blocks, count: n }) => has(blocks, n));
        return { requires, consumes: {} };
    },
    cost: () => 4,
    apply(action, s, know) {
        for (const cell of know.summoned[action.mob]?.cells ?? []) {
            const block = cell.blocks.find(kind => count(s, kind) > 0);
            if (block !== undefined) add(s, block, -1);
        }
        s.assumed.push(action.mob);
    },
};

/**
 * An eye of ender in each frame of the End portal that has none. A frame not seen yet (the seed only tells where its
 * stronghold is) is counted as lacking every eye: the most it can ask, so that nothing is promised short.
 */
const fill: Operator<Of<'fill'>> = {
    propose(need, s) {
        if (need.kind !== 'open') return [];
        if (s.endPortal && key(s.endPortal.at) === key(need.at)) return s.endPortal.missing > 0 ? [{ op: 'fill', at: need.at, eyes: s.endPortal.missing }] : [];
        if (s.stronghold && key(s.stronghold) === key(need.at)) return [{ op: 'fill', at: need.at, eyes: END_PORTAL.frames }];
        return [];
    },
    needs: (action, s) => ({
        // The frame has to be found first when only its stronghold is known.
        requires: s.endPortal && key(s.endPortal.at) === key(action.at) ? [] : [{ kind: 'sees', what: [END_PORTAL.frame] }],
        consumes: { [END_PORTAL.eye]: action.eyes },
    }),
    cost: action => 1 + action.eyes * 0.1,
    apply(action, s) {
        add(s, END_PORTAL.eye, -action.eyes);
        s.endPortal = { at: action.at, missing: 0 };
    },
};

/**
 * The way to the stronghold the seed tells of, and down into it until its portal room is in sight. The rock between the
 * ground and the stronghold is dug through: a pickaxe that lasts, and a few meals, as for any way down.
 */
const delve: Operator<Of<'delve'>> = {
    propose(need, s) {
        if (need.kind !== 'sees' || !need.what.includes(END_PORTAL.frame) || !s.stronghold) return [];
        return [{ op: 'delve', at: s.stronghold, ...(s.unlocated ? { byEyes: true } : {}) }];
    },
    needs(action, s, know) {
        // Located with eyes: thrown before the frame is filled, and one in five breaks. One to spare beside the frame's twelve
        // (AltoClef takes two): a throw that breaks the last spare is made good once the frame is in sight.
        const eyes = action.byEyes ? [has([END_PORTAL.eye], END_PORTAL.frames + EYES_TO_SPARE)] : [];
        // One way down and no more: no makings of a spare pickaxe, as a gallery dug for ore takes along.
        const tools = sturdyTools(indexOf(know).tools.get('stone') ?? []);
        if (tools.length === 0) return { requires: eyes, consumes: {} };
        return { requires: [...eyes, ...(held(s, tools) === 0 ? [has(tools, 1)] : []), has(know.meals, PROVISIONS)], consumes: {} };
    },
    // The throws are walks of their own: two, and two more from close by.
    cost: (action, s) => 5 + (action.byEyes ? 4 : 0) + dist(s.at, action.at) / 512,
    apply(action, s) {
        s.unlocated = false;
        s.assumed.push(END_PORTAL.frame);
        s.at = action.at;
        s.endPortal = { at: action.at, missing: END_PORTAL.frames };
    },
};

const give: Operator<Of<'give'>> = {
    propose(need, s) {
        if (need.kind !== 'delivered' || need.to === 'chest' || !own(s.players, need.to.player)) return [];
        return [{ op: 'give', key: need.key, player: need.to.player, item: need.item, count: need.count - (s.ledger[need.key] ?? 0) }];
    },
    needs: action => ({ requires: [], consumes: { [action.item]: action.count } }),
    cost: () => 1,
    apply(action, s) {
        add(s, action.item, -action.count);
        bump(s, action.key, action.count);
    },
};

/** Near enough to a container to open it. */
const CONTAINER_REACH = 3;

const store: Operator<Of<'store'>> = {
    propose(need, s) {
        if (need.kind !== 'delivered' || need.to !== 'chest') return [];
        const left = need.count - (s.ledger[need.key] ?? 0);
        // A chest close by is used as it stands; otherwise the nearest one known is walked to.
        if (s.chest) return [{ op: 'store', key: need.key, item: need.item, count: left, at: null }];
        const depot = s.depots[0];
        return depot ? [{ op: 'store', key: need.key, item: need.item, count: left, at: depot }] : [];
    },
    needs: action => ({
        requires: action.at ? [{ kind: 'near', to: { pos: action.at }, within: CONTAINER_REACH }] : [],
        consumes: { [action.item]: action.count },
    }),
    cost: () => 1,
    apply(action, s) {
        add(s, action.item, -action.count);
        bump(s, action.key, action.count);
    },
};

/**
 * Taking what was seen in a chest: cheaper than any way of making or finding the same thing,
 * for it is one walk to a place already known, dearer only with the walk's length.
 */
const take: Operator<Of<'take'>> = {
    propose(need, s) {
        if (need.kind !== 'has') return [];
        const wanted = need.count - held(s, need.items);
        if (wanted <= 0) return [];
        const found: Of<'take'>[] = [];
        for (const stock of s.stocks) {
            for (const item of need.items) {
                const there = stock.items[item] ?? 0;
                if (there > 0) found.push({ op: 'take', item, count: Math.min(wanted, there), at: stock.at });
            }
        }
        return found;
    },
    needs: action => ({ requires: [{ kind: 'near', to: { pos: action.at }, within: CONTAINER_REACH }], consumes: {} }),
    cost: (action, s) => 0.5 + dist(s.at, action.at) / 64,
    apply(action, s) {
        add(s, action.item, action.count);
        // What was taken is no longer there: a second look at the same chest finds less.
        const stock = s.stocks.find(found => found.at.x === action.at.x && found.at.y === action.at.y && found.at.z === action.at.z);
        if (stock) stock.items[action.item] = Math.max(0, (stock.items[action.item] ?? 0) - action.count);
    },
    merge: (a, b) => (a.item === b.item && a.at.x === b.at.x && a.at.y === b.at.y && a.at.z === b.at.z ? { ...a, count: a.count + b.count } : null),
};

/**
 * Picking up what lies on the ground: a flower that fell when its foot was broken, the drops of a block mined and left. A
 * player walks over it before going for more; cheapest of all, it is right there.
 */
const gather: Operator<Of<'gather'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const wanted = need.count - held(s, need.items);
        if (wanted <= 0) return [];
        // What lies where the creature still in sight kills (the wither's roses) is picked up after its fight, by the fight: picked up
        // on its own between two of its steps, the task was done with the wither at full health, and the bot ran from it to its death.
        const killerAwake = (item: string) => {
            const by = know.killedBy[item]?.by;
            return by !== undefined && s.visible[by] !== undefined;
        };
        return need.items.flatMap(item => ((s.lying?.[item] ?? 0) > 0 && !killerAwake(item) ? [{ op: 'gather' as const, item, count: Math.min(wanted, s.lying![item]!) }] : []));
    },
    needs: () => NOTHING,
    cost: () => 0.3,
    apply(action, s) {
        add(s, action.item, action.count);
        s.lying = { ...s.lying, [action.item]: Math.max(0, (s.lying?.[action.item] ?? 0) - action.count) };
    },
    merge: (a, b) => (a.item === b.item ? { ...a, count: a.count + b.count } : null),
};

// ---- bricks 4, 7 and 9: using what is in hand ------------------------------------
// One operator per brick, whatever the item: what a hoe, a bucket or flint and steel does is
// a line of the knowledge table.

/** The nearest cell on the same level, within reach, that the goal wants holding `near.block`; null when there is none. */
function keeperOf(at: Pos, near: { readonly block: string; readonly within: number }, s: State): Pos | null {
    let best: Pos | null = null;
    let bestDistance = Infinity;
    for (const [cell, blocks] of Object.entries(s.wanted)) {
        if (!blocks.includes(near.block)) continue;
        const [x = 0, y = 0, z = 0] = cell.split(',').map(Number);
        const distance = Math.max(Math.abs(x - at.x), Math.abs(z - at.z));
        if (y !== at.y || distance > near.within || distance >= bestDistance) continue;
        best = { x, y, z };
        bestDistance = distance;
    }
    return best;
}

/** How far a liquid poured runs on level ground. */
const LIQUID_RUN = 8;

/**
 * What has to be done before a liquid is poured into a cell. Poured from a bucket held over it, nothing may cover the cell. What
 * the goal puts under it goes first (kelp on the bottom of a pond, before the water over it). And nothing is dug beside a liquid,
 * while what is dug beside it afterwards fills with it: every cell the goal changes within the run of the liquid, on its level
 * and the one above, is past its digging first. On its level, a cell holds what is wanted there or what a use turns into it
 * (earth, for tilled earth), or is left open when what is wanted there stands in the liquid anyway (the rest of a pond); above
 * it, open will do (the plants' level of a field dug into snow: from beside a hole one block wide the bucket sees nothing of it).
 */
/** For each goal and level: how far each cell of a sheet of water is from the cells it is poured into. */
const sheets = new WeakMap<object, Map<string, ReadonlyMap<string, number>>>();

/**
 * The two cells a cell of water `at` fills from by itself, two sources beside it: none when it has to be poured. Only from
 * cells of the same sheet nearer to where it is poured than it, which keeps it from waiting on a cell that waits on it.
 */
function fedBy(at: Pos, s: State, know: Knowledge): Pos[] {
    const wet = (p: Pos) => (s.wanted[key(p)] ?? []).some(block => LIQUIDS.has(block) || know.submerged.includes(block));
    // What keeps a source under it: water, or the ground (not air, the water would fall).
    const firm = (p: Pos) => {
        const wanted = s.wanted[key(p)];
        return wanted ? !wanted.includes(AIR) && !wet(p) : cellAt(s, p) !== AIR && !LIQUIDS.has(cellAt(s, p));
    };
    if (!wet(at)) return [];
    const kind = wet({ ...at, y: at.y - 1 }) ? 'wet' : firm({ ...at, y: at.y - 1 }) ? 'firm' : null;
    if (kind === null) return [];
    // A cell already poured is still part of the sheet, its floor no longer looked at (the water standing there says it
    // holds): left out, the distances shifted after each pour. Only the sheet's own: water running over the floor beside is not.
    const sheet = sheetAround(at, s, p => (wet(p) && (kind === 'wet' ? wet({ ...p, y: p.y - 1 }) : firm({ ...p, y: p.y - 1 }))) || (kind === 'firm' && cellAt(s, p) === 'water' && (s.wanted[key(p)]?.includes('water') ?? false)), kind);
    const here = sheet.get(key(at));
    if (here === undefined) return [];
    const nearer = neighbours(at).filter(p => p.y === at.y && (sheet.get(key(p)) ?? Infinity) < here);
    return nearer.length >= 2 ? nearer.sort((a, b) => key(a).localeCompare(key(b))).slice(0, 2) : [];
}

/**
 * The pours of a plan, the one that makes water come by itself first: next to a source already there with a cell between
 * them that the two feed, else one of such a pair. Poured first at a lone cell (the source of a channel) and at the end of
 * a row, the bot had no water that comes back to fill its bucket at, and went off to the surface for more.
 */
export function pairsFirst(actions: readonly Action[], s: State, know: Knowledge): readonly Action[] {
    const pours = actions.filter((action): action is Of<'use'> => action.op === 'use' && action.at !== null && know.uses[action.use]?.change?.cell === 'above' && (know.uses[action.use]?.change?.into.includes('water') ?? false));
    if (pours.length < 2 || pours[0] !== actions[0]) return actions;
    const worth = (pour: Of<'use'>): number => {
        let best = 0;
        for (const fed of neighbours(pour.at!).filter(p => p.y === pour.at!.y && fillsOnFloor(p, s))) {
            const feeders = fedBy(fed, s, know);
            if (!feeders.some(feeder => key(feeder) === key(pour.at!))) continue;
            best = Math.max(best, feeders.some(feeder => key(feeder) !== key(pour.at!) && cellAt(s, feeder) === 'water') ? 2 : 1);
        }
        return best;
    };
    const chosen = pours.reduce((best, pour) => (worth(pour) > worth(best) ? pour : best), pours[0]!);
    return chosen === actions[0] ? actions : [chosen, ...actions.filter(action => action !== chosen)];
}

/**
 * A cell that only wants water, open, over a floor that is neither air nor water: one of a sheet poured on firm ground, whose
 * cells between two sources come by themselves. A pond's surface over its kelp is left to `fedBy`'s order alone.
 */
function fillsOnFloor(at: Pos, s: State): boolean {
    const wanted = s.wanted[key(at)];
    if (wanted?.length !== 1 || wanted[0] !== 'water' || cellAt(s, at) !== AIR) return false;
    const under = { ...at, y: at.y - 1 };
    return s.wanted[key(under)] === undefined && cellAt(s, under) !== AIR && !LIQUIDS.has(cellAt(s, under));
}

/** Water that comes by itself around a cell just filled: each neighbour of the sheet whose two feeders are water now, and so on. */
function fillBeside(at: Pos, s: State, know: Knowledge): void {
    for (const queue = [at]; queue.length > 0; ) {
        const cell = queue.shift()!;
        for (const side of neighbours(cell).filter(p => p.y === cell.y)) {
            if (!fillsOnFloor(side, s)) continue;
            const feeders = fedBy(side, s, know);
            if (feeders.length < 2 || !feeders.every(feeder => cellAt(s, feeder) === 'water')) continue;
            s.cells[key(side)] = 'water';
            queue.push(side);
        }
    }
}

/**
 * How far each cell of the sheet of `at` is from the cells poured into. Over water (the surface of a pond) the only faces
 * to pour against are the rims, and only those near a corner are in sight from another rim: the corners are poured and the
 * rest is reckoned from them. Over firm ground (the bottom of a pond) every cell has its floor to pour against: the cells
 * of one diagonal are poured, every other cell has two beside it one step nearer that diagonal, and fills by itself.
 */
function sheetAround(at: Pos, s: State, inSheet: (p: Pos) => boolean, kind: 'wet' | 'firm'): ReadonlyMap<string, number> {
    let levels = sheets.get(s.wanted);
    if (!levels) sheets.set(s.wanted, (levels = new Map()));
    const found = levels.get(`${kind}:${key(at)}`);
    if (found) return found;
    const cells: Pos[] = [];
    const seen = new Set([key(at)]);
    for (const queue = [at]; queue.length > 0 && cells.length < MAX_SHEET; ) {
        const cell = queue.shift()!;
        cells.push(cell);
        for (const side of neighbours(cell).filter(p => p.y === at.y)) {
            if (seen.has(key(side)) || !inSheet(side)) continue;
            seen.add(key(side));
            queue.push(side);
        }
    }
    const distance = new Map<string, number>();
    if (kind === 'firm') {
        // One diagonal is poured, and each cell with two beside it already full fills one step later. Where that leaves
        // cells (a row one block wide, which a diagonal crosses once), every other one of them is poured, and the rest fill
        // between: a row of nine sources asked nine buckets, and the bot went off to the surface for more.
        const x0 = Math.min(...cells.map(cell => cell.x));
        const z0 = Math.min(...cells.map(cell => cell.z));
        const parity = (cell: Pos) => (((cell.x + cell.z - x0 - z0) % 2) + 2) % 2;
        for (const cell of cells) if (cell.x - x0 === cell.z - z0) distance.set(key(cell), 0);
        for (let step = 1; distance.size < cells.length; step++) {
            const full = (cell: Pos) => neighbours(cell).filter(p => p.y === at.y && (distance.get(key(p)) ?? step) < step).length;
            const fed = cells.filter(cell => !distance.has(key(cell)) && full(cell) >= 2);
            const left = cells.filter(cell => !distance.has(key(cell)));
            const poured = fed.length > 0 ? fed : left.filter(cell => parity(cell) === 0).length > 0 ? left.filter(cell => parity(cell) === 0) : left.slice(0, 1);
            for (const cell of poured) distance.set(key(cell), step);
        }
    } else {
        // Its corners: a cell with two neighbours in the sheet at most, not in a line (where a channel goes on).
        const queue: Pos[] = [];
        for (const cell of cells) {
            const sides = neighbours(cell).filter(p => p.y === at.y && seen.has(key(p)));
            const straight = sides.length === 2 && (sides[0]!.x === sides[1]!.x || sides[0]!.z === sides[1]!.z);
            if (sides.length <= 2 && !straight) {
                distance.set(key(cell), 0);
                queue.push(cell);
            }
        }
        while (queue.length > 0) {
            const cell = queue.shift()!;
            for (const side of neighbours(cell).filter(p => p.y === at.y && seen.has(key(p)))) {
                if (distance.has(key(side))) continue;
                distance.set(key(side), distance.get(key(cell))! + 1);
                queue.push(side);
            }
        }
    }
    for (const cell of cells) levels.set(`${kind}:${key(cell)}`, distance);
    return distance;
}

/** The most cells of a sheet of water worked out. */
const MAX_SHEET = 1024;

function beforePouring(at: Pos, s: State, know: Knowledge): Condition[] {
    const requires: Condition[] = [];
    const over = { x: at.x, y: at.y + 1, z: at.z };
    if (cellAt(s, over) !== AIR && s.wanted[key(over)] === undefined) requires.push({ kind: 'block', at: over, blocks: [AIR] });
    const below = { x: at.x, y: at.y - 1, z: at.z };
    const under = s.wanted[key(below)];
    if (under && !under.includes(cellAt(s, below))) requires.push({ kind: 'block', at: below, blocks: under });
    // Most of the surface of a pond has nothing to pour it against that the bot can see: under it is a plant standing in
    // water, and the one side that is firm is the rim, whose inner face is out of sight from the rim and out of reach from
    // across. It fills by itself, as the game makes a source of what has two beside it, and so does the bottom: the bot
    // pours a few cells and the rest follows from them (`fedBy`), as a player fills a pond, without a trip to the river for each.
    for (const side of fedBy(at, s, know)) {
        const wanted = s.wanted[key(side)]!;
        if (!wanted.includes(cellAt(s, side))) requires.push({ kind: 'block', at: side, blocks: wanted });
    }
    for (const [cell, wanted] of Object.entries(s.wanted)) {
        const [x = 0, y = 0, z = 0] = cell.split(',').map(Number);
        if ((y !== at.y && y !== at.y + 1) || (x === at.x && y === at.y && z === at.z) || Math.max(Math.abs(x - at.x), Math.abs(z - at.z)) > LIQUID_RUN) continue;
        const now = s.cells[cell] ?? AIR;
        if (wanted.includes(now)) continue;
        const open = y > at.y || wanted.some(block => LIQUIDS.has(block) || know.submerged.includes(block));
        const worked = know.uses.flatMap(other => (other.change?.cell === 'itself' && other.on !== 'any' && other.change.into.some(block => wanted.includes(block)) ? other.on : []));
        const ready = [...wanted, ...worked, ...(open ? [AIR] : [])];
        if (!ready.includes(now)) requires.push({ kind: 'block', at: { x, y, z }, blocks: ready });
    }
    return requires;
}

const use: Operator<Of<'use'>> = {
    propose(need, s, know) {
        const found: Of<'use'>[] = [];
        know.uses.forEach((entry, index) => {
            // A cell that must hold what this use makes.
            if (need.kind === 'block' && entry.change && !need.blocks.includes(cellAt(s, need.at)) && entry.change.into.some(block => need.blocks.includes(block))) {
                // Water with two feeders comes from pouring them, not itself: poured too, it was dug out again in the plan.
                const feeders = entry.change.cell === 'above' && fillsOnFloor(need.at, s) ? fedBy(need.at, s, know) : [];
                const dry = feeders.filter(feeder => cellAt(s, feeder) !== 'water');
                if (feeders.length >= 2 && dry.length > 0) for (const feeder of dry) found.push({ op: 'use', use: index, at: feeder });
                else found.push({ op: 'use', use: index, at: need.at });
            }
            // An item it gives, or a kind of block it brings about, from the nearest block of the right kind.
            const gives = need.kind === 'has' && need.items.some(item => (entry.gives[item] ?? 0) > 0);
            const reveals = need.kind === 'sees' && entry.reveals !== null && need.what.includes(entry.reveals);
            // More of a kind, from one of its own (moss spreading).
            const spreads = need.kind === 'plenty' && entry.spreads !== undefined && entry.reveals === need.what;
            // What only works in some biomes is not tried elsewhere.
            const here = entry.biomes === undefined || (s.biome !== undefined && s.biome !== null && entry.biomes.includes(s.biome));
            if (!entry.change && here && (gives || reveals || spreads)) found.push({ op: 'use', use: index, at: null });
        });
        return found;
    },
    needs(action, s, know) {
        const entry = know.uses[action.use]!;
        const requires: Condition[] = [];
        // The item is needed in hand, unless it is used up, in which case it is counted with what the use takes.
        const usedUp = entry.tools.some(tool => (entry.takes[tool] ?? 0) > 0);
        if (!usedUp && held(s, entry.tools) === 0) requires.push(has(entry.tools, 1));
        if (action.at === null) {
            if (entry.on !== 'any') requires.push({ kind: 'sees', what: entry.on });
        } else if (entry.change?.cell === 'itself') {
            // Only the right ground can be worked: anything else there is replaced first.
            if (entry.on !== 'any' && !entry.on.includes(cellAt(s, action.at))) requires.push({ kind: 'block', at: action.at, blocks: entry.on });
            // Worked from above: whatever solid stands on it goes first.
            const top = { x: action.at.x, y: action.at.y + 1, z: action.at.z };
            if (entry.open && cellAt(s, top) !== AIR && !(know.placedWith[cellAt(s, top)] !== undefined)) requires.push({ kind: 'block', at: top, blocks: [AIR] });
            // What it makes would not last without the block the goal puts close by: that block first.
            // With none planned, it only lasts once something is put on it: what goes there is in the
            // bags before the work starts, so that it goes down right after.
            const keeper = entry.lastsNear ? keeperOf(action.at, entry.lastsNear, s) : null;
            if (keeper) requires.push({ kind: 'block', at: keeper, blocks: [entry.lastsNear!.block] });
            else if (entry.lastsNear) {
                const sown = (s.wanted[key(top)] ?? []).flatMap(block => (know.placedWith[block] ? [know.placedWith[block]] : []));
                if (sown.length > 0 && held(s, sown) === 0) requires.push(has(sown, 1));
            }
        } else if (cellAt(s, action.at) !== AIR) {
            requires.push({ kind: 'block', at: action.at, blocks: [AIR] });
        }
        if (action.at !== null && entry.change?.cell === 'above' && entry.change.into.some(block => LIQUIDS.has(block))) requires.push(...beforePouring(action.at, s, know));
        return { requires, consumes: entry.takes };
    },
    cost: action => (action.at === null ? 2 : 1),
    apply(action, s, know) {
        const entry = know.uses[action.use]!;
        for (const [item, n] of Object.entries(entry.takes)) add(s, item, -n);
        for (const [item, n] of Object.entries(entry.gives)) add(s, item, n);
        if (action.at !== null && entry.change) s.cells[key(action.at)] = entry.change.into[0]!;
        // The cells beside a source just poured that now have their two (`fedBy`) fill by themselves, as the game makes them.
        if (action.at !== null && entry.change?.cell === 'above' && entry.change.into.includes('water')) fillBeside(action.at, s, know);
        if (entry.reveals !== null) s.assumed.push(entry.reveals);
        if (entry.reveals !== null && entry.spreads !== undefined) s.many = { ...s.many, [entry.reveals]: (s.many?.[entry.reveals] ?? 0) + entry.spreads };
    },
};

/** How many times a use is made for `count` of `item`: an offer may give several at once (six loaves for an emerald). */
const usesFor = (entry: EntityUse, item: string, count: number) => Math.ceil(count / (entry.barter ? (entry.gives[item] ?? 1) : Math.max(1, entry.gives[item] ?? 1)));
/** What a toss of a barter adds to the cost: a stack of ingots thrown one by one, each looked at by a piglin for six seconds. */
const BARTER_TOSS_COST = 0.1;

/** The ledger's entry for what a villager asked for one trade, when it was more than the bags held: the plan pays that much. */
export const tradeAsked = (use: number) => `trade:${use}:asked`;

/** What one trade takes: the usual price, or what the villager asked when the bags fell short of it. */
function priceOf(use: number, s: State, know: Knowledge): Record<string, number> {
    const entry = know.entityUses[use]!;
    const asked = s.ledger[tradeAsked(use)];
    const paid = Object.keys(entry.takes)[0];
    return asked === undefined || paid === undefined ? { ...entry.takes } : { ...entry.takes, [paid]: Math.max(asked, entry.takes[paid] ?? 0) };
}

const useOnEntity: Operator<Of<'useOnEntity'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        const bearing = need.bearing ?? [];
        return know.entityUses.flatMap((entry, index) =>
            // A trade no villager in sight would make (see the engine's work) is not proposed again in this task. An offer
            // whose enchantment is the villager's is only for enchantments named.
            s.unsold?.includes(index) || (entry.inSight && s.visible[entry.on] === undefined) || (entry.bearing === true) !== bearing.length > 0
                ? []
                : need.items.filter(item => (entry.gives[item] ?? 0) > 0).map(item => ({ op: 'useOnEntity' as const, use: index, item, count: gap, ...(bearing.length > 0 ? { bearing } : {}) })),
        );
    },
    needs(action, s, know) {
        const entry = know.entityUses[action.use]!;
        // As for a block: an item used up is counted with what the use takes, not asked for in hand.
        const usedUp = entry.tools.some(tool => (entry.takes[tool] ?? 0) > 0);
        const requires: Condition[] = !usedUp && held(s, entry.tools) === 0 ? [has(entry.tools, 1)] : [];
        // What is worn is put on between two steps (armor.ts): carried is enough.
        if (entry.wears) requires.push(has(entry.wears, 1));
        requires.push({ kind: 'sees', what: [entry.on] });
        const times = usesFor(entry, action.item, action.count);
        return { requires, consumes: Object.fromEntries(Object.entries(priceOf(action.use, s, know)).map(([item, n]) => [item, n * times])) };
    },
    // Buying spends emeralds the player may have been keeping: what the bags make at once (bread from the wheat carried) comes first.
    // A barter is paid in tosses too: a stack of gold for a few pearls is worth it when the gold is there, not for gravel.
    cost: (action, _s, know) => {
        const entry = know.entityUses[action.use];
        return (entry?.inSight ? 4 : 1.5) + (entry?.barter ? usesFor(entry, action.item, action.count) * BARTER_TOSS_COST : 0);
    },
    apply(action, s, know) {
        const entry = know.entityUses[action.use]!;
        const times = usesFor(entry, action.item, action.count);
        for (const [item, n] of Object.entries(priceOf(action.use, s, know))) add(s, item, -n * times);
        delete s.ledger[tradeAsked(action.use)];
        // A draw gives what was asked on average, no more: the rest of what is thrown back is not counted on.
        add(s, action.item, entry.barter ? action.count : times * (entry.gives[action.item] ?? 1));
    },
    merge: (a, b) => (a.use === b.use && a.item === b.item ? { ...a, count: a.count + b.count } : null),
};

/**
 * What one catch adds to the cost: a bite comes after five to thirty seconds, about what three animals of a hunt take. A
 * cod is a cheap catch when there is nothing to hunt; a name tag, one catch in a hundred and twenty, is worth it only when
 * nothing else gives one.
 */
const CATCH_COST = 0.3;
const catchesFor = (know: Knowledge, item: string, count: number) => Math.ceil(count / (know.caught[item]?.perCatch ?? 1));

const fish: Operator<Of<'fish'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        return need.items.filter(item => know.caught[item] !== undefined).map(item => ({ op: 'fish' as const, item, count: gap }));
    },
    // The rod wears one point a catch out of sixty-four: one carried is enough, the next is made once it breaks.
    needs: () => ({ requires: [has([FISHING_ROD], 1), { kind: 'sees', what: ['water'] }], consumes: {} }),
    cost: (action, _s, know) => 1 + catchesFor(know, action.item, action.count) * CATCH_COST,
    apply(action, s) {
        // What else bites is not counted on: what was asked is.
        add(s, action.item, action.count);
    },
    merge: (a, b) => (a.item === b.item ? { ...a, count: a.count + b.count } : null),
};

/**
 * What a point of hunger eaten past a full bar costs, against one meal taken from the bags: a steak eaten one short of full
 * throws six points away, where an apple fills it. AltoClef weighs the waste twice the hunger left (`FoodChain.java`); here a
 * meal is the unit, and four points wasted make one more meal.
 */
const WASTED_HUNGER = 0.25;

const consume: Operator<Of<'consume'>> = {
    propose(need, s, know) {
        if (need.kind !== 'fed') return [];
        const gap = hungerTarget(need.min, s) - s.food;
        return Object.entries(know.foods).map(([item, value]) => ({ op: 'consume' as const, item, times: Math.ceil(gap / value) }));
    },
    needs: action => ({ requires: [], consumes: { [action.item]: action.times } }),
    cost: (action, s, know) => action.times + WASTED_HUNGER * Math.max(0, s.food + (know.foods[action.item] ?? 0) * action.times - 20),
    apply(action, s, know) {
        add(s, action.item, -action.times);
        s.food = Math.min(20, s.food + (know.foods[action.item] ?? 0) * action.times);
    },
};

/** The blocks that come from using an item, not from being put down. */
const madeByUse = new WeakMap<Knowledge, Set<string>>();
export function isMadeByUse(block: string, know: Knowledge): boolean {
    let made = madeByUse.get(know);
    if (!made) madeByUse.set(know, (made = new Set(know.uses.flatMap(entry => entry.change?.into ?? []))));
    return made.has(block);
}

const surface: Operator<Of<'surface'>> = {
    propose: need => (need.kind === 'breath' ? [{ op: 'surface' }] : []),
    needs: () => NOTHING,
    cost: () => 1,
    apply(_action, s) {
        s.air = 20;
    },
};

const fight: Operator<Of<'fight'>> = {
    propose(need, s) {
        if (need.kind !== 'clear') return [];
        const nearest = threatsWithin(s, need.within)[0];
        return nearest && !AVOIDED.has(nearest.kind) ? [{ op: 'fight', within: Math.max(need.within, FIGHT_RANGE) }] : [];
    },
    // Nobody takes on a monster with bare hands: a sword first, made on the spot when the makings are there.
    needs: (_action, s, know) => ({ requires: held(s, Object.keys(know.weapons)) > 0 ? [] : [has(Object.keys(know.weapons), 1)], consumes: {} }),
    cost: () => 2,
    apply(action, s) {
        s.threats = s.threats.filter(threat => dist(threat.at, s.at) > action.within);
    },
};

const flee: Operator<Of<'flee'>> = {
    propose(need, s) {
        if (need.kind === 'safe') return [{ op: 'flee', distance: need.within + 4 }];
        if (need.kind !== 'clear') return [];
        return threatsWithin(s, need.within).length > 0 ? [{ op: 'flee', distance: need.within + 10 }] : [];
    },
    needs: () => NOTHING,
    // Running away is always possible, and dearer than a fight one is armed for.
    cost: () => 5,
    apply(action, s) {
        const threat = threatsWithin(s, Infinity)[0];
        if (!threat) return;
        const d = dist(s.at, threat.at);
        const away = d === 0 ? { x: 1, z: 0 } : { x: (s.at.x - threat.at.x) / d, z: (s.at.z - threat.at.z) / d };
        s.at = round({ x: threat.at.x + away.x * action.distance, y: s.at.y, z: threat.at.z + away.z * action.distance });
    },
};

// ---- animals kept: led to a spot, bred there -------------------------------------
// What each animal follows and is bred with is the `livestock` line of the knowledge table.

/** The herd a condition counts, as it stands in the state. */
const herdOf = (s: State, mob: string, at: Pos): { adults: number; young: number } => (s.herds[herdKey(mob, at)] ??= { adults: 0, young: 0 });

const herd: Operator<Of<'herd'>> = {
    propose(need, s, know) {
        // Leading brings grown ones: no help when young ones are wanted.
        if (need.kind !== 'creatures' || need.of === 'young' || !know.livestock[need.mob]) return [];
        const gap = need.count - herdCount(s, need.mob, need.at, need.of);
        if (gap <= 0) return [];
        // Only grown ones that are not there yet can be led there. None in sight: more may be found
        // further off (the search is what `sees` asks for); some in sight, all there already: none to lead.
        const free = (s.animals[need.mob] ?? 0) - herdCount(s, need.mob, need.at, 'grown');
        const inSight = s.visible[need.mob] !== undefined || s.assumed.includes(need.mob);
        const count = inSight && (s.animals[need.mob] ?? 0) > 0 ? Math.min(gap, free) : gap;
        if (count <= 0) return [];
        const total = herdCount(s, need.mob, need.at) + count;
        return [{ op: 'herd', mob: need.mob, at: need.at, within: need.within, count, total }];
    },
    // They follow whoever holds their food, and have to be found first.
    needs: (action, s, know) => ({ requires: [has(know.livestock[action.mob] ?? [], 1), { kind: 'sees', what: [action.mob] }], consumes: {} }),
    cost: action => 3 + action.count * 0.5,
    apply(action, s) {
        herdOf(s, action.mob, action.at).adults += action.count;
        // Those found by a search are counted as being around now.
        s.animals[action.mob] = Math.max(s.animals[action.mob] ?? 0, herdCount(s, action.mob, action.at, 'grown'));
    },
};

const breed: Operator<Of<'breed'>> = {
    propose(need, s, know) {
        // Breeding makes young ones: no help when grown ones are wanted.
        if (need.kind !== 'creatures' || need.of === 'grown' || !know.livestock[need.mob]) return [];
        const gap = need.count - herdCount(s, need.mob, need.at, need.of);
        if (gap <= 0) return [];
        // As many pairs as wanted, or as many as the grown ones known of make: two of them breed
        // again later for the rest. Out of sight, more may be found: no limit then.
        const known = s.visible[need.mob] !== undefined ? Math.max(s.animals[need.mob] ?? 0, herdCount(s, need.mob, need.at, 'grown')) : Infinity;
        const pairs = [...new Set([gap, Math.min(gap, Math.floor(known / 2))])].filter(n => n > 0);
        return pairs.map(n => ({ op: 'breed' as const, mob: need.mob, at: need.at, within: need.within, pairs: n }));
    },
    // Two grown ones per pair where they are to be bred, a ration each, and the bot there with them.
    needs: (action, s, know) => ({
        requires: [
            has(know.livestock[action.mob] ?? [], action.pairs * 2),
            { kind: 'creatures', mob: action.mob, at: action.at, within: action.within, count: action.pairs * 2, of: 'grown' },
            { kind: 'near', to: { pos: action.at }, within: action.within },
        ],
        consumes: {},
    }),
    // Dearer than leading animals that are already grown: the young take time to grow, and a pair rests between two breedings.
    cost: action => 6 + action.pairs,
    apply(action, s, know) {
        herdOf(s, action.mob, action.at).young += action.pairs;
        let left = action.pairs * 2;
        for (const food of know.livestock[action.mob] ?? []) {
            const used = Math.min(left, count(s, food));
            add(s, food, -used);
            left -= used;
        }
    },
};

/**
 * The ledger's entry for the level the table last asked for when none of its offers could be paid (bookshelves around it
 * raise them). The offers stay the same until something is enchanted there: that much is gathered first, next time.
 */
export const ENCHANT_ASKED = 'enchant:asked';

/**
 * An item enchanted at a table, with lapis and experience levels. The table stands close by (one the bot carries is put
 * down, as a crafting table is); the levels are gathered before, as a player goes mining before enchanting.
 */
const enchant: Operator<Of<'enchant'>> = {
    propose(need, s, know) {
        if (need.kind === 'enchanted') {
            const gap = need.count - enchantedHeld(s, need.items, know);
            return gap <= 0 ? [] : need.items.filter(item => know.enchantable.has(item)).map(item => ({ op: 'enchant' as const, item, times: gap, ...(need.wish ? { wish: need.wish } : {}) }));
        }
        // What comes out under another name (an enchanted book) is had by enchanting what it was.
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        return Object.entries(know.enchantedAs).filter(([, into]) => need.items.includes(into)).map(([item]) => ({ op: 'enchant' as const, item, times: gap }));
    },
    needs(action, s, know) {
        // The item itself, besides those of its kind already enchanted: a table takes none of those.
        const plain = know.enchantedAs[action.item] === undefined ? (s.enchanted?.[action.item] ?? 0) : 0;
        const spend = spendOf(action);
        // The level aimed at first, or the one the table asked for if it is more; and what each enchanting after the first spent.
        // A wanted enchantment no offer shows is looked for again: the offers turned over by a book enchanted first, at a lapis
        // and a level each. Not for a book, which is itself what turns them over.
        // Only with the books carried: books made for it (cane and leather) were minutes of gathering the player did not ask for.
        const rerolls = action.item === ENCHANTING.fodder ? 0 : Math.min(action.wish?.rerolls ?? 0, count(s, ENCHANTING.fodder));
        const level = Math.max(action.wish?.level ?? ENCHANTING.level, s.ledger[ENCHANT_ASKED] ?? 0) + spend * (action.times - 1) + rerolls;
        // Offers of a higher level than the bookshelves round the table allow: as many more are put round it.
        const shelves = shelvesWanted(action, s);
        // The levels before the table: gathering them takes the bot away from a table it would have put down.
        return {
            requires: [
                has([action.item], plain + action.times),
                ...(rerolls > 0 ? [has([ENCHANTING.fodder], rerolls), has([ENCHANTING.lapis], spend * action.times + rerolls)] : []),
                ...(shelves > 0 ? [has([ENCHANTING.shelf], shelves)] : []),
                { kind: 'level', min: level },
                { kind: 'station', block: ENCHANTING.table },
            ],
            consumes: { [ENCHANTING.lapis]: spend * action.times },
        };
    },
    cost: () => 2,
    apply(action, s, know) {
        const spend = spendOf(action);
        add(s, ENCHANTING.lapis, -spend * action.times);
        const into = know.enchantedAs[action.item];
        if (into !== undefined) {
            add(s, action.item, -action.times);
            add(s, into, action.times);
        }
        const held = into ?? action.item;
        s.enchanted = { ...s.enchanted, [held]: (s.enchanted?.[held] ?? 0) + action.times };
        s.xp = pointsAt(Math.max(0, levelOf(s.xp ?? 0) - spend * action.times));
        const shelves = shelvesWanted(action, s);
        if (shelves > 0) {
            add(s, ENCHANTING.shelf, -shelves);
            s.shelves = (s.shelves ?? 0) + shelves;
        }
        delete s.ledger[ENCHANT_ASKED];
    },
};

/** The bookshelves that offers of the level asked for want round the table, besides those already there. */
function shelvesWanted(action: Of<'enchant'>, s: State): number {
    const level = action.wish?.level;
    const present = s.shelves ?? 0;
    if (level === undefined || topOffer(present) >= level) return 0;
    return shelvesFor(level) - present;
}

/** The levels, and as many lapis, one enchanting costs at most: the best offer's, unless the player said less. */
const spendOf = (action: Of<'enchant'>): number => action.wish?.spend ?? ENCHANTING.spends;

/**
 * The ledger's entry for the levels the anvil last asked for, more than were held: the same work asks the same, so that much
 * is gathered first, next time.
 */
export const ANVIL_ASKED = 'anvil:asked';

/**
 * At an anvil, an item with another: a book's enchantments put on it, the item repaired with its material, two of the same
 * made one. The anvil stands close by (one the bot carries is put down, as a crafting table is). What it costs is only told
 * once both are on it: a level at first, what it asked for after.
 */
const anvil: Operator<Of<'anvil'>> = {
    propose: need => (need.kind === 'combined' && need.with !== GRINDSTONE ? [{ op: 'anvil' as const, key: need.key, item: need.item, with: need.with, ...(need.enchantments ? { enchantments: need.enchantments } : {}) }] : []),
    needs(action, s, know) {
        const same = action.with === action.item;
        // What bears the enchantments asked for (a book of mending) is one that bears them, not any: asked for as such.
        const bearing = action.enchantments && action.enchantments.length > 0 && soldBearing(action.with, know) ? action.enchantments : undefined;
        return {
            requires: [...(bearing ? [{ kind: 'has' as const, items: [action.with], count: 1, bearing }] : []), has([action.item], same ? 2 : 1), { kind: 'level', min: Math.max(1, s.ledger[ANVIL_ASKED] ?? 0) }, { kind: 'station', block: ANVIL }],
            consumes: bearing ? {} : { [action.with]: 1 },
        };
    },
    cost: () => 2,
    apply(action, s) {
        // The item comes back from the anvil; what was put beside it does not.
        add(s, action.with, -1);
        s.ledger[action.key] = (s.ledger[action.key] ?? 0) + 1;
        delete s.ledger[ANVIL_ASKED];
    },
};

/**
 * At a grindstone, an item's enchantments taken off, for nothing: the item comes back, and the grindstone stays. Which of
 * those carried bears enchantments is the gesture's business, and the validator's: the plan only knows the item is there.
 */
const grindstone: Operator<Of<'grindstone'>> = {
    propose: need => (need.kind === 'combined' && need.with === GRINDSTONE ? [{ op: 'grindstone' as const, key: need.key, item: need.item }] : []),
    needs: action => ({ requires: [has([action.item], 1), { kind: 'station', block: GRINDSTONE }], consumes: {} }),
    cost: () => 1,
    apply(action, s) {
        s.ledger[action.key] = (s.ledger[action.key] ?? 0) + 1;
    },
};

/** The most brewings strung on one powder of fuel: water, awkward, the potion, longer, thrown. */
const LONGEST_BREW = 5;

/**
 * The ways a potion is brewed, each from a bottle the bags may already hold: a potion of fire resistance from water bottles
 * (nether wart, then magma cream), or from awkward potions (magma cream alone). What is carried decides which is cheaper.
 */
const brewingsOf = new WeakMap<Knowledge, Map<string, { from: string; steps: string[] }[]>>();
function brewings(gives: string, know: Knowledge): { from: string; steps: string[] }[] {
    let known = brewingsOf.get(know);
    if (!known) brewingsOf.set(know, (known = new Map()));
    const cached = known.get(gives);
    if (cached) return cached;
    const found: { from: string; steps: string[] }[] = [];
    const back = (item: string, steps: string[], through: ReadonlySet<string>): void => {
        if (steps.length >= LONGEST_BREW) return;
        for (const brew of know.brews ?? []) {
            if (brew.gives !== item || through.has(brew.from)) continue;
            const chain = [brew.with, ...steps];
            found.push({ from: brew.from, steps: chain });
            back(brew.from, chain, new Set([...through, brew.from]));
        }
    };
    back(gives, [], new Set([gives]));
    known.set(gives, found);
    return found;
}

/**
 * At a brewing stand, up to three bottles brewed with one ingredient after the other, on a powder of fuel. The stand is put
 * down once and stays for the brewings that follow; the powder is counted as spent, the stand put down by the bot holding
 * none (it burns as soon as it is put in, and a stand taken back loses what it burnt).
 */
const brew: Operator<Of<'brew'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const count = Math.min(BOTTLES_PER_BREW, missing(need, s));
        if (count <= 0) return [];
        return need.items.flatMap(gives => brewings(gives, know).map(way => ({ op: 'brew' as const, from: way.from, steps: way.steps, gives, count })));
    },
    needs(action) {
        const consumes: Record<string, number> = { [action.from]: action.count, [BREWING_FUEL]: 1 };
        for (const step of action.steps) consumes[step] = (consumes[step] ?? 0) + 1;
        return { requires: [{ kind: 'station', block: BREWING_STAND }], consumes };
    },
    // A brewing is twenty seconds of waiting by the stand.
    cost: action => 2 + action.steps.length,
    apply(action, s) {
        for (const [item, n] of Object.entries(brew.needs(action, s, undefined as never).consumes)) add(s, item, -n);
        add(s, action.gives, action.count);
    },
};

/**
 * At a smithing table, an item upgraded with an addition and a template, all three used up: a diamond pickaxe and a netherite
 * ingot into a netherite pickaxe. The table is put down once, as a crafting table is. The template is the scarce part: the
 * plan crafts a copy of one carried (a recipe of the game), and a first one is the player's to give.
 */
const smith: Operator<Of<'smith'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const count = missing(need, s);
        if (count <= 0) return [];
        return (know.smithing ?? []).filter(way => need.items.includes(way.gives)).map(way => ({ op: 'smith' as const, ...way, count }));
    },
    needs: action => ({
        requires: [{ kind: 'station', block: SMITHING_TABLE }],
        consumes: { [action.base]: action.count, [action.addition]: action.count, [action.template]: action.count },
    }),
    cost: () => 1,
    apply(action, s) {
        for (const item of [action.base, action.addition, action.template]) add(s, item, -action.count);
        add(s, action.gives, action.count);
    },
    merge: (a, b) => (a.gives === b.gives && a.base === b.base ? { ...a, count: a.count + b.count } : null),
};

/** Where the bot stands to strike at an xp farm: the spot the player showed, to the block. */
export const FARM_REACH = 1;

/**
 * Experience had at an xp farm the player showed: what comes down it is killed by hand where the player kills it. A farm
 * of this world is where a player goes for levels before anything else; one of another world is a trip through a portal,
 * worth it for many levels and not for a few, when ore gives them close by.
 */
const grind: Operator<Of<'grind'>> = {
    propose(need, s) {
        if (need.kind !== 'level') return [];
        return (s.xpFarms ?? []).map(farm => ({ op: 'grind' as const, at: farm.at, dimension: farm.dimension, level: need.min }));
    },
    needs(action, s) {
        const there: Condition = { kind: 'near', to: { pos: action.at }, within: FARM_REACH };
        return { requires: action.dimension === s.dimension ? [there] : [{ kind: 'in', dimension: action.dimension }, there], consumes: {} };
    },
    cost: (action, s) => (action.dimension === s.dimension ? 0.5 : 10),
    apply(action, s) {
        s.xp = Math.max(s.xp ?? 0, pointsAt(action.level));
    },
};

export const OPERATORS: { readonly [K in Action['op']]: Operator<Of<K>> } = {
    craft,
    mine,
    smelt,
    hunt,
    slay,
    tame,
    explore,
    prospect,
    place,
    put,
    collect,
    dig,
    move,
    give,
    store,
    take,
    gather,
    use,
    useOnEntity,
    fish,
    consume,
    surface,
    cross,
    fill,
    topple,
    summon,
    loose,
    raid,
    trial,
    bottle,
    delve,
    fight,
    flee,
    herd,
    breed,
    enchant,
    grind,
    anvil,
    grindstone,
    brew,
    smith,
};

/** The operator of an action, typed loosely: the action's own tag guarantees the match. */
export const operatorOf = (action: Action): Operator<Action> => OPERATORS[action.op] as unknown as Operator<Action>;
const EVERY_OPERATOR = Object.values(OPERATORS) as unknown as Operator<Action>[];
export const allOperators = (): Operator<Action>[] => EVERY_OPERATOR;

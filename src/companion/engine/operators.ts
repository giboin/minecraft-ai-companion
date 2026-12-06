// One operator per kind of action. An operator knows four things about its actions:
// which ones would help with an unmet condition, what each needs before it can run,
// what it costs, and what it is expected to change. The planner knows nothing else.
// Giving the bot a new capability means adding an operator here.
import { cropSeenAs, kindOf } from '../crops.ts';
import { scarceKind, whyBeyond } from '../scarce.ts';
import { own } from '../types.ts';
import { END_ARRIVAL, END_PORTAL, indexOf, sturdyTools } from './knowledge.ts';
import {
    type Action,
    AIR,
    type Atom,
    cellAt,
    type Condition,
    count,
    dist,
    has,
    held,
    herdCount,
    herdKey,
    key,
    neighbours,
    hungerTarget,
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
function soughtOnFoot(kind: string, s: State): boolean {
    // A portal room lies deep under a stronghold: the seed says where (delve), no walk about comes upon it.
    if (kind === END_PORTAL.frame) return false;
    const rare = scarceKind(kind);
    if (rare) return s.far === true && whyBeyond(rare, s.dimension) === undefined;
    const crop = cropSeenAs(kind);
    return crop === undefined || (crop.wild && s.visible[kindOf(crop, 'growing')] === undefined);
}

const NOTHING: Needs = { requires: [], consumes: {} };
/** Mobs to keep away from rather than fight. */
const AVOIDED = new Set(['creeper']);
const FIGHT_RANGE = 8;
const TORCHES_FOR_A_GALLERY = 4;
const FILLERS = ['dirt', 'cobblestone'];
/** Blocks that only exist where someone left them, or in another dimension. */
export const LEFT_BY_SOMEONE: ReadonlySet<string> = new Set(['cobblestone', 'cobbled_deepslate', 'blackstone', 'obsidian']);
/** Of those, what lies about naturally in another world: blackstone is the ground of the basalt deltas, and of the bastions. */
const NATIVE_TO: Readonly<Record<string, string>> = { blackstone: 'the_nether' };
const leftBySomeone = (kind: string, s: State): boolean => LEFT_BY_SOMEONE.has(kind) && NATIVE_TO[kind] !== s.dimension;
export const STATIONS: ReadonlySet<string> = new Set(['crafting_table', 'furnace']);
const PROVISIONS = 3;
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
    if (tools.some(tool => remadeFromRock(tool, know))) kit.push(has(['stick'], SPARE_STICKS), has(['crafting_table'], 1));
    return kit;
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
            (indexOf(know).recipes.get(item) ?? []).map(recipe => ({
                op: 'craft' as const,
                recipe,
                times: Math.ceil(gap / know.recipes[recipe]!.count),
            })),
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
        return { requires: [...toolKit(s, tools, know), { kind: 'sees', what: [action.block] }], consumes: {} };
    },
    // Among blocks in sight, the nearer one wins: stone next door rather than deepslate fifty levels down.
    // And a tree that will be sown back, its saplings being carried, is worth a few steps more than
    // one that leaves a gap: in a mixed forest the wood taken is the one of the saplings found.
    cost(action, s, know) {
        const back = know.sownBack[action.block];
        const sown = back !== undefined && count(s, back.seed) >= back.count;
        return 1 + Math.min((s.visible[action.block] ?? 0) / 16, 4.5) + action.count * 0.02 - (sown ? SOWN_BACK : 0);
    },
    apply(action, s) {
        add(s, action.item, action.count);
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

const explore: Operator<Of<'explore'>> = {
    propose(need, s, know) {
        // Ore is not found by walking around: that is the prospector's job.
        // Nor are blocks that only exist where someone left them: nobody goes looking for loose cobblestone.
        if (need.kind === 'sees') {
            const walkable = need.what.some(kind => know.underground[kind] === undefined && !leftBySomeone(kind, s) && soughtOnFoot(kind, s));
            return walkable ? [{ op: 'explore', what: need.what, key: null }] : [];
        }
        if (need.kind === 'explored') return [{ op: 'explore', what: [], key: need.key }];
        return [];
    },
    needs: () => NOTHING,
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
        const tools = s.dimension !== 'overworld' ? sturdy.filter(tool => !remadeFromRock(tool, know)) : sturdy.includes('stone_pickaxe') ? ['stone_pickaxe'] : sturdy;
        requires.push(...toolKit(s, tools, know));
        // Nothing to eat down there either: a few meals go along.
        if (tools.length > 0) requires.push(has(Object.keys(know.foods), PROVISIONS));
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
        if (need.kind === 'support' && s.lastResort) {
            const below = { ...need.cell, y: need.cell.y - 1 };
            return cellAt(s, below) === AIR ? FILLERS.map(block => ({ op: 'place' as const, block, at: below })) : [];
        }
        // Lighting a spot is putting a torch down where one stands.
        if (need.kind === 'lit') return [{ op: 'place', block: 'torch', at: s.at }];
        if (need.kind !== 'block' || need.blocks.includes(cellAt(s, need.at))) return [];
        // Some blocks come about otherwise than by being put down: a portal is lit, earth is tilled.
        return need.blocks.filter(block => block !== AIR && !isMadeByUse(block, know)).map(block => ({ op: 'place' as const, block, at: need.at }));
    },
    needs(action, s, know) {
        const requires: Condition[] = [];
        // Whatever is in the way goes first.
        if (cellAt(s, action.at) !== AIR) requires.push({ kind: 'block', at: action.at, blocks: [AIR] });
        // A block needs something to rest against. Nothing provides it: a cell in mid-air waits
        // for its neighbours to be built, and is reported when it never gets one.
        requires.push({ kind: 'support', cell: action.at });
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
        return { requires: toolKit(s, tools, know), consumes: {} };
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
    needs: () => NOTHING,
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
        if (SCALE[need.dimension] === undefined || SCALE[s.dimension] === undefined) return [];
        return [{ op: 'cross', portal, dimension: need.dimension }];
    },
    needs: action => {
        const near: Condition = { kind: 'near', to: { pos: action.portal }, within: PORTAL_REACH };
        // The End portal is only a way through once every eye is in its frame.
        return { requires: action.dimension === END_PORTAL.to ? [{ kind: 'open', at: action.portal }, near] : [near], consumes: {} };
    },
    cost: () => 3,
    apply(action, s) {
        if (action.dimension === END_PORTAL.to) {
            s.at = { ...END_ARRIVAL };
            s.endPortal = null;
            s.stronghold = null;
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
        return [{ op: 'delve', at: s.stronghold }];
    },
    needs(_action, s, know) {
        // One way down and no more: no makings of a spare pickaxe, as a gallery dug for ore takes along.
        const tools = sturdyTools(indexOf(know).tools.get('stone') ?? []);
        if (tools.length === 0) return NOTHING;
        return { requires: [...(held(s, tools) === 0 ? [has(tools, 1)] : []), has(Object.keys(know.foods), PROVISIONS)], consumes: {} };
    },
    cost: (action, s) => 5 + dist(s.at, action.at) / 512,
    apply(action, s) {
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

const use: Operator<Of<'use'>> = {
    propose(need, s, know) {
        const found: Of<'use'>[] = [];
        know.uses.forEach((entry, index) => {
            // A cell that must hold what this use makes.
            if (need.kind === 'block' && entry.change && !need.blocks.includes(cellAt(s, need.at)) && entry.change.into.some(block => need.blocks.includes(block))) {
                found.push({ op: 'use', use: index, at: need.at });
            }
            // An item it gives, or a kind of block it brings about, from the nearest block of the right kind.
            const gives = need.kind === 'has' && need.items.some(item => (entry.gives[item] ?? 0) > 0);
            const reveals = need.kind === 'sees' && entry.reveals !== null && need.what.includes(entry.reveals);
            if (!entry.change && (gives || reveals)) found.push({ op: 'use', use: index, at: null });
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
        return { requires, consumes: entry.takes };
    },
    cost: action => (action.at === null ? 2 : 1),
    apply(action, s, know) {
        const entry = know.uses[action.use]!;
        for (const [item, n] of Object.entries(entry.takes)) add(s, item, -n);
        for (const [item, n] of Object.entries(entry.gives)) add(s, item, n);
        if (action.at !== null && entry.change) s.cells[key(action.at)] = entry.change.into[0]!;
        if (entry.reveals !== null) s.assumed.push(entry.reveals);
    },
};

const useOnEntity: Operator<Of<'useOnEntity'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const gap = missing(need, s);
        return know.entityUses.flatMap((entry, index) =>
            need.items.filter(item => (entry.gives[item] ?? 0) > 0).map(item => ({ op: 'useOnEntity' as const, use: index, item, count: gap })),
        );
    },
    needs(action, s, know) {
        const entry = know.entityUses[action.use]!;
        // As for a block: an item used up is counted with what the use takes, not asked for in hand.
        const usedUp = entry.tools.some(tool => (entry.takes[tool] ?? 0) > 0);
        const requires: Condition[] = !usedUp && held(s, entry.tools) === 0 ? [has(entry.tools, 1)] : [];
        requires.push({ kind: 'sees', what: [entry.on] });
        return { requires, consumes: Object.fromEntries(Object.entries(entry.takes).map(([item, n]) => [item, n * action.count])) };
    },
    cost: () => 1.5,
    apply(action, s, know) {
        const entry = know.entityUses[action.use]!;
        for (const [item, n] of Object.entries(entry.takes)) add(s, item, -n * action.count);
        add(s, action.item, action.count);
    },
    merge: (a, b) => (a.use === b.use && a.item === b.item ? { ...a, count: a.count + b.count } : null),
};

const consume: Operator<Of<'consume'>> = {
    propose(need, s, know) {
        if (need.kind !== 'fed') return [];
        const gap = hungerTarget(need.min, s) - s.food;
        return Object.entries(know.foods).map(([item, value]) => ({ op: 'consume' as const, item, times: Math.ceil(gap / value) }));
    },
    needs: action => ({ requires: [], consumes: { [action.item]: action.times } }),
    cost: action => action.times,
    apply(action, s, know) {
        add(s, action.item, -action.times);
        s.food = Math.min(20, s.food + (know.foods[action.item] ?? 0) * action.times);
    },
};

/** The blocks that come from using an item, not from being put down. */
const madeByUse = new WeakMap<Knowledge, Set<string>>();
function isMadeByUse(block: string, know: Knowledge): boolean {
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

export const OPERATORS: { readonly [K in Action['op']]: Operator<Of<K>> } = {
    craft,
    mine,
    smelt,
    hunt,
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
    use,
    useOnEntity,
    consume,
    surface,
    cross,
    fill,
    delve,
    fight,
    flee,
    herd,
    breed,
};

/** The operator of an action, typed loosely: the action's own tag guarantees the match. */
export const operatorOf = (action: Action): Operator<Action> => OPERATORS[action.op] as unknown as Operator<Action>;
const EVERY_OPERATOR = Object.values(OPERATORS) as unknown as Operator<Action>[];
export const allOperators = (): Operator<Action>[] => EVERY_OPERATOR;

// One operator per kind of action. An operator knows four things about its actions:
// which ones would help with an unmet condition, what each needs before it can run,
// what it costs, and what it is expected to change. The planner knows nothing else.
// Giving the bot a new capability means adding an operator here.
import { indexOf, sturdyTools } from './knowledge.ts';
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
    key,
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

const NOTHING: Needs = { requires: [], consumes: {} };
/** Mobs to keep away from rather than fight. */
const AVOIDED = new Set(['creeper']);
const FIGHT_RANGE = 8;
const TORCHES_FOR_A_GALLERY = 4;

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

/** A station is usable when it stands close by, or is carried: the crafting and smelting gestures put it down themselves. */
const stationReady = (s: State, station: string): boolean => s.stations.includes(station) || count(s, station) > 0;

/** A free cell to step into right next to the bot, undefined when it is walled in. */
function freeNeighbour(s: State, avoid: Pos): Pos | undefined {
    return [
        { x: 1, z: 0 },
        { x: -1, z: 0 },
        { x: 0, z: 1 },
        { x: 0, z: -1 },
    ]
        .map(d => ({ x: s.at.x + d.x, y: s.at.y, z: s.at.z + d.z }))
        .find(p => key(p) !== key(avoid) && cellAt(s, p) === AIR && cellAt(s, { ...p, y: p.y + 1 }) === AIR);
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
        const table = recipe.table && !stationReady(s, 'crafting_table');
        return { requires: table ? [has(['crafting_table'], 1)] : [], consumes };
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
        return need.items.flatMap(item =>
            (indexOf(know).drops.get(item) ?? []).map(drop => ({ op: 'mine' as const, block: drop.block, item, count: gap })),
        );
    },
    needs(action, s, know) {
        const tools = indexOf(know).tools.get(action.block) ?? [];
        const requires: Condition[] = [{ kind: 'sees', what: [action.block] }];
        // Any tool able to harvest the block will do: the planner takes the one that is easiest to get.
        if (tools.length > 0 && held(s, tools) === 0) requires.push(has(tools, 1));
        return { requires, consumes: {} };
    },
    // Among blocks in sight, the nearer one wins: stone next door rather than deepslate fifty levels down.
    cost: (action, s) => 1 + Math.min((s.visible[action.block] ?? 0) / 16, 4.5) + action.count * 0.02,
    apply(action, s) {
        add(s, action.item, action.count);
    },
    merge: (a, b) => (a.block === b.block && a.item === b.item ? { ...a, count: a.count + b.count } : null),
};

/**
 * Fuels worth weighing: what is carried, coal and charcoal, and the wood in sight.
 * With no wood around every log costs the same trip, so one stands for all.
 */
function fuelChoices(s: State, know: Knowledge): [string, number][] {
    const fuels = Object.entries(know.fuels);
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
        return { requires: stationReady(s, 'furnace') ? [] : [has(['furnace'], 1)], consumes };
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
    propose(need, _s, know) {
        // Ore is not found by walking around: that is the prospector's job.
        if (need.kind === 'sees') return need.what.every(kind => know.underground[kind] !== undefined) ? [] : [{ op: 'explore', what: need.what, key: null }];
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
    propose(need, _s, know) {
        if (need.kind !== 'sees') return [];
        const ore = need.what.find(kind => know.underground[kind] !== undefined);
        return ore === undefined ? [] : [{ op: 'prospect', what: need.what, level: know.underground[ore]! }];
    },
    // A gallery is lit as it is dug. Torches are made first when coal is at hand; going back up
    // for them is not worth it, so without coal the bot digs with what it has.
    needs: (_action, s) => ({
        requires: count(s, 'torch') < TORCHES_FOR_A_GALLERY && count(s, 'coal') + count(s, 'charcoal') > 0 ? [has(['torch'], TORCHES_FOR_A_GALLERY)] : [],
        consumes: {},
    }),
    cost: () => 5,
    apply(action, s) {
        s.assumed.push(...action.what);
    },
};

const place: Operator<Of<'place'>> = {
    propose(need, s) {
        if (need.kind !== 'block' || need.blocks.includes(cellAt(s, need.at))) return [];
        return need.blocks.filter(block => block !== AIR).map(block => ({ op: 'place' as const, block, at: need.at }));
    },
    needs(action, s, know) {
        const requires: Condition[] = [];
        // Whatever is in the way goes first.
        if (cellAt(s, action.at) !== AIR) requires.push({ kind: 'block', at: action.at, blocks: [AIR] });
        // A block needs something to rest against. Nothing provides it: a cell in mid-air waits
        // for its neighbours to be built, and is reported when it never gets one.
        requires.push({ kind: 'support', cell: action.at });
        // Never wall oneself in: step out of a cell before filling it. A torch can go at one's feet.
        if (!know.passable.has(action.block)) requires.push({ kind: 'off', cell: action.at });
        return { requires, consumes: { [action.block]: 1 } };
    },
    cost: () => 1,
    apply(action, s) {
        add(s, action.block, -1);
        s.cells[key(action.at)] = action.block;
    },
};

const dig: Operator<Of<'dig'>> = {
    propose: (need, s) => (need.kind === 'block' && need.blocks.includes(AIR) && cellAt(s, need.at) !== AIR ? [{ op: 'dig', at: need.at }] : []),
    needs(action, s, know) {
        const tools = sturdyTools(indexOf(know).tools.get(cellAt(s, action.at)) ?? []);
        return { requires: tools.length > 0 && held(s, tools) === 0 ? [has(tools, 1)] : [], consumes: {} };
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
            if (need.to !== 'self' && 'player' in need.to && !s.players[need.to.player]) return [];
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
            const player = s.players[action.to.player];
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

const give: Operator<Of<'give'>> = {
    propose(need, s) {
        if (need.kind !== 'delivered' || need.to === 'chest' || !s.players[need.to.player]) return [];
        return [{ op: 'give', key: need.key, player: need.to.player, item: need.item, count: need.count - (s.ledger[need.key] ?? 0) }];
    },
    needs: action => ({ requires: [], consumes: { [action.item]: action.count } }),
    cost: () => 1,
    apply(action, s) {
        add(s, action.item, -action.count);
        bump(s, action.key, action.count);
    },
};

const store: Operator<Of<'store'>> = {
    propose(need, s) {
        if (need.kind !== 'delivered' || need.to !== 'chest' || !s.chest) return [];
        return [{ op: 'store', key: need.key, item: need.item, count: need.count - (s.ledger[need.key] ?? 0) }];
    },
    needs: action => ({ requires: [], consumes: { [action.item]: action.count } }),
    cost: () => 1,
    apply(action, s) {
        add(s, action.item, -action.count);
        bump(s, action.key, action.count);
    },
};

const fight: Operator<Of<'fight'>> = {
    propose(need, s) {
        if (need.kind !== 'clear') return [];
        const nearest = threatsWithin(s, need.within)[0];
        return nearest && !AVOIDED.has(nearest.kind) ? [{ op: 'fight', within: Math.max(need.within, FIGHT_RANGE) }] : [];
    },
    needs: () => NOTHING,
    cost: () => 2,
    apply(action, s) {
        s.threats = s.threats.filter(threat => dist(threat.at, s.at) > action.within);
    },
};

const flee: Operator<Of<'flee'>> = {
    propose(need, s) {
        if (need.kind === 'safe') return [{ op: 'flee', distance: need.within + 4 }];
        if (need.kind !== 'clear') return [];
        const nearest = threatsWithin(s, need.within)[0];
        return nearest && AVOIDED.has(nearest.kind) ? [{ op: 'flee', distance: need.within + 4 }] : [];
    },
    needs: () => NOTHING,
    cost: () => 1,
    apply(action, s) {
        const threat = threatsWithin(s, Infinity)[0];
        if (!threat) return;
        const d = dist(s.at, threat.at);
        const away = d === 0 ? { x: 1, z: 0 } : { x: (s.at.x - threat.at.x) / d, z: (s.at.z - threat.at.z) / d };
        s.at = round({ x: threat.at.x + away.x * action.distance, y: s.at.y, z: threat.at.z + away.z * action.distance });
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
    dig,
    move,
    give,
    store,
    fight,
    flee,
};

/** The operator of an action, typed loosely: the action's own tag guarantees the match. */
export const operatorOf = (action: Action): Operator<Action> => OPERATORS[action.op] as unknown as Operator<Action>;
export const allOperators = (): Operator<Action>[] => Object.values(OPERATORS) as unknown as Operator<Action>[];

// One operator per kind of action. An operator knows four things about its actions:
// which ones would help with an unmet condition, what each needs before it can run,
// what it costs, and what it is expected to change. The planner knows nothing else.
// Adding a capability to the bot means adding an operator here, and nothing elsewhere.
import {
    type Action,
    type Atom,
    blockAt,
    type Condition,
    count,
    dist,
    hostilesNear,
    key,
    type Knowledge,
    locate,
    MAX_HEALTH,
    parse,
    type Pos,
    REACH,
    type State,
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
const add = (s: State, item: string, n: number): void => {
    s.inventory[item] = count(s, item) + n;
};
const round = (p: Pos): Pos => ({ x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) });

/** A free cell to stand in (or to put a block in) right next to a position. */
function freeNeighbour(s: State, around: Pos): Pos {
    const sides = [
        { x: 1, z: 0 },
        { x: -1, z: 0 },
        { x: 0, z: 1 },
        { x: 0, z: -1 },
    ].map(d => ({ x: around.x + d.x, y: around.y, z: around.z + d.z }));
    return sides.find(p => blockAt(s, p) === 'air' && blockAt(s, { ...p, y: p.y + 1 }) === 'air') ?? sides[0]!;
}

// The game has thousands of recipes: look them up by item instead of scanning them.
interface Index {
    readonly recipes: Map<string, number[]>;
    readonly drops: Map<string, Knowledge['drops'][number][]>;
}
const indexes = new WeakMap<Knowledge, Index>();
function index(know: Knowledge): Index {
    let built = indexes.get(know);
    if (!built) {
        built = { recipes: new Map(), drops: new Map() };
        know.recipes.forEach((recipe, i) => built!.recipes.set(recipe.item, [...(built!.recipes.get(recipe.item) ?? []), i]));
        for (const drop of know.drops) built.drops.set(drop.item, [...(built.drops.get(drop.item) ?? []), drop]);
        indexes.set(know, built);
    }
    return built;
}

const craft: Operator<Of<'craft'>> = {
    propose(need, s, know) {
        if (need.kind !== 'has') return [];
        const missing = need.count - count(s, need.item);
        return (index(know).recipes.get(need.item) ?? []).map(recipe => ({
            op: 'craft' as const,
            recipe,
            times: Math.ceil(missing / know.recipes[recipe]!.count),
        }));
    },
    needs(action, _s, know) {
        const recipe = know.recipes[action.recipe]!;
        const consumes: Record<string, number> = {};
        for (const [item, n] of Object.entries(recipe.ingredients)) consumes[item] = n * action.times;
        return { requires: recipe.table ? [{ kind: 'reach', block: 'crafting_table' }] : [], consumes };
    },
    cost: action => action.times,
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
        const missing = need.count - count(s, need.item);
        return (index(know).drops.get(need.item) ?? []).map(drop => ({ op: 'mine' as const, block: drop.block, item: drop.item, count: missing }));
    },
    needs(action, s, know) {
        const tools = know.drops.find(drop => drop.block === action.block)?.tools ?? [];
        const requires: Condition[] = [{ kind: 'sees', what: action.block }];
        const cheapest = tools[0];
        if (cheapest !== undefined && !tools.some(tool => count(s, tool) > 0)) requires.push({ kind: 'has', item: cheapest, count: 1 });
        return { requires, consumes: {} };
    },
    cost: action => 2 * action.count,
    apply(action, s) {
        add(s, action.item, action.count);
        const nearest = Object.keys(s.blocks)
            .filter(cell => s.blocks[cell] === action.block)
            .sort((a, b) => dist(parse(a), s.at) - dist(parse(b), s.at));
        for (const cell of nearest.slice(0, action.count)) delete s.blocks[cell];
    },
    merge: (a, b) => (a.block === b.block ? { ...a, count: a.count + b.count } : null),
};

const explore: Operator<Of<'explore'>> = {
    propose: need => (need.kind === 'sees' ? [{ op: 'explore', what: need.what }] : []),
    needs: () => NOTHING,
    cost: () => 6,
    apply(action, s) {
        s.assumed.push(action.what);
    },
};

const place: Operator<Of<'place'>> = {
    propose(need, s) {
        if (need.kind === 'block' && need.block !== 'air') return [{ op: 'place', block: need.block, at: need.at }];
        if (need.kind === 'reach') return [{ op: 'place', block: need.block, at: freeNeighbour(s, s.at) }];
        return [];
    },
    needs: action => ({
        requires: [
            // Whatever is in the way goes first.
            { kind: 'block', at: action.at, block: 'air' },
            // A block needs something to rest against. Nothing provides it: a cell in mid-air waits
            // for its neighbours to be built, and is reported when it never gets one.
            { kind: 'support', cell: action.at },
            { kind: 'near', to: { pos: action.at }, within: REACH },
            // Never wall oneself in: step out of a cell before filling it.
            { kind: 'off', cell: action.at },
        ],
        consumes: { [action.block]: 1 },
    }),
    cost: () => 1,
    apply(action, s) {
        add(s, action.block, -1);
        s.blocks[key(action.at)] = action.block;
    },
};

const dig: Operator<Of<'dig'>> = {
    propose: need => (need.kind === 'block' && need.block === 'air' ? [{ op: 'dig', at: need.at }] : []),
    needs: action => ({ requires: [{ kind: 'near', to: { pos: action.at }, within: REACH }], consumes: {} }),
    cost: () => 1,
    apply(action, s) {
        delete s.blocks[key(action.at)];
    },
};

const move: Operator<Of<'move'>> = {
    propose(need, s) {
        if (need.kind === 'near') return [{ op: 'move', to: need.to, within: need.within }];
        if (need.kind === 'off') return [{ op: 'move', to: { pos: freeNeighbour(s, s.at) }, within: 0 }];
        if (need.kind === 'reach') {
            // Walk to a station that is already there rather than put down another one.
            const known = Object.keys(s.blocks).find(cell => s.blocks[cell] === need.block);
            if (known) return [{ op: 'move', to: { pos: parse(known) }, within: REACH }];
        }
        return [];
    },
    needs: () => NOTHING,
    cost: () => 0.5,
    apply(action, s) {
        const goal = locate(action.to, s);
        if (!goal) return;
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

const retreat: Operator<Of<'retreat'>> = {
    propose(need, s, know) {
        if (need.kind !== 'clear' || need.of !== 'self') return [];
        const threat = hostilesNear(s, know, 'self', need.within)[0];
        return threat ? [{ op: 'retreat', from: threat.id, distance: need.within + 3 }] : [];
    },
    needs: () => NOTHING,
    cost: () => 1,
    apply(action, s) {
        const threat = s.entities.find(e => e.id === action.from);
        if (!threat) return;
        const d = dist(s.at, threat.at);
        const away = d === 0 ? { x: 1, z: 0 } : { x: (s.at.x - threat.at.x) / d, z: (s.at.z - threat.at.z) / d };
        s.at = round({ x: threat.at.x + away.x * action.distance, y: s.at.y, z: threat.at.z + away.z * action.distance });
    },
};

/** The best weapon carried, then every better one that could be made first. */
function weaponChoices(s: State, know: Knowledge): (string | null)[] {
    const held = Object.keys(know.weapons)
        .filter(weapon => count(s, weapon) > 0)
        .sort((a, b) => know.weapons[b]! - know.weapons[a]!)[0];
    const heldDamage = held === undefined ? 1 : know.weapons[held]!;
    const better = Object.keys(know.weapons).filter(weapon => count(s, weapon) === 0 && know.weapons[weapon]! > heldDamage);
    return [held ?? null, ...better];
}

// Hunting a cow and fighting a zombie are the same action. What differs is in the data:
// the zombie hits back, which makes the fight costly (so a weapon is worth making first)
// and breaks the standing "stay alive" goal along the way.
const attack: Operator<Of<'attack'>> = {
    propose(need, s, know) {
        const targets: { kind: string; entity: number | null }[] = [];
        if (need.kind === 'has') {
            for (const [kind, mob] of Object.entries(know.mobs)) {
                if (!mob.drops[need.item]) continue;
                const nearest = s.entities.filter(e => e.kind === kind).sort((a, b) => dist(a.at, s.at) - dist(b.at, s.at))[0];
                targets.push({ kind, entity: nearest?.id ?? null });
            }
        } else if (need.kind === 'clear') {
            const threat = hostilesNear(s, know, need.of, need.within)[0];
            if (threat) targets.push({ kind: threat.kind, entity: threat.id });
        }
        return targets.flatMap(target => weaponChoices(s, know).map(weapon => ({ op: 'attack' as const, ...target, weapon })));
    },
    needs(action) {
        const requires: Condition[] = [];
        if (action.weapon !== null) requires.push({ kind: 'has', item: action.weapon, count: 1 });
        requires.push(action.entity === null ? { kind: 'sees', what: action.kind } : { kind: 'near', to: { entity: action.entity }, within: 3 });
        return { requires, consumes: {} };
    },
    cost(action, s, know) {
        const mob = know.mobs[action.kind]!;
        const health = s.entities.find(e => e.id === action.entity)?.health ?? mob.health;
        const damage = action.weapon === null ? 1 : know.weapons[action.weapon]!;
        // Each exchange of blows costs a little time, plus what the mob takes off the bot.
        return Math.ceil(health / damage) * (0.5 + mob.damage);
    },
    apply(action, s, know) {
        s.entities = s.entities.filter(e => e.id !== action.entity);
        for (const [item, n] of Object.entries(know.mobs[action.kind]!.drops)) add(s, item, n);
    },
};

const eat: Operator<Of<'eat'>> = {
    propose(need, s, know) {
        if (need.kind !== 'health') return [];
        const missing = need.min - s.health;
        return Object.entries(know.foods).map(([food, value]) => ({ op: 'eat' as const, food, times: Math.ceil(missing / value) }));
    },
    // Nobody eats while being hit.
    needs: action => ({ requires: [{ kind: 'clear', of: 'self', within: 6 }], consumes: { [action.food]: action.times } }),
    cost: action => action.times,
    apply(action, s, know) {
        add(s, action.food, -action.times);
        s.health = Math.min(MAX_HEALTH, s.health + know.foods[action.food]! * action.times);
    },
};

export const OPERATORS: { readonly [K in Action['op']]: Operator<Of<K>> } = { craft, mine, explore, place, dig, move, retreat, attack, eat };

/** The operator of an action, typed loosely: the action's own tag guarantees the match. */
export const operatorOf = (action: Action): Operator<Action> => OPERATORS[action.op] as unknown as Operator<Action>;
export const allOperators = (): Operator<Action>[] => Object.values(OPERATORS) as unknown as Operator<Action>[];

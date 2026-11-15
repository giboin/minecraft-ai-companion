// The one planner: given a condition and a state, the actions that make the condition true.
// It works backwards (what is missing? which action gives it? what does that action need?)
// on a simulated copy of the state, so that what one step uses up is no longer there for
// the next. It knows no item, no mob and no block: all of that is in the operators.
import { type Action, type Atom, atoms, type Condition, holds, type Knowledge, type State } from './model.ts';
import { allOperators, operatorOf } from './operators.ts';

export type PlanResult =
    | { readonly ok: true; readonly actions: readonly Action[] }
    /** `stuck` is the condition nothing can bring about. */
    | { readonly ok: false; readonly stuck: Atom };

const MAX_DEPTH = 12;
const MAX_REPEATS = 64;
const MAX_ROUNDS = 16;

// "has 3 planks" and "has 4 planks" are the same pursuit as far as cycles go.
const pursuit = (atom: Atom): string => (atom.kind === 'has' ? `has:${atom.item}` : JSON.stringify(atom));

const prerequisites = (action: Action, s: State, know: Knowledge): Condition[] => {
    const needs = operatorOf(action).needs(action, s, know);
    return [...needs.requires, ...Object.entries(needs.consumes).map(([item, n]): Condition => ({ kind: 'has', item, count: n }))];
};

/** Rough effort to make a condition true, without simulating anything. Infinity when there is no way. */
function estimate(c: Condition, s: State, know: Knowledge, pursued: readonly string[]): number {
    if (holds(c, s, know)) return 0;
    if (c.kind === 'all') return c.of.reduce((sum, sub) => sum + estimate(sub, s, know, pursued), 0);
    const name = pursuit(c);
    if (pursued.length >= MAX_DEPTH || pursued.includes(name)) return Infinity;
    const inner = [...pursued, name];
    let best = Infinity;
    for (const operator of allOperators()) {
        for (const action of operator.propose(c, s, know)) best = Math.min(best, actionCost(action, s, know, inner));
    }
    return best;
}

function actionCost(action: Action, s: State, know: Knowledge, pursued: readonly string[]): number {
    let cost = operatorOf(action).cost(action, s, know);
    for (const need of prerequisites(action, s, know)) {
        cost += estimate(need, s, know, pursued);
        if (cost === Infinity) break;
    }
    return cost;
}

/** True when the actions can be run in this order from this state and leave the goal true. */
function works(actions: readonly Action[], goal: Condition, state: State, know: Knowledge): boolean {
    const s = structuredClone(state);
    for (const action of actions) {
        if (!prerequisites(action, s, know).every(need => holds(need, s, know))) return false;
        operatorOf(action).apply(action, s, know);
    }
    return holds(goal, s, know);
}

/**
 * Do in one go what the backward search found in several: three trips to the same tree
 * become one. A later action is folded into an earlier one of the same kind whenever the
 * plan still works afterwards.
 */
function compress(actions: readonly Action[], goal: Condition, state: State, know: Knowledge): Action[] {
    let plan = [...actions];
    for (let later = 1; later < plan.length; later++) {
        for (let earlier = 0; earlier < later; earlier++) {
            const a = plan[earlier]!;
            const b = plan[later]!;
            if (a.op !== b.op) continue;
            const merged = operatorOf(a).merge?.(a, b);
            if (!merged) continue;
            const candidate = plan.filter((_, index) => index !== later);
            candidate[earlier] = merged;
            if (works(candidate, goal, state, know)) {
                plan = candidate;
                later--;
                break;
            }
        }
    }
    return plan;
}

export function plan(goal: Condition, state: State, know: Knowledge): PlanResult {
    const sim = structuredClone(state);
    const actions: Action[] = [];
    const pursued: string[] = [];

    const achieve = (c: Condition): Atom | null => {
        if (holds(c, sim, know)) return null;
        if (c.kind === 'all') {
            // Gather the materials of everything to be placed first, in one go.
            const demand: Record<string, number> = {};
            for (const atom of atoms(c)) {
                if (atom.kind === 'block' && atom.block !== 'air' && !holds(atom, sim, know)) demand[atom.block] = (demand[atom.block] ?? 0) + 1;
            }
            for (const [item, n] of Object.entries(demand)) {
                const stuck = achieve({ kind: 'has', item, count: n });
                if (stuck) return stuck;
            }
            // Reaching a later part may undo an earlier one: go round again, a few times at most.
            // A part that cannot be done yet (a block with nothing to rest on) is left for the next round,
            // when the parts around it are there. The rounds stop when one brings nothing new.
            let firstStuck: Atom | null = null;
            for (let round = 0; round < MAX_ROUNDS && !holds(c, sim, know); round++) {
                const before = actions.length;
                firstStuck = null;
                for (const sub of c.of) {
                    const stuck = achieve(sub);
                    firstStuck ??= stuck;
                }
                if (actions.length === before) break;
            }
            return holds(c, sim, know) ? null : (firstStuck ?? atoms(c).find(atom => !holds(atom, sim, know)) ?? null);
        }

        const name = pursuit(c);
        if (pursued.includes(name) || pursued.length >= MAX_DEPTH) return c;
        pursued.push(name);
        try {
            for (let repeat = 0; !holds(c, sim, know); repeat++) {
                if (repeat >= MAX_REPEATS) return c;
                let chosen: Action | undefined;
                let hopeless: Action | undefined;
                let cheapest = Infinity;
                for (const operator of allOperators()) {
                    for (const action of operator.propose(c, sim, know)) {
                        const cost = actionCost(action, sim, know, pursued);
                        hopeless ??= action;
                        if (cost < cheapest) {
                            chosen = action;
                            cheapest = cost;
                        }
                    }
                }
                // No way at all: go down the first one anyway, to name what is really missing.
                chosen ??= hopeless;
                if (!chosen) return c;
                const stuck = perform(chosen);
                if (stuck) return stuck;
            }
            return null;
        } finally {
            pursued.pop();
        }
    };

    const perform = (action: Action): Atom | null => {
        for (let round = 0; round < 3; round++) {
            const unmet = prerequisites(action, sim, know).filter(need => !holds(need, sim, know));
            if (unmet.length === 0) break;
            for (const need of unmet) {
                const stuck = achieve(need);
                if (stuck) return stuck;
            }
        }
        const stillUnmet = prerequisites(action, sim, know).flatMap(atoms).find(need => !holds(need, sim, know));
        if (stillUnmet) return stillUnmet;
        operatorOf(action).apply(action, sim, know);
        actions.push(action);
        return null;
    };

    const stuck = achieve(goal);
    if (stuck) return { ok: false, stuck };
    return { ok: true, actions: compress(actions, goal, state, know) };
}


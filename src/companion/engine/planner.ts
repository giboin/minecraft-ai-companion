// The one planner: given a condition and a state, the actions that make the condition true.
// It works backwards (what is missing? which action gives it? what does that action need?)
// on a simulated copy of the state, so that what one step uses up is no longer there for
// the next. It knows no item, no mob and no block: all of that is in the operators.
import { type Action, AIR, type Atom, atoms, type Condition, has, held, holds, type Knowledge, type State } from './model.ts';
import { allOperators, isMadeByUse, operatorOf } from './operators.ts';

export type PlanResult =
    | { readonly ok: true; readonly actions: readonly Action[] }
    /** `stuck` is the condition nothing can bring about; `actions` is what can be done all the same. */
    | { readonly ok: false; readonly stuck: Atom; readonly actions: readonly Action[] };

/**
 * How deep a chain of needs is followed. Netherite down to the first wooden pickaxe is fifteen links since copper tools
 * came between wood and iron: cut at fourteen, the player was told netherite needs diamonds, rather than the Nether.
 * Not much more: the search grows fast with it (at twenty, a test that takes seconds ran for minutes).
 */
const MAX_DEPTH = 16;
const MAX_REPEATS = 64;
const MAX_ROUNDS = 16;

// "has 3 planks" and "has 4 planks" are the same pursuit as far as cycles go.
function pursuit(atom: Atom): string {
    switch (atom.kind) {
        case 'has':
            return `has:${atom.items.join('|')}${atom.bearing ? `@${atom.bearing.join('+')}` : ''}`;
        case 'block':
            return `block:${atom.at.x},${atom.at.y},${atom.at.z}:${atom.blocks.join('|')}`;
        case 'support':
        case 'off':
            return `${atom.kind}:${atom.cell.x},${atom.cell.y},${atom.cell.z}`;
        case 'sees':
            return `sees:${atom.what.join('|')}`;
        case 'station':
            return `station:${atom.block}`;
        default:
            return JSON.stringify(atom);
    }
}

const prerequisites = (action: Action, s: State, know: Knowledge): Condition[] => {
    const needs = operatorOf(action).needs(action, s, know);
    // What is used up comes first: gathering it may take the bot far away, and a crafting table
    // is only worth putting down once everything to craft with is in the bags.
    return [...Object.entries(needs.consumes).map(([item, n]) => has([item], n)), ...needs.requires];
};

/**
 * The ways an operator proposes for a condition, less those that use up as much of what is
 * sought as they make: cooking meat to have more to eat leaves as much to eat as before.
 */
function proposalsFor(c: Atom, s: State, know: Knowledge): Action[] {
    const all = allOperators().flatMap(operator => operator.propose(c, s, know));
    // What has to bear given enchantments comes only from a way that looks for them: any other gives an item bearing who knows what.
    const proposals = c.kind === 'has' && c.bearing ? all.filter(action => 'bearing' in action && action.bearing !== undefined) : all;
    if (c.kind !== 'has') return proposals;
    return proposals.filter(action => {
        const consumes = operatorOf(action).needs(action, s, know).consumes;
        if (!Object.keys(consumes).some(item => c.items.includes(item))) return true;
        const after = structuredClone(s);
        for (const [item, n] of Object.entries(consumes)) after.inventory[item] = (after.inventory[item] ?? 0) + n;
        const before = held(after, c.items);
        operatorOf(action).apply(action, after, know);
        return held(after, c.items) > before;
    });
}

/**
 * Rough effort to make conditions true in one given state, without simulating anything.
 * Valid as long as the state does not change: the planner makes a new one after each action.
 */
class Estimator {
    private readonly s: State;
    private readonly know: Knowledge;
    private readonly memo = new Map<string, number>();
    private cycleCuts = 0;

    constructor(s: State, know: Knowledge) {
        this.s = s;
        this.know = know;
    }

    /** Infinity when there is no way. */
    condition(c: Condition, pursued: readonly string[]): number {
        if (c.kind === 'all') return c.of.reduce((sum, sub) => sum + this.condition(sub, pursued), 0);
        const name = pursuit(c);
        // Using up what is being sought is no way to get more of it, even when enough is carried
        // to start: nine raw iron make a block, which gives the same nine back.
        if (pursued.includes(name)) {
            this.cycleCuts++;
            return Infinity;
        }
        if (holds(c, this.s, this.know)) return 0;
        if (pursued.length >= MAX_DEPTH) {
            this.cycleCuts++;
            return Infinity;
        }
        const memoKey = c.kind === 'has' ? `${name}:${c.count}` : name;
        const known = this.memo.get(memoKey);
        if (known !== undefined) return known;

        const cutsBefore = this.cycleCuts;
        const inner = [...pursued, name];
        let best = Infinity;
        for (const action of proposalsFor(c, this.s, this.know)) best = Math.min(best, this.action(action, inner));
        // "No way" found while cutting a cycle depends on the path taken: do not reuse it. A way
        // that was found stands, even if a cut hid a cheaper one: this is an estimate.
        if (best !== Infinity || this.cycleCuts === cutsBefore) this.memo.set(memoKey, best);
        return best;
    }

    action(action: Action, pursued: readonly string[]): number {
        let cost = operatorOf(action).cost(action, this.s, this.know);
        for (const need of prerequisites(action, this.s, this.know)) {
            cost += this.condition(need, pursued);
            if (cost === Infinity) break;
        }
        return cost;
    }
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
            const demand = new Map<string, { blocks: readonly string[]; count: number }>();
            for (const atom of atoms(c)) {
                if (atom.kind !== 'block' || atom.blocks.includes(AIR) || holds(atom, sim, know)) continue;
                // Nor what a use can make there (water poured from a bucket, over the kelp of a pond): what else the cell
                // would take (kelp grown up into it) is no item to carry, and gathering it would be for nothing.
                if (atom.blocks.some(block => isMadeByUse(block, know))) continue;
                // What is to be carried is what the block is put down with: seeds for wheat, not wheat.
                const carried = atom.blocks.map(block => know.placedWith[block] ?? block);
                const name = carried.join('|');
                demand.set(name, { blocks: carried, count: (demand.get(name)?.count ?? 0) + 1 });
            }
            // What cannot be gathered is left to its own cell: either something other than placing
            // makes it (a portal is lit), or that cell will say what is missing.
            for (const { blocks, count } of demand.values()) achieve(has(blocks, count));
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
            // What is left hangs in mid-air and no neighbour will come: go round again, shoring up from the ground.
            if (!holds(c, sim, know) && firstStuck?.kind === 'support' && !sim.lastResort) {
                sim.lastResort = true;
                return achieve(c);
            }
            return holds(c, sim, know) ? null : (firstStuck ?? atoms(c).find(atom => !holds(atom, sim, know)) ?? null);
        }

        const name = pursuit(c);
        if (pursued.includes(name) || pursued.length >= MAX_DEPTH) return c;
        pursued.push(name);
        try {
            for (let repeat = 0; !holds(c, sim, know); repeat++) {
                if (repeat >= MAX_REPEATS) return c;
                const proposals = proposalsFor(c, sim, know);
                let chosen: Action | undefined = proposals[0];
                const hopeless = proposals[0];
                // One way only (a cell to dig, a field to till): nothing to weigh.
                if (proposals.length > 1) {
                    const estimator = new Estimator(sim, know);
                    chosen = undefined;
                    let cheapest = Infinity;
                    for (const action of proposals) {
                        const cost = estimator.action(action, pursued);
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
            const pending = prerequisites(action, sim, know).filter(need => !holds(need, sim, know));
            if (pending.length === 0) break;
            for (const need of pending) {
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
    if (stuck) return { ok: false, stuck, actions };
    return { ok: true, actions: compress(actions, goal, state, know) };
}

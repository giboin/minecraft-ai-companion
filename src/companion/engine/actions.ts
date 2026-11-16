// What an action is, said in words: its key between two attempts, how it reads in a plan, what
// the player hears it was after, and what to look for while exploring for it. Plus the two
// orderings the engine applies to a plan before doing its first action.
import type { StepInfo } from '../types.ts';
import { indexOf } from './knowledge.ts';
import { type Action, AIR, cellAt, type Condition, count, type Knowledge, neighbours, type Pos, type State } from './model.ts';
import { relevantKinds } from './perception.ts';

/** Two actions with the same key are the same attempt, whatever the quantities. */
export function actionKey(action: Action): string {
    switch (action.op) {
        case 'craft':
            return `craft:${action.recipe}`;
        case 'mine':
        case 'hunt':
            return `${action.op}:${action.item}`;
        case 'smelt':
            return `smelt:${action.output}`;
        case 'give':
        case 'store':
            return `${action.op}:${action.item}`;
        case 'place':
        case 'dig':
            return 'cells';
        case 'use':
            return action.at === null ? `use:${action.use}` : 'cells';
        default:
            return action.op;
    }
}

const STAYS_PUT = new Set<Action['op']>(['craft', 'smelt', 'put', 'collect']);

/**
 * Tilled earth with nothing sown on it turns back to dirt before long, unless water is near,
 * and the water may well come last. So a seed goes down as soon as there is tilled earth for
 * it: a planned sowing that can be done right now comes first.
 */
export function sowFirst(actions: readonly Action[], s: State, know: Knowledge): readonly Action[] {
    const ready = actions.findIndex(
        action =>
            action.op === 'place' &&
            know.placedWith[action.block] !== undefined &&
            cellAt(s, action.at) === AIR &&
            (know.growsOn[action.block] ?? []).includes(cellAt(s, { x: action.at.x, y: action.at.y - 1, z: action.at.z })) &&
            count(s, know.placedWith[action.block]!) > 0,
    );
    if (ready <= 0) return actions;
    return [actions[ready]!, ...actions.slice(0, ready), ...actions.slice(ready + 1)];
}

/**
 * A field in the order a player works it once the water is at hand: the ground first (holes
 * dug or filled, channels dug), then the water, poured once nothing is left open for it to run
 * into, then the tilling, then the sowing. Each kind of gesture comes in one go, without going
 * back and forth between the hoe and the seeds, and nothing tilled dries out on the way since
 * the water is already there. Without water in the bags (it is at the end of a long trip for
 * iron), or for a field with no water at all, this does nothing: then a seed goes in as soon
 * as it can (see `sowFirst`).
 * Only what can be done right now is brought forward: the item or the tool is in the bags.
 */
export function fieldOrder(actions: readonly Action[], s: State, know: Knowledge): readonly Action[] {
    const pours = (action: Action) => action.op === 'use' && action.at !== null && (know.uses[action.use]?.change?.into.includes('water') ?? false);
    // Ground is what something grows on (earth to fill a hole with); a fence or a wall keeps its place in the plan.
    const ground = new Set(Object.values(know.growsOn).flat());
    const phase = (action: Action): number | null => {
        if (action.op === 'dig') return 0;
        if (action.op === 'place') return know.placedWith[action.block] !== undefined ? 3 : ground.has(action.block) ? 0 : null;
        if (action.op === 'use' && action.at !== null) return pours(action) ? 1 : 2;
        return null;
    };
    const first = actions[0];
    if (!first || phase(first) === null) return actions;
    const water = actions.find(pours);
    const tools = (action: Action) => (action.op === 'use' ? (know.uses[action.use]?.tools ?? []) : []);
    // The water of the field already poured: a cell of the goal that is to hold water does.
    const poured = Object.values(s.cells).includes('water');
    if (!poured && (!water || !tools(water).some(tool => count(s, tool) > 0))) return actions;
    const ready = (action: Action): boolean => {
        if (action.op === 'place') return count(s, know.placedWith[action.block] ?? action.block) > 0;
        if (action.op === 'use') return tools(action).some(tool => count(s, tool) > 0);
        return true;
    };
    let best = 0;
    actions.forEach((action, index) => {
        const of = phase(action);
        if (of !== null && of < phase(actions[best]!)! && ready(action)) best = index;
    });
    return best === 0 ? actions : [actions[best]!, ...actions.slice(0, best), ...actions.slice(best + 1)];
}

/**
 * What only takes with water right beside its ground (sugar cane) waits for that water: the
 * channel is dug and filled by other actions of the plan, and water reaches its far end by
 * running down it. Until then such a sowing goes after everything else. `blockAt` reads the
 * world: running water is not a state the planner keeps.
 */
export function waterFirst(actions: readonly Action[], know: Knowledge, blockAt: (at: Pos) => string | null): readonly Action[] {
    const waiting = (action: Action): boolean => {
        if (action.op !== 'place' || !know.wetBeside.includes(action.block)) return false;
        const ground = { ...action.at, y: action.at.y - 1 };
        return !neighbours(ground).some(p => p.y === ground.y && blockAt(p) === 'water');
    };
    if (!actions[0] || !waiting(actions[0])) return actions;
    return [...actions.filter(action => !waiting(action)), ...actions.filter(waiting)];
}

/**
 * A station taken back only to be put down again before the bot goes anywhere stays where it
 * is. The plan is right on paper (the table is counted in the bags, then used), but carried
 * out one action at a time it would pick the table up and put it down for ever.
 */
export function withoutChurn(actions: readonly Action[]): readonly Action[] {
    let plan = actions;
    for (;;) {
        const first = plan[0];
        if (first?.op !== 'collect') return plan;
        const again = plan.findIndex((action, index) => index > 0 && action.op === 'put' && action.block === first.block);
        if (again < 0 || !plan.slice(1, again).every(action => STAYS_PUT.has(action.op))) return plan;
        plan = plan.filter((_, index) => index !== 0 && index !== again);
    }
}

export function describeAction(action: Action, know: Knowledge): string {
    switch (action.op) {
        case 'craft':
            return `craft ${know.recipes[action.recipe]?.item ?? '?'} x${action.times}`;
        case 'mine':
            return `mine ${action.item} x${action.count}`;
        case 'smelt':
            return `smelt ${action.output} x${action.count}`;
        case 'hunt':
            return `hunt ${action.item} x${action.count}`;
        case 'explore':
            return action.what.length > 0 ? `explore for ${action.what[0]}` : 'explore';
        case 'prospect':
            return `dig for ${action.what[0] ?? 'ore'}`;
        case 'place':
        case 'put':
            return `place ${action.block}`;
        case 'collect':
            return `take back ${action.block}`;
        case 'use': {
            const entry = know.uses[action.use];
            const tool = entry?.tools[0] ?? '?';
            return action.at === null && entry && entry.on !== 'any' ? `use ${tool} on ${entry.on[0]}` : `use ${tool}`;
        }
        case 'useOnEntity': {
            const entry = know.entityUses[action.use];
            return `use ${entry?.tools[0] ?? '?'} on ${entry?.on ?? '?'}`;
        }
        case 'consume':
            return `eat ${action.item}`;
        case 'give':
        case 'store':
            return `${action.op} ${action.item} x${action.count}`;
        default:
            return action.op;
    }
}

/** What the player hears about a failure: the thing the action was after. */
export function subjectOf(action: Action, fallback: string | undefined, know: Knowledge): string {
    if (fallback !== undefined && (action.op === 'place' || action.op === 'dig' || action.op === 'move')) return fallback;
    switch (action.op) {
        case 'craft':
            return know.recipes[action.recipe]?.item ?? 'it';
        case 'mine':
        case 'hunt':
        case 'give':
        case 'store':
            return action.item;
        case 'smelt':
            return action.output;
        case 'move':
            return action.to !== 'self' && 'player' in action.to ? action.to.player : 'there';
        default:
            return fallback ?? 'it';
    }
}

export function stepInfo(action: Action, know: Knowledge): StepInfo | null {
    switch (action.op) {
        case 'craft':
            return { kind: 'craft', item: know.recipes[action.recipe]?.item ?? '', count: action.times };
        case 'mine':
        case 'hunt':
            return { kind: action.op, item: action.item, count: action.count };
        case 'smelt':
            return { kind: 'smelt', item: action.output, count: action.count };
        default:
            return null;
    }
}

/** What to look for while exploring: what the plan named, and anything else that would do. */
export function searchFor(
    action: Action,
    goal: Condition,
    state: State,
    know: Knowledge,
): { kinds: readonly string[]; what: 'blocks' | 'mobs'; level: number | null } {
    const named =
        action.op === 'explore' || action.op === 'prospect' ? action.what : action.op === 'hunt' ? [action.mob] : action.op === 'mine' ? [action.block] : [];
    if (named.length === 0) return { kinds: [], what: 'blocks', level: null };
    // Ore is dug for, at the height where it is found: any block giving the same thing ends the search.
    const ore = named.find(kind => know.underground[kind] !== undefined);
    if (ore !== undefined) {
        const same = know.drops.filter(drop => named.includes(drop.block)).map(drop => drop.item);
        const alike = know.drops.filter(drop => same.includes(drop.item) && know.underground[drop.block] !== undefined).map(drop => drop.block);
        return { kinds: [...new Set([...named, ...alike])], what: 'blocks', level: know.underground[ore] ?? 0 };
    }
    const relevant = relevantKinds([goal], know);
    const mobs = named.some(kind => know.mobs[kind] !== undefined);
    // Any wood will do when the plan says "cherry": stop on whatever useful comes in sight,
    // the next plan takes the cheapest way with it.
    // For animals, only those that give the thing being hunted: a cow is no help to someone after wool.
    const sameDrop = action.op === 'hunt' ? (indexOf(know).hunted.get(action.item) ?? []) : named;
    const others = (mobs ? sameDrop : relevant.blocks).filter(kind => state.visible[kind] === undefined);
    return { kinds: [...new Set([...named, ...others])], what: mobs ? 'mobs' : 'blocks', level: null };
}

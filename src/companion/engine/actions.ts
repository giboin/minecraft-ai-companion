// What an action is, said in words: its key between two attempts, how it reads in a plan, what
// the player hears it was after, and what to look for while exploring for it. Plus what the
// engine does with a plan before its first action: keep to the course taken, and the orderings left.
import type { StepInfo } from '../types.ts';
import { dropChance, indexOf } from './knowledge.ts';
import { type Action, type Condition, count, holds, type Knowledge, neighbours, type Pos, type State } from './model.ts';
import { LEFT_BY_SOMEONE, operatorOf } from './operators.ts';
import { relevantKinds } from './perception.ts';
import { scarceKind } from '../scarce.ts';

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
        case 'slay':
            return `slay:${action.mob}`;
        case 'tame':
            return `tame:${action.mob}`;
        case 'give':
        case 'store':
        case 'take':
        case 'gather':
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

/** What is done where the bot stands: the stations put down around it stay put for it. */
export const STAYS_PUT: ReadonlySet<Action['op']> = new Set<Action['op']>(['craft', 'smelt', 'put', 'collect', 'enchant', 'anvil', 'grindstone', 'brew', 'smith']);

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

/** An action without its quantities: the same step of a plan, however much of it is left. */
function stepIdentity(action: Action): string {
    const { count: _count, times: _times, fuelCount: _fuel, total: _total, pairs: _pairs, ...identity } = action as Action & Record<string, unknown>;
    return JSON.stringify(identity);
}

/** Can the action be done now: what it requires holds and what it uses up is in the bags. */
export function ready(action: Action, s: State, know: Knowledge): boolean {
    const needs = operatorOf(action).needs(action, s, know);
    return needs.requires.every(condition => holds(condition, s, know)) && Object.entries(needs.consumes).every(([item, n]) => count(s, item) >= n);
}

/**
 * Keep to the course already taken. The plan made afresh after each gesture says what is still to
 * do; the order is the one the bot started on: the next step of that earlier plan that is still
 * in the fresh one comes first when it can be done now. Without that, two plans that cost the same
 * take turns, and each gesture undoes the one before (a table put down, taken back, put down).
 * When that next step cannot be done yet, the fresh order is taken up: looking further down the
 * course would pull ahead a step that is always ready (a walk about for water) over the one
 * that was next (the diamonds in sight), and send the bot away from it.
 */
export function keepCourse(course: readonly Action[], fresh: readonly Action[], s: State, know: Knowledge): readonly Action[] {
    for (const step of course) {
        const identity = stepIdentity(step);
        const match = fresh.find(action => stepIdentity(action) === identity);
        if (!match) continue;
        if (!ready(match, s, know)) return fresh;
        if (match === fresh[0]) return fresh;
        const reordered = [match, ...fresh.filter(action => action !== match)];
        // A station put down just before the bot walks off is packed up at once: not pulled ahead for that.
        if (match.op === 'put' && reordered[1] !== undefined && !STAYS_PUT.has(reordered[1].op)) return fresh;
        return reordered;
    }
    return fresh;
}

/**
 * A station taken back only to be put down again before the bot goes anywhere stays where it
 * is. The plan is right on paper (the table is counted in the bags, then used), but carried
 * out one action at a time it would pick the table up and put it down for ever. Once a course is
 * taken, `keepCourse` holds it; this covers the first plan of a task. The planner itself should see
 * that taking the table early breaks a step that needs it standing (a threat to a causal link):
 * until it does, this stays, and it is the only reordering of that kind left with `waterFirst` and `pairsFirst`.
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

/** About how long one catch of a fishing rod takes: a bite after five to thirty seconds, and the cast. */
const CATCH_SECONDS = 25;
/** About how long one kill of a creature farmed for a drop of luck takes, the walk to the next one counted. */
export const KILL_SECONDS = 20;
/** A step of a plan expected to take longer than this is told to the player, who agrees to it first. */
export const LONG_MINUTES = 10;

/**
 * The slow part of a plan, when there is one: a step whose length is a matter of luck rather than of distance (fishing
 * for one catch in a hundred), with the minutes it should take. Null when no step of it takes long.
 */
export function slowPart(actions: readonly Action[], know: Knowledge, looting = 0): { readonly item: string; readonly minutes: number; readonly how: string; readonly mob?: string } | null {
    for (const action of actions) {
        // A kill that only drops it by luck (a wither skeleton's skull): as many kills as the chance asks, looting counted.
        if (action.op === 'hunt') {
            const chance = dropChance(know.mobs[action.mob] ?? { health: 0, drops: {} }, action.item, looting);
            if (chance === undefined) continue;
            const minutes = Math.round((Math.ceil(action.count / chance) * KILL_SECONDS) / 60);
            if (minutes >= LONG_MINUTES) return { item: action.item, minutes, how: `hunting ${action.mob.replaceAll('_', ' ')}s, about one kill in ${Math.round(1 / chance)} dropping one`, mob: action.mob };
            continue;
        }
        if (action.op !== 'fish') continue;
        const perCatch = know.caught[action.item]?.perCatch ?? 1;
        const catches = Math.ceil(action.count / perCatch);
        const minutes = Math.round((catches * CATCH_SECONDS) / 60);
        if (minutes >= LONG_MINUTES) return { item: action.item, minutes, how: `fishing, about one catch in ${Math.round(1 / perCatch)} being one` };
    }
    return null;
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
        case 'slay':
            return `kill ${action.mob.replaceAll('_', ' ')} x${action.count}`;
        case 'tame':
            return `tame ${action.mob.replaceAll('_', ' ')} x${action.count}`;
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
            if (entry?.barter) return `barter ${entry.tools[0] ?? '?'} with a ${entry.on} for ${action.item}`;
            if (entry?.inSight) return `buy ${action.item} from a ${entry.on}`;
            return entry?.trade ? `trade ${Object.keys(entry.takes)[0] ?? '?'} with a ${entry.on}` : `use ${entry?.tools[0] ?? '?'} on ${entry?.on ?? '?'}`;
        }
        case 'consume':
            return `eat ${action.item}`;
        case 'fish':
            return `fish for ${action.item} x${action.count}`;
        case 'cross':
            return `cross a portal to ${action.dimension.replaceAll('_', ' ')}`;
        case 'fill':
            return `put ${action.eyes} eye(s) of ender in the End portal`;
        case 'topple':
            return `bring the ${action.block.replaceAll('_', ' ')} down onto a ${action.onto} and pick it up`;
        case 'summon':
            return `build the ${action.mob.replaceAll('_', ' ')} and wake it`;
        case 'raid':
            return `start a raid on the village and fight it to its end for ${action.item} (${action.raids} raid${action.raids > 1 ? 's' : ''})`;
        case 'trial':
            return `make the trial chambers ominous, beat their spawners and open their ominous vaults for ${action.item}`;
        case 'loose':
            return `let the ${action.mob.replaceAll('_', ' ')} kill animals for ${action.count} ${action.item}, then fight it`;
        case 'bottle':
            return `fill ${action.count} ${know.bottled[action.item]?.with ?? 'bottle'} with ${action.item} in the clouds the ${know.bottled[action.item]?.of.replaceAll('_', ' ') ?? 'creature'} leaves`;
        case 'delve':
            return 'go down into the stronghold';
        case 'give':
        case 'store':
            return `${action.op} ${action.item} x${action.count}`;
        case 'take':
            return `take ${action.item} x${action.count} from a chest`;
        case 'gather':
            return `pick up ${action.item} x${action.count} lying around`;
        case 'herd':
            return `herd ${action.mob} x${action.count}`;
        case 'breed':
            return `breed ${action.mob} x${action.pairs}`;
        case 'enchant':
            return `enchant ${action.item} x${action.times}`;
        case 'grind':
            return `kill at the xp farm up to level ${action.level}`;
        case 'anvil':
            return `anvil ${action.item} with ${action.with}`;
        case 'grindstone':
            return `grindstone ${action.item}`;
        case 'brew':
            return `brew ${action.count} ${action.from} with ${action.steps.join(', then ')} into ${action.gives}`;
        case 'smith':
            return `upgrade ${action.count} ${action.base} into ${action.gives} at a smithing table`;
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
        case 'take':
        case 'gather':
        case 'fish':
            return action.item;
        case 'smelt':
            return action.output;
        case 'move':
            return action.to !== 'self' && 'player' in action.to ? action.to.player : 'there';
        case 'herd':
        case 'breed':
        case 'slay':
        case 'tame':
            return action.mob;
        case 'fill':
            return 'end portal';
        case 'topple':
            return action.block;
        case 'summon':
            return action.mob;
        case 'raid':
            return action.item;
        case 'trial':
            return action.item;
        case 'bottle':
            return action.item;
        case 'loose':
            return action.item;
        case 'enchant':
            return action.item;
        case 'grind':
            return 'the xp farm';
        case 'anvil':
        case 'grindstone':
            return action.item;
        case 'brew':
        case 'smith':
            return action.gives;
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
    // What is to be killed is looked for as itself, and nothing else does instead.
    if (action.op === 'slay' || action.op === 'tame') return { kinds: [action.mob], what: 'mobs', level: null };
    const usedOn = action.op === 'use' && action.at === null ? know.uses[action.use]?.on : undefined;
    const named =
        action.op === 'explore' || action.op === 'prospect'
            ? action.what
            : action.op === 'hunt'
              ? [action.mob]
              : action.op === 'mine'
                ? [action.block]
                : action.op === 'fish'
                  ? ['water']
                  : Array.isArray(usedOn)
                  ? usedOn
                  : [];
    if (named.length === 0) return { kinds: [], what: 'blocks', level: null };
    // Ore is dug for, at the height where it is found: any block giving the same thing ends the search.
    const ore = named.find(kind => know.underground[kind] !== undefined);
    if (ore !== undefined) {
        const same = know.drops.filter(drop => named.includes(drop.block)).map(drop => drop.item);
        const alike = know.drops.filter(drop => same.includes(drop.item) && know.underground[drop.block] !== undefined).map(drop => drop.block);
        return { kinds: [...new Set([...named, ...alike])], what: 'blocks', level: know.underground[ore] ?? 0 };
    }
    const relevant = relevantKinds([goal], know);
    // A villager is no animal to hunt, but it is looked for as a creature all the same: it is what the trade is made with.
    const mobs = named.some(kind => know.mobs[kind] !== undefined || know.entityUses.some(use => use.on === kind));
    // Any wood will do when the plan says "cherry": stop on whatever useful comes in sight,
    // the next plan takes the cheapest way with it.
    // For animals, only those that give the thing being hunted: a cow is no help to someone after wool.
    const sameDrop = action.op === 'hunt' ? (indexOf(know).hunted.get(action.item) ?? []) : named;
    // Meat is meat: hunting one animal for food, any animal that gives food will do. Looking for
    // rabbits only, on a plain full of cows, ended the task with "no rabbit found".
    const feeds = (mob: string) => Object.keys(know.mobs[mob]?.drops ?? {}).some(item => know.foods[item] !== undefined);
    const food = mobs && sameDrop.some(feeds) ? Object.keys(know.mobs).filter(feeds) : [];
    // Only what is found by walking about: an ore glimpsed in a cliff, or the cobblestone of the
    // bot's own stairs, would cut every hop short with nothing the next plan can walk to.
    const walkedTo = (kind: string) => know.underground[kind] === undefined && !LEFT_BY_SOMEONE.has(kind);
    // A rarity's block (the spawner of trial chambers) is looked for alone: a log glimpsed on the way, wanted for some blade the
    // plan makes later, cut the hops of the far search short, and sent its walk back to where wood was cut instead.
    const rare = !mobs && named.some(kind => scarceKind(kind) !== undefined);
    const others = (mobs ? [...sameDrop, ...food] : rare ? [] : relevant.blocks.filter(walkedTo)).filter(kind => state.visible[kind] === undefined);
    return { kinds: [...new Set([...named, ...others])], what: mobs ? 'mobs' : 'blocks', level: null };
}

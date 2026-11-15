// The prototype model plugged into the real game: knowledge read from the game data,
// a state perceived through the WorldView port, and actions carried out by the gestures
// the companion already has. Reached with the `!model` debug command.
import type { GameData, Skills, SkillOutcome, WorldView } from '../types.ts';
import { Agent } from './loop.ts';
import { type Action, type Atom, atoms, type Condition, key, type Knowledge, locate, type Mob, neighbours, type Pos, type Recipe, type State } from './model.ts';

// What minecraft-data does not say.
const MOB_STATS: Readonly<Record<string, { health: number; damage: number; hostile: boolean }>> = {
    cow: { health: 10, damage: 0, hostile: false },
    mooshroom: { health: 10, damage: 0, hostile: false },
    pig: { health: 10, damage: 0, hostile: false },
    sheep: { health: 8, damage: 0, hostile: false },
    chicken: { health: 4, damage: 0, hostile: false },
    rabbit: { health: 3, damage: 0, hostile: false },
};
const WEAPONS = { wooden_sword: 4, stone_sword: 5, iron_sword: 6, diamond_sword: 7 };

export function liveKnowledge(data: GameData): Knowledge {
    const recipes: Recipe[] = [];
    const drops: { block: string; item: string; tools: readonly string[] }[] = [];
    const mobDrops: Record<string, Record<string, number>> = {};
    for (const item of data.itemNames()) {
        for (const recipe of data.recipes(item)) {
            recipes.push({ item, count: recipe.resultCount, ingredients: recipe.ingredients, table: recipe.needsTable });
        }
        for (const source of data.blockSources(item)) drops.push({ block: source.block, item, tools: source.tools });
        for (const source of data.mobSources(item)) (mobDrops[source.mob] ??= {})[item] = source.yield;
    }
    const mobs: Record<string, Mob> = {};
    for (const [kind, stats] of Object.entries(MOB_STATS)) mobs[kind] = { ...stats, drops: mobDrops[kind] ?? {} };
    return { recipes, drops, mobs, weapons: WEAPONS, foods: {} };
}

/** Every block type the planner may ask about for this goal: what its items are made of, all the way down. */
export function relevantBlocks(goal: Condition, know: Knowledge): string[] {
    const blocks = new Set<string>();
    const seen = new Set<string>();
    const queue: string[] = [];
    for (const atom of atoms(goal)) {
        if (atom.kind === 'has') queue.push(atom.item);
        if (atom.kind === 'block' && atom.block !== 'air') queue.push(atom.block);
        if (atom.kind === 'reach') queue.push(atom.block);
    }
    for (let item = queue.pop(); item !== undefined; item = queue.pop()) {
        if (seen.has(item)) continue;
        seen.add(item);
        for (const recipe of know.recipes) {
            if (recipe.item !== item) continue;
            queue.push(...Object.keys(recipe.ingredients));
            if (recipe.table) queue.push('crafting_table');
        }
        for (const drop of know.drops) {
            if (drop.item !== item) continue;
            blocks.add(drop.block);
            if (drop.tools[0] !== undefined) queue.push(drop.tools[0]);
        }
    }
    return [...blocks];
}

/** The state the planner works from, read from the game. */
export function perceive(goal: Condition, know: Knowledge, world: WorldView, player: string): State {
    const at = world.position();
    const blocks: Record<string, string> = {};
    const look = (p: Pos): void => {
        const name = world.blockAt(p);
        if (name !== null && !/^(cave_|void_)?air$/.test(name)) blocks[key(p)] = name;
    };
    // The cells the goal talks about, and the ones around the bot it may step or build into.
    for (const atom of atoms(goal)) {
        if (atom.kind !== 'block') continue;
        look(atom.at);
        // What a block to place could rest against.
        if (atom.block !== 'air') neighbours(atom.at).forEach(look);
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        look({ x: at.x + dx, y: at.y, z: at.z + dz });
        look({ x: at.x + dx, y: at.y + 1, z: at.z + dz });
        look({ x: at.x + dx, y: at.y - 1, z: at.z + dz });
    }
    const table = world.nearestBlock(['crafting_table']);
    if (table) blocks[key(table)] = 'crafting_table';

    const nearby = world.surroundings().nearbyBlocks;
    const playerAt = world.playerPosition(player);
    return {
        at,
        health: world.vitals().health,
        inventory: { ...world.inventory() },
        blocks,
        entities: world.nearbyMobs(Object.keys(know.mobs)).map(mob => ({ id: mob.id, kind: mob.kind, at: mob.position, health: know.mobs[mob.kind]!.health })),
        players: playerAt ? { [player]: playerAt } : {},
        visible: relevantBlocks(goal, know).filter(block => nearby.has(block)),
        assumed: [],
    };
}

export function describe(action: Action, know: Knowledge): string {
    const cell = (p: Pos) => `${p.x} ${p.y} ${p.z}`;
    switch (action.op) {
        case 'craft':
            return `craft ${know.recipes[action.recipe]!.item} x${action.times}`;
        case 'mine':
            return `mine ${action.block} x${action.count}`;
        case 'explore':
            return `explore for ${action.what}`;
        case 'place':
            return `place ${action.block} at ${cell(action.at)}`;
        case 'dig':
            return `dig ${cell(action.at)}`;
        case 'move':
            return `move`;
        case 'attack':
            return `attack ${action.kind}${action.weapon ? ` with ${action.weapon}` : ''}`;
        case 'retreat':
            return 'retreat';
        case 'eat':
            return `eat ${action.food}`;
    }
}

export const describeAtom = (atom: Atom): string =>
    atom.kind === 'has' ? `${atom.count} ${atom.item}` : atom.kind === 'sees' ? `a ${atom.what} in sight` : JSON.stringify(atom);

/** Carry one action out with the existing gestures. Null when no gesture is wired for it yet. */
function perform(action: Action, goal: Condition, state: State, know: Knowledge, skills: Skills): Promise<SkillOutcome> | null {
    switch (action.op) {
        case 'craft':
            return skills.craft(know.recipes[action.recipe]!.item, action.times);
        case 'mine':
            return skills.mine([action.block], action.item, action.count);
        case 'explore': {
            if (know.mobs[action.what]) return skills.explore([action.what], 'mobs');
            // Any wood will do when the plan says "cherry": stop on whatever useful block comes in sight,
            // the next plan will take the cheapest way with it.
            const others = relevantBlocks(goal, know).filter(block => !state.visible.includes(block));
            return skills.explore([...new Set([action.what, ...others])], 'blocks');
        }
        case 'place':
            return skills.build([{ ...action.at, block: action.block }]);
        case 'dig':
            return skills.build([{ ...action.at, block: 'air' }]);
        case 'move': {
            const goal = locate(action.to, state);
            return goal ? skills.goTo(goal) : null;
        }
        case 'attack': {
            const drop = Object.keys(know.mobs[action.kind]?.drops ?? {})[0];
            return drop === undefined ? null : skills.hunt([action.kind], drop, 1);
        }
        case 'retreat':
        case 'eat':
            return null;
    }
}

export interface LiveDeps {
    readonly know: Knowledge;
    readonly world: WorldView;
    readonly skills: Skills;
    readonly player: string;
    readonly say: (message: string) => void;
    readonly stopped: () => boolean;
}

const MAX_TURNS = 200;
/** The same action chosen this many times in a row means the world is not following the plan. */
const MAX_SAME_ACTION = 3;
const MAX_EXPLORE_HOPS = 8;
const PAUSE_MS = 600;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** The loop of the prototype against the real game: perceive, decide, act, again. */
export async function runLive(goal: Condition, deps: LiveDeps): Promise<void> {
    const { know, world, skills, player, say } = deps;
    const agent = new Agent(know, [{ name: 'request', priority: 1, condition: goal, standing: false }]);
    let last = '';
    let repeats = 0;
    let acted = 0;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
        if (deps.stopped()) return say(`[model] stopped after ${acted} action(s).`);
        const state = perceive(goal, know, world, player);
        const started = Date.now();
        const decision = agent.decide(state);
        const thinking = Date.now() - started;
        if (decision.kind === 'done') return say(`[model] done in ${acted} action(s).`);
        if (decision.kind === 'blocked') return say(`[model] blocked: no way to get ${describeAtom(decision.stuck)}.`);
        if (decision.kind === 'idle') return;

        const text = describe(decision.action, know);
        repeats = text === last ? repeats + 1 : 1;
        last = text;
        if (repeats > (decision.action.op === 'explore' ? MAX_EXPLORE_HOPS : MAX_SAME_ACTION)) return say(`[model] gave up: "${text}" changes nothing.`);
        say(`[model] ${text}`);
        console.log(`[model] ${text} (planned in ${thinking} ms)`);
        const gesture = perform(decision.action, goal, state, know, skills);
        if (!gesture) return say(`[model] no gesture wired for "${text}" yet.`);
        await gesture;
        acted++;
        await sleep(PAUSE_MS);
    }
    say(`[model] gave up after ${MAX_TURNS} turns.`);
}

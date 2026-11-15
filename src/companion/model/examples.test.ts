// Three requests of very different nature, run by the same planner and the same loop.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Agent, type Turn, type World } from './loop.ts';
import { shelter } from './methods/shelter.ts';
import { type Action, blockAt, type Condition, count, dist, type Entity, type Goal, holds, key, type Knowledge, type Pos, type State } from './model.ts';
import { operatorOf } from './operators.ts';
import { plan } from './planner.ts';

const KNOW: Knowledge = {
    recipes: [
        { item: 'oak_planks', count: 4, ingredients: { oak_log: 1 }, table: false },
        { item: 'stick', count: 4, ingredients: { oak_planks: 2 }, table: false },
        { item: 'crafting_table', count: 1, ingredients: { oak_planks: 4 }, table: false },
        { item: 'wooden_pickaxe', count: 1, ingredients: { oak_planks: 3, stick: 2 }, table: true },
        { item: 'stone_pickaxe', count: 1, ingredients: { cobblestone: 3, stick: 2 }, table: true },
        { item: 'stone_sword', count: 1, ingredients: { cobblestone: 2, stick: 1 }, table: true },
    ],
    drops: [
        { block: 'oak_log', item: 'oak_log', tools: [] },
        { block: 'stone', item: 'cobblestone', tools: ['wooden_pickaxe', 'stone_pickaxe'] },
    ],
    mobs: {
        cow: { health: 10, damage: 0, hostile: false, drops: { beef: 1 } },
        zombie: { health: 20, damage: 4, hostile: true, drops: { rotten_flesh: 1 } },
    },
    weapons: { stone_sword: 5 },
    foods: { cooked_beef: 8 },
};

const at = (x: number, z: number, y = 64): Pos => ({ x, y, z });

const GROUND = Object.fromEntries([-2, -1, 0, 1, 2].flatMap(x => [-2, -1, 0, 1, 2, 3, 4].map(z => [key(at(x, z, 63)), 'grass_block'])));

function state(partial: Partial<State>): State {
    partial = { ...partial, blocks: { ...GROUND, ...partial.blocks } };
    return { at: at(0, 0), health: 20, inventory: {}, blocks: {}, entities: [], players: {}, visible: [], assumed: [], ...partial };
}

/**
 * A small world that does not follow the plan to the letter: a blow only wounds, hostile
 * mobs walk up to the bot and hit it, and what is out of sight appears only once explored.
 */
class Sim implements World {
    readonly s: State;
    private hidden: { blocks: Record<string, string>; entities: Entity[] };
    lowestHealth = 20;

    constructor(s: State, hidden: { blocks?: Record<string, string>; entities?: Entity[] } = {}) {
        this.s = s;
        this.hidden = { blocks: hidden.blocks ?? {}, entities: hidden.entities ?? [] };
    }

    state(): State {
        return this.s;
    }

    run(action: Action): void {
        if (action.op === 'explore') {
            Object.assign(this.s.blocks, this.hidden.blocks);
            this.s.entities.push(...this.hidden.entities);
            this.hidden = { blocks: {}, entities: [] };
        } else if (action.op === 'attack') {
            const target = this.s.entities.find(e => e.id === action.entity);
            if (target) {
                target.health -= action.weapon === null ? 1 : KNOW.weapons[action.weapon]!;
                if (target.health <= 0) operatorOf(action).apply(action, this.s, KNOW);
            }
        } else {
            operatorOf(action).apply(action, this.s, KNOW);
        }
        this.tick();
    }

    private tick(): void {
        for (const mob of this.s.entities) {
            const kind = KNOW.mobs[mob.kind]!;
            if (!kind.hostile) continue;
            const d = dist(mob.at, this.s.at);
            if (d <= 2) this.s.health -= kind.damage;
            else mob.at = { x: Math.round(mob.at.x + (this.s.at.x - mob.at.x) / d), y: mob.at.y, z: Math.round(mob.at.z + (this.s.at.z - mob.at.z) / d) };
        }
        this.lowestHealth = Math.min(this.lowestHealth, this.s.health);
    }
}

const describe = (action: Action): string => {
    switch (action.op) {
        case 'craft':
            return `craft ${KNOW.recipes[action.recipe]!.item} x${action.times}`;
        case 'mine':
            return `mine ${action.block} x${action.count}`;
        case 'explore':
            return `explore for ${action.what}`;
        case 'place':
            return `place ${action.block}`;
        case 'attack':
            return `attack ${action.kind}${action.weapon ? ` with ${action.weapon}` : ''}`;
        case 'eat':
            return `eat ${action.food}`;
        default:
            return action.op;
    }
};
const acted = (turns: readonly Turn[]): string[] => turns.flatMap(turn => (turn.kind === 'acted' ? [describe(turn.action)] : []));
const task = (name: string, condition: Condition): Goal => ({ name, priority: 1, condition, standing: false });

const STAY_ALIVE: Goal = { name: 'stay alive', priority: 10, condition: { kind: 'health', min: 10 }, standing: true };

test('stone pickaxe from nothing, no tree in sight: one trip to the trees, one to the stone', () => {
    const stone = Object.fromEntries([0, 1, 2, 3, 4].map(i => [key(at(3, i, 63)), 'stone']));
    const trees = Object.fromEntries([0, 1, 2, 3, 4, 5].map(i => [key(at(30, 0, 64 + i)), 'oak_log']));
    const goal: Condition = { kind: 'has', item: 'stone_pickaxe', count: 1 };

    const planned = plan(goal, state({ blocks: stone }), KNOW);
    assert.ok(planned.ok);
    assert.deepEqual(planned.actions.map(describe), [
        'explore for oak_log',
        'mine oak_log x3',
        'craft oak_planks x3',
        'craft crafting_table x1',
        'place crafting_table',
        'craft stick x1',
        'craft wooden_pickaxe x1',
        'mine stone x3',
        'craft stone_pickaxe x1',
    ]);

    const world = new Sim(state({ blocks: stone }), { blocks: trees });
    const turns = new Agent(KNOW, [STAY_ALIVE, task('pickaxe', goal)]).run(world, 50);
    assert.equal(count(world.s, 'stone_pickaxe'), 1);
    assert.equal(turns.at(-1)?.kind, 'done');
});

test('hunting cows: the attack operator alone, no weapon made, no defence triggered', () => {
    const cows: Entity[] = [
        { id: 1, kind: 'cow', at: at(6, 0), health: 10 },
        { id: 2, kind: 'cow', at: at(-9, 2), health: 10 },
    ];
    const world = new Sim(state({ entities: cows }));
    const turns = new Agent(KNOW, [STAY_ALIVE, task('beef', { kind: 'has', item: 'beef', count: 2 })]).run(world, 60);

    assert.equal(count(world.s, 'beef'), 2);
    assert.deepEqual([...new Set(acted(turns))], ['move', 'attack cow']);
    assert.equal(world.lowestHealth, 20);
});

test('guarding against a zombie: same operator, but a sword is made first and the bot backs off to eat', () => {
    const world = new Sim(
        state({
            inventory: { cobblestone: 2, stick: 1, cooked_beef: 2 },
            blocks: { [key(at(1, 0))]: 'crafting_table' },
            entities: [{ id: 1, kind: 'zombie', at: at(10, 0), health: 20 }],
            players: { liandrox: at(0, 2) },
        }),
    );
    const guard: Goal = { name: 'guard', priority: 5, condition: { kind: 'clear', of: { player: 'liandrox' }, within: 12 }, standing: true };
    const turns = new Agent(KNOW, [STAY_ALIVE, guard]).run(world, 60);
    const done = acted(turns);

    assert.equal(world.s.entities.length, 0, 'the zombie is dead');
    assert.ok(world.lowestHealth > 0, 'the bot survived');
    assert.equal(done[0], 'craft stone_sword x1');
    assert.ok(done.includes('retreat') && done.includes('eat cooked_beef'), done.join(', '));
    assert.ok(done.indexOf('retreat') < done.indexOf('eat cooked_beef'));
    // The defence came from the standing goal, not from the fight itself.
    assert.ok(turns.some(turn => turn.kind === 'acted' && turn.goal === 'stay alive'));
});

test('a shelter: materials gathered once, what is in the way dug out, every cell ends up right', () => {
    const frame = { origin: at(0, 0), facing: 'south' as const };
    const goal = shelter.expand({ frame, width: 4, length: 4, height: 4, block: 'cobblestone' });
    const inTheWay = at(0, 4, 64);
    const world = new Sim(
        state({
            inventory: { cobblestone: 10, wooden_pickaxe: 1 },
            blocks: { [key(at(-8, 0, 63))]: 'stone', [key(inTheWay)]: 'dirt' },
        }),
    );

    const planned = plan(goal, world.s, KNOW);
    assert.ok(planned.ok);
    assert.equal(describe(planned.actions[0]!), 'mine stone x44');
    assert.equal(planned.actions.filter(action => action.op === 'mine').length, 1);

    const turns = new Agent(KNOW, [STAY_ALIVE, task('shelter', goal)]).run(world, 300);
    assert.equal(turns.at(-1)?.kind, 'done');
    assert.ok(holds(goal, world.s, KNOW));
    assert.equal(blockAt(world.s, inTheWay), 'cobblestone');
    assert.ok(turns.some(turn => turn.kind === 'acted' && turn.action.op === 'dig'));
    assert.equal(count(world.s, 'cobblestone'), 0);
});

test('filling the cell the bot stands in: it steps out first', () => {
    const planned = plan({ kind: 'block', at: at(0, 0), block: 'cobblestone' }, state({ inventory: { cobblestone: 1 } }), KNOW);
    assert.ok(planned.ok);
    assert.deepEqual(planned.actions.map(describe), ['move', 'place cobblestone']);
});

test('what cannot be had is reported, with the missing piece', () => {
    const planned = plan({ kind: 'has', item: 'ender_pearl', count: 1 }, state({}), KNOW);
    assert.deepEqual(planned, { ok: false, stuck: { kind: 'has', item: 'ender_pearl', count: 1 } });
});

test('a block with nothing to rest on waits for its neighbour, or is reported when it never gets one', () => {
    const floating = at(1, 3, 66);
    const below = at(1, 3, 65);
    const column = at(1, 3, 64);
    const inventory = { cobblestone: 3 };
    const cell = (p: Pos): Condition => ({ kind: 'block', at: p, block: 'cobblestone' });

    // Asked top first: the planner still builds from the ground up.
    const tower = plan({ kind: 'all', of: [cell(floating), cell(below), cell(column)] }, state({ inventory }), KNOW);
    assert.ok(tower.ok);
    assert.deepEqual(
        tower.actions.filter(action => action.op === 'place').map(action => (action.op === 'place' ? action.at.y : 0)),
        [64, 65, 66],
    );

    const alone = plan(cell(floating), state({ inventory }), KNOW);
    assert.deepEqual(alone, { ok: false, stuck: { kind: 'support', cell: floating } });
});

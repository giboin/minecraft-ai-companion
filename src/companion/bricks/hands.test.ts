// The one door: whoever uses the hands of the bot passes the rules in force.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { type Act, addRule, installHands, overDrop, Refused, refusals } from './hands.ts';
import { type Trace, traceTo } from './trace.ts';
import type { BrickBot } from './types.ts';

function stub() {
    const calls: string[] = [];
    const block = (name: string, x = 0, y = 64, z = 0) => ({ name, position: new Vec3(x, y, z) });
    const bot = {
        interrupt_code: false,
        output: '',
        dig: async (target: { name: string }) => void calls.push(`dig ${target.name}`),
        placeBlock: async (against: { name: string }) => void calls.push(`place on ${against.name}`),
        _placeBlockWithOptions: async (against: { name: string }) => void calls.push(`place (options) on ${against.name}`),
        activateBlock: async (target: { name: string }) => void calls.push(`activate ${target.name}`),
        activateItem: () => void calls.push('use'),
        attack: (target: { name: string }) => void calls.push(`attack ${target.name}`),
        useOn: (target: { name: string }) => void calls.push(`use on ${target.name}`),
        pathfinder: {
            movements: null as unknown,
            setMovements(movements: unknown) {
                this.movements = movements;
            },
        },
    };
    return { bot: bot as unknown as BrickBot & typeof bot, calls, block };
}

/** Rules are in force for every bot: each test takes its own out again. */
async function withRule(rule: Parameters<typeof addRule>[0], run: () => Promise<void>): Promise<void> {
    const remove = addRule(rule);
    try {
        await run();
    } finally {
        remove();
    }
}

test('with no rule, the hands do what they did', async () => {
    const { bot, calls, block } = stub();
    installHands(bot);
    await bot.dig(block('stone'));
    await bot.placeBlock(block('dirt'));
    bot.attack(block('zombie'));
    assert.deepEqual(calls, ['dig stone', 'place on dirt', 'attack zombie']);
});

test('a rule refuses an act before it happens, whoever asked for it', async () => {
    const { bot, calls, block } = stub();
    installHands(bot);
    await withRule({ name: 'no bedrock', before: (_bot, act) => (act.kind === 'dig' && act.block.name === 'bedrock' ? 'it does not break' : null) }, async () => {
        // The way the path-finder calls it: straight on the bot, with a catch on the promise.
        let caught: unknown;
        await bot.dig(block('bedrock')).catch((err: unknown) => {
            caught = err;
        });
        assert.ok(caught instanceof Refused);
        assert.equal(caught.rule, 'no bedrock');
        assert.equal(caught.message, 'no bedrock: it does not break');
        assert.equal(caught.act.kind, 'dig');
        await bot.dig(block('stone'));
        assert.deepEqual(calls, ['dig stone']);
    });
    // Out of force again.
    await bot.dig(block('bedrock'));
    assert.deepEqual(calls, ['dig stone', 'dig bedrock']);
});

test('a refused blow does not land, and nothing is thrown at whoever swung', async () => {
    const { bot, calls, block } = stub();
    installHands(bot);
    await withRule({ name: 'no players', before: (_bot, act) => (act.kind === 'attack' && act.entity.name === 'player' ? 'not a player' : null) }, async () => {
        // A plugin swings from inside a tick of the game: an error there would take the bot down.
        bot.attack(block('player'));
        bot.attack(block('zombie'));
        assert.deepEqual(calls, ['attack zombie']);
        assert.equal(refusals(bot).count, 1);
        assert.equal(refusals(bot).last?.message, 'no players: not a player');
    });
});

test('every way of placing passes the same rule', async () => {
    const { bot, calls, block } = stub();
    installHands(bot);
    const seen: Act['kind'][] = [];
    await withRule({ name: 'watch', before: (_bot, act) => (seen.push(act.kind), null) }, async () => {
        await bot.placeBlock(block('dirt'));
        await bot._placeBlockWithOptions(block('dirt'));
        await bot.activateBlock(block('lever'));
        bot.activateItem();
        bot.useOn(block('cow'));
    });
    assert.deepEqual(seen, ['place', 'place', 'activate', 'use', 'use_on']);
    assert.equal(calls.length, 5);
});

test('a rule acts once an act is done, and what it does calls for nothing more', async () => {
    const { bot, calls, block } = stub();
    installHands(bot);
    await withRule(
        {
            name: 'torch after digging',
            after: async (hands, act) => {
                if (act.kind === 'dig') await hands.placeBlock(block('floor') as never, new Vec3(0, 1, 0));
                // A placement made by a rule is not followed by rules: this would loop for ever otherwise.
                if (act.kind === 'place') await hands.dig(block('never') as never);
            },
        },
        async () => {
            await bot.dig(block('stone'));
        },
    );
    assert.deepEqual(calls, ['dig stone', 'place on floor']);
});

test('what a rule does after an act is finished before the hands serve anyone else', async () => {
    const { bot, calls, block } = stub();
    const hand = bot as unknown as { equip: (item: string) => Promise<void> };
    hand.equip = async item => void calls.push(`hold ${item}`);
    installHands(bot);
    await withRule(
        {
            name: 'torch',
            async after(their, act) {
                if (act.kind !== 'dig') return;
                await (their as unknown as typeof hand).equip('torch');
                await new Promise(resolve => setTimeout(resolve, 20));
                await their.placeBlock(block('floor') as never, new Vec3(0, 1, 0));
            },
        },
        async () => {
            const dug = bot.dig(block('stone') as never);
            // The path-finder, told the block is broken, takes its pickaxe for the next one at once.
            await new Promise(resolve => setTimeout(resolve, 5));
            await Promise.all([hand.equip('pickaxe').then(() => bot.dig(block('ore') as never)), dug]);
        },
    );
    assert.deepEqual(calls, ['dig stone', 'hold torch', 'place on floor', 'hold pickaxe', 'dig ore', 'hold torch', 'place on floor']);
});

test('the rules of walking pass through too', () => {
    const { bot } = stub();
    installHands(bot);
    const remove = addRule({ name: 'short drops', movements: (_bot, movements) => void (movements.maxDropDown = 3) });
    try {
        const movements = { maxDropDown: 4 };
        bot.pathfinder.setMovements(movements);
        assert.equal(movements.maxDropDown, 3);
        assert.equal(bot.pathfinder.movements, movements);
    } finally {
        remove();
    }
});

test('installing twice wraps once', async () => {
    const { bot, block } = stub();
    installHands(bot);
    installHands(bot);
    let count = 0;
    await withRule({ name: 'count', before: () => (count++, null) }, async () => {
        await bot.dig(block('stone'));
    });
    assert.equal(count, 1);
});

test('a block put down by the path-finder is told once the game put it there, with what the cell held before its placeholder', async () => {
    const { bot, block } = stub();
    const cells = new Map<string, { name: string; stateId: number }>([['0,65,0', { name: 'air', stateId: 0 }]]);
    const key = (at: Vec3) => `${at.x},${at.y},${at.z}`;
    const game = new EventEmitter();
    // The fake bot carries no world of its own: these stand in for it.
    Object.assign(bot as unknown as Record<string, unknown>, {
        blockAt: (at: Vec3) => ({ ...(cells.get(key(at)) ?? { name: 'stone', stateId: 1 }), position: at }),
        // The path-finder's copy of the world: it writes its placeholder in (stone, state 1), then asks to place.
        world: { setBlockStateId: (at: Vec3) => void cells.set(key(at), { name: 'stone', stateId: 1 }) },
        heldItem: { name: 'dirt' },
        on: game.on.bind(game),
        removeListener: game.removeListener.bind(game),
    });
    const traces: Trace[] = [];
    traceTo(bot, event => void traces.push(event));
    installHands(bot);
    // As the path-finder does it: the cell marked first, the placement asked in the same turn.
    const finder = bot as unknown as { world: { setBlockStateId(at: Vec3, state: number): void }; placeBlock(against: unknown, face: Vec3): Promise<void> };
    finder.world.setBlockStateId(new Vec3(0, 65, 0), 1);
    await finder.placeBlock(block('grass_block', 0, 64, 0), new Vec3(0, 1, 0));
    await new Promise(resolve => setImmediate(resolve));
    // Settled, and the cell still holds the placeholder: nothing is told yet.
    assert.equal(traces.find(event => event.type === 'placed'), undefined);
    cells.set('0,65,0', { name: 'dirt', stateId: 10 });
    game.emit(`blockUpdate:${new Vec3(0, 65, 0)}`);
    const placed = traces.find(event => event.type === 'placed');
    assert.ok(placed?.type === 'placed');
    assert.deepEqual({ item: placed.item, at: placed.at, was: placed.was }, { item: 'dirt', at: '0,65,0', was: 'air' });
});

test('a placement the game refused is not told', async () => {
    const { bot, block } = stub();
    const cells = new Map<string, { name: string; stateId: number }>([['1,65,0', { name: 'air', stateId: 0 }]]);
    const key = (at: Vec3) => `${at.x},${at.y},${at.z}`;
    const game = new EventEmitter();
    Object.assign(bot as unknown as Record<string, unknown>, {
        blockAt: (at: Vec3) => ({ ...(cells.get(key(at)) ?? { name: 'stone', stateId: 1 }), position: at }),
        world: { setBlockStateId: (at: Vec3) => void cells.set(key(at), { name: 'stone', stateId: 1 }) },
        heldItem: { name: 'cobblestone' },
        on: game.on.bind(game),
        removeListener: game.removeListener.bind(game),
    });
    const traces: Trace[] = [];
    traceTo(bot, event => void traces.push(event));
    installHands(bot);
    const finder = bot as unknown as { world: { setBlockStateId(at: Vec3, state: number): void }; placeBlock(against: unknown, face: Vec3): Promise<void> };
    finder.world.setBlockStateId(new Vec3(1, 65, 0), 1);
    // The game answers air (the bot stood in the cell): the change from the placeholder settles the placement all the same.
    cells.set('1,65,0', { name: 'air', stateId: 0 });
    await finder.placeBlock(block('grass_block', 1, 64, 0), new Vec3(0, 1, 0));
    game.emit(`blockUpdate:${new Vec3(1, 65, 0)}`);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(traces.find(event => event.type === 'placed'), undefined);
});

test('crouched over a drop on its own bridge, never on a natural overhang: the way off that one is a step down', () => {
    // One block under the feet at 0,63,0, and nothing below it.
    const solid = new Set(['0,63,0']);
    const standing = (at: Vec3) =>
        ({
            entity: { position: at },
            blockAt: (p: Vec3) => ({ name: solid.has(`${p.x},${p.y},${p.z}`) ? 'grass_block' : 'air', boundingBox: solid.has(`${p.x},${p.y},${p.z}`) ? 'block' : 'empty' }),
        }) as unknown as BrickBot;
    const bot = standing(new Vec3(0.5, 64, 0.5));
    // A ledge of the land, the top of a tree: it walks off as the path-finder planned.
    assert.equal(overDrop(bot, new Set()), false);
    // The same block, put down by the bot: a bridge, crossed crouched.
    assert.equal(overDrop(bot, new Set([new Vec3(0, 63, 0).toString()])), true);
    // Hanging over the lip, nothing under the feet at all: still crouched, or it falls.
    assert.equal(overDrop(standing(new Vec3(1.2, 64, 0.5)), new Set()), true);
    // Afloat over deep water there is nothing under the feet either, and nothing to fall into.
    const afloat = standing(new Vec3(1.2, 64, 0.5));
    Object.assign(afloat.entity, { isInWater: true });
    assert.equal(overDrop(afloat, new Set()), false);
    // At the top of its bob it is out of the water for an instant, with the lake right under it: not a drop either.
    const bobbing = {
        entity: { position: new Vec3(0.5, 64.3, 0.5), isInWater: false },
        blockAt: (p: Vec3) => ({ name: p.y <= 63 ? 'water' : 'air', boundingBox: 'empty' }),
    } as unknown as BrickBot;
    assert.equal(overDrop(bobbing, new Set()), false);
});

test('a stop the path-finder does not obey takes the goal away, and leaves a later walk alone', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { bot } = stub();
    // A path-finder caught mid-step: asked to stop, it keeps its goal.
    const finder = {
        goal: null as object | null,
        stops: 0,
        stop() {
            this.stops++;
        },
        setGoal(goal: object | null) {
            this.goal = goal;
        },
    };
    Object.assign(bot, { pathfinder: finder });
    installHands(bot);
    const stuck = {};
    finder.goal = stuck;
    finder.stop();
    assert.equal(finder.stops, 1);
    assert.equal(finder.goal, stuck, 'the path-finder is given time to stop by itself');
    t.mock.timers.tick(2000);
    assert.equal(finder.goal, null);

    // Another walk began before the time was up: it is not the one that was stopped.
    finder.goal = stuck;
    finder.stop();
    const next = {};
    finder.goal = next;
    t.mock.timers.tick(2000);
    assert.equal(finder.goal, next);
});

test('a block is put against a gate, a chest or a door crouched, as a player does: a plain click opens it instead', async () => {
    const { bot, calls, block } = stub();
    let sneak = false;
    Object.assign(bot, {
        getControlState: () => sneak,
        setControlState: (control: string, state: boolean) => {
            if (control === 'sneak') sneak = state;
        },
        placeBlock: async (against: { name: string }) => void calls.push(`place on ${against.name}${sneak ? ' crouched' : ''}`),
    });
    installHands(bot);
    await bot.placeBlock(block('oak_fence_gate'));
    await bot.placeBlock(block('chest'));
    await bot.placeBlock(block('stone'));
    assert.deepEqual(calls, ['place on oak_fence_gate crouched', 'place on chest crouched', 'place on stone']);
    assert.equal(sneak, false);
});

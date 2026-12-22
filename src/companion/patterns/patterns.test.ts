import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Engine } from '../engine/engine.ts';
import { data, FakeContainers, FakeGame } from '../fake_game.ts';
import { parseAs, turnSchemaFor } from '../schema.ts';
import { shapeCells } from '../shapes.ts';
import type { ExecutorEvent, ExecutorState, Position, Task } from '../types.ts';
import { resolveTask, validateTurn } from '../validate.ts';
import { BLANK_WORLD } from './blank_world.ts';
import { checkPattern } from './check.ts';
import { evaluate } from './expr.ts';
import { expand } from './expand.ts';
import { catalogue, DEFAULT_LIBRARY, examples, loadLibrary } from './library.ts';
import type { Arg, Pattern } from './schema.ts';
import { layOut, materialsOf } from './structure.ts';
import { describeTask } from '../progress.ts';

const library = loadLibrary(DEFAULT_LIBRARY, data);

// Patterns that exist only to exercise the mechanics (layers, a shared frame, a pattern calling
// another, a script). They are test data, not part of what the bot is taught.
const FIXTURES: readonly Pattern[] = [
    {
        format: 1,
        name: 'lookout',
        doc: 'A small cobblestone watchtower, three blocks high, with torches on top.',
        structures: {
            tower: {
                legend: { S: 'cobblestone', T: 'torch', o: 'keep' },
                layers: [['SSS', 'S S', 'SSS'], ['SSS', 'S S', 'SSS'], ['SSS', 'S S', 'SSS'], ['SSS', 'SSS', 'SSS'], ['T T', ' o ', 'T T']],
                marks: { top: 'o' },
            },
        },
        steps: [{ type: 'structure', name: 'tower' }],
    },
    {
        format: 1,
        name: 'roofed_well',
        doc: 'A pit three deep ringed with cobblestone, under a plank roof on four posts.',
        structures: {
            pit: { base: -3, boxes: [{ block: 'air', from: [1, 0, 1], to: [1, 2, 1] }] },
            ring: { legend: { C: 'cobblestone', F: 'fence' }, layers: [['CCC', 'C C', 'CCC'], ['F F', '   ', 'F F']], marks: { water: [1, -2, 1] } },
            scaffold: { base: 2, boxes: [{ block: 'dirt', from: [1, -2, 1], to: [1, -1, 1] }] },
            roof: { base: 2, boxes: [{ block: 'planks', from: [0, 0, 0], to: [2, 0, 2] }] },
            cleanup: { base: 2, boxes: [{ block: 'air', from: [1, -2, 1], to: [1, -1, 1] }] },
        },
        steps: ['pit', 'ring', 'scaffold', 'roof', 'cleanup'].map(name => ({ type: 'structure', name })),
    },
    {
        format: 1,
        name: 'stone_age',
        doc: 'Stone pickaxe, axe and sword, then a furnace.',
        steps: ['stone_pickaxe', 'stone_axe', 'stone_sword', 'furnace'].map(item => ({ type: 'obtain', item, count: 1 })),
    },
    {
        format: 1,
        name: 'settle',
        doc: 'Stone tools, then a small stone house with a chest inside.',
        params: { size: { default: 5, min: 4, max: 9 } },
        steps: [
            { type: 'do', pattern: 'stone_age' },
            { type: 'build', shape: 'hollow_box', block: 'cobblestone', width: '=size', length: '=size', height: 4 },
            { type: 'build', shape: 'single', block: 'chest', at: 'inside' },
        ],
    },
    {
        format: 1,
        name: 'gather_eggs',
        doc: 'Pick up an egg a chicken laid.',
        steps: [{ type: 'script', ensures: { has: 'egg' }, do: ['pickup'] }],
    },
];
const patterns = new Map<string, Pattern>([...library.patterns, ...FIXTURES.map(pattern => [pattern.name, pattern] as const)]);
const known = (name: string): Pattern => {
    const pattern = patterns.get(name);
    assert.ok(pattern, `${name} is a known pattern`);
    return pattern;
};
const messages = (raw: unknown) => checkPattern(raw, { data, library: patterns }).map(problem => `${problem.path}: ${problem.message}`);
const call = (pattern: Pattern, args: Record<string, Arg> = {}, direction: 'north' | null = null, exact = false) =>
    expand(pattern, args, {
        data,
        library: patterns,
        at: null,
        direction,
        ...(exact ? { exact: true } : {}),
        resolve: (request, places) => resolveTask(request, { data, world: BLANK_WORLD, player: 'louis', knownPlaces: places, hasRoom: true }),
    });

function setup(game = new FakeGame()) {
    const outcomes: string[] = [];
    const saved: ExecutorState[] = [];
    const places = new Map<string, Position>();
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places,
        rooms: { last: () => undefined, save: () => {} },
        containers: new FakeContainers(),
        emit: (event: ExecutorEvent) => void (event.type === 'task_finished' && outcomes.push(event.report.outcome === 'done' ? 'done' : `blocked ${event.report.reason} ${event.report.subject} ${event.report.detail}`)),
        persist: state => void saved.push(state),
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    return { game, places, executor, outcomes, saved };
}

test('formulas: whole numbers, parameters, the four operations', () => {
    assert.deepEqual(evaluate('=(size - 1) / 2 + 3 * 2', { size: 6 }), { ok: true, value: 8 });
    assert.deepEqual(evaluate('=-size % 4', { size: 6 }), { ok: true, value: -2 });
    assert.equal(evaluate('=size / 0', { size: 6 }).ok, false);
    assert.equal(evaluate('=width + 1', { size: 6 }).ok, false);
    assert.equal(evaluate('=size > 2', { size: 6 }).ok, false);
    assert.equal(evaluate('=size +', { size: 6 }).ok, false);
});

test('every pattern of the library passes the checker, and so do the fixtures', () => {
    assert.deepEqual(library.rejected, []);
    assert.deepEqual([...library.patterns.keys()], ['fell_and_replant', 'field', 'giant_tree', 'nether_portal', 'pen']);
    for (const fixture of FIXTURES) assert.deepEqual(messages(fixture), [], fixture.name);
    assert.match(catalogue(library.patterns)[4] ?? '', /^pen \(width 3-15, default 5; length 3-15, default 5\): /);
    assert.equal(
        examples(library.patterns)[3],
        'Player: "build a pen 5 by 7"\n{"queue":"replace","tasks":[{"type":"do","pattern":"pen","args":{"width":5,"length":7},"at":null,"direction":null,"site":null,"terrain":null}],"stance":"keep","remember":[],"reply":"On it."}',
    );
});

test('a file that is not shaped as a pattern is not there for the others to call', () => {
    const folder = mkdtempSync(join(tmpdir(), 'patterns-'));
    try {
        // Read first, by its name: it calls the one whose file holds no steps.
        writeFileSync(join(folder, 'a_caller.json'), JSON.stringify({ format: 1, name: 'caller', doc: 'Calls a pattern whose file is broken.', steps: [{ type: 'do', pattern: 'broken' }] }));
        writeFileSync(join(folder, 'z_broken.json'), JSON.stringify({ format: 1, name: 'broken', doc: 'No steps.' }));
        writeFileSync(join(folder, 'tools.json'), JSON.stringify({ format: 1, name: 'tools', doc: 'A pickaxe.', steps: [{ type: 'obtain', item: 'wooden_pickaxe', count: 1 }] }));
        const loaded = loadLibrary(folder, data);
        assert.deepEqual([...loaded.patterns.keys()], ['tools']);
        assert.deepEqual(loaded.rejected, [
            { file: 'a_caller.json', problems: [{ path: '/steps/0/pattern', code: 'unknown_name', name: 'broken', expected: 'pattern', known: ['caller', 'tools'], message: '"broken" is not a known pattern (known: caller, tools)' }] },
            { file: 'z_broken.json', problems: [{ path: '/steps', code: 'invalid', message: 'Expected required property' }] },
        ]);
    } finally {
        rmSync(folder, { recursive: true });
    }
});

test('a choice parameter: a name from a list, written "=param" where a block goes', () => {
    const field = known('field');
    assert.match(catalogue(library.patterns)[1] ?? '', /^field \(crop one of wheat\|carrots\|potatoes\|beetroots\|melons\|pumpkins\|sugar_cane\|cocoa\|bamboo\|cactus\|sweet_berries\|sapling\|brown_mushroom\|red_mushroom\|glow_berries\|nether_wart\|crimson_fungus\|warped_fungus\|twisting_vines\|weeping_vines\|chorus_flower\|pitcher_plants\|torchflowers\|kelp, default wheat; width 2-15, default 5; length 2-15, default 5; irrigate true\|false, default true\): /);
    const crops = (args: Record<string, number | string | boolean | null>) => {
        const expansion = call(field, args);
        if (!expansion.ok) return expansion.errors.map(error => error.message);
        const [build] = expansion.tasks;
        return build?.type === 'build' ? [`${build.block} ${JSON.stringify(build.shape)}`] : [];
    };
    assert.deepEqual(crops({}), ['wheat {"kind":"floor","width":5,"length":5}']);
    // Said the way a player says it.
    assert.deepEqual(crops({ crop: 'Carrots', width: 3 }), ['carrots {"kind":"floor","width":3,"length":5}']);
    assert.deepEqual(crops({ crop: 'rice' }), ['"crop" of "field" is one of wheat, carrots, potatoes, beetroots, melons, pumpkins, sugar_cane, cocoa, bamboo, cactus, sweet_berries, sapling, brown_mushroom, red_mushroom, glow_berries, nether_wart, crimson_fungus, warped_fungus, twisting_vines, weeping_vines, chorus_flower, pitcher_plants, torchflowers, kelp, not "rice".']);
    assert.deepEqual(crops({ width: 'wide' }), ['"width" of "field" is a number from 2 to 15, not "wide".']);

    // The checker: the default is a choice, a choice is something of the game, a choice is not a number.
    const crop = { default: 'wheat', choices: ['wheat', 'carrots'] };
    const withCrop = (params: object, block = '=crop') => messages({ ...field, exampleArgs: undefined, params, structures: { field: { boxes: [{ block, from: [0, 0, 0], to: [2, 0, 2] }] } }, steps: [{ type: 'structure', name: 'field' }] });
    assert.deepEqual(withCrop({ crop: { ...crop, default: 'melon' } }), ['/params/crop/default: "melon" is not one of the choices (wheat, carrots)']);
    // What the example is shown with is checked like the arguments of a call.
    assert.deepEqual(messages({ ...field, exampleArgs: { crop: 'rice', width: 5 } }), ['/exampleArgs: "crop" of "field" is one of wheat, carrots, potatoes, beetroots, melons, pumpkins, sugar_cane, cocoa, bamboo, cactus, sweet_berries, sapling, brown_mushroom, red_mushroom, glow_berries, nether_wart, crimson_fungus, warped_fungus, twisting_vines, weeping_vines, chorus_flower, pitcher_plants, torchflowers, kelp, not "rice".']);
    assert.match(withCrop({ crop: { ...crop, choices: ['wheat', 'carots'] } })[0] ?? '', /^\/params\/crop\/choices\/1: "carots" is neither a block, an item nor an animal that is kept\. Closest names: carrot/);
    assert.equal(withCrop({ crop }, '=kind')[0], '/structures/field/boxes/0/block: "=kind" names no choice parameter: a block is written as its name, or "=param" for a parameter with "choices"');
    assert.match(messages({ ...field, steps: [{ type: 'obtain', item: 'torch', count: '=crop + 1' }] })[0] ?? '', /"crop" is a choice \(here "wheat"\), not a number/);

    // The model sees the choices, and nothing else gets through.
    const schema = turnSchemaFor(library.patterns.values());
    const turn = (args: object) => parseAs(schema, JSON.stringify({ queue: 'replace', tasks: [{ type: 'do', pattern: 'field', args, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: '' }));
    assert.equal(turn({ crop: 'potatoes', width: null, length: 7, irrigate: null }).ok, true);
    assert.equal(turn({ crop: 'rice', width: null, length: null, irrigate: null }).ok, false);
    assert.equal(turn({ crop: 5, width: null, length: null, irrigate: null }).ok, false);
});

test('a flag parameter: true or false, written "=param" where a task takes one', () => {
    const field = known('field');
    const shape = (args: Record<string, number | string | boolean | null>) => {
        const expansion = call(field, args);
        if (!expansion.ok) return expansion.errors.map(error => error.message).join(' ');
        const [build] = expansion.tasks;
        return build?.type === 'build' ? JSON.stringify(build.shape) : '';
    };
    assert.equal(shape({ irrigate: false }), '{"kind":"floor","width":5,"length":5,"dry":true}');
    // A small model writes a no in many ways.
    assert.equal(shape({ irrigate: 'no' }), '{"kind":"floor","width":5,"length":5,"dry":true}');
    assert.equal(shape({ irrigate: 1 }), '{"kind":"floor","width":5,"length":5}');
    assert.equal(shape({ irrigate: 'maybe' }), '"irrigate" of "field" is true or false, not "maybe".');
    assert.equal(shape({ width: true }), '"width" of "field" is a number from 2 to 15, not true.');
    // A flag is no number.
    assert.match(messages({ ...field, steps: [{ type: 'obtain', item: 'torch', count: '=irrigate + 1' }] })[0] ?? '', /"irrigate" is a flag \(here true\), not a number/);
    // Dry, tilled earth gets no water; sugar cane gets its channels all the same.
    const blocks = (crop: string) => shapeCells({ kind: 'floor', width: 5, length: 5, dry: true }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, crop, true).map(cell => cell.block);
    assert.equal(blocks('wheat').includes('water'), false);
    assert.equal(blocks('sugar_cane').includes('water'), true);
});

test('a field of carrots, built: tilled, sown, and watered in its middle', async () => {
    const { game, executor, outcomes } = setup();
    game.groundLevel = 64;
    game.inv = { carrot: 8, water_bucket: 1, wooden_hoe: 1, stone_pickaxe: 1, dirt: 9, stick: 2, crafting_table: 1 };
    const expansion = call(known('field'), { crop: 'carrots', width: 3, length: 3 }, 'north');
    assert.ok(expansion.ok, JSON.stringify(expansion));
    await executor.submit('replace', [...expansion.tasks]);
    await executor.settled();
    assert.deepEqual(outcomes, ['done']);
    // Facing north from 0,64,0: three by three from z -1 to -3, the water in the middle at z -2.
    assert.equal(game.blockAt({ x: 0, y: 63, z: -2 }), 'water');
    assert.equal(game.blockAt({ x: 1, y: 63, z: -3 }), 'farmland');
    assert.equal(game.blockAt({ x: 1, y: 64, z: -3 }), 'carrots');
    assert.equal(game.blockAt({ x: -1, y: 64, z: -1 }), 'carrots');
});

test('a nether portal: an obsidian frame, then fire', () => {
    const expansion = call(known('nether_portal'), { width: 5, height: null });
    assert.ok(expansion.ok);
    assert.deepEqual(expansion.tasks.map(task => (task.type === 'build' ? `${task.block} ${JSON.stringify(task.shape)}` : task.type)), [
        'obsidian {"kind":"frame","width":5,"height":5}',
        'fire {"kind":"single"}',
    ]);
});

test('layers: first row is the far side, the structure is centred and starts one block ahead', () => {
    const laid = layOut(known('lookout').structures!, {});
    const cells = laid.structures.tower ?? [];
    assert.deepEqual(laid.problems, []);
    assert.deepEqual(materialsOf(cells), { cobblestone: 33, torch: 4 });
    // 3 wide: from one block to the left to one block to the right; 3 deep: forward 1 to 3.
    assert.deepEqual([Math.min(...cells.map(cell => cell.at[0])), Math.max(...cells.map(cell => cell.at[0]))], [-1, 1]);
    assert.deepEqual([Math.min(...cells.map(cell => cell.at[2])), Math.max(...cells.map(cell => cell.at[2]))], [1, 3]);
    assert.deepEqual(laid.marks, { top: [0, 4, 2] });
});

test('an anchor puts its cell on the spot asked at: what is built round something stays round it', () => {
    const structures = { room: { boxes: [{ block: 'air', from: [-4, -2, -3], to: [4, 1, 4] }, { block: 'keep', from: [0, -1, 0], to: [0, -1, 0] }], marks: { kill: [0, -7, -6] } } } as never;
    const laid = layOut(structures, {}, [0, 0, 0]);
    const cells = laid.structures.room ?? [];
    assert.deepEqual(laid.problems, []);
    // The kept cell (the spawner) is the one left out, right under the spot.
    assert.equal(cells.some(cell => cell.at.join() === '0,-1,0'), false);
    assert.deepEqual([Math.min(...cells.map(cell => cell.at[0])), Math.max(...cells.map(cell => cell.at[0]))], [-4, 4]);
    assert.deepEqual([Math.min(...cells.map(cell => cell.at[2])), Math.max(...cells.map(cell => cell.at[2]))], [-3, 4]);
    assert.deepEqual(laid.marks, { kill: [0, -7, -6] });
    // Anchored on another cell, everything moves by it.
    assert.equal(layOut(structures, {}, [0, -1, 0]).structures.room?.some(cell => cell.at.join() === '0,0,0'), false);
});

test('boxes follow the parameters, a later box overrides an earlier one', () => {
    const pen = known('pen').structures!;
    assert.deepEqual(materialsOf(layOut(pen, { width: 5, length: 5 }).structures.pen ?? []), { fence: 15, fence_gate: 1 });
    assert.deepEqual(materialsOf(layOut(pen, { width: 3, length: 3 }).structures.pen ?? []), { fence: 7, fence_gate: 1 });
    assert.deepEqual(materialsOf(layOut(pen, { width: 3, length: 7 }).structures.pen ?? []), { fence: 15, fence_gate: 1 });
    // The gate is in the middle of the near side.
    assert.deepEqual(layOut(pen, { width: 5, length: 5 }).marks, { gate: [0, 0, 1], center: [0, 0, 3] });
});

test('the structures of a pattern share one frame', () => {
    const well = layOut(known('roofed_well').structures!, {});
    // The pit, the scaffold and what removes it are all on the axis of the ring, two blocks ahead.
    assert.deepEqual((well.structures.pit ?? []).map(cell => cell.at), [[0, -3, 2], [0, -2, 2], [0, -1, 2]]);
    assert.deepEqual((well.structures.scaffold ?? []).map(cell => cell.at), [[0, 0, 2], [0, 1, 2]]);
    assert.deepEqual((well.structures.cleanup ?? []).map(cell => `${cell.at} ${cell.block}`), ['0,0,2 air', '0,1,2 air']);
});

test('the checker says where and what', () => {
    const coop = known('pen');
    const pen = { type: 'structure', name: 'pen' };
    // A step is a task of a turn: same kinds, same fields, same messages.
    assert.match(messages({ ...coop, steps: [pen, { type: 'dance' }] })[0] ?? '', /^\/steps\/1\/type: "dance" is not a kind of step; it is one of: obtain, give, store, come, goto, mark, tend, check, locate, explore, sleep, search, breed, kill, herd, tame, pet, enchant, combine, build, do, dig, structure, script$/);
    assert.match(messages({ ...coop, steps: [pen, { type: 'obtain', item: 'wheat_seeds', amount: 4 }] })[0] ?? '', /^\/steps\/1\/amount: Unexpected property \(a "obtain" has exactly these fields: type, item, count\)$/);
    assert.match(messages({ ...coop, steps: [pen, { type: 'obtain', item: 'wheat_seeds', count: 'four' }] })[0] ?? '', /^\/steps\/1\/count: /);
    assert.match(messages({ ...coop, steps: [pen, { type: 'obtain', item: 'weat_seeds' }] })[0] ?? '', /^\/steps\/1: "weat_seeds" is not an item\. Closest names: wheat_seeds/);
    assert.match(messages({ ...coop, steps: [pen, { type: 'obtain', item: 'bedrock' }] })[0] ?? '', /^\/steps\/1: I have no way to obtain "bedrock"/);
    assert.match(messages({ ...coop, steps: [pen, { type: 'build', shape: 'wall', block: 'cobblestone', width: 5 }] })[0] ?? '', /^\/steps\/1: a wall needs "height"/);
    assert.deepEqual(messages({ ...coop, steps: [pen, { type: 'obtain', item: 'wheat_seeds', count: '=width - 3' }] }), ['/steps/1: count for "wheat_seeds" must be at least 1. with {"width":3,"length":3}']);

    // Names: blocks, structures, marks, patterns, parameters.
    assert.match(messages({ ...coop, structures: { pen: { boxes: [{ block: 'oak_fense', from: [0, 0, 0], to: [1, 0, 0] }] } }, steps: [pen] })[0] ?? '', /^\/structures\/pen\/boxes\/0\/block: "oak_fense" is not a block\. Closest blocks: oak_fence/);
    assert.deepEqual(messages({ ...coop, steps: [{ type: 'structure', name: 'barn' }] }).slice(0, 1), ['/structures/pen: no step builds this structure: add {"type":"structure","name":"pen"} to the steps']);
    assert.deepEqual(messages({ ...coop, steps: [pen, { type: 'goto', place: '@door' }] }), ['/steps/1/place: "door" is not a mark of this pattern (marks: gate, center)']);
    assert.match(messages({ ...coop, steps: [{ type: 'goto', place: '@gate' }, pen] })[0] ?? '', /^\/steps\/0: I do not know a place called "pen.gate"/);
    assert.deepEqual(messages({ ...coop, steps: [pen, { type: 'do', pattern: 'lookout', args: { height: 3 } }] }), ['/steps/1: in "lookout", /args: "lookout" has no parameter "height" (it has none).']);
    assert.match(messages({ ...coop, steps: [pen, { type: 'do', pattern: 'pigsty' }] })[0] ?? '', /^\/steps\/1\/pattern: "pigsty" is not a known pattern \(known: /);
    assert.deepEqual(messages({ ...coop, steps: [pen, { type: 'do', pattern: 'pen' }] }), ['/steps: the pattern ends up calling itself: pen > pen']);

    // Scripts.
    assert.match(messages({ ...coop, steps: [pen, { type: 'script', ensures: { has: 'egg' }, do: ['dance wildly'] }] })[0] ?? '', /^\/steps\/1\/do\/0: "dance" is not a brick\. Bricks: goto, /);
    assert.match(messages({ ...coop, steps: [pen, { type: 'script', do: ['pickup'] }] })[0] ?? '', /^\/steps\/1\/ensures: .* \(a "script" has exactly these fields: type, ensures, do\)$/);
    assert.deepEqual(messages({ ...coop, steps: [{ type: 'script', ensures: { block: '@gate', is: ['oak_fence_gate'] }, do: ['activate @gate'] }, pen] }), [
        '/steps/0/ensures/block: "gate" is known only once a structure is built: put a "structure" step before',
        '/steps/0/do/0: "gate" is known only once a structure is built: put a "structure" step before',
    ]);

    // Sizes, said where they are made: cells to dig out count as work too, 60 by 60 is 3600 cells, which only both bounds
    // together make; 60 long reaches too far by itself.
    assert.deepEqual(messages({ ...coop, params: { width: { default: 5, min: 3, max: 60 }, length: { default: 5, min: 3, max: 60 } } }), [
        '/params/length/max: with length 60, "pen" reaches further than 48 blocks from the builder',
        '/params/width/max: with width 60 and length 60, "pen" has 3600 cells: the bot takes on 600 at most',
        '/params/length/max: with width 60 and length 60, "pen" has 3600 cells: the bot takes on 600 at most',
    ]);
    // With the usual values, on the box that reaches too far.
    assert.deepEqual(messages({ ...coop, structures: { pen: { boxes: [{ block: 'oak_fence', from: [0, 0, 0], to: [1, 0, 0] }, { block: 'oak_fence', from: [0, 0, 60], to: [0, 0, 60] }] } }, steps: [pen] }), [
        '/structures/pen/boxes/1: reaches further than 48 blocks from the builder with {"width":5,"length":5}',
    ]);
    // A bound, on the field that has it wrong.
    assert.deepEqual(messages({ ...coop, params: { width: { default: 5, min: 3, max: 100 }, length: { default: 5, min: 6, max: 4 } } }), [
        '/params/width/max: a parameter stays between 0 and 64',
        '/params/length/max: max (4) is below min (6)',
        '/exampleArgs: "length" of "pen" goes from 6 to 4, not 7.',
    ]);
    assert.deepEqual(messages({ ...known('lookout'), structures: { tower: { legend: { S: 'cobblestone' }, layers: [['SS', 'S?S']] } } }), [
        '/structures/tower/layers/0/1: this row is 3 wide, the first row of the layer is 2 wide',
        '/structures/tower/layers/0/1: "?" is not in the legend',
    ]);
});

test('a pattern turns into tasks of the engine', () => {
    const expansion = call(known('pen'), { width: 3, length: 3 });
    assert.ok(expansion.ok);
    const [build] = expansion.tasks;
    assert.deepEqual(build?.type === 'build' ? build.marks : null, [
        { place: 'pen.gate', at: [0, 0, 1] },
        { place: 'pen.center', at: [0, 0, 2] },
    ]);

    const wrong = call(known('pen'), { width: 20, size: 2 });
    assert.deepEqual(wrong.ok ? [] : wrong.errors.map(error => error.message), ['"width" of "pen" goes from 3 to 15, not 20.', '"pen" has no parameter "size" (it has: width, length).']);

    // Steps are tasks of a turn, formulas filled in; a pattern called from another is its tasks, in place.
    const settle = call(known('settle'), { size: 7 });
    assert.ok(settle.ok);
    assert.deepEqual(settle.tasks.map(task => task.type), ['obtain', 'obtain', 'obtain', 'obtain', 'build', 'build']);
    const house = settle.tasks[4];
    assert.deepEqual(house?.type === 'build' ? house.shape : null, { kind: 'box', width: 7, length: 7, height: 4, hollow: true });
    const chest = settle.tasks[5];
    assert.deepEqual(chest?.type === 'build' ? chest.where : null, { kind: 'place', place: 'inside' });
});

test('a name every object answers to is no parameter, no structure and no mark of a pattern', () => {
    const wrong = call(known('pen'), { constructor: 5 });
    assert.deepEqual(wrong.ok ? [] : wrong.errors.map(error => error.message), ['"pen" has no parameter "constructor" (it has: width, length).']);
    assert.deepEqual(evaluate('=constructor', { size: 6 }), { ok: false, error: '"constructor" is not a parameter in "constructor"' });
    const coop = known('pen');
    assert.deepEqual(messages({ ...coop, steps: [{ type: 'structure', name: 'pen' }, { type: 'structure', name: 'constructor' }] }), ['/steps/1/name: "constructor" is not a structure of this pattern (structures: pen)']);
    // A mark may be called so: it is the first of its name.
    const marked = layOut({ post: { boxes: [{ block: 'cobblestone', from: [0, 0, 0], to: [0, 0, 0] }], marks: { constructor: [0, 0, 0] as [number, number, number] } } }, {});
    assert.deepEqual([marked.problems, Object.keys(marked.marks)], [[], ['constructor']]);
});

test('the turn schema knows each pattern: its name, its parameters, their range', () => {
    const schema = turnSchemaFor(library.patterns.values());
    const answer = (task: object) => parseAs(schema, JSON.stringify({ queue: 'replace', tasks: [task], stance: 'keep', remember: [], reply: '' }));
    const error = (task: object) => {
        const parsed = answer(task);
        return parsed.ok ? null : parsed.error;
    };
    const coop = { type: 'do', pattern: 'pen', args: { width: 7, length: 5 }, at: null, direction: null, site: null, terrain: null };
    assert.match(error({ ...coop, site: 'anywhere' }) ?? '', /^\/tasks\/0\/site: /);
    assert.equal(answer(coop).ok, true);
    assert.equal(answer({ ...coop, args: { width: null, length: null } }).ok, true);
    assert.match(error({ ...coop, pattern: 'pigsty' }) ?? '', /^\/tasks\/0\/pattern: "pigsty" is not allowed here; it is one of: fell_and_replant, field, giant_tree, nether_portal, pen$/);
    assert.match(error({ ...coop, args: { width: 20, length: 5 } }) ?? '', /^\/tasks\/0\/args\/width: /);
    assert.match(error({ ...coop, args: { width: 5, length: 5, size: 3 } }) ?? '', /^\/tasks\/0\/args\/size: Unexpected property/);
    assert.match(error({ ...coop, args: {} }) ?? '', /^\/tasks\/0\/args\/(width|length): /);
    assert.match(error({ type: 'fly' }) ?? '', /^\/tasks\/0\/type: "fly" is not allowed here; it is one of: obtain, give, /);
    assert.match(error({ type: 'obtain', item: 'torch' }) ?? '', /^\/tasks\/0\/count: .* \(a "obtain" has exactly these fields: type, item, count\)$/);
});

test('the model asks for a pattern by name in a turn', () => {
    const game = new FakeGame();
    const validate = (pattern: string, args: Record<string, number | null>) =>
        validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern, args, at: null, direction: 'north', site: null, terrain: null }, { type: 'goto', place: 'pen.center' }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: library.patterns },
        );
    const fine = validate(' Pen ', { width: 7, length: 5 });
    assert.deepEqual(fine.ok ? fine.tasks.map(task => task.type) : fine.errors, ['build', 'goto']);
    const unknown = validate('pigsty', {});
    assert.deepEqual(unknown.ok ? [] : unknown.errors.slice(0, 1), ['I know no pattern called "pigsty". Patterns: fell_and_replant, field, giant_tree, nether_portal, pen.']);
});

test('a pattern goes beside the shelter built earlier in the same turn', () => {
    const build = (shape: string, block: string, at: string | null) => ({ type: 'build', shape, block, width: shape === 'single' ? null : 5, length: shape === 'single' ? null : 5, height: shape === 'single' ? null : 4, at, direction: null, boxes: [] });
    const field = { type: 'do', pattern: 'field', args: { crop: 'wheat', width: 3, length: 3, irrigate: null }, at: 'outside', direction: null, site: null, terrain: null };
    const validation = validateTurn(
        { queue: 'replace', tasks: [build('hollow_box', 'cobblestone', null), build('single', 'chest', 'inside'), field], stance: 'keep', remember: [], reply: '' } as never,
        { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, patterns: library.patterns },
    );
    assert.deepEqual(validation.ok ? validation.tasks.map(task => task.type) : validation.errors, ['build', 'build', 'build']);
});

test('trees felled to be sown back: the pattern says so on its "obtain", which the model does not write', () => {
    const expansion = call(known('fell_and_replant'), { trees: 2 });
    const [fell] = expansion.ok ? expansion.tasks : [];
    assert.deepEqual(fell?.type === 'obtain' ? [fell.trees, fell.items.includes('oak_log')] : expansion, [2, true]);
    const plain = resolveTask({ type: 'obtain', item: 'wood', count: 8 }, { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false });
    assert.equal('trees' in plain, false);
});

test('a refused "obtain" says what to ask for instead', () => {
    const game = new FakeGame();
    const refusal = (item: string, taught: ReadonlyMap<string, Pattern> = patterns) => {
        const validation = validateTurn(
            { queue: 'replace', tasks: [{ type: 'obtain', item, count: 1 }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: taught },
        );
        return validation.ok ? null : validation.errors[0];
    };
    // An ingredient asked for in place of the thing made of it.
    assert.equal(
        refusal('iron_ore'),
        'I have no way to obtain "iron_ore": it is a block in the ground, and mining it gives raw_iron, not the block. Do not ask for what a thing is made of: ask for the finished thing the player wants (the tool, the armor, the ingot), in one "obtain", and the mining and smelting are worked out for you.',
    );
    // Something a pattern is there for.
    assert.equal(refusal('egg'), 'I have no way to obtain "egg" with "obtain", but the pattern "gather_eggs" gets it: use {"type":"do","pattern":"gather_eggs",...} instead.');
    assert.match(refusal('egg', new Map()) ?? '', /^I have no way to obtain "egg": it does not come from crafting, mining, hunting or smelting .* tell the player it cannot be done\.$/);
    // Milk is a line of the knowledge table, not a pattern: a bucket used on a cow.
    assert.equal(refusal('milk_bucket'), null);
    // Something that simply cannot be had.
    assert.match(refusal('bedrock') ?? '', /^I have no way to obtain "bedrock": .* tell the player it cannot be done\.$/);
    assert.equal(refusal('iron_pickaxe'), null);
});

test('what the place refuses is said before the pattern is promised: daylight for mushrooms', () => {
    const ask = (game: FakeGame) =>
        validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: 'field', args: { crop: 'brown_mushroom', width: 3, length: 3, irrigate: null }, at: null, direction: 'north', site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: library.patterns },
        );
    const day = new FakeGame();
    day.groundLevel = 64;
    day.inv = { brown_mushroom: 4 };
    day.ambient = 15;
    const refused = ask(day);
    assert.match(refused.ok ? '' : (refused.errors[0] ?? ''), /^It is too bright there for brown_mushroom: /);
    const cave = new FakeGame();
    cave.groundLevel = 64;
    cave.inv = { brown_mushroom: 4 };
    assert.equal(ask(cave).ok, true);
});

test('right on a spot where something is planted: refused, the clear spot beside it offered', () => {
    const game = new FakeGame();
    game.groundLevel = 64;
    game.inv = { jungle_sapling: 4 };
    const ask = (site: 'exact' | null) =>
        validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: 'giant_tree', args: { sapling: 'jungle_sapling' }, at: null, direction: 'north', site, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: library.patterns },
        );
    assert.equal(ask('exact').ok, true);
    // A spruce sapling stands where the square would go.
    game.placed.set('0,64,-1', 'spruce_sapling');
    const refused = ask('exact');
    assert.match(refused.ok ? '' : (refused.errors[0] ?? ''), /^Building "giant_tree" right there \("site":"exact"\) would tear out what is planted there \(spruce_sapling\)\. Leave "site" null/);
    assert.equal(ask(null).ok, true);
});

test('a giant tree: four saplings of the wood asked for in a square, on demand only', async () => {
    const { game, executor, outcomes } = setup();
    game.groundLevel = 64;
    // The bare ground of this world is no earth: what the saplings stand on is brought in, as for a plantation.
    game.inv = { spruce_sapling: 4, dirt: 4, stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    const validation = validateTurn(
        { queue: 'replace', tasks: [{ type: 'do', pattern: 'giant_tree', args: { sapling: 'spruce_sapling' }, at: null, direction: 'north', site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
        { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: library.patterns },
    );
    assert.deepEqual(validation.ok ? [] : validation.errors, []);
    if (!validation.ok) return;
    await executor.submit('replace', validation.tasks);
    await executor.settled();
    assert.deepEqual(outcomes, ['done']);
    assert.equal([...game.placed.values()].filter(block => block === 'spruce_sapling').length, 4);
});

test('a family in a pattern: the variant at hand, and the same wood all through', async () => {
    const build = async (inventory: Record<string, number>) => {
        const { game, executor, outcomes } = setup();
        game.groundLevel = 64;
        game.inv = inventory;
        const validation = validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: 'pen', args: { width: 3, length: 3 }, at: null, direction: 'north', site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns },
        );
        assert.ok(validation.ok);
        await executor.submit('replace', validation.tasks.filter(task => task.type === 'build'));
        await executor.settled();
        return { game, outcomes };
    };
    // Birch fences in the bags: the pen is birch, and so is its gate, though no gate is carried.
    const birch = await build({ birch_fence: 7, birch_planks: 8, stick: 8, crafting_table: 1 });
    assert.deepEqual(birch.outcomes, ['done']);
    assert.equal(birch.game.blockAt({ x: 1, y: 64, z: -3 }), 'birch_fence');
    assert.equal(birch.game.blockAt({ x: 0, y: 64, z: -1 }), 'birch_fence_gate');
    // Nothing at hand: the first of the family, as before.
    const oak = await build({ oak_fence: 7, oak_fence_gate: 1 });
    assert.equal(oak.game.blockAt({ x: 1, y: 64, z: -3 }), 'oak_fence');
    assert.equal(oak.game.blockAt({ x: 0, y: 64, z: -1 }), 'oak_fence_gate');
});

test('a family asked for by the model: what is carried decides', () => {
    const tasks = (inventory: Record<string, number>, request: object) => {
        const game = new FakeGame();
        game.inv = inventory;
        const validation = validateTurn(
            { queue: 'replace', tasks: [request as never], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: library.patterns },
        );
        assert.ok(validation.ok);
        return validation.tasks;
    };
    const single = { type: 'build', shape: 'single', block: 'bed', width: null, length: null, height: null, at: null, direction: null, boxes: [] };
    const [gray] = tasks({ gray_wool: 3, oak_planks: 3, crafting_table: 1 }, single);
    assert.equal(gray?.type === 'build' ? gray.block : null, 'gray_bed');
    const [white] = tasks({}, single);
    assert.equal(white?.type === 'build' ? white.block : null, 'white_bed');
    // To hold rather than to place: every bed is acceptable, the planner takes the cheapest when it gets there.
    const [any] = tasks({}, { type: 'obtain', item: 'bed', count: 1 });
    assert.equal(any?.type === 'obtain' ? any.items.length : 0, 16);
    // A colour that was asked for is kept, whatever is carried.
    const [asked] = tasks({ gray_wool: 3 }, { type: 'obtain', item: 'white_bed', count: 1 });
    assert.deepEqual(asked?.type === 'obtain' ? asked.items : [], ['white_bed']);
});

test('built in the game: the blocks are there and the marks are places', async () => {
    const { game, executor, places, outcomes } = setup();
    game.groundLevel = 64;
    game.inv = { oak_fence: 7, oak_fence_gate: 1 };
    const expansion = call(known('pen'), { width: 3, length: 3 }, 'north');
    assert.ok(expansion.ok);
    await executor.submit('replace', expansion.tasks);
    await executor.settled();
    assert.deepEqual(outcomes, ['done']);
    // Facing north from 0,64,0: the gate is right in front, the pen behind it.
    assert.deepEqual(places.get('pen.gate'), { x: 0, y: 64, z: -1 });
    assert.equal(game.blockAt({ x: 0, y: 64, z: -1 }), 'oak_fence_gate');
    assert.equal(game.blockAt({ x: 1, y: 64, z: -3 }), 'oak_fence');
    assert.equal(game.blockAt({ x: 0, y: 64, z: -2 }), 'air');
    assert.equal(game.inv.oak_fence, undefined);
});

test('structures built one after the other line up, even when the bot has moved in between', async () => {
    const { game, executor, outcomes } = setup();
    game.groundLevel = 64;
    // More planks than the roof takes: the engine makes itself a tool on the way.
    game.inv = { cobblestone: 8, oak_fence: 4, dirt: 2, oak_planks: 24, stone_pickaxe: 1 };
    // Checked against what is carried, as a turn is: the family names become oak.
    const expansion = call(known('roofed_well'), {}, 'north');
    assert.ok(expansion.ok);
    const [pit, ...rest] = expansion.tasks;
    // Walk away between the first structure and the others: the frame must not follow the bot.
    await executor.submit('replace', [pit!, { type: 'mark', place: 'start' }, ...rest]);
    await executor.settled();
    assert.deepEqual(outcomes, ['done', 'done', 'done', 'done', 'done', 'done']);
    // Ring around 0,64,-2; roof two above; the scaffold under the roof is gone.
    assert.equal(game.blockAt({ x: 1, y: 64, z: -1 }), 'cobblestone');
    assert.equal(game.blockAt({ x: 1, y: 65, z: -1 }), 'oak_fence');
    assert.equal(game.blockAt({ x: 0, y: 66, z: -2 }), 'oak_planks');
    assert.equal(game.blockAt({ x: 0, y: 65, z: -2 }), 'air');
    assert.equal(game.blockAt({ x: 0, y: 64, z: -2 }), 'air');
});

test('two patterns asked from the same spot do not land on one another', async () => {
    const { game, executor, places, outcomes } = setup();
    game.groundLevel = 64;
    game.inv = { oak_fence: 15, oak_fence_gate: 1, cobblestone: 33, torch: 4 };
    const coop = call(known('pen'), {}, 'north');
    const tower = call(known('lookout'), {}, 'north');
    assert.ok(coop.ok && tower.ok);
    const [pen] = coop.tasks;
    await executor.submit('replace', [pen!, ...tower.tasks]);
    await executor.settled();
    assert.deepEqual(outcomes, ['done', 'done']);
    // The pen is where it was put: x -2..2, z -5..-1.
    assert.equal(game.blockAt({ x: 0, y: 64, z: -1 }), 'oak_fence_gate');
    assert.equal(game.blockAt({ x: -2, y: 64, z: -5 }), 'oak_fence');
    assert.equal(game.blockAt({ x: 0, y: 64, z: -3 }), 'air');
    // The tower is whole, somewhere else, and not touching the pen.
    const top = places.get('lookout.top');
    assert.ok(top);
    const corner = { x: top.x - 1, y: 64, z: top.z - 1 };
    assert.equal(game.blockAt(corner), 'cobblestone');
    assert.equal(game.blockAt({ x: top.x, y: 67, z: top.z }), 'cobblestone');
    const apart = top.x - 1 > 3 || top.x + 1 < -3 || top.z - 1 > 0 || top.z + 1 < -6;
    assert.ok(apart, `tower at ${top.x},${top.z} touches the pen`);
});

test('asked for right there: what stands in the way is removed, and the pattern is built on the spot', async () => {
    const obstacles = ['0,64,-2', '0,65,-2', '1,64,-3'];
    const build = async (exact: boolean) => {
        const { game, executor, places, outcomes } = setup();
        game.groundLevel = 64;
        game.inv = { oak_fence: 15, oak_fence_gate: 1, stone_pickaxe: 1 };
        for (const key of obstacles) game.placed.set(key, 'mossy_cobblestone');
        const expansion = call(known('pen'), {}, 'north', exact);
        assert.ok(expansion.ok);
        await executor.submit('replace', expansion.tasks.filter(task => task.type === 'build'));
        await executor.settled();
        return { game, gate: places.get('pen.gate'), outcomes };
    };

    // The usual way: the pen goes beside what is there, which is left alone.
    const beside = await build(false);
    assert.deepEqual(beside.outcomes, ['done']);
    assert.notDeepEqual(beside.gate, { x: 0, y: 64, z: -1 });
    assert.equal(beside.game.blockAt({ x: 0, y: 64, z: -2 }), 'mossy_cobblestone');

    // Right there: room is made first, then the pen is built where it was asked.
    const there = await build(true);
    assert.deepEqual(there.outcomes, ['done', 'done']);
    assert.deepEqual(there.gate, { x: 0, y: 64, z: -1 });
    assert.equal(there.game.blockAt({ x: 0, y: 64, z: -2 }), 'air');
    assert.equal(there.game.blockAt({ x: 0, y: 65, z: -2 }), 'air');
    assert.equal(there.game.blockAt({ x: 1, y: 64, z: -3 }), 'air');
    assert.equal(there.game.blockAt({ x: 2, y: 64, z: -5 }), 'oak_fence');
});

test('too much to remove: refused before anything is said, with the count', () => {
    // Something wide and tall, most of it empty: a low wall with a post, twelve by twelve, four high.
    const plaza: Pattern = {
        format: 1,
        name: 'plaza',
        doc: 'A low wall with a post.',
        structures: { wall: { boxes: [{ block: 'cobblestone', from: [0, 0, 0], to: [11, 0, 0] }, { block: 'cobblestone', from: [0, 0, 11], to: [0, 3, 11] }] } },
        steps: [{ type: 'structure', name: 'wall' }],
    };
    assert.deepEqual(messages(plaza), []);
    const game = new FakeGame();
    game.groundLevel = 64;
    // Solid rock where it would go: x -5..6, z -12..-1, four levels.
    for (let x = -5; x <= 6; x++) for (let z = -12; z <= -1; z++) for (let y = 64; y <= 67; y++) game.placed.set(`${x},${y},${z}`, 'stone');
    const ask = (site: 'exact' | null) =>
        validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: 'plaza', args: {}, at: null, direction: 'north', site, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: new Map([['plaza', plaza]]) },
        );
    const refused = ask('exact');
    // 12 x 12 x 4 cells of rock, less the 16 the wall and the post take themselves.
    assert.deepEqual(refused.ok ? [] : refused.errors, [
        'Building "plaza" right there means changing 560 blocks of what is already there, and I stop at 200. Tell the player, and offer another spot or "site": null to use the nearest clear one.',
    ]);
    // The usual way has nothing to remove: it goes elsewhere.
    assert.equal(ask(null).ok, true);
});

/** A game where the bricks of a script do something: milking fills a bucket. */
class Dairy extends FakeGame {
    played: string[] = [];
    override brick(words: readonly string[] = []) {
        this.played.push(words.join(' '));
        if (words[0] === 'useon' && (this.inv.bucket ?? 0) > 0) {
            this.inv.bucket = (this.inv.bucket ?? 0) - 1;
            if (this.inv.bucket === 0) delete this.inv.bucket;
            this.inv.milk_bucket = (this.inv.milk_bucket ?? 0) + 1;
        }
        return super.brick();
    }
}

test('a script is played until what it ensures holds, and skipped when it already does', async () => {
    const script: Task = { type: 'script', label: 'milk, step 2', ensures: { kind: 'has', items: ['milk_bucket'], count: 2 }, bricks: ['hold bucket', 'useon bucket cow'] };
    const run = async (inventory: Record<string, number>, interrupt = false) => {
        const { game, executor, outcomes } = setup(new Dairy());
        game.inv = inventory;
        if (interrupt) game.interruptOnce.add('brick');
        await executor.submit('replace', [script]);
        await executor.settled();
        return { game: game as Dairy, outcomes };
    };

    const twice = await run({ bucket: 2 });
    assert.deepEqual(twice.outcomes, ['done']);
    assert.deepEqual(twice.game.played, ['hold bucket', 'useon bucket cow', 'hold bucket', 'useon bucket cow']);
    assert.equal(twice.game.inv.milk_bucket, 2);

    const already = await run({ milk_bucket: 2 });
    assert.deepEqual(already.outcomes, ['done']);
    assert.deepEqual(already.game.played, []);

    // Cut short by a reflex on the first gesture: played again from the top.
    const resumed = await run({ bucket: 2 }, true);
    assert.deepEqual(resumed.outcomes, ['done']);
    assert.equal(resumed.game.inv.milk_bucket, 2);

    const short = await run({ bucket: 1 });
    assert.deepEqual(short.outcomes, ['blocked step_failed milk, step 2 ']);
});

test('the frame of a pattern is saved as soon as it is fixed: a restart halfway builds on in it', async () => {
    const { game, executor, saved } = setup();
    game.groundLevel = 64;
    game.inv = { oak_fence: 15, oak_fence_gate: 1 };
    const coop = call(known('pen'), {}, 'north');
    assert.ok(coop.ok);
    await executor.submit('replace', [coop.tasks[0]!]);
    await executor.settled();
    // Saved while the pen is still in the queue, that is before it is finished: with where it goes.
    assert.ok(saved.some(state => { const task = state.queue[0]; return task?.type === 'build' && task.site?.frame; }));
});

test('the frame of a pattern stays on its build once the cells are laid out', async () => {
    const { game, executor, saved } = setup();
    game.groundLevel = 64;
    game.inv = { oak_fence: 15, oak_fence_gate: 1 };
    const coop = call(known('pen'), {}, 'north');
    assert.ok(coop.ok);
    await executor.submit('replace', [coop.tasks[0]!]);
    await executor.settled();
    // Laid out, the build still says where: the cells are written on the task as the layout left it.
    const laidOut = saved.flatMap(state => (state.queue[0]?.type === 'build' && state.queue[0].cells ? [state.queue[0]] : []));
    assert.ok(laidOut.length > 0 && laidOut.every(task => task.site?.frame != null));
});

test('water is a block a structure can hold: a fenced field, sown and watered in its middle', async () => {
    const { game, executor, outcomes } = setup();
    game.groundLevel = 64;
    game.inv = { oak_fence: 20, oak_fence_gate: 1, wheat_seeds: 8, water_bucket: 1, wooden_hoe: 1, stone_pickaxe: 1, dirt: 9, stick: 2, crafting_table: 1 };
    const field = {
        format: 1,
        name: 'fenced_field',
        doc: 'Three by three of wheat around a block of water, fenced, with a gate.',
        structures: {
            field: {
                boxes: [
                    { block: 'fence', from: [-2, 0, 1], to: [2, 0, 5] },
                    { block: 'air', from: [-1, 0, 2], to: [1, 1, 4] },
                    { block: 'wheat', from: [-1, 0, 2], to: [1, 0, 4] },
                    { block: 'water', from: [0, -1, 3], to: [0, -1, 3] },
                    { block: 'air', from: [0, 0, 3], to: [0, 0, 3] },
                    { block: 'fence_gate', from: [0, 0, 1], to: [0, 0, 1] },
                ],
            },
        },
        steps: [{ type: 'structure', name: 'field' }],
    };
    assert.deepEqual(checkPattern(field, { data }).map(problem => problem.message), []);
    const expansion = call(field as unknown as Pattern, {}, 'north');
    assert.ok(expansion.ok, JSON.stringify(expansion));
    await executor.submit('replace', [...expansion.tasks]);
    await executor.settled();
    assert.deepEqual(outcomes, ['done']);
    // Facing north from 0,64,0: the middle of the field is 3 ahead, at z -3; the water under it.
    assert.equal(game.blockAt({ x: 0, y: 63, z: -3 }), 'water');
    assert.equal(game.blockAt({ x: 1, y: 63, z: -3 }), 'farmland');
    assert.equal(game.blockAt({ x: 1, y: 64, z: -3 }), 'wheat');
});

test('a gate faces the way its pattern says, turned with the frame, down to the cell the hands put down', async () => {
    const { headingToWorld } = await import('../shapes.ts');
    const { yawToFace } = await import('../bricks/orientation.ts');
    // Forward is the way the frame faces; right turns clockwise.
    assert.equal(headingToWorld({ origin: { x: 0, y: 0, z: 0 }, facing: 'north' }, 'forward'), 'north');
    assert.equal(headingToWorld({ origin: { x: 0, y: 0, z: 0 }, facing: 'north' }, 'right'), 'east');
    assert.equal(headingToWorld({ origin: { x: 0, y: 0, z: 0 }, facing: 'west' }, 'back'), 'east');
    // A gate faces the way one looks, a furnace faces the one who puts it down; stone is not turned.
    assert.equal(yawToFace('oak_fence_gate', 'north'), 0);
    assert.equal(yawToFace('furnace', 'north'), Math.PI);
    assert.equal(yawToFace('stone', 'north'), null);

    const pen = {
        format: 1,
        name: 'gated',
        doc: 'A gate.',
        structures: { s: { boxes: [{ block: 'oak_fence_gate', from: [0, 0, 0], to: [0, 0, 0], facing: 'forward' }] } },
        steps: [{ type: 'structure', name: 's' }],
    };
    assert.deepEqual(checkPattern(pen, { data }), []);
    const turn = { queue: 'replace', tasks: [{ type: 'do', pattern: 'gated', args: {}, at: null, direction: 'east', site: null, terrain: null }], stance: 'keep', remember: [], reply: '' } as const;
    const validation = validateTurn(turn as never, { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, patterns: new Map([['gated', pen as never]]) });
    assert.ok(validation.ok, validation.ok ? '' : validation.errors.join('\n'));
    const build = validation.tasks.find(task => task.type === 'build');
    assert.ok(build?.type === 'build' && build.shape.kind === 'boxes');
    const cells = shapeCells(build.shape, { origin: { x: 0, y: 64, z: 0 }, facing: 'east' }, 'air', false);
    assert.equal(cells[0]?.facing, 'east');

    // On a block the game does not turn, "facing" is a mistake, said where it is.
    const stone = { ...pen, structures: { s: { boxes: [{ block: 'stone', from: [0, 0, 0], to: [0, 0, 0], facing: 'forward' }] } } };
    assert.match(checkPattern(stone, { data }).map(problem => `${problem.path}: ${problem.message}`).join('\n'), /\/structures\/s\/boxes\/0\/facing: stone is not a block the game turns/);
});

test('a parameter with no default has to be given: the player is asked for it, and nothing is made up', () => {
    // Test data: what the animals are is not something a pattern can pick for the player.
    const paddock: Pattern = {
        format: 1,
        name: 'paddock',
        doc: 'A pen for one kind of animal.',
        params: { animal: { choices: ['cow', 'sheep'], doc: 'Which animal is kept there.' }, count: { min: 2, max: 8 }, size: { default: 5, min: 3, max: 9 } },
        steps: [{ type: 'do', pattern: 'pen', args: { width: '=size', length: '=size' } }],
    };
    assert.deepEqual(messages(paddock), []);
    assert.match(catalogue(new Map([['paddock', paddock]]))[0] ?? '', /^paddock \(animal one of cow\|sheep, no default: ask the player when they did not say; count 2-8, no default: ask the player when they did not say; size 3-9, default 5\): /);
    // The model may still write null: that is how it says the player did not tell.
    assert.equal(parseAs(turnSchemaFor([paddock]), JSON.stringify({ queue: 'replace', tasks: [{ type: 'do', pattern: 'paddock', args: { animal: null, count: 4, size: null }, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: '' })).ok, true);

    const asked = (args: Record<string, Arg>) =>
        validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: 'paddock', args, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, patterns: new Map([...library.patterns, ['paddock', paddock]]) },
        );
    const refused = asked({ animal: null, count: 4, size: null });
    assert.deepEqual(refused.ok ? [] : refused.errors, [
        '"paddock" has no usual value for "animal" (Which animal is kept there: one of cow|sheep). If the player said it, write it in "args". If they did not, send no "paddock" task now: ask them for it in "reply", and send the task once they have answered.',
    ]);
    const both = asked({});
    assert.match(both.ok ? '' : (both.errors[0] ?? ''), /for "animal" \(.*\) and "count" \(2-8\)\./);
    const given = asked({ animal: 'cow', count: 4 });
    assert.equal(given.ok, true);
    // What it builds is said by its name, and each task knows which pattern it is part of.
    assert.deepEqual(given.ok ? given.tasks.map(task => [describeTask(task), task.purpose]) : [], [['build the pen of the paddock', { pattern: 'paddock', part: 'pen' }]]);

    // A pattern that calls it has to give it too: said when that pattern is checked, not in the middle of a game.
    const farm = { format: 1, name: 'farm', doc: 'A paddock.', steps: [{ type: 'do', pattern: 'paddock', args: { count: 2 } }] };
    assert.deepEqual(
        checkPattern(farm, { data, library: new Map([...library.patterns, ['paddock', paddock]]) }).map(problem => `${problem.path}: ${problem.message}`),
        ['/steps/0: in "paddock", /args: "animal" of "paddock" has no usual value and was not given: it is one of cow|sheep.'],
    );
    // An example is a call like any other.
    assert.deepEqual(messages({ ...paddock, example: 'a paddock for cows', exampleArgs: { animal: 'cow' } }), ['/exampleArgs: "count" of "paddock" has no usual value and was not given: it is 2-8.']);
});

test('a problem says what is wrong as data, the contract a client words it from', () => {
    // The message is left out: the client reads the code and its fields alone.
    const typed = (raw: unknown) => checkPattern(raw, { data, library: patterns }).map(({ message: _message, ...problem }) => problem);
    const base = { format: 1, name: 'faulty', doc: 'Faults.', steps: [{ type: 'obtain', item: 'stick', count: 1 }] };
    assert.deepEqual(typed({ ...base, params: { crop: { choices: ['wheat'], default: 'oak' } } }), [
        { path: '/params/crop/default', code: 'invalid_choice', value: 'oak', choices: ['wheat'] },
    ]);
    assert.deepEqual(typed({ ...base, params: { width: { min: 5, max: 2 } } }), [{ path: '/params/width/max', code: 'out_of_range', value: 2, min: 5, max: 64 }]);
    assert.deepEqual(typed({ ...base, params: { width: { min: 1, max: 9, default: 3 } }, example: 'faulty', exampleArgs: { width: 'big', depth: 2 } }), [
        { path: '/exampleArgs', code: 'wrong_type', parameter: 'width', expected: 'number' },
        { path: '/exampleArgs', code: 'unknown_name', name: 'depth', expected: 'parameter', known: ['width'] },
    ]);
    assert.deepEqual(typed({ ...base, steps: [{ type: 'do', pattern: 'faulty' }] }), [{ path: '/steps', code: 'calls_itself', chain: ['faulty', 'faulty'] }]);
    const box = { boxes: [{ from: [0, 0, 0], to: [0, 0, 0], block: 'stick' }] };
    assert.deepEqual(typed({ ...base, structures: { hut: box } }), [
        { path: '/structures/hut/boxes/0/block', code: 'unknown_name', name: 'stick', expected: 'block', actual: 'item', known: ['ice'] },
        { path: '/structures/hut', code: 'not_built', structure: 'hut' },
    ]);
    assert.deepEqual(typed({ ...base, steps: [{ type: 'script', ensures: { has: 'stick', count: 1 }, do: ['fly away'] }] }).map(({ path, code }) => [path, code]), [['/steps/0/do/0', 'unknown_name']]);
    assert.deepEqual(typed({ ...base, steps: [{ type: 'do', pattern: 'pen', args: { width: 99 } }] }).map(({ path, code }) => [path, code]), [['/steps/0', 'in_pattern']]);
    assert.deepEqual(typed({ ...base, steps: [{ type: 'obtain', item: 'stone_axee', count: 1 }] }), [
        { path: '/steps/0', code: 'unknown_name', name: 'stone_axee', expected: 'item', known: ['stone_axe', 'stone', 'stone_hoe'] },
    ]);
});

test('a pattern laid on the block the player hits checks out: the checker cannot know the block, a player can always show one', () => {
    const round = { format: 1, name: 'round_it', doc: 'A room dug round the block the player hits.', structures: { room: { boxes: [{ block: 'air', from: [-1, 0, -1], to: [1, 1, 1] }] } }, anchor: [0, 0, 0], steps: [{ type: 'structure', name: 'room' }] };
    const caller = { format: 1, name: 'round_hit', doc: 'The room round what is hit.', steps: [{ type: 'do', pattern: 'round_it', args: {}, at: 'hit', site: 'exact', terrain: 'none' }] };
    const library = new Map(patterns);
    library.set('round_it', round as unknown as Pattern);
    assert.deepEqual(checkPattern(caller, { data, library }).map(problem => problem.message), []);
});

test('a cell one step digs and a later one fills is left to the later step: a second run does not break what was put there', () => {
    const workshop: Pattern = {
        format: 1,
        name: 'workshop',
        doc: 'A room with a table in it.',
        structures: {
            room: { boxes: [{ block: 'air', from: [0, 0, 0], to: [2, 1, 2] }] },
            table: { boxes: [{ block: 'crafting_table', from: [1, 0, 1], to: [1, 0, 1] }] },
        },
        steps: [
            { type: 'structure', name: 'room' },
            { type: 'structure', name: 'table' },
        ],
    } as Pattern;
    const expansion = call(workshop, {}, 'north');
    assert.ok(expansion.ok, JSON.stringify(expansion));
    const boxesOf = (part: string) =>
        expansion.tasks.filter(task => task.type === 'build' && task.purpose?.part === part).flatMap(task => (task.type === 'build' && task.shape.kind === 'boxes' ? task.shape.boxes : []));
    const dug = boxesOf('room').map(box => box.from.join(','));
    const [table] = boxesOf('table');
    assert.equal(table?.block, 'crafting_table');
    assert.equal(dug.length, 17);
    assert.ok(!dug.includes(table!.from.join(',')));
});

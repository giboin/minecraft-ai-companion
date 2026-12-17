import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { data, FakeGame } from '../fake_game.ts';
import { knowledgeOf } from '../engine/knowledge.ts';
import { resolveTask, validateTurn } from '../validate.ts';
import { BLANK_WORLD } from './blank_world.ts';
import { checkPattern } from './check.ts';
import { expand } from './expand.ts';
import { DEFAULT_LIBRARY, DEFAULT_PATTERNS, loadLibrary } from './library.ts';
import type { Pattern } from './schema.ts';

const defaults = loadLibrary([DEFAULT_LIBRARY, DEFAULT_PATTERNS], data);

/** Folders of pattern files, written for one test and gone after it. */
function folders(files: Record<string, Record<string, unknown>>, run: (paths: string[]) => void): void {
    const root = mkdtempSync(join(tmpdir(), 'patterns-'));
    try {
        const paths = Object.keys(files).map(folder => join(root, folder));
        for (const [folder, contents] of Object.entries(files)) {
            mkdirSync(join(root, folder));
            for (const [file, pattern] of Object.entries(contents)) writeFileSync(join(root, folder, file), JSON.stringify(pattern));
        }
        run(paths);
    } finally {
        rmSync(root, { recursive: true });
    }
}

const tools = (item: string): Record<string, unknown> => ({ format: 1, name: 'tools', doc: `A ${item}.`, steps: [{ type: 'obtain', item, count: 1 }] });

test('the default patterns pass the checker beside the library', () => {
    assert.deepEqual(defaults.rejected, []);
    for (const name of ['prepare_nether', 'prepare_end', 'prepare_long_trip', 'prepare_caving', 'prepare_underwater', 'prepare_raid']) assert.ok(defaults.patterns.has(name), name);
});

test('a pattern of a later folder replaces the one of the same name, and a broken one leaves it in place', () => {
    folders({ defaults: { 'tools.json': tools('wooden_pickaxe') }, player: { 'mine.json': tools('stone_pickaxe') } }, ([first, second]) => {
        const loaded = loadLibrary([first!, second!], data);
        assert.deepEqual(loaded.rejected, []);
        assert.deepEqual(loaded.patterns.get('tools')?.steps, [{ type: 'obtain', item: 'stone_pickaxe', count: 1 }]);
    });
    folders({ defaults: { 'tools.json': tools('wooden_pickaxe') }, player: { 'mine.json': tools('no_such_thing') } }, ([first, second]) => {
        const loaded = loadLibrary([first!, second!], data);
        assert.deepEqual(loaded.patterns.get('tools')?.steps, [{ type: 'obtain', item: 'wooden_pickaxe', count: 1 }]);
        assert.deepEqual(loaded.rejected.map(entry => entry.file), [join(second!, 'mine.json')]);
    });
});

test('an optional step that cannot be done is left out, with why, and the rest goes ahead', () => {
    const pattern: Pattern = {
        format: 1,
        name: 'kit',
        doc: 'A pickaxe, and a fire resistance potion if one can be had.',
        steps: [
            { type: 'obtain', item: 'stone_pickaxe', count: 1 },
            { type: 'obtain', item: 'potion_of_fire_resistance', count: 1, optional: true },
        ],
    };
    assert.deepEqual(checkPattern(pattern, { data, library: new Map() }), []);
    const expansion = expand(pattern, {}, { data, library: new Map(), at: null, direction: null, resolve: (request, places) => resolveTask(request, { data, world: BLANK_WORLD, player: 'louis', knownPlaces: places, hasRoom: true }) });
    assert.ok(expansion.ok);
    assert.deepEqual(expansion.tasks.map(task => (task.type === 'obtain' ? task.items : task.type)), [['stone_pickaxe']]);
    assert.deepEqual(expansion.left.map(entry => entry.step), ['1 potion_of_fire_resistance']);
    assert.match(expansion.left[0]!.why, /blaze_rod/);
});

test('a step written wrong is refused, optional or not, and only a task or a "do" may be optional', () => {
    const steps = (step: Record<string, unknown>): Pattern => ({ format: 1, name: 'kit', doc: 'A kit.', structures: { spot: { boxes: [{ block: 'dirt', from: [0, 0, 0], to: [0, 0, 0] }] } }, steps: [{ type: 'structure', name: 'spot' }, step] as Pattern['steps'] });
    const messages = (pattern: Pattern) => checkPattern(pattern, { data, library: new Map() }).map(problem => `${problem.path}: ${problem.message}`);
    assert.match(messages(steps({ type: 'obtain', item: 'torch', count: 1, colour: 'red', optional: true })).join(), /colour/);
    assert.deepEqual(messages(steps({ type: 'structure', name: 'spot', optional: true })), ['/steps/1/optional: only a task or a "do" step can be optional, not a "structure"']);
});

test('the turn says which optional steps of a pattern are left out', () => {
    const validation = validateTurn(
        { queue: 'replace', tasks: [{ type: 'do', pattern: 'prepare_underwater', args: { meals: 8 }, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
        { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, patterns: defaults.patterns },
    );
    assert.ok(validation.ok, validation.ok ? '' : validation.errors.join(' '));
    assert.deepEqual(validation.tasks.map(task => (task.type === 'obtain' ? task.count : task.type)), [8]);
    assert.deepEqual(validation.left.map(entry => entry.step), ['3 potion_of_water_breathing']);
});

test('a step kept only for what is carried: rockets for a long trip with wings, none and nothing said without', () => {
    const trip = (game: FakeGame) => {
        const validation = validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: 'prepare_long_trip', args: { meals: 8 }, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns: defaults.patterns },
        );
        assert.ok(validation.ok, validation.ok ? '' : validation.errors.join(' '));
        return [...validation.tasks.flatMap(task => (task.type === 'obtain' ? task.items : [])), ...validation.left.map(entry => entry.step)].join(' ');
    };
    assert.doesNotMatch(trip(new FakeGame()), /firework_rocket/);
    const winged = new FakeGame();
    winged.wearing = { elytra: 1 };
    assert.match(trip(winged), /firework_rocket/);
    const carried = new FakeGame();
    carried.inv = { elytra: 1 };
    assert.match(trip(carried), /firework_rocket/);
});

test('"if_carried" names an item of the game, on a task or a "do" only', () => {
    const steps = (step: Record<string, unknown>): Pattern => ({ format: 1, name: 'kit', doc: 'A kit.', structures: { spot: { boxes: [{ block: 'dirt', from: [0, 0, 0], to: [0, 0, 0] }] } }, steps: [{ type: 'structure', name: 'spot' }, step] as Pattern['steps'] });
    const messages = (pattern: Pattern) => checkPattern(pattern, { data, library: new Map() }).map(problem => `${problem.path}: ${problem.message}`);
    assert.deepEqual(messages(steps({ type: 'obtain', item: 'torch', count: 1, if_carried: 'elytra' })), []);
    assert.match(messages(steps({ type: 'obtain', item: 'torch', count: 1, if_carried: 'wings' })).join(), /\/steps\/1\/if_carried: "wings" is no item/);
    assert.match(messages(steps({ type: 'structure', name: 'spot', if_carried: 'elytra' })).join(), /only a task or a "do"/);
});

test('"meals" is anything eaten, as the engine counts a meal, where "food" is raw meat', () => {
    const items = (item: string) => {
        const task = resolveTask({ type: 'obtain', item, count: 4 }, { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false });
        return 'type' in task && task.type === 'obtain' ? task.items : task;
    };
    assert.deepEqual(items('meals'), knowledgeOf(data).meals);
    assert.ok((items('Repas') as readonly string[]).includes('bread'));
    assert.equal((items('food') as readonly string[]).includes('bread'), false);
});

test('a whole armor asked for in one "obtain" is sent back as its four pieces', () => {
    const refusal = resolveTask({ type: 'obtain', item: 'iron armor or better', count: 1 }, { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false });
    assert.deepEqual(refusal, { code: 'refused', message: '"iron armor or better" is not one item but four pieces: send one "obtain" for each, count 1: "iron_helmet or better", "iron_chestplate or better", "iron_leggings or better", "iron_boots or better".' });
});

test('every default pattern is promised by the validator, its dry run included, with what is left out said', () => {
    for (const [name, pattern] of defaults.patterns) {
        if (!name.startsWith('prepare_')) continue;
        const validation = validateTurn(
            { queue: 'replace', tasks: [{ type: 'do', pattern: name, args: {}, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: '' },
            { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, patterns: defaults.patterns },
        );
        assert.ok(validation.ok, `${name}: ${validation.ok ? '' : validation.errors.join(' ')}`);
        // A task for every step but those left out, and only optional ones may be; a step for what is not carried is not there at all.
        const optional = pattern.steps.filter(step => 'optional' in step && step.optional === true).length;
        const absent = pattern.steps.filter(step => typeof step.if_carried === 'string').length;
        assert.equal(validation.tasks.length, pattern.steps.length - absent - validation.left.length, name);
        assert.ok(validation.left.length <= optional, name);
        for (const left of validation.left) assert.ok(left.why.length > 0, `${name}: ${left.step}`);
    }
});

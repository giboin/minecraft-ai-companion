// Livestock: breeding, leading animals somewhere, and the animals a herd grows from being
// left alone. Against the fake game for the engine and the turn, a stub for the rule.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { installHands, refusals } from './bricks/hands.ts';
import { enforceCaution, spared } from './bricks/rules.ts';
import type { BrickBot } from './bricks/types.ts';
import { Engine } from './engine/engine.ts';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { livestockNamed } from './livestock.ts';
import { checkPattern } from './patterns/check.ts';
import { DEFAULT_LIBRARY, loadLibrary } from './patterns/library.ts';
import { describeReport } from './progress.ts';
import type { Turn } from './schema.ts';
import type { ExecutorEvent, Position, Task, TaskReport } from './types.ts';
import { validateTurn } from './validate.ts';

enforceCaution();

function setup(inventory: Record<string, number> = {}, visible: string[] = []) {
    const game = new FakeGame();
    game.inv = inventory;
    for (const kind of visible) game.visible.add(kind);
    const reports: TaskReport[] = [];
    const places = new Map<string, Position>([['pen', { x: 10, y: 64, z: 10 }]]);
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places,
        rooms: { last: () => undefined, save: () => {} },
        containers: new FakeContainers(),
        emit: (event: ExecutorEvent) => void (event.type === 'task_finished' && reports.push(event.report)),
        persist: () => {},
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const run = async (...tasks: Task[]) => {
        await executor.submit('replace', tasks);
        await executor.settled();
        return reports.map(report => (report.outcome === 'done' ? 'done' : report.reason));
    };
    return { game, run, reports, places };
}

const breed = (mob: string, pairs = 1): Task => ({ type: 'breed', mob, pairs });
const herd = (mob: string, count: number, place = 'pen'): Task => ({ type: 'herd', mob, count, place });

test('the table: an animal by its name, singular or plural', () => {
    assert.deepEqual(['cow', 'cows', 'Chickens', 'sheep', 'pig'].map(word => livestockNamed(word)?.mob), ['cow', 'cow', 'chicken', 'sheep', 'pig']);
    assert.equal(livestockNamed('zombie'), undefined);
});

test('two grown cows and wheat in the bags: they are fed, and there is a calf', async () => {
    const { game, run } = setup({ wheat: 4 });
    game.herds.cow = { adults: 3, young: 0, led: 0 };
    assert.deepEqual(await run(breed('cow', 2)), ['done']);
    // Three cows make one pair, whatever was asked.
    assert.deepEqual([game.herds.cow.young, game.inv.wheat], [1, 2]);
});

test('breeding takes two', async () => {
    const { game, run, reports } = setup({ wheat: 4 });
    game.herds.cow = { adults: 1, young: 3, led: 0 };
    assert.deepEqual(await run(breed('cow')), ['no_pair']);
    assert.match(describeReport(reports[0]!, []), /Reason: breeding takes two grown cow, and there are not two around/);
    assert.deepEqual(game.calls, []);
});

test('what they are fed with is fetched like anything else: wheat for the cows is harvested first', async () => {
    const { game, run } = setup({}, ['wheat:ripe']);
    game.herds.cow = { adults: 2, young: 0, led: 0 };
    assert.deepEqual(await run(breed('cow')), ['done']);
    assert.deepEqual(game.calls, ['mine wheat', 'breed cow']);
    assert.equal(game.herds.cow.young, 1);
});

test('no food to be had right now: the same answers as for anything that grows or is far to seek', async () => {
    const waiting = setup({}, ['wheat:growing']);
    waiting.game.herds.cow = { adults: 2, young: 0, led: 0 };
    assert.deepEqual(await waiting.run(breed('cow')), ['not_ready']);
    const far = setup();
    far.game.herds.pig = { adults: 2, young: 0, led: 0 };
    assert.deepEqual(await far.run(breed('pig')), ['scarce']);
    assert.match(describeReport(far.reports[0]!, []), /getting carrot, which only comes from the fields of a village means a long search/);
});

test('animals that have just bred will not again: nothing to do for now, said as such', async () => {
    const { game, run, reports } = setup({ wheat: 4 });
    game.herds.sheep = { adults: 2, young: 1, led: 0 };
    game.resting = true;
    assert.deepEqual(await run(breed('sheep')), ['resting']);
    assert.equal(game.inv.wheat, 4);
    assert.equal(
        describeReport(reports[0]!, []),
        'TASK WAITING: breed 1 pair(s) of sheep. the sheep would not breed: they did a few minutes ago, or are still too young; there is nothing I can do about it for now. Nothing went wrong: tell the player to ask again later.',
    );
});

test('leading animals to a place: done when they stand there', async () => {
    const { game, run } = setup({ wheat_seeds: 3 });
    game.herds.chicken = { adults: 2, young: 1, led: 0 };
    assert.deepEqual(await run(herd('chicken', 2)), ['done']);
    assert.deepEqual(game.calls, ['herd chicken']);
    assert.deepEqual(game.ledTo, { x: 10, y: 64, z: 10 });
    // Already there: nothing to do.
    game.calls.length = 0;
    assert.deepEqual((await run(herd('chicken', 2))).slice(-1), ['done']);
    assert.deepEqual(game.calls, []);
});

test('nothing to lead, nowhere to lead to, or animals that will not come', async () => {
    const none = setup({ wheat: 2 });
    assert.deepEqual(await none.run(herd('cow', 2)), ['not_found']);
    const nowhere = setup({ wheat: 2 });
    nowhere.game.herds.cow = { adults: 2, young: 0, led: 0 };
    assert.deepEqual(await nowhere.run(herd('cow', 2, 'barn')), ['unknown_place']);
    const stubborn = setup({ wheat: 2 });
    stubborn.game.herds.cow = { adults: 2, young: 0, led: 0 };
    stubborn.game.broken.add('herd cow');
    assert.deepEqual(await stubborn.run(herd('cow', 2)), ['step_failed']);
});

test('the turn: what cannot be done is said before anything is promised', () => {
    const check = (prepare: (game: FakeGame) => void, ...tasks: Turn['tasks']) => {
        const game = new FakeGame();
        prepare(game);
        const validation = validateTurn({ queue: 'replace', tasks, stance: 'keep', remember: [], reply: '' }, { data, world: game, player: 'louis', knownPlaces: ['pen.center'], hasRoom: false });
        return validation.ok ? validation.tasks : validation.errors;
    };
    const cows = (adults: number) => (game: FakeGame) => {
        game.herds.cow = { adults, young: 0, led: 0 };
        game.visible.add('wheat:ripe');
    };
    assert.deepEqual(check(cows(4), { type: 'breed', animal: 'cows', count: null }), [{ type: 'breed', mob: 'cow', pairs: 1 }]);
    assert.deepEqual(check(cows(5), { type: 'breed', animal: 'cow', count: 8 }), [{ type: 'breed', mob: 'cow', pairs: 2 }]);
    assert.match(String(check(cows(1), { type: 'breed', animal: 'cow', count: null })[0]), /^Breeding takes two grown cows, and I see 1 around\. Add before this task {"type":"herd","animal":"cow"/);
    assert.match(String(check(() => {}, { type: 'breed', animal: 'wolf', count: null })[0]), /^"wolf" is not an animal I know how to breed\. I breed: cow, mooshroom, sheep, chicken, pig, rabbit\.$/);
    // The food is the obstacle: wheat that is still growing, carrots that are far to seek.
    const growing = (game: FakeGame) => {
        game.herds.cow = { adults: 2, young: 0, led: 0 };
        game.visible.add('wheat:growing');
    };
    // Still growing: accepted, the task will end waiting for it rather than the whole turn being refused.
    assert.deepEqual(check(growing, { type: 'breed', animal: 'cow', count: null }), [{ type: 'breed', mob: 'cow', pairs: 1 }]);
    const pigs = (game: FakeGame) => void (game.herds.pig = { adults: 2, young: 0, led: 0 });
    assert.match(String(check(pigs, { type: 'breed', animal: 'pig', count: null })[0]), /^pigs are fed with carrot to breed\. Getting carrot means a long search: carrot only comes from the fields of a village/);

    const hens = (game: FakeGame) => {
        game.herds.chicken = { adults: 3, young: 0, led: 0 };
        game.visible.add('short_grass');
    };
    assert.deepEqual(check(hens, { type: 'herd', animal: 'chicken', count: 2, to: 'pen.center' }), [{ type: 'herd', mob: 'chicken', count: 2, place: 'pen.center' }]);
    assert.match(String(check(hens, { type: 'herd', animal: 'chicken', count: 2, to: 'the barn' })[0]), /^I know no place called "the barn" to lead the chickens to\. Places I know: pen\.center\. Lead them to one of those\.$/);
    // None in sight: they are looked for around, as prey is.
    const grass = (game: FakeGame) => void game.visible.add('short_grass');
    assert.deepEqual(check(grass, { type: 'herd', animal: 'chicken', count: 2, to: 'pen.center' }), [{ type: 'herd', mob: 'chicken', count: 2, place: 'pen.center' }]);
    // Led to a pen earlier in the same turn: they will be there to breed, though not in sight yet.
    const wheat = (game: FakeGame) => void game.visible.add('wheat:ripe');
    assert.deepEqual(check(wheat, { type: 'herd', animal: 'cow', count: 2, to: 'pen.center' }, { type: 'breed', animal: 'cow', count: null }), [
        { type: 'herd', mob: 'cow', count: 2, place: 'pen.center' },
        // Bred where they are led, not wherever the bot happens to stand.
        { type: 'breed', mob: 'cow', pairs: 1, place: 'pen.center' },
    ]);
    // No wheat anywhere: refused, with the field to put first; with that field first, the whole farm is accepted and waits for it.
    const bare = (game: FakeGame) => void game.visible.add('short_grass');
    assert.match(String(check(bare, { type: 'herd', animal: 'sheep', count: 2, to: 'pen.center' })[0]), /Add a field before this task .* and keep every task/);
    const field: Turn['tasks'][number] = { type: 'build', shape: 'floor', block: 'wheat', width: 3, length: 3, height: null, at: null, direction: null, boxes: [] };
    const farm = check(bare, field, { type: 'herd', animal: 'sheep', count: 2, to: 'pen.center' }, { type: 'breed', animal: 'sheep', count: null });
    assert.deepEqual(farm.slice(1), [
        { type: 'herd', mob: 'sheep', count: 2, place: 'pen.center' },
        { type: 'breed', mob: 'sheep', pairs: 1, place: 'pen.center' },
    ]);
});

test('a pattern can ask that animals stand somewhere, and lead them there', () => {
    const coop = {
        format: 1,
        name: 'hen_house',
        doc: 'A small pen with two hens in it.',
        structures: { pen: { boxes: [{ block: 'fence', from: [0, 0, 0], to: [2, 0, 2] }, { block: 'air', from: [1, 0, 1], to: [1, 0, 1] }], marks: { middle: [1, 0, 1] } } },
        steps: [
            { type: 'structure', name: 'pen' },
            { type: 'herd', animal: 'chicken', count: 2, to: '@middle' },
            { type: 'script', ensures: { creatures: 'chicken', near: '@middle', within: 3, count: 2 }, do: ['wait 1000'] },
        ],
    };
    const messages = (pattern: object) => checkPattern(pattern, { data }).map(problem => `${problem.path}: ${problem.message}`);
    assert.deepEqual(messages(coop), []);
    assert.deepEqual(messages({ ...coop, steps: [coop.steps[0], { type: 'script', ensures: { creatures: 'chicken', near: '@door' }, do: ['wait 1000'] }] }), [
        '/steps/1/ensures/near: "door" is not a mark of this pattern (marks: middle)',
    ]);
});

test('a script waits on creatures being somewhere', async () => {
    const { game, run } = setup();
    game.herds.chicken = { adults: 2, young: 0, led: 2 };
    game.ledTo = { x: 10, y: 64, z: 10 };
    const script = (count: number): Task => ({ type: 'script', label: 'hens in', ensures: { kind: 'creatures', mob: 'chicken', place: 'pen', within: 3, count }, bricks: ['wait 10'] });
    // Two are there: nothing is played. Three are asked for: the gestures are played, and it still does not hold.
    assert.deepEqual(await run(script(2)), ['done']);
    assert.deepEqual(game.calls, []);
    assert.deepEqual((await run(script(3))).slice(-1), ['step_failed']);
});

// ---- the rule, against a stub of the game ------------------------------------------------

function pasture(fences: string[], animals: { id: number; name: string; at: [number, number, number]; young?: boolean }[]) {
    const calls: string[] = [];
    const blocks = new Set(fences);
    const entities = Object.fromEntries(animals.map(animal => [animal.id, { id: animal.id, name: animal.name, type: 'animal', position: new Vec3(...animal.at), metadata: Object.assign([], { 16: animal.young === true }) }]));
    const bot = {
        interrupt_code: false,
        output: '',
        entity: { position: new Vec3(0.5, 64, 0.5), onGround: true },
        entities,
        blockAt: (p: Vec3) => ({ name: blocks.has(`${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`) ? 'oak_fence' : 'air', position: p.floored() }),
        attack: (entity: { id: number }) => void calls.push(`attack ${entity.id}`),
        pathfinder: { setMovements() {} },
    };
    const typed = bot as unknown as BrickBot & typeof bot;
    installHands(typed);
    return { bot: typed, calls, entity: (id: number) => entities[id] as never };
}

test('wild animals are fair game; the young never are', () => {
    const { bot, calls, entity } = pasture([], [{ id: 1, name: 'cow', at: [5, 64, 5] }, { id: 2, name: 'cow', at: [6, 64, 5], young: true }]);
    assert.equal(spared(bot, entity(1)), null);
    assert.equal(spared(bot, entity(2)), 'that cow is still young');
    bot.attack(entity(1));
    bot.attack(entity(2));
    assert.deepEqual(calls, ['attack 1']);
    assert.equal(refusals(bot).last?.message, 'breeders: that cow is still young');
});

test('in a pen, the last two grown ones are kept to breed; a third is not', () => {
    const fences = ['3,64,3', '3,64,7', '7,64,3', '7,64,7'];
    const two = pasture(fences, [{ id: 1, name: 'cow', at: [5, 64, 5] }, { id: 2, name: 'cow', at: [6, 64, 5] }, { id: 3, name: 'cow', at: [5, 64, 6], young: true }]);
    assert.equal(spared(two.bot, two.entity(1)), 'the last 2 cows of a pen are kept to breed');
    const three = pasture(fences, [{ id: 1, name: 'cow', at: [5, 64, 5] }, { id: 2, name: 'cow', at: [6, 64, 5] }, { id: 3, name: 'cow', at: [5, 64, 6] }]);
    assert.equal(spared(three.bot, three.entity(1)), null);
    three.bot.attack(three.entity(1));
    assert.deepEqual(three.calls, ['attack 1']);
    // Sheep in the same pen do not make up for the cows; a zombie is nobody's livestock.
    const mixed = pasture(fences, [{ id: 1, name: 'cow', at: [5, 64, 5] }, { id: 2, name: 'sheep', at: [6, 64, 5] }, { id: 3, name: 'sheep', at: [5, 64, 6] }, { id: 4, name: 'zombie', at: [5, 64, 4] }]);
    assert.equal(spared(mixed.bot, mixed.entity(1)), 'the last 2 cows of a pen are kept to breed');
    assert.equal(spared(mixed.bot, mixed.entity(4)), null);
});

test('a field sown by a pattern feeds the animals led and bred after it, in the same turn', () => {
    const game = new FakeGame();
    game.visible.add('short_grass');
    const { patterns } = loadLibrary(DEFAULT_LIBRARY, data);
    const turn: Turn = {
        queue: 'replace',
        tasks: [
            { type: 'do', pattern: 'pen', args: { width: null, length: null }, at: null, direction: null, site: null, terrain: null },
            { type: 'do', pattern: 'field', args: { crop: 'wheat', width: null, length: null, irrigate: null }, at: null, direction: null, site: null, terrain: null },
            { type: 'herd', animal: 'sheep', count: 2, to: 'pen.center' },
            { type: 'breed', animal: 'sheep', count: null },
        ],
        stance: 'keep',
        remember: [],
        reply: '',
    };
    const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns });
    assert.ok(validation.ok, validation.ok ? '' : validation.errors.join('\n'));
    assert.deepEqual(validation.tasks.slice(-2).map(task => task.type), ['herd', 'breed']);
});

test('a herd with nowhere to go and nothing to lead them with: both said in one refusal', () => {
    const game = new FakeGame();
    game.visible.add('short_grass');
    const turn: Turn = { queue: 'replace', tasks: [{ type: 'herd', animal: 'sheep', count: 4, to: 'pen.center' }], stance: 'keep', remember: [], reply: '' };
    const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!validation.ok);
    assert.match(validation.errors.join(' '), /I know no place called "pen\.center".*sheeps follow whoever holds wheat/);
    // With the pen pattern taught, the refusal names the task that makes the place.
    const { patterns } = loadLibrary(DEFAULT_LIBRARY, data);
    const taught = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns });
    assert.ok(!taught.ok);
    assert.match(taught.errors.join(' '), /Add before this task \{"type":"do","pattern":"pen".*"to":"pen\.center"/);
});

test('what this turn builds is not torn down by a later build put "exactly" on it', () => {
    const game = new FakeGame();
    const { patterns } = loadLibrary(DEFAULT_LIBRARY, data);
    const pen = { type: 'do', pattern: 'pen', args: { width: null, length: null }, at: null, direction: null, site: null, terrain: null } as const;
    const field = { type: 'do', pattern: 'field', args: { crop: 'wheat', width: null, length: null, irrigate: null }, at: 'pen.center', direction: null, site: 'exact', terrain: null } as const;
    const turn = { queue: 'replace', tasks: [pen, field], stance: 'keep', remember: [], reply: '' } as unknown as Turn;
    const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, patterns });
    assert.ok(!validation.ok);
    assert.match(validation.errors.join(' '), /"site":"exact" at "pen\.center" would tear down/);
    assert.equal(validation.kept.length, 1);
});

test('breeding asked on its own, the animals already in a pen: they are bred there, wherever the bot stands', async () => {
    const pen = { x: 10, y: 64, z: 10 };
    const game = new FakeGame();
    game.herds.sheep = { adults: 2, young: 0, led: 2 };
    game.ledTo = pen;
    game.inv = { wheat: 2 };
    const turn: Turn = { queue: 'replace', tasks: [{ type: 'breed', animal: 'sheep', count: null }], stance: 'keep', remember: [], reply: '' };
    const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: ['pen.center'], placeAt: () => pen, hasRoom: false });
    assert.ok(validation.ok, validation.ok ? '' : validation.errors.join(' '));
    assert.deepEqual(validation.tasks, [{ type: 'breed', mob: 'sheep', pairs: 1, place: 'pen.center' }]);
});

test('the ground of a pen is its inside: what stands across the fence is not in it, however close', async () => {
    const { groundOf } = await import('./compositions/farm.ts');
    // A 5 by 5 pen of fences on flat grass at y 64, its centre at 0,0; a gate on the east side.
    const fence = (x: number, z: number) => Math.abs(x) === 2 || Math.abs(z) === 2;
    const blockAt = (p: { x: number; y: number; z: number }) => {
        const name = p.y < 64 ? 'grass_block' : p.y === 64 && fence(p.x, p.z) ? (p.x === 2 && p.z === 0 ? 'oak_fence_gate' : 'oak_fence') : 'air';
        return { name, boundingBox: name === 'air' ? 'empty' : 'block', getProperties: () => ({}) };
    };
    const bot = { blockAt } as unknown as Parameters<typeof groundOf>[0];
    const ground = groundOf(bot, { x: 0, y: 64, z: 0 }, 4);
    assert.equal(ground.size, 9);
    for (const outside of ['-3,0', '3,0', '0,3', '3,-3', '2,0']) assert.ok(!ground.has(outside), outside);
    // A spot on the gate stands for what it closes in, not for the grass outside it.
    assert.deepEqual([...groundOf(bot, { x: 2, y: 64, z: 0 }, 4)].sort(), [...ground].sort());
    // In the open, all the cells around.
    const open = groundOf({ blockAt: (p: { y: number }) => ({ name: p.y < 64 ? 'grass_block' : 'air', boundingBox: p.y < 64 ? 'block' : 'empty', getProperties: () => ({}) }) } as unknown as Parameters<typeof groundOf>[0], { x: 0, y: 64, z: 0 }, 2);
    assert.equal(open.size, 25);
});

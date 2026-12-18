import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from '../fake_game.ts';
import type { ExecutorEvent, ExecutorState, MachineStep, Position, Task, TaskReport } from '../types.ts';
import { describeReport } from '../progress.ts';
import { validateTurn } from '../validate.ts';
import { Engine } from './engine.ts';
import { knowledgeOf } from './knowledge.ts';
import { levelOf, pointsAt } from './model.ts';
import { perceive } from './perception.ts';
import { operatorOf } from './operators.ts';
import { plan } from './planner.ts';

/** The xp farm the player showed, as the engine's places tell it. */
const FARM = { x: 20, y: 64, z: -8 };
const withFarm = (farm: Position | null, dimension = 'overworld') =>
    Object.assign(new Map<string, Position>(), { known: (kind: string, world: string) => (farm && kind === 'xp_farm' && world === dimension ? [farm] : []) });

function setup(places: Map<string, Position> = new Map<string, Position>()) {
    const game = new FakeGame();
    const events: ExecutorEvent[] = [];
    let saved: ExecutorState = { queue: [], stance: { kind: 'free' } };
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places,
        rooms: { last: () => undefined, save: () => {} },
        containers: new FakeContainers(),
        emit: event => events.push(event),
        persist: state => {
            saved = state;
        },
        sleep: () => new Promise(resolve => setImmediate(resolve)),
    });
    const reports = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report] : []));
    return { game, executor, reports, saved: () => saved };
}

/** What a report says the task made, when it is done. */
const resultOf = (report: TaskReport | undefined) => (report?.outcome === 'done' ? report.result : undefined);

const enchant = (item: string, count = 1): Task => ({ type: 'enchant', item, count });

test('the levels of experience a point count makes, as the game reckons them', () => {
    assert.equal(pointsAt(1), 7);
    assert.equal(pointsAt(3), 27);
    assert.equal(pointsAt(30), 1395);
    assert.equal(levelOf(26), 2);
    assert.equal(levelOf(27), 3);
    assert.equal(levelOf(1395), 30);
});

test('what the table takes, and what comes out of it under another name', () => {
    const know = knowledgeOf(data);
    for (const item of ['diamond_sword', 'iron_pickaxe', 'bow', 'fishing_rod', 'iron_chestplate', 'book']) assert.ok(know.enchantable.has(item), item);
    for (const item of ['shears', 'elytra', 'stick', 'flint_and_steel']) assert.ok(!know.enchantable.has(item), item);
    assert.equal(know.enchantedAs.book, 'enchanted_book');
    assert.equal(know.experience.coal_ore?.item, 'coal');
});

test('levels are mined out of ore before the table, with lapis and the item at hand', () => {
    const game = new FakeGame();
    game.visible.add('coal_ore').add('enchanting_table');
    game.inv = { iron_sword: 1, lapis_lazuli: 5, stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    const goal = { kind: 'enchanted' as const, items: ['iron_sword'], count: 1 };
    const know = knowledgeOf(data);
    const result = plan(goal, perceive([goal], { world: game, know, ledger: {} }), know);
    assert.ok(result.ok);
    assert.deepEqual(
        result.actions.map(action => action.op),
        ['mine', 'enchant'],
    );
});

test('a sword enchanted: the levels gathered first, then the table', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('coal_ore').add('enchanting_table');
    game.inv = { iron_sword: 1, lapis_lazuli: 5, stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    await executor.submit('replace', [enchant('iron_sword')]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.equal(game.enchants.iron_sword, 1);
    assert.ok(game.calls.indexOf('mine coal') < game.calls.indexOf('enchant iron_sword'));
});

test('a table that asks for more levels: that many are gathered, and it is tried again', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('coal_ore').add('enchanting_table');
    game.inv = { iron_pickaxe: 1, lapis_lazuli: 5, stick: 2, crafting_table: 1 };
    game.xp = pointsAt(5);
    game.tableAsks = 8;
    await executor.submit('replace', [enchant('iron_pickaxe')]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.equal(game.enchants.iron_pickaxe, 1);
    const tries = game.calls.filter(call => call === 'enchant iron_pickaxe').length;
    assert.equal(tries, 2);
    assert.ok(game.calls.includes('mine coal'));
});

test('an enchanted book is a book enchanted', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('enchanting_table');
    game.inv = { book: 2, lapis_lazuli: 3 };
    game.xp = pointsAt(10);
    await executor.submit('replace', [enchant('book')]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.equal(game.inv.enchanted_book, 1);
    assert.equal(game.inv.book, 1);
});

test('the turn: an item the table does not take is refused, an enchanted book asked for is a book', () => {
    const game = new FakeGame();
    game.visible.add('enchanting_table');
    game.inv = { book: 1, lapis_lazuli: 3, shears: 1 };
    game.xp = pointsAt(10);
    const turn = (item: string) => validateTurn({ queue: 'append', tasks: [{ type: 'enchant', item, count: null, enchantments: [], level: null, spend: null }], stance: 'keep', remember: [], reply: '' }, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    const shears = turn('shears');
    assert.equal(shears.ok, false);
    const book = turn('enchanted_book');
    assert.ok(book.ok, JSON.stringify(book));
    if (book.ok) assert.deepEqual(book.tasks, [{ type: 'enchant', item: 'book', count: 1 }]);
});

test('an enchanted thing asked for as an item is sent back to "enchant"', () => {
    const game = new FakeGame();
    const result = validateTurn({ queue: 'append', tasks: [{ type: 'obtain', item: 'iron_sword_enchanted', count: 1 }], stance: 'keep', remember: [], reply: '' }, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!result.ok && result.errors.join(' ').includes('{"type":"enchant","item":"iron_sword"'));
});

const ask = (game: FakeGame, request: { item: string; enchantments?: string[]; level?: number | null; spend?: number | null }) =>
    validateTurn(
        { queue: 'append', tasks: [{ type: 'enchant', item: request.item, count: null, enchantments: request.enchantments ?? [], level: request.level ?? null, spend: request.spend ?? null }], stance: 'keep', remember: [], reply: '' },
        { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false },
    );
const errors = (result: ReturnType<typeof ask>): string => (result.ok ? '' : result.errors.join(' '));

test('the enchantments asked for: named as the game names them, refused when no table gives them or they do not go on the item', () => {
    const game = new FakeGame();
    game.visible.add('enchanting_table');
    game.inv = { iron_sword: 1, bow: 1, lapis_lazuli: 9 };
    game.xp = pointsAt(10);
    const sword = ask(game, { item: 'iron_sword', enchantments: ['Sharpness II', 'fire aspect'] });
    assert.ok(sword.ok, errors(sword));
    if (sword.ok) assert.deepEqual(sword.tasks, [{ type: 'enchant', item: 'iron_sword', count: 1, enchantments: ['sharpness', 'fire_aspect'] }]);
    assert.match(errors(ask(game, { item: 'iron_sword', enchantments: ['mending'] })), /never offered by an enchanting table: it comes on an enchanted book, which a librarian villager may sell/);
    const bow = errors(ask(game, { item: 'bow', enchantments: ['sharpness'] }));
    assert.match(bow, /sharpness does not go on bow/);
    assert.match(bow, /power/);
    assert.match(errors(ask(game, { item: 'iron_sword', enchantments: ['speed'] })), /"speed" is not an enchantment/);
});

test('a level of offer the bookshelves round the table do not allow: as many more are made and put round it', () => {
    const game = new FakeGame();
    game.visible.add('enchanting_table');
    game.inv = { iron_sword: 1, lapis_lazuli: 9 };
    game.shelves = 4;
    game.xp = pointsAt(30);
    const goal = { kind: 'enchanted' as const, items: ['iron_sword'], count: 1, wish: { level: 30 } };
    const know = knowledgeOf(data);
    const result = plan(goal, perceive([goal], { world: game, know, ledger: {} }), know);
    assert.ok(result.ok);
    // Eleven more for thirty: fifteen in all.
    assert.ok(result.actions.some(action => action.op === 'craft' && know.recipes[action.recipe]?.item === 'bookshelf'));
    const enchanting = result.actions.find(action => action.op === 'enchant');
    assert.ok(enchanting);
    assert.deepEqual(operatorOf(enchanting).needs(enchanting, perceive([goal], { world: game, know, ledger: {} }), know).requires.find(need => need.kind === 'has' && need.items.includes('bookshelf')), { kind: 'has', items: ['bookshelf'], count: 11 });
    game.shelves = 15;
    const top = ask(game, { item: 'iron_sword', level: 30, spend: 3 });
    assert.ok(top.ok, errors(top));
});

test('the bookshelves of a library already standing are counted, and the table is put back among them, none broken for books', async () => {
    const { game, executor, reports } = setup();
    game.inv = { iron_sword: 1, lapis_lazuli: 9, enchanting_table: 1 };
    game.shelves = 15;
    game.libraryAt = { x: 4, y: 64, z: 4 };
    game.visible.add('bookshelf');
    game.xp = pointsAt(30);
    const built: string[] = [];
    const build = game.build.bind(game);
    game.build = cells => {
        built.push(...cells.map(cell => `${cell.block}@${cell.x},${cell.y},${cell.z}`));
        return build(cells);
    };
    await executor.submit('replace', [{ type: 'enchant', item: 'iron_sword', count: 1, level: 30 }]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.ok(!game.calls.some(call => call.includes('bookshelf') || call.startsWith('mine')), game.calls.join(', '));
    assert.deepEqual(built, ['enchanting_table@4,64,4']);
    assert.equal(game.enchants.iron_sword, 1);
});

test('the wish goes to the table: the levels asked for gathered first, the enchantments and the cost handed to the gesture', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('coal_ore').add('enchanting_table');
    game.inv = { iron_pickaxe: 1, lapis_lazuli: 5, stick: 2, crafting_table: 1, book: 2 };
    game.xp = pointsAt(5);
    await executor.submit('replace', [{ type: 'enchant', item: 'iron_pickaxe', count: 1, enchantments: ['efficiency', 'unbreaking'], level: 8, spend: 2 }]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.ok(game.calls.indexOf('mine coal') < game.calls.indexOf('enchant iron_pickaxe'));
    // The books held turn the offers over when none shows what is wanted: two more levels for them.
    assert.deepEqual(game.choice, { want: ['efficiency', 'unbreaking'], spend: 2, level: 8, shelves: 0, rerolls: 2 });
    assert.ok(levelOf(game.xp) >= 8);
    // Two levels spent at most, and two lapis.
    assert.equal(game.inv.lapis_lazuli, 3);
});

test('levels for a high offer come from the xp farm the player showed, not from ore', async () => {
    const { game, executor, reports } = setup(withFarm(FARM));
    game.visible.add('coal_ore').add('enchanting_table');
    game.inv = { diamond_sword: 1, lapis_lazuli: 9, stone_pickaxe: 1 };
    game.shelves = 15;
    await executor.submit('replace', [{ type: 'enchant', item: 'diamond_sword', count: 1, level: 30 }]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.ok(game.calls.indexOf(`grind ${FARM.x},${FARM.y},${FARM.z}`) >= 0);
    assert.ok(!game.calls.includes('mine coal'), game.calls.join(', '));
    assert.equal(game.enchants.diamond_sword, 1);
});

test('what stands at the bottom of an xp farm is no danger: the bot does not dig in from it, unarmed and hurt', async () => {
    const { game, executor, reports } = setup(withFarm(FARM));
    game.visible.add('oak_log');
    game.health = 5;
    game.here = { x: FARM.x + 4, y: FARM.y, z: FARM.z };
    game.monsters = [{ id: 1, kind: 'husk', position: { x: FARM.x + 1, y: FARM.y, z: FARM.z } }];
    await executor.submit('replace', [{ type: 'obtain', items: ['oak_log'], count: 1 }]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.ok(!game.calls.includes('shelter'), game.calls.join(', '));
});

test('the offers are turned over with the books carried only: none made for it', () => {
    const game = new FakeGame();
    game.visible.add('enchanting_table');
    game.inv = { iron_pickaxe: 1, lapis_lazuli: 9, book: 1 };
    game.xp = pointsAt(10);
    const goal = { kind: 'enchanted' as const, items: ['iron_pickaxe'], count: 1, wish: { want: ['silk_touch'], rerolls: 2 } };
    const know = knowledgeOf(data);
    const state = perceive([goal], { world: game, know, ledger: {} });
    const result = plan(goal, state, know);
    assert.ok(result.ok);
    assert.ok(!result.actions.some(action => action.op !== 'enchant'), result.actions.map(action => action.op).join(', '));
    const enchanting = result.actions.find(action => action.op === 'enchant')!;
    assert.deepEqual(operatorOf(enchanting).needs(enchanting, state, know).requires.find(need => need.kind === 'has' && need.items.includes('book')), { kind: 'has', items: ['book'], count: 1 });
});

test('a farm of another world is a trip worth it for many levels, and not for a few that ore gives close by', () => {
    const game = new FakeGame();
    game.visible.add('coal_ore').add('enchanting_table');
    game.inv = { iron_sword: 1, lapis_lazuli: 9, stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    const know = knowledgeOf(data);
    const ops = (level: number) => {
        const goal = { kind: 'level' as const, min: level };
        const state = perceive([goal], { world: game, know, ledger: {}, xpFarms: () => [{ at: FARM, dimension: 'the_nether' }], portals: () => [{ x: 4, y: 64, z: 4 }] });
        const result = plan(goal, { ...state, xp: 0 }, know);
        return result.ok ? result.actions.map(action => action.op) : [];
    };
    assert.ok(ops(3).includes('mine'));
    assert.ok(ops(30).includes('grind'), ops(30).join(', '));
});

test('a farm where nothing comes down: the task stops and says so', async () => {
    const { game, executor, reports } = setup(withFarm(FARM));
    game.visible.add('enchanting_table');
    game.inv = { iron_sword: 1, lapis_lazuli: 9 };
    game.farmGives = 0;
    await executor.submit('replace', [enchant('iron_sword')]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'idle', JSON.stringify(report));
});

test('a spot the player calls an xp farm is remembered as one, and the spawner of the farm is left as it is', async () => {
    const game = new FakeGame();
    const turn = (use?: MachineStep[]) => validateTurn({ queue: 'append', tasks: [{ type: 'mark', place: 'ferme xp', at: null, kind: 'xp_farm', ...(use ? { use } : {}) }], stance: 'keep', remember: [], reply: '' }, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    // How it is worked is the player's to tell: asked before it is marked.
    const asked = turn();
    assert.ok(!asked.ok && /ask louis how they work it/.test(JSON.stringify(asked)), JSON.stringify(asked));
    const use: MachineStep[] = [{ do: 'press' }, { do: 'wait', seconds: 6 }, { do: 'strike', with: 'hand' }, { do: 'press' }];
    const mark = turn(use);
    assert.ok(mark.ok && mark.tasks[0]?.type === 'mark' && mark.tasks[0].kind === 'xp_farm', JSON.stringify(mark));
    assert.deepEqual(mark.ok && mark.tasks[0]?.type === 'mark' ? mark.tasks[0].use : null, use);
    game.inv = { torch: 10, dirt: 1 };
    game.spawnerList = [{ at: { x: FARM.x, y: FARM.y + 4, z: FARM.z }, mob: 'zombie', dark: 14 }];
    const engine = new Engine({ data, world: game, skills: game, places: withFarm(FARM), rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await engine.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await engine.settled();
    assert.deepEqual(game.calls.filter(call => call.endsWith('spawner')), []);
});

test('a spawner is lit while a farm is built round it, and its torches taken back once the farm is marked', async () => {
    const game = new FakeGame();
    game.groundLevel = 64;
    game.inv = { torch: 10, dirt: 4 };
    game.spawnerList = [{ at: { x: 3, y: 63, z: 3 }, mob: 'zombie', dark: 14 }];
    const farms = new Map<string, Position>();
    const places = { get: (name: string) => farms.get(name), set: (name: string, at: Position) => void farms.set(name, at), known: (kind: string) => (kind === 'xp_farm' ? [...farms.values()] : []) };
    const engine = new Engine({ data, world: game, skills: game, places: places as never, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), emit: () => {}, persist: () => {}, sleep: () => new Promise(resolve => setImmediate(resolve)) });
    await engine.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'dirt', where: { kind: 'spot', at: { x: 3, y: 64, z: 3 }, facing: 'north' }, direction: null, cells: null }]);
    await engine.settled();
    assert.deepEqual(game.calls.filter(call => call.endsWith('spawner')), ['light spawner']);
    await engine.submit('replace', [{ type: 'mark', place: 'xp farm', at: { x: 3, y: 57, z: 9 }, kind: 'xp_farm' }, { type: 'obtain', items: ['dirt'], count: 1 }]);
    await engine.settled();
    assert.deepEqual(game.calls.filter(call => call.endsWith('spawner')), ['light spawner', 'unlight spawner']);
    assert.equal(game.spawnerList[0]?.lit, 0);
});

const combine = (game: FakeGame, request: { item: string; with: string | null; enchantments?: string[] }) =>
    validateTurn(
        { queue: 'append', tasks: [{ type: 'combine', item: request.item, with: request.with, enchantments: request.enchantments ?? [] }], stance: 'keep', remember: [], reply: '' },
        { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false },
    );

test('the report says what the item bears, as the bags tell it, and not the books that turned the offers over', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('enchanting_table');
    game.inv = { iron_pickaxe: 1, lapis_lazuli: 9 };
    game.gearList = [{ item: 'iron_pickaxe', enchantments: [], wear: 0 }];
    game.rerollsMade = 1;
    game.xp = pointsAt(30);
    await executor.submit('replace', [{ type: 'enchant', item: 'iron_pickaxe', count: 1, enchantments: ['efficiency'] }]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'done');
    assert.equal(report.result, 'iron pickaxe bears efficiency 3');
    assert.match(describeReport(report, []), /^TASK DONE: .*Now in the bags: iron pickaxe bears efficiency 3\. Tell the player that, nothing more\.$/);
});

test('mending, which no table offers, is put on from a book at an anvil', async () => {
    const { game, executor, reports, saved } = setup();
    game.visible.add('anvil').add('enchanting_table');
    game.inv = { diamond_pickaxe: 1, enchanted_book: 2, lapis_lazuli: 3 };
    game.gearList = [
        { item: 'diamond_pickaxe', enchantments: ['efficiency'], wear: 0.4 },
        { item: 'enchanted_book', enchantments: ['sharpness'], wear: 0 },
        { item: 'enchanted_book', enchantments: ['mending'], wear: 0 },
    ];
    game.xp = pointsAt(5);
    // Asked of the table, the turn is sent to the anvil.
    assert.match(errors(ask(game, { item: 'diamond_pickaxe', enchantments: ['mending'] })), /"type":"combine","item":"diamond_pickaxe","with":"enchanted_book","enchantments":\["mending"\]/);
    const turn = combine(game, { item: 'diamond_pickaxe', with: 'book', enchantments: ['Mending'] });
    assert.ok(turn.ok, JSON.stringify(turn));
    if (!turn.ok) return;
    assert.deepEqual(turn.tasks, [{ type: 'combine', item: 'diamond_pickaxe', with: 'enchanted_book', enchantments: ['mending'] }]);
    await executor.submit('replace', turn.tasks);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.deepEqual(game.gearList.find(piece => piece.item === 'diamond_pickaxe')?.enchantments, ['efficiency', 'mending']);
    assert.equal(resultOf(reports()[0]), 'diamond pickaxe bears efficiency, mending, 40% worn');
    assert.equal(game.inv.enchanted_book, 1);
    assert.equal(saved().queue.length, 0);
    // A book the bot does not carry, or one that does not go on the item, is refused.
    assert.match(errors(combine(game, { item: 'diamond_pickaxe', with: 'enchanted_book', enchantments: ['unbreaking'] })), /no enchanted book of unbreaking/);
    assert.match(errors(combine(game, { item: 'diamond_pickaxe', with: 'enchanted_book', enchantments: ['sharpness'] })), /sharpness does not go on diamond_pickaxe/);
});

test('a book of mending none carries is bought from a librarian in sight, at the price it asks, and put on at the anvil', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('anvil');
    game.mobs.add('librarian');
    game.inv = { diamond_pickaxe: 1, emerald: 40, book: 1, enchanted_book: 1, wheat: 100 };
    game.gearList = [
        { item: 'diamond_pickaxe', enchantments: [], wear: 0.2 },
        { item: 'enchanted_book', enchantments: ['sharpness'], wear: 0 },
    ];
    game.villagerBooks = { librarian: [{ bearing: ['efficiency'], price: 8 }, { bearing: ['mending'], price: 45 }] };
    game.villagerPrice = { wheat: 20 };
    game.mobs.add('villager');
    game.xp = pointsAt(5);
    const turn = combine(game, { item: 'diamond_pickaxe', with: 'enchanted_book', enchantments: ['mending'] });
    assert.ok(turn.ok, errors(turn));
    if (!turn.ok) return;
    await executor.submit('replace', turn.tasks);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    // It asked 45 where 40 were carried: wheat was sold for the rest first.
    assert.deepEqual(game.gearList.find(piece => piece.item === 'diamond_pickaxe')?.enchantments, ['mending']);
    assert.equal(game.inv.emerald ?? 0, 40 + 5 - 45);
    // The sharpness book stays: it was never the one meant.
    assert.deepEqual(game.gearList.filter(piece => piece.item === 'enchanted_book').map(piece => piece.enchantments), [['sharpness']]);
});

test('a librarian without the book: the player is told what it offers instead, and no librarian at all is no promise', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('anvil');
    game.inv = { diamond_pickaxe: 1, emerald: 40, book: 1 };
    game.gearList = [{ item: 'diamond_pickaxe', enchantments: [], wear: 0 }];
    game.xp = pointsAt(5);
    assert.match(errors(combine(game, { item: 'diamond_pickaxe', with: 'enchanted_book', enchantments: ['mending'] })), /A librarian villager may sell one: I see none here/);
    game.mobs.add('librarian');
    game.villagerBooks = { librarian: [{ bearing: ['efficiency'], price: 8 }] };
    const turn = combine(game, { item: 'diamond_pickaxe', with: 'enchanted_book', enchantments: ['mending'] });
    assert.ok(turn.ok, errors(turn));
    if (!turn.ok) return;
    await executor.submit('replace', turn.tasks);
    await executor.settled();
    const [report] = reports();
    assert.equal(report?.outcome === 'blocked' && report.reason, 'not_sold');
    assert.equal(report?.outcome === 'blocked' && report.subject, 'enchanted_book of mending');
    assert.equal(game.inv.emerald, 40);
});

test('a worn tool is repaired with its material, once the anvil had the levels it asked for', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('anvil').add('coal_ore');
    game.inv = { iron_pickaxe: 1, iron_ingot: 2, stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    game.gearList = [{ item: 'iron_pickaxe', enchantments: [], wear: 0.7 }];
    game.anvilAsks = 4;
    const turn = combine(game, { item: 'iron_pickaxe', with: null });
    assert.ok(turn.ok, JSON.stringify(turn));
    if (!turn.ok) return;
    assert.deepEqual(turn.tasks, [{ type: 'combine', item: 'iron_pickaxe', with: 'iron_ingot' }]);
    await executor.submit('replace', turn.tasks);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()) + game.calls.join(', '));
    assert.equal(game.calls.filter(call => call === 'anvil iron_pickaxe iron_ingot').length, 2);
    assert.ok(game.calls.includes('mine coal'));
    assert.equal(game.gearList[0]?.wear, 0);
    assert.equal(resultOf(reports()[0]), 'iron pickaxe bears no enchantment, 0% worn');
    // A tool that is not worn has nothing to repair; something that goes with nothing is refused.
    assert.match(errors(combine(game, { item: 'iron_pickaxe', with: null })), /not worn/);
    assert.match(errors(combine(game, { item: 'iron_pickaxe', with: 'dirt' })), /dirt does not go with iron_pickaxe/);
});

test('an anvil work done is saved on the task at once: taken back after a restart, it is not done again', async () => {
    const game = new FakeGame();
    game.visible.add('anvil');
    game.inv = { iron_sword: 2 };
    game.gearList = [
        { item: 'iron_sword', enchantments: ['sharpness'], wear: 0.5 },
        { item: 'iron_sword', enchantments: ['looting'], wear: 0.5 },
    ];
    game.xp = pointsAt(5);
    const states: ExecutorState[] = [];
    const deps = { data, world: game, skills: game, places: new Map<string, Position>(), rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), emit: () => {}, persist: (state: ExecutorState) => void states.push(structuredClone(state)), sleep: () => new Promise<void>(resolve => setImmediate(resolve)) };
    const first = new Engine(deps);
    await first.submit('replace', [{ type: 'combine', item: 'iron_sword', with: 'iron_sword' }]);
    await first.settled();
    assert.equal(game.inv.iron_sword, 1);
    const kept = states.flatMap(state => state.queue).find(task => task.type === 'combine' && task.done === true);
    assert.ok(kept, 'saved as done before the task ended');
    // The process dies there: the queue saved is taken back by the next one, which does nothing more.
    const second = new Engine(deps);
    await second.submit('replace', [kept]);
    await second.settled();
    assert.equal(game.calls.filter(call => call.startsWith('anvil')).length, 1);
});

test('the enchantments taken off at a grindstone, made and put down when none stands near; the curses stay', async () => {
    const { game, executor, reports } = setup();
    game.inv = { diamond_sword: 1, stick: 2, oak_planks: 2, stone_slab: 1, crafting_table: 1, stone_pickaxe: 1 };
    game.gearList = [{ item: 'diamond_sword', enchantments: ['sharpness', 'vanishing_curse'], levels: { sharpness: 3, vanishing_curse: 1 }, wear: 0.2 }];
    const turn = combine(game, { item: 'diamond_sword', with: 'grindstone' });
    assert.ok(turn.ok, JSON.stringify(turn));
    if (!turn.ok) return;
    assert.deepEqual(turn.tasks, [{ type: 'combine', item: 'diamond_sword', with: 'grindstone' }]);
    await executor.submit('replace', turn.tasks);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()) + game.calls.join(', '));
    assert.ok(game.calls.includes('grindstone diamond_sword'));
    assert.deepEqual(game.gearList[0]?.enchantments, ['vanishing_curse']);
    assert.equal(resultOf(reports()[0]), 'diamond sword bears vanishing curse, 20% worn');
    // Nothing left to take off: only the curse, which a grindstone leaves on; nor on what is not carried.
    assert.match(errors(combine(game, { item: 'diamond_sword', with: 'grindstone' })), /no diamond_sword bearing an enchantment a grindstone takes off/);
    assert.match(errors(combine(game, { item: 'iron_axe', with: 'grindstone' })), /no iron_axe bearing an enchantment\./);
});

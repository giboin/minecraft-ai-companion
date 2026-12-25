import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from '../fake_game.ts';
import type { BuiltRecord, ExecutorEvent, ExecutorState, ItemName, Position, RoomRecord, Task, Whereabouts } from '../types.ts';
import { Engine, vitalAlarm } from './engine.ts';
import { spotBeside } from './spots.ts';

function setup(nap: (ms: number) => void = () => {}) {
    const game = new FakeGame();
    const events: ExecutorEvent[] = [];
    const noted: { kind: string; at: Position; detail?: string }[] = [];
    // The places as a map, plus what the engine notes of what it builds.
    const places = Object.assign(new Map<string, Position>(), {
        note: (kind: string, at: Position, _where: Whereabouts, detail?: string) => void noted.push({ kind, at, ...(detail ? { detail } : {}) }),
    });
    const rooms: RoomRecord[] = [];
    let saved: ExecutorState = { queue: [], stance: { kind: 'free' } };
    let built: BuiltRecord[] = [];
    const executor = new Engine({
        data,
        world: game,
        skills: game,
        places,
        rooms: { last: () => rooms.at(-1), save: record => void rooms.push(record) },
        containers: new FakeContainers(),
        built: { builtStructures: () => built, saveBuilt: record => void (built = [...built.filter(other => other.id !== record.id), record]) },
        emit: event => events.push(event),
        persist: state => {
            saved = state;
        },
        sleep: ms => {
            nap(ms);
            return new Promise(resolve => setImmediate(resolve));
        },
    });
    const reports = () => events.flatMap(event => (event.type === 'task_finished' ? [event.report] : []));
    return { game, events, places, noted, rooms, executor, reports, saved: () => saved, built: () => built };
}

const obtain = (item: ItemName, count = 1): Task => ({ type: 'obtain', items: [item], count });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test('stone pickaxe from nothing, trees out of sight', async () => {
    const { game, executor, events, reports } = setup();
    game.hidden.set('oak_log', 2);
    game.visible.add('stone');
    await executor.submit('replace', [obtain('stone_pickaxe')]);
    await executor.settled();
    assert.equal(game.inv.stone_pickaxe, 1);
    assert.equal(game.hops, 2);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.equal(events.at(-1)?.type, 'queue_empty');
    assert.deepEqual(game.calls.filter(call => call !== 'explore'), [
        'mine oak_log',
        'craft oak_planks',
        'craft stick',
        'craft crafting_table',
        // The table is put down, used, and taken along when the bot leaves for the stone.
        'build',
        'craft wooden_pickaxe',
        'collect crafting_table',
        'mine cobblestone',
        'build',
        'craft stone_pickaxe',
        'collect crafting_table',
    ]);
});

test('a gesture interrupted by a reflex is replayed', async () => {
    const { game, executor, events, reports } = setup();
    game.visible.add('oak_log').add('stone');
    game.interruptOnce.add('mine cobblestone');
    await executor.submit('replace', [obtain('stone_pickaxe')]);
    await executor.settled();
    assert.equal(game.inv.stone_pickaxe, 1);
    assert.equal(game.calls.filter(call => call === 'mine cobblestone').length, 2);
    assert.ok(events.some(event => event.type === 'interrupted'));
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('gives up when the resource is nowhere to be found', async () => {
    const { executor, reports, game } = setup();
    await executor.submit('replace', [obtain('oak_log', 3)]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'not_found' && report.subject === 'oak_log');
    assert.equal(game.hops, 12);
});

test('a step that keeps failing blocks the task and drops what depended on it', async () => {
    const { game, executor, events } = setup();
    game.inv.oak_log = 1;
    game.broken.add('craft oak_planks');
    await executor.submit('replace', [obtain('oak_planks', 4), { type: 'give', items: ['oak_planks'], count: null, player: 'louis' }]);
    await executor.settled();
    const finished = events.find(event => event.type === 'task_finished');
    assert.ok(finished?.type === 'task_finished' && finished.report.outcome === 'blocked');
    assert.equal(finished.report.reason, 'step_failed');
    assert.equal(finished.dropped.length, 1);
    assert.equal(game.calls.length, 3);
    assert.deepEqual(executor.state().queue, []);
});

test('unsupported item is refused without a gesture', async () => {
    const { game, executor, reports } = setup();
    await executor.submit('replace', [obtain('heart_of_the_sea')]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'unsupported');
    assert.deepEqual(game.calls, []);
});

test('obtain then give', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('oak_log');
    await executor.submit('replace', [obtain('oak_log', 5), { type: 'give', items: ['oak_log'], count: 5, player: 'louis' }]);
    await executor.settled();
    assert.equal(game.given.oak_log, 5);
    assert.equal(game.inv.oak_log, undefined);
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
});

test('give all empties the inventory', async () => {
    const { game, executor } = setup();
    game.inv = { oak_log: 7, stick: 2, wooden_pickaxe: 1 };
    await executor.submit('replace', [{ type: 'give', items: 'all', count: null, player: 'louis' }]);
    await executor.settled();
    assert.deepEqual(game.inv, {});
    assert.deepEqual(game.given, { oak_log: 7, stick: 2, wooden_pickaxe: 1 });
});

test('give to an absent player, store without a chest, give nothing', async () => {
    const { game, executor, reports } = setup();
    game.inv = { oak_log: 2 };
    await executor.submit('replace', [{ type: 'give', items: ['oak_log'], count: null, player: 'nobody' }]);
    await executor.settled();
    await executor.submit('replace', [{ type: 'store', items: 'all', count: null, into: null, player: null }]);
    await executor.settled();
    await executor.submit('replace', [{ type: 'give', items: ['stick'], count: null, player: 'louis' }]);
    await executor.settled();
    assert.deepEqual(
        reports().map(r => (r.outcome === 'blocked' ? r.reason : r.outcome)),
        ['player_not_found', 'no_chest', 'nothing_to_give'],
    );
    assert.equal(game.inv.oak_log, 2);
});

test('a player called like what every object has is a player like any other: given to when there, not found when not', async () => {
    const { game, executor, reports } = setup();
    game.inv = { oak_log: 2 };
    await executor.submit('replace', [{ type: 'give', items: ['oak_log'], count: 1, player: 'constructor' }]);
    await executor.settled();
    game.player = { name: 'constructor', distance: 30 };
    await executor.submit('replace', [{ type: 'give', items: ['oak_log'], count: 1, player: 'constructor' }]);
    await executor.settled();
    assert.deepEqual(reports().map(r => (r.outcome === 'blocked' ? r.reason : r.outcome)), ['player_not_found', 'done']);
    assert.deepEqual(game.given, { oak_log: 1 });
});

test('a toss the player did not catch is not reported as given', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    game.playerCatches = false;
    await executor.submit('replace', [{ type: 'give', items: ['stone_pickaxe'], count: 1, player: 'louis' }]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'not_received');
    assert.equal(game.calls.length, 1);
});

test('hunting explores until an animal shows up, then gives the meat', async () => {
    const { game, executor, reports } = setup();
    game.hiddenMobs.set('sheep', 3);
    const meat = ['beef', 'porkchop', 'mutton', 'chicken', 'rabbit'];
    await executor.submit('replace', [
        { type: 'obtain', items: meat, count: 4 },
        { type: 'give', items: meat, count: null, player: 'louis' },
    ]);
    await executor.settled();
    assert.equal(game.hops, 3);
    assert.deepEqual(game.given, { mutton: 4 });
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
});

const room = { width: 3, length: 4, height: 2, depth: 2 };

test('digging a room gets a pickaxe first, then digs in rounds until nothing is left', async () => {
    const { game, executor, reports, events } = setup();
    game.visible.add('oak_log').add('stone');
    game.digPerGesture = 10;
    await executor.submit('replace', [{ type: 'dig', room, where: { kind: 'here' }, direction: null, site: null }]);
    await executor.settled();
    assert.equal(game.inv.stone_pickaxe, 1);
    assert.equal(game.dug.size, 2 * 4 + 3 * 4 * 2);
    // Four rounds of digging, and the crafting table put down twice (wooden pickaxe, then stone).
    assert.equal(game.calls.filter(call => call === 'build').length, 6);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.ok(events.some(event => event.type === 'digging' && event.remaining === 32));
});

test('the dig site is fixed when the task starts and survives a restart', async () => {
    const first = setup();
    first.game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    first.game.here = { x: 7, y: 70, z: -3 };
    first.game.way = 'west';
    first.game.digPerGesture = 5;
    first.game.broken.add('build');
    await first.executor.submit('replace', [{ type: 'dig', room, where: { kind: 'here' }, direction: null, site: null }]);
    // The site is saved as soon as the task starts, before any block is touched.
    let saved = first.saved();
    for (let i = 0; i < 20 && saved.queue[0]?.type === 'dig' && !saved.queue[0].site; i++) {
        await new Promise(resolve => setImmediate(resolve));
        saved = first.saved();
    }
    await first.executor.submit('replace', []);
    assert.deepEqual(saved.queue, [
        { type: 'dig', room, where: { kind: 'here' }, direction: null, site: { origin: { x: 7, y: 70, z: -3 }, facing: 'west' } },
    ]);

    // The bot restarts somewhere else: it still digs the room it started.
    const second = setup();
    second.game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    second.game.here = { x: 50, y: 64, z: 50 };
    second.executor.restore(saved);
    await second.executor.settled();
    assert.ok(second.game.dug.has('6,71,-3') && !second.game.dug.has('50,65,49'));
});

test('a room can be dug where the player stands, in a given direction', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    game.way = 'north';
    await executor.submit('replace', [
        { type: 'dig', room: { width: 1, length: 2, height: 2, depth: 0 }, where: { kind: 'player', player: 'louis' }, direction: 'east', site: null },
    ]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.deepEqual(game.here, game.playerAt);
    // From the player's spot (30, 64, 30), two blocks towards the east, two high.
    assert.deepEqual([...game.dug].sort(), ['31,64,30', '31,65,30', '32,64,30', '32,65,30']);
});

test('a room shown by a spot starts on it, the way the player looked, wherever the bot stops beside it', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    game.way = 'north';
    await executor.submit('replace', [{ type: 'dig', room: { width: 1, length: 2, height: 2, depth: 0 }, where: { kind: 'spot', at: { x: 10, y: 64, z: 10 }, facing: 'east' }, direction: null, site: null }]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    // From (10, 64, 10), two blocks towards the east, two high.
    assert.deepEqual([...game.dug].sort(), ['11,64,10', '11,65,10', '12,64,10', '12,65,10']);
});

test('a spot can be remembered under a name without going there', async () => {
    const { game, executor, places } = setup();
    await executor.submit('replace', [{ type: 'mark', place: 'well', at: { x: 5, y: 70, z: -8 } }]);
    await executor.settled();
    assert.deepEqual(places.get('well'), { x: 5, y: 70, z: -8 });
    assert.deepEqual(game.here, { x: 0, y: 64, z: 0 });
});

test('a room next to the nearest tree, and the cases where the spot cannot be found', async () => {
    const { game, executor, reports } = setup();
    game.inv.stone_pickaxe = 1;
    game.visible.add('spruce_log');
    const small = { width: 1, length: 1, height: 2, depth: 0 };
    await executor.submit('replace', [{ type: 'dig', room: small, where: { kind: 'block', blocks: ['spruce_log'] }, direction: null, site: null }]);
    await executor.settled();
    assert.deepEqual(game.here, game.nearestBlockAt);
    for (const where of [
        { kind: 'block', blocks: ['cherry_log'] },
        { kind: 'player', player: 'nobody' },
        { kind: 'place', place: 'nowhere' },
    ] as const) {
        await executor.submit('replace', [{ type: 'dig', room: small, where, direction: null, site: null }]);
        await executor.settled();
    }
    assert.deepEqual(
        reports().map(r => (r.outcome === 'blocked' ? r.reason : r.outcome)),
        ['done', 'not_found', 'player_not_found', 'unknown_place'],
    );
});

const dig = (spec: typeof room): Task => ({ type: 'dig', room: spec, where: { kind: 'here' }, direction: null, site: null });

test('filling puts back exactly what was dug, standing on the way out', async () => {
    const { game, executor, reports, rooms } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1, cobblestone: 64, dirt: 10 };
    await executor.submit('replace', [dig(room)]);
    await executor.settled();
    const dugCount = game.dug.size;
    assert.equal(rooms.at(-1)?.dug.length, dugCount);
    await executor.submit('replace', [{ type: 'fill', materials: null }]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
    assert.equal(game.dug.size, 0);
    assert.equal((game.inv.cobblestone ?? 0) + (game.inv.dirt ?? 0), 74 - dugCount);
});

test('filling without enough blocks says how many are missing, unless a material was asked for', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1, dirt: 5 };
    game.visible.add('stone');
    await executor.submit('replace', [dig(room)]);
    await executor.settled();
    await executor.submit('replace', [{ type: 'fill', materials: null }]);
    await executor.settled();
    const short = reports().at(-1);
    assert.ok(short?.outcome === 'blocked' && short.reason === 'missing_blocks' && short.subject === String(game.dug.size - 5));

    await executor.submit('replace', [{ type: 'fill', materials: ['cobblestone'] }]);
    await executor.settled();
    assert.equal(reports().at(-1)?.outcome, 'done');
    assert.equal(game.dug.size, 0);
    assert.ok(game.calls.includes('mine cobblestone'));
});

test('a station is never put down where the work wants the ground open', async () => {
    const { game } = setup();
    // The only free side of the bot (south) is a cell of the room being dug: the table goes into the rock beside instead.
    const south = { x: game.here.x, y: game.here.y, z: game.here.z + 1 };
    const spared = (position: Position) => position.x === south.x && position.y === south.y && position.z === south.z;
    assert.deepEqual(spotBeside(game, 0), { at: south, clear: [] });
    const spot = spotBeside(game, 0, spared);
    assert.ok(!spared(spot.at));
    assert.deepEqual(spot.clear, [spot.at]);
});

test('filling before any room was dug is refused', async () => {
    const { executor, reports } = setup();
    await executor.submit('replace', [{ type: 'fill', materials: null }]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'no_room');
});

const build = (shape: Extract<Task, { type: 'build' }>['shape'], block: string | null, where: Extract<Task, { type: 'build' }>['where'] = { kind: 'here' }): Task =>
    ({ type: 'build', shape, block, where, direction: null, cells: null });

/** A cave 5 wide, 14 long and 3 high, its floor at y 40: what the bot perceives around it. */
function cave(game: FakeGame): void {
    const space: Position[] = [];
    for (let x = 0; x < 5; x++) for (let z = 0; z < 14; z++) for (let y = 40; y < 43; y++) space.push({ x, y, z });
    game.perceived = space;
    game.here = { x: 2, y: 40, z: 2 };
}

test('lighting looks at the space the bot stands in: torches where it is dark, none once it is lit', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, crafting_table: 1, coal: 1, stick: 3 };
    cave(game);
    // No room was dug: what is lit is what the bot sees, whatever made the space.
    await executor.submit('replace', [build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    const torches = () => [...game.placed.values()].filter(block => block === 'torch').length;
    const first = torches();
    assert.ok(first > 0 && first <= 3, `${first} torches for 70 blocks of floor`);
    assert.ok((game.perceived ?? []).filter(cell => cell.y === 40).every(cell => game.lightAt(cell) >= 8));
    // Asked again, the space is already lit: nothing more is put down.
    await executor.submit('replace', [build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
    assert.equal(torches(), first);
});

test('a space lit by the sky needs no torch, and no space in sight is said as such', async () => {
    const { game, executor, reports } = setup();
    cave(game);
    game.ambient = 15;
    await executor.submit('replace', [build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    assert.equal([...game.placed.values()].filter(block => block === 'torch').length, 0);
    game.perceived = [];
    await executor.submit('replace', [build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    const last = reports().at(-1);
    assert.ok(last?.outcome === 'blocked' && last.reason === 'no_space');
});

test('a block of the right name standing in the wrong state is broken and put back as the build wants it', async () => {
    const { game, executor, reports } = setup();
    game.inv = { oak_stairs: 1, wooden_pickaxe: 1 };
    const at = { x: 3, y: 64, z: 0 };
    // Stairs there already, the right way round but on the floor, where the build wants them upside down.
    game.placed.set('3,64,0', 'oak_stairs');
    game.states.set('3,64,0', { facing: 'north', half: 'bottom', shape: 'straight' });
    const want = { facing: 'north', half: 'top' };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'oak_stairs', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'oak_stairs', state: want }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    assert.deepEqual(game.stateAt(at), want);
    assert.equal(game.inv.oak_stairs ?? 0, 0);

    // Standing as it should: nothing is touched.
    const straight = setup();
    straight.game.inv = { oak_stairs: 1 };
    straight.game.placed.set('3,64,0', 'oak_stairs');
    straight.game.states.set('3,64,0', { facing: 'north', half: 'top', shape: 'straight' });
    await straight.executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'oak_stairs', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'oak_stairs', state: want }] } as Task]);
    await straight.executor.settled();
    assert.deepEqual(straight.reports().map(report => report.outcome), ['done']);
    assert.equal(straight.game.inv.oak_stairs, 1);
});

test('stairs upside down with nothing beside them lean on a block put down for it, taken down once they stand', async () => {
    const { game, executor, reports } = setup();
    game.inv = { oak_stairs: 1, dirt: 2, wooden_pickaxe: 1 };
    // Open ground: rock up to 63, air from 64.
    game.groundLevel = 64;
    const at = { x: 3, y: 64, z: 0 };
    const want = { facing: 'north', half: 'top' };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'oak_stairs', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'oak_stairs', state: want }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    assert.equal(game.blockAt(at), 'oak_stairs');
    assert.deepEqual(game.stateAt(at), want);
    const sides = [{ x: 2, y: 64, z: 0 }, { x: 4, y: 64, z: 0 }, { x: 3, y: 64, z: 1 }, { x: 3, y: 64, z: -1 }, { x: 3, y: 65, z: 0 }];
    assert.deepEqual(sides.map(side => game.blockAt(side)).filter(block => block !== 'air'), []);
});

test('a torch on a wall, as a schematic names it, is put down with a torch', async () => {
    const { game, executor, reports } = setup();
    game.inv = { torch: 1 };
    // A niche in the rock: the wall it hangs on is to the west.
    const at = { x: 3, y: 64, z: 0 };
    game.dug.add('3,64,0');
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'wall_torch', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'wall_torch', state: { facing: 'east' } }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    assert.equal(game.blockAt(at), 'wall_torch');
    assert.deepEqual(game.stateAt(at), { facing: 'east' });
    assert.equal(game.inv.torch ?? 0, 0);
});

test('standing in the last cells of a build with nowhere beside to step, the bot steps back off it, then finishes', async () => {
    const { game, executor, reports } = setup();
    game.inv = { oak_slab: 1, lantern: 1, dirt: 4, wooden_pickaxe: 1 };
    game.groundLevel = 64;
    // On a pillar of dirt the walk left: its feet where the lantern goes, its head where the slab goes, air all round.
    for (const y of [64, 65, 66]) game.placed.set(`3,${y},0`, 'dirt');
    // The rest of the roof, beside the slab to put down.
    game.placed.set('2,68,0', 'oak_planks');
    game.here = { x: 3, y: 67, z: 0 };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'lantern', where: { kind: 'here' }, direction: null, cells: [{ x: 3, y: 68, z: 0, block: 'oak_slab', state: { type: 'bottom' } }, { x: 3, y: 67, z: 0, block: 'lantern', state: { hanging: 'true' } }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    assert.equal(game.blockAt({ x: 3, y: 68, z: 0 }), 'oak_slab');
    assert.equal(game.blockAt({ x: 3, y: 67, z: 0 }), 'lantern');
});

test('what the walks of a build put down to climb on is taken down once the build stands', async () => {
    const { game, executor, reports } = setup();
    game.inv = { cobblestone: 1, wooden_pickaxe: 1 };
    game.groundLevel = 64;
    const at = { x: 3, y: 64, z: 0 };
    const pillar = { x: 5, y: 64, z: 0 };
    // The walk to the cell stands a block of dirt on the way, as the path-finder does to climb.
    const build = game.build.bind(game);
    game.build = async cells => {
        const outcome = await build(cells);
        if (cells.some(cell => cell.block !== 'air') && !game.placed.has('5,64,0')) {
            game.placed.set('5,64,0', 'dirt');
            return { ...outcome, props: [pillar] };
        }
        return outcome;
    };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'cobblestone', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'cobblestone' }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    assert.equal(game.blockAt(at), 'cobblestone');
    assert.equal(game.blockAt(pillar), 'air');
});

test('what a build put up to climb on is taken down when the build stops short: an enderman farm kept two columns forty blocks high', async () => {
    const { game, executor, reports } = setup();
    game.inv = { cobblestone: 1, wooden_pickaxe: 1 };
    game.groundLevel = 64;
    const at = { x: 3, y: 64, z: 0 };
    const pillar = { x: 5, y: 64, z: 0 };
    const build = game.build.bind(game);
    // The walk stands a block on the way, and the cell is never reached.
    game.build = async cells => {
        if (cells.every(cell => cell.block === 'air')) return build(cells);
        game.placed.set('5,64,0', 'dirt');
        return { interrupted: false, log: 'out of reach', code: 'unreachable' as const, props: [pillar] };
    };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'cobblestone', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'cobblestone' }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['blocked'], JSON.stringify(reports()));
    assert.equal(game.blockAt(pillar), 'air');
});

test('what the walk of the taking down puts up is taken down too: a farm kept a block in the middle of its shaft', async () => {
    const { game, executor, reports } = setup();
    game.inv = { cobblestone: 1, wooden_pickaxe: 1 };
    game.groundLevel = 64;
    const at = { x: 3, y: 64, z: 0 };
    const pillar = { x: 5, y: 64, z: 0 };
    const step = { x: 5, y: 66, z: 0 };
    const build = game.build.bind(game);
    game.build = async cells => {
        const outcome = await build(cells);
        if (cells.some(cell => cell.block !== 'air') && !game.placed.has('5,64,0')) {
            game.placed.set('5,64,0', 'dirt');
            return { ...outcome, props: [pillar] };
        }
        // The walk to the pillar stands a block of its own on the way.
        if (cells.some(cell => cell.x === pillar.x && cell.y === pillar.y) && !game.placed.has('5,66,0')) {
            game.placed.set('5,66,0', 'dirt');
            return { ...outcome, props: [step] };
        }
        return outcome;
    };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'cobblestone', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'cobblestone' }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    assert.equal(game.blockAt(pillar), 'air');
    assert.equal(game.blockAt(step), 'air');
});

test('the rock of its site a walk dug through is shut once the build stands: a farm\'s pit opened onto its circuit', async () => {
    const { game, executor, reports } = setup();
    game.inv = { cobblestone: 2, wooden_pickaxe: 1 };
    game.groundLevel = 64;
    const at = { x: 3, y: 64, z: 0 };
    const hole = { x: 5, y: 64, z: 0 };
    const build = game.build.bind(game);
    let breached = false;
    game.build = async cells => {
        const outcome = await build(cells);
        if (breached) return outcome;
        breached = true;
        return { ...outcome, breaches: [{ ...hole, block: 'stone' }] };
    };
    await executor.submit('replace', [{ type: 'build', shape: { kind: 'single' }, block: 'cobblestone', where: { kind: 'here' }, direction: null, cells: [{ ...at, block: 'cobblestone' }] } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done'], JSON.stringify(reports()));
    // No stone carried: the filler carried, cobblestone.
    assert.equal(game.blockAt(hole), 'cobblestone');
});

test('building a wall fetches the missing blocks, then places them all', async () => {
    const { game, executor, reports, events } = setup();
    game.inv = { wooden_pickaxe: 1, stick: 2, crafting_table: 1, cobblestone: 4 };
    game.visible.add('stone');
    game.groundLevel = 64;
    await executor.submit('replace', [build({ kind: 'wall', width: 5, height: 3 }, 'cobblestone')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.equal(game.placed.size, 15);
    assert.ok([...game.placed.values()].every(block => block === 'cobblestone'));
    assert.ok(game.calls.includes('mine cobblestone'));
    assert.ok(events.some(event => event.type === 'building' && event.remaining === 15));
});

test('a hole is dug with a pickaxe, and a build is laid out once and survives a restart', async () => {
    const first = setup();
    first.game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    first.game.here = { x: 3, y: 70, z: 3 };
    first.game.way = 'east';
    first.game.broken.add('build');
    await first.executor.submit('replace', [build({ kind: 'hole', width: 1, length: 2, depth: 2 }, 'air')]);
    // The layout is saved as soon as the task starts, before any block is touched.
    let saved = first.saved();
    for (let i = 0; i < 20 && saved.queue[0]?.type === 'build' && !saved.queue[0].cells; i++) {
        await new Promise(resolve => setImmediate(resolve));
        saved = first.saved();
    }
    await first.executor.submit('replace', []);
    const [task] = saved.queue;
    assert.ok(task?.type === 'build' && task.cells?.length === 4);

    const second = setup();
    second.game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    second.game.here = { x: 90, y: 64, z: 90 };
    second.executor.restore(saved);
    await second.executor.settled();
    assert.deepEqual([...second.game.dug].sort(), ['4,68,3', '4,69,3', '5,68,3', '5,69,3']);
    // Told as what it is: a build that only digs is digging, never blocks to put down.
    assert.ok(second.events.some(event => event.type === 'digging') && !second.events.some(event => event.type === 'building'));
});

test('lighting and filling a space the bot perceives, without having dug it', async () => {
    const { game, executor, reports } = setup();
    game.inv = { torch: 5, dirt: 30 };
    game.here = { x: 1, y: 40, z: 1 };
    const cave = [];
    for (let x = 0; x < 3; x++) for (let z = 0; z < 4; z++) for (let y = 40; y < 42; y++) cave.push({ x, y, z });
    for (const cell of cave) game.dug.add(`${cell.x},${cell.y},${cell.z}`);
    game.perceived = cave;

    await executor.submit('replace', [build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    assert.deepEqual([...game.placed.entries()], [['1,40,1', 'torch']]);

    await executor.submit('replace', [build({ kind: 'space', mode: 'fill' }, null)]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
    // Everything is dirt now, except the two blocks the bot stands in.
    const dirt = [...game.placed.values()].filter(block => block === 'dirt').length;
    assert.equal(dirt, cave.length - 2);
    assert.equal(game.inv.dirt, 30 - dirt);
});

test('in the open, there is no space to light, even with a room dug elsewhere; filling falls back on that room', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1, torch: 3 };
    await executor.submit('replace', [build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    const [none] = reports();
    assert.ok(none?.outcome === 'blocked' && none.reason === 'no_space');

    await executor.submit('replace', [dig(room), build({ kind: 'space', mode: 'light' }, 'torch')]);
    await executor.settled();
    const after = reports().at(-1);
    assert.ok(after?.outcome === 'blocked' && after.reason === 'no_space');

    game.perceived = null;
    game.here = { x: 500, y: 64, z: 500 };
    await executor.submit('replace', [build({ kind: 'space', mode: 'fill' }, 'dirt')]);
    await executor.settled();
    const tooBig = reports().at(-1);
    assert.ok(tooBig?.outcome === 'blocked' && tooBig.reason === 'too_big');
});

test('boxes anchored on the last room are counted from its near-left floor corner', async () => {
    const { game, executor } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1, torch: 2 };
    await executor.submit('replace', [
        dig({ width: 3, length: 4, height: 2, depth: 0 }),
        build({ kind: 'boxes', boxes: [{ block: 'torch', from: [0, 0, 0], to: [0, 0, 0] }, { block: 'torch', from: [2, 0, 3], to: [2, 0, 3] }] }, 'air', { kind: 'room' }),
    ]);
    await executor.settled();
    // Dug from (0,64,0) facing north: the room spans x -1..1, z -1..-4.
    assert.deepEqual([...game.placed.keys()].sort(), ['-1,64,-1', '1,64,-4']);
});

test('lava in the way stops the digging', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    game.lavaAhead = true;
    await executor.submit('replace', [{ type: 'dig', room, where: { kind: 'here' }, direction: null, site: null }]);
    await executor.settled();
    const [report] = reports();
    assert.ok(report?.outcome === 'blocked' && report.reason === 'hazard');
    assert.equal(game.calls.length, 1);
});

test('store puts items in the chest', async () => {
    const { game, executor } = setup();
    game.inv = { oak_log: 7, stick: 2 };
    game.chest = {};
    await executor.submit('replace', [{ type: 'store', items: ['oak_log'], count: 4, into: null, player: null }]);
    await executor.settled();
    assert.deepEqual(game.chest, { oak_log: 4 });
    assert.deepEqual(game.inv, { oak_log: 3, stick: 2 });
});

test('mark then goto, and an unknown place', async () => {
    const { game, executor, reports, places } = setup();
    game.here = { x: 10, y: 70, z: -5 };
    await executor.submit('replace', [{ type: 'mark', place: 'base' }]);
    await executor.settled();
    game.here = { x: 200, y: 64, z: 200 };
    await executor.submit('replace', [{ type: 'goto', place: 'base' }, { type: 'goto', place: 'mine' }]);
    await executor.settled();
    assert.deepEqual(places.get('base'), { x: 10, y: 70, z: -5 });
    assert.deepEqual(game.here, { x: 10, y: 70, z: -5 });
    const last = reports().at(-1);
    assert.ok(last?.outcome === 'blocked' && last.reason === 'unknown_place' && last.subject === 'mine');
});

test('come walks to the player', async () => {
    const { game, executor, reports } = setup();
    await executor.submit('replace', [{ type: 'come', player: 'louis' }]);
    await executor.settled();
    assert.equal(game.player?.distance, 2);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('a stance is held when idle, suspended by a task, then resumed', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    await executor.setStance({ kind: 'guard', player: 'louis' });
    await tick();
    assert.deepEqual(game.calls, ['guard']);
    await executor.submit('append', [obtain('oak_log', 2)]);
    await tick();
    assert.deepEqual(game.calls, ['guard', 'mine oak_log', 'guard']);
    await executor.setStance({ kind: 'free' });
    await executor.settled();
    assert.equal(game.inv.oak_log, 2);
});

test('a machine is kept running from where it all runs, as the stance, gone back to after a task', async () => {
    const { game, executor, reports, saved } = setup();
    game.groundLevel = 64;
    game.ambient = 15;
    game.visible.add('oak_log');
    // A box of glass the player stands beside, and the chest its yield ends up in.
    for (let x = 3; x <= 6; x++) for (let z = 3; z <= 6; z++) for (let y = 64; y <= 65; y++) game.placed.set(`${x},${y},${z}`, 'glass');
    game.placed.set('7,64,4', 'chest');
    await executor.submit('replace', [{ type: 'tend', at: { x: 4, y: 64, z: 2 }, place: null }]);
    for (let i = 0; i < 50 && reports().length === 0; i++) await tick();
    assert.deepEqual(reports().map(report => report.outcome), ['done']);
    const stance = saved().stance;
    assert.ok(stance.kind === 'stay' && stance.at, JSON.stringify(stance));
    assert.ok(Math.hypot(stance.at.x - 7, stance.at.z - 4) <= 1.5 && stance.at.y === 64, JSON.stringify(stance.at));
    await tick();
    assert.equal(game.calls.at(-1), `stay ${stance.at.x} 64 ${stance.at.z}`);
    // Sent away for logs, it comes back to the spot after.
    await executor.submit('append', [obtain('oak_log', 1)]);
    await tick();
    assert.deepEqual(game.calls.slice(-2), ['mine oak_log', `stay ${stance.at.x} 64 ${stance.at.z}`]);
    await executor.setStance({ kind: 'free' });
    await executor.settled();

    // Nothing built there: no machine, and the stance is left as it was.
    const bare = setup();
    bare.game.groundLevel = 64;
    await bare.executor.submit('replace', [{ type: 'tend', at: { x: 20, y: 64, z: 20 }, place: null }]);
    await bare.executor.settled();
    const last = bare.reports().at(-1);
    assert.ok(last?.outcome === 'blocked' && last.reason === 'no_machine', JSON.stringify(last));
    assert.equal(bare.saved().stance.kind, 'free');
});

test('a stance set just before a replace does not swallow the stop request', async () => {
    const { game, executor } = setup();
    await executor.setStance({ kind: 'follow', player: 'louis' });
    // No pause in between: the follow gesture has not started yet when the replace asks it to stop.
    await executor.submit('replace', [{ type: 'come', player: 'louis' }]);
    await tick();
    // Whether or not the follow had time to start, the task ran and the stance came back after it.
    assert.deepEqual(game.calls.slice(-2), ['goToPlayer', 'follow']);
    await executor.setStance({ kind: 'free' });
    await executor.settled();
});

test('replace cancels the running task, an empty replace stops everything', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('stone');
    // No tree anywhere: the first task would explore for a long time.
    await executor.submit('replace', [obtain('stone_pickaxe')]);
    game.inv.oak_log = 1;
    await executor.submit('replace', [obtain('oak_planks', 4)]);
    await executor.settled();
    assert.equal(game.inv.oak_planks, 4);
    assert.equal(game.inv.stone_pickaxe, undefined);
    assert.deepEqual(reports().map(r => r.task), [obtain('oak_planks', 4)]);

    await executor.submit('replace', [obtain('stone_pickaxe')]);
    await executor.submit('replace', []);
    await executor.settled();
    assert.deepEqual(executor.state().queue, []);
});

test('the queue is persisted and a new executor resumes it', async () => {
    const first = setup();
    await first.executor.submit('replace', [obtain('stone_pickaxe')]);
    const saved = first.saved();
    assert.deepEqual(saved.queue, [obtain('stone_pickaxe')]);
    await first.executor.submit('replace', []);

    const second = setup();
    second.game.visible.add('oak_log').add('stone');
    second.game.inv = { ...first.game.inv, oak_planks: 4 };
    second.executor.restore(saved);
    await second.executor.settled();
    assert.equal(second.game.inv.stone_pickaxe, 1);
});

// ---- standing goals: staying alive comes before whatever was asked ----------------------

const zombie = (x: number) => ({ id: 1, kind: 'zombie', position: { x, y: 64, z: 0 } });

test('an angry enderman is hidden from in a wall, then struck from there, and only then is the way out taken', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.inv = { iron_sword: 1 };
    game.monstersLeaveAfter = 1000;
    game.monsters = [{ ...zombie(9), kind: 'enderman', angry: true }];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['niche', 'strike', 'leaveNiche', 'mine oak_log']);
});

test('with no wall to dig into, an armed bot strikes an angry enderman first', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.inv = { iron_sword: 1 };
    game.wall = false;
    game.monsters = [{ ...zombie(9), kind: 'enderman', angry: true }];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['fight', 'mine oak_log']);
});

test('a monster close by is fought before the task goes on', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_sword: 1 };
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    await executor.submit('replace', [obtain('oak_log', 2)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['fight', 'mine oak_log']);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('a creeper is kept away from, and a weak bot digs in from any monster around', async () => {
    const creeper = setup();
    creeper.game.visible.add('oak_log');
    creeper.game.monsters = [{ ...zombie(3), kind: 'creeper' }];
    await creeper.executor.submit('replace', [obtain('oak_log', 1)]);
    await creeper.executor.settled();
    assert.deepEqual(creeper.game.calls, ['flee', 'mine oak_log']);

    const weak = setup();
    weak.game.visible.add('oak_log');
    weak.game.health = 5;
    weak.game.monsters = [zombie(10)];
    await weak.executor.submit('replace', [obtain('oak_log', 1)]);
    await weak.executor.settled();
    assert.deepEqual(weak.game.calls, ['shelter', 'unshelter', 'mine oak_log']);
});

test('a monster out of reach of a healthy, armed bot changes nothing', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.inv = { stone_sword: 1 };
    game.monsters = [zombie(10)];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['mine oak_log']);
});

test('a monster that cannot be dealt with does not hold the task for ever', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('oak_log');
    game.inv = { stone_sword: 1 };
    game.monsters = [zombie(3)];
    game.broken.add('fight');
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.equal(game.calls.filter(call => call === 'fight').length, 4);
    assert.equal(game.calls.at(-1), 'mine oak_log');
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('with nothing to do, a monster still wakes the bot up, and no end of queue is announced', async () => {
    const { game, executor, events } = setup();
    game.inv = { stone_sword: 1 };
    game.monsters = [zombie(3)];
    await new Promise(resolve => setTimeout(resolve, 1000));
    await executor.settled();
    assert.deepEqual(game.calls, ['fight']);
    assert.deepEqual(events, []);
});

test('ore out of sight is dug for, not looked for by walking around', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 4, crafting_table: 1, cooked_beef: 3 };
    game.hidden.set('iron_ore', 3);
    await executor.submit('replace', [obtain('raw_iron', 2)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['tunnel', 'tunnel', 'tunnel', 'mine raw_iron']);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('running out of breath comes before anything else', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('oak_log');
    game.air = 5;
    game.inv = { stone_sword: 1 };
    game.monsters = [zombie(3)];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['surface', 'fight', 'mine oak_log']);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('going back for dropped things is tried once, and failing does not drop what was asked for', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('oak_log');
    game.broken.add('goTo');
    await executor.submit('replace', [{ type: 'recover', at: { x: 40, y: 30, z: -12 } }, obtain('oak_log', 1)]);
    await executor.settled();
    assert.equal(game.calls.filter(call => call === 'goTo').length, 1);
    assert.deepEqual(reports().map(r => r.outcome), ['blocked', 'done']);
    assert.equal(game.inv.oak_log, 1);
});

test('bare-handed, the bot digs in from a monster instead of fighting it, and comes out when it is gone', async () => {
    const { game, executor, events } = setup();
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['shelter', 'unshelter', 'mine oak_log']);
    assert.ok(events.some(event => event.type === 'sheltering'));
});

test('bare-handed at night, the bot stays dug in till morning even when all is quiet', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    game.night = true;
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await new Promise(resolve => setTimeout(resolve, 150));
    // The zombie is long gone, and the bot has not moved.
    assert.deepEqual([game.calls, game.monsters.length], [['shelter'], 0]);
    game.night = false;
    await executor.settled();
    assert.deepEqual(game.calls, ['shelter', 'unshelter', 'mine oak_log']);
});

test('dug in hurt, the bot eats what it carries and comes out mended, not as soon as all is quiet', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    game.health = 3;
    game.hunger = 10;
    game.inv.bread = 2;
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['shelter', 'eat bread', 'unshelter', 'mine oak_log']);
    // The zombie was gone after two checks; the bot stayed until its health was back.
    assert.ok(game.heard > 10 && game.health >= 14, `${game.heard} checks, health ${game.health}`);
});

test('dug in hurt with nothing to eat, waiting mends nothing: the bot comes out once all is quiet, to find food', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    game.health = 3;
    game.hunger = 15;
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(game.calls.slice(0, 2), ['shelter', 'unshelter']);
    // Out, it goes looking for food: there is none in this world, so it is fed and mended here to let the task end.
    game.hunger = 20;
    game.health = 20;
    await executor.settled();
});

test('the bot tells its own pets to sit or follow; with none of that kind in sight, the task is blocked', async () => {
    const { game, executor, reports } = setup();
    game.ownPets = [{ mob: 'wolf', sitting: false }, { mob: 'cat', sitting: false }];
    await executor.submit('replace', [{ type: 'pet', mob: 'wolf', sit: true, player: null }]);
    await executor.settled();
    assert.deepEqual(game.ownPets.map(pet => pet.sitting), [true, false]);
    await executor.submit('replace', [{ type: 'pet', mob: 'parrot', sit: true, player: null }]);
    await executor.settled();
    assert.deepEqual(reports().map(report => report.outcome), ['done', 'blocked']);
});

test('dug in, the monsters are listened for once per check', async () => {
    const naps: number[] = [];
    const { game, executor } = setup(ms => void naps.push(ms));
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    game.monstersLeaveAfter = 6;
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['shelter', 'unshelter', 'mine oak_log']);
    // Each check but the last, which comes out, is followed by a wait of a second.
    const checks = naps.filter(ms => ms === 1000).length + 1;
    assert.deepEqual([checks, game.heard], [7, 7]);
});

test('what cut a stance short is not given as the reason of a later interruption', async () => {
    const { game, executor, events } = setup();
    game.inv = { stone_sword: 1 };
    game.visible.add('oak_log');
    await executor.setStance({ kind: 'guard', player: 'louis' });
    await tick();
    // A monster while guarding: the watch cuts the stance, the monster is fought, the stance is taken up again.
    game.monsters = [zombie(3)];
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.deepEqual(game.calls, ['guard', 'fight', 'guard']);
    // Later a gesture is cut by something else (a reflex of the body): no alarm is its reason.
    game.interruptOnce.add('mine oak_log');
    await executor.submit('append', [obtain('oak_log', 1)]);
    await tick();
    await executor.setStance({ kind: 'free' });
    await executor.settled();
    assert.deepEqual(events.filter(event => event.type === 'interrupted'), [{ type: 'interrupted' }]);
});

test('where there is no digging in, running is what is left', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.monsters = [zombie(3)];
    game.noShelter = true;
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['shelter', 'flee', 'mine oak_log']);
});

test('armed, with no digging in, what no blade is a fight for (a ravager) is run from, not struck', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.inv = { iron_sword: 1 };
    game.monsters = [{ id: 1, kind: 'ravager', position: { x: 8, y: 64, z: 0 } }];
    game.noShelter = true;
    const flee = game.flee.bind(game);
    game.flee = () => {
        game.monsters = [];
        return flee();
    };
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls.slice(0, 2), ['shelter', 'flee']);
});

test('the makings of a sword in the bags: it is made on the spot, then the monster is fought', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.inv = { oak_planks: 4, stick: 2, crafting_table: 1 };
    game.monsters = [zombie(3)];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.ok(game.calls.includes('craft wooden_sword'), game.calls.join(', '));
    assert.ok(game.calls.indexOf('fight') > game.calls.indexOf('craft wooden_sword'), game.calls.join(', '));
    assert.ok(!game.calls.includes('shelter'));
});

test('outnumbered, even armed, the bot digs in; armor lets it take on more', async () => {
    const horde = [1, 2, 3].map(id => ({ id, kind: 'zombie', position: { x: 3, y: 64, z: id } }));
    const bare = setup();
    bare.game.inv = { stone_sword: 1 };
    bare.game.monsters = horde;
    await bare.executor.submit('replace', [{ type: 'mark', place: 'here' }]);
    await bare.executor.settled();
    assert.equal(bare.game.calls[0], 'shelter');
    const clad = setup();
    clad.game.inv = { stone_sword: 1 };
    clad.game.wearing = { iron_helmet: 1, iron_chestplate: 1, iron_leggings: 1, iron_boots: 1 };
    clad.game.monsters = horde;
    await clad.executor.submit('replace', [{ type: 'mark', place: 'here' }]);
    await clad.executor.settled();
    assert.equal(clad.game.calls[0], 'fight');
});

test('at the first sign of monsters in the neighbourhood, a weapon is made if the makings are there', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.inv = { oak_planks: 4, stick: 2, crafting_table: 1 };
    // Too far to be a threat yet, near enough to be heard.
    game.monsters = [zombie(14)];
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.ok(game.calls.includes('craft wooden_sword'), game.calls.join(', '));
    assert.ok(!game.calls.includes('fight') && !game.calls.includes('shelter'));
});

test('digging in the dark with torches in the bags, the bot lights its way first', async () => {
    const { game, executor } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1, torch: 2 };
    game.visible.add('stone');
    game.dug.add('0,64,0').add('0,65,0');
    game.brightness = 3;
    await executor.submit('replace', [obtain('cobblestone', 2)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['build', 'mine cobblestone']);
    assert.equal(game.placed.get('0,64,0'), 'torch');
    assert.equal(game.inv.torch, 1);

    // No torch: nothing to light with, the digging goes on in the dark.
    const without = setup();
    without.game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    without.game.visible.add('stone');
    without.game.brightness = 3;
    await without.executor.submit('replace', [obtain('cobblestone', 2)]);
    await without.executor.settled();
    assert.deepEqual(without.game.calls, ['mine cobblestone']);
});

test('armor put on as soon as it is made is not made again', async () => {
    const { game, executor, reports } = setup();
    game.wearing = { iron_helmet: 1 };
    await executor.submit('replace', [obtain('iron_helmet', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, []);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('a nether portal out of two bricks: an obsidian frame, then a fire lit at its foot', async () => {
    const { noted, game, executor, reports } = setup();
    game.inv = { obsidian: 14, flint_and_steel: 1, stone_pickaxe: 1, stick: 2, crafting_table: 1 };
    game.groundLevel = 64;
    // Two bricks: a frame, then a fire. In an obsidian frame the fire becomes a portal.
    await executor.submit('replace', [build({ kind: 'frame', width: 4, height: 5 }, 'obsidian'), build({ kind: 'single' }, 'fire')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
    const placed = [...game.placed.values()];
    assert.equal(placed.filter(block => block === 'obsidian').length, 14);
    assert.equal(placed.filter(block => block === 'nether_portal').length, 1);
    assert.equal(game.calls.at(-1), 'use flint_and_steel');
    assert.equal(game.inv.obsidian, undefined);
    // The fire became a portal: that is what is remembered, not the obsidian around it.
    assert.deepEqual(noted.map(landmark => landmark.kind), ['nether_portal']);
});

test('a swim up that keeps failing is tried again, never left for a rest under the water', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.air = 5;
    let tries = 0;
    game.surface = () => {
        game.calls.push('surface');
        if (++tries > 6) game.air = 20;
        return Promise.resolve({ interrupted: false, log: '' });
    };
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    const mined = game.calls.indexOf('mine oak_log');
    assert.equal(game.calls.slice(0, mined).filter(call => call === 'surface').length, 7, game.calls.join(', '));
});

test('a want of food or breath is told as it is, never as an item eaten', () => {
    assert.equal(vitalAlarm(false, { air: 20, food: 13 }), 'hungry (food 13/20), to eat something from the bags');
    assert.equal(vitalAlarm(true, { air: 4, food: 20 }), 'out of breath (4/20)');
});

test('a hungry bot eats before going on with its task', async () => {
    const { game, executor } = setup();
    game.visible.add('oak_log');
    game.hunger = 6;
    game.inv = { cooked_beef: 2 };
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['eat cooked_beef', 'mine oak_log']);
    assert.equal(game.inv.cooked_beef, 1);
});

test('a wheat field: earth brought in where there is rock, tilled around a block of water, then sown', async () => {
    const { game, executor, reports } = setup();
    game.inv = { stone_pickaxe: 1, stick: 2, crafting_table: 1, wooden_hoe: 1, wheat_seeds: 24, water_bucket: 1, dirt: 24 };
    game.groundLevel = 64;
    await executor.submit('replace', [build({ kind: 'floor', width: 5, length: 5 }, 'wheat')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    const placed = [...game.placed.values()];
    assert.equal(placed.filter(block => block === 'farmland').length, 24);
    assert.equal(placed.filter(block => block === 'wheat').length, 24);
    assert.equal(placed.filter(block => block === 'water').length, 1);
    assert.equal(game.inv.bucket, 1);
    assert.equal(game.inv.wheat_seeds, undefined);
});

test('a crafting table that is both workbench and furniture is not picked up and put down for ever', async () => {
    const { game, executor, reports } = setup();
    game.groundLevel = 64;
    game.inv = { oak_planks: 12, stick: 4, cobblestone: 11, stone_pickaxe: 1 };
    // One table to craft the furnace on, and one cell of the plan that must hold a table.
    const spot = { x: 3, y: 64, z: 3 };
    await executor.submit('replace', [
        build({ kind: 'boxes', boxes: [{ block: 'crafting_table', from: [3, 0, 3], to: [3, 0, 3] }, { block: 'furnace', from: [4, 0, 3], to: [4, 0, 3] }] }, 'air'),
    ]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    assert.ok(game.calls.filter(call => call === 'collect crafting_table').length <= 2, game.calls.join(', '));
    assert.ok([...game.placed.values()].includes('furnace') && [...game.placed.values()].includes('crafting_table'));
    void spot;
});

test('staying at an xp farm is striking what comes down it, staying anywhere else is standing there', async () => {
    const { game, executor, places } = setup();
    const farm = { x: 10, y: 34, z: 6 };
    Object.assign(places, { known: (kind: string) => (kind === 'xp_farm' ? [farm] : []) });
    await executor.setStance({ kind: 'stay', at: farm, dimension: 'overworld' });
    await tick();
    assert.equal(game.calls.at(-1), 'grind 10,34,6');
    await executor.setStance({ kind: 'stay', at: { x: 30, y: 64, z: 30 }, dimension: 'overworld' });
    await tick();
    assert.equal(game.calls.at(-1), 'stay 30 64 30');
    await executor.setStance({ kind: 'free' });
    await executor.settled();
});

test('a torch on the wall stands for the torch the plan put on the floor', async () => {
    const { game, executor, reports } = setup();
    game.groundLevel = 64;
    // Wall torches all round: wherever the frame puts the cell, one stands there, as the hands put one against a wall.
    game.placed = new Map(Array.from({ length: 21 * 21 }, (_, i) => [`${(i % 21) - 10},64,${Math.floor(i / 21) - 10}`, 'wall_torch']));
    await executor.submit('replace', [build({ kind: 'boxes', boxes: [{ block: 'torch', from: [3, 0, 3], to: [3, 0, 3] }] }, 'air')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done'], JSON.stringify(reports()));
    assert.ok(![...game.placed.values()].includes('torch'), 'no torch put over the one on the wall');
});

test('a gate of any wood is the oak one standing there, a wood the player named is put up', async () => {
    const { game, executor, reports } = setup();
    game.groundLevel = 64;
    // Oak gates all round: wherever the frame puts the cell, one stands there.
    const gates = () => new Map(Array.from({ length: 21 * 21 }, (_, i) => [`${(i % 21) - 10},64,${Math.floor(i / 21) - 10}`, 'oak_fence_gate']));
    game.placed = gates();
    await executor.submit('replace', [build({ kind: 'boxes', boxes: [{ block: 'cherry_fence_gate', from: [3, 0, 3], to: [3, 0, 3], any: true }] }, 'air')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done'], JSON.stringify(reports()));
    assert.ok(!game.calls.some(call => /cherry/.test(call)), game.calls.join(', '));
    // Named, the wood is the player's choice: the cherry gate is wanted, and it takes cherry wood.
    const named = setup();
    named.game.groundLevel = 64;
    named.game.placed = gates();
    await named.executor.submit('replace', [build({ kind: 'boxes', boxes: [{ block: 'cherry_fence_gate', from: [3, 0, 3], to: [3, 0, 3] }] }, 'air')]);
    await named.executor.settled();
    const last = named.reports().at(-1);
    assert.ok(last?.outcome === 'blocked' && last.subject === 'cherry_log', JSON.stringify(last));
});

test('a gate of any wood is made of the wood at hand, not of the one picked when the task was checked', async () => {
    const { game, executor, reports } = setup();
    game.groundLevel = 64;
    game.inv = { spruce_planks: 8, crafting_table: 1 };
    await executor.submit('replace', [build({ kind: 'boxes', boxes: [{ block: 'cherry_fence_gate', from: [3, 0, 3], to: [3, 0, 3], any: true }] }, 'air')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done'], JSON.stringify(reports()));
    assert.ok([...game.placed.values()].includes('spruce_fence_gate'), [...game.placed.values()].join(', '));
    assert.ok(!game.calls.some(call => /cherry/.test(call)), game.calls.join(', '));
});

test('a wall put only where the cell is open leaves the rock in place: what a cave opens into a room is shut, nothing else', async () => {
    const { game, executor, reports } = setup();
    game.groundLevel = 64;
    game.inv = { cobblestone: 8, stone_pickaxe: 1 };
    // A column of the wall, half in the rock under the ground, half in the open air over it.
    await executor.submit('replace', [build({ kind: 'boxes', boxes: [{ block: 'cobblestone', from: [3, -2, 3], to: [3, 1, 3], only: 'open' }] }, 'air')]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    const put = [...game.placed.entries()].filter(([, block]) => block === 'cobblestone').map(([at]) => Number(at.split(',')[1]));
    assert.deepEqual(put.sort(), [64, 65]);
    assert.ok(!game.calls.some(call => call.startsWith('dig')), game.calls.join(', '));
});

test('a portal in sight takes the bot to the nether, and the way back is remembered', async () => {
    const { game, executor, reports, noted } = setup();
    game.visible.add('nether_portal');
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_nether' }]);
    await executor.settled();
    assert.equal(game.dimension, 'the_nether');
    assert.deepEqual(game.calls.filter(call => call === 'cross' || call === 'goTo'), ['goTo', 'cross']);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    // The portal it used, and the one it came out of: both are places to come back to.
    assert.equal(noted.filter(entry => entry.kind === 'nether_portal').length, 2);
});

test('a portal remembered, out of sight, is walked to first, and used again to come back', async () => {
    const { game, executor, reports, places } = setup();
    const portal = { x: 40, y: 64, z: 40 };
    Object.assign(places, { known: (kind: string, dimension: string) => (kind === 'nether_portal' && dimension === 'overworld' ? [portal] : kind === 'nether_portal' ? [{ x: 5, y: 64, z: 5 }] : []) });
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_nether' }, { type: 'travel', dimension: 'overworld' }]);
    await executor.settled();
    assert.equal(game.dimension, 'overworld');
    assert.deepEqual(game.calls.filter(call => call === 'cross' || call === 'goTo'), ['goTo', 'cross', 'goTo', 'cross']);
    assert.deepEqual(reports().map(r => r.outcome), ['done', 'done']);
});

test('no portal known nor in sight: the trip is blocked, not guessed', async () => {
    const { game, executor, reports } = setup();
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_nether' }]);
    await executor.settled();
    assert.equal(game.dimension, 'overworld');
    assert.equal(reports()[0]?.outcome, 'blocked');
});

test('the end is not reached through a portal of the nether', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('nether_portal');
    await executor.submit('replace', [{ type: 'travel', dimension: 'the_end' }]);
    await executor.settled();
    assert.equal(game.dimension, 'overworld');
    assert.equal(reports()[0]?.outcome, 'blocked');
});

test('armor that is carried goes on while the bot works, gold first in the nether', async () => {
    const { game, executor } = setup();
    game.dimension = 'the_nether';
    game.inv = { golden_boots: 1, iron_boots: 1, iron_helmet: 1, cooked_beef: 4 };
    await executor.submit('replace', [{ type: 'obtain', items: ['cooked_beef'], count: 1 }, { type: 'obtain', items: ['cooked_beef'], count: 6 }]);
    await executor.settled();
    assert.deepEqual(game.calls.filter(call => call.startsWith('wear')), ['wear golden_boots', 'wear iron_helmet']);
    assert.deepEqual(Object.keys(game.wearing).sort(), ['golden_boots', 'iron_helmet']);
});

test('ender pearls are bought from a cleric in sight with the emeralds carried', async () => {
    const { game, executor, reports } = setup();
    game.inv = { emerald: 12 };
    game.mobs.add('cleric');
    game.villagerSells = { cleric: { ender_pearl: [5, 1] } };
    await executor.submit('replace', [{ type: 'obtain', items: ['ender_pearl'], count: 2 }]);
    await executor.settled();
    assert.equal(game.inv.ender_pearl, 2);
    assert.equal(game.inv.emerald, 2);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('golden boots handed over in the nether are put on with nothing to do: the piglins look at them', async () => {
    const { game, executor } = setup();
    game.dimension = 'the_nether';
    game.inv = { golden_boots: 1 };
    await new Promise(resolve => setTimeout(resolve, 1000));
    await executor.settled();
    executor.dispose();
    assert.deepEqual(game.calls.filter(call => call.startsWith('wear')), ['wear golden_boots']);
});

test('ender pearls are bartered from piglins in sight with the gold carried, golden boots on', async () => {
    const { game, executor, reports } = setup();
    game.dimension = 'the_nether';
    game.inv = { gold_ingot: 40, golden_boots: 1 };
    game.mobs.add('piglin');
    game.barterGives = { piglin: { ender_pearl: 0.5 } };
    await executor.submit('replace', [{ type: 'obtain', items: ['ender_pearl'], count: 2 }]);
    await executor.settled();
    assert.ok(game.calls.includes('wear golden_boots'));
    assert.ok(game.calls.some(call => call.startsWith('barter gold_ingot for ender_pearl with piglin')));
    assert.equal(game.inv.ender_pearl, 2);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('a villager that does not sell it: the bot gets it some other way, or says none sells it', async () => {
    const { game, executor, reports } = setup();
    game.inv = { emerald: 3, stick: 2, crafting_table: 1, wooden_pickaxe: 1 };
    game.mobs.add('toolsmith');
    game.visible.add('stone');
    await executor.submit('replace', [{ type: 'obtain', items: ['stone_axe'], count: 1 }]);
    await executor.settled();
    assert.equal(game.inv.stone_axe, 1);
    assert.equal(game.inv.emerald, 3);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);

    const second = setup();
    second.game.inv = { emerald: 10 };
    second.game.mobs.add('cleric');
    await second.executor.submit('replace', [{ type: 'obtain', items: ['ender_pearl'], count: 1 }]);
    await second.executor.settled();
    const [report] = second.reports();
    assert.equal(report?.outcome === 'blocked' && report.reason, 'not_sold');
});

test('an emerald is bought from a villager with the crop it pays for', async () => {
    const { game, executor, reports } = setup();
    game.inv = { wheat: 45 };
    game.hiddenMobs.set('villager', 2);
    await executor.submit('replace', [{ type: 'obtain', items: ['emerald'], count: 2 }]);
    await executor.settled();
    assert.equal(game.inv.emerald, 2);
    assert.equal(game.inv.wheat, 5);
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
});

test('hurt, a bot that ran stands back and mends before it goes back to its task', async () => {
    let game!: FakeGame;
    // Each second waited, health comes back by one, as it does on a full stomach.
    const setupped = setup(ms => {
        if (ms === 1000) game.health = Math.min(20, game.health + 1);
    });
    game = setupped.game;
    game.visible.add('oak_log');
    // In the water, where no hole is dug: a guardian's two beams are more than ten health.
    game.health = 10;
    (game as unknown as { inWater: () => boolean }).inWater = () => true;
    game.monsters = [{ ...zombie(10), kind: 'guardian' }];
    let healthAtWork = 0;
    const mine = game.mine.bind(game);
    game.mine = (...args: Parameters<FakeGame['mine']>) => {
        healthAtWork = game.health;
        return mine(...args);
    };
    await setupped.executor.submit('replace', [obtain('oak_log', 1)]);
    await setupped.executor.settled();
    assert.deepEqual(game.calls, ['flee', 'mine oak_log']);
    assert.ok(healthAtWork >= 20, `went back to work at ${healthAtWork} health`);
});

test('a raid on the village: an armed bot leaves its task for the raiders, says so once, and only when fit to fight', async () => {
    const { game, events, executor } = setup();
    game.inv = { stone_sword: 1 };
    game.visible.add('oak_log');
    // The raid lasts until its raiders are fought.
    let raiders = [{ kind: 'pillager', distance: 30 }];
    (game as unknown as { raid: () => unknown }).raid = () => (raiders.length > 0 ? { raiders } : null);
    const fight = game.fight.bind(game);
    game.fight = () => {
        raiders = [];
        return fight();
    };
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls, ['fight', 'mine oak_log']);
    assert.equal(events.filter(event => event.type === 'defending').length, 1);

    // Armor carried goes on before it goes.
    const undressed = setup();
    undressed.game.inv = { stone_sword: 1, iron_chestplate: 1 };
    undressed.game.visible.add('oak_log');
    let coming = [{ kind: 'pillager', distance: 20 }];
    (undressed.game as unknown as { raid: () => unknown }).raid = () => (coming.length > 0 ? { raiders: coming } : null);
    const sword = undressed.game.fight.bind(undressed.game);
    undressed.game.fight = () => {
        coming = [];
        return sword();
    };
    await undressed.executor.submit('replace', [obtain('oak_log', 1)]);
    await undressed.executor.settled();
    assert.deepEqual(undressed.game.calls.slice(0, 2), ['wear iron_chestplate', 'fight']);

    // One far off is walked to first: the fight's own chase is for what is near.
    const far = setup();
    far.game.inv = { stone_sword: 1 };
    far.game.visible.add('oak_log');
    let distant = [{ kind: 'pillager', distance: 90, position: { x: 90, y: 64, z: 0 } }];
    (far.game as unknown as { raid: () => unknown }).raid = () => (distant.length > 0 ? { raiders: distant } : null);
    const walk = far.game.goTo.bind(far.game);
    far.game.goTo = (position: Position) => {
        distant = [{ kind: 'pillager', distance: 10, position }];
        return walk(position);
    };
    const blade = far.game.fight.bind(far.game);
    far.game.fight = () => {
        distant = [];
        return blade();
    };
    await far.executor.submit('replace', [obtain('oak_log', 1)]);
    await far.executor.settled();
    assert.deepEqual(far.game.calls.filter(call => !call.startsWith('mine')).map(call => call.split(' ')[0]), ['goTo', 'fight']);

    // Hungry, it eats first, then goes.
    const hungry = setup();
    hungry.game.inv = { stone_sword: 1, bread: 3 };
    hungry.game.hunger = 6;
    hungry.game.visible.add('oak_log');
    let more = [{ kind: 'pillager', distance: 20 }];
    (hungry.game as unknown as { raid: () => unknown }).raid = () => (more.length > 0 ? { raiders: more } : null);
    const strike = hungry.game.fight.bind(hungry.game);
    hungry.game.fight = () => {
        more = [];
        return strike();
    };
    await hungry.executor.submit('replace', [obtain('oak_log', 1)]);
    await hungry.executor.settled();
    const calls = hungry.game.calls;
    assert.ok(calls.includes('eat bread') && calls.includes('fight') && calls.indexOf('eat bread') < calls.indexOf('fight'), calls.join(', '));

    // A vindicator, to one bare of armor: two of its blows are more than a full bar, it is left to the golem and the player.
    const unarmored = setup();
    unarmored.game.inv = { stone_sword: 1 };
    unarmored.game.visible.add('oak_log');
    (unarmored.game as unknown as { raid: () => unknown }).raid = () => ({ raiders: [{ kind: 'vindicator', distance: 30 }] });
    await unarmored.executor.submit('replace', [obtain('oak_log', 1)]);
    await unarmored.executor.settled();
    assert.deepEqual(unarmored.game.calls, ['mine oak_log']);

    // Bare-handed, the raid is left to others.
    const bare = setup();
    bare.game.visible.add('oak_log');
    (bare.game as unknown as { raid: () => unknown }).raid = () => ({ raiders: [{ kind: 'pillager', distance: 30 }] });
    await bare.executor.submit('replace', [obtain('oak_log', 1)]);
    await bare.executor.settled();
    assert.deepEqual(bare.game.calls, ['mine oak_log']);
});

test('dug in by day among more monsters than it takes on, and they never leave: the bot walks away and the task ends, told', async () => {
    const { game, executor, reports } = setup();
    game.visible.add('oak_log');
    game.inv = { iron_sword: 1 };
    game.monsters = [1, 2, 3, 4, 5, 6].map(id => ({ ...zombie(3 + id), id }));
    game.monstersLeaveAfter = Infinity;
    const flee = game.flee.bind(game);
    game.flee = () => {
        game.monsters = [];
        return flee();
    };
    await executor.submit('replace', [obtain('oak_log', 1)]);
    await executor.settled();
    assert.deepEqual(game.calls.slice(0, 3), ['shelter', 'unshelter', 'flee']);
    assert.deepEqual(reports().map(report => [report.outcome, report.outcome === 'blocked' ? report.reason : '']), [['blocked', 'outnumbered']]);
});

test('what the bot built is looked over against its plan, and what is not as planned is put right', async () => {
    const { game, executor, reports, built } = setup();
    game.groundLevel = 64;
    game.inv = { cobblestone: 8, stone_pickaxe: 1 };
    const site = { key: 'farm#t.1', frame: null };
    await executor.submit('replace', [{ ...build({ kind: 'boxes', boxes: [{ block: 'cobblestone', from: [3, 0, 3], to: [5, 0, 3] }] }, 'air'), site } as Task]);
    await executor.settled();
    assert.deepEqual(reports().map(r => r.outcome), ['done']);
    const [record] = built();
    assert.equal(record?.id, 'farm#t.1');
    assert.equal(record?.cells.length, 3);
    // A creeper went by: one block gone, another of dirt in its place.
    const [first, second, third] = record!.cells;
    game.placed.delete(`${first!.x},${first!.y},${first!.z}`);
    game.placed.set(`${second!.x},${second!.y},${second!.z}`, 'dirt');
    await executor.submit('replace', [{ type: 'check', structure: 'farm#t.1' }]);
    await executor.settled();
    const report = reports().at(-1)!;
    assert.equal(report.outcome, "done", JSON.stringify(report) + game.calls.join(", "));
    assert.match(report.outcome === 'done' ? (report.result ?? '') : '', /2 of the 3 blocks of the farm were not as planned \(cobblestone missing at .*; dirt instead of cobblestone at .*\), put right/);
    for (const cell of [first!, second!, third!]) assert.equal(game.placed.get(`${cell.x},${cell.y},${cell.z}`), 'cobblestone');
    // Standing as planned, nothing is touched and the player is told so.
    // A build that could not be finished is still kept as planned: the look over it finishes it.
    game.inv.cobblestone = 0;
    await executor.submit('replace', [{ ...build({ kind: 'boxes', boxes: [{ block: 'cobblestone', from: [3, 1, 3], to: [3, 1, 3] }] }, 'air'), site } as Task]);
    await executor.settled();
    assert.equal(reports().at(-1)?.outcome, 'blocked');
    assert.equal(built()[0]?.cells.length, 4);
    game.inv.cobblestone = 2;
    await executor.submit('replace', [{ type: 'check', structure: 'farm#t.1' }]);
    await executor.settled();
    const finished = reports().at(-1)!;
    assert.ok(finished.outcome === 'done' && /1 of the 4 blocks of the farm was not as planned \(cobblestone missing/.test(finished.result ?? ''), JSON.stringify(finished));
    const calls = game.calls.length;
    await executor.submit('replace', [{ type: 'check', structure: 'farm#t.1' }]);
    await executor.settled();
    const again = reports().at(-1)!;
    assert.ok(again.outcome === 'done' && again.result === 'all 4 blocks of the farm stand as planned', JSON.stringify(again));
    assert.ok(!game.calls.slice(calls).includes('build'), game.calls.slice(calls).join(', '));
});

// Where to stand for a machine to run (machine.ts), on small worlds written by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeGame } from '../fake_game.ts';
import type { Position } from '../types.ts';
import { validateTurn } from '../validate.ts';
import { type MachineView, readMachine, standFor } from './machine.ts';

/** Grass at y 63 everywhere, air above, and the blocks given; the light is the sky's but under a roof of the build, and torches light up to `lit`. */
function world(blocks: Map<string, string>, lit = 0): MachineView {
    const blockAt = (p: Position) => blocks.get(`${p.x},${p.y},${p.z}`) ?? (p.y < 64 ? 'grass_block' : 'air');
    return {
        blockAt,
        isWalkThrough: block => /air|torch|redstone_wire/.test(block),
        lightParts: p => {
            let roofed = false;
            for (let y = p.y + 1; y < p.y + 80; y++) if (blocks.has(`${p.x},${y},${p.z}`) && !/glass/.test(blocks.get(`${p.x},${y},${p.z}`)!)) roofed = true;
            return { sky: roofed ? 0 : 15, block: p.y < lit ? 14 : 0 };
        },
    };
}

const box = (blocks: Map<string, string>, from: Position, to: Position, block: string) => {
    for (let x = from.x; x <= to.x; x++) for (let y = from.y; y <= to.y; y++) for (let z = from.z; z <= to.z; z++) blocks.set(`${x},${y},${z}`, block);
};

test('a machine with no monsters in it is waited for beside what its yield ends up in', () => {
    const blocks = new Map<string, string>();
    box(blocks, { x: 0, y: 64, z: 0 }, { x: 4, y: 66, z: 4 }, 'glass');
    blocks.set('5,64,2', 'chest');
    const machine = readMachine(world(blocks), { x: 2, y: 64, z: 6 }, 'overworld');
    assert.ok(machine);
    assert.equal(machine.blocks, 76);
    assert.deepEqual(machine.spawns, []);
    const stand = standFor(world(blocks), machine, 10, 'overworld');
    assert.ok(stand.ok);
    assert.equal(stand.spawning, null);
    assert.ok(Math.hypot(stand.at.x - 5, stand.at.z - 2) <= 1.5 && stand.at.y === 64, JSON.stringify(stand.at));
});

test('a farm of monsters is waited for far enough from its floor that they are made, near the chest at the foot of its tube', () => {
    const blocks = new Map<string, string>();
    // A dark floor of 9 by 9 at y 100 under a roof, walls round it, a glass tube from its middle down to a chamber with a chest.
    box(blocks, { x: -5, y: 99, z: -5 }, { x: 5, y: 99, z: 5 }, 'stone_bricks');
    box(blocks, { x: -5, y: 103, z: -5 }, { x: 5, y: 103, z: 5 }, 'stone_bricks');
    for (const x of [-5, 5]) box(blocks, { x, y: 100, z: -5 }, { x, y: 102, z: 5 }, 'stone_bricks');
    for (const z of [-5, 5]) box(blocks, { x: -5, y: 100, z }, { x: 5, y: 102, z }, 'stone_bricks');
    box(blocks, { x: 0, y: 99, z: 0 }, { x: 0, y: 99, z: 0 }, 'air');
    for (let y = 66; y < 99; y++) {
        for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) blocks.set(`${dx},${y},${dz}`, 'glass');
    }
    box(blocks, { x: -3, y: 64, z: -3 }, { x: 3, y: 64, z: 3 }, 'stone_bricks');
    blocks.set('2,65,0', 'chest');
    // The chamber at the foot, in the shadow of the floor, is lit.
    const view = world(blocks, 70);
    const machine = readMachine(view, { x: 2, y: 65, z: 1 }, 'overworld');
    assert.ok(machine);
    assert.equal(machine.spawns.length, 9 * 9 - 1);
    assert.ok(machine.spawns.every(cell => cell.y === 100));
    const stand = standFor(view, machine, 10, 'overworld');
    assert.ok(stand.ok);
    assert.equal(stand.spawning, 1);
    // Down by the chest: more than 24 blocks from every cell of the floor, which is 35 above.
    assert.equal(stand.at.y, 65);
    assert.ok(Math.hypot(stand.at.x - 2, stand.at.z) <= 1.5, JSON.stringify(stand.at));

    // Standing on the floor itself, nothing would be made: it is never the spot, and a floor too near the ground is waited for off it.
    const low = new Map<string, string>();
    box(low, { x: -5, y: 66, z: -5 }, { x: 5, y: 66, z: 5 }, 'stone_bricks');
    box(low, { x: -5, y: 70, z: -5 }, { x: 5, y: 70, z: 5 }, 'stone_bricks');
    const lowView = world(low);
    const flat = readMachine(lowView, { x: 0, y: 67, z: 0 }, 'overworld');
    assert.ok(flat && flat.spawns.length > 0);
    const off = standFor(lowView, flat, 10, 'overworld');
    assert.ok(off.ok && (off.spawning ?? 0) >= 0.5, JSON.stringify(off));
    assert.ok(!flat.spawns.some(cell => cell.x === off.at.x && cell.y === off.at.y && cell.z === off.at.z));
    assert.ok(Math.hypot(off.at.x, off.at.z) > 20, JSON.stringify(off.at));
});

test('nothing built where it is shown is no machine, and one wider than the server runs round a player is said so', () => {
    assert.equal(readMachine(world(new Map()), { x: 0, y: 64, z: 0 }, 'overworld'), null);
    const blocks = new Map<string, string>();
    box(blocks, { x: 0, y: 64, z: 0 }, { x: 63, y: 64, z: 0 }, 'rail');
    const machine = readMachine(world(blocks), { x: 0, y: 64, z: 0 }, 'overworld');
    assert.ok(machine);
    assert.deepEqual(standFor(world(blocks), machine, 1, 'overworld'), { ok: false, why: 'too_wide', chunks: 4, most: 3 });
});

test('a machine asked to be kept running is read before anything is promised: none where the player stands is refused', () => {
    const game = new FakeGame();
    game.groundLevel = 64;
    const turn = (place: string | null) => ({ queue: 'replace', tasks: [{ type: 'tend', place }], stance: 'keep', remember: [], reply: '' }) as const;
    const bare = validateTurn(turn(null) as never, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(!bare.ok && /nothing built at 30 64 30/.test(bare.errors.join('\n')), JSON.stringify(bare));
    for (let x = 29; x <= 31; x++) game.placed.set(`${x},64,31`, 'glass');
    const glass = validateTurn(turn(null) as never, { data, world: game, player: 'louis', knownPlaces: [], hasRoom: false });
    assert.ok(glass.ok, JSON.stringify(glass));
    assert.deepEqual(glass.tasks, [{ type: 'tend', at: { x: 30, y: 64, z: 30 }, place: null }]);
});

test('a farm dug round a spawner is waited for where its things are struck, within reach of the spawner', () => {
    // Rock below y 64; a spawner at y 40, its room dug round it, a pit in front and a walkway below the gap, as the
    // spawner_xp_farm pattern lays them out (frame facing south: forward is +z, right is -x).
    const blocks = new Map<string, string>();
    const at = (right: number, up: number, forward: number) => `${-right},${41 + up},${forward}`;
    const dig = (from: [number, number, number], to: [number, number, number]) => {
        for (let r = from[0]; r <= to[0]; r++) for (let u = from[1]; u <= to[1]; u++) for (let f = from[2]; f <= to[2]; f++) blocks.set(at(r, u, f), 'air');
    };
    dig([-4, -2, -3], [4, 1, 4]);
    dig([-4, -6, -4], [4, -2, -4]);
    dig([-4, -6, -5], [4, -6, -5]);
    dig([-4, -7, -6], [4, -6, -6]);
    blocks.set(at(0, -1, 0), 'spawner');
    for (const right of [-4, -2, 0, 2, 4]) blocks.set(at(right, -2, 4), 'water');
    const view: MachineView = {
        blockAt: p => blocks.get(`${p.x},${p.y},${p.z}`) ?? (p.y < 64 ? 'stone' : 'air'),
        isWalkThrough: block => /air|water/.test(block),
        lightParts: () => ({ sky: 0, block: 0 }),
    };
    const kill = { x: 0, y: 41 - 7, z: -6 };
    // The chest its hoppers fill, under the walkway one block over from the kill spot: waited for on it, the bot had the
    // farm's button out of reach.
    blocks.set(at(-1, -8, -6), 'chest');
    const machine = readMachine(view, kill, 'overworld');
    assert.ok(machine);
    assert.deepEqual(machine.spawners, [{ x: 0, y: 40, z: 0 }]);
    // The dark of the room is the spawner's: no floor of the world's own spawning to keep 24 blocks from.
    assert.deepEqual(machine.spawns, []);
    const stand = standFor(view, machine, 10, 'overworld', kill, true);
    assert.deepEqual(stand, { ok: true, at: kill, spawning: null });
    // Its room walled where a cave opened into it: the cave's dark floor of rock beyond the wall is the world's, not the farm's.
    // The walls hold together from the walkway's floor up to the roof, as the farm's shell does.
    for (let right = -4; right <= 4; right++) blocks.set(at(right, -8, -6), 'cobblestone');
    for (let up = -8; up <= 2; up++) for (let forward = -6; forward <= 4; forward++) blocks.set(at(-5, up, forward), 'cobblestone');
    dig([-8, -2, -3], [-6, -1, 4]);
    // And a pocket of the cave on its roof, dark on blocks of the wall that shut it.
    for (let right = -5; right <= 0; right++) blocks.set(at(right, 2, 2), 'cobblestone');
    dig([-3, 3, 1], [0, 4, 3]);
    const walled = readMachine(view, kill, 'overworld');
    assert.ok(walled);
    assert.deepEqual(walled.spawns, []);
    assert.deepEqual(standFor(view, walled, 10, 'overworld', kill, true), { ok: true, at: kill, spawning: null });
    // Shown a spot too far below, the bot comes up to where the spawner wakes.
    const deep = standFor(view, machine, 10, 'overworld', { x: 0, y: 10, z: 0 });
    assert.ok(deep.ok && Math.hypot(deep.at.x, deep.at.y + 1.62 - 40.5, deep.at.z) <= 16, JSON.stringify(deep));
});

test('a look over what the bot built is of the build nearest the player, and of nothing when it built nothing there', () => {
    const game = new FakeGame();
    game.groundLevel = 64;
    const turn = (place: string | null) => ({ queue: 'replace', tasks: [{ type: 'check', place }], stance: 'keep', remember: [], reply: '' }) as const;
    const record = (id: string, x: number) => ({ id, name: id.split(/[#@]/)[0]!.replaceAll('_', ' '), dimension: 'overworld', cells: [{ x, y: 64, z: 30, block: 'cobblestone' }] });
    const context = (built: readonly ReturnType<typeof record>[]) => ({ data, world: game, player: 'louis', knownPlaces: [], hasRoom: false, built });
    const none = validateTurn(turn(null) as never, context([]));
    assert.ok(!none.ok && /built nothing that I remember/.test(none.errors.join('\n')), JSON.stringify(none));
    // The player stands at 30 64 30: the wall beside them, not the farm far off.
    const both = validateTurn(turn(null) as never, context([record('wall@32,64,30', 32), record('xp_farm#a.1', 200)]));
    assert.ok(both.ok, JSON.stringify(both));
    assert.deepEqual(both.tasks, [{ type: 'check', structure: 'wall@32,64,30', name: 'wall' }]);
    const far = validateTurn(turn(null) as never, context([record('xp_farm#a.1', 200)]));
    assert.ok(!far.ok && /built nothing near 30 64 30.*the xp farm around 200 64 30/.test(far.errors.join('\n')), JSON.stringify(far));
});

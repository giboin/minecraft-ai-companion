import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderCells, shapeCells, shapeProblem, spaceCells, toWorld, torchCells, type Frame } from './shapes.ts';

const frame: Frame = { origin: { x: 10, y: 64, z: 20 }, facing: 'north' };
const keys = (cells: { x: number; y: number; z: number }[]) => cells.map(c => `${c.x},${c.y},${c.z}`).sort();

test('frame coordinates follow the facing', () => {
    assert.deepEqual(toWorld(frame, 1, 2, 3), { x: 11, y: 66, z: 17 });
    assert.deepEqual(toWorld({ ...frame, facing: 'east' }, 1, 0, 3), { x: 13, y: 64, z: 21 });
    assert.deepEqual(toWorld({ ...frame, facing: 'south' }, 1, 0, 3), { x: 9, y: 64, z: 23 });
    assert.deepEqual(toWorld({ ...frame, facing: 'west' }, 1, 0, 3), { x: 7, y: 64, z: 19 });
});

test('a wall stands right in front, centred, flat', () => {
    const cells = shapeCells({ kind: 'wall', width: 5, height: 3 }, frame, 'cobblestone', false);
    assert.equal(cells.length, 15);
    assert.ok(cells.every(c => c.z === 19 && c.x >= 8 && c.x <= 12 && c.y >= 64 && c.y <= 66 && c.block === 'cobblestone'));
});

test('a floor replaces the ground around the spot', () => {
    const cells = shapeCells({ kind: 'floor', width: 5, length: 5 }, frame, 'oak_planks', false);
    assert.equal(cells.length, 25);
    assert.ok(cells.every(c => c.y === 63 && Math.abs(c.x - 10) <= 2 && Math.abs(c.z - 20) <= 2));
});

test('a pillar and a single block go in front, a torch at the feet', () => {
    assert.deepEqual(keys(shapeCells({ kind: 'pillar', height: 4 }, frame, 'stone', false)), ['10,64,19', '10,65,19', '10,66,19', '10,67,19']);
    assert.deepEqual(keys(shapeCells({ kind: 'single' }, frame, 'stone', false)), ['10,64,19']);
    assert.deepEqual(keys(shapeCells({ kind: 'single' }, frame, 'torch', true)), ['10,64,20']);
});

test('a hole is dug in front, downwards, never under the feet', () => {
    const cells = shapeCells({ kind: 'hole', width: 2, length: 2, depth: 3 }, frame, 'air', false);
    assert.equal(cells.length, 12);
    assert.ok(cells.every(c => c.block === 'air' && c.y <= 63 && c.y >= 61 && c.z <= 19));
    assert.ok(!keys(cells).includes('10,63,20'));
});

test('a hollow box is a shell, a full one is not', () => {
    const full = shapeCells({ kind: 'box', width: 4, length: 4, height: 3, hollow: false }, frame, 'stone', false);
    const shell = shapeCells({ kind: 'box', width: 4, length: 4, height: 3, hollow: true }, frame, 'stone', false);
    assert.equal(full.length, 48);
    assert.equal(shell.length, 48 - 2 * 2 * 1);
    // Too thin to have an inside: nothing is removed.
    assert.equal(shapeCells({ kind: 'box', width: 2, length: 4, height: 3, hollow: true }, frame, 'stone', false).length, 24);
});

test('free boxes: both corners included, later boxes win', () => {
    const cells = shapeCells(
        { kind: 'boxes', boxes: [
            { block: 'dirt', from: [0, 0, 1], to: [2, 0, 1] },
            { block: 'torch', from: [1, 0, 1], to: [1, 0, 1] },
            { block: 'air', from: [0, -1, 2], to: [0, -2, 2] },
        ] },
        frame, 'air', false,
    );
    assert.equal(cells.length, 5);
    assert.equal(cells.find(c => c.x === 11 && c.z === 19)?.block, 'torch');
    assert.equal(cells.filter(c => c.block === 'air').length, 2);
});

test('a perceived space is filled whole, or lit where it is dark', () => {
    const space = [];
    for (let x = 0; x < 13; x++) for (let z = 0; z < 7; z++) for (let y = 50; y < 53; y++) space.push({ x, y, z });
    const anchor = { x: 2, y: 50, z: 2 };
    assert.equal(spaceCells(space, 'dirt').length, space.length);
    const dark = () => 0;
    const torches = torchCells(space, dark, anchor);
    assert.ok(torches.length > 0 && torches.every(c => c.block === 'torch' && c.y === 50));
    // Each floor cell ends up within a torch's reach.
    const floor = space.filter(cell => cell.y === 50);
    assert.ok(floor.every(cell => torches.some(t => Math.abs(t.x - cell.x) + Math.abs(t.z - cell.z) <= 6)));
    // Lit already, none; lit on one side, only the other side gets them.
    assert.deepEqual(torchCells(space, () => 15, anchor), []);
    assert.ok(torchCells(space, cell => (cell.x < 7 ? 15 : 0), anchor).every(t => t.x >= 7));
    // A cranny still gets its torch, on its floor.
    assert.deepEqual(keys(torchCells([{ x: 3, y: 9, z: 3 }, { x: 3, y: 10, z: 3 }], dark, { x: 0, y: 9, z: 0 })), ['3,9,3']);
});

test('working order: digs from the top, then placements from the bottom and from the far side', () => {
    const ordered = orderCells(
        [
            { x: 0, y: 1, z: 1, block: 'stone' },
            { x: 0, y: 0, z: 1, block: 'stone' },
            { x: 0, y: 0, z: 5, block: 'stone' },
            { x: 0, y: -1, z: 2, block: 'air' },
            { x: 0, y: 3, z: 2, block: 'air' },
        ],
        { x: 0, y: 0, z: 0 },
    );
    assert.deepEqual(ordered.map(c => `${c.block}@${c.y},${c.z}`), ['air@3,2', 'air@-1,2', 'stone@0,5', 'stone@0,1', 'stone@1,1']);
});

test('working order: two pillars apart are each raised whole, and what rests on one put down before going to the other', () => {
    const pillar = (x: number) => Array.from({ length: 4 }, (_, y) => ({ x, y, z: 0, block: 'stone' }));
    const cells = [...pillar(4), ...pillar(-4), { x: 4, y: 3, z: 1, block: 'stone' }, { x: -4, y: 3, z: 1, block: 'stone' }];
    const ordered = orderCells(cells, { x: -8, y: 0, z: 0 });
    assert.deepEqual(ordered.map(c => `${c.x},${c.y},${c.z}`), ['4,0,0', '4,1,0', '4,2,0', '4,3,0', '4,3,1', '-4,0,0', '-4,1,0', '-4,2,0', '-4,3,0', '-4,3,1']);
});

test('working order: a staircase begun from its foot is dug from the bottom up, the nearest step first', () => {
    const steps = Array.from({ length: 6 }, (_, k) => ({ x: k, y: k, z: 0, block: 'air' }));
    assert.deepEqual(orderCells(steps, { x: -1, y: 0, z: 0 }).map(c => c.y), [0, 1, 2, 3, 4, 5]);
    // From its top, down as before: nothing falls on the bot.
    assert.deepEqual(orderCells(steps, { x: 6, y: 6, z: 0 }).map(c => c.y), [5, 4, 3, 2, 1, 0]);
});

test('working order: what sets a machine going is put down after all the rest', () => {
    const cells = [
        { x: 0, y: 0, z: 1, block: 'lever' },
        { x: 0, y: 1, z: 1, block: 'sticky_piston' },
        { x: 0, y: 0, z: 5, block: 'stone' },
    ];
    const ordered = orderCells(cells, { x: 0, y: 0, z: 0 }, block => block === 'lever');
    assert.deepEqual(ordered.map(c => c.block), ['stone', 'sticky_piston', 'lever']);
});

test('limits', () => {
    assert.equal(shapeProblem({ kind: 'wall', width: 5, height: 3 }), null);
    assert.match(shapeProblem({ kind: 'wall', width: 50, height: 3 }) ?? '', /between 1 and 16/);
    assert.match(shapeProblem({ kind: 'boxes', boxes: [] }) ?? '', /at least one/);
});

test('a floor of a crop is a field: tilled earth sown with it, one block of water in the middle', () => {
    const cells = shapeCells({ kind: 'floor', width: 5, length: 5 }, { origin: { x: 0, y: 64, z: 0 }, facing: 'south' }, 'wheat', true);
    const count = (block: string) => cells.filter(cell => cell.block === block).length;
    assert.deepEqual([count('farmland'), count('water'), count('wheat')], [24, 1, 24]);
    assert.deepEqual(cells.find(cell => cell.block === 'water'), { x: 0, y: 63, z: 3, block: 'water' });
});

test('a hollow box tall enough to stand in has a doorway facing the builder', () => {
    const cells = shapeCells({ kind: 'box', width: 5, length: 5, height: 4, hollow: true }, { origin: { x: 0, y: 64, z: 0 }, facing: 'south' }, 'cobblestone', false);
    assert.deepEqual(keys(cells.filter(cell => cell.block === 'air')), ['0,65,1', '0,66,1']);
});

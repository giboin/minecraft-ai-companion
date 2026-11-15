import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellKey, fillColumns, roomCells, roomProblem, torchSpots } from './room.ts';

const origin = { x: 100, y: 64, z: 200 };
const key = (p: { x: number; y: number; z: number }) => `${p.x},${p.y},${p.z}`;

test('a room at feet level starts right in front of the bot', () => {
    const { stairs, room } = roomCells({ width: 3, length: 2, height: 2, depth: 0 }, { origin, facing: 'east' });
    assert.equal(stairs.length, 0);
    assert.equal(room.length, 3 * 2 * 2);
    const xs = new Set(room.map(p => p.x));
    const zs = new Set(room.map(p => p.z));
    const ys = new Set(room.map(p => p.y));
    assert.deepEqual([...xs].sort(), [101, 102]);
    assert.deepEqual([...zs].sort(), [199, 200, 201]);
    assert.deepEqual([...ys].sort(), [64, 65]);
});

test('the staircase goes one forward and one down per block of depth, with headroom', () => {
    const { stairs, room } = roomCells({ width: 5, length: 10, height: 3, depth: 10 }, { origin, facing: 'north' });
    assert.equal(stairs.length, 40);
    assert.deepEqual(stairs.slice(0, 4), [
        { x: 100, y: 66, z: 199 },
        { x: 100, y: 65, z: 199 },
        { x: 100, y: 64, z: 199 },
        { x: 100, y: 63, z: 199 },
    ]);
    assert.deepEqual(stairs.at(-1), { x: 100, y: 54, z: 190 });
    assert.equal(room.length, 5 * 10 * 3);
    assert.ok(room.every(p => p.y >= 54 && p.y <= 56 && p.z <= 189 && p.z >= 180 && p.x >= 98 && p.x <= 102));
    // Nothing is dug twice, and never the block under the starting point.
    const all = [...stairs, ...room].map(key);
    assert.equal(new Set(all).size, all.length);
    assert.ok(!all.includes(key({ x: 100, y: 63, z: 200 })));
});

test('the staircase leaves three blocks of passage along its slope', () => {
    const { stairs } = roomCells({ width: 1, length: 1, height: 2, depth: 4 }, { origin, facing: 'east' });
    const open = new Set(stairs.map(key));
    // Standing on step n and stepping to step n+1 or back: the three blocks above both floors are open.
    for (let step = 1; step < 4; step++) {
        const upperFloor = origin.y - step;
        for (const x of [origin.x + step, origin.x + step + 1]) {
            for (let y = upperFloor; y < upperFloor + 3; y++) assert.ok(open.has(key({ x, y, z: origin.z })), `${x},${y}`);
        }
    }
});

test('each column is dug from the ceiling down', () => {
    const { room } = roomCells({ width: 1, length: 1, height: 3, depth: 0 }, { origin, facing: 'south' });
    assert.deepEqual(room.map(p => p.y), [66, 65, 64]);
});

test('limits', () => {
    assert.equal(roomProblem({ width: 10, length: 5, height: 3, depth: 10 }), null);
    assert.match(roomProblem({ width: 40, length: 5, height: 3, depth: 10 }) ?? '', /width/);
    assert.match(roomProblem({ width: 4, length: 5, height: 9, depth: 10 }) ?? '', /height/);
    assert.match(roomProblem({ width: 4, length: 5, height: 3, depth: 200 }) ?? '', /depth/);
});

test('torches: one in a small room, a grid in a large one, some in long stairs', () => {
    const site = { origin, facing: 'north' as const };
    assert.equal(torchSpots({ width: 3, length: 3, height: 2, depth: 2 }, site).length, 1);
    const large = torchSpots({ width: 14, length: 14, height: 3, depth: 13 }, site);
    // Two in the 13 steps, then a 2 by 2 grid: spots at 2 and 8 cover 14 blocks.
    assert.equal(large.length, 2 + 2 * 2);
    // All on a floor block that is part of the dig.
    const { stairs, room } = roomCells({ width: 14, length: 14, height: 3, depth: 13 }, site);
    const cells = new Set([...stairs, ...room].map(cellKey));
    assert.ok(large.every(spot => cells.has(cellKey(spot))));
});

test('filling never stands on a block already filled, nor inside the column being filled', () => {
    const spec = { width: 5, length: 4, height: 3, depth: 3 };
    const site = { origin, facing: 'east' as const };
    const { stairs, room } = roomCells(spec, site);
    const columns = fillColumns(spec, site, [...stairs, ...room]);
    assert.equal(columns.reduce((sum, column) => sum + column.cells.length, 0), stairs.length + room.length);
    const filled = new Set<string>();
    for (const column of columns) {
        const own = new Set(column.cells.map(cellKey));
        for (const dy of [0, 1]) {
            const body = cellKey({ ...column.stand, y: column.stand.y + dy });
            assert.ok(!filled.has(body), `standing in a filled block at ${body}`);
            assert.ok(!own.has(body), `standing in the column being filled at ${body}`);
        }
        // Within reach: at most three blocks away horizontally.
        const floor = column.cells[0]!;
        assert.ok(Math.hypot(floor.x - column.stand.x, floor.z - column.stand.z) <= 3);
        assert.deepEqual(column.cells.map(cell => cell.y), [...column.cells.map(cell => cell.y)].sort((a, b) => a - b));
        for (const cell of column.cells) filled.add(cellKey(cell));
    }
});

test('only blocks that were dug are put back', () => {
    const spec = { width: 1, length: 1, height: 2, depth: 2 };
    const site = { origin, facing: 'south' as const };
    const { stairs, room } = roomCells(spec, site);
    // The top of the first step was open air before the digging.
    const dug = [...stairs, ...room].filter(cell => cell.y <= origin.y);
    const cells = fillColumns(spec, site, dug).flatMap(column => column.cells);
    assert.equal(cells.length, dug.length);
    assert.ok(cells.every(cell => cell.y <= origin.y));
});

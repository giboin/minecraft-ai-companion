import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import nbt from 'prismarine-nbt';
import { data } from '../fake_game.ts';
import { shapeCells, stateToWorld } from '../shapes.ts';
import { validateTurn } from '../validate.ts';
import { FakeGame } from '../fake_game.ts';
import { checkPattern } from './check.ts';
import { importFile, importSchematic } from './import.ts';
import { type Grid, readSchematic } from './schematic.ts';
import { layOut } from './structure.ts';

// A small structure written the three ways a file may hold it: every state used, a palette of 20 so that a
// .litematic cell of 5 bits runs over from one long into the next.
const W = 5;
const H = 4;
const L = 6;
const STATES = [
    'minecraft:air',
    'minecraft:stone',
    'minecraft:oak_planks',
    'minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]',
    'minecraft:oak_stairs[facing=east,half=top,shape=straight,waterlogged=false]',
    'minecraft:oak_slab[type=top,waterlogged=false]',
    'minecraft:oak_slab[type=double,waterlogged=false]',
    'minecraft:oak_door[facing=south,half=lower,hinge=left,open=false,powered=false]',
    'minecraft:oak_door[facing=south,half=upper,hinge=left,open=false,powered=false]',
    'minecraft:red_bed[facing=east,occupied=false,part=foot]',
    'minecraft:red_bed[facing=east,occupied=false,part=head]',
    'minecraft:chest[facing=west,type=single,waterlogged=false]',
    'minecraft:oak_sign[rotation=4,waterlogged=false]',
    'minecraft:wall_torch[facing=north]',
    'minecraft:oak_log[axis=x]',
    'minecraft:gravel',
    'minecraft:torch',
    'minecraft:glass_pane[east=true,north=false,south=false,waterlogged=false,west=true]',
    'minecraft:ladder[facing=south,waterlogged=false]',
    'minecraft:lantern[hanging=true,waterlogged=false]',
];
const GRID = Uint32Array.from({ length: W * H * L }, (_, i) => i % STATES.length);
const at = (x: number, y: number, z: number) => (y * L + z) * W + x;

const int = (value: number) => ({ type: 'int', value }) as const;
const short = (value: number) => ({ type: 'short', value }) as const;
const str = (value: string) => ({ type: 'string', value }) as const;
const varints = (values: Uint32Array) => {
    const bytes: number[] = [];
    for (let value of values) {
        while (value & ~0x7f) {
            bytes.push((((value & 0x7f) | 0x80) << 24) >> 24);
            value >>>= 7;
        }
        bytes.push((value << 24) >> 24);
    }
    return bytes;
};
const palette = () => ({ type: 'compound', value: Object.fromEntries(STATES.map((state, index) => [state, int(index)])) }) as const;
const write = (root: unknown) => gzipSync(nbt.writeUncompressed(root as nbt.NBT));

function sponge(version: 2 | 3): Buffer {
    const fields = { Version: int(version), DataVersion: int(4786), Width: short(W), Height: short(H), Length: short(L) };
    if (version === 2) return write(nbt.comp({ ...fields, PaletteMax: int(STATES.length), Palette: palette(), BlockData: { type: 'byteArray', value: varints(GRID) } } as never, 'Schematic'));
    return write(nbt.comp({ Schematic: nbt.comp({ ...fields, Blocks: nbt.comp({ Palette: palette(), Data: { type: 'byteArray', value: varints(GRID) } } as never) } as never) } as never, ''));
}

function pack(values: readonly number[], size: number): [number, number][] {
    const bits = Math.max(2, Math.ceil(Math.log2(size)));
    const words = new Array<bigint>(Math.ceil((values.length * bits) / 64)).fill(0n);
    values.forEach((value, n) => {
        const start = n * bits;
        const word = Math.floor(start / 64);
        const offset = BigInt(start % 64);
        words[word] = BigInt.asUintN(64, words[word]! | (BigInt(value) << offset));
        if (Number(offset) + bits > 64) words[word + 1] = BigInt.asUintN(64, words[word + 1]! | (BigInt(value) >> (64n - offset)));
    });
    return words.map(word => [Number(BigInt.asIntN(32, word >> 32n)), Number(BigInt.asIntN(32, word & 0xffffffffn))]);
}

/** Two regions along x, the second written backwards: a negative size on every axis, its position at its far corner. */
function litematic(): Buffer {
    const region = (x0: number, x1: number, backwards: boolean) => {
        const width = x1 - x0 + 1;
        const values: number[] = [];
        for (let y = 0; y < H; y++) for (let z = 0; z < L; z++) for (let x = 0; x < width; x++) values.push(GRID[at(x0 + x, y, z)]!);
        const xyz = (p: { x: number; y: number; z: number }) => nbt.comp({ x: int(p.x), y: int(p.y), z: int(p.z) } as never);
        return nbt.comp({
            Position: xyz(backwards ? { x: x1, y: H - 1, z: L - 1 } : { x: x0, y: 0, z: 0 }),
            Size: xyz(backwards ? { x: -width, y: -H, z: -L } : { x: width, y: H, z: L }),
            BlockStatePalette: {
                type: 'list',
                value: {
                    type: 'compound',
                    value: STATES.map(state => {
                        const open = state.indexOf('[');
                        const name = { Name: str(open < 0 ? state : state.slice(0, open)) };
                        if (open < 0) return name;
                        return { ...name, Properties: nbt.comp(Object.fromEntries(state.slice(open + 1, -1).split(',').map(pair => pair.split('=')).map(([key, value]) => [key, str(value!)])) as never) };
                    }),
                },
            },
            BlockStates: { type: 'longArray', value: pack(values, STATES.length) },
        } as never);
    };
    return write(nbt.comp({ MinecraftDataVersion: int(4786), Version: int(7), Metadata: nbt.comp({ Name: str('test') } as never), Regions: nbt.comp({ left: region(0, 2, false), right: region(3, 4, true) } as never) } as never, ''));
}

const written = (grid: Grid, index: number) => {
    const state = grid.palette[grid.cells[index]!]!;
    const properties = Object.entries(state.properties);
    return `minecraft:${state.name}${properties.length > 0 ? `[${properties.map(([key, value]) => `${key}=${value}`).join(',')}]` : ''}`;
};

test('a Sponge .schem of version 2 or 3 and a .litematic of two regions, one backwards, are read cell for cell', async () => {
    for (const [format, file] of [
        ['sponge2', sponge(2)],
        ['sponge3', sponge(3)],
        ['litematic', litematic()],
    ] as const) {
        const grid = await readSchematic(file);
        assert.equal(grid.format, format);
        assert.deepEqual(grid.size, [W, H, L]);
        const wrong = [...GRID.keys()].filter(index => written(grid, index) !== STATES[GRID[index]!]);
        assert.deepEqual(wrong, [], `${format}: cells read wrong`);
    }
    await assert.rejects(readSchematic(write(nbt.comp({ Width: short(2) } as never, 'x'))), /not a schematic/);
});

test('a state written as if forward were north is turned with the frame', () => {
    const east = { origin: { x: 0, y: 0, z: 0 }, facing: 'east' } as const;
    assert.deepEqual(stateToWorld(east, { facing: 'north', half: 'top' }), { facing: 'east', half: 'top' });
    assert.deepEqual(stateToWorld(east, { facing: 'up', axis: 'x' }), { facing: 'up', axis: 'z' });
    // A sign's sixteen turns: 0 is south, 4 west; a quarter turn clockwise is four of them.
    assert.deepEqual(stateToWorld(east, { rotation: '14' }), { rotation: '2' });
    assert.deepEqual(stateToWorld({ ...east, facing: 'north' }, { facing: 'west', axis: 'x' }), { facing: 'west', axis: 'x' });
});

test('a schematic becomes a pattern: states kept, other halves left out, the wood and the colour made parameters', async () => {
    const grid = await readSchematic(sponge(3));
    const imported = importSchematic(grid, 'cabin', data, 'cabin.schem');
    assert.ok(!('error' in imported), 'error' in imported ? imported.error : '');
    const { pattern } = imported;
    assert.deepEqual(checkPattern(pattern, { data }), []);
    // A door's upper half and a bed's head come with the first half; the fence-like arms of a pane follow from its neighbours.
    assert.ok(Object.keys(imported.leftOut).some(why => why.startsWith('oak_door')));
    assert.ok(Object.keys(imported.leftOut).some(why => why.startsWith('red_bed')));
    assert.equal(pattern.params?.wood?.default, 'oak');
    assert.equal(pattern.params?.color?.default, 'red');
    const boxes = Object.values(pattern.structures ?? {}).flatMap(structure => structure.boxes ?? []);
    assert.ok(boxes.some(box => box.block === '{wood}_stairs' && box.state?.half === 'top' && box.state.facing === 'east'));
    assert.ok(boxes.some(box => box.block === 'glass_pane' && box.state === undefined));
    assert.ok(boxes.some(box => box.block === 'wall_torch' && box.state?.facing === 'north'));

    // In spruce: the stairs are spruce, still upside down; the north of the file is forward, turned with the frame.
    const laid = layOut(pattern.structures ?? {}, { wood: 'spruce', color: 'red' });
    assert.deepEqual(laid.problems, []);
    const stairs = Object.values(laid.structures).flat().filter(cell => cell.block === 'spruce_stairs' && cell.state?.half === 'top');
    assert.equal(stairs.length, GRID.filter(index => index === 4).length);
    const turn = { queue: 'replace', tasks: [{ type: 'do', pattern: 'cabin', args: { wood: 'spruce' }, at: null, direction: 'west', site: null, terrain: null }], stance: 'keep', remember: [], reply: '' } as const;
    const validation = validateTurn(turn as never, { data, world: new FakeGame(), player: 'louis', knownPlaces: [], hasRoom: false, patterns: new Map([['cabin', pattern]]) });
    assert.ok(validation.ok, validation.ok ? '' : validation.errors.join('\n'));
    const build = validation.tasks.find(task => task.type === 'build');
    assert.ok(build?.type === 'build' && build.shape.kind === 'boxes');
    const cells = shapeCells(build.shape, { origin: { x: 0, y: 64, z: 0 }, facing: 'west' }, 'air', false);
    const upside = cells.find(cell => cell.block === 'spruce_stairs' && cell.state?.half === 'top');
    assert.equal(upside?.state?.facing, 'north', 'east of a file built facing west is north');
    assert.ok(cells.some(cell => cell.block === 'wall_torch' && cell.state?.facing === 'west'));
});

test('an import that cannot be one says why', async () => {
    const library = new Map();
    const bad = await importFile(Buffer.from('nothing'), { name: 'x', source: 'x', data, library });
    assert.ok('error' in bad);
    const named = await importFile(sponge(2), { name: 'Small House', source: 'x', data, library });
    assert.ok('error' in named && /no pattern name/.test(named.error));
    const empty: Grid = { format: 'sponge2', dataVersion: 4786, size: [1, 1, 1], palette: [{ name: 'air', properties: {} }], cells: new Uint32Array(1) };
    const nothing = importSchematic(empty, 'x', data, 'x');
    assert.ok('error' in nothing && /no block/.test(nothing.error));
});

test('a layer bigger than one build is cut across its rows, and the parts go bottom up', () => {
    // 30 by 30 of stone, two layers: 900 cells a layer, over what one build takes.
    const size = [30, 2, 30] as const;
    const grid: Grid = { format: 'sponge2', dataVersion: 4786, size, palette: [{ name: 'air', properties: {} }, { name: 'stone', properties: {} }], cells: new Uint32Array(30 * 2 * 30).fill(1) };
    const imported = importSchematic(grid, 'slab', data, 'slab.schem');
    assert.ok(!('error' in imported));
    const parts = Object.values(imported.pattern.structures ?? {});
    assert.equal(parts.length, 4);
    const layOf = (index: number) => new Set(parts[index]!.boxes!.map(box => box.from[1]));
    assert.deepEqual([0, 1, 2, 3].map(index => [...layOf(index)]), [[0], [0], [1], [1]]);
    // Rows of one layer join into one box per part.
    assert.equal(parts[0]!.boxes!.length, 1);
});

test('a machine keeps the delays, modes and switches a click sets, and what powers it comes last, in a part of its own', () => {
    // 30 by 30 of stone, two layers, then a repeater on a delay of 3, a comparator subtracting, a lever thrown and a block of redstone.
    const size = [30, 3, 30] as const;
    const palette: Grid['palette'] = [
        { name: 'air', properties: {} },
        { name: 'stone', properties: {} },
        { name: 'repeater', properties: { facing: 'north', delay: '3', locked: 'false', powered: 'false' } },
        { name: 'comparator', properties: { facing: 'east', mode: 'subtract', powered: 'false' } },
        { name: 'lever', properties: { face: 'floor', facing: 'north', powered: 'true' } },
        { name: 'redstone_block', properties: {} },
    ];
    const cells = new Uint32Array(30 * 3 * 30).fill(1);
    cells.fill(0, 2 * 900);
    cells.set([2, 3, 4, 5], 2 * 900);
    const imported = importSchematic({ format: 'sponge2', dataVersion: 4786, size, palette, cells }, 'machine', data, 'machine.schem');
    assert.ok(!('error' in imported), 'error' in imported ? imported.error : '');
    assert.deepEqual(imported.statesDropped, {});
    assert.deepEqual(checkPattern(imported.pattern, { data }), []);
    const parts = Object.values(imported.pattern.structures ?? {});
    const boxes = parts.flatMap(part => part.boxes ?? []);
    assert.equal(boxes.find(box => box.block === 'repeater')?.state?.delay, '3');
    assert.equal(boxes.find(box => box.block === 'comparator')?.state?.mode, 'subtract');
    assert.deepEqual(parts.at(-1)!.boxes!.map(box => box.block).sort(), ['lever', 'redstone_block']);
    assert.equal(parts.at(-1)!.boxes!.find(box => box.block === 'lever')?.state?.powered, 'true');
});

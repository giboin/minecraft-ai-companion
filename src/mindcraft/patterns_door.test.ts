import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import nbt from 'prismarine-nbt';
import { checkPatternFor, deletePattern, importSchematic, layoutStructure, listCheckedPatterns, listPatterns, patternNames, patternSchema, readPattern, writePattern } from './patterns_door.ts';

/** A Sponge .schem of version 2: a column of two oak planks with oak stairs upside down on top. */
function column(): string {
    const int = (value: number) => ({ type: 'int', value });
    const short = (value: number) => ({ type: 'short', value });
    const palette = { type: 'compound', value: { 'minecraft:oak_planks': int(0), 'minecraft:oak_stairs[facing=north,half=top,shape=straight,waterlogged=false]': int(1) } };
    const root = nbt.comp({ Version: int(2), DataVersion: int(4786), Width: short(1), Height: short(3), Length: short(1), Palette: palette, BlockData: { type: 'byteArray', value: [0, 0, 1] } } as never, 'Schematic');
    return gzipSync(nbt.writeUncompressed(root as nbt.NBT)).toString('base64');
}

test('a client imports a schematic for one bot or for all, sees whose each pattern is, and takes one away', async () => {
    const home = process.cwd();
    const root = mkdtempSync(join(tmpdir(), 'patterns-door-'));
    process.chdir(root);
    try {
        const request = { data: column(), file_name: 'column.schem', name: 'column', minecraft_version: '1.21.1' };
        const mine = await importSchematic({ ...request, bot: 'andy' });
        assert.ok(mine.success, mine.success ? '' : mine.error);
        assert.equal(mine.cells, 3);
        assert.equal((mine.pattern.params.wood as { default: string }).default, 'oak');
        assert.match(mine.pattern.doc, /^Built from column\.schem/);
        const shared = await importSchematic({ ...request, name: 'tower', doc: 'A small tower. Only when a tower is asked for.', bot: null });
        assert.ok(shared.success);
        assert.equal(shared.pattern.doc, 'A small tower. Only when a tower is asked for.', 'the player\'s words, for the model to choose it by');
        const atOnce = listPatterns(['andy', 'bob'], '1.21.1');
        assert.ok(atOnce.length > 0 && atOnce.every(entry => entry.problems === null), 'the list comes before its check');
        const listed = (await listCheckedPatterns(['andy', 'bob'], '1.21.1')).filter(entry => entry.owner === 'bot' || entry.owner === 'shared');
        assert.deepEqual(listed.map(entry => [entry.name, entry.owner, entry.bot]), [['tower', 'shared', null], ['column', 'bot', 'andy']]);
        assert.ok((await listCheckedPatterns([], '1.21.1')).some(entry => entry.owner === 'library' && entry.name === 'pen'));
        assert.ok(listPatterns(['andy', 'bob'], '1.21.1').every(entry => entry.problems !== null), 'checked once its check is over');

        const broken = await importSchematic({ ...request, data: Buffer.from('nope').toString('base64'), bot: null });
        assert.equal(broken.success, false);
        assert.equal((await importSchematic({ ...request, bot: '../x' })).success, false);

        assert.deepEqual(deletePattern('column', 'andy'), { success: true, error: null });
        assert.equal(deletePattern('column', 'andy').success, false);
        assert.equal(deletePattern('pen', null).success, false, 'a shipped pattern is not the player\'s to delete');
    } finally {
        process.chdir(home);
        rmSync(root, { recursive: true, force: true });
    }
});

test('an editor reads a pattern whole, has it checked, and writes it for one bot or all only when it holds', async () => {
    const home = process.cwd();
    const root = mkdtempSync(join(tmpdir(), 'patterns-editor-'));
    process.chdir(root);
    try {
        const shipped = readPattern('prepare_nether', 'default', null);
        assert.ok(shipped.success);
        const mine = { ...(shipped.pattern as object), doc: 'Get ready for the nether, without a bow.' };
        assert.deepEqual(checkPatternFor(mine, null, '1.21.1'), []);
        assert.deepEqual(writePattern(mine, null, '1.21.1'), { success: true, error: null, updated: [] });
        const listed = (await listCheckedPatterns([], '1.21.1')).filter(entry => entry.name === 'prepare_nether');
        assert.deepEqual(listed.map(entry => entry.owner), ['default', 'shared'], 'the player\'s own over the shipped one');
        assert.ok(listed[1]!.steps.length > 0);
        assert.equal(listed[1]!.example, 'get ready for the nether');

        const wrong = { ...mine, steps: [{ type: 'obtain', item: 'golden_boot', count: 1 }] };
        const refused = writePattern(wrong, 'andy', '1.21.1');
        assert.equal(refused.success, false);
        assert.ok(!refused.success && refused.problems.some(problem => problem.path.startsWith('/steps/0')), JSON.stringify(refused));
        assert.equal(readPattern('prepare_nether', 'bot', 'andy').success, false, 'nothing written that does not hold');

        // A file written by hand that does not hold is listed with what is wrong with it.
        mkdirSync(join('bots', 'andy', 'patterns'), { recursive: true });
        writeFileSync(join('bots', 'andy', 'patterns', 'hut.json'), JSON.stringify({ ...wrong, name: 'hut' }));
        const hut = (await listCheckedPatterns(['andy'], '1.21.1')).find(entry => entry.name === 'hut');
        assert.ok(hut && (hut.problems?.length ?? 0) > 0);
        assert.equal((await listCheckedPatterns([], '1.21.1')).find(entry => entry.name === 'pen')?.problems?.length, 0);

        assert.equal(writePattern(mine, '../x', '1.21.1').success, false);
        const schema = patternSchema() as { pattern: { type: string }; steps: { properties: { type: { const: string } } }[] };
        assert.equal(schema.pattern.type, 'object');
        const kinds = schema.steps.map(step => step.properties.type.const);
        assert.ok(kinds.includes('obtain') && kinds.includes('structure') && !kinds.includes('take'), kinds.join());
    } finally {
        process.chdir(home);
        rmSync(root, { recursive: true, force: true });
    }
});

test('the names an editor offers are the items of the version and the words for several, with the fields that take one', () => {
    const names = patternNames('1.21.1') as { items: { name: string; block: boolean }[]; many: { name: string; items: string[] }[]; fields: Record<string, string> };
    assert.ok(names.items.some(item => item.name === 'oak_planks' && item.block));
    assert.ok(names.many.find(entry => entry.name === 'bed')?.items.includes('red_bed'));
    assert.ok(names.many.find(entry => entry.name === 'meals')?.items.includes('bread'));
    assert.equal(names.fields.block, 'block');
});

test('a structure is laid out cell by cell for an editor, with the box that put each cell and the preview parameters', () => {
    const pen = JSON.parse(readFileSync('src/companion/patterns/library/pen.json', 'utf8'));
    const layout = layoutStructure(pen, 'pen', { width: 3, length: 4 });
    assert.ok(layout.success);
    if (!layout.success) return;
    assert.deepEqual(layout.args, { width: 3, length: 4 });
    // A ring of fences 3 by 4, its inside dug out (air, the second box), the gate in the middle of the near side.
    assert.equal(layout.cells.filter(cell => cell.block === 'fence').length, 3 * 4 - 2 - 1);
    assert.deepEqual(layout.cells.find(cell => cell.x === 1 && cell.z === 0), { x: 1, y: 0, z: 0, block: 'fence_gate', facing: 'forward', state: null, box: 2 });
    assert.deepEqual(layout.marks.gate, [1, 0, 0]);
    assert.equal(layoutStructure(pen, 'barn', null).success, false);
    // A value the parameter cannot take is refused on that value; one the bot will not build is drawn, and said where.
    const wrong = layoutStructure(pen, 'pen', { width: 64, length: 4 });
    assert.deepEqual(wrong.problems, [{ path: '/args/width', code: 'out_of_range', parameter: 'width', value: 64, min: 3, max: 15, message: '"width" of "pen" goes from 3 to 15, not 64.' }]);
    const wide = layoutStructure({ ...pen, params: { ...pen.params, width: { ...pen.params.width, max: 64 } } }, 'pen', { width: 64, length: 15 });
    assert.ok(wide.success);
    assert.deepEqual(wide.problems, [{ path: '/structures/pen', code: 'too_big', structure: 'pen', limit: 'cells', max: 600, with: { width: 64, length: 15 }, message: 'has 960 cells: the bot takes on 600 at most with {"width":64,"length":15}' }]);
});

test('a pattern renamed takes its callers along, but not those of a bot whose own pattern has the old name', () => {
    const home = process.cwd();
    const root = mkdtempSync(join(tmpdir(), 'patterns-rename-'));
    process.chdir(root);
    const write = (folder: string, file: string, pattern: object) => {
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, file), JSON.stringify(pattern));
    };
    const read = (folder: string, file: string) => JSON.parse(readFileSync(join(folder, file), 'utf8')) as { steps: { pattern?: string }[] };
    const shared = join('bots', '_patterns');
    const andy = join('bots', 'andy', 'patterns');
    const bob = join('bots', 'bob', 'patterns');
    try {
        const farm = { format: 1, name: 'farm', doc: 'A farm.', steps: [{ type: 'obtain', item: 'wheat_seeds', count: 1 }] };
        const caller = (name: string) => ({ format: 1, name, doc: 'A base.', steps: [{ type: 'do', pattern: 'farm' }] });
        write(shared, 'farm.json', farm);
        write(shared, 'old.json', caller('base'));
        write(andy, 'farm.json', farm);
        write(andy, 'base.json', caller('base'));
        write(bob, 'base.json', caller('base'));

        const clash = writePattern({ ...farm, name: 'base' }, null, '1.21.1', 'farm');
        assert.ok(!clash.success && clash.problems.some(problem => problem.path === '/name'), 'a name taken is told at the name');

        const done = writePattern({ ...farm, name: 'farm2' }, null, '1.21.1', 'farm');
        assert.ok(done.success, JSON.stringify(done));
        assert.equal(read(shared, 'base.json').steps[0]!.pattern, 'farm2');
        assert.throws(() => readFileSync(join(shared, 'old.json')), 'the caller kept under another file name is written once');
        assert.equal(read(bob, 'base.json').steps[0]!.pattern, 'farm2');
        assert.equal(read(andy, 'base.json').steps[0]!.pattern, 'farm', 'andy calls its own farm');
    } finally {
        process.chdir(home);
        rmSync(root, { recursive: true, force: true });
    }
});

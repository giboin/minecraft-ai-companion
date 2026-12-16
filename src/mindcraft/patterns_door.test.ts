import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import nbt from 'prismarine-nbt';
import { deletePattern, importSchematic, listPatterns } from './patterns_door.ts';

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
        const shared = await importSchematic({ ...request, name: 'tower', bot: null });
        assert.ok(shared.success);
        const listed = listPatterns(['andy', 'bob']).filter(entry => entry.owner === 'bot' || entry.owner === 'shared');
        assert.deepEqual(listed.map(entry => [entry.name, entry.owner, entry.bot]), [['tower', 'shared', null], ['column', 'bot', 'andy']]);
        assert.ok(listPatterns([]).some(entry => entry.owner === 'library' && entry.name === 'pen'));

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

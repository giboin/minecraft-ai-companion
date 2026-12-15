// What the bot has seen of the world: the blocks worth coming back to, noted as their chunks load, the ground a search
// went over, and all of it read back after a restart.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import type { CompanionBot } from './shared.ts';
import { forgetNotable, keepSightings, lastSeen, lookedOver, noteColumn, noteLookedOver, remember, rememberedNear } from './sightings.ts';

const data = minecraftData('1.21.6');
const state = (name: string) => data.blocksByName[name]!.defaultState!;

/** A bot over a world of columns of stone, sixteen high from y 0, with a few blocks set apart. */
function standIn(blocks: Record<string, string> = {}) {
    const bot = new EventEmitter() as EventEmitter & Record<string, unknown>;
    const cells = new Map(Object.entries(blocks));
    Object.assign(bot, {
        registry: data,
        game: { dimension: 'overworld', minY: 0 },
        entity: { position: new Vec3(0, 1, 0) },
        set: (at: string, name: string) => cells.set(at, name),
        world: {
            getColumn: (cx: number, cz: number) => {
                const at = (index: number) => `${cx * 16 + (index & 15)},${index >> 8},${cz * 16 + ((index >> 4) & 15)}`;
                const names = new Set(['stone', ...[...cells].filter(([key]) => { const [x, , z] = key.split(',').map(Number); return x! >> 4 === cx && z! >> 4 === cz; }).map(([, name]) => name)]);
                return { sections: [{ palette: [...names].map(state), data: { get: (index: number) => state(cells.get(at(index)) ?? 'stone') } }] };
            },
        },
    });
    return bot as unknown as CompanionBot & { set(at: string, name: string): void };
}

test('a block of note is kept as its chunk loads, and forgotten when the chunk loads without it', () => {
    const bot = standIn({ '20,5,3': 'anvil', '21,5,3': 'anvil', '40,2,40': 'red_bed' });
    noteColumn(bot, 1, 0);
    noteColumn(bot, 2, 2);
    assert.deepEqual(rememberedNear(bot, ['anvil'], 100), { kind: 'anvil', at: { x: 20, y: 5, z: 3 } }, 'one anvil for two blocks side by side');
    assert.equal(rememberedNear(bot, ['red_bed'], 100)?.kind, 'red_bed');
    assert.equal(rememberedNear(bot, ['anvil'], 10), null, 'too far');
    bot.set('20,5,3', 'stone');
    bot.set('21,5,3', 'stone');
    noteColumn(bot, 1, 0);
    assert.equal(rememberedNear(bot, ['anvil'], 100), null);
    forgetNotable(bot, 'red_bed', { x: 40, y: 2, z: 40 });
    assert.equal(rememberedNear(bot, ['red_bed'], 100), null);
});

test('the ground a search went over is skipped by the same search, not by another', () => {
    const bot = standIn();
    noteLookedOver(bot, ['sand', 'clay']);
    assert.ok(lookedOver(bot, ['clay', 'sand'], { x: 20, z: -20 }, false));
    assert.ok(!lookedOver(bot, ['clay', 'sand'], { x: 200, z: 0 }, false), 'out of the reach of the eyes');
    assert.ok(!lookedOver(bot, ['gravel'], { x: 20, z: -20 }, false), 'gravel was not looked for');
});

test('what was seen is read back after a restart', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sightings-')), 'seen.json');
    const before = standIn({ '3,1,3': 'enchanting_table' });
    keepSightings(before, path);
    before.emit('chunkColumnLoad', new Vec3(0, 0, 0));
    remember(before, 'water:source', { x: 7, y: 62, z: -4 });
    noteLookedOver(before, ['clay']);
    // Written a few seconds later: a walk loads many chunks a second.
    await new Promise(resolve => setTimeout(resolve, 5_200));
    assert.ok(readFileSync(path, 'utf8').includes('enchanting_table'));
    const after = standIn();
    keepSightings(after, path);
    assert.equal(rememberedNear(after, ['enchanting_table'], 50)?.kind, 'enchanting_table');
    assert.deepEqual(lastSeen(after, 'water:source'), { x: 7, y: 62, z: -4 });
    assert.ok(lookedOver(after, ['clay'], { x: 0, z: 0 }, false));
    // In another world, none of it.
    (after.game as { dimension: string }).dimension = 'the_nether';
    assert.equal(lastSeen(after, 'water:source'), undefined);
});

test('with too many of a kind, the one furthest from the last seen is forgotten', () => {
    const anvils: Record<string, string> = {};
    for (let i = 1; i <= 65; i++) anvils[`${i * 16},1,0`] = 'anvil';
    const bot = standIn(anvils);
    // From the far end back towards the start: the anvil at x 1040 is then the furthest from the last one noted.
    for (let i = 65; i >= 1; i--) noteColumn(bot, i, 0);
    (bot.entity as { position: Vec3 }).position = new Vec3(1040, 1, 0);
    assert.deepEqual(rememberedNear(bot, ['anvil'], 10_000)?.at, { x: 1024, y: 1, z: 0 });
});

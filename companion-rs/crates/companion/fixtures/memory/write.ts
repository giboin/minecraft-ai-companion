// Writes `written_by_typescript.json`: a `companion.json` as the `Memory` of TypeScript writes it,
// every store filled, for the tests of `memory.rs` to read, write back and write again by the same
// calls. Run from the root of the repository: `node companion-rs/crates/companion/fixtures/memory/write.ts`.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Memory } from '../../../../../src/companion/memory.ts';
import type { ExecutorState, Position } from '../../../../../src/companion/types.ts';

// Each reading of the clock is a second later than the one before: the test in Rust is given the same clock.
let time = 1_700_000_000_000;
const RealDate = Date;
globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) {
        if (args.length === 0) super((time += 1000));
        else super(...(args as [number]));
    }
} as DateConstructor;

const at = (x: number, z: number, y = 64): Position => ({ x, y, z });
const plains = { dimension: 'overworld', biome: 'plains' };
const chest = { x: 3, y: 64, z: 4 };

const path = join(mkdtempSync(join(tmpdir(), 'memory-fixture-')), 'companion.json');
const memory = new Memory(path);
assert.equal(memory.addFacts('louis', ['likes bread', ' Likes   bread! ', 'parle français: « ça va ? »', ' . ']), false);
memory.addFacts('1234', ['plays at night']);
memory.note('chest', at(5, 5), plains);
memory.note('chest', at(6, 5), plains);
memory.note('bed', at(3, 3), plains);
memory.note('field', at(60, 0), plains, 'wheat');
memory.note('nether_portal', at(0, 0), { dimension: 'the_nether', biome: null }, '');
memory.note('chest', at(300, 0), plains);
memory.note('bed', at(301, 0), plains);
assert.equal(memory.siteToName(at(300, 1), plains)?.key, 'base@chest_5');
memory.set('Camp Nord', at(300, 2), plains);
memory.set('pen.center', at(70, 4), undefined, 'pattern');
memory.log('obtain 4 oak_log: done');
memory.log('build: blocked (missing_blocks)');
memory.save({ room: { width: 5, length: 7, height: 3, depth: 6 }, site: { origin: at(0, 0), facing: 'west' }, dug: [{ x: 1, y: 60, z: 0 }, { x: 1, y: 61, z: 0 }] });
memory.saveOwnBlocks(['3,64,4', '6,64,5']);
memory.placed('barrel', { x: 6, y: 64, z: 5 }, 'overworld');
memory.opened({ block: 'chest', at: chest, dimension: 'overworld', items: { diamond: 5, bread: 2 } });
memory.opened({ block: 'ender_chest', at: { x: 9, y: 64, z: 9 }, dimension: 'overworld', items: { gold_ingot: 2 } });
memory.placed('chest', { x: 1, y: 70, z: 1 }, 'the_nether');
memory.gone({ x: 1, y: 70, z: 1 }, 'the_nether');
memory.addRule({ item: 'diamond', area: null, allowed: true });
memory.addRule({ item: null, area: { dimension: 'overworld', at: chest, radius: 8 }, allowed: false });
memory.addRule({ item: 'diamond', area: null, allowed: false });
memory.saveDeaths([1_700_000_000_000]);
memory.offerSearch('carrot');
memory.playerSpoke();
memory.offerSearch('slime_ball');
memory.offerSearch('carrot');
memory.saveUnreported([
    { outcome: 'done', task: { type: 'give', items: 'all', count: null, player: 'louis' } },
    { outcome: 'blocked', task: { type: 'obtain', items: ['slime_ball'], count: 1 }, reason: 'scarce', subject: 'slime_ball', detail: '' },
]);
const state: ExecutorState = {
    queue: [
        { type: 'obtain', items: ['oak_log', 'birch_log'], count: 0, trees: 3, felled: 1, stumps: [{ feet: [{ x: 1, y: 64, z: -2 }], sapling: 'oak_sapling' }], purpose: { pattern: 'fell_and_replant', asked: 'coupe trois arbres', by: 'louis', nth: 1, of: 2 } },
        {
            type: 'build',
            shape: { kind: 'boxes', boxes: [{ block: 'oak_fence', from: [0, 0, 1], to: [4, 0, 1] }, { block: 'oak_fence_gate', from: [2, 0, 1], to: [2, 0, 1], facing: 'back' }] },
            block: 'oak_fence',
            where: { kind: 'place', place: 'camp_nord' },
            direction: 'east',
            cells: [{ x: 1, y: 64, z: 2, block: 'oak_fence_gate', facing: 'west' }, { x: 1, y: 63, z: 3, block: 'dirt', accept: ['dirt', 'grass_block'] }],
            marks: [{ place: 'pen.gate', at: [2, 0, 1] }],
            site: { key: 'pen#lp2s3k1c.1', frame: { origin: { x: 1, y: 64, z: 2 }, facing: 'east' }, footprint: { min: [0, 0, 1], max: [4, 1, 5] }, exact: true },
            terrain: 'clear',
            purpose: { pattern: 'pen', part: 'pen' },
        },
        { type: 'script', label: 'gather_eggs, step 1', ensures: { kind: 'creatures', mob: 'chicken', place: 'pen.center', within: 4, count: 2 }, bricks: ['goto @pen.center', 'say bonjour à tous'] },
        { type: 'dig', room: { width: 5, length: 7, height: 3, depth: 6 }, where: { kind: 'block', blocks: ['oak_log'] }, direction: null, site: null },
        { type: 'give', items: 'all', count: null, player: 'louis' },
    ],
    stance: { kind: 'follow', player: 'louis' },
};
memory.saveExecutorState(state);

// Read again by TypeScript, it is what was written: nothing here depends on the process that wrote it.
assert.deepEqual(new Memory(path).executorState(), state);
copyFileSync(path, join(import.meta.dirname, 'written_by_typescript.json'));
console.log('written');

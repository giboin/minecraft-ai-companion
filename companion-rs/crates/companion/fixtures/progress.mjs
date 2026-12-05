// Writes progress.json and progress_words.json: what src/companion/progress.ts says of every kind
// of task, for the Rust port to say the same. From the root of the repository:
//   node companion-rs/crates/companion/fixtures/progress.mjs
import { writeFileSync } from 'node:fs';
import { DEFAULT_LINES, describePurpose, describeReason, describeReport, describeTask, goalOf, Progress } from '../../../../src/companion/progress.ts';

const here = { kind: 'here' };
const build = (shape, block, where = here, extra = {}) => ({ type: 'build', shape, block, where, direction: null, cells: null, ...extra });
const dig = (room, where = here, direction = null) => ({ type: 'dig', room, where, direction, site: null });
const tasks = [
    { type: 'obtain', items: ['iron_sword'], count: 1 },
    { type: 'obtain', items: ['oak_log', 'birch_log'], count: 12 },
    { type: 'obtain', items: ['oak_log', 'birch_log'], count: 12, trees: 1 },
    { type: 'obtain', items: ['oak_log'], count: 12, trees: 3, felled: 1 },
    { type: 'obtain', items: [], count: 2 },
    { type: 'obtain', items: ['wheat'], count: 2, purpose: { pattern: 'ferme_à_blé', part: 'champ_d_été', asked: 'fais-moi une ferme à blé', by: 'louis', nth: 2, of: 3 } },
    { type: 'give', items: ['iron_sword'], count: 1, player: 'louis' },
    { type: 'give', items: 'all', count: null, player: 'Zoé' },
    { type: 'give', items: ['oak_planks', 'birch_planks'], count: null, player: 'louis', purpose: { asked: 'donne-moi des planches' } },
    { type: 'store', items: 'all', count: null, into: null, player: null },
    { type: 'store', items: ['cobblestone'], count: 64, into: 'ender', player: 'louis' },
    { type: 'store', items: ['cobblestone'], count: 64, into: 'player', player: 'louis' },
    { type: 'store', items: ['cobblestone'], count: null, into: 'la_réserve', player: 'louis' },
    { type: 'come', player: 'louis' },
    { type: 'goto', place: 'maison_d_été' },
    { type: 'travel', dimension: 'the_nether' },
    { type: 'mark', place: 'entrée' },
    { type: 'locate', what: 'slime_chunk', go: false, y: null },
    { type: 'locate', what: 'ancient_city', go: true, y: null },
    { type: 'locate', what: 'ancient_city', go: false, y: -40 },
    { type: 'take', items: null, count: null, place: null, player: 'louis' },
    { type: 'take', items: ['bread'], count: 3, place: 'ender', player: 'louis' },
    { type: 'take', items: ['oak_log', 'birch_log'], count: null, place: 'player', player: 'louis' },
    { type: 'take', items: ['bread'], count: null, place: 'cuisine', player: null },
    { type: 'reserve', item: null, place: null, allowed: false, player: 'louis' },
    { type: 'reserve', item: 'diamond', place: 'player', allowed: true, player: 'louis' },
    { type: 'reserve', item: 'diamond', place: 'trésor', allowed: false, player: null },
    { type: 'explore' },
    { type: 'explore', purpose: { pattern: 'paddock', asked: 'a home for my cows', nth: 1, of: 1 } },
    { type: 'breed', mob: 'cow', pairs: 2 },
    { type: 'breed', mob: 'cow', pairs: 1, place: 'pré', goal: { at: { x: 1, y: 64, z: 2 }, count: 4 } },
    { type: 'herd', mob: 'sheep', count: 3, place: 'enclos' },
    { type: 'search', items: ['bamboo'], count: 8 },
    { type: 'search', items: ['oak_sapling', 'birch_sapling'], count: 8 },
    { type: 'recover', at: { x: -12, y: 70, z: 3 } },
    build({ kind: 'single' }, 'torch'),
    build({ kind: 'single' }, 'crafting_table', { kind: 'player', player: 'louis' }),
    build({ kind: 'single' }, null),
    build({ kind: 'wall', width: 5, height: 3 }, 'cobblestone', { kind: 'place', place: 'entrée' }),
    build({ kind: 'floor', width: 5, length: 7 }, 'wheat', { kind: 'room' }),
    build({ kind: 'floor', width: 5, length: 7, dry: true }, 'pumpkin_stem', { kind: 'block', blocks: ['oak_log', 'birch_log'] }),
    build({ kind: 'floor', width: 5, length: 7 }, null),
    build({ kind: 'floor', width: 5, length: 7 }, ''),
    build({ kind: 'pillar', height: 6 }, 'dirt', { kind: 'block', blocks: ['chest'] }),
    build({ kind: 'hole', width: 2, length: 3, depth: 4 }, null),
    build({ kind: 'box', width: 5, length: 5, height: 4, hollow: true }, 'oak_planks'),
    build({ kind: 'frame', width: 4, height: 5 }, 'obsidian'),
    build({ kind: 'frame', width: 4, height: 5 }, null),
    build({ kind: 'boxes', boxes: [{ block: 'stone', from: [0, 0, 0], to: [1, 1, 1] }, { block: 'oak_fence_gate', from: [0, 0, 0], to: [0, 0, 0], facing: 'forward' }] }, null),
    build({ kind: 'boxes', boxes: [] }, null, here, { purpose: { pattern: 'paddock', part: 'pen' } }),
    build({ kind: 'boxes', boxes: [] }, null, here, { purpose: { pattern: 'roofed_well' } }),
    build({ kind: 'boxes', boxes: [] }, null, here, { purpose: { pattern: '', part: 'pen', asked: '' } }),
    build({ kind: 'space', mode: 'light' }, 'torch'),
    build({ kind: 'space', mode: 'light' }, 'torch', here, { cells: [] }),
    build({ kind: 'space', mode: 'fill' }, null),
    build({ kind: 'space', mode: 'fill' }, 'dirt', { kind: 'room' }),
    build({ kind: 'boxes', boxes: [] }, null, here, { terrain: 'level', purpose: { pattern: 'field' } }),
    build({ kind: 'boxes', boxes: [] }, null, here, { terrain: 'clear' }),
    build({ kind: 'wall', width: 5, height: 3 }, 'cobblestone', here, { purpose: { asked: 'un mur', by: 'louis', nth: 0, of: 2 } }),
    { type: 'script', label: 'ramasser un œuf', ensures: { kind: 'has', items: ['egg'], count: 1 }, bricks: ['pickup'] },
    { type: 'fill', materials: null },
    { type: 'fill', materials: [] },
    { type: 'fill', materials: ['dirt', 'coarse_dirt'] },
    dig({ width: 3, length: 4, height: 3, depth: 0 }),
    dig({ width: 3, length: 4, height: 3, depth: 10 }, { kind: 'player', player: 'louis' }, 'north'),
    dig({ width: 3, length: 4, height: 3, depth: 1 }, { kind: 'place', place: 'cave' }),
    dig({ width: 3, length: 4, height: 3, depth: 0 }, { kind: 'block', blocks: ['oak_log', 'birch_log'] }, 'east'),
];

const sword = { type: 'obtain', items: ['iron_sword'], count: 1, purpose: { asked: 'make me an iron sword', by: 'louis', nth: 1, of: 2 } };
const give = { type: 'give', items: ['iron_sword'], count: 1, player: 'louis', purpose: { asked: 'make me an iron sword', by: 'louis', nth: 2, of: 2 } };
const dropped = [sword, give];
const progress = new Progress({ say: () => { } });
const described = tasks.map(task => {
    const blocked = { outcome: 'blocked', task, reason: 'step_failed', subject: 'oak_log', detail: ' un\ndeux\ntrois \n' };
    return {
        task,
        text: describeTask(task),
        goal: goalOf(task),
        purpose: describePurpose(task),
        done: describeReport({ outcome: 'done', task }, dropped),
        blocked: describeReport(blocked, dropped),
        waiting: describeReport({ outcome: 'blocked', task, reason: 'not_ready', subject: 'wheat', detail: '' }, dropped),
        line: progress.reportLine(blocked),
    };
});
const dir = new URL('.', import.meta.url).pathname;
writeFileSync(`${dir}progress.json`, `${JSON.stringify(described, null, 1)}\n`);

const reasons = ['unsupported', 'unknown_item', 'no_chest', 'chest_full', 'chest_gone', 'reserved', 'not_in_chest', 'none_by_seed', 'player_not_found', 'unreachable', 'not_received', 'hazard', 'missing_blocks', 'unsafe', 'resting', 'not_found', 'not_ready', 'not_sown', 'scarce', 'beyond', 'no_pair', 'step_failed', 'nothing_to_give', 'no_room', 'too_bright', 'no_space', 'open_ground', 'no_ground', 'too_big', 'unknown_place'];
const words = {
    lines: DEFAULT_LINES,
    reasons: Object.fromEntries(reasons.map(reason => [reason, describeReason({ outcome: 'blocked', task: sword, reason, subject: 'pierre_taillée', detail: '' })])),
};
writeFileSync(`${dir}progress_words.json`, `${JSON.stringify(words, null, 1)}\n`);
console.log(`${described.length} tasks`);

// Writes describe.json: every kind of record as src/companion/monitor/monitor.ts writes it, and
// the line src/companion/monitor/describe.ts makes of it, for the Rust port to read the one and
// say the other. From the root of the repository:
//   node companion-rs/crates/companion/fixtures/describe.mjs
import { writeFileSync } from 'node:fs';
import { describeRecord } from '../../../../src/companion/monitor/describe.ts';
import { toJson } from '../../../../src/companion/monitor/journal.ts';
import { Monitor } from '../../../../src/companion/monitor/monitor.ts';

const obtain = { type: 'obtain', items: ['oak_log'], count: 4 };
const give = { type: 'give', items: ['iron_sword'], count: 1, player: 'Zoé', purpose: { asked: 'une épée', by: 'Zoé', nth: 2, of: 2 } };
const turn = {
    queue: 'replace',
    tasks: [
        { type: 'obtain', item: 'iron_sword', count: 1 },
        { type: 'give', item: 'iron_sword', count: null },
        { type: 'come' },
        { type: 'do', pattern: 'pen', args: { width: 5, crop: 'wheat', irrigate: true, other: null }, at: null, direction: 'north', site: null, terrain: null },
        { type: 'dig', width: 3, length: 4, height: 3, depth: null, at: 'entrée', direction: null },
    ],
    stance: 'follow',
    remember: ['Zoé aime les épées', 'la base est à l\'est'],
    reply: 'J\'y vais.',
};
const quiet = { queue: 'keep', tasks: [], stance: 'keep', remember: [], reply: 'ok' };
const payloads = [
    { type: 'session', pid: 4242, resumed: false, node: 'v22.11.0' },
    { type: 'session', pid: 4242, resumed: true, node: 'v22.11.0' },
    { type: 'turn', trigger: 'player', turn, took: 1234 },
    { type: 'turn', trigger: 'report', turn: quiet, took: 80 },
    { type: 'rejected', errors: ['"épée" is not an item.', 'Ask which one.'] },
    { type: 'said', text: 'Voilà, c\'est prêt.' },
    { type: 'decision', reading: 'order', confidence: 0.935, probabilities: { talk: 0.05, order: 0.935, add: 0.015, stop: 0 }, took: 210 },
    { type: 'decision', reading: 'unclear', confidence: 1, probabilities: { talk: 0.125, order: 0.875 }, took: 210 },
    { type: 'wiki', probability: 0.125, looked: false, took: 90 },
    { type: 'wiki', probability: 0.9, looked: true, page: 'Brewing', about: 'potion de force', sections: ['Recipes', 'Usage'], cached: true, chars: 1800, took: 640 },
    { type: 'wiki', probability: 0.9, looked: true, page: 'Brewing', about: 'potion', sections: [], cached: false, chars: 0, took: 640 },
    { type: 'wiki', probability: 0.995, looked: true, about: 'potion', took: 640 },
    { type: 'wiki', probability: 1, looked: true, page: 'Brewing', took: 640 },
    { type: 'wiki_failed', error: 'fetch failed\n    at node:internal' },
    { type: 'llm_failed', error: 'ECONNREFUSED\n    at node:net' },
    { type: 'settled' },
    { type: 'located', spot: { kind: 'village', x: 120, z: -340, dimension: 'overworld', away: 361 } },
    { type: 'located', spot: { kind: 'dungeon', x: 1, z: 2, dimension: 'overworld', y: -40, estimate: 'it may not be there', away: 30 } },
    { type: 'heading', what: 'jungle', x: 1000, z: 0, away: 1000, way: 'east', source: 'seed' },
    { type: 'heading', what: 'desert', x: -10, z: 20, away: 22, way: 'south-west', source: 'chunks' },
    { type: 'chest_opened', block: 'chest', items: { oak_log: 12, iron_ingot: 40, stick: 0 } },
    { type: 'chest_opened', block: 'barrel', items: {} },
    { type: 'task_started', task: obtain },
    { type: 'task_started', task: give },
    { type: 'step_started', step: { kind: 'mine', item: 'raw_iron', count: 2 } },
    { type: 'plan', outline: `${'mine iron_ore x1 > '.repeat(20)}give`, steps: 21 },
    { type: 'progress', item: 'raw_iron', have: 1 },
    { type: 'exploring', searchFor: ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log'] },
    { type: 'exploring', searchFor: [] },
    { type: 'digging', remaining: 12 },
    { type: 'building', remaining: 30 },
    { type: 'lighting', remaining: 4 },
    { type: 'filling', remaining: 9 },
    { type: 'sheltering', why: 'three zombies' },
    { type: 'withdrawing', why: 'a ghast' },
    { type: 'interrupted', why: 'a creeper came close' },
    { type: 'interrupted' },
    { type: 'resumed' },
    { type: 'task_finished', report: { outcome: 'done', task: obtain }, dropped: [] },
    { type: 'task_finished', report: { outcome: 'blocked', task: give, reason: 'player_not_found', subject: 'Zoé', detail: 'looked around\nnobody' }, dropped: [obtain] },
    { type: 'task_finished', report: { outcome: 'blocked', task: obtain, reason: 'step_failed', subject: 'oak_log', detail: '' }, dropped: [] },
    { type: 'queue_empty' },
    { type: 'brick', brick: 'break', target: '1,2,3', ok: true, took: 12 },
    { type: 'brick', brick: 'break', target: '-1,2,3', ok: false, why: 'no_target', detail: 'air', took: 5 },
    { type: 'brick', brick: 'break', target: '-1,2,3', ok: false, why: 'out_of_reach', detail: '', took: 5 },
    { type: 'brick', brick: 'place', target: 'torch 1,2,3', ok: false, why: 'threw', detail: 'boom', took: 5 },
    { type: 'brick', brick: 'wait', target: '-', ok: false, took: 5 },
    { type: 'refused', rule: 'footing', act: 'dig', at: '1,63,0', holding: 'stone_pickaxe', reason: 'I am standing on that stone' },
    { type: 'refused', rule: 'elsewhere', act: 'use', at: '', holding: 'water_bucket', reason: 'water boils away here' },
    { type: 'rule_failed', rule: 'flood', act: 'use_on', error: 'boom\n    at flood' },
    { type: 'placed', item: 'cobblestone', at: '1,64,0', was: 'air', by: 'brick' },
    { type: 'dug', block: 'stone', at: '1,63,0', holding: 'stone_pickaxe' },
    { type: 'deflect', ball: 'fireball', distance: 3.4, at: 'ghast@1,70,2' },
    { type: 'deflect', ball: 'fireball', distance: 3, at: 'nobody' },
    { type: 'kill', shooter: 'ghast', after: 42 },
    { type: 'ball', ball: 'fireball', closest: 1.5, blows: 2, lost: 0 },
    { type: 'ball', ball: 'small_fireball', closest: 0, blows: 0, lost: 4.5 },
    { type: 'shield', missile: 'arrow', distance: 6.2 },
    { type: 'path', goal: 'GoalNear 1,2,3', ok: true, took: 900 },
    { type: 'path', goal: 'GoalNear 1,2,3', ok: false, took: 5, error: 'No path' },
    { type: 'path', goal: 'GoalNear 1,2,3', ok: false, took: 5 },
    { type: 'warning', code: 'stuck', message: 'nothing done and no stride taken for 91 s, at 0,64,0' },
    { type: 'warning', code: 'died', message: 'fell from a high place' },
    { type: 'warning', code: 'resumed_mid_task', message: 'a task was under way' },
    { type: 'error', code: 'uncaught', message: 'uncaught exception: boom', stack: 'Error: boom\n    at main' },
    { type: 'error', code: 'disconnected', message: 'kicked' },
    { type: 'error', code: 'bot_error', message: 'socket closed' },
    { type: 'error', code: 'killed', message: 'the action manager gave up' },
    { type: 'restart', reason: 'code reload' },
    { type: 'exit', code: 0 },
    { type: 'process_exit', code: 1, signal: null, message: 'restarting' },
    { type: 'process_exit', code: null, signal: 'SIGKILL', message: 'killed' },
];

// The bot as a warning or an error finds it: one context after the other.
const contexts = [
    null,
    { at: { x: 3, y: 64, z: -7 }, health: 12, food: 18.5, air: 20, dimension: 'overworld', task: obtain },
    { at: null, health: null, food: null, air: null, dimension: null, task: null },
    { at: { x: 3, y: 64, z: -7 }, health: 0, food: 20, air: 3, dimension: 'the_nether', task: give, doing: 'companion:build', keys: ['forward', 'jump'], walking: 'GoalNear 1,2,3' },
    { at: { x: 0, y: -60, z: 0 }, health: 19.5, food: 6, air: 20, dimension: 'overworld', task: null, doing: '', keys: [], walking: '' },
];
let asked = 0;
const records = [];
let now = 1_765_000_000_000;
const monitor = new Monitor({ broadcast: record => records.push(record), now: () => (now += 137) });
monitor.startSampling(() => null, () => contexts[asked++ % contexts.length], 600_000);
for (const payload of payloads) monitor.record(payload);
monitor.dispose();
// As a line of the journal is read back: what `toJson` wrote, parsed.
const described = records.map(record => ({ record: JSON.parse(toJson(record)), line: describeRecord(record) ?? null }));
writeFileSync(`${new URL('.', import.meta.url).pathname}describe.json`, `${JSON.stringify(described, null, 1)}\n`);
console.log(`${payloads.length} payloads, ${described.length} records`);
for (const { line } of described) console.log(line);

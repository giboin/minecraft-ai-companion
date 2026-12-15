import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { traced, traceTo, type Trace } from '../bricks/trace.ts';
import type { BrickBot } from '../bricks/types.ts';
import type { Task } from '../types.ts';
import { Monitor, type MonitorRecord } from './monitor.ts';
import { type Sample, Watchdog } from './watchdog.ts';

const task: Task = { type: 'obtain', items: ['oak_log'], count: 4 } as Task;
const at = (x: number) => ({ x, y: 64, z: 0 });
const sample = (now: number, x = 0, extra: Partial<Sample> = {}): Sample => ({ now, at: at(x), health: 20, food: 20, air: 20, busy: true, ...extra });
const codes = (warnings: { code: string }[]) => warnings.map(warning => warning.code);

describe('watchdog', () => {
    it('warns once when a task stands still, and again only after it moved', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        assert.deepEqual(codes(dog.sample(sample(0))), []);
        assert.deepEqual(codes(dog.sample(sample(60_000))), []);
        assert.deepEqual(codes(dog.sample(sample(91_000))), ['stuck']);
        assert.deepEqual(codes(dog.sample(sample(120_000))), []);
        // A stride resets it.
        dog.sample(sample(121_000, 5));
        assert.deepEqual(codes(dog.sample(sample(215_000, 5))), ['stuck']);
    });

    it('warns when the body travels with no walk under way and no gesture heard of, not during a long walk', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        dog.sample(sample(1_000));
        assert.deepEqual(codes(dog.sample(sample(30_000, 20))), []);
        assert.deepEqual(codes(dog.sample(sample(62_000, 40))), ['adrift']);
        assert.deepEqual(codes(dog.sample(sample(70_000, 50))), []);
        const walker = new Watchdog();
        walker.observe({ type: 'task_started', task }, 0);
        walker.sample(sample(1_000, 0, { walking: true }));
        // No drift, and yet a minute of walk with nothing said: how far it has come is said, once a minute.
        assert.deepEqual(walker.sample(sample(62_000, 40, { walking: true })).map(warning => warning.message), ['one walk for 62 s now, 40 blocks covered (0.6 a second), at 40,64,0']);
        assert.deepEqual(codes(walker.sample(sample(90_000, 50, { walking: true }))), []);
        assert.deepEqual(codes(walker.sample(sample(121_000, 70, { walking: true }))), ['long_walk']);
    });

    it('does not call a bot stuck while it puts blocks down, nor when it has no task', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        dog.sample(sample(0));
        for (let t = 10_000; t < 200_000; t += 10_000) {
            dog.observe({ type: 'brick', brick: 'place', target: 'cobblestone 1,64,0', ok: true, took: 100 }, t);
            dog.observe({ type: 'building', remaining: 10 }, t);
            assert.deepEqual(codes(dog.sample(sample(t))), []);
        }
        const idle = new Watchdog();
        idle.sample(sample(0, 0, { busy: false }));
        assert.deepEqual(codes(idle.sample(sample(500_000, 0, { busy: false }))), []);
    });

    it('leaves a bot dug in against monsters alone', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        dog.sample(sample(0));
        dog.observe({ type: 'sheltering', why: 'three zombies' }, 30_000);
        assert.deepEqual(codes(dog.sample(sample(125_000))), []);
    });

    it('leaves a bot dug in for a whole night alone, and watches it again once out', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        dog.sample(sample(0));
        dog.observe({ type: 'sheltering', why: 'three zombies' }, 30_000);
        let warned: string[] = [];
        for (let t = 40_000; t <= 600_000; t += 10_000) warned = [...warned, ...codes(dog.sample(sample(t)))].filter(code => code === 'stuck');
        assert.deepEqual(warned, []);
        dog.observe({ type: 'resumed' }, 600_000);
        for (let t = 610_000; t <= 720_000; t += 10_000) warned = [...warned, ...codes(dog.sample(sample(t)))].filter(code => code === 'stuck');
        assert.deepEqual(warned, ['stuck']);
    });

    it('warns when a busy bot moves around for minutes without getting any closer', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        let warned: string[] = [];
        for (let t = 0; t <= 310_000; t += 10_000) warned = [...warned, ...codes(dog.sample(sample(t, t / 1000, { walking: true })))];
        // One walk all along: said to be long every minute, and to lead nowhere after five.
        assert.deepEqual(warned, [...Array<string>(5).fill('long_walk'), 'no_progress']);
    });

    it('does not call a long walk to a known place no progress while it comes closer to it', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        dog.observe({ type: 'heading', what: 'jungle', x: 1000, z: 0, away: 1000, way: 'east', source: 'seed' }, 0);
        let warned: string[] = [];
        for (let t = 0; t <= 400_000; t += 10_000) warned = [...warned, ...codes(dog.sample(sample(t, t / 1000, { walking: true })))];
        assert.ok(!warned.includes('no_progress'));
        // And one that goes round in circles is still caught.
        const lost = new Watchdog();
        lost.observe({ type: 'task_started', task }, 0);
        lost.observe({ type: 'heading', what: 'jungle', x: 1000, z: 0, away: 1000, way: 'east', source: 'seed' }, 0);
        warned = [];
        for (let t = 0; t <= 400_000; t += 10_000) warned = [...warned, ...codes(lost.sample(sample(t, 0, { walking: true })))];
        assert.ok(warned.includes('no_progress'));
    });

    it('does not call it no progress while the bags fill up, however long the gesture', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        let warned: string[] = [];
        for (let t = 0; t <= 400_000; t += 10_000) warned = [...warned, ...codes(dog.sample(sample(t, (t / 10_000) % 3, { carried: t / 10_000 })))];
        assert.deepEqual(warned.filter(code => code === 'no_progress'), []);
    });

    it('warns on the same brick failing on the same target, not on different targets', () => {
        const dog = new Watchdog();
        const fail = (target: string, t: number) => codes(dog.observe({ type: 'brick', brick: 'break', target, ok: false, why: 'out_of_reach', detail: '', took: 5 }, t));
        assert.deepEqual([...fail('1,2,3', 0), ...fail('1,2,3', 1000)], []);
        assert.deepEqual(fail('1,2,3', 2000), ['failing_loop']);
        // Once per window.
        assert.deepEqual(fail('1,2,3', 3000), []);
        assert.deepEqual([...fail('4,5,6', 0), ...fail('7,8,9', 0), ...fail('9,9,9', 0)], []);
        // Failed walks are counted from the path-finder, not from the brick.
        const walk: Trace = { type: 'brick', brick: 'go_to', target: 'cell=1,2,3', ok: false, why: 'no_way', took: 5 };
        assert.deepEqual(codes([0, 1, 2].flatMap(t => dog.observe(walk, t))), []);
        const path: Trace = { type: 'path', goal: 'GoalNear 1,2,3', ok: false, took: 5, error: 'No path' };
        assert.deepEqual(codes([0, 1, 2].flatMap(t => dog.observe(path, t))), ['failing_loop']);
        // A walk a reflex cut short (a fight on the way) did not fail: each one stopped so starts the count over.
        const stopped: Trace = { type: 'path', goal: 'GoalNearXZ 9,9', ok: false, took: 5, error: 'Path was stopped before it could be completed!' };
        const fought = [10, 11, 12].flatMap(t => [...dog.observe(stopped, t), ...dog.observe({ type: 'interrupted', why: 'fight: skeleton' }, t)]);
        assert.deepEqual(codes(fought), []);
        // Nor did one given up for another, nor a gesture cut short on purpose (a draw let go for the blade).
        const replaced: Trace = { type: 'path', goal: 'GoalNearXZ 13,-3', ok: false, took: 5, error: 'The goal was changed before it could be completed!' };
        assert.deepEqual(codes([20, 21, 22].flatMap(t => dog.observe(replaced, t))), []);
        const letGo: Trace = { type: 'brick', brick: 'use_item', target: 'press 1150', ok: false, why: 'interrupted', detail: 'let go early', took: 5 };
        assert.deepEqual(codes([30, 31, 32].flatMap(t => dog.observe(letGo, t))), []);
    });

    it('warns when a rule keeps refusing the same act', () => {
        const dog = new Watchdog();
        const refused: Trace = { type: 'refused', rule: 'footing', act: 'dig', at: '1,63,0', holding: 'stone_pickaxe', reason: 'I am standing on that stone' };
        assert.deepEqual(codes([0, 1000, 2000].flatMap(t => dog.observe(refused, t))), ['refusal_loop']);
    });

    it('warns when the plan keeps changing with nothing gained', () => {
        const dog = new Watchdog();
        dog.observe({ type: 'task_started', task }, 0);
        const plans = Array.from({ length: 8 }, (_, i) => codes(dog.observe({ type: 'plan', outline: `plan ${i % 2}`, steps: 3 }, i))).flat();
        assert.deepEqual(plans, ['plan_churn']);
        dog.observe({ type: 'progress', item: 'oak_log', have: 1 }, 10);
        assert.deepEqual(codes(dog.observe({ type: 'plan', outline: 'again', steps: 3 }, 11)), []);
    });

    it('calls a block the dry run should have foreseen a broken promise, not something still growing', () => {
        const dog = new Watchdog();
        const blocked = (reason: 'step_failed' | 'not_ready') => codes(dog.observe({ type: 'task_finished', report: { outcome: 'blocked', task, reason, subject: 'oak_log', detail: '' }, dropped: [] }, 0));
        assert.deepEqual(blocked('step_failed'), ['broken_promise']);
        assert.deepEqual(blocked('not_ready'), []);
    });

    it('warns when the LLM is refused twice in a row, not when a retry is accepted', () => {
        const dog = new Watchdog();
        const turn = { type: 'turn', trigger: 'player', turn: {} } as never;
        const rejected = { type: 'rejected', errors: ['no such item'] } as const;
        assert.deepEqual(codes([...dog.observe(turn, 0), ...dog.observe(rejected, 0), ...dog.observe(turn, 1), ...dog.observe({ type: 'said', text: 'ok' }, 2)]), []);
        assert.deepEqual(codes([...dog.observe(turn, 3), ...dog.observe(rejected, 3), ...dog.observe(turn, 4), ...dog.observe(rejected, 4)]), ['rejected_twice']);
    });

    it('warns about the body once per crossing', () => {
        const dog = new Watchdog();
        assert.deepEqual(codes(dog.sample(sample(0, 0, { busy: false }))), []);
        assert.deepEqual(codes(dog.sample(sample(2000, 0, { busy: false, health: 13 }))), ['hurt']);
        assert.deepEqual(codes(dog.sample(sample(4000, 0, { busy: false, health: 5, food: 4, air: 3 }))), ['low_health', 'starving', 'drowning']);
        assert.deepEqual(codes(dog.sample(sample(6000, 0, { busy: false, health: 5, food: 4, air: 3 }))), []);
    });
});

describe('monitor', () => {
    it('journals every record with its level, and the watchdog warnings with where the bot was', () => {
        const dir = mkdtempSync(join(tmpdir(), 'monitor-'));
        const path = join(dir, 'events.jsonl');
        const sent: MonitorRecord[] = [];
        const monitor = new Monitor({ path, broadcast: record => sent.push(record), now: () => 1_000 });
        monitor.startSampling(() => null, () => ({ at: at(3), health: 12, food: 18, air: 20, dimension: 'overworld', task }), 60_000);
        monitor.begin(false);
        const refused: Trace = { type: 'refused', rule: 'flood', act: 'dig', at: '1,2,3', holding: 'nothing', reason: 'lava behind' };
        for (let i = 0; i < 3; i++) monitor.trace(refused);
        monitor.observe({ type: 'llm_failed', error: 'ECONNREFUSED' });
        monitor.dispose();

        const lines = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line) as MonitorRecord);
        assert.deepEqual(lines.map(line => `${line.level} ${line.type}`), ['info session', 'info refused', 'info refused', 'info refused', 'warn warning', 'error llm_failed']);
        assert.deepEqual(lines[4]?.context?.at, at(3));
        assert.equal(sent.length, lines.length);
        assert.deepEqual(lines.map(line => line.seq), [1, 2, 3, 4, 5, 6]);
    });

    it('survives a watcher that throws and a record that cannot be written as it is', () => {
        const monitor = new Monitor({ broadcast: () => { throw new Error('socket gone'); } });
        const cyclic: Record<string, unknown> = {};
        cyclic.self = cyclic;
        assert.doesNotThrow(() => monitor.observe({ type: 'said', text: 'hi', extra: cyclic } as never));
    });
});

describe('traced bricks', () => {
    it('tell the watcher of their bot what they did, and nothing when nobody watches', async () => {
        const bot = {} as BrickBot;
        const seen: Trace[] = [];
        const breakIt = traced('break', async (_bot: BrickBot, cell: { x: number; y: number; z: number }) => (cell.x > 0 ? { ok: true as const } : { ok: false as const, why: 'no_target' as const, detail: 'air' }));
        await breakIt(bot, { x: 1, y: 2, z: 3 });
        assert.equal(seen.length, 0);
        traceTo(bot, trace => seen.push(trace));
        await breakIt(bot, { x: 1, y: 2, z: 3 });
        await breakIt(bot, { x: -1, y: 2, z: 3 });
        assert.deepEqual(
            seen.map(trace => (trace.type === 'brick' ? `${trace.brick} ${trace.target} ${trace.ok} ${trace.why ?? ''}` : trace.type)),
            ['break 1,2,3 true ', 'break -1,2,3 false no_target'],
        );
    });
});

describe('watchdog, the process itself', () => {
    it('says when the process was held up for seconds: the game would soon drop the bot for it', () => {
    const dog = new Watchdog();
    const at = { x: 0, y: 64, z: 0 };
    assert.deepEqual(dog.sample({ now: 0, at, health: 20, food: 20, air: 20, busy: false, lag: 50 }), []);
    assert.deepEqual(dog.sample({ now: 2000, at, health: 20, food: 20, air: 20, busy: false, lag: 8000 }).map(w => w.code), ['blocked']);
});
});

// Going to bed with the players: the night only passes once every player in the world is asleep.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { data, FakeContainers, FakeGame } from './fake_game.ts';
import { Engine } from './engine/engine.ts';
import { DEFAULT_LINES, Progress } from './progress.ts';
import type { ExecutorEvent, ExecutorState, Task } from './types.ts';

function engine(game: FakeGame) {
    const events: ExecutorEvent[] = [];
    const saved: ExecutorState[] = [];
    const places = Object.assign(new Map(), { note: () => {}, known: () => [] });
    const executor = new Engine({ data, world: game, skills: game, places, rooms: { last: () => undefined, save: () => {} }, containers: new FakeContainers(), emit: event => events.push(event), persist: state => void saved.push(state), sleep: () => new Promise(resolve => setImmediate(resolve)) });
    return { events, executor, saved };
}

test('a player in sight goes to bed: the bot goes too, beside them, before the task it was given', async () => {
    const game = new FakeGame();
    game.sleeperList = ['louis'];
    game.inv = { dirt: 1 };
    const { executor, events } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    executor.dispose();
    assert.equal(game.calls[0], 'sleep beside louis');
    assert.ok(events.some(event => event.type === 'bedtime' && event.player === 'louis'));
    assert.ok(events.some(event => event.type === 'task_finished' && event.report.outcome === 'done'));
});

test('told to stay up, the bot leaves the players to sleep, and the word is kept with the queue', async () => {
    const game = new FakeGame();
    game.sleeperList = ['louis'];
    const { executor, saved } = engine(game);
    executor.setAwake(true);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    executor.dispose();
    assert.ok(!game.calls.some(call => call.startsWith('sleep')));
    assert.equal(saved.at(-1)?.awake, true);
    assert.equal(executor.state().awake, true);
});

test('no bed to be had: said once, and not looked for again while the player still lies there', async () => {
    const game = new FakeGame();
    game.sleeperList = ['louis'];
    game.bedAvailable = false;
    game.inv = { dirt: 1 };
    const { executor, events } = engine(game);
    await executor.submit('replace', [{ type: 'obtain', items: ['dirt'], count: 1 }]);
    await executor.settled();
    executor.dispose();
    assert.equal(game.calls.filter(call => call.startsWith('sleep')).length, 1);
    assert.ok(events.some(event => event.type === 'sleepless' && event.code === 'not_found'));
    assert.ok(events.some(event => event.type === 'task_finished' && event.report.outcome === 'done'));
});

test('asked to go to bed by day: the task is done, and says the spawn is set rather than a night slept', async () => {
    const game = new FakeGame();
    const { executor, events } = engine(game);
    const task: Task = { type: 'sleep', when: 'now' };
    await executor.submit('replace', [task]);
    await executor.settled();
    executor.dispose();
    const finished = events.find(event => event.type === 'task_finished');
    assert.ok(finished?.type === 'task_finished' && finished.report.outcome === 'done');
    assert.match(finished.report.outcome === 'done' ? (finished.report.result ?? '') : '', /did not lie down/);
});

test('cut short to go to bed, the bot only says it goes to bed', () => {
    const said: string[] = [];
    const progress = new Progress({ say: ({ line }) => void said.push(line), minIntervalMs: 0 });
    progress.onEvent({ type: 'interrupted', why: 'bedtime' });
    progress.onEvent({ type: 'bedtime', player: 'louis' });
    assert.deepEqual(said, [DEFAULT_LINES.bedtime]);
});

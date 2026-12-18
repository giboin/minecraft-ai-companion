import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namesFrom } from './names.ts';
import { type Activity, activityAfter, describeActivity, describePurpose, describeReport, describeTask, Progress } from './progress.ts';
import type { ExecutorEvent, Task } from './types.ts';

const sword: Task = { type: 'obtain', items: ['iron_sword'], count: 1, purpose: { asked: 'make me an iron sword', by: 'louis', nth: 1, of: 2 } };
const give: Task = { type: 'give', items: ['iron_sword'], count: 1, player: 'louis', purpose: { asked: 'make me an iron sword', by: 'louis', nth: 2, of: 2 } };

const after = (events: readonly ExecutorEvent[], now = 0): Activity | null => events.reduce<Activity | null>((activity, event) => activityAfter(activity, event, now), null);

test('the goal of a task: the pattern it is part of, its rank in the request, the words that asked for it', () => {
    assert.equal(describePurpose(sword), 'task 1 of 2, asked by louis: "make me an iron sword"');
    assert.equal(describePurpose({ type: 'explore', purpose: { pattern: 'paddock', part: 'pen', asked: 'a home for my cows', by: 'louis', nth: 1, of: 1 } }), 'part of the pattern "paddock", asked by louis: "a home for my cows"');
    // A task nobody asked for in words (a debug command, the trip back after a death) has none.
    assert.equal(describePurpose({ type: 'explore' }), '');
});

test('the step of a task: what the engine is at, read off its events', () => {
    const mining = after([
        { type: 'task_started', task: sword },
        { type: 'plan', outline: 'mine iron_ore x1 > mine iron_ore x1 > smelt iron_ingot x2 > craft stick x1 > craft iron_sword x1 > give', steps: 6 },
        { type: 'step_started', step: { kind: 'mine', item: 'raw_iron', count: 2 } },
        { type: 'progress', item: 'raw_iron', have: 1 },
    ]);
    assert.equal(
        describeActivity(mining, sword, 3 * 60_000),
        ' Started 3 min ago. Right now: getting 2 raw iron (1 held now). Steps ahead: mine iron_ore x1 > smelt iron_ingot x2 > craft stick x1 > craft iron_sword x1 (6 in all).',
    );
    // Coming back to the same task is not starting it over; what holds the bot up is said until it is over.
    const held = activityAfter(activityAfter(mining, { type: 'interrupted' }, 0), { type: 'task_started', task: sword }, 9);
    assert.match(describeActivity(held, sword, 0), /^ On hold: dealing with something that came up\. Right now: getting 2 raw iron/);
    assert.doesNotMatch(describeActivity(activityAfter(held, { type: 'resumed' }, 0), sword, 0), /On hold/);
    // What is known of one task says nothing of the next.
    assert.equal(describeActivity(mining, give, 0), '');
    assert.equal(after([{ type: 'task_started', task: sword }, { type: 'task_finished', report: { outcome: 'done', task: sword }, dropped: [] }]), null);
    assert.equal(describeActivity(after([{ type: 'task_started', task: give }, { type: 'building', remaining: 12 }]), give, 0), ' Right now: building, 12 blocks to go.');
});

test('what is said along the way: a step says what it is for, a later task of a request says which it is', () => {
    const said: string[] = [];
    const progress = new Progress({ say: ({ line }) => said.push(line), minIntervalMs: 0 });
    progress.onEvent({ type: 'task_started', task: sword });
    progress.onEvent({ type: 'step_started', step: { kind: 'mine', item: 'raw_iron', count: 2 } });
    // The thing asked for itself is not "for" anything.
    progress.onEvent({ type: 'step_started', step: { kind: 'craft', item: 'iron_sword', count: 1 } });
    progress.onEvent({ type: 'task_finished', report: { outcome: 'done', task: sword }, dropped: [] });
    progress.onEvent({ type: 'task_started', task: give });
    progress.onEvent({ type: 'task_started', task: give });
    const pen: Task = { type: 'build', shape: { kind: 'boxes', boxes: [] }, block: null, where: { kind: 'here' }, direction: null, cells: null, purpose: { pattern: 'paddock', part: 'pen' } };
    progress.onEvent({ type: 'task_started', task: pen });
    progress.onEvent({ type: 'step_started', step: { kind: 'craft', item: 'oak_fence', count: 3 } });
    assert.equal(describeTask(pen), 'build the pen of the paddock');
    assert.deepEqual(said, ['Getting raw iron for the iron sword.', 'Crafting iron sword.', 'Now: give 1 iron_sword to louis (2 of 2).', 'Crafting oak fence for the pen.']);
    // A profile whose lines were written before {for} existed says them as it always did.
    const plain: string[] = [];
    const old = new Progress({ say: ({ line }) => plain.push(line), minIntervalMs: 0, lines: { mine: 'Je cherche {item}.' } });
    old.onEvent({ type: 'task_started', task: sword });
    old.onEvent({ type: 'step_started', step: { kind: 'mine', item: 'raw_iron', count: 2 } });
    assert.deepEqual(plain, ['Je cherche raw iron.']);
});

test('what the voice is told is the whole fact: the reason the line leaves out, the task taken back', () => {
    const facts: string[] = [];
    const lines: string[] = [];
    const progress = new Progress({
        say: ({ fact, line }) => {
            facts.push(fact);
            lines.push(line);
        },
        minIntervalMs: 0,
    });
    progress.onEvent({ type: 'task_started', task: sword });
    progress.onEvent({ type: 'step_started', step: { kind: 'mine', item: 'raw_iron', count: 2 } });
    progress.onEvent({ type: 'sheltering', why: '3 zombies within 8 blocks' });
    progress.onEvent({ type: 'resumed' });
    progress.onEvent({ type: 'defending', why: 'a raid on the village, a vindicator 14 blocks away' });
    progress.onEvent({ type: 'bedtime', player: 'louis' });
    assert.deepEqual(facts, [
        'You are getting raw iron, for the iron sword.',
        'Monsters you cannot take on (3 zombies within 8 blocks): you dig into the ground and hide until they are gone.',
        'You go back to what you were doing: obtain 1 iron sword.',
        'Right now a raid on the village, a vindicator 14 blocks away: you leave what you were doing to go and fight the raiders.',
        'louis went to bed: you go to bed too, since the night only passes once every player sleeps.',
    ]);
    // The canned lines, for when the model cannot say them, are those of before.
    assert.deepEqual(lines, ['Getting raw iron for the iron sword.', 'Monsters I cannot take on: I am digging in until they are gone.', 'Back to it.', 'A raid on the village: I am going to fight the raiders.', 'You are going to bed: me too.']);
});

test("the facts name the game's things as the player's game does; the canned lines are left as they are", () => {
    const french = namesFrom('fr_fr', { 'item.minecraft.raw_iron': 'Fer brut', 'item.minecraft.iron_sword': 'Épée en fer', 'entity.minecraft.vindicator': 'Vindicateur', 'entity.minecraft.zombie': 'Zombie', 'event.minecraft.raid': 'Invasion', 'item.minecraft.iron_ore': 'Minerai de fer' }, ['vindicator', 'zombie']);
    const facts: string[] = [];
    const lines: string[] = [];
    const progress = new Progress({
        say: ({ fact, line }) => {
            facts.push(fact);
            lines.push(line);
        },
        names: () => french,
        minIntervalMs: 0,
    });
    progress.onEvent({ type: 'task_started', task: sword });
    progress.onEvent({ type: 'step_started', step: { kind: 'mine', item: 'raw_iron', count: 2 } });
    progress.onEvent({ type: 'defending', why: 'a raid on the village, a vindicator 14 blocks away' });
    progress.onEvent({ type: 'sheltering', why: '3 zombies within 8 blocks' });
    progress.onEvent({ type: 'exploring', searchFor: ['iron_ore'] });
    progress.onEvent({ type: 'resumed' });
    assert.deepEqual(facts, [
        'You are getting Fer brut, for the Épée en fer.',
        'Right now a Invasion on the village, a Vindicateur 14 blocks away: you leave what you were doing to go and fight the raiders.',
        'Monsters you cannot take on (3 Zombie within 8 blocks): you dig into the ground and hide until they are gone.',
        'There is no Minerai de fer around here: you are looking further away.',
        'You go back to what you were doing: obtain 1 Épée en fer.',
    ]);
    assert.equal(lines[0], 'Getting raw iron for the iron sword.');
});

test('an estimate is said at once, whatever was said a moment ago', () => {
    const said: string[] = [];
    let now = 1_000_000;
    const progress = new Progress({ say: ({ line }) => void said.push(line), now: () => now });
    progress.touch();
    progress.onEvent({ type: 'located', spot: { kind: 'dungeon', x: 1, z: 2, y: -40, dimension: 'overworld', away: 30, estimate: 'it may not be there' } });
    assert.deepEqual(said, ['Careful, this one is only an estimate: it may not be there.']);
    // What is certain is not said anything of.
    progress.onEvent({ type: 'located', spot: { kind: 'village', x: 1, z: 2, dimension: 'overworld', away: 30 } });
    assert.equal(said.length, 1);
    void now;
});

test('a part of a pattern that blocks is told by its name, with every part left undone, so that nothing is said to be ready', () => {
    const part = (name: string): Task => ({ type: 'build', shape: { kind: 'boxes', boxes: [] }, block: null, where: { kind: 'here' }, direction: null, cells: null, purpose: { pattern: 'spawner xp farm', part: name } });
    const mark: Task = { type: 'mark', place: 'xp farm', kind: 'xp_farm', purpose: { pattern: 'spawner xp farm' } };
    const text = describeReport({ outcome: 'blocked', task: part('redstone'), reason: 'unreachable', subject: 'repeater', detail: '' }, [part('water'), mark]);
    assert.match(text, /^TASK BLOCKED: build the redstone of the spawner xp farm\./);
    assert.match(text, /Abandoned with it: build the water of the spawner xp farm; remember .*xp farm/);
});

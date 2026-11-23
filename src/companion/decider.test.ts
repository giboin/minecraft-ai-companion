import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatModel, TokenLogprob } from './brain.ts';
import { closedQuestion, Decider, optionProbabilities } from './decider.ts';
import { kindsOffered, limitsOf, messageState, readingLine } from './triage.ts';

const OPTIONS = [
    { name: 'yes', meaning: 'it is so' },
    { name: 'no', meaning: 'it is not' },
    { name: 'maybe', meaning: 'nobody knows' },
] as const;

const model = (firstToken: NonNullable<ChatModel['firstToken']>): ChatModel => ({ sendRequest: () => Promise.reject(new Error('not used')), firstToken });
/** The letter an option was listed under in a question. */
const letterOf = (question: string, name: string) => question.match(new RegExp(`^([A-Z])\\. ${name}:`, 'm'))![1]!;

test('the options share the whole between their letters, whatever else the model would have said', () => {
    const tokens: TokenLogprob[] = [
        { token: 'A', logprob: Math.log(0.6) },
        { token: 'Sure', logprob: Math.log(0.2) },
        { token: 'B', logprob: Math.log(0.2) },
    ];
    const [a, b] = optionProbabilities(tokens, 2);
    assert.ok(Math.abs(a! - 0.75) < 1e-9 && Math.abs(b! - 0.25) < 1e-9);
    // A letter the server did not send back counts as the least likely token it sent.
    const [, , c] = optionProbabilities(tokens, 3);
    assert.ok(Math.abs(c! - 0.2) < 1e-9);
});

test('a model that knows answers the same in both orders, and is believed', async () => {
    const knows = model(async (_system, user) => [
        { token: letterOf(user, 'no'), logprob: Math.log(0.9) },
        { token: letterOf(user, 'yes'), logprob: Math.log(0.07) },
        { token: letterOf(user, 'maybe'), logprob: Math.log(0.03) },
    ]);
    const decision = await Decider.for(knows)!.decide('the sky is green', 'Is it so?', OPTIONS);
    assert.equal(decision.choice, 'no');
    assert.equal(decision.second, 'yes');
    assert.ok(Math.abs(decision.confidence - 0.9) < 1e-9);
});

test('a model that follows the order of the options comes out unsure, not wrong', async () => {
    const firstLetter = model(async () => [
        { token: 'A', logprob: Math.log(0.9) },
        { token: 'B', logprob: Math.log(0.05) },
        { token: 'C', logprob: Math.log(0.05) },
    ]);
    const decision = await Decider.for(firstLetter)!.decide('anything', 'Is it so?', OPTIONS);
    assert.ok(decision.confidence < 0.5, `confidence ${decision.confidence}`);
    assert.ok(Math.abs(decision.probabilities.yes - decision.probabilities.maybe) < 1e-9);
});

test('a model whose first token cannot be read gives no decider', () => {
    assert.equal(Decider.for({ sendRequest: () => Promise.resolve('') }), null);
});

test('the question lists each option under a letter, the state first', () => {
    const question = closedQuestion('the sky is green', 'Is it so?', OPTIONS);
    assert.ok(question.startsWith('STATE:\nthe sky is green\n'));
    assert.match(question, /^B\. no: it is not$/m);
});

test('an idle bot has nothing to add to nor to stop', () => {
    assert.deepEqual(kindsOffered(false).map(option => option.name), ['talk', 'order']);
    assert.deepEqual(kindsOffered(true).map(option => option.name), ['talk', 'order', 'add', 'stop']);
});

test('a message is read with what was said before it, and what it answers to', () => {
    const state = messageState('[STATE] day.', [
        { role: 'user', content: 'louis: build a wall' },
        { role: 'assistant', content: '{"reply":"On it."}' },
        { role: 'user', content: 'louis: then come: here' },
        { role: 'system', content: 'REJECTED, nothing was said or done: no.' },
    ]);
    assert.equal(state, '[STATE] day.\nEarlier, the player said: build a wall\nThe companion answered: {"reply":"On it."}\nThe player now says: "then come: here"');
    assert.equal(messageState('[STATE] day.', [{ role: 'system', content: 'TASK DONE' }]), null);
});

test('talk starts nothing and changes nothing; a message nobody is sure of holds the turn to nothing', () => {
    assert.deepEqual(limitsOf('talk', true), { queue: ['keep'], noTasks: true, keepStance: true });
    assert.equal(limitsOf('unclear', false), null);
    assert.deepEqual(limitsOf('stop', true), { queue: ['replace'], noTasks: true });
    assert.deepEqual(limitsOf('add', true), { queue: ['append'] });
    assert.deepEqual(limitsOf('order', true), { queue: ['replace'] });
    assert.deepEqual(limitsOf('order', false), { queue: ['replace', 'append'] });
    assert.equal(readingLine('add'), "The player's last message was read this way: they want something more done after what you are doing.");
});

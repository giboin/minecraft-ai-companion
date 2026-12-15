import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Brain, type ChatTurn, overflowed } from './brain.ts';

const turn = '{"queue":"append","tasks":[],"stance":"free","remember":[],"reply":"hi"}';

test('the messages of a context overflow are read, from llama.cpp and the OpenAI code', () => {
    assert.ok(overflowed(new Error('400 request (8235 tokens) exceeds the available context size (8192 tokens), try increasing it')));
    assert.ok(overflowed(new Error('Context size has been exceeded.')));
    assert.ok(overflowed({ code: 'context_length_exceeded', message: '' }));
    assert.ok(!overflowed(new Error('fetch failed')));
});

test('a turn that does not fit the context is asked again without the oldest exchanges, the last turn kept', async () => {
    const sent: ChatTurn[][] = [];
    const model = {
        sendRequest: async () => '',
        sendStructured: async (turns: ChatTurn[]) => {
            sent.push(turns);
            if (turns.length > 2) throw new Error('Context size has been exceeded.');
            return turn;
        },
    };
    const brain = new Brain({ model, name: 'andy', template: '', persona: '' });
    const turns: ChatTurn[] = [1, 2, 3, 4].flatMap(n => [
        { role: 'user', content: `asked ${n}` },
        { role: 'assistant', content: `answered ${n}` },
    ]);
    const answer = await brain.think({ turns, summary: '', facts: [], places: [], state: '[STATE] now' });
    assert.equal(answer.reply, 'hi');
    assert.deepEqual(sent.map(turns => turns.length), [9, 7, 5, 3, 1]);
    assert.equal(sent.at(-1)?.at(-1)?.content, '[STATE] now');
});

test('a context overflow with only the last turn left is thrown, not asked again forever', async () => {
    let calls = 0;
    const model = {
        sendRequest: async () => '',
        sendStructured: async () => {
            calls++;
            throw new Error('Context size has been exceeded.');
        },
    };
    const brain = new Brain({ model, name: 'andy', template: '', persona: '' });
    await assert.rejects(brain.think({ turns: [], summary: '', facts: [], places: [], state: '[STATE]' }), /Context size/);
    assert.equal(calls, 1);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { choiceRefusal, listServerModels, profileModel, profileOf, readModel, saveModel, testModel, type TestedModel } from './bot_model.ts';

const answering = (text: string, extra: Partial<TestedModel> = {}): TestedModel => ({ sendRequest: async () => text, ...extra });

test('a choice is refused when its source, its name, its address or its service is wrong', () => {
    assert.equal(choiceRefusal({ source: 'app', model: 'andy-4.2' }), null);
    assert.equal(choiceRefusal({ source: 'server', model: 'gemma4', url: 'http://localhost:11434/v1' }), null);
    assert.equal(choiceRefusal({ source: 'service', model: '', api: 'anthropic' }), null);
    assert.notEqual(choiceRefusal(null), null);
    assert.notEqual(choiceRefusal({ source: 'app', model: ' ' }), null);
    assert.notEqual(choiceRefusal({ source: 'server', model: 'gemma4', url: 'localhost:11434' }), null);
    assert.notEqual(choiceRefusal({ source: 'service', model: 'x', api: 'lmstudio' }), null);
    assert.notEqual(choiceRefusal({ source: 'cloud', model: 'x' }), null);
});

test('the app and a server are reached by the OpenAI class, a service by its own, and an empty name is its default', () => {
    assert.deepEqual(profileModel({ source: 'app', model: 'andy-4.2' }), { api: 'lmstudio', model: 'andy-4.2', params: { reasoning_effort: 'none' } });
    assert.equal(profileModel({ source: 'server', model: 'gemma4', url: 'http://h:1/v1' }).url, 'http://h:1/v1');
    assert.deepEqual(profileModel({ source: 'service', model: ' ', api: 'openai' }), { api: 'openai', model: 'openai' });
});

test('a model without log probabilities turns the closed questions off, and no choice is the default model', () => {
    assert.equal(profileOf(null).model.model, 'andy-4.2');
    assert.equal(profileOf(null).decider, undefined);
    assert.equal(profileOf({ choice: { source: 'service', model: 'm', api: 'openai' }, decider: false }).decider, false);
    assert.equal(profileOf({ choice: { source: 'service', model: 'm', api: 'openai' }, decider: true }).decider, undefined);
});

test('the choice is kept across a restart, and a broken file reads as no choice', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'model-'));
    assert.equal(readModel(root), null);
    const stored = { choice: { source: 'server' as const, model: 'm', url: 'http://localhost:1/v1' }, decider: true };
    saveModel(stored, root);
    assert.deepEqual(readModel(root), stored);
});

test('a model that answers the schema and the first token is complete', async () => {
    const model = answering('', { sendStructured: async () => '{"answer":"yes"}', firstToken: async () => [{ token: 'A', logprob: -0.1 }] });
    assert.equal((await testModel(model)).result, 'complete');
});

test('a model without log probabilities is partial, whether it has no method or the server sends none', async () => {
    assert.deepEqual(await testModel(answering('```json\n{"answer":"no"}\n```'), () => 0), { result: 'partial', reason: 'no_logprobs', detail: null, took: 0 });
    const throwing = answering('{"answer":"yes"}', { firstToken: async () => { throw new Error('no logprobs'); } });
    assert.equal((await testModel(throwing)).reason, 'no_logprobs');
});

test('a model that does not answer, or not in JSON, fails', async () => {
    assert.equal((await testModel(answering('My brain disconnected, try again.'))).reason, 'unreachable');
    assert.equal((await testModel({ sendRequest: async () => { throw new Error('401'); } })).detail, '401');
    assert.equal((await testModel(answering('Yes, it is.'))).reason, 'format');
});

test('the models of a server are the ids of its OpenAI route', async () => {
    const get = (async (url: string) => {
        assert.equal(url, 'http://localhost:11434/v1/models');
        return new Response(JSON.stringify({ data: [{ id: 'gemma4' }, { id: 7 }, { id: 'qwen' }] }));
    }) as typeof fetch;
    assert.deepEqual(await listServerModels('http://localhost:11434/v1/', get), ['gemma4', 'qwen']);
    await assert.rejects(listServerModels('http://x', (async () => new Response('', { status: 404 })) as typeof fetch));
});
